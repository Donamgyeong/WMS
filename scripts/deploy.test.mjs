import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = new URL('./deploy.sh', import.meta.url).pathname;
const repoRoot = new URL('..', import.meta.url).pathname;

test('deploy.sh has valid bash syntax', () => {
  assert.equal(spawnSync('bash', ['-n', script]).status, 0);
});

test('requires DEPLOY_HOST and DEPLOY_USER', () => {
  const env = { PATH: process.env.PATH };
  const result = spawnSync('bash', [script], { encoding: 'utf8', env });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DEPLOY_HOST/);
});

test('uses password auth, ships HEAD and migrates before starting app', () => {
  const root = mkdtempSync(join(tmpdir(), 'wms-deploy-'));
  try {
    mkdirSync(join(root, 'bin'));
    const ssh = join(root, 'bin/ssh');
    writeFileSync(ssh, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CALL_LOG"\ncat >/dev/null\n');
    chmodSync(ssh, 0o755);
    const run = (extraEnv) => spawnSync('bash', [script], {
      cwd: tmpdir(), encoding: 'utf8', input: 'secret-pw\n',
      env: {
        ...process.env, DEPLOY_HOST: 'nas.test', DEPLOY_USER: 'tester', DEPLOY_PORT: '2222',
        PATH: `${join(root, 'bin')}:${process.env.PATH}`, CALL_LOG: join(root, 'calls'), ...extraEnv,
      },
    });
    const result = run({});
    assert.equal(result.status, 0, result.stderr);
    const calls = readFileSync(join(root, 'calls'), 'utf8');
    // docker runs as root via sudo -S; the password never appears in ssh arguments.
    assert.match(calls, /sudo -S -p '' sh -c/);
    assert.doesNotMatch(calls, /secret-pw/);
    writeFileSync(join(root, 'calls'), '');
    assert.equal(run({ DEPLOY_SUDO: '0' }).status, 0);
    assert.doesNotMatch(readFileSync(join(root, 'calls'), 'utf8'), /sudo/);
    writeFileSync(join(root, 'calls'), calls);
    assert.match(calls, /PubkeyAuthentication=no/);
    assert.match(calls, /-p 2222/);
    assert.match(calls, /tar -x -C src\.new/);
    assert.ok(calls.indexOf('db:migrate') < calls.indexOf('up -d app cloudflared'));
    assert.match(calls, /-O exit/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('remote sudo scripts are quoted correctly and run end to end', () => {
  const root = mkdtempSync(join(tmpdir(), 'wms-deploy-exec-'));
  try {
    mkdirSync(join(root, 'bin'));
    mkdirSync(join(root, 'nas/src'), { recursive: true });
    writeFileSync(join(root, 'nas/.env.production'), '');
    const stub = (name, body) => { writeFileSync(join(root, 'bin', name), `#!/bin/sh\n${body}\n`); chmodSync(join(root, 'bin', name), 0o755); };
    // ssh: run the remote command locally. sudo: check the password from stdin, then run the command.
    stub('ssh', 'case "$*" in *"-O exit"*) exit 0;; esac\nfor a; do last=$a; done\nexec sh -c "$last"');
    stub('sudo', 'read pw; [ "$pw" = secret-pw ] || exit 9\nshift 3\nexec "$@"');
    stub('docker', 'echo "$*" >> "$CALL_LOG"');
    const result = spawnSync('bash', [script], {
      cwd: tmpdir(), encoding: 'utf8', input: 'secret-pw\n',
      env: {
        ...process.env, DEPLOY_HOST: 'h', DEPLOY_USER: 'u', DEPLOY_DIR: join(root, 'nas'),
        PATH: `${join(root, 'bin')}:${process.env.PATH}`, CALL_LOG: join(root, 'calls'),
      },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const calls = readFileSync(join(root, 'calls'), 'utf8');
    assert.match(calls, /compose -f compose\.prod\.yaml --env-file \.\.\/\.env\.production run --rm -T --no-deps app npm run db:migrate/);
    assert.match(calls, /exec -T app node -e fetch\("http:\/\/localhost:3000\/api\/health"\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('uses DEPLOY_DOCKER when docker is not on the restricted sudo PATH', () => {
  const root = mkdtempSync(join(tmpdir(), 'wms-deploy-path-'));
  try {
    mkdirSync(join(root, 'bin'));
    mkdirSync(join(root, 'opt'));
    mkdirSync(join(root, 'nas/src'), { recursive: true });
    writeFileSync(join(root, 'nas/.env.production'), '');
    const stub = (dir, name, body) => { writeFileSync(join(root, dir, name), `#!/bin/sh\n${body}\n`); chmodSync(join(root, dir, name), 0o755); };
    stub('bin', 'ssh', 'case "$*" in *"-O exit"*) exit 0;; esac\nfor a; do last=$a; done\nexec sh -c "$last"');
    stub('bin', 'sudo', 'read pw\nshift 3\nexec env -i PATH=/usr/bin:/bin CALL_LOG="$CALL_LOG" "$@"'); // sudo의 제한된 PATH 재현
    stub('opt', 'docker', 'echo "$*" >> "$CALL_LOG"');
    const run = (extra) => spawnSync('bash', [script], {
      cwd: tmpdir(), encoding: 'utf8', input: 'pw\n',
      env: {
        ...process.env, DEPLOY_HOST: 'h', DEPLOY_USER: 'u', DEPLOY_DIR: join(root, 'nas'),
        PATH: `${join(root, 'bin')}:${process.env.PATH}`, CALL_LOG: join(root, 'calls'), ...extra,
      },
    });
    const found = run({ DEPLOY_DOCKER: join(root, 'opt/docker') });
    assert.equal(found.status, 0, found.stdout + found.stderr);
    assert.match(readFileSync(join(root, 'calls'), 'utf8'), /db:migrate/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('compose.prod.yaml exposes no host ports', () => {
  const text = readFileSync(join(repoRoot, 'compose.prod.yaml'), 'utf8');
  assert.doesNotMatch(text, /^\s*ports:/m);
  assert.match(text, /TUNNEL_TOKEN/);
});
