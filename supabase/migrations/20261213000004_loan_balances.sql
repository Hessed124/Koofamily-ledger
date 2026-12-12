-- =================================================================
-- 대출 실제 잔액 기록
-- 계산한 상환 스케줄은 은행 고지액과 회차마다 조금씩 달라(일할 이자, 휴일, 우대 변동) 쌓이면 어긋난다.
-- 그래서 은행 앱에서 본 "남은 원금"을 날짜와 함께 적어 두고, 그 이후 상환 기록의 원금만큼만 줄인다.
-- =================================================================
create table if not exists loan_balances (
  loan_id uuid not null references loans(id) on delete cascade,
  as_of date not null,          -- 이 날 기준
  balance bigint not null check (balance >= 0), -- 남은 원금
  memo text,
  created_at timestamptz not null default now(),
  primary key (loan_id, as_of)
);
alter table loan_balances enable row level security;
drop policy if exists balances_rw on loan_balances;
create policy balances_rw on loan_balances for all using (loan_member(loan_id)) with check (loan_member(loan_id));
