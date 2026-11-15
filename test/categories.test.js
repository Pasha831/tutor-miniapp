// API-тесты типов оценок (категорий): стартовый набор, добавление, переименование,
// удаление, оценка с типом, тип у оценки за ДЗ, изоляция между репетиторами.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, sessionFrom, signInitData } from './helpers/server.js';
import { hashPassword } from '../session.js';

const PASSWORD = 'pass';

describe('типы оценок', () => {
  let srv, tutor;
  const api = (method, p, body) => srv.request(method, `/api${p}`, { body, cookie: tutor });

  before(async () => {
    srv = await startServer({ PASSWORD_HASH: hashPassword(PASSWORD), SESSION_SECRET: 's' });
    tutor = sessionFrom(await srv.request('POST', '/api/login', { body: { password: PASSWORD } }));
  });
  after(() => srv.stop());

  test('у нового репетитора сразу есть стартовые типы, «Домашнее задание» — особый', async () => {
    const { status, data } = await api('GET', '/categories');
    assert.equal(status, 200);
    assert.deepEqual(data.map((c) => [c.emoji, c.name]), [
      ['📝', 'Домашнее задание'], ['🧪', 'Тест'], ['✏️', 'Работа на уроке'], ['🙂', 'Поведение'],
    ]);
    assert.equal(data[0].kind, 'homework');
    assert.equal((await api('GET', '/categories')).data.length, 4, 'повторный запрос не дублирует');
  });

  test('добавление: эмодзи по умолчанию, проверка названия, без дублей', async () => {
    const created = await api('POST', '/categories', { name: '  Олимпиада ', emoji: '🏅' });
    assert.equal(created.status, 201);
    assert.deepEqual([created.data.name, created.data.emoji], ['Олимпиада', '🏅']);
    const plain = await api('POST', '/categories', { name: 'Диктант' });
    assert.equal(plain.data.emoji, '🏷️');
    const multi = await api('POST', '/categories', { name: 'Наставник', emoji: '🧑‍🏫' });
    assert.equal(multi.status, 201, 'эмодзи из нескольких кодовых точек — это один значок');

    assert.equal((await api('POST', '/categories', { name: '' })).status, 400);
    assert.equal((await api('POST', '/categories', { name: 'я'.repeat(41) })).status, 400);
    assert.equal((await api('POST', '/categories', { name: 'x', emoji: 'абвгдежзи' })).status, 400);
    assert.equal((await api('POST', '/categories', { name: 'олимпиада' })).status, 409, 'регистр не важен');

    const names = (await api('GET', '/categories')).data.map((c) => c.name);
    assert.deepEqual(names.slice(-3), ['Олимпиада', 'Диктант', 'Наставник'], 'новые — в конец');
  });

  test('переименование и смена эмодзи; занятое имя — 409', async () => {
    const { data: { id } } = await api('POST', '/categories', { name: 'Проект', emoji: '📐' });
    const renamed = await api('PATCH', `/categories/${id}`, { name: 'Проектная работа' });
    assert.equal(renamed.status, 200);
    assert.deepEqual([renamed.data.name, renamed.data.emoji], ['Проектная работа', '📐'], 'эмодзи не тронут');
    assert.equal((await api('PATCH', `/categories/${id}`, { emoji: '🛠️' })).data.emoji, '🛠️');
    assert.equal((await api('PATCH', `/categories/${id}`, { name: 'Тест' })).status, 409);
    assert.equal((await api('PATCH', '/categories/999999', { name: 'x' })).status, 404);
  });

  test('оценка с типом видна в истории с названием и эмодзи; чужой тип — 400', async () => {
    const { data: kid } = await api('POST', '/students', { name: 'Типы' });
    const test = (await api('GET', '/categories')).data.find((c) => c.name === 'Тест');
    assert.equal((await api('POST', `/students/${kid.id}/grades`, { value: 4, category_id: test.id })).status, 201);
    assert.equal((await api('POST', `/students/${kid.id}/grades`, { value: 3 })).status, 201, 'без типа — тоже можно');
    assert.equal((await api('POST', `/students/${kid.id}/grades`, { value: 5, category_id: 999999 })).status, 400);

    const grades = (await api('GET', `/students/${kid.id}/grades`)).data.grades;
    assert.deepEqual(grades.map((g) => [g.value, g.category_name, g.category_emoji]), [[3, null, null], [4, 'Тест', '🧪']]);
    const count = (await api('GET', '/categories')).data.find((c) => c.id === test.id).grades_count;
    assert.ok(count >= 1, 'в списке типов видно, сколько оценок');
  });

  test('удаление типа: оценки остаются без типа; «Домашнее задание» удалить нельзя', async () => {
    const { data: kid } = await api('POST', '/students', { name: 'Удаление типа' });
    const { data: cat } = await api('POST', '/categories', { name: 'Временный' });
    await api('POST', `/students/${kid.id}/grades`, { value: 5, category_id: cat.id });

    assert.equal((await api('DELETE', `/categories/${cat.id}`)).status, 204);
    const [grade] = (await api('GET', `/students/${kid.id}/grades`)).data.grades;
    assert.equal(grade.value, 5, 'оценка на месте');
    assert.equal(grade.category_id, null);

    const homework = (await api('GET', '/categories')).data.find((c) => c.kind === 'homework');
    assert.equal((await api('DELETE', `/categories/${homework.id}`)).status, 409);
    assert.equal((await api('PATCH', `/categories/${homework.id}`, { name: 'Домашка' })).status, 200, 'переименовать можно');
  });

  test('проверка ДЗ ставит оценку с типом «Домашнее задание»; ученик видит тип', async () => {
    const { data: kid } = await api('POST', '/students', { name: 'ДЗ с типом', login: 'hw.typed' });
    const { data: { id } } = await api('POST', `/students/${kid.id}/assignments`, { text: 'Упр. 1', due_date: '2030-01-01' });
    await api('POST', `/assignments/${id}/review`, { value: 5 });

    const login = await srv.request('POST', '/api/login', { body: { login: 'hw.typed', password: kid.password } });
    const my = (await srv.request('GET', '/api/my/grades', { cookie: sessionFrom(login) })).data;
    const homework = (await api('GET', '/categories')).data.find((c) => c.kind === 'homework');
    assert.equal(my.grades[0].category_id, homework.id);
    assert.equal(my.grades[0].category_emoji, '📝');
  });

  test('ученику управление типами недоступно', async () => {
    const { data: kid } = await api('POST', '/students', { name: 'Без прав', login: 'no.rights' });
    const cookie = sessionFrom(await srv.request('POST', '/api/login', { body: { login: 'no.rights', password: kid.password } }));
    assert.equal((await srv.request('GET', '/api/categories', { cookie })).status, 403);
    assert.equal((await srv.request('POST', '/api/categories', { body: { name: 'x' }, cookie })).status, 403);
  });
});

