# Koofamily-ledger (구씨네 가계부) 작업 규칙

부부(남편·아내)가 함께 쓰는 가계부. 목적은 **돈의 흐름을 보는 것**.
airbnb-ledger(`../가계부`)와 같은 구조(Vite + React + TS PWA, Supabase, GitHub Pages)를 따른다.

## 저장소
- 사용하는 저장소: **https://github.com/Hessed124/Koofamily-ledger** (`origin`, 기본 브랜치 `main`)

## 최신화 점검 (각 단계마다 반드시 실행)
아래 Git 작업 흐름의 **모든 단계(1~5) 직전**에 로컬 코드가 GitHub 최신 상태인지 점검한다.

```
git fetch origin
git status -sb                                         # 미커밋 변경, 현재 브랜치 확인
git rev-list --left-right --count HEAD...origin/main   # "앞섬  뒤처짐" 커밋 수
```

- **뒤처짐 0** → 그대로 진행.
- **뒤처짐 > 0** (다른 기기·사람이 먼저 push함)
  - `main` 에 있으면: `git pull --ff-only origin main`
  - 작업 브랜치에 있으면: `git merge origin/main` 으로 최신 main 을 반영한 뒤 `pnpm build` 를 다시 돌린다.
- **fast-forward 불가 / 충돌 발생** → 임의로 해결하지 말고 멈춘 뒤 사용자에게 상황을 알린다.
- **예상하지 못한 미커밋 변경**이 있으면 덮어쓰지 말고 사용자에게 먼저 확인한다.
- 점검 결과(최신 / N개 커밋 반영함)를 단계 진행 보고에 한 줄로 포함한다.
- merge·push 후에는 `git rev-list --left-right --count main...origin/main` 이 `0 0` 인지 확인해 로컬과 GitHub 가 같은지 검증한다.

## Git 작업 흐름 (매 작업마다 따른다)
사용자가 수정을 요청하면 아래 1~6 을 끝까지 진행한다 (commit → push → main 에 merge → push).

1. **작업 시작 전 최신화** — *최신화 점검 후*
   - `git fetch origin` → `git switch main` → `git pull --ff-only origin main`
2. **작업 브랜치에서 수정** — *최신화 점검 후*
   - `git switch -c <type>/<짧은-설명>` (예: `feat/budget-alert`, `fix/notification-parse`)
3. **검증** — *최신화 점검 후* (뒤처졌으면 최신 main 반영 후 검증)
   - `pnpm build` 가 통과해야 한다 (tsc 타입 체크 포함). 실패하면 push/merge 하지 않고 먼저 고친다.
   - UI 변경은 개발 서버(`.claude/launch.json` 의 `dev`)로 화면을 확인한다.
4. **커밋 & push** — *최신화 점검 후*
   - 커밋 메시지는 기존 스타일을 따른다: `feat: …`, `fix: …`, `chore: …` (한국어 설명)
   - `git push -u origin <작업 브랜치>`
5. **main 에 merge 후 push** — *최신화 점검 후*
   - `git switch main` → `git pull --ff-only origin main` → `git merge --no-ff <작업 브랜치>` → `git push origin main`
   - merge 충돌이 나면 임의로 해결하지 말고 사용자에게 알린다.
   - 완료 후 작업 브랜치 삭제: `git branch -d <작업 브랜치>` / `git push origin --delete <작업 브랜치>`
   - 마지막으로 `main...origin/main` 이 `0 0` 인지 확인한다.
6. 작업이 끝나면 push 와 merge 결과(커밋 해시, 브랜치, 최신화 점검 결과)를 사용자에게 보고한다.

## Supabase
- 스키마는 `supabase/migrations/*.sql` 에 번호 순으로 추가한다. 이미 적용된 파일은 수정하지 않고 새 파일을 만든다.
- 프로젝트: `Koofamily-ledger` (ref `fcwaaekgkqitiksaquuj`, 서울 `ap-northeast-2`). DB 비밀번호는 `.env.local` 의 `SUPABASE_DB_PASSWORD` (커밋 금지)
- 적용: `pnpm supabase db push --linked` (처음 한 번 link: `pnpm supabase link --project-ref fcwaaekgkqitiksaquuj`)
- 인증 설정(사이트 주소 등)은 `supabase/config.toml` 을 고친 뒤 `pnpm supabase config push` 로 반영한다. 무료 요금제라 메일 템플릿은 바꿀 수 없다.
- Edge Function 배포: `pnpm supabase functions deploy <이름> --no-verify-jwt --use-api` (`ingest` 는 MacroDroid 가 호출하므로 JWT 검증을 끈다. 대신 구성원별 `ingest_token` 으로 인증한다.)
- 스키마·함수 변경도 위 Git 작업 흐름과 함께 진행하고, 적용 결과를 보고에 포함한다.
- Supabase 는 운영 DB 에 직접 붙는다. 개발 중 데이터 수정/삭제에 주의한다.

## 주의
- `main` 에 push 하면 `.github/workflows/deploy.yml` 이 실행되어 GitHub Pages 로 배포된다.
- `.env.local`, `supabase/.temp`, DB 비밀번호, service role key, access token 등 비밀 값은 절대 커밋하지 않는다.
- force push(`--force`) 는 사용자가 명시적으로 요청할 때만 한다.

## 개발 환경 (Windows)
- Node.js / pnpm / git / gh 가 PATH 에 안 잡히면 셸에서 PATH 를 다시 읽는다:
  `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`
- 개발 서버: `.claude/launch.json` 의 `dev` (http://localhost:5173)

## 데이터 들어오는 길
1. **결제 알림 (실시간)** — 두 갤럭시 폰의 MacroDroid 가 뱅크샐러드·카드사 알림을 `ingest` 함수로 보낸다. 파싱 규칙: `supabase/functions/ingest/parse.ts`
2. **뱅크샐러드 엑셀 (월말 보정)** — 설정 → 엑셀 가져오기. 중복은 `dedupe_key` 로 걸러진다.
3. **직접 입력** — 현금·계좌이체 등.
