// API-тесты: настоящий сервер в отдельном процессе + настоящие HTTP-запросы.
// Запуск — npm test. Каждый блок describe поднимает свой сервер с пустой базой.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { startServer, signInitData, sessionFrom } from './helpers/server.js';
import { hashPassword } from '../session.js';

const PASSWORD = 'правильный-пароль';
const PASSWORD_ENV = { PASSWORD_HASH: hashPassword(PASSWORD), SESSION_SECRET: 'test-secret' };

describe('вход по паролю', () => {
  let srv;
  before(async () => { srv = await startServer(PASSWORD_ENV); });
  after(() => srv.stop());

  test('без входа API отвечает 401 с подсказкой показать экран входа', async () => {
    const res = await srv.request('GET', '/api/students');
    assert.equal(res.status, 401);
    assert.deepEqual(res.data, { error: 'Нужно войти', login: true });
  });

  test('страница и /sw.js открываются без входа', async () => {
    assert.equal((await srv.request('GET', '/')).status, 200);
    assert.equal((await srv.request('GET', '/sw.js')).status, 200);
  });

  test('неверный пароль → 401, cookie не выдаётся', async () => {
    const res = await srv.request('POST', '/api/login', { body: { password: 'не тот' } });
    assert.equal(res.status, 401);
    assert.equal(res.data.error, 'Неверный пароль');
    assert.equal(res.headers.get('set-cookie'), null);
  });

  test('верный пароль → cookie сессии на 30 дней с HttpOnly и SameSite', async () => {
    const res = await srv.request('POST', '/api/login', { body: { password: PASSWORD } });
    assert.equal(res.status, 204);
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /^session=\d+\.[\w-]+;/);
    assert.match(cookie, /Max-Age=2592000/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.doesNotMatch(cookie, /Secure/, 'по обычному http флага Secure быть не должно');
  });

  test('за HTTPS-прокси (Caddy) cookie получает флаг Secure', async () => {
    const res = await srv.request('POST', '/api/login', {
      body: { password: PASSWORD },
      headers: { 'X-Forwarded-Proto': 'https' },
    });
    assert.match(res.headers.get('set-cookie'), /Secure/);
  });

  test('с cookie сессии API доступен', async () => {
    const login = await srv.request('POST', '/api/login', { body: { password: PASSWORD } });
    const res = await srv.request('GET', '/api/students', { cookie: sessionFrom(login) });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.data));
  });

  test('поддельная cookie не пускает', async () => {
    const forged = `session=${Math.floor(Date.now() / 1000) + 9999999}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
    assert.equal((await srv.request('GET', '/api/students', { cookie: forged })).status, 401);
  });

  test('выход стирает cookie', async () => {
    const res = await srv.request('POST', '/api/logout');
    assert.equal(res.status, 204);
    assert.match(res.headers.get('set-cookie'), /^session=;.*Max-Age=0/);
  });
});

describe('защита от подбора пароля', () => {
  let srv;
  before(async () => { srv = await startServer(PASSWORD_ENV); });
  after(() => srv.stop());

  test('после 10 ошибок вход закрыт даже с верным паролем (429)', async () => {
    for (let i = 0; i < 10; i++) {
      assert.equal((await srv.request('POST', '/api/login', { body: { password: 'x' } })).status, 401);
    }
    const res = await srv.request('POST', '/api/login', { body: { password: PASSWORD } });
    assert.equal(res.status, 429);
    assert.match(res.data.error, /Слишком много попыток/);
  });
});

describe('ученики и оценки', () => {
  let srv, cookie;
  const api = (method, path, body) => srv.request(method, `/api${path}`, { body, cookie });

  before(async () => {
    srv = await startServer(PASSWORD_ENV);
    cookie = sessionFrom(await srv.request('POST', '/api/login', { body: { password: PASSWORD } }));
  });
  after(() => srv.stop());

  test('полный сценарий: ученик → оценки → средний балл → удаление', async () => {
    const created = await api('POST', '/students', { name: '  Маша  ' });
    assert.equal(created.status, 201);
    assert.equal(created.data.name, 'Маша', 'пробелы по краям обрезаются');
    const id = created.data.id;

    assert.equal((await api('POST', `/students/${id}/grades`, { value: 5, comment: 'молодец' })).status, 201);
    assert.equal((await api('POST', `/students/${id}/grades`, { value: 4 })).status, 201);

    const card = await api('GET', `/students/${id}/grades`);
    assert.equal(card.status, 200);
    assert.equal(card.data.student.name, 'Маша');
    assert.deepEqual(card.data.grades.map((g) => g.value).sort(), [4, 5]);
    assert.equal(card.data.grades.find((g) => g.value === 5).comment, 'молодец');

    const list = await api('GET', '/students');
    const masha = list.data.find((s) => s.id === id);
    assert.equal(masha.grades_count, 2);
    assert.equal(masha.avg, 4.5);

    const gradeId = card.data.grades[0].id;
    assert.equal((await api('DELETE', `/grades/${gradeId}`)).status, 204);
    assert.equal((await api('DELETE', `/grades/${gradeId}`)).status, 404, 'второй раз удалять нечего');

    assert.equal((await api('DELETE', `/students/${id}`)).status, 204);
    assert.equal((await api('GET', `/students/${id}/grades`)).status, 404);
  });

  test('имя ученика обязательно и не длиннее 100 символов', async () => {
    assert.equal((await api('POST', '/students', { name: '   ' })).status, 400);
    assert.equal((await api('POST', '/students', {})).status, 400);
    assert.equal((await api('POST', '/students', { name: 'я'.repeat(101) })).status, 400);
    assert.equal((await api('POST', '/students', { name: 'я'.repeat(100) })).status, 201);
  });

  test('оценка — только целое от 1 до 5', async () => {
    const { data: { id } } = await api('POST', '/students', { name: 'Петя' });
    for (const value of [0, 6, 3.5, 'пять', null]) {
      assert.equal((await api('POST', `/students/${id}/grades`, { value })).status, 400, `value=${value}`);
    }
    for (const value of [1, 5]) {
      assert.equal((await api('POST', `/students/${id}/grades`, { value })).status, 201);
    }
  });

  test('несуществующий ученик → 404', async () => {
    assert.equal((await api('GET', '/students/999999/grades')).status, 404);
    assert.equal((await api('POST', '/students/999999/grades', { value: 5 })).status, 404);
    assert.equal((await api('DELETE', '/students/999999')).status, 404);
  });
});

describe('режим Telegram Mini App', () => {
  const BOT_TOKEN = '123456:TEST-TOKEN';
  let srv;
  // Заголовок Authorization так же, как его шлёт фронтенд внутри Telegram
  const as = (tutorId) => ({
    Authorization: `tma ${signInitData({
      user: JSON.stringify({ id: tutorId, first_name: 'Тест' }),
      auth_date: String(Math.floor(Date.now() / 1000)),
    }, BOT_TOKEN)}`,
  });

  before(async () => { srv = await startServer({ BOT_TOKEN }); });
  after(() => srv.stop());

  test('без initData → 401 без подсказки про экран входа', async () => {
    const res = await srv.request('GET', '/api/students');
    assert.equal(res.status, 401);
    assert.equal(res.data.login, undefined);
  });

  test('вход по паролю в этом режиме выключен', async () => {
    assert.equal((await srv.request('POST', '/api/login', { body: { password: 'x' } })).status, 404);
  });

  test('initData, подписанная чужим токеном, не пускает', async () => {
    const fake = signInitData({ user: JSON.stringify({ id: 1 }), auth_date: String(Math.floor(Date.now() / 1000)) }, '999:OTHER');
    assert.equal((await srv.request('GET', '/api/students', { headers: { Authorization: `tma ${fake}` } })).status, 401);
  });

  test('репетиторы не видят и не трогают чужих учеников', async () => {
    const anna = await srv.request('POST', '/api/students', { body: { name: 'Ученик Анны' }, headers: as(42) });
    assert.equal(anna.status, 201);
    const id = anna.data.id;

    const boris = await srv.request('GET', '/api/students', { headers: as(43) });
    assert.deepEqual(boris.data, []);
    assert.equal((await srv.request('GET', `/api/students/${id}/grades`, { headers: as(43) })).status, 404);
    assert.equal((await srv.request('POST', `/api/students/${id}/grades`, { body: { value: 2 }, headers: as(43) })).status, 404);
    assert.equal((await srv.request('DELETE', `/api/students/${id}`, { headers: as(43) })).status, 404);

    const annaList = await srv.request('GET', '/api/students', { headers: as(42) });
    assert.equal(annaList.data.length, 1, 'ученик Анны на месте');
  });
});

describe('запуск сервера', () => {
  test('без BOT_TOKEN, пароля и DEV_MODE сервер не стартует', () => {
    const res = spawnSync(process.execPath, ['server.js'], {
      env: { PATH: process.env.PATH, PORT: '0', DB_PATH: ':memory:' },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /Нужен BOT_TOKEN/);
  });

  test('PASSWORD_HASH без SESSION_SECRET — ошибка конфигурации', () => {
    const res = spawnSync(process.execPath, ['server.js'], {
      env: { PATH: process.env.PATH, PORT: '0', DB_PATH: ':memory:', PASSWORD_HASH: hashPassword('x') },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /SESSION_SECRET/);
  });
});
