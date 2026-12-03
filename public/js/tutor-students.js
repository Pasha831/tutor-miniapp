// Репетитор: список учеников, карточка ученика, оценки, доступ ученика.

import {
  $, h, api, badge, haptic, toast, showError, confirmAction, plural, homeworkLabel, LoginRequired,
  gradeMeta, statsByCategory,
} from './core.js';
import { state } from './state.js';
import { show } from './screens.js';
import { renderTutorTasks, resetTaskForm } from './tutor-tasks.js';
import { loadCategories, renderCategoryChips, selectedCategoryId } from './categories.js';

// ---------- Экран "Ученики" ----------

// Экран показываем только ПОСЛЕ ответа сервера: если сначала показать список,
// а сервер ответит «нужно войти», список мигнёт и сменится экраном входа.
export async function showList({ refresh = false } = {}) {
  if (!refresh) state.studentId = null;

  try {
    const students = await api('GET', '/students');
    if (refresh && $('screen-list').hidden) return;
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
  if (!refresh && location.hash !== '#schedule') show('screen-list');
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

// push: false — когда перерисовываем того же ученика (поставили оценку)
// или пришли сюда кнопкой «Вперёд» браузера: тогда новую запись в историю не добавляем.
// credentials — { login, password }: только что выданный доступ, показываем один раз.
export async function showStudent(id, { push = true, credentials = null } = {}) {
  try {
    const [{ student, grades }, tasks] = await Promise.all([
      api('GET', `/students/${id}/grades`),
      api('GET', `/students/${id}/assignments`),
      loadCategories(),
    ]);
    if (location.hash === '#schedule') return;
    renderCategoryChips();
    // Средний балл по каждому типу — строкой «таблеток» под общим средним
    $('student-cat-stats').replaceChildren(...statsByCategory(grades).map((c) =>
      h('span', { className: 'chip', textContent: `${c.emoji} ${c.name} · ${c.avg.toFixed(1)}`, title: `${c.count} ${plural(c.count, 'оценка', 'оценки', 'оценок')}` })));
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
          gradeMeta(g),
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
    if (location.hash === '#schedule') return;
    showError(err);
    if (!(err instanceof LoginRequired)) goBack();
    return;
  }

  // Как и в showList, экран меняем только когда данные уже на месте —
  // иначе на долю секунды мелькнул бы предыдущий ученик.
  const opening = state.studentId !== id;
  if (opening) resetTaskForm();
  state.studentId = id;
  if (push && opening) history.pushState({ student: id }, '', `#student-${id}`);
  show('screen-student');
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
    const creds = await api('POST', `/students/${state.studentId}/access`, login ? { login } : {});
    haptic();
    await showStudent(state.studentId, { push: false, credentials: creds });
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


// ---------- Назад к списку ----------
// Открывая ученика, кладём запись в историю браузера (pushState). Поэтому «назад»
// работает отовсюду одинаково: кнопка «‹ Ученики», кнопка браузера, свайп на iPhone
// и кнопка браузера. Все они вызывают history.back(), браузер присылает
// событие popstate, и уже в нём мы показываем нужный экран.
export function goBack() {
  if (!$('screen-task').hidden) return $('task-back').onclick();
  if (!$('screen-categories').hidden) return $('categories-back').onclick();
  if (history.state?.student) history.back();
  else showList();
}


$('back').onclick = goBack;

// Нажатие на 1–5 сразу ставит оценку — самый быстрый сценарий для репетитора.
$('grade-buttons').onclick = async (e) => {
  const value = Number(e.target.dataset?.v);
  if (!value || state.studentId == null) return;
  const buttons = $('grade-buttons').querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await api('POST', `/students/${state.studentId}/grades`, {
      value,
      comment: $('grade-comment').value,
      category_id: selectedCategoryId(),
    });
    $('grade-comment').value = '';
    haptic();
    toast(`Оценка ${value} поставлена`);
    await showStudent(state.studentId, { push: false });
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
    showStudent(state.studentId, { push: false });
  } catch (err) {
    showError(err);
  }
}

$('delete-student').onclick = async () => {
  const name = $('student-name').textContent;
  if (!(await confirmAction(`Удалить ученика «${name}» и все его оценки?`))) return;
  try {
    await api('DELETE', `/students/${state.studentId}`);
    haptic('warning');
    toast(`${name} удалён(а)`);
    goBack();
  } catch (err) {
    showError(err);
  }
};
