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

// Подготовленные запросы: параметры (?) подставляются безопасно — защита от SQL-инъекций.
const q = {
  listStudents: db.prepare(`
    SELECT s.id, s.name,
           COUNT(g.id)            AS grades_count,
           ROUND(AVG(g.value), 2) AS avg,
           (SELECT value FROM grades WHERE student_id = s.id ORDER BY id DESC LIMIT 1) AS last
    FROM students s
    LEFT JOIN grades g ON g.student_id = s.id
    WHERE s.tutor_id = ?
    GROUP BY s.id
    ORDER BY s.name COLLATE NOCASE
  `),
  getStudent: db.prepare('SELECT id, name FROM students WHERE id = ? AND tutor_id = ?'),
  addStudent: db.prepare('INSERT INTO students (tutor_id, name) VALUES (?, ?)'),
  deleteStudent: db.prepare('DELETE FROM students WHERE id = ? AND tutor_id = ?'),
  listGrades: db.prepare(
    'SELECT id, value, comment, created_at FROM grades WHERE student_id = ? ORDER BY id DESC',
  ),
  addGrade: db.prepare('INSERT INTO grades (student_id, value, comment) VALUES (?, ?, ?)'),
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
export const addGrade = (studentId, value, comment) =>
  Number(q.addGrade.run(studentId, value, comment).lastInsertRowid);
export const deleteGrade = (id, tutorId) => q.deleteGrade.run(id, tutorId).changes > 0;
