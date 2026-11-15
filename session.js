// Вход по паролю для режима без Telegram.
//
// Пароль: на сервере хранится не сам пароль, а его хеш scrypt со случайной «солью».
//   Формат строки: scrypt:<соль hex>:<хеш hex>. Узнать пароль из хеша нельзя,
//   а scrypt специально медленный, чтобы перебор паролей был дорогим.
//
// Сессия: после входа сервер выдаёт токен "<срок действия>.<подпись>" в cookie.
//   Подпись — HMAC от срока секретным ключом SESSION_SECRET, поэтому подделать
//   или продлить токен без ключа нельзя. В базе сессии не храним: серверу достаточно
//   проверить подпись. Сменишь SESSION_SECRET — разлогинятся все устройства.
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

export function createSession(secret, now = Date.now()) {
  const exp = String(Math.floor(now / 1000) + SESSION_TTL_SEC);
  return `${exp}.${sign(exp, secret)}`;
}

export function verifySession(token, secret, now = Date.now()) {
  const [exp, sig] = String(token || '').split('.');
  if (!exp || !sig || !secret) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(exp, secret));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  return Number(exp) > now / 1000;
}

// Достаём значение cookie из заголовка "Cookie: a=1; session=..."
export function readCookie(req, name = COOKIE_NAME) {
  for (const part of (req.get('cookie') || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}
