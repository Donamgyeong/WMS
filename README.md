# WMS

Next.js App Router + TypeScript + PostgreSQL 17 + Drizzle ORM (`node-postgres`). Node.js 24와 npm을 개발 컨테이너에서 사용한다. 근무 규칙은 [AGENTS.md](AGENTS.md), 구현 계획은 [docs](docs/attendance-system-plan.md), 전체 구조와 모듈 경계는 [설계 문서](docs/architecture.md)를 참고한다.

## Docker Compose 개발

```sh
./scripts/bootstrap.sh
```

Docker Desktop(Docker Compose v2 포함)과 `openssl`이 설치되어 있어야 한다. 스크립트는 누락된 `.env`를 생성하고 비어 있는 `BETTER_AUTH_SECRET`에 고유 키를 저장한다. 이미지 빌드, DB 준비 대기, 컨테이너 의존성 설치, 기존 마이그레이션 적용, 앱 시작 및 `/api/health` 확인을 순서대로 수행한다. 기존 `.env` 설정과 DB 데이터는 보존하므로 재실행할 수 있다. 마이그레이션 실패 시 앱 시작 단계로 진행하지 않으며, 이미 실행 중인 컨테이너를 자동 종료하지 않는다.

관리자 계정은 자동 생성하지 않는다. 기동 후 아래 ‘인증 실행 및 계정 관리’의 명령으로 실제 관리자 계정을 생성한다. 스크립트 테스트는 `node --test scripts/bootstrap.test.mjs`로 실행한다(호스트 Node.js 필요).

호스트 DB 포트는 기존 PostgreSQL과 충돌하지 않도록 `5433`을 사용한다.

앱: http://localhost:3001 · DB 연결 확인: http://localhost:3001/api/health (연결 성공 200, 실패 503).
소스 변경은 바인드 마운트로 반영된다. PostgreSQL은 healthcheck 통과 후 앱이 시작되며 데이터는 named volume에 유지된다. 개발용 기본 자격증명과 localhost 포트 바인딩을 사용한다.

```sh
docker compose logs -f app
docker compose exec app npm run lint
docker compose exec app npm run typecheck
docker compose down
```

의존성 변경 후에는 이미지와 컨테이너의 node_modules를 함께 갱신한다.

```sh
docker compose up --build -d
docker compose exec app npm ci
```

## NAS 배포 (SSH + Cloudflare Tunnel)

운영은 `compose.prod.yaml`(db·app·cloudflared)을 사용한다. 호스트 포트는 열지 않고 외부 공개는 Cloudflare Tunnel만 사용한다.

사전 준비(최초 1회):
1. NAS에 SSH 활성화, Docker(Compose v2) 설치. docker는 관리자 권한이 필요하므로 배포 계정이 `sudo`를 쓸 수 있어야 한다(스크립트가 sudo 비밀번호를 한 번 묻는다). 이미 권한이 있으면 `DEPLOY_SUDO=0`, sudo는 PATH를 제한하므로 스크립트가 NAS에서 docker 위치(`/usr/local/bin`, Synology Container Manager 경로 등)를 자동 탐색한다. 찾지 못하면 `DEPLOY_DOCKER=/경로/docker`로 지정한다(NAS에서 `which docker`로 확인).
2. Cloudflare Zero Trust에서 터널을 만들고 토큰을 받는다. Public Hostname의 서비스는 `http://app:3000`.
3. NAS의 `$DEPLOY_DIR/.env.production`(기본 `/volume1/docker/wms/.env.production`)을 [`.env.production.example`](.env.production.example)을 참고해 작성한다. `BETTER_AUTH_URL`은 공개 https 주소.

```sh
DEPLOY_HOST=nas.local DEPLOY_USER=admin ./scripts/deploy.sh
```

SSH 비밀번호는 프롬프트에 한 번 입력한다(연결 재사용, 저장 안 함). 이어서 sudo 비밀번호를 묻고, 단계마다 `sudo -S`의 stdin으로만 전달한다. 선택 변수: `DEPLOY_PORT`, `DEPLOY_DIR`, `DEPLOY_DOCKER`, `DEPLOY_SUDO`, `DEPLOY_PLATFORM`.

