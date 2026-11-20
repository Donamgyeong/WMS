#!/bin/bash
# NAS 배포: 현재 커밋(HEAD)을 SSH(비밀번호 인증)로 전송하고 원격에서 빌드·마이그레이션·기동한다.
# 사용: DEPLOY_HOST=nas.local DEPLOY_USER=admin ./scripts/deploy.sh
# SSH 비밀번호는 프롬프트에 한 번만 입력한다(ControlMaster 연결 재사용). 스크립트에 저장하지 않는다.
# docker 실행에는 관리자 권한이 필요하므로 단계마다 `sudo -S`를 사용하고, sudo 비밀번호는 로컬에서 한 번 입력받아
# stdin으로만 전달한다(인자·파일·환경변수에 남기지 않음). 권한이 필요 없으면 DEPLOY_SUDO=0.
set -euo pipefail
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"

: "${DEPLOY_HOST:?DEPLOY_HOST 필요 (예: nas.local)}"
: "${DEPLOY_USER:?DEPLOY_USER 필요}"
DEPLOY_PORT=${DEPLOY_PORT:-22}
DEPLOY_DIR=${DEPLOY_DIR:-/volume1/docker/wms}   # NAS 절대 경로(Synology 기본값)
DEPLOY_DOCKER=${DEPLOY_DOCKER:-}                # 비우면 NAS에서 자동 탐색. 직접 지정 예: /usr/local/bin/docker
DEPLOY_SUDO=${DEPLOY_SUDO:-1}

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo '경고: 커밋되지 않은 변경은 배포되지 않습니다(HEAD 기준).' >&2
fi

sudo_pw=
if [ "$DEPLOY_SUDO" = 1 ]; then
  read -rsp "$DEPLOY_USER 의 NAS sudo 비밀번호: " sudo_pw
  echo
fi

sock=$(mktemp -u "${TMPDIR:-/tmp}/wms-deploy.XXXXXX")
ssh_opts=(-p "$DEPLOY_PORT" -o ControlMaster=auto -o "ControlPath=$sock" -o ControlPersist=10m
  -o PreferredAuthentications=password,keyboard-interactive -o PubkeyAuthentication=no)
target="$DEPLOY_USER@$DEPLOY_HOST"
trap 'ssh "${ssh_opts[@]}" -O exit "$target" >/dev/null 2>&1 || true' EXIT
remote() { ssh "${ssh_opts[@]}" "$target" "$@"; }

# $1 스크립트를 NAS에서 (필요 시 root로) 실행한다. 스크립트 앞에 compose 변수 $C를 정의해 준다.
# stdin은 sudo 비밀번호 전달에 쓰므로 -T로 TTY 할당을 끈다.
run_docker() {
  local body quoted
  # sudo는 PATH를 제한(secure_path)하므로 docker 위치를 직접 찾는다(Synology: /usr/local/bin 또는 ContainerManager 패키지).
  local find_docker='D=$1; if [ -z "$D" ]; then for p in docker /usr/local/bin/docker /usr/bin/docker /volume1/@appstore/ContainerManager/usr/bin/docker /volume1/@appstore/Docker/usr/bin/docker; do if command -v "$p" >/dev/null 2>&1; then D=$p; break; fi; done; fi; [ -n "$D" ] || { echo "docker를 찾지 못했습니다. DEPLOY_DOCKER에 경로를 지정하세요." >&2; exit 127; }; case $D in */*) PATH=$(dirname "$D"):$PATH; export PATH;; esac'
  body="set -- '$DEPLOY_DOCKER'; $find_docker; cd '$DEPLOY_DIR/src' && C=\"\$D compose -f compose.prod.yaml --env-file ../.env.production\" && $1"
  quoted=$(printf '%s' "$body" | sed "s/'/'\\\\''/g")
  if [ "$DEPLOY_SUDO" = 1 ]; then
    printf '%s\n' "$sudo_pw" | remote "sudo -S -p '' sh -c '$quoted'"
  else
    remote "sh -c '$quoted'"
  fi
}

echo "[1/5] $target 접속 (SSH 비밀번호 입력)"
remote "mkdir -p '$DEPLOY_DIR' && test -f '$DEPLOY_DIR/.env.production'" \
  || { echo "NAS의 $DEPLOY_DIR/.env.production 이 없습니다. .env.production.example을 참고해 작성하세요." >&2; exit 1; }

echo '[2/5] 소스 전송'
git archive --format=tar HEAD | remote "cd '$DEPLOY_DIR' && rm -rf src.new && mkdir src.new && tar -x -C src.new && rm -rf src && mv src.new src"

echo '[3/5] 이미지 빌드 및 DB 기동'
run_docker '$C build app && $C up -d --wait --wait-timeout 120 db'

echo '[4/5] 마이그레이션'
run_docker '$C run --rm -T --no-deps app npm run db:migrate'

echo '[5/5] 앱·터널 기동 및 상태 확인'
run_docker '$C up -d app cloudflared
for i in $(seq 1 30); do
  $C exec -T app node -e "fetch(\"http://localhost:3000/api/health\").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" && exit 0
  sleep 4
done
$C logs --tail 50 app
exit 1'

echo '배포 완료. 관리자 계정 생성은 README의 NAS 배포 절을 참고한다(docker 명령 앞에 sudo 필요).'
