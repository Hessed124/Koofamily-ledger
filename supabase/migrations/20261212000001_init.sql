-- =================================================================
-- Koofamily-ledger 초기 스키마
-- 가족(household) 단위로 데이터를 공유한다. 남편·아내가 같은 household 구성원.
-- =================================================================

create extension if not exists pgcrypto;

-- ---------- 가족 ----------
create table if not exists households (
  id uuid primary key default gen_random_uuid(),
  name text not null default '구씨네',
  invite_code text not null unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 6)),
  monthly_income_target bigint,
  created_at timestamptz not null default now()
);

-- ---------- 구성원 ----------
create table if not exists household_members (
  household_id uuid not null references households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  color text not null default '#C45A3A',
  created_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create unique index if not exists household_members_user_idx on household_members(user_id);

-- ---------- 알림 수신 토큰 ----------
-- MacroDroid 가 알림을 보낼 때 쓰는 개인 토큰 (비밀번호처럼 취급).
-- RLS 를 켜고 정책을 두지 않아 앱에서 직접 읽을 수 없다. 본인 토큰은 my_ingest_token() 으로만 조회.
create table if not exists ingest_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  household_id uuid not null references households(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);

-- ---------- 거래 내역 ----------
create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  owner_user_id uuid references auth.users(id) on delete set null,
  occurred_at timestamptz not null,
  kind text not null check (kind in ('expense', 'income', 'transfer')),
  amount bigint not null check (amount >= 0),
  major text not null default '미분류',
  minor text,
  merchant text not null default '',
  method text,
  memo text,
  scope text not null default 'shared' check (scope in ('shared', 'personal')),
  fixed boolean not null default false,          -- 고정비 여부 (월세·보험·통신 등)
  source text not null default 'manual' check (source in ('manual', 'notification', 'banksalad')),
  raw text,                                       -- 원본 알림 문구 (파싱 확인용)
  dedupe_key text,
  created_at timestamptz not null default now()
);

create index if not exists transactions_household_time on transactions(household_id, occurred_at desc);
create unique index if not exists transactions_dedupe on transactions(household_id, dedupe_key) where dedupe_key is not null;

-- ---------- 예산 (대분류별 월 예산) ----------
create table if not exists budgets (
  household_id uuid not null references households(id) on delete cascade,
  major text not null,
  monthly_amount bigint not null check (monthly_amount >= 0),
  primary key (household_id, major)
);

-- ---------- 가맹점 → 카테고리 학습 ----------
-- 사용자가 카테고리를 고치면 같은 가맹점은 다음부터 그 카테고리로 들어온다.
create table if not exists merchant_rules (
  household_id uuid not null references households(id) on delete cascade,
  merchant text not null,
  major text not null,
  minor text,
  fixed boolean not null default false,
  primary key (household_id, merchant)
);

-- =================================================================
-- RLS
-- =================================================================
create or replace function is_member(hid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from household_members where household_id = hid and user_id = auth.uid());
$$;

alter table households enable row level security;
alter table household_members enable row level security;
alter table transactions enable row level security;
alter table budgets enable row level security;
alter table merchant_rules enable row level security;
alter table ingest_tokens enable row level security;

drop policy if exists households_rw on households;
create policy households_rw on households for all using (is_member(id)) with check (is_member(id));

drop policy if exists members_read on household_members;
create policy members_read on household_members for select using (is_member(household_id));
drop policy if exists members_update_self on household_members;
create policy members_update_self on household_members for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists tx_rw on transactions;
create policy tx_rw on transactions for all using (is_member(household_id)) with check (is_member(household_id));

drop policy if exists budgets_rw on budgets;
create policy budgets_rw on budgets for all using (is_member(household_id)) with check (is_member(household_id));

drop policy if exists rules_rw on merchant_rules;
create policy rules_rw on merchant_rules for all using (is_member(household_id)) with check (is_member(household_id));

create or replace function my_ingest_token()
returns uuid language sql stable security definer set search_path = public as $$
  select token from ingest_tokens where user_id = auth.uid();
$$;

create or replace function rotate_ingest_token()
returns uuid language sql security definer set search_path = public as $$
  update ingest_tokens set token = gen_random_uuid() where user_id = auth.uid() returning token;
$$;

-- =================================================================
-- 가족 만들기 / 초대 코드로 참여
-- =================================================================
create or replace function create_household(p_name text, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from household_members where user_id = auth.uid()) then
    raise exception '이미 가족에 속해 있어요';
  end if;
  insert into households(name) values (coalesce(nullif(p_name, ''), '구씨네')) returning id into hid;
  insert into household_members(household_id, user_id, display_name, color)
    values (hid, auth.uid(), p_display_name, '#C45A3A');
  insert into ingest_tokens(user_id, household_id) values (auth.uid(), hid);
  return hid;
end $$;

create or replace function join_household(p_code text, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from household_members where user_id = auth.uid()) then
    raise exception '이미 가족에 속해 있어요';
  end if;
  select id into hid from households where invite_code = upper(trim(p_code));
  if hid is null then raise exception '초대 코드가 올바르지 않아요'; end if;
  insert into household_members(household_id, user_id, display_name, color)
    values (hid, auth.uid(), p_display_name, '#5C7A6E');
  insert into ingest_tokens(user_id, household_id) values (auth.uid(), hid);
  return hid;
end $$;

grant execute on function create_household(text, text) to authenticated;
grant execute on function join_household(text, text) to authenticated;
grant execute on function my_ingest_token() to authenticated;
grant execute on function rotate_ingest_token() to authenticated;

-- =================================================================
-- Realtime: 남편이 결제하면 아내 화면에도 바로 반영
-- =================================================================
do $$
begin
  alter publication supabase_realtime add table transactions;
exception when duplicate_object then null;
end $$;
