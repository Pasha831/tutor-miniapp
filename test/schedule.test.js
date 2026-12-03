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

  test('прошедшее занятие нельзя отменить или перенести', async () => {
    const old = monday(shiftDay(moscowTime().date, -14));
    assert.equal((await call('POST', '/schedule', fields({ date: old }))).status, 201);
    const [item] = (await week(old)).data;
    const endpoint = `/schedule/${item.id}/${item.occurrence}`;
    assert.equal((await call('DELETE', endpoint)).status, 409);
    assert.equal((await call('PATCH', endpoint, fields())).status, 409);
    assert.equal((await week(old)).data.length, 1);
  });
});
