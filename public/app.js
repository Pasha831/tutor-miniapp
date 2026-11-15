// Точка входа: подключает модули, навигацию по истории браузера и старт приложения.
// Экраны и логика — в public/js/: core (общее), screens (переходы), login,
// tutor-students / tutor-tasks (репетитор), student-home / student-tasks / push (ученик).
import { $, native, inTelegram, showError, api } from './js/core.js';
import { state } from './js/state.js';
import { skipNextTransition } from './js/screens.js';
import { onLoggedIn } from './js/login.js';
import { showList, showStudent, goBack } from './js/tutor-students.js';
import { showTask } from './js/tutor-tasks.js';
import { showCategories } from './js/categories.js';
import { showMe, showMyGrades } from './js/student-home.js';
import { showMyTasks, showMyTask } from './js/student-tasks.js';

// ---------- Навигация «назад» ----------
// Открывая экран, кладём запись в историю браузера (pushState). Поэтому «назад»
// работает отовсюду одинаково: кнопки «‹ …», кнопка браузера, свайп на iPhone
// и системная кнопка Telegram. Браузер присылает событие popstate,
// и уже в нём мы показываем нужный экран.
window.addEventListener('popstate', (e) => {
  if (!$('screen-login').hidden) return; // на экране входа истории нет
  // Safari сам анимировал свайп назад — своя анимация была бы второй, лишней
  if (e.hasUAVisualTransition) skipNextTransition();
  const st = e.state || {};
  if (state.role === 'student') {
    // главная → «Мои оценки» / «Задания» → задание
    if (st.view === 'my-grades') showMyGrades({ push: false });
    else if (st.view === 'my-tasks') showMyTasks({ push: false });
    else if (st.view === 'my-task') showMyTask(st.id, { push: false });
    else showMe();
    return;
  }
  // Репетитор: список → карточка ученика → задание; «Типы оценок» — из списка или карточки
  if (st.view === 'categories') showCategories({ push: false });
  else if (st.task) showTask(st.task, { push: false });
  else if (st.student) showStudent(st.student, { push: false });
  else showList();
});


// Системная кнопка "Назад" в шапке Telegram
native?.BackButton.onClick(goBack);

// В Telegram есть своя кнопка «Назад» в шапке, наша там не нужна.
$('back').hidden = inTelegram;

// Кнопка «Выйти» имеет смысл только при входе по паролю, то есть вне Telegram.
// Если сервер в DEV_MODE, выход ничего не изменит — это нормально для разработки.
$('logout').hidden = inTelegram;


// Старт: спрашиваем сервер «кто я?» и открываем нужный экран.
// Репетитор → список учеников, ученик → главная, не вошёл → экран входа (сделает api()).
// Ссылка из push-уведомления: /#task-12 — сразу открыть это задание
const deepLinkTask = Number(location.hash.match(/^#task-(\d+)$/)?.[1]) || null;

async function start() {
  try {
    const me = await api('GET', '/me');
    state.role = me.role;
    if (state.role === 'student') {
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
  if (!id || state.role !== 'student') return;
  // Запись в истории уже создана сменой адреса — подписываем её, а не добавляем новую
  history.replaceState({ view: 'my-task', id }, '', `#task-${id}`);
  showMyTask(id, { push: false });
});

// Service worker нужен для push (см. sw.js). В Telegram push не используем.
if ('serviceWorker' in navigator && !inTelegram) navigator.serviceWorker.register('/sw.js').catch(() => {});

// Если страницу перезагрузили на внутреннем экране (#student-5) —
// начинаем с главного, а адрес возвращаем к чистому.
if (history.state || location.hash) history.replaceState(null, '', location.pathname);
onLoggedIn(start);
start();
