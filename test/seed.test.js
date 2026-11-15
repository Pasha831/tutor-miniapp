// Тест демо-данных: scripts/seed-demo.js создаёт учеников, и они могут войти.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, sessionFrom } from './helpers/server.js';
import { hashPassword } from '../session.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-seed-'));
const DB_PATH = path.join(dir, 'seed.db');
const seed = (...args) => {
  const res = spawnSync(process.execPath, ['scripts/seed-demo.js', ...args], {
    env: { PATH: process.env.PATH, DB_PATH }, encoding: 'utf8', timeout: 20_000,
  });
  assert.equal(res.status, 0, res.stderr);
  // Строки вида "Маша Иванова  логин: masha  пароль: Abc..." → { masha: 'Abc...' }
  return Object.fromEntries([...res.stdout.matchAll(/логин: (\S+)\s+пароль: (\S+)/g)].map((m) => [m[1], m[2]]));
};

let first;
before(() => { first = seed(); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('создаёт четырёх учеников с паролями', () => {
  assert.deepEqual(Object.keys(first).sort(), ['anya', 'dima', 'masha', 'petya']);
  for (const password of Object.values(first)) assert.match(password, /^\w{10}$/);
});

test('ученик входит с напечатанным паролем и видит оценки с датами из прошлого', async () => {
  const srv = await startServer({ DB_PATH, PASSWORD_HASH: hashPassword('x'), SESSION_SECRET: 's' });
  try {
    const login = await srv.request('POST', '/api/login', { body: { login: 'masha', password: first.masha } });
    assert.equal(login.status, 204);
    const my = await srv.request('GET', '/api/my/grades', { cookie: sessionFrom(login) });
    assert.equal(my.data.student.name, 'Маша Иванова');
    assert.equal(my.data.grades.length, 4);
    assert.deepEqual(new Set(my.data.grades.map((g) => g.category_name)),
      new Set(['Тест', 'Работа на уроке', 'Домашнее задание', 'Поведение']), 'у демо-оценок разные типы');
    const oldest = new Date(my.data.grades.at(-1).created_at.replace(' ', 'T') + 'Z');
    assert.ok(Date.now() - oldest > 14 * 86400e3, 'самая старая оценка — недели 2–3 назад');
  } finally {
    await srv.stop();
  }
});

test('повторный запуск ничего не дублирует и пароли не меняет', () => {
  const again = seed();
  assert.deepEqual(again, {}, 'новых паролей не напечатано');
});

test('--reset выдаёт новые пароли, оценки не дублирует', async () => {
  const reset = seed('--reset');
  assert.equal(Object.keys(reset).length, 4);
  assert.notEqual(reset.masha, first.masha);

  const srv = await startServer({ DB_PATH, PASSWORD_HASH: hashPassword('x'), SESSION_SECRET: 's' });
  try {
    const tutor = sessionFrom(await srv.request('POST', '/api/login', { body: { password: 'x' } }));
    const students = (await srv.request('GET', '/api/students', { cookie: tutor })).data;
    assert.equal(students.length, 4);
    assert.equal(students.find((s) => s.login === 'masha').grades_count, 4);
    assert.equal((await srv.request('POST', '/api/login', { body: { login: 'masha', password: first.masha } })).status, 401);
  } finally {
    await srv.stop();
  }
});

test('ученикам, созданным до появления типов, повторный запуск проставляет типы оценкам', async () => {
  // Как на сервере: демо-ученики есть, а у их оценок типа нет
  const raw = new DatabaseSync(DB_PATH);
  raw.exec('UPDATE grades SET category_id = NULL');
  raw.close();

  seed();
  const srv = await startServer({ DB_PATH, PASSWORD_HASH: hashPassword('x'), SESSION_SECRET: 's' });
  try {
    const tutor = sessionFrom(await srv.request('POST', '/api/login', { body: { password: 'x' } }));
    const masha = (await srv.request('GET', '/api/students', { cookie: tutor })).data.find((s) => s.login === 'masha');
    const { grades } = (await srv.request('GET', `/api/students/${masha.id}/grades`, { cookie: tutor })).data;
    assert.equal(grades.length, 4, 'оценки не продублированы');
    assert.ok(grades.every((g) => g.category_name), 'у всех оценок появился тип');
  } finally {
    await srv.stop();
  }
});

