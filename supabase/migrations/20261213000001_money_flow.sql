-- =================================================================
-- 돈의 흐름 묶음: 카드·할부·실적, 용돈(숨김 거래), 반복 거래, 사업, 태그, 환불,
-- 이체 규칙, 뱅크샐러드 분류 연결표
-- =================================================================

-- ---------- 카드 ----------
create table if not exists cards (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete set null,
  name text not null,
  card_type text not null default 'credit' check (card_type in ('credit', 'check')),
  pay_day int not null default 14 check (pay_day between 1 and 31),
  -- 사용 기간: (결제월 - cycle_month_offset)월 cycle_start_day일 ~ 한 달
  --   예) 14일 결제, 전월 1일~말일 → offset 1, start 1
  --       1일 결제, 전전월 18일~전월 17일 → offset 2, start 18
  cycle_start_day int not null default 1 check (cycle_start_day between 1 and 31),
  cycle_month_offset int not null default 1 check (cycle_month_offset in (0, 1, 2)),
  performance_target bigint,                       -- 전월 실적 기준 (원)
  method_aliases text[] not null default '{}',     -- 거래의 결제수단 이름과 연결
  allowance_card boolean not null default false,   -- 용돈 카드: 결제가 자동으로 숨김 처리
  active boolean not null default true,
  memo text,
  created_at timestamptz not null default now()
);
create index if not exists cards_household on cards(household_id);

-- ---------- 거래 확장 ----------
alter table transactions drop constraint if exists transactions_kind_check;
alter table transactions add constraint transactions_kind_check
  check (kind in ('expense', 'income', 'transfer', 'repayment', 'refund'));

alter table transactions
  add column if not exists private boolean not null default false,          -- 개인 용돈 사용 (상대에게 숨김)
  add column if not exists business boolean not null default false,         -- 사업 거래 (가정 수입·지출과 분리)
  add column if not exists card_id uuid references cards(id) on delete set null,
  add column if not exists installment_months int check (installment_months is null or installment_months between 1 and 60),
  add column if not exists installment_interest boolean not null default false,
  add column if not exists tags text[] not null default '{}',
  add column if not exists refund_of uuid references transactions(id) on delete set null,
  add column if not exists recurring_id uuid,
  add column if not exists bs_category text;                                -- 뱅크샐러드 원래 분류 "대분류/소분류"

create index if not exists transactions_refund_of on transactions(refund_of) where refund_of is not null;
create index if not exists transactions_tags on transactions using gin(tags);

-- 숨김 거래는 본인만 보고 고칠 수 있다 (상대 폰에는 아예 내려가지 않음)
drop policy if exists tx_rw on transactions;
drop policy if exists tx_select on transactions;
drop policy if exists tx_insert on transactions;
drop policy if exists tx_update on transactions;
drop policy if exists tx_delete on transactions;
create policy tx_select on transactions for select
  using (is_member(household_id) and (not private or owner_user_id = auth.uid()));
create policy tx_insert on transactions for insert
  with check (is_member(household_id) and (not private or owner_user_id = auth.uid()));
create policy tx_update on transactions for update
  using (is_member(household_id) and (not private or owner_user_id = auth.uid()))
  with check (is_member(household_id) and (not private or owner_user_id = auth.uid()));
create policy tx_delete on transactions for delete
  using (is_member(household_id) and (not private or owner_user_id = auth.uid()));

-- ---------- 가구·구성원 설정 ----------
alter table households
  add column if not exists business_tax_rate numeric(4,1) not null default 10,  -- 매출 중 세금으로 떼어둘 비율(%)
  add column if not exists business_keywords text[] not null default '{}';       -- 사업 계좌 알림을 알아보는 말 (은행 앱 이름, 계좌 끝자리)
alter table household_members
  add column if not exists annual_salary bigint;                                 -- 연말정산 25% 계산용 총급여

-- ---------- 이체도 받는 사람별로 기억 ----------
alter table merchant_rules add column if not exists kind text check (kind is null or kind in ('expense', 'income', 'transfer'));

-- ---------- 뱅크샐러드 분류 → 우리 분류 ----------
create table if not exists category_maps (
  household_id uuid not null references households(id) on delete cascade,
  bs_category text not null,           -- "대분류/소분류" 또는 "대분류"
  major text not null,
  minor text,
  primary key (household_id, bs_category)
);

-- ---------- 반복 거래 (자동이체, 용돈 지급 등) ----------
create table if not exists recurring_rules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete set null,
  name text not null,
  kind text not null default 'expense' check (kind in ('expense', 'income', 'transfer')),
  amount bigint not null check (amount > 0),
  major text not null default '미분류',
  minor text,
  day_of_month int not null default 1 check (day_of_month between 1 and 31),
  fixed boolean not null default true,
  business boolean not null default false,
  start_month date not null default date_trunc('month', now())::date,
  end_month date,
  last_generated date,                 -- 마지막으로 만든 달 (1일)
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- RLS ----------
alter table cards enable row level security;
alter table category_maps enable row level security;
alter table recurring_rules enable row level security;

drop policy if exists cards_rw on cards;
create policy cards_rw on cards for all using (is_member(household_id)) with check (is_member(household_id));
drop policy if exists category_maps_rw on category_maps;
create policy category_maps_rw on category_maps for all using (is_member(household_id)) with check (is_member(household_id));
drop policy if exists recurring_rw on recurring_rules;
create policy recurring_rw on recurring_rules for all using (is_member(household_id)) with check (is_member(household_id));

