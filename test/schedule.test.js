import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, sessionFrom } from './helpers/server.js';
import { hashPassword } from '../session.js';
import { monday, moscowTime, shiftDay } from '../public/js/schedule-dates.js';

describe('расписание репетитора', () => {
  const password = 'schedule-tutor';
  const date = monday(shiftDay(moscowTime().date, 15));
  const later = shiftDay(date, 7 * 12);
  let server, tutor, learner, studentId, dir, env;
  const call = (method, endpoint, body) => server.request(method, '/api' + endpoint, { body, cookie: tutor });
  const week = (date) => call('GET', '/schedule?week=' + date);
  const fields = (extra = {}) => ({ student_id: studentId, date, start: '16:00', duration: 60, ...extra });

  async function connect() {
    server = await startServer(env);
    tutor = sessionFrom(await server.request('POST', '/api/login', { body: { password } }));
  }

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-schedule-'));
    env = { DB_PATH: path.join(dir, 'schedule.db'), PASSWORD_HASH: hashPassword(password), SESSION_SECRET: 'schedule-secret' };
    await connect();
    const res = await call('POST', '/students', { name: 'Маша', login: 'schedule-masha' });
    studentId = res.data.id;
    learner = sessionFrom(await server.request('POST', '/api/login', { body: { login: 'schedule-masha', password: res.data.password } }));
  });

  after(async () => {
    await server?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('доступ есть только у репетитора, данные и пяти­минутный шаг проверяются на сервере', async () => {
    assert.equal((await server.request('GET', '/api/schedule?week=' + date)).status, 401);
    for (const [method, suffix] of [['GET', '?week=' + date], ['POST', ''], ['PATCH', '/1/' + date], ['DELETE', '/1/' + date]]) {
      assert.equal((await server.request(method, '/api/schedule' + suffix, { cookie: learner })).status, 403);
    }
    assert.equal((await week(shiftDay(date, 1))).status, 400);
    for (const invalid of [
      { date: '2026-02-31' }, { start: '16:01' }, { duration: 15 }, { note: 'x'.repeat(161) }, { student_id: 9999 },
      { repeat: [{ day: 0, start: '10:00' }] }, { repeat: [{ day: 2, start: '11:03' }] }, { repeat: [{ day: 3, start: '23:30' }] },
    ]) assert.equal((await call('POST', '/schedule', fields(invalid))).status, 400);
  });

  test('повторы бессрочны, конфликт не сохраняет ни один из новых слотов', async () => {
    assert.equal((await call('POST', '/schedule', fields({ date: shiftDay(later, 2), start: '18:30' }))).status, 201);
    const repeat = [{ day: 2, start: '18:30' }, { day: 4, start: '12:00' }];
    assert.equal((await call('POST', '/schedule', fields({ repeat }))).status, 409);
    assert.deepEqual((await week(date)).data, []);
    repeat[0].start = '19:30';
    assert.equal((await call('POST', '/schedule', fields({ repeat }))).status, 201);
    assert.deepEqual((await week(date)).data.map((item) => item.start), ['16:00', '19:30', '12:00']);
    assert.deepEqual((await week(shiftDay(later, 21))).data.map((item) => item.start), ['16:00', '19:30', '12:00']);
    assert.equal((await call('POST', '/schedule', fields({ date: later, start: '16:30', repeat: [] }))).status, 409);
  });

  test('перенос и отмена исключают только одно занятие, расписание переживает перезапуск', async () => {
    assert.equal((await call('POST', '/schedule', fields({ date: shiftDay(date, 1), start: '15:00', repeat: [] }))).status, 201);
    const item = (await week(later)).data.find((item) => item.date === shiftDay(later, 1) && item.start === '15:00');
    const endpoint = `/schedule/${item.id}/${item.occurrence}`;
    const moved = shiftDay(later, 3);
    assert.equal((await call('PATCH', endpoint, fields({ date: moved, start: '17:00' }))).status, 204);
    assert.ok((await week(later)).data.some((entry) => entry.id === item.id && entry.date === moved));
    assert.equal((await call('DELETE', endpoint)).status, 204);
    assert.equal((await call('DELETE', endpoint)).status, 404);
    assert.ok(!(await week(later)).data.some((entry) => entry.id === item.id));
    await server.stop();
    await connect();
    assert.ok(!(await week(later)).data.some((entry) => entry.id === item.id));
    assert.ok((await week(shiftDay(later, 7))).data.some((entry) => entry.id === item.id && entry.start === '15:00'));
  });

  test('цена проверяется, сохраняется у всей серии и меняется только у выбранного занятия', async () => {
    const friday = shiftDay(date, 4);
    const draft = fields({ date: friday, start: '17:00', repeat: [{ day: 5, start: '11:00' }] });
    for (const price of [0, -700, 800, '900', 1100.5]) {
      assert.equal((await call('POST', '/schedule', { ...draft, price })).status, 400);
    }
    assert.equal((await call('POST', '/schedule', { ...draft, price: 1100 })).status, 201);
    const pricedWeek = await week(date);
    assert.equal(pricedWeek.headers.get('cache-control'), 'private, no-store');
    const [first, second] = pricedWeek.data.filter((item) => item.price === 1100);
    assert.deepEqual([first.date, second.date], [friday, shiftDay(friday, 1)]);
    const nextFriday = shiftDay(friday, 7);
    const endpoint = `/schedule/${first.id}/${nextFriday}`;
    const nextWeek = shiftDay(date, 7);
    const findPrice = async (targetWeek, id) => (await week(targetWeek)).data.find((item) => item.id === id).price;
    const edits = fields({ date: nextFriday, start: '17:00' });
    assert.equal((await call('PATCH', endpoint, { ...edits, price: 800 })).status, 400);
    assert.equal((await call('PATCH', endpoint, edits)).status, 204);
    assert.equal(await findPrice(nextWeek, first.id), 1100);
    assert.equal((await call('PATCH', endpoint, { ...edits, price: 900 })).status, 204);
    assert.equal(await findPrice(nextWeek, first.id), 900);
    assert.equal((await call('PATCH', endpoint, { ...edits, price: null })).status, 204);
    assert.equal(await findPrice(nextWeek, first.id), null);
    assert.equal(await findPrice(nextWeek, second.id), 1100);
    assert.equal(await findPrice(date, first.id), 1100);
    const student = await server.request('GET', '/api/schedule?week=' + date, { cookie: learner });
    assert.equal(student.status, 403);
    assert.ok(!JSON.stringify(student.data).includes('1100'));
  });

  test('прошедшее занятие можно удалить, но нельзя перенести', async () => {
    const old = monday(shiftDay(moscowTime().date, -14));
    assert.equal((await call('POST', '/schedule', fields({ date: old, start: '08:00', price: 900, repeat: [] }))).status, 201);
    const [item] = (await week(old)).data;
    const endpoint = `/schedule/${item.id}/${item.occurrence}`;
    assert.equal((await call('PATCH', endpoint, fields())).status, 409);
    assert.equal((await call('DELETE', endpoint)).status, 204);
    assert.deepEqual((await week(old)).data, []);
    assert.equal((await week(shiftDay(old, 7))).data[0].price, 900);
  });

  test('ближайшие занятия учитывают перенос и отмену, ограничены тремя на ученика и доступны репетитору', async () => {
    const newStudent = (await call('POST', '/students', { name: 'Соня Тестова' })).data.id;
    const next = shiftDay(later, 100);
    const query = '/schedule/upcoming?student_id=' + newStudent;
    assert.equal((await server.request('GET', '/api' + query, { cookie: learner })).status, 403);
    assert.equal((await call('GET', '/schedule/upcoming?student_id=abc')).status, 400);
    assert.deepEqual((await call('GET', query)).data, []);
    assert.equal((await call('POST', '/schedule', fields({
      student_id: newStudent, date: next, start: '08:00', repeat: [],
    }))).status, 201);
    const [first] = (await call('GET', query)).data;
    assert.equal((await call('DELETE', `/schedule/${first.id}/${next}`)).status, 204);
    const second = shiftDay(next, 7);
    const moved = shiftDay(second, -2);
    assert.equal((await call('PATCH', `/schedule/${first.id}/${second}`, fields({ date: moved, start: '10:10' }))).status, 204);
    const upcoming = await call('GET', query);
    assert.equal(upcoming.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(upcoming.data.map((item) => [item.student_id, item.date, item.start]), [
      [newStudent, moved, '10:10'], [newStudent, shiftDay(next, 14), '08:00'], [newStudent, shiftDay(next, 21), '08:00'],
    ]);
    assert.equal((await call('GET', '/schedule/upcoming')).data.filter((item) => item.student_id === newStudent).length, 3);
  });
});
