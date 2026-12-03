// База данных: SQLite, встроенный в Node (модуль node:sqlite) — без внешних зависимостей.
// Вся база — один файл data/tutor.db.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScheduleStore } from './schedule.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'tutor.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);

// tutor_id — идентификатор репетитора. В текущем режиме он один и имеет id=1.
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

// Домашние задания.
//   status: assigned (задано) → submitted (ученик сдал) → reviewed (репетитор проверил)
//   grade_id — оценка за задание: обычная строка в grades, поэтому она входит
//              в общую историю и средний балл ученика
//   seen_by_student — ученик видел текущее состояние: 0 у нового и у только что
//                     проверенного задания (на этом построены «новые» на плитке)
// Фото к заданию: author = tutor (условие) или student (решение); сам файл — в data/uploads.
// Подписки на push-уведомления — по одной на каждое устройство ученика.
db.exec(`
  CREATE TABLE IF NOT EXISTS assignments (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id      INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    text            TEXT    NOT NULL,
    due_date        TEXT    NOT NULL,
    status          TEXT    NOT NULL DEFAULT 'assigned'
                            CHECK (status IN ('assigned', 'submitted', 'reviewed')),
    student_comment TEXT,
    submitted_at    TEXT,
    feedback        TEXT,
    reviewed_at     TEXT,
    grade_id        INTEGER REFERENCES grades(id) ON DELETE SET NULL,
    seen_by_student INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_assignments_student ON assignments(student_id);

  CREATE TABLE IF NOT EXISTS assignment_photos (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    author        TEXT    NOT NULL CHECK (author IN ('tutor', 'student')),
    file          TEXT    NOT NULL,
    mime          TEXT    NOT NULL,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_photos_assignment ON assignment_photos(assignment_id);

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    endpoint   TEXT    NOT NULL UNIQUE,
    p256dh     TEXT    NOT NULL,
    auth       TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );
`);

// Типы оценок (категории): у каждого репетитора свой набор.
//   kind = 'homework' — особый тип: его ставит проверка домашнего задания,
//          поэтому его можно переименовать, но нельзя удалить (у репетитора он один).
//   position — порядок в списке (новые — в конец).
// У оценки ссылка на тип: grades.category_id. Удалили тип — оценки остаются «без типа».
db.exec(`
  CREATE TABLE IF NOT EXISTS grade_categories (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    tutor_id   INTEGER NOT NULL,
    name       TEXT    NOT NULL,
    emoji      TEXT    NOT NULL DEFAULT '🏷️',
    kind       TEXT,
    position   INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_categories_tutor ON grade_categories(tutor_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_homework ON grade_categories(tutor_id, kind) WHERE kind IS NOT NULL;
`);
const gradeColumns = db.prepare('PRAGMA table_info(grades)').all().map((c) => c.name);
if (!gradeColumns.includes('category_id')) {
  db.exec('ALTER TABLE grades ADD COLUMN category_id INTEGER REFERENCES grade_categories(id) ON DELETE SET NULL');
}

// Стартовый набор типов — создаётся у репетитора при первом обращении
export const DEFAULT_CATEGORIES = [
  { name: 'Домашнее задание', emoji: '📝', kind: 'homework' },
  { name: 'Тест', emoji: '🧪', kind: null },
  { name: 'Работа на уроке', emoji: '✏️', kind: null },
  { name: 'Поведение', emoji: '🙂', kind: null },
];

