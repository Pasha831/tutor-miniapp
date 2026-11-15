// Сервер Mini App: раздаёт фронтенд из public/ и REST API для учеников и оценок.
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { telegramAuth, requireTutor, requireStudent } from './auth.js';
import {
  verifyPassword, hashPassword, createSession, generatePassword, normalizeLogin,
  SESSION_TTL_SEC, COOKIE_NAME,
} from './session.js';
import * as db from './db.js';
import { randomQuote } from './quotes.js';
import { notifyStudent, vapidPublicKey } from './push.js';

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

// ---------- Помощники: задания и фото ----------

const MAX_PHOTOS = 10;           // на задание от каждой стороны
const MAX_TEXT = 2000;
const IMAGE_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// Фото приходит «как есть» в теле запроса (Content-Type: image/jpeg), без multipart:
// браузер сам сжимает снимок и шлёт по одному. 8 МБ — с запасом на один кадр.
const rawImage = express.raw({ type: Object.keys(IMAGE_EXT), limit: '8mb' });

// Тип картинки определяем по первым байтам файла, а не по заголовку запроса:
// заголовок может соврать, а под видом фото можно прислать что угодно.
function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function savePhoto(req, res, assignmentId, author) {
  const mime = sniffImage(req.body);
  if (!mime) return res.status(400).json({ error: 'Нужна картинка: JPEG, PNG или WebP' });
  if (db.countPhotos(assignmentId, author) >= MAX_PHOTOS) {
    return res.status(400).json({ error: `Не больше ${MAX_PHOTOS} фото` });
  }
  // Имя файла случайное: по нему нельзя угадать чужие фото, и пользователь не влияет на путь
  const file = `${crypto.randomUUID()}.${IMAGE_EXT[mime]}`;
  fs.mkdirSync(db.UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(db.UPLOADS_DIR, file), req.body);
  res.status(201).json({ id: db.addPhoto(assignmentId, author, file, mime) });
}

function removeFiles(files) {
  for (const f of files) fs.rm(path.join(db.UPLOADS_DIR, f), { force: true }, () => {});
}

// Срок — дата YYYY-MM-DD, настоящая (не 2026-02-31)
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d) && d.toISOString().slice(0, 10) === value;
}

const shortDate = (ymd) => new Date(`${ymd}T00:00:00Z`)
  .toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const snippet = (text, n = 80) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

// Задание целиком — для экрана задания у репетитора и у ученика
function assignmentDetails(a) {
  return {
    id: a.id, text: a.text, due_date: a.due_date, status: a.status, created_at: a.created_at,
    student_comment: a.student_comment, submitted_at: a.submitted_at,
    feedback: a.feedback, reviewed_at: a.reviewed_at, grade: a.grade,
    photos: db.listPhotos(a.id),
  };
}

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

// Задание ученика: только своё
function loadMyAssignment(req, res, next) {
  const a = db.getAssignment(Number(req.params.id));
  if (!a || a.student_id !== req.studentId) return res.status(404).json({ error: 'Задание не найдено' });
  req.assignment = a;
  next();
}

api.get('/my/assignments', requireStudent, (req, res) => {
  res.json(db.listAssignments(req.studentId));
});

// Открыл задание — значит, увидел: снимаем отметку «новое» / «проверено»
api.get('/my/assignments/:id', requireStudent, loadMyAssignment, (req, res) => {
  db.markAssignmentSeen(req.assignment.id);
  res.json(assignmentDetails(req.assignment));
});

// Фото к решению — только пока задание не сдано
api.post('/my/assignments/:id/photos', requireStudent, loadMyAssignment, rawImage, (req, res) => {
  if (req.assignment.status !== 'assigned') return res.status(409).json({ error: 'Задание уже сдано' });
  savePhoto(req, res, req.assignment.id, 'student');
});

api.post('/my/assignments/:id/submit', requireStudent, loadMyAssignment, (req, res) => {
  const comment = String(req.body?.comment || '').trim().slice(0, MAX_TEXT) || null;
  if (!db.submitAssignment(req.assignment.id, comment)) {
    return res.status(409).json({ error: 'Задание уже сдано' });
  }
  res.json(assignmentDetails(db.getAssignment(req.assignment.id)));
});

// Push: публичный ключ сервера и подписка устройства ученика
api.get('/push/key', requireStudent, (req, res) => res.json({ publicKey: vapidPublicKey() }));