이미지는 **로컬에서 빌드**한다(로컬 Docker·buildx 필요). 현재 커밋(HEAD)을 NAS의 CPU(`uname -m`)에 맞는 플랫폼(`linux/amd64`·`linux/arm64`, `DEPLOY_PLATFORM`으로 지정 가능)으로 빌드해 `wms-app:<커밋>` 태그로 `docker save | gzip` 후 SSH로 전송·`docker load`한다. NAS에는 소스 없이 이미지와 `compose.prod.yaml`, 배포 태그를 담은 `.env.deploy`만 올라가며(수동 compose 명령에 `--env-file .env.deploy` 필요), 오래된 `wms-app` 이미지는 자동 삭제하지 않는다(`docker image prune -a` 등으로 정리). 순서: 로컬 빌드 → 전송 → DB 기동 → 마이그레이션 → 앱·터널(·HuDy worker) 기동 → `/api/health` 확인. NAS의 `.env.production`에 `HUDY_API_KEY`가 있으면 공휴일 수집 worker(`hudy-sync`)도 함께 기동·교체하고 실행 중인지 확인하며, 키가 없으면 건너뛴다. 이전 방식(NAS에서 빌드)으로 배포했다면 `$DEPLOY_DIR/src`는 삭제해도 된다.

최초 관리자 계정은 NAS에서 `cd $DEPLOY_DIR && sudo docker compose -f compose.prod.yaml --env-file .env.production --env-file .env.deploy exec app npm run accounts -- create ...`로 생성한다. 계정 명령이 실패하면 앞에 `ACCOUNTS_DEBUG=1`을 붙여(`exec -e ACCOUNTS_DEBUG=1 app npm run accounts -- ...`) 오류 이름·메시지를 확인한다(비밀번호는 출력하지 않음). 스크립트 테스트: `node --test scripts/deploy.test.mjs`.

## 호스트에서 Next.js 실행

```sh
cp .env.example .env
npm ci
docker compose up -d db
npm run dev -- --port 3001
```

호스트에서는 DATABASE_URL의 호스트가 `localhost`, Compose 앱에서는 `db`다. DB 포트·자격증명을 바꾸면 호스트용 DATABASE_URL도 맞춘다. `.env.local`이 있으면 Next.js와 Drizzle 모두 `.env`보다 우선한다. 컨테이너 환경변수는 이 파일들보다 우선한다.

## Drizzle 마이그레이션

`src/db/schema/index.ts`에 도메인 스키마를 작성하고 SQL을 생성·검토·적용한다. payroll 초기 스키마와 인증·최소 직원/부서 테이블 마이그레이션을 포함한다. 마이그레이션은 앱 시작 시 자동 적용하지 않는다.

```sh
docker compose exec app npm run db:generate
# drizzle/ 아래 생성된 SQL 검토
docker compose exec app npm run db:migrate
```

호스트 실행 시에는 `npm run db:generate`, `npm run db:migrate`를 사용한다. 생성된 SQL과 메타데이터는 버전 관리한다. `npm run db:studio`는 호스트에서 실행할 수 있다.

## 검증 및 데이터 관리

```sh
npm run lint
npm run typecheck
npm run build
```

`docker compose down`은 DB 데이터를 보존한다. `docker compose down -v`는 DB를 포함한 개발 볼륨을 모두 삭제하므로 초기화가 필요할 때만 사용한다. 인증과 출퇴근·휴게 기본 기록은 구현되어 있으며 실제 운영 배포와 근로 구간 분류·집계·임금 업무는 후속 구현 범위다.