// Подготовленные запросы: параметры (?) подставляются безопасно — защита от SQL-инъекций.
const q = {
  listStudents: db.prepare(`
    SELECT s.id, s.name, s.login,
           COUNT(g.id)            AS grades_count,
           ROUND(AVG(g.value), 2) AS avg,
           (SELECT value FROM grades WHERE student_id = s.id ORDER BY id DESC LIMIT 1) AS last,
           (SELECT COUNT(*) FROM assignments WHERE student_id = s.id AND status = 'submitted') AS to_review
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
  // assignment_id / assignment_text — если оценка поставлена за домашнее задание
  listGrades: db.prepare(`
    SELECT g.id, g.value, g.comment, g.created_at, a.id AS assignment_id, a.text AS assignment_text,
           c.id AS category_id, c.name AS category_name, c.emoji AS category_emoji, c.position AS category_position
    FROM grades g
    LEFT JOIN assignments a ON a.grade_id = g.id
    LEFT JOIN grade_categories c ON c.id = g.category_id
    WHERE g.student_id = ?
    ORDER BY g.id DESC
  `),
  // created_at можно передать явно (демо-данные «из прошлого»), иначе — текущее время
  addGrade: db.prepare(`
    INSERT INTO grades (student_id, value, comment, created_at, category_id)
    VALUES (?, ?, ?, COALESCE(?, datetime('now')), ?)
  `),

  // ---------- Типы оценок ----------
  listCategories: db.prepare(`
    SELECT c.id, c.name, c.emoji, c.kind, c.position,
           (SELECT COUNT(*) FROM grades g WHERE g.category_id = c.id) AS grades_count
    FROM grade_categories c WHERE c.tutor_id = ? ORDER BY c.position, c.id
  `),
  countCategories: db.prepare('SELECT COUNT(*) AS n FROM grade_categories WHERE tutor_id = ?'),
  getCategory: db.prepare('SELECT * FROM grade_categories WHERE id = ? AND tutor_id = ?'),
  homeworkCategory: db.prepare("SELECT id FROM grade_categories WHERE tutor_id = ? AND kind = 'homework'"),
  addCategory: db.prepare(`
    INSERT INTO grade_categories (tutor_id, name, emoji, kind, position)
    VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM grade_categories WHERE tutor_id = ?))
  `),
  updateCategory: db.prepare('UPDATE grade_categories SET name = ?, emoji = ? WHERE id = ? AND tutor_id = ?'),
  deleteCategory: db.prepare('DELETE FROM grade_categories WHERE id = ? AND tutor_id = ?'),
  // Старые оценки за ДЗ (до появления типов) получают тип «Домашнее задание»
  tagOldHomeworkGrades: db.prepare(`
    UPDATE grades SET category_id = ?
    WHERE category_id IS NULL AND id IN (
      SELECT a.grade_id FROM assignments a JOIN students s ON s.id = a.student_id
      WHERE s.tutor_id = ? AND a.grade_id IS NOT NULL)
  `),
  // ---------- Задания ----------
  listAssignments: db.prepare(`
    SELECT a.id, a.text, a.due_date, a.status, a.created_at, a.submitted_at, a.reviewed_at,
           a.seen_by_student, g.value AS grade,
           (SELECT COUNT(*) FROM assignment_photos p WHERE p.assignment_id = a.id AND p.author = 'tutor')   AS tutor_photos,
           (SELECT COUNT(*) FROM assignment_photos p WHERE p.assignment_id = a.id AND p.author = 'student') AS student_photos
    FROM assignments a
    LEFT JOIN grades g ON g.id = a.grade_id
    WHERE a.student_id = ?
    ORDER BY CASE a.status WHEN 'submitted' THEN 0 WHEN 'assigned' THEN 1 ELSE 2 END,
             a.due_date, a.id DESC
  `),
  // Задание вместе с id ученика и репетитора — для проверки, кому его можно показывать
  getAssignment: db.prepare(`
    SELECT a.*, s.tutor_id, g.value AS grade
    FROM assignments a
    JOIN students s ON s.id = a.student_id
    LEFT JOIN grades g ON g.id = a.grade_id
    WHERE a.id = ?
  `),
  addAssignment: db.prepare('INSERT INTO assignments (student_id, text, due_date) VALUES (?, ?, ?)'),
  deleteAssignment: db.prepare('DELETE FROM assignments WHERE id = ?'),
  markSeen: db.prepare('UPDATE assignments SET seen_by_student = 1 WHERE id = ?'),
  submitAssignment: db.prepare(`
    UPDATE assignments SET status = 'submitted', student_comment = ?, submitted_at = datetime('now')
    WHERE id = ? AND status = 'assigned'
  `),
  reviewAssignment: db.prepare(`
    UPDATE assignments
    SET status = 'reviewed', feedback = ?, grade_id = ?, reviewed_at = datetime('now'), seen_by_student = 0
    WHERE id = ? AND status != 'reviewed'
  `),
  listPhotos: db.prepare(
    'SELECT id, author, created_at FROM assignment_photos WHERE assignment_id = ? ORDER BY id',
  ),
  countPhotos: db.prepare('SELECT COUNT(*) AS n FROM assignment_photos WHERE assignment_id = ? AND author = ?'),
  addPhoto: db.prepare('INSERT INTO assignment_photos (assignment_id, author, file, mime) VALUES (?, ?, ?, ?)'),
  getPhoto: db.prepare(`
    SELECT p.*, a.student_id, a.status, s.tutor_id
    FROM assignment_photos p
    JOIN assignments a ON a.id = p.assignment_id
    JOIN students s ON s.id = a.student_id
    WHERE p.id = ?
  `),
  deletePhoto: db.prepare('DELETE FROM assignment_photos WHERE id = ?'),
  // Файлы фото, которые исчезнут вместе с заданием или учеником (их надо удалить с диска)
  photoFilesOfAssignment: db.prepare('SELECT file FROM assignment_photos WHERE assignment_id = ?'),
  photoFilesOfStudent: db.prepare(`
    SELECT p.file FROM assignment_photos p JOIN assignments a ON a.id = p.assignment_id
    WHERE a.student_id = ?
  `),

  // ---------- Push-подписки ----------
  savePushSubscription: db.prepare(`
    INSERT INTO push_subscriptions (student_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET student_id = excluded.student_id,
                                        p256dh = excluded.p256dh, auth = excluded.auth
  `),
  deletePushSubscription: db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?'),
  listPushSubscriptions: db.prepare(
    'SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE student_id = ?',
  ),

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
export const addGrade = (studentId, value, comment, createdAt = null, categoryId = null) =>
  Number(q.addGrade.run(studentId, value, comment, createdAt, categoryId).lastInsertRowid);

// ---------- Типы оценок ----------

// Создать стартовые типы, если у репетитора их ещё нет. Вызывается перед любой
// работой с типами — так у нового репетитора набор появляется сам.
export function ensureCategories(tutorId) {
  if (q.countCategories.get(tutorId).n > 0) return;
  db.exec('BEGIN');
  try {
    for (const c of DEFAULT_CATEGORIES) q.addCategory.run(tutorId, c.name, c.emoji, c.kind, tutorId);
    q.tagOldHomeworkGrades.run(q.homeworkCategory.get(tutorId).id, tutorId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
export const listCategories = (tutorId) => { ensureCategories(tutorId); return q.listCategories.all(tutorId); };
export const getCategory = (id, tutorId) => q.getCategory.get(id, tutorId);
// Занято ли название (без учёта регистра). Сравниваем в JS: lower() в SQLite
// понимает только латиницу, и «олимпиада» не совпала бы с «Олимпиада».
export function categoryNameTaken(tutorId, name, exceptId = 0) {
  const wanted = name.toLocaleLowerCase('ru');
  return q.listCategories.all(tutorId).some((c) => c.id !== exceptId && c.name.toLocaleLowerCase('ru') === wanted);
}
export const homeworkCategoryId = (tutorId) => { ensureCategories(tutorId); return q.homeworkCategory.get(tutorId).id; };
export const addCategory = (tutorId, name, emoji) =>
  Number(q.addCategory.run(tutorId, name, emoji, null, tutorId).lastInsertRowid);
export const updateCategory = (id, tutorId, name, emoji) => q.updateCategory.run(name, emoji, id, tutorId);
export const deleteCategory = (id, tutorId) => q.deleteCategory.run(id, tutorId);
export const setGradeCategory = (gradeId, categoryId) =>
  db.prepare('UPDATE grades SET category_id = ? WHERE id = ?').run(categoryId, gradeId);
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

// ---------- Задания ----------
export const listAssignments = (studentId) => q.listAssignments.all(studentId);
export const getAssignment = (id) => q.getAssignment.get(id);
export const addAssignment = (studentId, text, dueDate) =>
  Number(q.addAssignment.run(studentId, text, dueDate).lastInsertRowid);
export const deleteAssignment = (id) => q.deleteAssignment.run(id);
export const markAssignmentSeen = (id) => q.markSeen.run(id);
export const submitAssignment = (id, comment) => q.submitAssignment.run(comment, id).changes > 0;

// Проверка задания: оценка (строка в grades) и отзыв записываются вместе —
// в транзакции, чтобы не осталось оценки без задания или наоборот.
// Оценка за ДЗ получает тип «Домашнее задание» (categoryId передаёт сервер).
export function reviewAssignment(id, studentId, value, feedback, categoryId = null) {
  db.exec('BEGIN');
  try {
    const gradeId = Number(q.addGrade.run(studentId, value, feedback, null, categoryId).lastInsertRowid);
    if (q.reviewAssignment.run(feedback, gradeId, id).changes === 0) {
      db.exec('ROLLBACK');
      return false;
    }
    db.exec('COMMIT');
    return true;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const listPhotos = (assignmentId) => q.listPhotos.all(assignmentId);
export const countPhotos = (assignmentId, author) => q.countPhotos.get(assignmentId, author).n;
export const addPhoto = (assignmentId, author, file, mime) =>
  Number(q.addPhoto.run(assignmentId, author, file, mime).lastInsertRowid);
export const getPhoto = (id) => q.getPhoto.get(id);
export const deletePhoto = (id) => q.deletePhoto.run(id);
export const photoFilesOfAssignment = (id) => q.photoFilesOfAssignment.all(id).map((r) => r.file);
export const photoFilesOfStudent = (id) => q.photoFilesOfStudent.all(id).map((r) => r.file);

// ---------- Push-подписки ----------
export const savePushSubscription = (studentId, { endpoint, p256dh, auth }) =>
  q.savePushSubscription.run(studentId, endpoint, p256dh, auth);
export const deletePushSubscription = (endpoint) => q.deletePushSubscription.run(endpoint);
export const listPushSubscriptions = (studentId) => q.listPushSubscriptions.all(studentId);

// Папка для фото — рядом с файлом базы (в Docker это том app-data)
export const UPLOADS_DIR = path.join(path.dirname(DB_PATH), 'uploads');
export const schedule = createScheduleStore(db);

