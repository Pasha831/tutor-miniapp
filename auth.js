// Авторизация Mini App.
// Telegram передаёт приложению строку initData (данные пользователя + подпись hash).
// Подпись сделана токеном бота, поэтому подделать её без токена нельзя.
// Алгоритм из документации: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
import crypto from 'node:crypto';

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

// Express-middleware: фронтенд шлёт заголовок "Authorization: tma <initData>".
// В режиме разработки (DEV_MODE=1) без Telegram подставляем тестового пользователя,
// чтобы можно было открыть приложение в обычном браузере.
export function telegramAuth({ botToken, devMode }) {
  return (req, res, next) => {
    const [type, data] = (req.get('authorization') || '').split(' ');
    const user = type === 'tma' && data && botToken ? validateInitData(data, botToken) : null;

    if (user) {
      req.tutorId = user.id;
      return next();
    }
    if (devMode) {
      req.tutorId = 1;
      return next();
    }
    res.status(401).json({ error: 'Откройте приложение из Telegram' });
  };
}
