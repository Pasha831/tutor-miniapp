// Логика Mini App. Без фреймворков — чтобы открывалось мгновенно.
const tg = window.Telegram?.WebApp;
const inTelegram = Boolean(tg?.initData);

// Нативные функции (кнопка "Назад", вибрация) трогаем только внутри Telegram:
// в обычном браузере SDK считает их неподдерживаемыми.
const native = inTelegram ? tg : null;

if (native) {
  native.ready();   // сообщаем Telegram, что приложение загрузилось (убирает лоадер)
  native.expand();  // раскрываем на всю высоту
}

const $ = (id) => document.getElementById(id);

// ---------- Помощники ----------

// Ошибка «нужно войти»: экран входа уже показан, всплывашка с ошибкой не нужна.
class LoginRequired extends Error {}

// Внутри Telegram каждый запрос подписываем initData — по ней сервер узнаёт репетитора.
// В браузере заголовок не шлём: там вход по паролю, и браузер сам прикладывает cookie сессии.
async function api(method, url, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (inTelegram) headers.Authorization = `tma ${tg.initData}`;
  const res = await fetch('/api' + url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.login) {
    showLogin();
    throw new LoginRequired();
  }
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

// Создание DOM-элемента. Текст ставим через textContent —
// так имя вроде "<script>" не превратится в HTML (защита от XSS).
function h(tag, { dataset, ...props } = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  // dataset — только для чтения, поэтому data-атрибуты копируем по одному
  if (dataset) Object.assign(el.dataset, dataset);
  for (const c of children) if (c != null) el.append(c);
  return el;
}

function badge(value, text = value) {
  return h('span', { className: 'badge', textContent: text, dataset: { g: Math.round(value) || '' } });
}

function haptic(type = 'success') {
  native?.HapticFeedback?.notificationOccurred(type);
}

let toastTimer;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2500);
}

function showError(err) {
  if (err instanceof LoginRequired) return;
  haptic('error');
  toast(err.message);
}

// Подтверждение: в Telegram — нативный диалог, в браузере — обычный confirm.
function confirmAction(text) {
  return new Promise((resolve) => {
    if (native?.showConfirm) native.showConfirm(text, resolve);
    else resolve(window.confirm(text));
  });
}

