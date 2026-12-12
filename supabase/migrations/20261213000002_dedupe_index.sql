-- 엑셀 가져오기 실패 수정:
-- 부분 인덱스(where dedupe_key is not null)는 upsert(on conflict household_id,dedupe_key)가 찾지 못해
-- "no unique or exclusion constraint matching the ON CONFLICT specification" 오류가 났다.
-- 일반 유니크 인덱스로 바꾼다. (dedupe_key 가 null 인 행은 여러 개여도 서로 다르게 취급되어 그대로 허용된다)
create unique index if not exists transactions_dedupe_full on transactions(household_id, dedupe_key);
drop index if exists transactions_dedupe;
