import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = new URL('./deploy.sh', import.meta.url).pathname;
const repoRoot = new URL('..', import.meta.url).pathname;

// 가짜 NAS 환경. ssh는 원격 명령을 로컬 셸에서 실행하고, sudo는 stdin 첫 줄을 비밀번호로 검사한다.
// docker는 호출을 기록하며 buildx/load는 stdin을 소비하고 save는 데이터를 낸다.
function fixture({ sudoPath = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'wms-deploy-'));
  mkdirSync(join(root, 'bin'));
  mkdirSync(join(root, 'opt'));
  mkdirSync(join(root, 'nas'));
  writeFileSync(join(root, 'nas/.env.production'), '');
  const stub = (dir, name, body) => { writeFileSync(join(root, dir, name), `#!/bin/sh\n${body}\n`); chmodSync(join(root, dir, name), 0o755); };
  stub('bin', 'ssh', 'case "$*" in *"-O exit"*) exit 0;; esac\nfor a; do last=$a; done\ncase "$last" in "uname -m") echo "${FAKE_ARCH:-x86_64}"; exit 0;; esac\necho "SSH $last" >> "$CALL_LOG"\nexec sh -c "$last"');
  stub('bin', 'sudo', `read pw; [ "$pw" = secret-pw ] || exit 9\nshift 3\nexec ${sudoPath ? `env -i PATH=${sudoPath} CALL_LOG="$CALL_LOG" APP_TAG="$APP_TAG"` : ''} "$@"`);
  const docker = 'echo "docker $*" >> "$CALL_LOG"\ncase "$1" in buildx|load) cat >/dev/null;; save) echo image-bytes;; esac\ncase "$*" in *"ps --status running"*) printf "app\\n${FAKE_RUNNING:-hudy-sync}\\n";; esac';
  stub('bin', 'docker', docker);
  stub('opt', 'docker', docker);
  return {
    root,
    run: (extra = {}, input = 'secret-pw\n') => spawnSync('bash', [script], {
      cwd: tmpdir(), encoding: 'utf8', input,
      env: {
        ...process.env, DEPLOY_HOST: 'nas.test', DEPLOY_USER: 'tester', DEPLOY_DIR: join(root, 'nas'),
        PATH: `${join(root, 'bin')}:${process.env.PATH}`, CALL_LOG: join(root, 'calls'), ...extra,
      },
    }),
    calls: () => readFileSync(join(root, 'calls'), 'utf8'),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('deploy.sh has valid bash syntax', () => {
  assert.equal(spawnSync('bash', ['-n', script]).status, 0);
});

test('requires DEPLOY_HOST and DEPLOY_USER', () => {
  const result = spawnSync('bash', [script], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DEPLOY_HOST/);
});

test('builds locally for the NAS arch, ships image, migrates before starting app', () => {
  const f = fixture();
  try {
    const result = f.run({ FAKE_ARCH: 'aarch64' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const calls = f.calls();
    // 로컬 빌드: NAS 아키텍처, production 타깃, 현재 커밋 태그
    assert.match(calls, /docker buildx build --platform linux\/arm64 --target production --load -t wms-app:[0-9a-f]+ -/);
    // 이미지는 save → NAS의 sudo docker load로 전달, 비밀번호는 인자에 없음
    assert.match(calls, /docker save wms-app:/);
    assert.match(calls, /docker load/);
    assert.doesNotMatch(calls, /secret-pw/);
    assert.match(calls, /SSH sudo -S -p '' sh -c/);
    assert.doesNotMatch(calls, /tar -x/);
    assert.ok(calls.indexOf('docker load') < calls.indexOf('db:migrate'));
    assert.ok(calls.indexOf('db:migrate') < calls.indexOf('up -d app cloudflared'));
    assert.match(readFileSync(join(f.root, 'nas/.env.deploy'), 'utf8'), /^APP_TAG=[0-9a-f]+\n$/);
    assert.match(calls, /compose -f compose\.prod\.yaml --env-file \.env\.production --env-file \.env\.deploy run --rm -T --no-deps app npm run db:migrate/);
    assert.match(calls, /exec -T app node -e fetch\("http:\/\/localhost:3000\/api\/health"\)/);
    // 전송되는 compose 파일은 HEAD 기준
    const head = spawnSync('git', ['show', 'HEAD:compose.prod.yaml'], { cwd: repoRoot, encoding: 'utf8' }).stdout;
    assert.equal(readFileSync(join(f.root, 'nas/compose.prod.yaml'), 'utf8'), head);
  } finally { f.cleanup(); }
});

test('amd64 NAS and explicit platform override', () => {
  const f = fixture();
  try {
    assert.equal(f.run({ FAKE_ARCH: 'x86_64' }).status, 0);
    assert.match(f.calls(), /--platform linux\/amd64/);
    writeFileSync(join(f.root, 'calls'), '');
    assert.equal(f.run({ DEPLOY_PLATFORM: 'linux/arm64' }).status, 0);
    assert.match(f.calls(), /--platform linux\/arm64/);
  } finally { f.cleanup(); }
});

test('rejects unsupported NAS architecture before building', () => {
  const f = fixture();
  try {
    const result = f.run({ FAKE_ARCH: 'armv7l' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /DEPLOY_PLATFORM/);
    assert.doesNotMatch(f.calls(), /buildx/);
  } finally { f.cleanup(); }
});

test('DEPLOY_SUDO=0 runs without sudo and without a password prompt input', () => {
  const f = fixture();
  try {
    assert.equal(f.run({ DEPLOY_SUDO: '0' }, '').status, 0);
    assert.doesNotMatch(f.calls(), /sudo/);
    assert.match(f.calls(), /docker load/);
  } finally { f.cleanup(); }
});

test('uses DEPLOY_DOCKER when docker is not on the restricted sudo PATH', () => {
  const f = fixture({ sudoPath: '/usr/bin:/bin' });
  try {
    const result = f.run({ DEPLOY_DOCKER: join(f.root, 'opt/docker') });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(f.calls(), /db:migrate/);
  } finally { f.cleanup(); }
});

test('starts hudy-sync only when HUDY_API_KEY is set, and fails if the worker is not running', () => {
  const f = fixture();
  try {
    // 키 없음: app·cloudflared만
    const without = f.run();
    assert.equal(without.status, 0, without.stdout + without.stderr);
    assert.match(f.calls(), /^docker compose .* up -d app cloudflared$/m);
    assert.doesNotMatch(f.calls(), /^docker compose .*--profile hudy up/m);
    assert.match(without.stdout + without.stderr, /HUDY_API_KEY 미설정/);
    // 키 있음: hudy-sync 포함
    writeFileSync(join(f.root, 'calls'), '');
    writeFileSync(join(f.root, 'nas/.env.production'), 'HUDY_API_KEY=abc\n');
    assert.equal(f.run().status, 0);
    assert.match(f.calls(), /^docker compose .*--profile hudy up -d app cloudflared hudy-sync$/m);
    // worker가 기동 후 실행 중이 아니면 배포 실패
    writeFileSync(join(f.root, 'calls'), '');
    const crashed = f.run({ FAKE_RUNNING: 'other' });
    assert.notEqual(crashed.status, 0);
    assert.match(f.calls(), /^docker compose .*logs --tail 50 hudy-sync$/m);
  } finally { f.cleanup(); }
});

test('compose.prod.yaml uses the shipped image, builds nothing and exposes no host ports', () => {
  const text = readFileSync(join(repoRoot, 'compose.prod.yaml'), 'utf8');
  assert.doesNotMatch(text, /^\s*ports:/m);
  assert.doesNotMatch(text, /^\s*build:/m);
  assert.match(text, /image: wms-app:\$\{APP_TAG/);
  assert.match(text, /TUNNEL_TOKEN/);
});
