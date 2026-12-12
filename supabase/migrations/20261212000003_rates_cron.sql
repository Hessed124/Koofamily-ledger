-- =================================================================
-- 기준금리 자동 갱신: 매일 두 번 rates-sync 함수 호출
--   09:30 KST (CD 91일물 전일 값) / 16:10 KST (COFIX 공시일 15시 공시 반영)
-- Authorization 의 키는 공개용 anon 키(앱에도 들어 있는 값)다.
-- =================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('rates-sync') where exists (select 1 from cron.job where jobname = 'rates-sync');

select cron.schedule(
  'rates-sync',
  '30 0,7 * * *',
  $$
  select net.http_post(
    url := 'https://fcwaaekgkqitiksaquuj.supabase.co/functions/v1/rates-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZjd2FhZWtna3FpdGlrc2FxdXVqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcwNTMxOTUsImV4cCI6MjExMjYyOTE5NX0.x8zV2AGEPCuhG-3Q9Ii8jXDs7WLsR7COD-IkUeVUq34'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
