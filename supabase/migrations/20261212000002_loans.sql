-- =================================================================
-- 대출: 대출 정보 · 금리 이력 · 시장 기준금리 · 상환 기록
-- 대출 상환은 "지출"이 아니다. 원금은 빚이 줄어드는 것(자산 이동), 이자만 비용.
-- 그래서 거래 종류(kind)에 'repayment' 를 따로 두고 원금/이자를 나눠 저장한다.
-- =================================================================

-- ---------- 시장 기준금리 (모든 가족이 같이 쓰는 공개 데이터) ----------
-- index_code: cofix_new(신규취급액), cofix_balance(잔액), cofix_new_balance(신잔액), cd91(CD 91일물)
create table if not exists base_rates (
  index_code text not null,
  effective_date date not null,      -- 공시일(이 날부터 적용)
  ref_period text,                    -- 대상월 등 (예: 2026/10)
  rate numeric(6,3) not null,         -- 연 %
  source text,
  fetched_at timestamptz not null default now(),
  primary key (index_code, effective_date)
);
alter table base_rates enable row level security;
drop policy if exists base_rates_read on base_rates;
create policy base_rates_read on base_rates for select using (true);
-- 쓰기는 rates-sync 함수(service role)만

-- ---------- 대출 ----------
create table if not exists loans (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete set null, -- null 이면 공동
  name text not null,                  -- 예: 주택담보대출
  lender text,                         -- 예: 신한은행
  principal bigint not null check (principal > 0),   -- 대출 원금
  start_date date not null,            -- 대출일(실행일)
  term_months int not null check (term_months > 0),  -- 총 대출기간 (거치기간 포함)
  grace_months int not null default 0 check (grace_months >= 0), -- 거치기간 (이자만 냄)
  method text not null default 'equal_payment'
    check (method in ('equal_payment', 'equal_principal', 'bullet')), -- 원리금균등 / 원금균등 / 만기일시
  pay_interval_months int not null default 1 check (pay_interval_months in (1, 2, 3, 6, 12)), -- 납부 주기
  pay_day int not null default 0 check (pay_day between 0 and 31), -- 납부일 (0 = 대출일과 같은 날)
  rate_type text not null default 'fixed' check (rate_type in ('fixed', 'variable', 'mixed')), -- 고정 / 변동 / 혼합
  fixed_rate numeric(6,3),             -- 고정금리 (연 %). 혼합형은 고정기간 동안의 금리
  fixed_months int,                    -- 혼합형: 처음 고정 기간(개월)
  base_index text check (base_index in ('cofix_new', 'cofix_balance', 'cofix_new_balance', 'cd91', 'manual')),
  spread numeric(6,3),                 -- 가산금리 (연 %, 우대금리 차감 후)
  reset_months int check (reset_months in (1, 3, 6, 12)), -- 변동 주기
  closed boolean not null default false,
  memo text,
  created_at timestamptz not null default now()
);
create index if not exists loans_household on loans(household_id);

-- ---------- 실제 적용 금리 (은행이 알려준 금리로 덮어쓰기) ----------
create table if not exists loan_rate_overrides (
  loan_id uuid not null references loans(id) on delete cascade,
  effective_date date not null,
  rate numeric(6,3) not null,
  memo text,
  primary key (loan_id, effective_date)
);

-- ---------- 중도상환 ----------
create table if not exists loan_prepayments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references loans(id) on delete cascade,
  paid_on date not null,
  amount bigint not null check (amount > 0),
  fee bigint not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- 거래에 대출 상환 연결 ----------
alter table transactions drop constraint if exists transactions_kind_check;
alter table transactions add constraint transactions_kind_check
  check (kind in ('expense', 'income', 'transfer', 'repayment'));
alter table transactions add column if not exists loan_id uuid references loans(id) on delete set null;
alter table transactions add column if not exists principal_part bigint;
alter table transactions add column if not exists interest_part bigint;
create index if not exists transactions_loan on transactions(loan_id) where loan_id is not null;

-- ---------- RLS ----------
alter table loans enable row level security;
alter table loan_rate_overrides enable row level security;
alter table loan_prepayments enable row level security;

drop policy if exists loans_rw on loans;
create policy loans_rw on loans for all using (is_member(household_id)) with check (is_member(household_id));

create or replace function loan_member(lid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from loans l where l.id = lid and is_member(l.household_id));
$$;

drop policy if exists overrides_rw on loan_rate_overrides;
create policy overrides_rw on loan_rate_overrides for all using (loan_member(loan_id)) with check (loan_member(loan_id));
drop policy if exists prepay_rw on loan_prepayments;
create policy prepay_rw on loan_prepayments for all using (loan_member(loan_id)) with check (loan_member(loan_id));

-- 실시간: 대출 정보가 바뀌면 배우자 화면에도 반영
do $$
begin
  alter publication supabase_realtime add table loans;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table base_rates;
exception when duplicate_object then null;
end $$;
