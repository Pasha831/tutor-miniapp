// Миграция: база «старого формата» (как на сервере до появления типов оценок)
// открывается новой версией — колонка category_id добавляется, данные целы,
// старые оценки за ДЗ получают тип «Домашнее задание».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('старая база мигрирует без потери данных', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-migrate-'));
  const file = path.join(dir, 'old.db');
  // Схема до этого изменения: в grades нет category_id, таблицы типов нет
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE students (id INTEGER PRIMARY KEY AUTOINCREMENT, tutor_id INTEGER NOT NULL, name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), login TEXT, password_hash TEXT, session_version INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE grades (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      value INTEGER NOT NULL, comment TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE assignments (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, text TEXT NOT NULL,
      due_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'assigned', student_comment TEXT, submitted_at TEXT,
      feedback TEXT, reviewed_at TEXT, grade_id INTEGER, seen_by_student INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO students (tutor_id, name) VALUES (1, 'Старый ученик');
    INSERT INTO grades (student_id, value, comment) VALUES (1, 4, 'обычная'), (1, 5, 'за ДЗ');
    INSERT INTO assignments (student_id, text, due_date, status, grade_id) VALUES (1, 'Старое ДЗ', '2026-01-01', 'reviewed', 2);
    CREATE TABLE schedule_lessons (
      id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id), date TEXT NOT NULL,
      start TEXT NOT NULL, duration INTEGER NOT NULL, note TEXT NOT NULL, weekly INTEGER NOT NULL
    );
    CREATE TABLE schedule_exceptions (
      lesson_id INTEGER NOT NULL REFERENCES schedule_lessons(id), occurrence TEXT NOT NULL,
      date TEXT, start TEXT, duration INTEGER, note TEXT, PRIMARY KEY (lesson_id, occurrence)
    );
    INSERT INTO schedule_lessons VALUES (1, 1, '2026-01-05', '16:00', 60, '', 1);
    INSERT INTO schedule_exceptions VALUES (1, '2026-01-12', '2026-01-13', '17:00', 45, 'Перенос');
    INSERT INTO schedule_exceptions VALUES (1, '2026-01-19', NULL, NULL, NULL, NULL);
  `);
  old.close();

  process.env.DB_PATH = file;
  const db = await import('../db.js');
  const before = db.listGrades(1);
  assert.equal(before.length, 2, 'оценки на месте');
  assert.ok('category_id' in before[0], 'колонка добавлена');

  db.listCategories(1); // первое обращение к типам — стартовый набор + разметка старых ДЗ
  const grades = Object.fromEntries(db.listGrades(1).map((g) => [g.comment, g]));
  assert.equal(grades['за ДЗ'].category_name, 'Домашнее задание');
  assert.equal(db.schedule.week(1, '2026-01-05')[0].price, null);
  const [moved] = db.schedule.week(1, '2026-01-12');
  assert.deepEqual([moved.date, moved.start, moved.price], ['2026-01-13', '17:00', null]);
  assert.deepEqual(db.schedule.week(1, '2026-01-19'), []);
  assert.equal(grades['обычная'].category_id, null, 'обычная оценка остаётся без типа');
  fs.rmSync(dir, { recursive: true, force: true });
});
