// Тесты входа по паролю: запуск — npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword, verifyPassword, createSession, verifySession, generatePassword, normalizeLogin, SESSION_TTL_SEC,
} from '../session.js';

const TUTOR = { role: 't', id: 1 };
const STUDENT = { role: 's', id: 7, version: 3 };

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

test('свежая сессия репетитора и ученика валидна и хранит роль, id, версию', () => {
  assert.deepEqual(verifySession(createSession('k', TUTOR), 'k'), { role: 't', id: 1, version: 0 });
  assert.deepEqual(verifySession(createSession('k', STUDENT), 'k'), { role: 's', id: 7, version: 3 });
});

test('сессия, подписанная чужим ключом → null', () => {
  assert.equal(verifySession(createSession('other', TUTOR), 'k'), null);
});

test('продлить срок без ключа нельзя', () => {
  const [payload, sig] = createSession('k', TUTOR).split('.');
  const forged = payload.replace(/:\d+$/, `:${Math.floor(Date.now() / 1000) + 10 * SESSION_TTL_SEC}`);
  assert.equal(verifySession(`${forged}.${sig}`, 'k'), null);
});

test('ученик не может сделать себя репетитором или другим учеником', () => {
  const [payload, sig] = createSession('k', STUDENT).split('.');
  assert.equal(verifySession(`${payload.replace(/^s:/, 't:')}.${sig}`, 'k'), null);
  assert.equal(verifySession(`${payload.replace(/^s:7:/, 's:8:')}.${sig}`, 'k'), null);
});

test('через 30 дней сессия истекает', () => {
  const token = createSession('k', TUTOR);
  assert.equal(verifySession(token, 'k', Date.now() + (SESSION_TTL_SEC + 60) * 1000), null);
});

test('мусор и старый формат токена → null', () => {
  for (const t of [null, '', 'abc', '.', '123.', 'a.b.c']) assert.equal(verifySession(t, 'k'), null);
});

test('сгенерированный пароль: 10 символов, без похожих 0/O/1/l/I, каждый раз новый', () => {
  const passwords = new Set(Array.from({ length: 50 }, () => generatePassword()));
  assert.equal(passwords.size, 50);
  for (const p of passwords) assert.match(p, /^[a-km-zA-HJ-NP-Z2-9]{10}$/);
});

test('логин ученика нормализуется и проверяется', () => {
  assert.equal(normalizeLogin('  Masha.Ivanova  '), 'masha.ivanova');
  assert.equal(normalizeLogin('petya_2010'), 'petya_2010');
  for (const bad of ['', 'ab', 'маша', 'has space', 'a'.repeat(33), null, undefined, 'x@y']) {
    assert.equal(normalizeLogin(bad), null, `«${bad}»`);
  }
});
