-- 편의점 결제는 카페/간식 › 편의점 으로 (장보기 식재료와 구분)
insert into categories (household_id, kind, major, minor, sort)
select h.id, 'expense', '카페/간식', '편의점', 24
from households h
where exists (select 1 from categories c where c.household_id = h.id and c.kind = 'expense' and c.major = '카페/간식' and c.minor = '')
on conflict (household_id, kind, major, minor) do nothing;

-- 이미 들어온 편의점 내역도 옮긴다 (가족이 가게별 규칙으로 직접 정한 것은 그대로)
update transactions t set major = '카페/간식', minor = '편의점', fixed = false
where t.kind in ('expense', 'refund') and not coalesce(t.business, false)
  and t.merchant ~* '(gs25|\mcu\M|씨유|세븐일레븐|7-eleven|이마트24|emart24|미니스톱|편의점)'
  and exists (select 1 from categories c where c.household_id = t.household_id and c.kind = 'expense' and c.major = '카페/간식' and c.minor = '편의점')
  and not exists (select 1 from merchant_rules r where r.household_id = t.household_id and r.merchant = t.merchant);
