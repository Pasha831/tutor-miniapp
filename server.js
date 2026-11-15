// Сервер Mini App: раздаёт фронтенд из public/ и REST API для учеников и оценок.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { telegramAuth } from './auth.js';
import * as db from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN;
const DEV_MODE = process.env.DEV_MODE === '1';

if (!BOT_TOKEN && !DEV_MODE) {
  console.error('Нужен BOT_TOKEN (токен от @BotFather) или DEV_MODE=1 для локальной разработки');
  process.exit(1);
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));

const api = express.Router();
api.use(telegramAuth({ botToken: BOT_TOKEN, devMode: DEV_MODE }));

// Проверка id из URL и того, что ученик принадлежит этому репетитору.
function loadStudent(req, res, next) {
  const student = db.getStudent(Number(req.params.id), req.tutorId);
  if (!student) return res.status(404).json({ error: 'Ученик не найден' });
  req.student = student;
  next();
}

api.get('/students', (req, res) => {
  res.json(db.listStudents(req.tutorId));
});

api.post('/students', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name || name.length > 100) return res.status(400).json({ error: 'Введите имя (до 100 символов)' });
  res.status(201).json(db.addStudent(req.tutorId, name));
});

api.delete('/students/:id', loadStudent, (req, res) => {
  db.deleteStudent(req.student.id, req.tutorId);
  res.status(204).end();
});

api.get('/students/:id/grades', loadStudent, (req, res) => {
  res.json({ student: req.student, grades: db.listGrades(req.student.id) });
});

api.post('/students/:id/grades', loadStudent, (req, res) => {
  const value = Number(req.body?.value);
  const comment = String(req.body?.comment || '').trim().slice(0, 300) || null;
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    return res.status(400).json({ error: 'Оценка от 1 до 5' });
  }
  res.status(201).json({ id: db.addGrade(req.student.id, value, comment) });
});

api.delete('/grades/:id', (req, res) => {
  if (!db.deleteGrade(Number(req.params.id), req.tutorId)) {
    return res.status(404).json({ error: 'Оценка не найдена' });
  }
  res.status(204).end();
});

app.use('/api', api);

app.listen(PORT, () => {
  console.log(`Tutor Mini App: http://localhost:${PORT}${DEV_MODE ? ' (DEV_MODE)' : ''}`);
});
