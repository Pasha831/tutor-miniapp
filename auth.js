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

// Express-middleware: кто делает запрос. Кладёт в req одно из двух:
//   req.tutorId   — репетитор: initData Telegram, cookie репетитора или DEV_MODE;
//   req.studentId — ученик: cookie ученика (вход по логину и паролю).
// getStudentSession(id) → { session_version } | undefined — достаёт ученика из базы,
// чтобы проверить, что он не удалён и пароль с момента входа не менялся.
// В режиме пароля репетитор один, поэтому его id всегда 1.
export function telegramAuth({ botToken, devMode, sessionSecret, getStudentSession = () => undefined }) {
  return (req, res, next) => {
    const [type, data] = (req.get('authorization') || '').split(' ');
    const user = type === 'tma' && data && botToken ? validateInitData(data, botToken) : null;

    if (user) {
      req.tutorId = user.id;
      return next();
    }

    const session = sessionSecret ? verifySession(readCookie(req), sessionSecret) : null;
    if (session?.role === 't') {
      req.tutorId = 1;
      return next();
    }
    if (session?.role === 's') {
      const student = getStudentSession(session.id);
      if (student && student.session_version === session.version) {
        req.studentId = session.id;
        return next();
      }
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

// Пускает дальше только репетитора: ученику его разделы API недоступны.
export function requireTutor(req, res, next) {
  if (req.tutorId) return next();
  res.status(403).json({ error: 'Доступно только репетитору' });
}

// Пускает дальше только ученика.
export function requireStudent(req, res, next) {
  if (req.studentId) return next();
  res.status(403).json({ error: 'Доступно только ученику' });
}