function formatDate(sqliteUtc) {
  // SQLite хранит "YYYY-MM-DD HH:MM:SS" в UTC
  return new Date(sqliteUtc.replace(' ', 'T') + 'Z')
    .toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// ---------- Экран входа ----------

// Все экраны приложения. show('screen-me') показывает один и прячет остальные.
const SCREENS = ['screen-login', 'screen-list', 'screen-student', 'screen-me', 'screen-my-grades'];
function show(id) {
  for (const s of SCREENS) $(s).hidden = s !== id;
}

let loginRole = 'tutor'; // кто входит: 'tutor' или 'student'

// Переключатель «Репетитор / Ученик». Репетитору логин не нужен (поле скрыто
// и равно «repetitor» для менеджера паролей), ученику — нужен.
function setLoginRole(role) {
  loginRole = role;
  const student = role === 'student';
  $('role-tutor').setAttribute('aria-selected', String(!student));
  $('role-student').setAttribute('aria-selected', String(student));
  const loginInput = $('login-name');
  loginInput.hidden = !student;
  loginInput.required = student;
  loginInput.value = student ? '' : 'repetitor';
  $('login-hint').textContent = student
    ? 'Логин и пароль выдаёт репетитор'
    : 'Введите пароль, чтобы открыть журнал';
  $('login-error').hidden = true;
  (student ? loginInput : $('login-password')).focus();
}
$('role-tutor').onclick = () => setLoginRole('tutor');
$('role-student').onclick = () => setLoginRole('student');

function showLogin() {
  currentStudentId = null;
  show('screen-login');
  native?.BackButton.hide();
  (loginRole === 'student' ? $('login-name') : $('login-password')).focus();
}

$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const input = $('login-password');
  const button = $('login-submit');
  const error = $('login-error');
  error.hidden = true;
  button.disabled = true;
  button.textContent = 'Входим…';
  try {
    // /api/login — не через api(): там 401 значит «неверный пароль», а не «покажи вход»
    const body = { password: input.value };
    if (loginRole === 'student') body.login = $('login-name').value;
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Ошибка ${res.status}`);
    }
    input.value = '';
    input.blur();
    start();
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
    input.select();
    haptic('error');
  } finally {
    button.disabled = false;
    button.textContent = 'Войти';
  }
};

async function logout() {
  if (!(await confirmAction('Выйти из журнала?'))) return;
  await fetch('/api/logout', { method: 'POST' });
  quoteShown = false;
  showLogin();
}
$('logout').onclick = logout;
$('me-logout').onclick = logout;

// ---------- Экран "Ученики" ----------

// Экран показываем только ПОСЛЕ ответа сервера: если сначала показать список,
// а сервер ответит «нужно войти», список мигнёт и сменится экраном входа.
async function showList() {
  currentStudentId = null;
  native?.BackButton.hide();

  try {
    const students = await api('GET', '/students');
    $('students').replaceChildren(...students.map((s) =>
      h('li', { className: 'clickable', onclick: () => showStudent(s.id) },
        h('div', { className: 'grow' },
          h('div', { className: 'name', textContent: s.name }),
          h('div', {
            className: 'sub',
            textContent: [
              s.grades_count
                ? `${s.grades_count} ${plural(s.grades_count, 'оценка', 'оценки', 'оценок')} · последняя ${s.last}`
                : 'нет оценок',
              s.login ? `🔑 ${s.login}` : null, // у ученика есть вход
            ].filter(Boolean).join(' · '),
          }),
        ),
        s.grades_count ? badge(s.avg, s.avg.toFixed(1)) : null,
      ),
    ));
    $('empty').hidden = students.length > 0;
  } catch (err) {
    showError(err);
    if (err instanceof LoginRequired) return; // уже показан экран входа
  }
  show('screen-list');
}

$('add-form').onsubmit = async (e) => {
  e.preventDefault();
  const input = $('add-name');
  const loginInput = $('add-login');
  const name = input.value.trim();
  if (!name) return input.focus();
  try {
    const student = await api('POST', '/students', { name, login: loginInput.value.trim() });
    input.value = '';
    loginInput.value = '';
    document.activeElement.blur(); // прячем клавиатуру
    haptic();
    toast(`${name} добавлен(а)`);
    if (student.password) {
      // Выдали доступ — сразу открываем карточку и показываем пароль (он виден один раз)
      await showStudent(student.id, { credentials: student });
    } else {
      showList();
    }
  } catch (err) {
    showError(err);
  }
};

// ---------- Экран "Ученик" ----------

let currentStudentId = null;

// push: false — когда перерисовываем того же ученика (поставили оценку)
// или пришли сюда кнопкой «Вперёд» браузера: тогда новую запись в историю не добавляем.
// credentials — { login, password }: только что выданный доступ, показываем один раз.
async function showStudent(id, { push = true, credentials = null } = {}) {
  try {
    const { student, grades } = await api('GET', `/students/${id}/grades`);
    $('student-name').textContent = student.name;

    const avg = grades.length ? grades.reduce((s, g) => s + g.value, 0) / grades.length : 0;
    $('student-stats').textContent = grades.length
      ? `Средний балл ${avg.toFixed(2)} · ${grades.length} ${plural(grades.length, 'оценка', 'оценки', 'оценок')}`
      : '';

    $('grades').replaceChildren(...grades.map((g) =>
      h('li', {},
        badge(g.value),
        h('div', { className: 'grow' },
          g.comment ? h('div', { textContent: g.comment }) : null,
          h('div', { className: 'sub', textContent: formatDate(g.created_at) }),
        ),
        h('button', {
          className: 'icon-btn',
          textContent: '✕',
          ariaLabel: 'Удалить оценку',
          onclick: () => deleteGrade(g),
        }),
      ),
    ));
    $('no-grades').hidden = grades.length > 0;

    // Доступ ученика: есть логин — показываем его, нет — форму выдачи
    $('access-on').hidden = !student.login;
    $('access-form').hidden = Boolean(student.login);
    $('access-login').textContent = student.login || '';
    showCredentials(credentials);
  } catch (err) {
    showError(err);
    if (!(err instanceof LoginRequired)) goBack();
    return;
  }

  // Как и в showList, экран меняем только когда данные уже на месте —
  // иначе на долю секунды мелькнул бы предыдущий ученик.
  const opening = currentStudentId !== id;
  currentStudentId = id;
  if (push && opening) history.pushState({ student: id }, '', `#student-${id}`);
  show('screen-student');
  native?.BackButton.show();
  if (opening) window.scrollTo(0, 0);
}

// Блок «Данные для входа». null — спрятать.
function showCredentials(creds) {
  $('credentials').hidden = !creds;
  if (!creds) return;
  $('cred-login').textContent = creds.login;
  $('cred-password').textContent = creds.password;
  $('cred-copy').textContent = 'Скопировать';
}

$('cred-copy').onclick = async () => {
  const text = `Журнал репетитора: ${location.origin}\n`
    + `Логин: ${$('cred-login').textContent}\nПароль: ${$('cred-password').textContent}`;
  try {
    await navigator.clipboard.writeText(text);
    $('cred-copy').textContent = 'Скопировано ✓';
    haptic();
  } catch {
    toast('Не удалось скопировать — перепишите вручную');
  }
};

// Выдать доступ (логина ещё нет) или сбросить пароль (логин есть).
async function grantAccess(login) {
  try {
    const creds = await api('POST', `/students/${currentStudentId}/access`, login ? { login } : {});
    haptic();
    await showStudent(currentStudentId, { push: false, credentials: creds });
    $('credentials').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (err) {
    showError(err);
  }
}

$('access-reset').onclick = async () => {
  const ok = await confirmAction('Выдать новый пароль? Старый перестанет работать, ученика разлогинит.');
  if (ok) grantAccess();
};

$('access-form').onsubmit = (e) => {
  e.preventDefault();
  const login = $('access-new-login').value.trim();
  if (!login) return $('access-new-login').focus();
  $('access-new-login').value = '';
  grantAccess(login);
};

// ---------- Экраны ученика ----------

// Номер прошлой цитаты помним в браузере, чтобы при следующем входе показать другую.
// localStorage может быть недоступен (приватный режим) — тогда просто без этого.
const LAST_QUOTE_KEY = 'lastQuoteId';
function readLastQuote() {
  try { return localStorage.getItem(LAST_QUOTE_KEY); } catch { return null; }
}
function saveLastQuote(id) {
  try { localStorage.setItem(LAST_QUOTE_KEY, String(id)); } catch { /* не страшно */ }
}

// Цитата грузится отдельно и не задерживает главную: не пришла — блок просто скрыт.
async function loadQuote() {
  try {
    const last = readLastQuote();
    const q = await api('GET', `/quote${last === null ? '' : `?exclude=${encodeURIComponent(last)}`}`);
    $('me-quote-text').textContent = q.text;
    $('me-quote-author').textContent = q.author || '';
    $('me-quote').hidden = false;
    saveLastQuote(q.id);
  } catch {
    $('me-quote').hidden = true;
  }
}

const average = (grades) => grades.reduce((s, g) => s + g.value, 0) / grades.length;

// Главная ученика: приветствие, цитата и плитки с краткой сводкой.
let quoteShown = false; // цитата меняется при входе, а не при каждом возврате на главную
async function showMe() {
  try {
    const { student, grades } = await api('GET', '/my/grades');
    const firstName = student.name.split(/\s+/)[0];
    $('me-hello').textContent = `Привет, ${firstName} 👋`;

    $('tile-grades-info').replaceChildren(...(grades.length
      ? [
        'Средний балл: ', h('b', { textContent: average(grades).toFixed(1) }), h('br'),
        `${grades.length} ${plural(grades.length, 'оценка', 'оценки', 'оценок')}`, h('br'),
        'Последняя: ', h('b', { textContent: String(grades[0].value) }),
      ]
      : ['Оценок пока нет']));
  } catch (err) {
    showError(err);
    if (err instanceof LoginRequired) return;
  }
  if (!quoteShown) { quoteShown = true; loadQuote(); }
  show('screen-me');
}

// Все оценки ученика.
async function showMyGrades({ push = true } = {}) {
  try {
    const { grades } = await api('GET', '/my/grades');
    const avg = grades.length ? average(grades) : 0;
    $('me-avg').textContent = grades.length ? avg.toFixed(1) : '—';
    $('me-avg').dataset.g = grades.length ? Math.round(avg) : '';
    $('me-count').textContent = grades.length
      ? `${grades.length} ${plural(grades.length, 'оценка', 'оценки', 'оценок')}`
      : 'пока нет оценок';

    $('me-grades').replaceChildren(...grades.map((g) =>
      h('li', {},
        badge(g.value),
        h('div', { className: 'grow' },
          g.comment ? h('div', { textContent: g.comment }) : null,
          h('div', { className: 'sub', textContent: formatDate(g.created_at) }),
        ),
      ),
    ));
    $('me-empty').hidden = grades.length > 0;
  } catch (err) {
    showError(err);
    return;
  }
  if (push) history.pushState({ view: 'my-grades' }, '', '#my-grades');
  show('screen-my-grades');
  window.scrollTo(0, 0);
}

$('tile-grades').onclick = () => showMyGrades();
$('my-grades-back').onclick = () => {
  if (history.state?.view === 'my-grades') history.back();
  else showMe();
};

// ---------- Навигация «назад» ----------
// Открывая ученика, кладём запись в историю браузера (pushState). Поэтому «назад»
// работает отовсюду одинаково: кнопка «‹ Ученики», кнопка браузера, свайп на iPhone
// и системная кнопка Telegram. Все они вызывают history.back(), браузер присылает
// событие popstate, и уже в нём мы показываем нужный экран.
function goBack() {
  if (history.state?.student) history.back();
  else showList();
}

window.addEventListener('popstate', (e) => {
  if (!$('screen-login').hidden) return; // на экране входа истории нет
  // Ученик: главная ↔ «Мои оценки»
  if (!$('screen-me').hidden || !$('screen-my-grades').hidden) {
    if (e.state?.view === 'my-grades') showMyGrades({ push: false });
    else showMe();
    return;
  }
  // Репетитор: список ↔ карточка ученика
  if (e.state?.student) showStudent(e.state.student, { push: false });
  else showList();
});

$('back').onclick = goBack;

// Нажатие на 1–5 сразу ставит оценку — самый быстрый сценарий для репетитора.
$('grade-buttons').onclick = async (e) => {
  const value = Number(e.target.dataset?.v);
  if (!value || currentStudentId == null) return;
  const buttons = $('grade-buttons').querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await api('POST', `/students/${currentStudentId}/grades`, {
      value,
      comment: $('grade-comment').value,
    });
    $('grade-comment').value = '';
    haptic();
    toast(`Оценка ${value} поставлена`);
    await showStudent(currentStudentId, { push: false });
  } catch (err) {
    showError(err);
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
};

async function deleteGrade(g) {
  if (!(await confirmAction(`Удалить оценку ${g.value}?`))) return;
  try {
    await api('DELETE', `/grades/${g.id}`);
    haptic('warning');
    showStudent(currentStudentId, { push: false });
  } catch (err) {
    showError(err);
  }
}

$('delete-student').onclick = async () => {
  const name = $('student-name').textContent;
  if (!(await confirmAction(`Удалить ученика «${name}» и все его оценки?`))) return;
  try {
    await api('DELETE', `/students/${currentStudentId}`);
    haptic('warning');
    toast(`${name} удалён(а)`);
    goBack();
  } catch (err) {
    showError(err);
  }
};

// Системная кнопка "Назад" в шапке Telegram
native?.BackButton.onClick(goBack);

// В Telegram есть своя кнопка «Назад» в шапке, наша там не нужна.
$('back').hidden = inTelegram;

// Кнопка «Выйти» имеет смысл только при входе по паролю, то есть вне Telegram.
// Если сервер в DEV_MODE, выход ничего не изменит — это нормально для разработки.
$('logout').hidden = inTelegram;

// Старт: спрашиваем сервер «кто я?» и открываем нужный экран.
// Репетитор → список учеников, ученик → свои оценки, не вошёл → экран входа (сделает api()).
async function start() {
  try {
    const me = await api('GET', '/me');
    if (me.role === 'student') showMe();
    else showList();
  } catch (err) {
    showError(err);
  }
}

// Если страницу перезагрузили на карточке ученика (#student-5) —
// начинаем со списка, а адрес возвращаем к чистому.
if (history.state || location.hash) history.replaceState(null, '', location.pathname);
start();