describe('типы оценок: у каждого репетитора свои', () => {
  const BOT_TOKEN = '1:T';
  let srv;
  const as = (id) => ({ Authorization: `tma ${signInitData({ user: JSON.stringify({ id }), auth_date: String(Math.floor(Date.now() / 1000)) }, BOT_TOKEN)}` });
  before(async () => { srv = await startServer({ BOT_TOKEN }); });
  after(() => srv.stop());

  test('тип одного репетитора не виден и не применим у другого', async () => {
    const mine = await srv.request('POST', '/api/categories', { body: { name: 'Только у Анны' }, headers: as(42) });
    assert.equal(mine.status, 201);
    const other = (await srv.request('GET', '/api/categories', { headers: as(43) })).data;
    assert.equal(other.length, 4, 'у второго — только стартовый набор');
    assert.ok(!other.some((c) => c.id === mine.data.id));

    const kid = await srv.request('POST', '/api/students', { body: { name: 'Ученик Бориса' }, headers: as(43) });
    const res = await srv.request('POST', `/api/students/${kid.data.id}/grades`, { body: { value: 5, category_id: mine.data.id }, headers: as(43) });
    assert.equal(res.status, 400);
    assert.equal((await srv.request('DELETE', `/api/categories/${mine.data.id}`, { headers: as(43) })).status, 404);
  });
});