설정 참고: [Next.js 설치](https://nextjs.org/docs/app/getting-started/installation), [Drizzle PostgreSQL](https://orm.drizzle.team/docs/get-started/postgresql-new).

## 인증 실행 및 계정 관리

`.env`에 `BETTER_AUTH_URL=http://localhost:3001`과 `BETTER_AUTH_SECRET`을 설정한다. 비밀키는 `openssl rand -base64 32`로 생성한 고유 값(최소 32자)을 사용한다. 운영에서는 HTTPS URL과 별도 키를 사용한다. 비밀키를 저장소에 커밋하지 않는다.

```sh
docker compose up --build -d
docker compose exec app npm ci
docker compose exec app npm run db:migrate
# 예시 이메일과 이름을 실제 관리자 정보로 바꾼다. 비밀번호는 숨겨진 프롬프트에서 입력한다.
docker compose exec app npm run accounts -- create admin@example.com 관리자 ADMIN
```

로그인: http://localhost:3001/login. 처음 로그인하면 비밀번호(12~128자)를 변경해야 한다. 공개 회원가입은 제공하지 않는다. 발급할 실제 관리자 정보와 임시 비밀번호가 아직 없으므로 개발 DB에 기본 관리자나 공용 비밀번호는 생성하지 않는다.

```sh
# 직원 / 부서장 발급 (부서장은 담당 부서명 필수)
npm run accounts -- create employee@example.com 직원 EMPLOYEE 개발
npm run accounts -- create manager@example.com 부서장 EMPLOYEE,MANAGER 개발
# 역할 변경은 전체 역할을 교체하며 기존 세션을 폐기한다.
npm run accounts -- roles manager@example.com 부서장 EMPLOYEE,MANAGER 개발
npm run accounts -- disable employee@example.com
```

위 명령을 호스트에서 실행하면 호스트용 DATABASE_URL을 사용한다. Docker에서는 앞에 `docker compose exec app`을 붙인다. CLI는 DB 운영 권한이 있는 관리자만 실행하며, 비밀번호를 명령행 인자로 넘기지 않는다. 세션은 발급 후 8시간에 만료하며 비활성 계정은 로그인과 기존 세션 접근이 차단된다. 관리자·부서장 화면과 API는 현재 권한 확인만 제공한다. 상세 결정은 [인증 결정 기록](docs/decisions/0001-authentication.md)을 참고한다.

## 인증 테스트

```sh
npm run test
# 최초 1회 전용 DB 생성 (이미 있으면 생략)
docker compose exec db psql -U wms -d postgres -c 'CREATE DATABASE wms_auth_test;'
DATABASE_URL=postgresql://wms:wms_dev@localhost:5433/wms_auth_test npm run db:migrate
TEST_DATABASE_URL=postgresql://wms:wms_dev@localhost:5433/wms_auth_test npm run test:integration
npx playwright install chromium
TEST_DATABASE_URL=postgresql://wms:wms_dev@localhost:5433/wms_auth_test npm run test:e2e
```

통합/E2E 테스트는 `_test`로 끝나는 DB만 허용하고 해당 DB의 인증·직원·부서 데이터를 초기화한다. 동일 테스트 DB를 사용하는 통합/E2E 테스트를 동시에 실행하지 않는다. E2E는 3002 포트에 별도 Next.js 서버를 띄우고 종료한다. 포트·자격증명을 바꾼 환경에서는 URL도 맞춘다.

## 업무 DB 스키마

ERD v1.2의 조직·근태·휴일·시급·계약·정산 테이블을 포함한다. 물리 제약과 미정 정책 처리 방식은 [DB 설계](docs/database-schema.md)를 참고한다. 기존 DB에도 `npm run db:migrate`로 순서대로 적용하며 기존 마이그레이션은 수정하지 않는다. btree_gist 확장 설치 권한이 필요하다.

스키마 테스트는 위 인증 테스트와 동일한 전용 `_test` DB에서 `npm run test:integration`으로 실행한다. 인증 테스트의 TRUNCATE CASCADE는 업무 데이터도 초기화한다. 개발·운영 DB를 테스트 DB로 사용하지 않는다.

## 출퇴근·휴게 기록

`/me`에서 출근·휴게 시작/종료·퇴근과 본인 현재 기록을 사용한다. 자정 이후 근무는 출근일에 귀속하며 PC는 헤더 IP의 허용 CIDR, 모바일은 GPS 반경 100m를 확인한다. GPS는 HTTPS 또는 localhost에서 사용한다. 휴대폰에서 `http://192.168.x.x:3001` 같은 사설 IP HTTP 주소로 접속하면 브라우저가 위치 권한 요청을 차단한다. 모바일 테스트도 유효한 인증서가 있는 HTTPS 주소를 사용해야 하며 인증 URL(`BETTER_AUTH_URL`)도 해당 주소로 설정한다. 위치 권한을 이미 거부했다면 브라우저 사이트 설정과 기기 위치 설정에서 다시 허용한다. 개인 대시보드는 본인의 실제 근로시간, 이전 근무일의 미종료 기록, 오늘부터 14일간 등록 일정과 승인 휴가를 조회한다.

먼저 DB 운영자가 실제 근무지와 직원별 기본 정책을 등록한다. 아래 예시 좌표·CIDR·이메일·적용일은 실제 값으로 바꾼다. 네트워크를 무제한 허용하는 기본 설정은 만들지 않는다.

```sh
npx tsx scripts/attendance-setup.ts workplace main 본사 37.5665 126.9780 192.0.2.0/24
npx tsx scripts/attendance-setup.ts assign employee@example.com 2026-11-14
```

Docker에서는 `docker compose exec app`을 앞에 붙인다. 기존 근무지 ID로 신규 등록하면 실패한다. 정책 배정은 내일 이후 날짜를 사용하며, 해당 시작일에 걸친 기존 배정은 종료하고 새 배정으로 전환한다. 다른 예약 배정과 겹치면 실패한다. 정책 배정은 기본 8시간·휴게 1시간 규칙을 저장하고 반차·포괄·휴일 등 미정 항목은 유지한다. 실제 휴게 기록만 근로시간에서 제외한다.

요청 IP는 `X-Forwarded-For` 첫 IP, 없으면 `X-Real-IP`를 신뢰한다. 앱에 이 헤더가 전달되어야 PC 기록이 가능하다. IPv4-mapped IPv6(`::ffff:192.168.0.10`)는 IPv4로 정규화해 CIDR을 검사한다. 프록시는 외부에서 보낸 IP 헤더를 덮어쓰도록 설정하고, 허용 CIDR에는 서버가 관측하는 회사의 실제 출구 IP를 등록한다. 기기는 `X-Attendance-Device` 우선이며 없으면 모바일 관련 브라우저 헤더로 판별한다. 상세 API·상태·보존 및 후속 범위는 [근태 결정 기록](docs/decisions/0002-attendance-recording.md)을 따른다.

근태 테스트는 기존 테스트 명령(`npm run test`, `npm run test:integration`, `npm run test:e2e`)에 포함된다. 통합/E2E는 전용 `_test` DB의 업무 데이터도 초기화한다. 임금·주간 집계·근로 구간 분류와 정정 승인은 후속 기능이다.

## 근로시간 계산 엔진

마이그레이션 0006 적용 후 `GET /api/worktime?from=2026-11-01&to=2026-12-01&basis=WORK_DATE`로 본인 일·주·월 근로시간과 구간을 조회한다. `basis=ACTUAL_TIME`은 실제 시각 기준 배분이다. 종료일은 제외하며 주 시작일(`weekStartsOn`)·야간 종료(`nightEndHour`)를 생략하면 관련 결과는 미정으로 유지한다.

관리자는 `POST /api/admin/worktime/recalculate`에 `employeeId`, `from`, `to`, 선택적 `nightEndHour` JSON을 보내 종료 세션을 새 버전으로 계산한다. 정책·일정 변경 후에는 명시적 재계산이 필요하다. 기존 원본과 파생 이력을 보존한다. 상세 API·미정 정책·권한·후속 범위는 [결정 기록](docs/decisions/0003-worktime-calculation.md), 검증 결과는 [테스트 보고서](docs/worktime-test-results.md)를 참고한다. 개인 대시보드 차트는 서울 시간 월~일의 실제 시각 기준 실근로시간을 표시한다. 월~일은 화면 조회 범위이며 주 시작일·경보 정책을 확정하지 않는다. 진행 중 근무는 잠정 집계하고 미등록 날짜의 근무 여부는 추정하지 않는다. `GET /api/dashboard`는 로그인한 본인 데이터만 제공하며 30초마다 및 출퇴근·휴게 기록 직후 갱신한다.

## 부서장·관리자 대시보드

`/team`은 담당 부서의 재직자 근태, `/admin`은 전체 재직자·부서별 현황과 저장된 최신 정산 상태를 조회한다. 이름 검색·부서 필터와 30초 자동 갱신을 제공한다. 미확정 정산 금액은 미확정으로 표시한다. 하위 관리 화면도 실제 DB 조회에 연결했다. 근태 원본·정정·계산 버전·구간, 조직·권한, 정책·근무지·IP, 휴일·개인 일정, 시급·계약 이력, 정산 근거·조정 이력을 확인할 수 있다. 관리자 종료 근무일 재계산을 제공한다. 일정·시급·계약 편집, 승인·새 임금 계산·정산 확정·Excel 등의 미구현 범위는 [기능별 구현 현황](docs/feature-status.md), 모듈 구조는 [화면 모듈](src/modules/workspace/README.md)을 참고한다.

### 관리자 조직·근무 설정 편집

`/admin/organization`에서 부서·직원 계정·역할·담당 부서·계정 상태와 임시 비밀번호를 관리한다. `/admin/settings`에서 근무지 좌표·허용 CIDR과 정책 새 버전·직원 배정을 관리한다. GPS 반경은 100m이며 미정 근무정책은 유지한다. 정책 생성·배정 시작일은 내일 이후여야 한다(`attendance-setup assign`도 동일). 같은 이름의 새 정책 버전은 이전 정책과 직원 배정을 새 적용일에 전환한다. 이전 원본·계산 버전은 보존한다.

다른 관리자가 먼저 수정하면 저장이 거부된다. ‘편집 데이터 새로고침’ 후 대상을 다시 선택한다. 직원 편집·권한·계정 상태·비밀번호 변경 시 해당 사용자의 기존 세션이 폐기된다. 마지막 활성 관리자는 비활성화하거나 관리자 역할을 제거할 수 없다. 상세 범위는 [기능 현황](docs/feature-status.md)을 참고한다.

### Docker Desktop에서 PC IP가 게이트웨이로 표시되는 경우

실패 안내의 접속 IP가 `192.168.65.1` 등 Docker 게이트웨이라면 Docker Desktop의 포트 전달 과정에서 원래 접속 IP가 바뀐 것이다. 이 주소를 회사 허용 IP로 추가하면 여러 접속자가 같은 주소로 검증되므로 추가하지 않는다. 개발에서는 DB만 Docker로 실행하고 Next.js는 호스트에서 실행하면 원래 접속 주소를 확인할 수 있다.

```sh
docker compose stop app
docker compose up -d db
# 호스트용 DATABASE_URL(localhost:5433)을 설정한 뒤 실행
npm run dev -- --port 3001
```

호스트에서도 같은 LAN에서 접속하면 공인 IP 대신 사설 IP가 관측될 수 있다. 실패 안내의 실제 접속 IP와 회사 네트워크 정책을 확인해 관리자 설정에서 허용 CIDR을 등록한다. 운영에서는 원래 클라이언트 IP를 전달하는 신뢰할 수 있는 리버스 프록시와 HTTPS를 사용한다.

### 정책 설정과 월 임금 계산

`npm run db:migrate`로 0008까지 적용한 뒤 `/admin/settings`에서 정책 새 버전의 근무시간·배율과 포괄·반차·야간·휴일·반올림 등을 등록하고 직원을 배정한다. 일반 배정은 내일 이후부터 적용하며 소급 배정은 종료일과 사유·영향 검토를 거쳐 과거 원본과 계산을 보존한다. `/admin/settlements`에서 직원·월을 선택해 계산한다. 시급·계약·정책 미정이나 승인 대기 등은 미확정으로 저장한다. 세전 근로 산정액은 기본 임금+고정수당+추가 지급액이며 실수령액이 아니다. API·계산 근거·미정 처리·지원 범위는 [임금 엔진 설계](docs/payroll-engine-plan.md)를 참고한다.

### 근태 정정·승인 알림

`npm run db:migrate`로 0009까지 적용한다. 직원·관리자 화면의 ‘정정 · 알림’ 링크로 `/me/corrections`에 접근한다. 본인 근무일의 이벤트 변경·누락 추가·제외를 신청하며, 정책이 관리자 승인 필요인 경우 다른 관리자가 같은 화면에서 처리한다. 정책 미정은 승인·반영을 보류하고 승인 불필요는 즉시 반영한다. 앱 내 신청·결과 알림, 읽음 처리와 원본·정정·계산 이력을 제공한다. 임금은 관리자 재계산이 필요하며 확정 정산은 변경하지 않는다. [상세 계약](docs/correction-notifications.md).

## HuDy 공휴일 수집 API

서버 `.env`에 `HUDY_API_KEY`를 설정하고 앱을 재시작한다. Compose는 이 값을 앱 컨테이너에 전달한다. 키는 클라이언트에 노출하지 않는다.

관리자 세션과 동일 출처 Origin으로 `POST /api/admin/calendar/hudy`에 JSON을 전달한다:

```json
{ "year": 2026, "reason": "연간 공휴일 수집" }
```

서울 시간대 캘린더만 지원한다. 동일 날짜·이름은 건너뛰고 날짜 또는 이름 충돌은 `review`에 반환한다. 기존 회사 휴일과 기존 공휴일은 수정·삭제하지 않는다. 추가 내역과 공급자 원문은 관리자 캘린더 변경 이력에 저장하며 기존 계산·확정 정산은 보존한다. API 오류 시 기존 데이터를 유지한다.

관리자 수동 수집 API와 아래 주간 실행기를 제공한다. 전용 UI, 미리보기/적용 분리, 공급자 ID 연결, 미수집 연도 처리는 후속 구현 대상이다. 실제 키를 사용한 HuDy 응답 계약 검증은 별도로 필요하다.

### 주 1회 자동 연동

`.env`에 `HUDY_API_KEY`를 설정한다. 캘린더 ID 설정은 필요하지 않다. DB 마이그레이션을 먼저 적용한 뒤 실행한다.

```sh
docker compose --profile hudy up -d --build hudy-sync
```

실행기는 매주 월요일 오전 03:00(Asia/Seoul)에 해당 주의 올해·다음 해 공휴일을 수집한다. 최초 기동 또는 중단 후 재기동 시 이번 주의 미완료 연도를 즉시 보충한다. 1분마다 실행 여부만 확인하고, 같은 주에 성공한 연도는 다시 API를 호출하지 않는다. 연말에는 현재 한국 날짜의 연도를 기준으로 대상을 바꾼다. 일반적으로 주당 2회 호출이며 실패한 연도는 24시간 뒤 재시도한다.

DB advisory lock으로 여러 실행기의 중복 호출을 막고, 성공·실패는 `calendar_changes`에 `HUDY_SCHEDULER` 주체로 보존한다. 검토 항목은 성공 이력의 `review`에 보존하며 자동으로 덮어쓰지 않는다. 수동 등록과 같은 테이블 잠금을 사용하며 과거 계산·확정 정산은 바꾸지 않는다. 앱이 아닌 `hudy-sync` 서비스가 계속 실행되어 있어야 한다. 중지는 `docker compose --profile hudy stop hudy-sync`, 로그 확인은 `docker compose --profile hudy logs hudy-sync`를 사용한다. 환경변수나 소스 변경 시 위 build 명령으로 다시 생성한다.

호스트에서 실행할 때는 `npm run hudy:weekly`, 현재 주의 미완료 작업만 한 번 확인할 때는 `npm run hudy:weekly -- --once`를 사용한다. 실행 스크립트는 `.env.local`, `.env` 순서로 읽되 이미 주입된 환경변수를 우선한다. DB 키와 API 키는 로그에 출력하지 않는다. 실패는 이력과 로그로 확인하며 외부 알림 전송은 제공하지 않는다.

## 공통 캘린더 기준 (2026-11-19)

`npm run db:migrate`로 `0011_common-holiday-calendar`까지 적용한다. 기존 캘린더·휴일·직원 배정·개인 일정 원문은 변경 이력에 보존한 뒤 공통 휴일 캘린더로 통합한다. 중복 날짜·이름은 하나로 합치고 참조를 정리한다. 기존 개인 일정과 직원 배정은 활성 목록에서 제거한다. 기존 근태 원본·계산·확정 정산은 보존한다.

등록일은 전 직원 휴일, 그 외 토·일은 휴무일, 나머지는 근무일이다. 휴일·휴무일 의무 실근로는 0분, 평일은 적용 근무정책을 따른다. 주말 휴무가 법정수당을 자동 확정하지 않는다. 관리자 `/admin/calendar`에서 휴일을 관리하고 `/me/calendar`에서 배정 없이 확인한다. HuDy도 자동 생성된 같은 캘린더를 사용하며 `HUDY_CALENDAR_ID`는 필요하지 않다.


## 정산 확정·별도 정정

`npm run db:migrate`로 최신 마이그레이션을 적용한다. 정산 기반은 `0012_magical_randall_flagg`이며 현재 계약 시급 통합 코드와 함께 사용할 때는 `0013_contract-hourly-rate`도 필요하다. `/admin/settlements`에서 월 계산을 저장한 뒤 ‘월 정산 확정 검토’로 저장된 최신 대상 전체를 확인하고 확정한다. 목록의 직원·검색 필터로 확정 대상이 축소되지 않는다. 미확정·입력 변경이 있으면 먼저 월 임금을 다시 계산한다.

확정 원정산 상세를 선택하면 ‘선택 정산 별도 정정’에서 최신 근거 비교·차액 기록·정정 취소 기록을 사용할 수 있다. 미정 정책과 근거 미검증 기존 조정은 보류한다. 원정산·원본은 변경하지 않으며 실제 지급·공제·환수는 실행하지 않는다. [상세 계약](docs/settlement-adjustment-plan.md) · [검증 결과](docs/settlement-test-results.md).


## 계약 시급 통합 (2026-11-19)

`npm run db:migrate`로 `0013_contract-hourly-rate`까지 적용한다. `/admin/contracts`에서 계약 시급·고정 연장수당·유효 기간을 함께 등록한다. 시급 변경은 새 계약 버전으로 생성한다. 계산은 근로일에 유효한 계약 시급만 사용한다. 기존 시급·계약 원문은 이관 기록에 보존하며 저장 계산과 확정 정산은 바꾸지 않는다. 이관 시 시급을 찾을 수 없던 계약은 미확정으로 표시한다. [설계 및 검증](docs/contract-hourly-rate-plan.md).

## 계약 기본급·연장 시급 모델 (2026-11-27, 2026-12-18 `payroll-v4-work-policy`로 갱신)

> 2026-12-18부터 `docs/work-policy.md`가 우선한다. 계약은 월 고정급여·월 통상임금 산정 기준시간·고정 연장시간·주 소정근로시간으로 등록하고 기본 시급(월 고정급여 ÷ (기준시간 + 고정 연장시간 × 1.5))과 연장 시급(기본 시급 × 1.5)은 파생한다. 일요일 주휴 휴일근로, 주 40시간 초과 연장, 포함 연장시간 안의 야간·휴일 가산이 반영된다. `npm run db:migrate`로 `0025_payroll-v4-triggers`까지 적용하고 새 계산은 `payroll-v4-work-policy`로 저장한다. 아래는 2026-11-27 v3 원문이다.

`npm run db:migrate`로 `0021_payroll-v3-triggers`까지 적용한다. 월 임금은 `기본급(일할) + 추가 연장수당`이다. 계약에 월 기본급·기본급 포함 연장시간(기본 960분)·연장 시급(1.5배 포함 최종 단가)을 함께 등록한다. 월 실제 연장이 포함 시간을 넘으면 초과분에 연장 시급을 곱해 추가 지급하며, 야간(22시 이후) 연장은 통상시급(연장 시급÷일반 연장 배율)에 정책의 ‘야간 연장 추가 가산 배율’(기본 0.5)을 더한다. 기본급은 재직·계약 유효 일수에서 무급휴가·결근일을 뺀 일수만큼 일할한다. 종전 시급·고정수당 계약과 저장·확정 계산은 보존하며 새 계산은 `payroll-v3-base-salary`로 저장한다. [설계](docs/contract-base-salary-plan.md).

마이그레이션 `0014_payroll_batch` 적용 후 정산 화면의 **전체 직원 계산**에서 정산월 대상·진행 상황을 조회하고 전체 계산 또는 미처리 재시도를 실행한다. 재직 기간이 불명확한 직원은 조직·권한에서 입·퇴사일을 확인한다.
