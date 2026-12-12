-- 사업용 대출: 사업 장부에서 따로 관리하고, 가계부에는 납부일만 보여준다
alter table loans add column if not exists business boolean not null default false;

-- 이름에 '정책자금'이 들어간 대출(관광기금, 중소기업 육성자금)은 사업용으로
update loans set business = true where name like '%정책자금%' and not business;
