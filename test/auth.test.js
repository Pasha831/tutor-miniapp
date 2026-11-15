// Тесты проверки initData: запуск — npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { validateInitData } from '../auth.js';

const TOKEN = '123456:TEST-TOKEN';

// Подписываем данные так же, как это делает Telegram.
function sign(fields, token = TOKEN) {
  const params = new URLSearchParams(fields);
  const dcs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}

const now = () => String(Math.floor(Date.now() / 1000));
const user = JSON.stringify({ id: 42, first_name: 'Анна' });

test('корректная подпись → возвращает пользователя', () => {
  assert.equal(validateInitData(sign({ user, auth_date: now(), query_id: 'x' }), TOKEN).id, 42);
});

test('подпись чужим токеном → null', () => {
  assert.equal(validateInitData(sign({ user, auth_date: now() }, '999:OTHER'), TOKEN), null);
});

test('подменили user после подписи → null', () => {
  const data = new URLSearchParams(sign({ user, auth_date: now() }));
  data.set('user', JSON.stringify({ id: 1 }));
  assert.equal(validateInitData(data.toString(), TOKEN), null);
});

test('устаревшая initData → null', () => {
  const old = String(Math.floor(Date.now() / 1000) - 2 * 24 * 3600);
  assert.equal(validateInitData(sign({ user, auth_date: old }), TOKEN), null);
});

test('без hash → null', () => {
  assert.equal(validateInitData(`user=${encodeURIComponent(user)}&auth_date=${now()}`, TOKEN), null);
});
