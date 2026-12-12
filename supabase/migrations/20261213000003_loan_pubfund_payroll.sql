-- =================================================================
-- 대출 보강
--  1) 공공자금관리기금 융자계정 변동금리(분기 고시, 재정경제부) 기준금리 추가
--     관광진흥개발기금 등 정책자금이 이 금리를 기준으로 쓴다. 분기 첫날(1/1, 4/1, 7/1, 10/1)부터 바뀐다.
--     관광기금: 기준금리 하한 2.25%, 중소기업 0.75%p / 조건 충족 시 1.25%p 우대 → 가산금리 칸에 -1.25 입력
--  2) 기준금리 하한(base_floor)
--  3) 급여 공제 대출(payroll_deduction): 사학연금 대여처럼 월급에서 먼저 빠지고 들어오는 대출.
--     통장에서 따로 나가지 않으므로 "다가오는 결제"·"상환 예정"에서 뺀다. (월급이 이미 공제 후 금액으로 들어와 이중 계산되지 않는다)
-- =================================================================

alter table loans drop constraint if exists loans_base_index_check;
alter table loans add constraint loans_base_index_check
  check (base_index in ('cofix_new', 'cofix_balance', 'cofix_new_balance', 'cd91', 'pubfund', 'manual'));
alter table loans add column if not exists base_floor numeric(6,3);
alter table loans add column if not exists payroll_deduction boolean not null default false;

-- 재정경제부 「분기 적용 공공자금관리기금 금리 공지」 붙임2 (07.1.1. 이후 사업) 의 대출금리
insert into base_rates (index_code, effective_date, ref_period, rate, source) values
  ('pubfund', '2024-04-01', '2024/2Q', 3.33, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2024-07-01', '2024/3Q', 3.43, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2024-10-01', '2024/4Q', 3.03, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2025-01-01', '2025/1Q', 2.87, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2025-04-01', '2025/2Q', 2.70, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2025-07-01', '2025/3Q', 2.53, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2025-10-01', '2025/4Q', 2.60, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2026-01-01', '2026/1Q', 2.96, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2026-04-01', '2026/2Q', 3.39, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2026-07-01', '2026/3Q', 3.80, 'mofe.go.kr 공자기금 금리 공지'),
  ('pubfund', '2026-10-01', '2026/4Q', 4.08, 'mofe.go.kr 공자기금 금리 공지')
on conflict (index_code, effective_date) do nothing;

-- 새 분기 금리는 공지(분기 시작 전날쯤)를 보고 앱에서 입력한다. 가족 구성원이면 누구나, 공자기금 금리만, 분기 첫날로만.
create or replace function add_pubfund_rate(p_quarter_start date, p_rate numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not exists (select 1 from household_members where user_id = auth.uid()) then
    raise exception 'not allowed';
  end if;
  if extract(day from p_quarter_start) <> 1 or extract(month from p_quarter_start)::int not in (1, 4, 7, 10) then
    raise exception '분기 첫날(1/1, 4/1, 7/1, 10/1)만 입력할 수 있어요';
  end if;
  if p_rate <= 0 or p_rate > 20 then
    raise exception '금리가 이상해요';
  end if;
  insert into base_rates (index_code, effective_date, ref_period, rate, source)
  values ('pubfund', p_quarter_start,
          to_char(p_quarter_start, 'YYYY') || '/' || ((extract(month from p_quarter_start)::int + 2) / 3) || 'Q',
          p_rate, '앱에서 입력')
  on conflict (index_code, effective_date) do update set rate = excluded.rate, source = excluded.source, fetched_at = now();
end;
$$;
revoke all on function add_pubfund_rate(date, numeric) from public, anon;
grant execute on function add_pubfund_rate(date, numeric) to authenticated;
