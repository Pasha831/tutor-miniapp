// Экран входа (репетитор / ученик) и выход.

import { $, haptic, confirmAction, onLoginRequired } from './core.js';
import { state } from './state.js';
import { show } from './screens.js';
import { unsubscribePush } from './push.js';
import { resetQuote } from './student-home.js';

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

export function showLogin() {
  state.studentId = null;
  show('screen-login');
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
    afterLogin();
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
  if (state.role === 'student') await unsubscribePush();
  await fetch('/api/logout', { method: 'POST' });
  resetQuote();
  history.replaceState(null, '', location.pathname);
  showLogin();
}
$('logout').onclick = logout;
$('me-logout').onclick = logout;

// Сервер ответил «нужно войти» на любой запрос — показываем экран входа
onLoginRequired(showLogin);

// Что делать после успешного входа — решает app.js (там функция start)
let afterLogin = () => {};
export function onLoggedIn(fn) { afterLogin = fn; }
