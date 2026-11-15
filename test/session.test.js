// Тесты входа по паролю: запуск — npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, createSession, verifySession, SESSION_TTL_SEC } from '../session.js';

test('верный пароль подходит к своему хешу, неверный — нет', () => {
  const stored = hashPassword('секрет123');
  assert.match(stored, /^scrypt:[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.equal(verifyPassword('секрет123', stored), true);
  assert.equal(verifyPassword('секрет124', stored), false);
});

test('у одинаковых паролей разные хеши (соль)', () => {
  assert.notEqual(hashPassword('a'), hashPassword('a'));
});

test('кривой хеш → false, а не исключение', () => {
  assert.equal(verifyPassword('a', ''), false);
  assert.equal(verifyPassword('a', 'md5:xx:yy'), false);
});

test('свежая сессия валидна', () => {
  assert.equal(verifySession(createSession('k'), 'k'), true);
});

test('сессия, подписанная чужим ключом → false', () => {
  assert.equal(verifySession(createSession('other'), 'k'), false);
});

test('продлить срок без ключа нельзя', () => {
  const [, sig] = createSession('k').split('.');
  const forged = `${Math.floor(Date.now() / 1000) + 10 * SESSION_TTL_SEC}.${sig}`;
  assert.equal(verifySession(forged, 'k'), false);
});

test('через 30 дней сессия истекает', () => {
  const token = createSession('k');
  assert.equal(verifySession(token, 'k', Date.now() + (SESSION_TTL_SEC + 60) * 1000), false);
});

test('мусор вместо токена → false', () => {
  for (const t of [null, '', 'abc', '.', '123.']) assert.equal(verifySession(t, 'k'), false);
});
