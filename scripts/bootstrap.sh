#!/bin/sh
# Local Docker Compose development setup. Safe to rerun without deleting data.
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"

command -v docker >/dev/null 2>&1 || { echo 'Docker를 설치하고 Docker Desktop을 실행하세요.' >&2; exit 1; }
docker compose version >/dev/null
docker info >/dev/null

if [ ! -f .env ]; then
  (umask 077; cp .env.example .env)
  echo '.env 파일을 생성했습니다.'
fi

# Do not source .env: dotenv content is configuration, not shell code.
if ! awk '/^[[:space:]]*BETTER_AUTH_SECRET[[:space:]]*=/ { value=$0; sub(/^[^=]*=[[:space:]]*/, "", value); sub(/[[:space:]]*$/, "", value); if (value != "" && value != "\"\"" && value != "\047\047") found=1 } END { exit !found }' .env; then
  command -v openssl >/dev/null 2>&1 || { echo '인증 비밀키 생성에 openssl이 필요합니다.' >&2; exit 1; }
  secret=$(openssl rand -hex 32)
  temp_file=$(mktemp .env.bootstrap.XXXXXX)
  trap 'rm -f "$temp_file"' EXIT HUP INT TERM
  awk -v secret="$secret" '
    /^[[:space:]]*BETTER_AUTH_SECRET[[:space:]]*=/ { if (!written++) print "BETTER_AUTH_SECRET=" secret; next }
    { print }
    END { if (!written) print "BETTER_AUTH_SECRET=" secret }
  ' .env > "$temp_file"
  chmod 600 "$temp_file"
  mv "$temp_file" .env
  trap - EXIT HUP INT TERM
  echo '고유 인증 비밀키를 .env에 저장했습니다.'
fi

docker compose config --quiet
docker compose build app
docker compose up -d --wait --wait-timeout 120 db
# Refresh the persistent node_modules volume, including after dependency changes.
docker compose run --rm --no-deps app npm ci
docker compose run --rm --no-deps app npm run db:migrate
docker compose up -d app

echo '앱과 DB 연결을 확인합니다 (최대 120초).'
docker compose exec -T app node -e '
const deadline = Date.now() + 120000;
(async () => {
  while (Date.now() < deadline) {
    try {
      const response = await fetch("http://127.0.0.1:3000/api/health", { signal: AbortSignal.timeout(5000) });
      if (response.ok) process.exit(0);
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  console.error("앱 상태 확인 실패: docker compose logs app db 로 확인하세요.");
  process.exit(1);
})();'

echo '최초 기동 완료. 접속 포트는 .env의 APP_PORT를 확인하세요 (기본 http://localhost:3001).'
echo '관리자 생성: docker compose exec app npm run accounts -- create 실제이메일 관리자 ADMIN'
