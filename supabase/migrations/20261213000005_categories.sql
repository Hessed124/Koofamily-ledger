-- =================================================================
-- 분류(대분류·소분류)를 가족별로 관리 — 뱅크샐러드 분류를 따른다
--  * categories: 가족별 분류 목록. minor = '' 인 줄이 대분류, 나머지는 소분류
--  * 기본 목록은 뱅크샐러드식 이름. 엑셀에서 새 뱅크샐러드 분류가 나오면 앱이 자동으로 추가한다
--  * 이름 바꾸기·삭제는 rename_category / delete_category 로 내역·예산·규칙까지 한 번에 바꾼다
--    (상대의 숨김 내역도 같이 바뀌어야 해서 security definer)
--  * 뱅크샐러드 대분류/소분류를 따로 저장 (bs_category = 대분류, bs_minor = 소분류)
-- =================================================================

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  kind text not null check (kind in ('expense', 'income')),
  major text not null,
  minor text not null default '',      -- '' 이면 대분류 줄
  color text,
  fixed boolean not null default false,   -- 지출: 기본 고정비
  regular boolean not null default false, -- 수입: 정기 수입
  system boolean not null default false,  -- 앱 기능이 쓰는 분류 (이름 변경·삭제 불가)
  sort int not null default 0,
  created_at timestamptz not null default now(),
  unique (household_id, kind, major, minor)
);
create index if not exists categories_household on categories(household_id);
alter table categories enable row level security;
drop policy if exists categories_rw on categories;
create policy categories_rw on categories for all using (is_member(household_id)) with check (is_member(household_id));
do $$ begin
  alter publication supabase_realtime add table categories;
exception when others then null; end $$;

