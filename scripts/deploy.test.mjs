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
    const result = spawnSync('bash', [script], {
      cwd: tmpdir(), encoding: 'utf8',
      env: {
        ...process.env, DEPLOY_HOST: 'nas.test', DEPLOY_USER: 'tester', DEPLOY_PORT: '2222',
        PATH: `${join(root, 'bin')}:${process.env.PATH}`, CALL_LOG: join(root, 'calls'),
      },
    });
    assert.equal(result.status, 0, result.stderr);
    const calls = readFileSync(join(root, 'calls'), 'utf8');
    assert.match(calls, /PubkeyAuthentication=no/);
    assert.match(calls, /-p 2222/);
    assert.match(calls, /tar -x -C src\.new/);
    assert.ok(calls.indexOf('db:migrate') < calls.indexOf('up -d app cloudflared'));
    assert.match(calls, /-O exit/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('compose.prod.yaml exposes no host ports', () => {
  const text = readFileSync(join(repoRoot, 'compose.prod.yaml'), 'utf8');
  assert.doesNotMatch(text, /^\s*ports:/m);
  assert.match(text, /TUNNEL_TOKEN/);
});