-- =================================================================
-- 거래가 어느 카드인지 (card_id 가 없으면 결제수단 이름으로 찾는다)
-- =================================================================
create or replace function tx_card(t transactions)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    t.card_id,
    (select c.id from cards c
      where c.household_id = t.household_id and c.active
        and t.method is not null and t.method = any(c.method_aliases)
        and (c.owner_user_id is null or c.owner_user_id = t.owner_user_id)
      order by (c.owner_user_id = t.owner_user_id) desc nulls last
      limit 1)
  );
$$;

-- 카드별 사용액 (숨김 거래 포함, 합계만 돌려준다)
create or replace function card_usage(p_from timestamptz, p_to timestamptz)
returns table(card_id uuid, amount bigint)
language sql stable security definer set search_path = public as $$
  with me as (select household_id from household_members where user_id = auth.uid())
  select tx_card(t) as card_id,
         sum(case when t.kind = 'refund' then -t.amount else t.amount end)::bigint
  from transactions t
  where t.household_id = (select household_id from me)
    and t.kind in ('expense', 'refund') and not t.business
    and t.occurred_at >= p_from and t.occurred_at < p_to
    and tx_card(t) is not null
  group by 1;
$$;

-- 카드별 결제 예정액 (일시불 + 할부 회차, 숨김 거래 포함, 합계만)
create or replace function card_bills(p_from date, p_to date)
returns table(card_id uuid, bill_month date, lump bigint, installment bigint, installment_left bigint)
language sql stable security definer set search_path = public as $$
  with me as (select household_id from household_members where user_id = auth.uid()),
  tx as (
    select t.*, c.id as cid, c.cycle_start_day, c.cycle_month_offset,
           greatest(coalesce(t.installment_months, 1), 1) as n,
           -- 사용일이 속한 사용 기간의 결제월
           (date_trunc('month', (t.occurred_at at time zone 'Asia/Seoul') - make_interval(days => c.cycle_start_day - 1))
             + make_interval(months => c.cycle_month_offset))::date as first_bill
    from transactions t
    join cards c on c.id = tx_card(t)
    where t.household_id = (select household_id from me)
      and c.card_type = 'credit'
      and t.kind in ('expense', 'refund') and not t.business
      and t.occurred_at >= (p_from - interval '62 months')
  ),
  parts as (
    select cid, (first_bill + make_interval(months => i))::date as bill_month, n, i,
           case when kind = 'refund' then -amount
                when n = 1 then amount
                else (amount / n) + case when i = 0 then amount - (amount / n) * n else 0 end end as part,
           -- 이 회차 뒤에 남은 할부금
           case when n > 1 and kind <> 'refund' then amount - ((amount / n) * (i + 1) + (amount - (amount / n) * n)) else 0 end as left_after
    from tx, generate_series(0, n - 1) as i
  )
  select cid, bill_month,
         coalesce(sum(part) filter (where n = 1), 0)::bigint,
         coalesce(sum(part) filter (where n > 1), 0)::bigint,
         coalesce(sum(left_after) filter (where n > 1), 0)::bigint
  from parts
  where bill_month >= p_from and bill_month < p_to
  group by 1, 2;
$$;

grant execute on function card_usage(timestamptz, timestamptz) to authenticated;
grant execute on function card_bills(date, date) to authenticated;

-- =================================================================
-- 반복 거래 만들기: 날짜가 된 달의 거래를 넣는다 (같은 달 두 번 안 들어감)
-- =================================================================
create or replace function generate_recurring(p_household uuid default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  r recurring_rules;
  m date;
  today date := (now() at time zone 'Asia/Seoul')::date;
  d date;
  made int := 0;
begin
  if p_household is not null and not is_member(p_household) then
    raise exception 'not a member';
  end if;
  for r in select * from recurring_rules
           where active and (p_household is null or household_id = p_household) loop
    m := greatest(r.start_month, coalesce((r.last_generated + interval '1 month')::date, r.start_month));
    while m <= date_trunc('month', today)::date and (r.end_month is null or m <= r.end_month) loop
      d := least(m + (r.day_of_month - 1), (m + interval '1 month' - interval '1 day')::date);
      exit when d > today;
      insert into transactions(household_id, owner_user_id, occurred_at, kind, amount, major, minor, merchant,
                               fixed, business, scope, source, recurring_id, dedupe_key)
      values (r.household_id, r.owner_user_id, (d + time '09:00') at time zone 'Asia/Seoul', r.kind, r.amount,
              r.major, r.minor, r.name, r.fixed, r.business, 'shared', 'manual', r.id,
              'rec:' || r.id || ':' || to_char(m, 'YYYY-MM'))
      on conflict (household_id, dedupe_key) where dedupe_key is not null do nothing;
      made := made + 1;
      update recurring_rules set last_generated = m where id = r.id;
      m := (m + interval '1 month')::date;
    end loop;
  end loop;
  return made;
end $$;

grant execute on function generate_recurring(uuid) to authenticated;

-- 매일 00:10 (한국 시간) 에 반복 거래 생성
create extension if not exists pg_cron;
select cron.unschedule('generate-recurring') where exists (select 1 from cron.job where jobname = 'generate-recurring');
select cron.schedule('generate-recurring', '10 15 * * *', $$ select generate_recurring(null); $$);

-- Realtime
do $$
begin
  alter publication supabase_realtime add table cards;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table recurring_rules;
exception when duplicate_object then null;
end $$;
