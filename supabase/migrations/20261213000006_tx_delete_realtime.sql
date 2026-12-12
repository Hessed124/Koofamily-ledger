-- 내역을 지웠을 때 실시간 알림에 household_id 가 실려야 가족 필터에 걸려 다른 폰 화면에서도 바로 사라진다.
-- (기본값은 지운 줄의 id 만 보내서 household_id=eq.… 필터를 통과하지 못했다)
alter table transactions replica identity full;
