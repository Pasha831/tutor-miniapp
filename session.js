// Вход по паролю для режима без Telegram.
//
// Пароль: на сервере хранится не сам пароль, а его хеш scrypt со случайной «солью».
//   Формат строки: scrypt:<соль hex>:<хеш hex>. Узнать пароль из хеша нельзя,
//   а scrypt специально медленный, чтобы перебор паролей был дорогим.
//
// Сессия: после входа сервер выдаёт в cookie токен "<роль>:<id>:<версия>:<срок>.<подпись>".
//   роль    — t (репетитор) или s (ученик); id — чей это вход;
//   версия  — session_version ученика: сменили пароль → версия выросла → старые входы недействительны;
//   срок    — до какого момента (unix-время) токен действует.
//   Подпись — HMAC от всей первой части секретным ключом SESSION_SECRET, поэтому
//   поменять роль, id или срок без ключа нельзя. В базе сессии не храним: серверу
//   достаточно проверить подпись. Сменишь SESSION_SECRET — разлогинятся все устройства.
import crypto from 'node:crypto';

export const SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 30 дней
export const COOKIE_NAME = 'session';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32);
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored || '').split(':');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function createSession(secret, { role, id, version = 0 }, now = Date.now()) {
  const exp = Math.floor(now / 1000) + SESSION_TTL_SEC;
  const payload = `${role}:${id}:${version}:${exp}`;
  return `${payload}.${sign(payload, secret)}`;
}

// Возвращает { role, id, version } или null, если токен поддельный, кривой или истёк.
export function verifySession(token, secret, now = Date.now()) {
  const [payload, sig, extra] = String(token || '').split('.');
  if (!payload || !sig || extra !== undefined || !secret) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(payload, secret));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const [role, id, version, exp] = payload.split(':');
  if (!['t', 's'].includes(role) || !(Number(exp) > now / 1000)) return null;
  return { role, id: Number(id), version: Number(version) };
}

// Пароль для ученика придумывает сервер: 10 символов без похожих (0/O, 1/l/I),
// чтобы его было легко продиктовать или переписать с экрана.
const PASSWORD_ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generatePassword(length = 10) {
  let out = '';
  for (let i = 0; i < length; i++) out += PASSWORD_ALPHABET[crypto.randomInt(PASSWORD_ALPHABET.length)];
  return out;
}

// Логин ученика: латиница, цифры, точка, дефис, подчёркивание; 3–32 символа.
// Регистр не важен: храним в нижнем. Возвращает нормализованный логин или null.
export function normalizeLogin(login) {
  const value = String(login ?? '').trim().toLowerCase();
  return /^[a-z0-9._-]{3,32}$/.test(value) ? value : null;
}

// Достаём значение cookie из заголовка "Cookie: a=1; session=..."
export function readCookie(req, name = COOKIE_NAME) {
  for (const part of (req.get('cookie') || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}
