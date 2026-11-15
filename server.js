// Сервер Mini App: раздаёт фронтенд из public/ и REST API для учеников и оценок.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { telegramAuth, requireTutor, requireStudent } from './auth.js';
import {
  verifyPassword, hashPassword, createSession, generatePassword, normalizeLogin,
  SESSION_TTL_SEC, COOKIE_NAME,
} from './session.js';
import * as db from './db.js';
import { randomQuote } from './quotes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN;
const DEV_MODE = process.env.DEV_MODE === '1';
// Вход по паролю (без Telegram): хеш пароля и ключ подписи сессий, их записывает
// `npm run set-password`. Работает только если заданы оба.
const PASSWORD_HASH = process.env.PASSWORD_HASH;
const SESSION_SECRET = PASSWORD_HASH ? process.env.SESSION_SECRET : undefined;

if (PASSWORD_HASH && !process.env.SESSION_SECRET) {
  console.error('Задан PASSWORD_HASH, но нет SESSION_SECRET (запусти npm run set-password)');
  process.exit(1);
}
if (!BOT_TOKEN && !SESSION_SECRET && !DEV_MODE) {
  console.error('Нужен BOT_TOKEN (Telegram), PASSWORD_HASH + SESSION_SECRET (вход по паролю) или DEV_MODE=1');
  process.exit(1);
}

const app = express();
// Перед нами стоит Caddy: доверяем его заголовкам X-Forwarded-*,
// чтобы req.ip был IP пользователя, а req.secure — true для HTTPS.
app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));

// ---------- Вход по паролю ----------

// Защита от подбора: не больше 10 неудачных попыток с одного IP за 15 минут.
// Счётчик общий для входа репетитора и учеников.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;
const loginFails = new Map(); // ip → { count, until }

function sessionCookie(req, value, maxAgeSec) {
  // HttpOnly — JavaScript страницы не может прочитать cookie (защита от кражи через XSS).
  // Secure — только по HTTPS (локально на http://localhost флаг не ставим).
  // SameSite=Lax — cookie не уходит с запросами, которые инициирует чужой сайт.
  return [`${COOKIE_NAME}=${value}`, 'Path=/', `Max-Age=${maxAgeSec}`, 'HttpOnly', 'SameSite=Lax',
    ...(req.secure ? ['Secure'] : [])].join('; ');
}

// Проверяет пароль. Без логина — вход репетитора, с логином — вход ученика.
// Возвращает данные для сессии или null.
function checkCredentials(login, password) {
  if (!login) {
    return verifyPassword(password, PASSWORD_HASH) ? { role: 't', id: 1 } : null;
  }
  const student = db.findStudentByLogin(normalizeLogin(login) || '');
  if (!student?.password_hash || !verifyPassword(password, student.password_hash)) return null;
  return { role: 's', id: student.id, version: student.session_version };
}

app.post('/api/login', (req, res) => {
  if (!SESSION_SECRET) return res.status(404).json({ error: 'Вход по паролю выключен' });

  const now = Date.now();
  const fails = loginFails.get(req.ip);
  if (fails && fails.until > now && fails.count >= LOGIN_MAX_FAILS) {
    const min = Math.ceil((fails.until - now) / 60000);
    return res.status(429).json({ error: `Слишком много попыток. Попробуйте через ${min} мин.` });
  }

  const login = req.body?.login;
  const session = checkCredentials(login, String(req.body?.password || ''));
  if (!session) {
    const entry = fails && fails.until > now ? fails : { count: 0, until: now + LOGIN_WINDOW_MS };
    entry.count += 1;
    loginFails.set(req.ip, entry);
    return res.status(401).json({ error: login ? 'Неверный логин или пароль' : 'Неверный пароль' });
  }

  loginFails.delete(req.ip);
  res.setHeader('Set-Cookie', sessionCookie(req, createSession(SESSION_SECRET, session), SESSION_TTL_SEC));
  res.status(204).end();
});

app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
  res.status(204).end();
});

// ---------- API (только для вошедших) ----------

const api = express.Router();
api.use(telegramAuth({
  botToken: BOT_TOKEN,
  devMode: DEV_MODE,
  sessionSecret: SESSION_SECRET,
  getStudentSession: db.getStudentSession,
}));

// Кто я? По ответу фронтенд решает, какой экран показать.
api.get('/me', (req, res) => {
  if (req.studentId) {
    const { name } = db.getStudentSession(req.studentId);
    return res.json({ role: 'student', name });
  }
  res.json({ role: 'tutor' });
});