api.post('/push/subscribe', requireStudent, (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || !keys?.p256dh || !keys?.auth) {
    return res.status(400).json({ error: 'Неверная подписка' });
  }
  db.savePushSubscription(req.studentId, { endpoint, p256dh: String(keys.p256dh), auth: String(keys.auth) });
  res.status(201).json({ ok: true });
});

api.post('/push/unsubscribe', requireStudent, (req, res) => {
  db.deletePushSubscription(String(req.body?.endpoint || ''));
  res.status(204).end();
});

// ---------- Фото: и репетитору, и ученику ----------

// Фото видят только ученик, к чьему заданию оно прикреплено, и его репетитор
function loadPhoto(req, res, next) {
  const p = db.getPhoto(Number(req.params.id));
  const allowed = p && ((req.tutorId && p.tutor_id === req.tutorId) || (req.studentId && p.student_id === req.studentId));
  if (!allowed) return res.status(404).json({ error: 'Фото не найдено' });
  req.photo = p;
  next();
}

api.get('/photos/:id', loadPhoto, (req, res) => {
  // Содержимое фото никогда не меняется — пусть браузер держит его в своём кэше
  res.set('Cache-Control', 'private, max-age=604800, immutable');
  res.type(req.photo.mime).sendFile(path.join(db.UPLOADS_DIR, req.photo.file));
});

// Удалить можно только своё фото: репетитор — фото условия, ученик — решения до сдачи
api.delete('/photos/:id', loadPhoto, (req, res) => {
  const p = req.photo;
  const mine = req.tutorId ? p.author === 'tutor' : p.author === 'student' && p.status === 'assigned';
  if (!mine) return res.status(403).json({ error: 'Это фото удалить нельзя' });
  db.deletePhoto(p.id);
  removeFiles([p.file]);
  res.status(204).end();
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
  const files = db.photoFilesOfStudent(req.student.id);
  db.deleteStudent(req.student.id, req.tutorId); // задания и фото в базе удалятся каскадом
  removeFiles(files);
  res.status(204).end();
});

tutor.get('/students/:id/grades', loadStudent, (req, res) => {
  res.json({ student: req.student, grades: db.listGrades(req.student.id) });
});

// category_id — тип оценки (необязателен: без него оценка «без типа»)
tutor.post('/students/:id/grades', loadStudent, (req, res) => {
  const value = Number(req.body?.value);
  const comment = String(req.body?.comment || '').trim().slice(0, 300) || null;
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    return res.status(400).json({ error: 'Оценка от 1 до 5' });
  }
  let categoryId = null;
  if (req.body?.category_id != null) {
    const category = db.getCategory(Number(req.body.category_id), req.tutorId);
    if (!category) return res.status(400).json({ error: 'Нет такого типа оценки' });
    categoryId = category.id;
  }
  res.status(201).json({ id: db.addGrade(req.student.id, value, comment, null, categoryId) });
});

// ---------- Типы оценок ----------

const MAX_CATEGORY_NAME = 40;

// Название и эмодзи из запроса. Эмодзи — до 8 символов (у некоторых эмодзи
// несколько кодовых точек, например 🧑‍🏫); пусто — ставим 🏷️.
function categoryInput(body) {
  const name = String(body?.name ?? '').trim();
  const emoji = String(body?.emoji ?? '').trim() || '🏷️';
  if (!name || name.length > MAX_CATEGORY_NAME) return { error: `Название — до ${MAX_CATEGORY_NAME} символов` };
  if ([...emoji].length > 8) return { error: 'Эмодзи — один значок' };
  return { name, emoji };
}

function loadCategory(req, res, next) {
  db.ensureCategories(req.tutorId);
  const c = db.getCategory(Number(req.params.id), req.tutorId);
  if (!c) return res.status(404).json({ error: 'Тип не найден' });
  req.category = c;
  next();
}

tutor.get('/categories', (req, res) => res.json(db.listCategories(req.tutorId)));

tutor.post('/categories', (req, res) => {
  db.ensureCategories(req.tutorId);
  const input = categoryInput(req.body);
  if (input.error) return res.status(400).json({ error: input.error });
  if (db.categoryNameTaken(req.tutorId, input.name)) return res.status(409).json({ error: `Тип «${input.name}» уже есть` });
  res.status(201).json({ id: db.addCategory(req.tutorId, input.name, input.emoji), ...input });
});

