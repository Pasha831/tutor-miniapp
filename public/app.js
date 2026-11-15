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

const snippet = (text, n = 60) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

// ---------- Сроки заданий ----------

// Сегодняшняя дата в часовом поясе пользователя: "YYYY-MM-DD"
function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addDaysYmd(ymd, days) {
  const d = new Date(`${ymd}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const daysUntil = (ymd) => Math.round((new Date(`${ymd}T12:00:00`) - new Date(`${todayYmd()}T12:00:00`)) / 86400e3);
const shortDay = (ymd) => new Date(`${ymd}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });

// «сегодня», «завтра», «до 20 нояб.» или «просрочено»
function dueText(ymd) {
  const d = daysUntil(ymd);
  if (d < 0) return `просрочено · было до ${shortDay(ymd)}`;
  if (d === 0) return 'сдать сегодня';
  if (d === 1) return 'сдать завтра';
  return `до ${shortDay(ymd)}`;
}

// Статус задания «таблеткой». forStudent — формулировки для ученика.
function statusChip(a, forStudent) {
  if (a.status === 'reviewed') return h('span', { className: 'chip chip-ok', textContent: `Проверено${a.grade ? ` · ${a.grade}` : ''}` });
  if (a.status === 'submitted') {
    return h('span', { className: 'chip chip-accent', textContent: forStudent ? 'Ждёт проверки' : 'Сдано — проверить' });
  }
  const overdue = daysUntil(a.due_date) < 0;
  return h('span', { className: `chip${overdue ? ' chip-danger' : ''}`, textContent: dueText(a.due_date) });
}

// ---------- Фото ----------

// Фото сжимаем в браузере: снимок с iPhone весит 3–5 МБ, а для задания хватает
// 1600 px по большей стороне (~300 КБ). Заодно HEIC превращается в JPEG.
async function compressImage(file, max = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Не удалось открыть фото'));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Не удалось обработать фото'))), 'image/jpeg', 0.82,
    ));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Загрузка одного фото: тело запроса — сама картинка
