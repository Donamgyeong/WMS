import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

function fixture(envText, fail = '') {
  const root = mkdtempSync(join(tmpdir(), 'wms-bootstrap-'));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'bin'));
  copyFileSync(new URL('./bootstrap.sh', import.meta.url), join(root, 'scripts/bootstrap.sh'));
  writeFileSync(join(root, '.env.example'), 'APP_PORT=3001\nBETTER_AUTH_SECRET=\n');
  if (envText !== undefined) writeFileSync(join(root, '.env'), envText);
  const docker = join(root, 'bin/docker');
  writeFileSync(docker, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CALL_LOG"\nif [ -n "$FAIL_AT" ] && [ "$*" = "$FAIL_AT" ]; then exit 1; fi\n');
  chmodSync(docker, 0o755);
  return {
    root,
    run: () => spawnSync('sh', [join(root, 'scripts/bootstrap.sh')], {
      cwd: tmpdir(), encoding: 'utf8',
      env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, CALL_LOG: join(root, 'calls'), FAIL_AT: fail },
    }),
    calls: () => readFileSync(join(root, 'calls'), 'utf8').trim().split('\n'),
    env: () => readFileSync(join(root, '.env'), 'utf8'),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('fresh setup creates a secret and prepares DB before starting app', () => {
  const f = fixture();
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(f.env(), /^BETTER_AUTH_SECRET=[a-f0-9]{64}$/m);
    assert.deepEqual(f.calls().slice(0, 8), [
      'compose version', 'info', 'compose config --quiet', 'compose build app',
      'compose up -d --wait --wait-timeout 120 db',
      'compose run --rm --no-deps app npm ci',
      'compose run --rm --no-deps app npm run db:migrate',
      'compose up -d app',
    ]);
    assert.match(f.calls()[8], /^compose exec -T app node -e /);
  } finally { f.cleanup(); }
});

test('reruns preserve existing configuration and secret', () => {
  const original = 'APP_PORT=4567\nBETTER_AUTH_SECRET="existing-secret-that-must-be-preserved"\n';
  const f = fixture(original);
  try {
    assert.equal(f.run().status, 0);
    assert.equal(f.run().status, 0);
    assert.equal(f.env(), original);
  } finally { f.cleanup(); }
});

for (const secret of ['', '""', "''"]) {
  test(`fills an empty secret (${JSON.stringify(secret)}) preserving other settings`, () => {
    const f = fixture(`APP_PORT=4567\nBETTER_AUTH_SECRET=${secret}\n`);
    try {
      assert.equal(f.run().status, 0);
      assert.match(f.env(), /^APP_PORT=4567$/m);
      assert.match(f.env(), /^BETTER_AUTH_SECRET=[a-f0-9]{64}$/m);
    } finally { f.cleanup(); }
  });
}

for (const fail of ['info', 'compose up -d --wait --wait-timeout 120 db', 'compose run --rm --no-deps app npm run db:migrate']) {
  test(`stops immediately when ${fail} fails`, () => {
    const f = fixture(undefined, fail);
    try {
      assert.notEqual(f.run().status, 0);
      assert.equal(f.calls().at(-1), fail);
      assert.ok(!f.calls().includes('compose up -d app'));
    } finally { f.cleanup(); }
  });
}