tutor.patch('/categories/:id', loadCategory, (req, res) => {
  const c = req.category;
  const input = categoryInput({ name: req.body?.name ?? c.name, emoji: req.body?.emoji ?? c.emoji });
  if (input.error) return res.status(400).json({ error: input.error });
  if (db.categoryNameTaken(req.tutorId, input.name, c.id)) return res.status(409).json({ error: `Тип «${input.name}» уже есть` });
  db.updateCategory(c.id, req.tutorId, input.name, input.emoji);
  res.json({ id: c.id, ...input });
});

// Удалить можно любой тип, кроме «Домашнего задания»: его ставит проверка ДЗ.
// Оценки удалённого типа остаются — просто без типа.
tutor.delete('/categories/:id', loadCategory, (req, res) => {
  if (req.category.kind === 'homework') {
    return res.status(409).json({ error: 'Тип для домашних заданий удалить нельзя — его можно переименовать' });
  }
  db.deleteCategory(req.category.id, req.tutorId);
  res.status(204).end();
});

// ---------- Задания: репетитор ----------

function loadTutorAssignment(req, res, next) {
  const a = db.getAssignment(Number(req.params.id));
  if (!a || a.tutor_id !== req.tutorId) return res.status(404).json({ error: 'Задание не найдено' });
  req.assignment = a;
  next();
}

tutor.get('/students/:id/assignments', loadStudent, (req, res) => {
  res.json(db.listAssignments(req.student.id));
});

tutor.post('/students/:id/assignments', loadStudent, (req, res) => {
  const text = String(req.body?.text || '').trim();
  const due = String(req.body?.due_date || '');
  if (!text || text.length > MAX_TEXT) return res.status(400).json({ error: `Опишите задание (до ${MAX_TEXT} символов)` });
  if (!validDate(due)) return res.status(400).json({ error: 'Укажите срок' });

  const id = db.addAssignment(req.student.id, text, due);
  notifyStudent(req.student.id, {
    title: '📝 Новое задание',
    body: `${snippet(text)} — до ${shortDate(due)}`,
    url: `/#task-${id}`,
  });
  res.status(201).json({ id });
});

tutor.get('/assignments/:id', loadTutorAssignment, (req, res) => {
  res.json(assignmentDetails(req.assignment));
});

tutor.post('/assignments/:id/photos', loadTutorAssignment, rawImage, (req, res) => {
  savePhoto(req, res, req.assignment.id, 'tutor');
});

// Проверка: оценка 1–5 (обязательна) и отзыв. Оценка попадает в общую историю ученика.
tutor.post('/assignments/:id/review', loadTutorAssignment, (req, res) => {
  const a = req.assignment;
  const value = Number(req.body?.value);
  const feedback = String(req.body?.feedback || '').trim().slice(0, MAX_TEXT) || null;
  if (!Number.isInteger(value) || value < 1 || value > 5) return res.status(400).json({ error: 'Оценка от 1 до 5' });
  if (!db.reviewAssignment(a.id, a.student_id, value, feedback, db.homeworkCategoryId(req.tutorId))) {
    return res.status(409).json({ error: 'Задание уже проверено' });
  }
  notifyStudent(a.student_id, {
    title: `✅ Задание проверено: ${value}`,
    body: feedback ? snippet(feedback) : snippet(a.text),
    url: `/#task-${a.id}`,
  });
  res.json(assignmentDetails(db.getAssignment(a.id)));
});

// Удаление задания: вместе с фото и оценкой за него
tutor.delete('/assignments/:id', loadTutorAssignment, (req, res) => {
  const a = req.assignment;
  const files = db.photoFilesOfAssignment(a.id);
  db.deleteAssignment(a.id);
  if (a.grade_id) db.deleteGrade(a.grade_id, req.tutorId);
  removeFiles(files);
  res.status(204).end();
});

tutor.delete('/grades/:id', (req, res) => {
  if (!db.deleteGrade(Number(req.params.id), req.tutorId)) {
    return res.status(404).json({ error: 'Оценка не найдена' });
  }
  res.status(204).end();
});

api.use(tutor);
app.use('/api', api);

// Слишком большое фото или битый JSON: отвечаем понятным JSON, а не HTML-страницей ошибки
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Файл слишком большой (до 8 МБ)' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Неверный формат запроса' });
  next(err);
});

// PORT=0 — «любой свободный порт» (так сервер запускают тесты), поэтому
// печатаем реальный порт из server.address(), а не переменную PORT.
const server = app.listen(PORT, () => {
  const modes = [BOT_TOKEN && 'Telegram', SESSION_SECRET && 'пароль', DEV_MODE && 'DEV_MODE'].filter(Boolean);
  console.log(`Tutor Mini App: http://localhost:${server.address().port} (${modes.join(' + ')})`);
});