async function uploadPhoto(path, blob) {
  const headers = { 'Content-Type': 'image/jpeg' };
  if (inTelegram) headers.Authorization = `tma ${tg.initData}`;
  const res = await fetch(`/api${path}`, { method: 'POST', headers, body: blob });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

// Картинка с сервера. В браузере хватает src (cookie уходит сама),
// в Telegram нужен заголовок Authorization — тогда качаем через fetch.
function setPhotoSrc(img, id) {
  if (!inTelegram) { img.src = `/api/photos/${id}`; return; }
  fetch(`/api/photos/${id}`, { headers: { Authorization: `tma ${tg.initData}` } })
    .then((r) => r.blob()).then((b) => { img.src = URL.createObjectURL(b); });
}

function openLightbox(src) {
  $('lightbox-img').src = src;
  $('lightbox').hidden = false;
}
$('lightbox').onclick = () => { $('lightbox').hidden = true; $('lightbox-img').removeAttribute('src'); };

// Сетка превью. items: [{ id?, src?, onDelete? }] — фото с сервера (id) или ещё не
// загруженное (src = objectURL). onDelete — показать ✕.
function renderPhotos(container, items) {
  container.hidden = items.length === 0;
  container.replaceChildren(...items.map((item) => {
    const img = h('img', { alt: 'Фото', loading: 'lazy' });
    if (item.src) img.src = item.src; else setPhotoSrc(img, item.id);
    const cell = h('div', { className: 'photo', onclick: () => openLightbox(img.src) }, img);
    if (item.onDelete) {
      cell.append(h('button', {
        type: 'button', className: 'photo-del', textContent: '✕', ariaLabel: 'Удалить фото',
        onclick: (e) => { e.stopPropagation(); item.onDelete(); },
      }));
    }
    return cell;
  }));
}

// Подпись к оценке за домашнее задание
const homeworkLabel = (g) => (g.assignment_id
  ? h('div', { className: 'sub hw', textContent: `📝 ДЗ: ${snippet(g.assignment_text, 50)}` })
  : null);

// ---------- Экран входа ----------

// Все экраны и их «глубина»: по ней выбираем направление перехода.
// Глубже — новый экран въезжает справа, мельче — слева (как в iOS).
const SCREEN_DEPTH = {
  'screen-login': 0,
  'screen-list': 1, 'screen-student': 2, 'screen-task': 3,          // репетитор
  'screen-me': 1, 'screen-my-grades': 2, 'screen-my-tasks': 2, 'screen-my-task': 3, // ученик
};
const SCREENS = Object.keys(SCREEN_DEPTH);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let skipNextAnimation = false; // свайп назад в Safari уже анимирован системой

// show('screen-me') показывает один экран и прячет остальные, с плавным переходом.
function show(id) {
  const current = SCREENS.find((s) => !$(s).hidden);
  if (current === id) return; // перерисовка того же экрана — без перехода
  for (const s of SCREENS) $(s).hidden = s !== id;
  const el = $(id);
  el.classList.remove('enter-forward', 'enter-back', 'enter-fade');
  const skip = skipNextAnimation || reducedMotion.matches || !current;
  skipNextAnimation = false;
  if (skip) return; // первый показ или «меньше движения»

  // Вход/выход — просто проявление; внутри приложения — сдвиг по направлению
  let kind = 'fade';
  if (current !== 'screen-login' && id !== 'screen-login') {
    kind = SCREEN_DEPTH[id] > SCREEN_DEPTH[current] ? 'forward' : SCREEN_DEPTH[id] < SCREEN_DEPTH[current] ? 'back' : 'fade';
  }
  void el.offsetWidth; // перезапуск CSS-анимации, если класс уже был
  el.classList.add(`enter-${kind}`);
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
  // Ученик выходит — это устройство больше не должно получать его уведомления
  if (role === 'student') await unsubscribePush();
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
              s.to_review ? `📥 ${s.to_review} на проверке` : null,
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
    const [{ student, grades }, tasks] = await Promise.all([
      api('GET', `/students/${id}/grades`),
      api('GET', `/students/${id}/assignments`),
    ]);
    $('student-name').textContent = student.name;
    renderTutorTasks(tasks);

    const avg = grades.length ? grades.reduce((s, g) => s + g.value, 0) / grades.length : 0;
    $('student-stats').textContent = grades.length
      ? `Средний балл ${avg.toFixed(2)} · ${grades.length} ${plural(grades.length, 'оценка', 'оценки', 'оценок')}`
      : '';

    $('grades').replaceChildren(...grades.map((g) =>
      h('li', {},
        badge(g.value),
        h('div', { className: 'grow' },
          g.comment ? h('div', { textContent: g.comment }) : null,
          homeworkLabel(g),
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
  if (opening) resetTaskForm();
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

// ---------- Задания: репетитор ----------

function renderTutorTasks(tasks) {
  $('tasks').replaceChildren(...tasks.map((a) =>
    h('li', { className: 'clickable', onclick: () => showTask(a.id) },
      a.status === 'reviewed' && a.grade ? badge(a.grade) : null,
      h('div', { className: 'grow' },
        h('div', { className: 'name', textContent: snippet(a.text, 70) }),
        h('div', { className: 'sub' },
          statusChip(a, false),
          a.tutor_photos + a.student_photos ? ` · 📷 ${a.tutor_photos + a.student_photos}` : ''),
      ),
    )));
  $('no-tasks').hidden = tasks.length > 0;
}

// Форма нового задания. Фото до создания задания живут в браузере (pendingPhotos),
// а после «Задать» загружаются по одному.
let pendingPhotos = []; // [{ blob, url }]

function resetTaskForm() {
  pendingPhotos.forEach((p) => URL.revokeObjectURL(p.url));
  pendingPhotos = [];
  $('task-form').hidden = true;
  $('task-text').value = '';
  $('task-due').value = addDaysYmd(todayYmd(), 7);
  $('task-new-toggle').textContent = '+ Новое';
  renderPhotos($('task-photos'), []);
}

function renderPendingPhotos() {
  renderPhotos($('task-photos'), pendingPhotos.map((p, i) => ({
    src: p.url,
    onDelete: () => { URL.revokeObjectURL(p.url); pendingPhotos.splice(i, 1); renderPendingPhotos(); },
  })));
}

$('task-new-toggle').onclick = () => {
  const opening = $('task-form').hidden;
  if (!opening) return resetTaskForm();
  $('task-form').hidden = false;
  $('task-due').min = todayYmd();
  $('task-new-toggle').textContent = 'Отмена';
  $('task-text').focus();
};

$('task-photo-input').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = ''; // чтобы можно было выбрать то же фото ещё раз
  for (const file of files) {
    try {
      const blob = await compressImage(file);
      pendingPhotos.push({ blob, url: URL.createObjectURL(blob) });
    } catch (err) {
      showError(err);
    }
  }
  renderPendingPhotos();
};

$('task-form').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('task-text').value.trim();
  if (!text) return $('task-text').focus();
  const button = $('task-submit');
  button.disabled = true;
  button.textContent = 'Отправляем…';
  try {
    const { id } = await api('POST', `/students/${currentStudentId}/assignments`, { text, due_date: $('task-due').value });
    for (const p of pendingPhotos) await uploadPhoto(`/assignments/${id}/photos`, p.blob);
    haptic();
    toast('Задание отправлено ученику');
    resetTaskForm();
    await showStudent(currentStudentId, { push: false });
  } catch (err) {
    showError(err);
  } finally {
    button.disabled = false;
    button.textContent = 'Задать';
  }
};

let currentTaskId = null;

// Экран задания у репетитора: условие, решение ученика, проверка
async function showTask(id, { push = true } = {}) {
  let a;
  try {
    a = await api('GET', `/assignments/${id}`);
  } catch (err) {
    showError(err);
    return;
  }
  currentTaskId = id;
  $('task-student').textContent = $('student-name').textContent;
  $('task-body').textContent = a.text;
  $('task-status').replaceChildren(
    statusChip(a, false),
    h('span', { className: 'chip', textContent: `срок ${shortDay(a.due_date)}` }),
  );
  renderPhotos($('task-tutor-photos'), a.photos.filter((p) => p.author === 'tutor'));

  // Решение ученика: показываем, если он что-то прислал или уже сдал
  const studentPhotos = a.photos.filter((p) => p.author === 'student');
  $('task-submission').hidden = a.status === 'assigned' && studentPhotos.length === 0;
  $('task-student-comment').textContent = a.student_comment
    || (a.status === 'assigned' ? 'Ещё не сдано' : 'Без комментария');
  renderPhotos($('task-student-photos'), studentPhotos);

  // Проверка: ещё не проверено — форма, проверено — результат
  $('task-review-form').hidden = a.status === 'reviewed';
  $('task-review').hidden = a.status !== 'reviewed';
  if (a.status === 'reviewed') {
    const g = $('task-review-grade');
    g.textContent = a.grade ?? '—';
    g.dataset.g = a.grade || '';
    $('task-review-feedback').textContent = a.feedback || 'Без отзыва';
    $('task-review-date').textContent = formatDate(a.reviewed_at);
  }

  if (push) history.pushState({ student: currentStudentId, task: id }, '', `#task-${id}`);
  show('screen-task');
  native?.BackButton.show();
  window.scrollTo(0, 0);
}

$('task-back').onclick = () => {
  if (history.state?.task) history.back();
  else showStudent(currentStudentId, { push: false });
};

// Нажатие на оценку отправляет проверку (как и обычная оценка — в одно касание)
$('review-buttons').onclick = async (e) => {
  const value = Number(e.target.dataset?.v);
  if (!value || currentTaskId == null) return;
  const buttons = $('review-buttons').querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await api('POST', `/assignments/${currentTaskId}/review`, { value, feedback: $('review-feedback').value });
    $('review-feedback').value = '';
    haptic();
    toast(`Проверено: ${value}. Ученик получит уведомление`);
    await showTask(currentTaskId, { push: false });
  } catch (err) {
    showError(err);
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
};

$('task-delete').onclick = async () => {
  if (!(await confirmAction('Удалить задание вместе с фото и оценкой за него?'))) return;
  try {
    await api('DELETE', `/assignments/${currentTaskId}`);
    haptic('warning');
    toast('Задание удалено');
    $('task-back').onclick();
  } catch (err) {
    showError(err);
  }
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
    const [{ student, grades }, tasks] = await Promise.all([api('GET', '/my/grades'), api('GET', '/my/assignments')]);
    renderTasksTile(tasks);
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
  setupPushCard();
  show('screen-me');
}

// Плитка «Задания»: сколько активных, ближайший срок, счётчик новых
function renderTasksTile(tasks) {
  const active = tasks.filter((a) => a.status === 'assigned');
  const waiting = tasks.filter((a) => a.status === 'submitted');
  const unseen = tasks.filter((a) => !a.seen_by_student && a.status !== 'submitted').length;
  $('tile-tasks-badge').hidden = unseen === 0;
  $('tile-tasks-badge').textContent = unseen;
  $('tile-tasks-badge').title = `Новых: ${unseen}`;

  const lines = [];
  if (active.length) {
    lines.push(`${active.length} ${plural(active.length, 'активное', 'активных', 'активных')}`, h('br'),
      'Ближайшее: ', h('b', { textContent: dueText(active[0].due_date) }));
  } else if (!tasks.length) {
    lines.push('Заданий пока нет.', h('br'), 'Их пришлёт репетитор');
  } else {
    lines.push('Всё сделано 🎉');
  }
  if (waiting.length) lines.push(h('br'), `${waiting.length} ждут проверки`);
  $('tile-tasks-info').replaceChildren(...lines);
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
          homeworkLabel(g),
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

// ---------- Задания: ученик ----------

// Все задания по группам: к выполнению → ждут проверки → проверены
async function showMyTasks({ push = true } = {}) {
  let tasks;
  try {
    tasks = await api('GET', '/my/assignments');
  } catch (err) {
    showError(err);
    return;
  }
  const groups = [
    ['Сделать', tasks.filter((a) => a.status === 'assigned')],
    ['Ждут проверки', tasks.filter((a) => a.status === 'submitted')],
    ['Проверены', tasks.filter((a) => a.status === 'reviewed')],
  ].filter(([, items]) => items.length);

  $('my-tasks-groups').replaceChildren(...groups.flatMap(([title, items]) => [
    h('h2', { textContent: title }),
    h('ul', { className: 'list' }, ...items.map((a) =>
      h('li', { className: 'clickable', onclick: () => showMyTask(a.id, { from: 'my-tasks' }) },
        a.status === 'reviewed' && a.grade ? badge(a.grade) : null,
        h('div', { className: 'grow' },
          h('div', { className: 'name', textContent: snippet(a.text, 70) }),
          h('div', { className: 'sub' }, statusChip(a, true), a.tutor_photos ? ` · 📷 ${a.tutor_photos}` : ''),
        ),
        // «Новое» — задание или проверка, которые ученик ещё не открывал
        !a.seen_by_student && a.status !== 'submitted' ? h('span', { className: 'dot', title: 'Новое' }) : null,
      ))),
  ]));
  $('my-tasks-empty').hidden = tasks.length > 0;

  if (push) history.pushState({ view: 'my-tasks' }, '', '#my-tasks');
  show('screen-my-tasks');
  window.scrollTo(0, 0);
}

let myTaskId = null;

// from: 'my-tasks' — открыли из списка (тогда «‹ Задания» = шаг назад по истории)
async function showMyTask(id, { push = true, from = null } = {}) {
  let a;
  try {
    a = await api('GET', `/my/assignments/${id}`);
  } catch (err) {
    showError(err);
    return;
  }
  const opening = myTaskId !== id;
  myTaskId = id;
  $('my-task-body').textContent = a.text;
  $('my-task-status').replaceChildren(statusChip(a, true));
  renderPhotos($('my-task-tutor-photos'), a.photos.filter((p) => p.author === 'tutor'));

  // Оценка и отзыв репетитора
  $('my-task-review').hidden = a.status !== 'reviewed';
  if (a.status === 'reviewed') {
    const g = $('my-task-grade');
    g.textContent = a.grade ?? '—';
    g.dataset.g = a.grade || '';
    $('my-task-feedback').textContent = a.feedback || 'Без отзыва';
    $('my-task-review-date').textContent = formatDate(a.reviewed_at);
  }

  // Решение: пока задание не сдано — можно добавлять фото и писать комментарий
  const editable = a.status === 'assigned';
  const myPhotos = a.photos.filter((p) => p.author === 'student');
  $('my-task-work-title').textContent = editable ? 'Моё решение' : 'Что я сдал(а)';
  $('my-task-comment').hidden = !editable;
  $('my-task-actions').hidden = !editable;
  $('my-task-comment-view').hidden = editable;
  $('my-task-comment-view').textContent = a.student_comment || (myPhotos.length ? '' : 'Отмечено выполненным');
  if (opening) $('my-task-comment').value = '';
  renderPhotos($('my-task-photos'), myPhotos.map((p) => ({
    id: p.id,
    onDelete: editable ? () => deleteMyPhoto(p.id) : null,
  })));

  if (push) history.pushState({ view: 'my-task', id, from }, '', `#task-${id}`);
  show('screen-my-task');
  if (opening) window.scrollTo(0, 0);
}

async function deleteMyPhoto(photoId) {
  try {
    await api('DELETE', `/photos/${photoId}`);
    await showMyTask(myTaskId, { push: false });
  } catch (err) {
    showError(err);
  }
}

// Фото решения загружаются сразу после выбора (до сдачи их можно удалить)
$('my-task-photo-input').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  const comment = $('my-task-comment').value; // перерисовка не должна стереть набранный текст
  for (const file of files) {
    try {
      await uploadPhoto(`/my/assignments/${myTaskId}/photos`, await compressImage(file));
    } catch (err) {
      showError(err);
    }
  }
  await showMyTask(myTaskId, { push: false });
  $('my-task-comment').value = comment;
};

$('my-task-form').onsubmit = async (e) => {
  e.preventDefault();
  if (!(await confirmAction('Отметить выполненным? После этого решение уже не изменить.'))) return;
  const button = $('my-task-submit');
  button.disabled = true;
  try {
    await api('POST', `/my/assignments/${myTaskId}/submit`, { comment: $('my-task-comment').value });
    haptic();
    toast('Готово! Репетитор проверит задание');
    await showMyTask(myTaskId, { push: false });
  } catch (err) {
    showError(err);
  } finally {
    button.disabled = false;
  }
};

$('tile-tasks').onclick = () => showMyTasks();
$('my-tasks-back').onclick = () => {
  if (history.state?.view === 'my-tasks') history.back();
  else showMe();
};
// «‹ Задания»: пришли из списка — шаг назад; пришли по ссылке из уведомления —
// подменяем текущую запись истории списком заданий (а «назад» из него — на главную)
$('my-task-back').onclick = () => {
  if (history.state?.from === 'my-tasks') return history.back();
  history.replaceState({ view: 'my-tasks' }, '', '#my-tasks');
  showMyTasks({ push: false });
};

// ---------- Push-уведомления (ученик) ----------
// На iPhone push работает только в журнале, добавленном на экран «Домой» (iOS 16.4+).
// Порядок: service worker → разрешение пользователя → подписка в push-сервисе →
// подписку (адрес устройства + ключи шифрования) отправляем на наш сервер.

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent);
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// Публичный VAPID-ключ приходит строкой base64url, а браузеру нужен массив байт
function base64UrlToBytes(str) {
  const b64 = (str + '='.repeat((4 - (str.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// serviceWorker.ready ждёт вечно, если воркер не зарегистрировался, — ограничим 5 секундами
const swReady = () => Promise.race([
  navigator.serviceWorker.ready,
  new Promise((_, reject) => setTimeout(() => reject(new Error('service worker не готов')), 5000)),
]);

async function setupPushCard() {
  const card = $('push-card');
  const say = (text, withButton) => {
    $('push-text').textContent = text;
    $('push-enable').hidden = !withButton;
    card.hidden = false;
  };
  card.hidden = true;
  if (inTelegram) return;
  if (!pushSupported) {
    // iPhone в обычном Safari: push станет доступен после установки на экран «Домой»
    if (isIos && !isStandalone) say('Чтобы узнавать о новых заданиях, добавьте журнал на экран «Домой»: «Поделиться» → «На экран „Домой“»', false);
    return;
  }
  if (Notification.permission === 'denied') return say('Уведомления запрещены в настройках телефона', false);
  try {
    const reg = await swReady();
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') {
      // Уже подписаны — напоминаем серверу, чья это подписка (вдруг вошёл другой ученик)
      await api('POST', '/push/subscribe', sub.toJSON());
      return;
    }
  } catch { /* покажем кнопку — попробуем подписаться заново */ }
  say('Сообщим о новых заданиях и оценках', true);
}

$('push-enable').onclick = async () => {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return setupPushCard();
    const reg = await swReady();
    const { publicKey } = await api('GET', '/push/key');
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
    await api('POST', '/push/subscribe', sub.toJSON());
    $('push-card').hidden = true;
    haptic();
    toast('Уведомления включены 🔔');
  } catch (err) {
    showError(new Error(`Не удалось включить уведомления: ${err.message}`));
  }
};

async function unsubscribePush() {
  try {
    if (!pushSupported) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await api('POST', '/push/unsubscribe', { endpoint: sub.endpoint });
    await sub.unsubscribe();
  } catch { /* выйти всё равно нужно */ }
}

// ---------- Навигация «назад» ----------
// Открывая ученика, кладём запись в историю браузера (pushState). Поэтому «назад»
// работает отовсюду одинаково: кнопка «‹ Ученики», кнопка браузера, свайп на iPhone
// и системная кнопка Telegram. Все они вызывают history.back(), браузер присылает
// событие popstate, и уже в нём мы показываем нужный экран.
function goBack() {
  if (!$('screen-task').hidden) return $('task-back').onclick();
  if (history.state?.student) history.back();
  else showList();
}

window.addEventListener('popstate', (e) => {
  if (!$('screen-login').hidden) return; // на экране входа истории нет
  // Safari сам анимировал свайп назад — своя анимация была бы второй, лишней
  if (e.hasUAVisualTransition) skipNextAnimation = true;
  const st = e.state || {};
  if (role === 'student') {
    // главная → «Мои оценки» / «Задания» → задание
    if (st.view === 'my-grades') showMyGrades({ push: false });
    else if (st.view === 'my-tasks') showMyTasks({ push: false });
    else if (st.view === 'my-task') showMyTask(st.id, { push: false });
    else showMe();
    return;
  }
  // Репетитор: список → карточка ученика → задание
  if (st.task) showTask(st.task, { push: false });
  else if (st.student) showStudent(st.student, { push: false });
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
// Репетитор → список учеников, ученик → главная, не вошёл → экран входа (сделает api()).
let role = null; // 'tutor' | 'student'

// Ссылка из push-уведомления: /#task-12 — сразу открыть это задание
const deepLinkTask = Number(location.hash.match(/^#task-(\d+)$/)?.[1]) || null;

async function start() {
  try {
    const me = await api('GET', '/me');
    role = me.role;
    if (role === 'student') {
      await showMe();
      if (deepLinkTask) showMyTask(deepLinkTask); // «назад» из задания вернёт на главную
    } else {
      showList();
    }
  } catch (err) {
    showError(err);
  }
}

// Нажали на уведомление, когда журнал уже открыт: service worker меняет только
// «#task-12» в адресе — страница не перезагружается, приходит событие hashchange.
window.addEventListener('hashchange', () => {
  const id = Number(location.hash.match(/^#task-(\d+)$/)?.[1]);
  if (!id || role !== 'student') return;
  // Запись в истории уже создана сменой адреса — подписываем её, а не добавляем новую
  history.replaceState({ view: 'my-task', id }, '', `#task-${id}`);
  showMyTask(id, { push: false });
});

// Service worker нужен для push (см. sw.js). В Telegram push не используем.
if ('serviceWorker' in navigator && !inTelegram) navigator.serviceWorker.register('/sw.js').catch(() => {});

// Если страницу перезагрузили на внутреннем экране (#student-5) —
// начинаем с главного, а адрес возвращаем к чистому.
if (history.state || location.hash) history.replaceState(null, '', location.pathname);
start();