// ---------- Раздел ученика: только просмотр своих оценок ----------

// Цитата для главной: каждый раз новая. exclude — номер прошлой, чтобы не повторяться.
api.get('/quote', (req, res) => {
  const exclude = req.query.exclude === undefined ? undefined : Number(req.query.exclude);
  res.json(randomQuote(exclude));
});

api.get('/my/grades', requireStudent, (req, res) => {
  const { id, name } = db.getStudentSession(req.studentId);
  res.json({ student: { id, name }, grades: db.listGrades(id) });
});

// ---------- Раздел репетитора ----------

const tutor = express.Router();
tutor.use(requireTutor);

// Проверка id из URL и того, что ученик принадлежит этому репетитору.
function loadStudent(req, res, next) {
  const student = db.getStudent(Number(req.params.id), req.tutorId);
  if (!student) return res.status(404).json({ error: 'Ученик не найден' });
  req.student = student;
  next();
}

// Выдаёт ученику логин и новый пароль. Пароль возвращается в ответе один раз:
// в базе остаётся только его хеш, посмотреть пароль позже будет нельзя.
function grantAccess(res, studentId, tutorId, rawLogin) {
  const login = normalizeLogin(rawLogin);
  if (!login) {
    res.status(400).json({ error: 'Логин: 3–32 символа, латиница, цифры, точка, дефис или _' });
    return null;
  }
  const password = generatePassword();
  const result = db.setStudentAccess(studentId, tutorId, login, hashPassword(password));
  if (result === 'taken') {
    res.status(409).json({ error: `Логин «${login}» уже занят` });
    return null;
  }
  return { login, password };
}

tutor.get('/students', (req, res) => {
  res.json(db.listStudents(req.tutorId));
});

// Логин необязателен: доступ ученику можно выдать и позже, на его карточке.
tutor.post('/students', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name || name.length > 100) return res.status(400).json({ error: 'Введите имя (до 100 символов)' });
  const rawLogin = String(req.body?.login || '').trim();
  if (rawLogin && !normalizeLogin(rawLogin)) {
    return res.status(400).json({ error: 'Логин: 3–32 символа, латиница, цифры, точка, дефис или _' });
  }
  if (rawLogin && db.findStudentByLogin(normalizeLogin(rawLogin))) {
    return res.status(409).json({ error: `Логин «${normalizeLogin(rawLogin)}» уже занят` });
  }

  const student = db.addStudent(req.tutorId, name);
  if (!rawLogin) return res.status(201).json({ ...student, login: null });
  const access = grantAccess(res, student.id, req.tutorId, rawLogin);
  if (!access) return; // логин успели занять между проверкой и записью — ответ уже отправлен
  res.status(201).json({ ...student, ...access });
});

// Выдать доступ или сбросить пароль. Без login в теле — оставляем прежний логин.
tutor.post('/students/:id/access', loadStudent, (req, res) => {
  const access = grantAccess(res, req.student.id, req.tutorId, req.body?.login || req.student.login);
  if (access) res.json(access);
});

tutor.delete('/students/:id', loadStudent, (req, res) => {
  db.deleteStudent(req.student.id, req.tutorId);
  res.status(204).end();
});

tutor.get('/students/:id/grades', loadStudent, (req, res) => {
  res.json({ student: req.student, grades: db.listGrades(req.student.id) });
});

tutor.post('/students/:id/grades', loadStudent, (req, res) => {
  const value = Number(req.body?.value);
  const comment = String(req.body?.comment || '').trim().slice(0, 300) || null;
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    return res.status(400).json({ error: 'Оценка от 1 до 5' });
  }
  res.status(201).json({ id: db.addGrade(req.student.id, value, comment) });
});

tutor.delete('/grades/:id', (req, res) => {
  if (!db.deleteGrade(Number(req.params.id), req.tutorId)) {
    return res.status(404).json({ error: 'Оценка не найдена' });
  }
  res.status(204).end();
});

api.use(tutor);
app.use('/api', api);

// PORT=0 — «любой свободный порт» (так сервер запускают тесты), поэтому
// печатаем реальный порт из server.address(), а не переменную PORT.
const server = app.listen(PORT, () => {
  const modes = [BOT_TOKEN && 'Telegram', SESSION_SECRET && 'пароль', DEV_MODE && 'DEV_MODE'].filter(Boolean);
  console.log(`Tutor Mini App: http://localhost:${server.address().port} (${modes.join(' + ')})`);
});
