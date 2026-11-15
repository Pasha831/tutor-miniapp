// База данных: SQLite, встроенный в Node (модуль node:sqlite) — без внешних зависимостей.
// Вся база — один файл data/tutor.db.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'tutor.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);

// tutor_id — id пользователя Telegram. Так у каждого репетитора свои ученики.
// ON DELETE CASCADE: удалили ученика — удалились и его оценки.
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS students (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    tutor_id   INTEGER NOT NULL,
    name       TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_students_tutor ON students(tutor_id);

  CREATE TABLE IF NOT EXISTS grades (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    value      INTEGER NOT NULL CHECK (value BETWEEN 1 AND 5),
    comment    TEXT,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_grades_student ON grades(student_id);
`);

// Миграция: доступ ученика (логин и пароль) появился позже, чем таблица.
// В уже существующей базе колонок нет, поэтому добавляем их через ALTER TABLE.
//   login           — логин ученика (в нижнем регистре), у каждого свой: UNIQUE-индекс
//   password_hash   — хеш пароля scrypt, как у репетитора (см. session.js)
//   session_version — увеличивается при смене пароля, и все старые входы ученика
//                     перестают действовать (номер версии зашит в его cookie)
const studentColumns = db.prepare('PRAGMA table_info(students)').all().map((c) => c.name);
if (!studentColumns.includes('login')) {
  db.exec(`
    ALTER TABLE students ADD COLUMN login TEXT;
    ALTER TABLE students ADD COLUMN password_hash TEXT;
    ALTER TABLE students ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
  `);
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_students_login ON students(login)');

// Подготовленные запросы: параметры (?) подставляются безопасно — защита от SQL-инъекций.
const q = {
  listStudents: db.prepare(`
    SELECT s.id, s.name, s.login,
           COUNT(g.id)            AS grades_count,
           ROUND(AVG(g.value), 2) AS avg,
           (SELECT value FROM grades WHERE student_id = s.id ORDER BY id DESC LIMIT 1) AS last
    FROM students s
    LEFT JOIN grades g ON g.student_id = s.id
    WHERE s.tutor_id = ?
    GROUP BY s.id
    ORDER BY s.name COLLATE NOCASE
  `),
  getStudent: db.prepare('SELECT id, name, login FROM students WHERE id = ? AND tutor_id = ?'),
  // Для входа ученика и проверки его сессии — без tutor_id: ученик сам не знает репетитора
  findStudentByLogin: db.prepare(
    'SELECT id, name, password_hash, session_version FROM students WHERE login = ?',
  ),
  getStudentSession: db.prepare('SELECT id, name, session_version FROM students WHERE id = ?'),
  setStudentAccess: db.prepare(`
    UPDATE students SET login = ?, password_hash = ?, session_version = session_version + 1
    WHERE id = ? AND tutor_id = ?
  `),
  addStudent: db.prepare('INSERT INTO students (tutor_id, name) VALUES (?, ?)'),
  deleteStudent: db.prepare('DELETE FROM students WHERE id = ? AND tutor_id = ?'),
  listGrades: db.prepare(
    'SELECT id, value, comment, created_at FROM grades WHERE student_id = ? ORDER BY id DESC',
  ),
  // created_at можно передать явно (демо-данные «из прошлого»), иначе — текущее время
  addGrade: db.prepare(`
    INSERT INTO grades (student_id, value, comment, created_at)
    VALUES (?, ?, ?, COALESCE(?, datetime('now')))
  `),
  // Удаляем оценку, только если её ученик принадлежит этому репетитору.
  deleteGrade: db.prepare(`
    DELETE FROM grades
    WHERE id = ? AND student_id IN (SELECT id FROM students WHERE tutor_id = ?)
  `),
};

export const listStudents = (tutorId) => q.listStudents.all(tutorId);
export const getStudent = (id, tutorId) => q.getStudent.get(id, tutorId);
export const addStudent = (tutorId, name) =>
  ({ id: Number(q.addStudent.run(tutorId, name).lastInsertRowid), name });
export const deleteStudent = (id, tutorId) => q.deleteStudent.run(id, tutorId).changes > 0;
export const listGrades = (studentId) => q.listGrades.all(studentId);
export const addGrade = (studentId, value, comment, createdAt = null) =>
  Number(q.addGrade.run(studentId, value, comment, createdAt).lastInsertRowid);
export const deleteGrade = (id, tutorId) => q.deleteGrade.run(id, tutorId).changes > 0;

export const findStudentByLogin = (login) => q.findStudentByLogin.get(login);
export const getStudentSession = (id) => q.getStudentSession.get(id);

// Выдать или сменить логин и пароль ученика. Возвращает:
//   'ok' — сохранено; 'taken' — логин занят другим учеником; 'not_found' — нет такого ученика.
export function setStudentAccess(id, tutorId, login, passwordHash) {
  try {
    return q.setStudentAccess.run(login, passwordHash, id, tutorId).changes > 0 ? 'ok' : 'not_found';
  } catch (err) {
    if (/UNIQUE/.test(err.message)) return 'taken';
    throw err;
  }
}
