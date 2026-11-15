// API-тесты домашних заданий: создание, фото, сдача, проверка с оценкой, уведомления.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, sessionFrom } from './helpers/server.js';
import { hashPassword } from '../session.js';

const PASSWORD = 'tutor-pass';
// Настоящая картинка PNG 1×1 — сервер проверяет тип по первым байтам файла
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const inDays = (n) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);

describe('домашние задания', () => {
  let srv, tutor, outbox;
  const asTutor = (method, p, opts = {}) => srv.request(method, `/api${p}`, { ...opts, cookie: tutor });
  const as = (cookie) => (method, p, opts = {}) => srv.request(method, `/api${p}`, { ...opts, cookie });
  const readOutbox = () => (fs.existsSync(outbox)
    ? fs.readFileSync(outbox, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : []);
  const uploads = () => (fs.existsSync(path.join(srv.dir, 'uploads')) ? fs.readdirSync(path.join(srv.dir, 'uploads')) : []);

  // Новый ученик с доступом: { id, cookie, api }
  async function newStudent(name) {
    const login = `kid${Math.floor(Math.random() * 1e9)}`; // логин — только латиница
    const { data } = await asTutor('POST', '/students', { body: { name, login } });
    const res = await srv.request('POST', '/api/login', { body: { login, password: data.password } });
    const cookie = sessionFrom(res);
    return { id: data.id, cookie, api: as(cookie) };
  }

  before(async () => {
    outbox = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-outbox-')), 'push.jsonl');
    srv = await startServer({ PASSWORD_HASH: hashPassword(PASSWORD), SESSION_SECRET: 's', PUSH_OUTBOX: outbox });
    tutor = sessionFrom(await srv.request('POST', '/api/login', { body: { password: PASSWORD } }));
  });
  after(async () => {
    await srv.stop();
    fs.rmSync(path.dirname(outbox), { recursive: true, force: true });
  });

  test('создание задания: нужен текст и настоящая дата', async () => {
    const kid = await newStudent('Проверка');
    const create = (body) => asTutor('POST', `/students/${kid.id}/assignments`, { body });
    assert.equal((await create({ text: '  ', due_date: inDays(3) })).status, 400);
    assert.equal((await create({ text: 'Читать', due_date: '' })).status, 400);
    assert.equal((await create({ text: 'Читать', due_date: '2026-02-31' })).status, 400);
    assert.equal((await create({ text: 'Читать', due_date: '20.12.2026' })).status, 400);
    assert.equal((await create({ text: 'я'.repeat(2001), due_date: inDays(3) })).status, 400);
    const ok = await create({ text: 'Прочитать §12, ответить на вопросы', due_date: inDays(3) });
    assert.equal(ok.status, 201);

    const list = await asTutor('GET', `/students/${kid.id}/assignments`);
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0].status, 'assigned');
    assert.equal(list.data[0].due_date, inDays(3));
  });

  test('ученик видит новое задание, после открытия оно перестаёт быть «новым»', async () => {
    const kid = await newStudent('Новое');
    const { data: { id } } = await asTutor('POST', `/students/${kid.id}/assignments`, { body: { text: 'Упр. 5', due_date: inDays(2) } });

    const [item] = (await kid.api('GET', '/my/assignments')).data;
    assert.equal(item.id, id);
    assert.equal(item.seen_by_student, 0);

    const detail = await kid.api('GET', `/my/assignments/${id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.text, 'Упр. 5');
    assert.equal((await kid.api('GET', '/my/assignments')).data[0].seen_by_student, 1);
  });

  test('push: подписка устройства и уведомление о новом задании', async () => {
    const kid = await newStudent('Пуш');
    const sub = { endpoint: `https://push.example/${kid.id}`, keys: { p256dh: 'p', auth: 'a' } };
    assert.equal((await kid.api('POST', '/push/subscribe', { body: { ...sub, endpoint: 'http://insecure' } })).status, 400);
    assert.equal((await kid.api('POST', '/push/subscribe', { body: sub })).status, 201);
    assert.equal((await kid.api('POST', '/push/subscribe', { body: sub })).status, 201, 'повторная подписка не дублирует');
    assert.match((await kid.api('GET', '/push/key')).data.publicKey, /^[\w-]{80,}$/);

    const { data: { id } } = await asTutor('POST', `/students/${kid.id}/assignments`, {
      body: { text: 'Выучить стихотворение', due_date: '2026-12-20' },
    });
    const sent = readOutbox().filter((m) => m.endpoint === sub.endpoint);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].title, '📝 Новое задание');
    assert.match(sent[0].body, /Выучить стихотворение — до 20 дек/);
    assert.equal(sent[0].url, `/#task-${id}`);

    assert.equal((await kid.api('POST', '/push/unsubscribe', { body: { endpoint: sub.endpoint } })).status, 204);
    await asTutor('POST', `/students/${kid.id}/assignments`, { body: { text: 'Ещё одно', due_date: inDays(1) } });
    assert.equal(readOutbox().filter((m) => m.endpoint === sub.endpoint).length, 1, 'после отписки не шлём');
  });

  test('фото условия: проверка типа, доступ только своим', async () => {
    const kid = await newStudent('Фото');
    const other = await newStudent('Чужой');
    const { data: { id } } = await asTutor('POST', `/students/${kid.id}/assignments`, { body: { text: 'По фото', due_date: inDays(1) } });

    const fake = await asTutor('POST', `/assignments/${id}/photos`, { raw: Buffer.from('<script>alert(1)</script>'), contentType: 'image/jpeg' });
    assert.equal(fake.status, 400, 'не картинка под видом JPEG');

    const up = await asTutor('POST', `/assignments/${id}/photos`, { raw: PNG });
    assert.equal(up.status, 201);
    const photoId = up.data.id;

    const mine = await kid.api('GET', `/photos/${photoId}`);
    assert.equal(mine.status, 200);
    assert.equal(mine.headers.get('content-type'), 'image/png');
    assert.ok(mine.bytes.equals(PNG), 'отдаётся тот же файл');
    assert.equal((await other.api('GET', `/photos/${photoId}`)).status, 404);
    assert.equal((await srv.request('GET', `/api/photos/${photoId}`)).status, 401);

    const detail = await kid.api('GET', `/my/assignments/${id}`);
    assert.deepEqual(detail.data.photos.map((p) => [p.id, p.author]), [[photoId, 'tutor']]);
    assert.equal((await kid.api('DELETE', `/photos/${photoId}`)).status, 403, 'ученик не удалит фото условия');
  });

  test('слишком большое фото → 413 с понятной ошибкой; не больше 10 фото', async () => {
    const kid = await newStudent('Лимиты');
    const { data: { id } } = await asTutor('POST', `/students/${kid.id}/assignments`, { body: { text: 'x', due_date: inDays(1) } });
    const huge = Buffer.concat([PNG, Buffer.alloc(9 * 1024 * 1024)]);
    const big = await asTutor('POST', `/assignments/${id}/photos`, { raw: huge });
    assert.equal(big.status, 413);
    assert.match(big.data.error, /слишком большой/);

    for (let i = 0; i < 10; i++) assert.equal((await asTutor('POST', `/assignments/${id}/photos`, { raw: PNG })).status, 201);
    assert.equal((await asTutor('POST', `/assignments/${id}/photos`, { raw: PNG })).status, 400);
  });

  test('сдача: фото решения и комментарий, после сдачи менять нельзя', async () => {
    const kid = await newStudent('Сдача');
    const { data: { id } } = await asTutor('POST', `/students/${kid.id}/assignments`, { body: { text: 'Решить №3', due_date: inDays(1) } });

    const p1 = await kid.api('POST', `/my/assignments/${id}/photos`, { raw: PNG });
    const p2 = await kid.api('POST', `/my/assignments/${id}/photos`, { raw: PNG });
    assert.equal(p1.status, 201);
    assert.equal((await kid.api('DELETE', `/photos/${p2.data.id}`)).status, 204, 'своё фото до сдачи удалить можно');

    const submitted = await kid.api('POST', `/my/assignments/${id}/submit`, { body: { comment: 'Готово, второй пункт не понял' } });
    assert.equal(submitted.status, 200);
    assert.equal(submitted.data.status, 'submitted');
    assert.equal(submitted.data.student_comment, 'Готово, второй пункт не понял');
    assert.deepEqual(submitted.data.photos.map((p) => p.author), ['student']);

    assert.equal((await kid.api('POST', `/my/assignments/${id}/submit`, {})).status, 409);
    assert.equal((await kid.api('POST', `/my/assignments/${id}/photos`, { raw: PNG })).status, 409);
    assert.equal((await kid.api('DELETE', `/photos/${p1.data.id}`)).status, 403, 'после сдачи фото не удалить');

    const students = (await asTutor('GET', '/students')).data;
    assert.equal(students.find((s) => s.id === kid.id).to_review, 1, 'у репетитора — «на проверке»');
    assert.equal((await asTutor('GET', `/photos/${p1.data.id}`)).status, 200, 'репетитор видит фото решения');
  });

  test('проверка: оценка попадает в общую историю как ДЗ, ученику приходит уведомление', async () => {
    const kid = await newStudent('Оценка');
    await kid.api('POST', '/push/subscribe', { body: { endpoint: `https://push.example/r${kid.id}`, keys: { p256dh: 'p', auth: 'a' } } });
    const { data: { id } } = await asTutor('POST', `/students/${kid.id}/assignments`, { body: { text: 'Сочинение', due_date: inDays(1) } });
    await kid.api('POST', `/my/assignments/${id}/submit`, { body: {} });
    await kid.api('GET', `/my/assignments/${id}`); // ученик открыл — «новое» снято

    assert.equal((await asTutor('POST', `/assignments/${id}/review`, { body: { value: 6 } })).status, 400);
    assert.equal((await asTutor('POST', `/assignments/${id}/review`, { body: { feedback: 'без оценки' } })).status, 400);
    const reviewed = await asTutor('POST', `/assignments/${id}/review`, { body: { value: 5, feedback: 'Отличная работа!' } });
    assert.equal(reviewed.status, 200);
    assert.equal(reviewed.data.status, 'reviewed');
    assert.equal(reviewed.data.grade, 5);
    assert.equal(reviewed.data.feedback, 'Отличная работа!');
    assert.equal((await asTutor('POST', `/assignments/${id}/review`, { body: { value: 4 } })).status, 409);

    const my = (await kid.api('GET', '/my/grades')).data;
    assert.deepEqual(my.grades.map((g) => [g.value, g.comment, g.assignment_id, g.assignment_text]),
      [[5, 'Отличная работа!', id, 'Сочинение']]);
    assert.equal((await kid.api('GET', '/my/assignments')).data[0].seen_by_student, 0, 'проверенное снова «новое»');

    const [msg] = readOutbox().filter((m) => m.endpoint === `https://push.example/r${kid.id}` && m.title.startsWith('✅'));
    assert.equal(msg.title, '✅ Задание проверено: 5');
    assert.equal(msg.body, 'Отличная работа!');
  });

  test('чужие задания недоступны, ученику закрыты действия репетитора', async () => {
    const kid = await newStudent('Свой');
    const other = await newStudent('Другой');
    const { data: { id } } = await asTutor('POST', `/students/${kid.id}/assignments`, { body: { text: 'Только для своего', due_date: inDays(1) } });
    assert.equal((await other.api('GET', `/my/assignments/${id}`)).status, 404);
    assert.equal((await other.api('POST', `/my/assignments/${id}/submit`, {})).status, 404);
    assert.equal((await kid.api('POST', `/assignments/${id}/review`, { body: { value: 5 } })).status, 403, 'себе не оценить');
    assert.equal((await kid.api('POST', `/students/${kid.id}/assignments`, { body: { text: 'x', due_date: inDays(1) } })).status, 403);
    assert.equal((await kid.api('DELETE', `/assignments/${id}`)).status, 403);
  });

  test('удаление задания убирает его фото с диска и оценку за него', async () => {
    const kid = await newStudent('Удаление');
    const { data: { id } } = await asTutor('POST', `/students/${kid.id}/assignments`, { body: { text: 'Удалим', due_date: inDays(1) } });
    const before = uploads().length;
    await asTutor('POST', `/assignments/${id}/photos`, { raw: PNG });
    await kid.api('POST', `/my/assignments/${id}/photos`, { raw: PNG });
    await kid.api('POST', `/my/assignments/${id}/submit`, {});
    await asTutor('POST', `/assignments/${id}/review`, { body: { value: 3 } });
    assert.equal(uploads().length, before + 2);

    assert.equal((await asTutor('DELETE', `/assignments/${id}`)).status, 204);
    await new Promise((r) => setTimeout(r, 100)); // файлы удаляются асинхронно
    assert.equal(uploads().length, before);
    assert.deepEqual((await kid.api('GET', '/my/grades')).data.grades, []);
    assert.equal((await kid.api('GET', `/my/assignments/${id}`)).status, 404);
  });

  test('удаление ученика убирает файлы его фото', async () => {
    const kid = await newStudent('Уходит');
    const { data: { id } } = await asTutor('POST', `/students/${kid.id}/assignments`, { body: { text: 'x', due_date: inDays(1) } });
    const before = uploads().length;
    await asTutor('POST', `/assignments/${id}/photos`, { raw: PNG });
    assert.equal(uploads().length, before + 1);
    await asTutor('DELETE', `/students/${kid.id}`);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(uploads().length, before);
  });
});
