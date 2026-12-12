-- 편의점 내역 옮기기 (000007 은 '카페/간식' 대분류가 있을 때만 동작했다).
-- 가족 분류에서 카페/간식이 있는 곳으로: 대분류면 카페/간식 › 편의점, 다른 대분류의 소분류면 그 대분류 › 카페/간식
with target as (
  select distinct on (household_id) household_id,
         case when minor = '' then '카페/간식' else major end as major,
         case when minor = '' then '편의점' else '카페/간식' end as minor
  from categories
  where kind = 'expense' and ((major = '카페/간식' and minor = '') or minor = '카페/간식')
  order by household_id, (minor = '')
)
update transactions t set major = g.major, minor = g.minor, fixed = false
from target g
where t.household_id = g.household_id
  and t.kind in ('expense', 'refund') and not coalesce(t.business, false)
  and t.merchant ~* '(gs25|\mcu\M|씨유|세븐일레븐|7-eleven|이마트24|emart24|미니스톱|편의점)'
  and not exists (select 1 from merchant_rules r where r.household_id = t.household_id and r.merchant = t.merchant);
