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

  test('PWA: манифест, иконки и service worker с обработчиком push доступны без входа', async () => {
    const manifest = await srv.request('GET', '/manifest.webmanifest');
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers.get('content-type'), /manifest\+json/);
    assert.equal(manifest.data.display, 'standalone');
    for (const icon of manifest.data.icons) {
      const res = await srv.request('GET', icon.src);
      assert.equal(res.status, 200, icon.src);
      assert.equal(res.headers.get('content-type'), 'image/png');
    }
    assert.equal((await srv.request('GET', '/icons/apple-touch-icon.png')).status, 200);
    const sw = await srv.request('GET', '/sw.js');
    assert.match(sw.data, /addEventListener\('push'/);
    assert.match(sw.data, /caches\.delete/, 'по-прежнему чистит кэши старого PWA Demo');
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
    assert.match(cookie, /^session=t:1:0:\d+\.[\w-]+;/, 'роль t (репетитор), id 1');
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

describe('доступ ученика', () => {
  let srv, tutorCookie;
  const asTutor = (method, path, body) => srv.request(method, `/api${path}`, { body, cookie: tutorCookie });
  const loginStudent = async (login, password) => {
    const res = await srv.request('POST', '/api/login', { body: { login, password } });
    return { res, cookie: sessionFrom(res) };
  };

  before(async () => {
    srv = await startServer(PASSWORD_ENV);
    tutorCookie = sessionFrom(await srv.request('POST', '/api/login', { body: { password: PASSWORD } }));
  });
  after(() => srv.stop());

  test('репетитор добавляет ученика с логином и один раз получает пароль', async () => {
    const res = await asTutor('POST', '/students', { name: 'Оля', login: '  Olya.K ' });
    assert.equal(res.status, 201);
    assert.equal(res.data.login, 'olya.k', 'логин в нижнем регистре и без пробелов');
    assert.match(res.data.password, /^\w{10}$/);

    const list = await asTutor('GET', '/students');
    const olya = list.data.find((s) => s.id === res.data.id);
    assert.equal(olya.login, 'olya.k');
    assert.equal(olya.password, undefined, 'пароль больше нигде не показывается');
    assert.equal(olya.password_hash, undefined, 'и хеш наружу не утекает');
  });

  test('ученик без логина добавляется как раньше', async () => {
    const res = await asTutor('POST', '/students', { name: 'Без доступа' });
    assert.equal(res.status, 201);
    assert.equal(res.data.login, null);
    assert.equal(res.data.password, undefined);
  });

  test('кривой или занятый логин → ошибка, ученик не создаётся', async () => {
    await asTutor('POST', '/students', { name: 'Первый', login: 'same.login' });
    const before = (await asTutor('GET', '/students')).data.length;
    assert.equal((await asTutor('POST', '/students', { name: 'Второй', login: 'SAME.login' })).status, 409);
    assert.equal((await asTutor('POST', '/students', { name: 'Третий', login: 'по-русски' })).status, 400);
    assert.equal((await asTutor('POST', '/students', { name: 'Четвёртый', login: 'ab' })).status, 400);
    assert.equal((await asTutor('GET', '/students')).data.length, before);
  });

  test('ученик входит и видит только свои оценки', async () => {
    const { data: vova } = await asTutor('POST', '/students', { name: 'Вова', login: 'vova' });
    const { data: other } = await asTutor('POST', '/students', { name: 'Чужой', login: 'other.kid' });
    await asTutor('POST', `/students/${vova.id}/grades`, { value: 5, comment: 'умница' });
    await asTutor('POST', `/students/${other.id}/grades`, { value: 2 });

    const { res, cookie } = await loginStudent('VOVA', vova.password);
    assert.equal(res.status, 204, 'логин без учёта регистра');
    assert.match(res.headers.get('set-cookie'), new RegExp(`^session=s:${vova.id}:1:`));

    assert.deepEqual((await srv.request('GET', '/api/me', { cookie })).data, { role: 'student', name: 'Вова' });
    const my = await srv.request('GET', '/api/my/grades', { cookie });
    assert.equal(my.status, 200);
    assert.equal(my.data.student.name, 'Вова');
    assert.deepEqual(my.data.grades.map((g) => [g.value, g.comment]), [[5, 'умница']]);
  });

  test('ученику закрыт весь раздел репетитора', async () => {
    const { data: kid } = await asTutor('POST', '/students', { name: 'Хитрый', login: 'hacker' });
    const { cookie } = await loginStudent('hacker', kid.password);
    const as = (method, path, body) => srv.request(method, `/api${path}`, { body, cookie });

    assert.equal((await as('GET', '/students')).status, 403);
    assert.equal((await as('POST', '/students', { name: 'x' })).status, 403);
    assert.equal((await as('GET', `/students/${kid.id}/grades`)).status, 403);
    assert.equal((await as('POST', `/students/${kid.id}/grades`, { value: 5 })).status, 403, 'себе пятёрку не поставить');
    assert.equal((await as('POST', `/students/${kid.id}/access`, {})).status, 403);
    assert.equal((await as('DELETE', `/students/${kid.id}`)).status, 403);
  });

  test('цитата: доступна вошедшим, exclude не даёт повториться, без входа — 401', async () => {
    const { data: kid } = await asTutor('POST', '/students', { name: 'Цитатник', login: 'quotes.kid' });
    const { cookie } = await loginStudent('quotes.kid', kid.password);
    for (let i = 0; i < 20; i++) {
      const res = await srv.request('GET', '/api/quote?exclude=0', { cookie });
      assert.equal(res.status, 200);
      assert.notEqual(res.data.id, 0);
      assert.ok(res.data.text);
    }
    assert.equal((await srv.request('GET', '/api/quote')).status, 401);
  });

  test('репетитору закрыт раздел ученика', async () => {
    assert.deepEqual((await asTutor('GET', '/me')).data, { role: 'tutor' });
    assert.equal((await asTutor('GET', '/my/grades')).status, 403);
  });

  test('неверный пароль ученика, чужой пароль и несуществующий логин → 401', async () => {
    const { data: a } = await asTutor('POST', '/students', { name: 'А', login: 'kid.a' });
    await asTutor('POST', '/students', { name: 'Б', login: 'kid.b' });
    for (const [login, password] of [['kid.a', 'wrong-pass'], ['kid.b', a.password], ['nobody', a.password]]) {
      const { res } = await loginStudent(login, password);
      assert.equal(res.status, 401, `${login}`);
      assert.equal(res.data.error, 'Неверный логин или пароль');
    }
  });

  test('ученик без выданного доступа войти не может', async () => {
    const { res } = await loginStudent('', 'anything');
    assert.equal(res.status, 401, 'пустой логин — это попытка входа репетитора');
  });

  test('новый пароль: старый пароль и старые входы ученика перестают работать', async () => {
    const { data: kid } = await asTutor('POST', '/students', { name: 'Сброс', login: 'reset.me' });
    const { cookie: oldCookie } = await loginStudent('reset.me', kid.password);

    const reset = await asTutor('POST', `/students/${kid.id}/access`, {});
    assert.equal(reset.status, 200);
    assert.equal(reset.data.login, 'reset.me', 'логин остаётся прежним');
    assert.notEqual(reset.data.password, kid.password);

    assert.equal((await srv.request('GET', '/api/my/grades', { cookie: oldCookie })).status, 401);
    assert.equal((await loginStudent('reset.me', kid.password)).res.status, 401);
    assert.equal((await loginStudent('reset.me', reset.data.password)).res.status, 204);
  });

  test('доступ можно выдать позже, и логин нельзя взять чужой', async () => {
    const { data: late } = await asTutor('POST', '/students', { name: 'Поздний' });
    assert.equal((await asTutor('POST', `/students/${late.id}/access`, {})).status, 400, 'без логина нечего выдавать');
    await asTutor('POST', '/students', { name: 'Занявший', login: 'busy' });
    assert.equal((await asTutor('POST', `/students/${late.id}/access`, { login: 'busy' })).status, 409);

    const ok = await asTutor('POST', `/students/${late.id}/access`, { login: 'late.kid' });
    assert.equal(ok.status, 200);
    assert.equal((await loginStudent('late.kid', ok.data.password)).res.status, 204);
  });

  test('удалённый ученик сразу теряет доступ', async () => {
    const { data: kid } = await asTutor('POST', '/students', { name: 'Ушедший', login: 'gone' });
    const { cookie } = await loginStudent('gone', kid.password);
    await asTutor('DELETE', `/students/${kid.id}`);
    assert.equal((await srv.request('GET', '/api/my/grades', { cookie })).status, 401);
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
