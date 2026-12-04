import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function runDeploy(t, { failVerification = false } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-deploy-test-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const project = path.join(temp, 'project');
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(path.join(project, 'scripts'), { recursive: true });
  fs.mkdirSync(bin);
  fs.copyFileSync(new URL('../scripts/deploy.sh', import.meta.url), path.join(project, 'scripts/deploy.sh'));
  fs.writeFileSync(path.join(project, 'revision.txt'), 'Проверенная версия\n');

  function stub(name, script) {
    fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nset -eu\n' + script, { mode: 0o755 });
  }

  stub('npm', `
test "$PWD" != "$DEPLOY_TEST_PROJECT"
printf 'npm %s\n' "$*" >> "$DEPLOY_TEST_LOG"
if [ "$*" = 'run verify:release' ]; then
  printf 'Изменено в процессе тестов\n' > "$DEPLOY_TEST_PROJECT/revision.txt"
  test "$DEPLOY_TEST_FAIL" = 0
fi`);
  stub('rsync', `
previous=
for arg do
  source=$previous
  previous=$arg
done
case "$previous" in
  test@vps:*)
    printf 'upload %s\n' "$(cat "$source/revision.txt")" >> "$DEPLOY_TEST_LOG"
    ;;
  *)
    printf 'snapshot\n' >> "$DEPLOY_TEST_LOG"
    cp "$source/revision.txt" "$previous/revision.txt"
    ;;
esac`);
  stub('ssh', `
case "$2" in
  'test -f '*) echo preflight >> "$DEPLOY_TEST_LOG" ;;
  *) echo restart >> "$DEPLOY_TEST_LOG" ;;
esac`);

  const log = path.join(temp, 'deploy.log');
  const result = spawnSync('/bin/sh', ['scripts/deploy.sh', 'test@vps'], {
    cwd: project,
    encoding: 'utf8',
    env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, TMPDIR: temp,
      DEPLOY_TEST_LOG: log, DEPLOY_TEST_PROJECT: project, DEPLOY_TEST_FAIL: failVerification ? '1' : '0' },
  });
  assert.ifError(result.error);
  return { result, steps: fs.readFileSync(log, 'utf8').trimEnd().split('\n'), temp };
}

test('неудачная проверка релиза останавливает деплой до SSH и загрузки', (t) => {
  const { result, steps, temp } = runDeploy(t, { failVerification: true });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Деплой остановлен/);
  assert.deepEqual(steps, ['snapshot', 'npm ci --include=dev', 'npm run verify:release']);
  assert.ok(fs.readdirSync(temp).some((name) => name.startsWith('tutor-release.')), 'сохраняет копию с отчётами');
});

test('успешная проверка отправляет проверенную копию даже при изменении исходника', (t) => {
  const { result, steps, temp } = runDeploy(t);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(steps, ['snapshot', 'npm ci --include=dev', 'npm run verify:release',
    'preflight', 'upload Проверенная версия', 'restart']);
  assert.ok(!fs.readdirSync(temp).some((name) => name.startsWith('tutor-release.')), 'очищает временную копию после деплоя');
});
