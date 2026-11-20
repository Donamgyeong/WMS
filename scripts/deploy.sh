#!/bin/bash
# NAS 배포: 현재 커밋(HEAD)을 SSH(비밀번호 인증)로 전송하고 원격에서 빌드·마이그레이션·기동한다.
# 사용: DEPLOY_HOST=nas.local DEPLOY_USER=admin ./scripts/deploy.sh
# 비밀번호는 SSH 프롬프트에 한 번만 입력한다(ControlMaster 연결 재사용). 스크립트에 저장하지 않는다.
set -euo pipefail
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"

: "${DEPLOY_HOST:?DEPLOY_HOST 필요 (예: nas.local)}"
: "${DEPLOY_USER:?DEPLOY_USER 필요}"
DEPLOY_PORT=${DEPLOY_PORT:-22}
DEPLOY_DIR=${DEPLOY_DIR:-/volume1/docker/wms}   # NAS 절대 경로(Synology 기본값)
DOCKER=${DEPLOY_DOCKER:-docker}                 # docker 경로가 다르면 지정(예: /usr/local/bin/docker)
COMPOSE="$DOCKER compose -f compose.prod.yaml --env-file ../.env.production"

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo '경고: 커밋되지 않은 변경은 배포되지 않습니다(HEAD 기준).' >&2
fi

sock=$(mktemp -u "${TMPDIR:-/tmp}/wms-deploy.XXXXXX")
ssh_opts=(-p "$DEPLOY_PORT" -o ControlMaster=auto -o "ControlPath=$sock" -o ControlPersist=10m
  -o PreferredAuthentications=password,keyboard-interactive -o PubkeyAuthentication=no)
target="$DEPLOY_USER@$DEPLOY_HOST"
trap 'ssh "${ssh_opts[@]}" -O exit "$target" >/dev/null 2>&1 || true' EXIT
remote() { ssh "${ssh_opts[@]}" "$target" "$@"; }

echo "[1/5] $target 접속 (비밀번호 입력)"
remote "mkdir -p '$DEPLOY_DIR' && test -f '$DEPLOY_DIR/.env.production'" \
  || { echo "NAS의 $DEPLOY_DIR/.env.production 이 없습니다. .env.production.example을 참고해 작성하세요." >&2; exit 1; }

echo '[2/5] 소스 전송'
git archive --format=tar HEAD | remote "cd '$DEPLOY_DIR' && rm -rf src.new && mkdir src.new && tar -x -C src.new && rm -rf src && mv src.new src"

echo '[3/5] 이미지 빌드 및 DB 기동'
remote "cd '$DEPLOY_DIR/src' && $COMPOSE build app && $COMPOSE up -d --wait --wait-timeout 120 db"

echo '[4/5] 마이그레이션'
remote "cd '$DEPLOY_DIR/src' && $COMPOSE run --rm --no-deps app npm run db:migrate"

echo '[5/5] 앱·터널 기동 및 상태 확인'
remote "cd '$DEPLOY_DIR/src' && $COMPOSE up -d app cloudflared && for i in \$(seq 1 30); do $COMPOSE exec -T app node -e \"fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\" && exit 0; sleep 4; done; $COMPOSE logs --tail 50 app; exit 1"

echo '배포 완료. 관리자 계정은 NAS에서 `compose exec app npm run accounts -- create ...` 로 생성한다(README 참고).'
