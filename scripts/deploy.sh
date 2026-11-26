#!/bin/bash
# NAS 배포: 현재 커밋(HEAD)을 로컬에서 Docker 이미지로 빌드해 SSH(비밀번호 인증)로 전송하고
# 원격에서 마이그레이션·기동한다. NAS에는 소스를 두지 않고 이미지와 compose.prod.yaml만 올린다.
# 사용: DEPLOY_HOST=nas.local DEPLOY_USER=admin ./scripts/deploy.sh
# 요구: 로컬 Docker(buildx), NAS의 Docker(Compose v2).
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
DEPLOY_PLATFORM=${DEPLOY_PLATFORM:-}            # 비우면 NAS의 uname -m으로 결정(linux/amd64 | linux/arm64)

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo '경고: 커밋되지 않은 변경은 배포되지 않습니다(HEAD 기준).' >&2
fi
command -v docker >/dev/null 2>&1 || { echo '로컬에 docker가 필요합니다.' >&2; exit 1; }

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

# sudo 비밀번호 한 줄 뒤에, 두 번째 인자가 stream이면 이 함수의 stdin을 이어서 흘려보낸다.
feed() { printf '%s\n' "$sudo_pw"; if [ "${1:-}" = stream ]; then cat; fi; return 0; }

# $1 스크립트를 NAS의 $DEPLOY_DIR에서 (필요 시 root로) 실행한다. 스크립트 안에서 $C는 compose 명령, $D는 docker.
# sudo는 PATH를 제한(secure_path)하므로 docker 위치를 직접 찾는다(Synology: /usr/local/bin 또는 ContainerManager 패키지).
# $2=stream이면 stdin을 스크립트로 전달한다(이미지 로드용).
run_docker() {
  local body quoted
  local find_docker='D=$1; if [ -z "$D" ]; then for p in docker /usr/local/bin/docker /usr/bin/docker /volume1/@appstore/ContainerManager/usr/bin/docker /volume1/@appstore/Docker/usr/bin/docker; do if command -v "$p" >/dev/null 2>&1; then D=$p; break; fi; done; fi; [ -n "$D" ] || { echo "docker를 찾지 못했습니다. DEPLOY_DOCKER에 경로를 지정하세요." >&2; exit 127; }; case $D in */*) PATH=$(dirname "$D"):$PATH; export PATH;; esac'
  body="set -- '$DEPLOY_DOCKER'; $find_docker; cd '$DEPLOY_DIR' && C=\"\$D compose -f compose.prod.yaml --env-file .env.production --env-file .env.deploy\" && $1"
  quoted=$(printf '%s' "$body" | sed "s/'/'\\\\''/g")
  if [ "$DEPLOY_SUDO" = 1 ]; then
    feed "${2:-}" | remote "sudo -S -p '' sh -c '$quoted'"
  elif [ "${2:-}" = stream ]; then
    remote "sh -c '$quoted'"
  else
    remote "sh -c '$quoted'" </dev/null
  fi
}

tag=$(git rev-parse --short HEAD)
image="wms-app:$tag"

echo "[1/5] $target 접속 (SSH 비밀번호 입력)"
remote "mkdir -p '$DEPLOY_DIR' && test -f '$DEPLOY_DIR/.env.production'" \
  || { echo "NAS의 $DEPLOY_DIR/.env.production 이 없습니다. .env.production.example을 참고해 작성하세요." >&2; exit 1; }
if [ -z "$DEPLOY_PLATFORM" ]; then
  arch=$(remote 'uname -m' </dev/null | tr -d '[:space:]')
  case $arch in
    x86_64|amd64) DEPLOY_PLATFORM=linux/amd64 ;;
    aarch64|arm64) DEPLOY_PLATFORM=linux/arm64 ;;
    *) echo "지원하지 않는 NAS 아키텍처: '$arch'. DEPLOY_PLATFORM을 지정하세요." >&2; exit 1 ;;
  esac
fi

echo "[2/5] 로컬 빌드 ($image, $DEPLOY_PLATFORM)"
git archive --format=tar HEAD | docker buildx build --platform "$DEPLOY_PLATFORM" --target production --load -t "$image" -

echo '[3/5] 이미지·compose 파일 전송'
git show HEAD:compose.prod.yaml | remote "cat > '$DEPLOY_DIR/compose.prod.yaml'"
# 배포된 이미지 태그. 수동 compose 명령도 같은 이미지를 쓰도록 compose가 함께 읽는다.
remote "printf 'APP_TAG=%s\n' '$tag' > '$DEPLOY_DIR/.env.deploy'" </dev/null
docker save "$image" | gzip | run_docker 'gunzip | $D load' stream

echo '[4/5] DB 기동 및 마이그레이션'
run_docker '$C up -d --wait --wait-timeout 120 db && $C run --rm -T --no-deps app npm run db:migrate'

echo '[5/5] 앱·터널 기동 및 상태 확인'
# HUDY_API_KEY가 있으면 hudy-sync worker도 기동한다(없으면 worker가 즉시 종료·재시작을 반복하므로 건너뜀).
run_docker 'if grep -Eq "^[[:space:]]*HUDY_API_KEY=[^[:space:]]" .env.production; then
  hudy=1; $C --profile hudy up -d app cloudflared hudy-sync
else
  hudy=0; echo "HUDY_API_KEY 미설정: hudy-sync를 건너뜁니다."; $C up -d app cloudflared
fi
ok=0
for i in $(seq 1 30); do
  if $C exec -T app node -e "fetch(\"http://localhost:3000/api/health\").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then ok=1; break; fi
  sleep 4
done
if [ "$ok" = 1 ] && [ "$hudy" = 1 ]; then
  sleep 5
  $C --profile hudy ps --status running --services | grep -qx hudy-sync || ok=0
fi
[ "$ok" = 1 ] && exit 0
$C logs --tail 50 app
if [ "$hudy" = 1 ]; then $C --profile hudy logs --tail 50 hudy-sync; fi
exit 1'

echo "배포 완료($image). 관리자 계정 생성은 README의 NAS 배포 절을 참고한다(docker 명령 앞에 sudo 필요)."
