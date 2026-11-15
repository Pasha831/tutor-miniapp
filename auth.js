// Авторизация Mini App.
// Telegram передаёт приложению строку initData (данные пользователя + подпись hash).
// Подпись сделана токеном бота, поэтому подделать её без токена нельзя.
// Алгоритм из документации: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
import crypto from 'node:crypto';
import { verifySession, readCookie } from './session.js';

const MAX_AGE_SEC = 24 * 60 * 60; // initData старше суток не принимаем

export function validateInitData(initData, botToken) {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  // 1. data_check_string: все поля, кроме hash, по алфавиту, в виде key=value через \n
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  // 2. secret_key = HMAC_SHA256(ключ "WebAppData", сообщение bot_token)
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  // 3. ожидаемый hash = HMAC_SHA256(secret_key, data_check_string)
  const expected = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  // Сравнение за постоянное время — чтобы по времени ответа нельзя было подобрать подпись.
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const authDate = Number(params.get('auth_date'));
  if (!authDate || Date.now() / 1000 - authDate > MAX_AGE_SEC) return null;

  try {
    return JSON.parse(params.get('user'));
  } catch {
    return null;
  }
}

// Express-middleware: кто делает запрос.
//  1) Внутри Telegram фронтенд шлёт "Authorization: tma <initData>" — проверяем подпись.
//  2) Вне Telegram — cookie сессии после входа по паролю (см. session.js).
//  3) DEV_MODE=1 (локальная разработка) — тестовый репетитор без всякой проверки.
// В режиме пароля репетитор один, поэтому его id всегда 1.
export function telegramAuth({ botToken, devMode, sessionSecret }) {
  return (req, res, next) => {
    const [type, data] = (req.get('authorization') || '').split(' ');
    const user = type === 'tma' && data && botToken ? validateInitData(data, botToken) : null;

    if (user) {
      req.tutorId = user.id;
      return next();
    }
    if (sessionSecret && verifySession(readCookie(req), sessionSecret)) {
      req.tutorId = 1;
      return next();
    }
    if (devMode) {
      req.tutorId = 1;
      return next();
    }
    // login: true — подсказка фронтенду показать экран входа
    res.status(401).json(sessionSecret
      ? { error: 'Нужно войти', login: true }
      : { error: 'Откройте приложение из Telegram' });
  };
}