-- ---------- 기본 분류 ----------
create or replace function seed_categories(p_household uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not is_member(p_household) then
    raise exception 'not allowed';
  end if;
  insert into categories (household_id, kind, major, minor, color, fixed, regular, system, sort)
  select p_household, d.kind, d.major, d.minor, d.color, d.fixed, d.regular, d.system, d.sort
  from (values
    ('expense','식비','','#C45A3A',false,false,false,10),
    ('expense','식비','외식',null,false,false,false,11),('expense','식비','배달',null,false,false,false,12),
    ('expense','식비','식재료(오프라인)',null,false,false,false,13),('expense','식비','식재료(온라인)',null,false,false,false,14),
    ('expense','식비','간식',null,false,false,false,15),
    ('expense','카페/간식','','#B8964F',false,false,false,20),
    ('expense','카페/간식','커피/음료',null,false,false,false,21),('expense','카페/간식','베이커리',null,false,false,false,22),
    ('expense','카페/간식','디저트',null,false,false,false,23),
    ('expense','술/유흥','','#8E4A5A',false,false,false,30),
    ('expense','술/유흥','술집',null,false,false,false,31),('expense','술/유흥','유흥',null,false,false,false,32),
    ('expense','생활','','#8B9F6B',false,false,false,40),
    ('expense','생활','생필품',null,false,false,false,41),('expense','생활','다이소',null,false,false,false,42),
    ('expense','생활','세탁',null,false,false,false,43),
    ('expense','쇼핑','','#D9826A',false,false,false,50),
    ('expense','쇼핑','온라인쇼핑',null,false,false,false,51),('expense','쇼핑','의류',null,false,false,false,52),
    ('expense','쇼핑','가구/가전/홈데코',null,false,false,false,53),('expense','쇼핑','잡화',null,false,false,false,54),
    ('expense','미용','','#D48BA0',false,false,false,60),
    ('expense','미용','미용실',null,false,false,false,61),('expense','미용','화장품',null,false,false,false,62),
    ('expense','미용','네일',null,false,false,false,63),
    ('expense','교통','','#5C7A6E',false,false,false,70),
    ('expense','교통','대중교통',null,false,false,false,71),('expense','교통','택시',null,false,false,false,72),
    ('expense','자동차','','#3F5F73',false,false,false,80),
    ('expense','자동차','주유',null,false,false,false,81),('expense','자동차','주차',null,false,false,false,82),
    ('expense','자동차','통행료',null,false,false,false,83),('expense','자동차','정비/수리',null,false,false,false,84),
    ('expense','주거/통신','','#6B5F52',true,false,false,90),
    ('expense','주거/통신','관리비',null,false,false,false,91),('expense','주거/통신','월세',null,false,false,false,92),
    ('expense','주거/통신','휴대폰',null,false,false,false,93),('expense','주거/통신','인터넷/TV',null,false,false,false,94),
    ('expense','주거/통신','전기세',null,false,false,false,95),('expense','주거/통신','가스비',null,false,false,false,96),
    ('expense','주거/통신','수도세',null,false,false,false,97),
    ('expense','금융','','#4A6A8A',true,false,false,100),
    ('expense','금융','보험',null,false,false,false,101),('expense','금융','이자/대출',null,false,false,false,102),
    ('expense','금융','수수료',null,false,false,false,103),
    ('expense','의료/건강','','#7AA095',false,false,false,110),
    ('expense','의료/건강','병원비',null,false,false,false,111),('expense','의료/건강','약국',null,false,false,false,112),
    ('expense','의료/건강','운동',null,false,false,false,113),
    ('expense','자녀/육아','','#C49445',false,false,false,120),
    ('expense','자녀/육아','교육비',null,false,false,false,121),('expense','자녀/육아','육아용품',null,false,false,false,122),
    ('expense','자녀/육아','어린이집/유치원',null,false,false,false,123),
    ('expense','교육/학습','','#A9873C',false,false,false,130),
    ('expense','교육/학습','학원/강의',null,false,false,false,131),('expense','교육/학습','도서',null,false,false,false,132),
    ('expense','문화/여가','','#E07659',false,false,false,140),
    ('expense','문화/여가','구독',null,false,false,false,141),('expense','문화/여가','영화/공연',null,false,false,false,142),
    ('expense','문화/여가','취미',null,false,false,false,143),('expense','문화/여가','놀이/체험',null,false,false,false,144),
    ('expense','여행/숙박','','#C76B4F',false,false,false,150),
    ('expense','여행/숙박','숙박',null,false,false,false,151),('expense','여행/숙박','항공',null,false,false,false,152),
    ('expense','여행/숙박','여행',null,false,false,false,153),
    ('expense','반려동물','','#9C7B5B',false,false,false,160),
    ('expense','반려동물','사료/용품',null,false,false,false,161),('expense','반려동물','동물병원',null,false,false,false,162),
    ('expense','경조/선물','','#B23A3A',false,false,false,170),
    ('expense','경조/선물','경조사',null,false,false,false,171),('expense','경조/선물','선물',null,false,false,false,172),
    ('expense','경조/선물','부모님 용돈',null,false,false,false,173),
    ('expense','기부/헌금','','#7D6B8F',false,false,false,180),
    ('expense','기부/헌금','기부/후원',null,false,false,false,181),('expense','기부/헌금','헌금',null,false,false,false,182),
    ('expense','용돈','','#7C8FA6',true,false,true,190),
    ('expense','미분류','','#9A8B7B',false,false,true,999),
    ('income','급여','','#5C7A6E',false,true,false,10),
    ('income','급여','남편 급여',null,false,false,false,11),('income','급여','아내 급여',null,false,false,false,12),
    ('income','수당','','#7AA095',false,true,false,20),
    ('income','수당','부모급여',null,false,false,false,21),('income','수당','아동수당',null,false,false,false,22),
    ('income','수당','기타 수당',null,false,false,false,23),
    ('income','사업소득','','#8FAE9F',false,true,true,30),
    ('income','성과급·상여','','#B8964F',false,false,false,40),
    ('income','성과급·상여','성과급',null,false,false,false,41),('income','성과급·상여','명절 상여',null,false,false,false,42),
    ('income','성과급·상여','인센티브',null,false,false,false,43),
    ('income','연말정산 환급','','#C49445',false,false,false,50),
    ('income','부수입','','#D9826A',false,false,false,60),
    ('income','부수입','강의·원고료',null,false,false,false,61),('income','부수입','중고거래',null,false,false,false,62),
    ('income','부수입','기타',null,false,false,false,63),
    ('income','금융수입','','#4A6A8A',false,false,false,70),
    ('income','금융수입','이자',null,false,false,false,71),('income','금융수입','배당',null,false,false,false,72),
    ('income','금융수입','캐시백',null,false,false,false,73),
    ('income','용돈','','#7C8FA6',false,false,false,80),
    ('income','기타수입','','#9A8B7B',false,false,true,999),
    ('income','기타수입','환급',null,false,false,false,1000),('income','기타수입','기타',null,false,false,false,1001)
  ) as d(kind, major, minor, color, fixed, regular, system, sort)
  on conflict (household_id, kind, major, minor) do nothing;
end;
$$;
revoke all on function seed_categories(uuid) from public, anon;
grant execute on function seed_categories(uuid) to authenticated;

-- ---------- 뱅크샐러드 대분류/소분류 따로 저장 ----------
alter table transactions add column if not exists bs_minor text;
-- 지금까지는 "대분류/소분류" 로 붙여 저장했다. 뱅크샐러드 대분류 이름 자체에 '/' 가 있어서 알려진 이름으로 먼저 자른다.
with known(m) as (values ('주거/통신'),('의료/건강'),('문화/여가'),('자녀/육아'),('경조/선물'),('기부/헌금'),('카페/간식'),
                         ('술/유흥'),('여행/숙박'),('교육/학습'),('뷰티/미용'),('패션/쇼핑'),('온라인/쇼핑')),
parts as (
  select t.id, t.bs_category s,
         (select k.m from known k where t.bs_category = k.m or t.bs_category like k.m || '/%' order by length(k.m) desc limit 1) two
  from transactions t
  where t.bs_category like '%/%' and t.bs_minor is null
)
update transactions t
set bs_category = coalesce(p.two, split_part(p.s, '/', 1)),
    bs_minor = nullif(substr(p.s, length(coalesce(p.two, split_part(p.s, '/', 1))) + 2), '')
from parts p
where t.id = p.id;

alter table category_maps add column if not exists bs_minor text not null default '';
alter table category_maps drop constraint if exists category_maps_pkey;
alter table category_maps add primary key (household_id, bs_category, bs_minor);

-- ---------- 기존 가족: 기본 분류 + 엑셀에 있던 뱅크샐러드 분류 ----------
select seed_categories(id) from households;

insert into categories (household_id, kind, major, minor, sort)
select distinct household_id, case when kind = 'income' then 'income' else 'expense' end, bs_category, '', 500
from transactions
where bs_category is not null and bs_category <> '미분류' and kind in ('expense', 'refund', 'income') and not coalesce(business, false)
on conflict (household_id, kind, major, minor) do nothing;

insert into categories (household_id, kind, major, minor, sort)
select distinct household_id, case when kind = 'income' then 'income' else 'expense' end, bs_category, bs_minor, 501
from transactions
where bs_category is not null and bs_category <> '미분류' and bs_minor is not null and bs_minor <> '미분류'
  and kind in ('expense', 'refund', 'income') and not coalesce(business, false)
on conflict (household_id, kind, major, minor) do nothing;

-- ---------- 기존 앱 분류 이름 → 새 이름 ----------
create or replace function _old_major(p text) returns text language sql immutable as $$
  select case p
    when '카페' then '카페/간식' when '주거·통신' then '주거/통신' when '보험·금융' then '금융'
    when '구독' then '문화/여가' when '의료·건강' then '의료/건강' when '자녀·교육' then '자녀/육아'
    when '여가·여행' then '문화/여가' when '경조사·선물' then '경조/선물' else p end
$$;

-- 지출: 대분류·소분류를 함께 옮긴다 (뱅크샐러드가 '미분류'로 둔 것·직접 입력한 것)
update transactions set
  major = case
    when major = '생활' and minor = '미용' then '미용'
    when major = '교통' and minor in ('주유', '주차·통행료') then '자동차'
    when major = '여가·여행' and minor in ('여행', '숙박') then '여행/숙박'
    else _old_major(major) end,
  minor = case
    when major = '식비' and minor = '장보기' then '식재료(오프라인)'
    when major = '카페' and minor = '커피' then '커피/음료'
    when major = '생활' and minor = '미용' then null
    when major = '쇼핑' and minor = '온라인' then '온라인쇼핑'
    when major = '쇼핑' and minor = '가전·가구' then '가구/가전/홈데코'
    when major = '교통' and minor = '주차·통행료' then '주차'
    when major = '주거·통신' and minor = '월세·관리비' then '관리비'
    when major = '주거·통신' and minor = '공과금' then null
    when major = '주거·통신' and minor = '통신비' then '휴대폰'
    when major = '주거·통신' and minor = '인터넷' then '인터넷/TV'
    when major = '보험·금융' and minor = '보험료' then '보험'
    when major = '보험·금융' and minor = '대출이자' then '이자/대출'
    when major = '구독' then '구독'
    when major = '의료·건강' and minor = '병원' then '병원비'
    when major = '자녀·교육' and minor in ('학원', '교재') then '교육비'
    when major = '여가·여행' and minor = '문화·공연' then '영화/공연'
    else minor end
where kind in ('expense', 'refund') and not coalesce(business, false);

-- 뱅크샐러드에서 온 내역은 뱅크샐러드 분류를 그대로 쓴다 (뱅크샐러드가 '미분류'로 둔 것만 앱 분류 유지)
update transactions t set major = t.bs_category,
  minor = coalesce(t.bs_minor, case when t.major = t.bs_category then t.minor end)
where t.source = 'banksalad' and t.bs_category is not null and t.bs_category <> '미분류'
  and t.kind in ('expense', 'refund', 'income') and not coalesce(t.business, false)
  and exists (select 1 from categories c where c.household_id = t.household_id
              and c.kind = case when t.kind = 'income' then 'income' else 'expense' end
              and c.major = t.bs_category and c.minor = '');

-- 목록에 없는 이름이 남았으면 분류로 추가 (내역을 잃지 않게)
insert into categories (household_id, kind, major, minor, sort)
select distinct household_id, case when kind = 'income' then 'income' else 'expense' end, major, '', 600
from transactions where kind in ('expense', 'refund', 'income') and not coalesce(business, false)
on conflict (household_id, kind, major, minor) do nothing;
insert into categories (household_id, kind, major, minor, sort)
select distinct household_id, case when kind = 'income' then 'income' else 'expense' end, major, minor, 601
from transactions where kind in ('expense', 'refund', 'income') and not coalesce(business, false) and minor is not null and minor <> ''
on conflict (household_id, kind, major, minor) do nothing;

update budgets set major = _old_major(major) where major <> _old_major(major)
  and not exists (select 1 from budgets b2 where b2.household_id = budgets.household_id and b2.major = _old_major(budgets.major));
update merchant_rules set major = _old_major(major) where coalesce(kind, 'expense') = 'expense';
update recurring_rules set major = _old_major(major) where kind = 'expense';
update category_maps set major = _old_major(major);
drop function _old_major(text);

-- ---------- 이름 바꾸기 (같은 이름이 있으면 합치기) ----------
create or replace function rename_category(
  p_household uuid, p_kind text, p_major text, p_minor text, p_new_major text, p_new_minor text
) returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int := 0;
  fallback text := case when p_kind = 'income' then '기타수입' else '미분류' end;
begin
  if not is_member(p_household) then raise exception 'not allowed'; end if;
  p_minor := coalesce(p_minor, '');
  p_new_major := btrim(p_new_major);
  p_new_minor := btrim(coalesce(p_new_minor, ''));
  if p_new_major = '' then raise exception '이름을 입력해 주세요'; end if;

  if p_minor = '' then
    -- 대분류
    if exists (select 1 from categories where household_id = p_household and kind = p_kind and major = p_major and minor = '' and system) then
      raise exception '앱 기능에 쓰이는 분류라 이름을 바꿀 수 없어요';
    end if;
    if p_new_major = p_major then return 0; end if;
    -- 합치기: 같은 이름의 대분류가 이미 있으면 소분류를 옮기고 원래 줄은 지운다
    insert into categories (household_id, kind, major, minor, color, fixed, regular, sort)
    select household_id, kind, p_new_major, minor, color, fixed, regular, sort
    from categories where household_id = p_household and kind = p_kind and major = p_major
    on conflict (household_id, kind, major, minor) do nothing;
    delete from categories where household_id = p_household and kind = p_kind and major = p_major;

    update transactions set major = p_new_major
    where household_id = p_household and major = p_major and not coalesce(business, false)
      and (case when p_kind = 'income' then kind = 'income' else kind in ('expense', 'refund') end);
    get diagnostics n = row_count;

    if p_kind = 'expense' then
      delete from budgets where household_id = p_household and major = p_major
        and exists (select 1 from budgets b where b.household_id = p_household and b.major = p_new_major);
      update budgets set major = p_new_major where household_id = p_household and major = p_major;
    end if;
    update merchant_rules set major = p_new_major where household_id = p_household and major = p_major
      and (case when p_kind = 'income' then kind = 'income' else coalesce(kind, 'expense') = 'expense' end);
    update recurring_rules set major = p_new_major where household_id = p_household and major = p_major and kind = p_kind;
    update category_maps set major = p_new_major where household_id = p_household and major = p_major;
    -- 다음 엑셀에서도 바뀐 이름으로 들어오게
    insert into category_maps (household_id, bs_category, bs_minor, major, minor) values (p_household, p_major, '', p_new_major, null)
    on conflict (household_id, bs_category, bs_minor) do update set major = excluded.major, minor = excluded.minor;
  else
    -- 소분류
    if p_new_minor = '' then raise exception '이름을 입력해 주세요'; end if;
    if p_new_minor = p_minor and p_new_major = p_major then return 0; end if;
    insert into categories (household_id, kind, major, minor, sort)
    select household_id, kind, p_new_major, p_new_minor, sort
    from categories where household_id = p_household and kind = p_kind and major = p_major and minor = p_minor
    on conflict (household_id, kind, major, minor) do nothing;
    delete from categories where household_id = p_household and kind = p_kind and major = p_major and minor = p_minor;

    update transactions set major = p_new_major, minor = p_new_minor
    where household_id = p_household and major = p_major and minor = p_minor and not coalesce(business, false)
      and (case when p_kind = 'income' then kind = 'income' else kind in ('expense', 'refund') end);
    get diagnostics n = row_count;
    update merchant_rules set major = p_new_major, minor = p_new_minor where household_id = p_household and major = p_major and minor = p_minor;
    update recurring_rules set major = p_new_major, minor = p_new_minor where household_id = p_household and major = p_major and minor = p_minor and kind = p_kind;
    update category_maps set major = p_new_major, minor = p_new_minor where household_id = p_household and major = p_major and minor = p_minor;
    insert into category_maps (household_id, bs_category, bs_minor, major, minor) values (p_household, p_major, p_minor, p_new_major, p_new_minor)
    on conflict (household_id, bs_category, bs_minor) do update set major = excluded.major, minor = excluded.minor;
  end if;
  return n;
end;
$$;
revoke all on function rename_category(uuid, text, text, text, text, text) from public, anon;
grant execute on function rename_category(uuid, text, text, text, text, text) to authenticated;

-- ---------- 삭제 (대분류: 내역은 미분류/기타수입으로, 소분류: 내역은 대분류만 남김) ----------
create or replace function delete_category(p_household uuid, p_kind text, p_major text, p_minor text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int := 0;
  fallback text := case when p_kind = 'income' then '기타수입' else '미분류' end;
begin
  if not is_member(p_household) then raise exception 'not allowed'; end if;
  p_minor := coalesce(p_minor, '');
  if p_minor = '' then
    if exists (select 1 from categories where household_id = p_household and kind = p_kind and major = p_major and minor = '' and system) then
      raise exception '앱 기능에 쓰이는 분류라 지울 수 없어요';
    end if;
    update transactions set major = fallback, minor = null
    where household_id = p_household and major = p_major and not coalesce(business, false)
      and (case when p_kind = 'income' then kind = 'income' else kind in ('expense', 'refund') end);
    get diagnostics n = row_count;
    delete from categories where household_id = p_household and kind = p_kind and major = p_major;
    if p_kind = 'expense' then delete from budgets where household_id = p_household and major = p_major; end if;
    delete from merchant_rules where household_id = p_household and major = p_major
      and (case when p_kind = 'income' then kind = 'income' else coalesce(kind, 'expense') = 'expense' end);
    update recurring_rules set major = fallback, minor = null where household_id = p_household and major = p_major and kind = p_kind;
    delete from category_maps where household_id = p_household and major = p_major;
    -- 다음 엑셀에서 다시 생기지 않게
    insert into category_maps (household_id, bs_category, bs_minor, major, minor) values (p_household, p_major, '', fallback, null)
    on conflict (household_id, bs_category, bs_minor) do update set major = excluded.major, minor = excluded.minor;
  else
    update transactions set minor = null
    where household_id = p_household and major = p_major and minor = p_minor and not coalesce(business, false)
      and (case when p_kind = 'income' then kind = 'income' else kind in ('expense', 'refund') end);
    get diagnostics n = row_count;
    delete from categories where household_id = p_household and kind = p_kind and major = p_major and minor = p_minor;
    update merchant_rules set minor = null where household_id = p_household and major = p_major and minor = p_minor;
    update recurring_rules set minor = null where household_id = p_household and major = p_major and minor = p_minor;
    update category_maps set minor = null where household_id = p_household and major = p_major and minor = p_minor;
    insert into category_maps (household_id, bs_category, bs_minor, major, minor) values (p_household, p_major, p_minor, p_major, null)
    on conflict (household_id, bs_category, bs_minor) do update set major = excluded.major, minor = excluded.minor;
  end if;
  return n;
end;
$$;
revoke all on function delete_category(uuid, text, text, text) from public, anon;
grant execute on function delete_category(uuid, text, text, text) to authenticated;
