// Репетитор: список учеников, карточка ученика, оценки, доступ ученика.

import {
  $, h, api, badge, haptic, toast, showError, confirmAction, plural, homeworkLabel, LoginRequired,
  gradeMeta, statsByCategory,
} from './core.js';
import { state } from './state.js';
import { show } from './screens.js';
import { renderTutorTasks, resetTaskForm } from './tutor-tasks.js';
import { loadCategories, renderCategoryChips, selectedCategoryId } from './categories.js';
import { bindBottomSheet } from './bottom-sheet.js';
import { addLessonFor, openSchedule } from './tutor-schedule.js';
import { calendarDate } from './schedule-dates.js';

const journalDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long' });
const lessonLabel = (lesson) => `${journalDate.format(calendarDate(lesson.date))} · ${lesson.start}`;
const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toLocaleUpperCase('ru-RU');
const avatarTone = (id) => ['mint', 'sand', 'lavender', 'peach'][id % 4];
const addSheet = $('journal-add-sheet');
const dismissAddSheet = bindBottomSheet(addSheet);
let listRequest = 0;
let profileRequest = 0;
let lessonsRequest = 0;

// ---------- Экран «Журнал» ----------

// Экран показываем только ПОСЛЕ ответа сервера: если сначала показать список,
// а сервер ответит «нужно войти», список мигнёт и сменится экраном входа.
export async function showList({ refresh = false } = {}) {
  if (!refresh) state.studentId = null;
  const request = ++listRequest;

  try {
    const [students, upcoming] = await Promise.all([
      api('GET', '/students'),
      api('GET', '/schedule/upcoming').catch((err) => {
        if (err instanceof LoginRequired) throw err;
        return null;
      }),
    ]);
    if (request !== listRequest || location.hash !== '#journal' || (refresh && $('screen-list').hidden)) return;
    const nextByStudent = new Map();
    for (const lesson of upcoming || []) {
      if (!nextByStudent.has(lesson.student_id)) nextByStudent.set(lesson.student_id, lesson);
    }
    students.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    $('journal-count').textContent = `${students.length} ${plural(students.length, 'ученик', 'ученика', 'учеников')}`;
    $('students').replaceChildren(...students.map((student) => {
      const next = nextByStudent.get(student.id);
      const meta = [student.login ? `🔑 ${student.login}` : '', student.to_review ? `📥 ${student.to_review} на проверке` : ''].filter(Boolean).join(' · ');
      return h('li', {}, h('button', { type: 'button', className: 'journal-row', onclick: () => showStudent(student.id) },
        h('span', { className: 'journal-avatar', ariaHidden: 'true', textContent: initials(student.name), dataset: { tone: avatarTone(student.id) } }),
        h('span', { className: 'grow' },
          h('strong', { textContent: student.name }),
          upcoming ? h('span', { className: 'sub', textContent: next ? `Следующее · ${lessonLabel(next)}` : 'Занятий пока нет' }) : null,
          meta ? h('span', { className: 'sub', textContent: meta }) : null,
        ),
        student.grades_count ? badge(student.avg, student.avg.toFixed(1)) : null,
        h('span', { className: 'journal-chevron', textContent: '›', ariaHidden: 'true' }),
      ));
    }));
    $('empty').hidden = students.length > 0;
  } catch (err) {
    showError(err);
    if (err instanceof LoginRequired) return; // уже показан экран входа
  }
  if (!refresh && location.hash === '#journal') show('screen-list');
}

$('journal-add').onclick = () => {
  if ('saving' in addSheet.dataset) return;
  $('add-form').reset();
  $('add-error').hidden = true;
  delete addSheet.dataset.closing;
  addSheet.showModal();
};
$('journal-add-close').onclick = dismissAddSheet;
$('add-form').oninput = () => { $('add-error').hidden = true; };
$('add-form').onsubmit = async (e) => {
  e.preventDefault();
  if ('saving' in addSheet.dataset || 'closing' in addSheet.dataset) return;
  const fields = [$('add-first'), $('add-last')];
  const names = fields.map((field) => field.value.trim().replace(/\s+/g, ' '));
  const blank = names.indexOf('');
  if (blank >= 0) {
    fields[blank].value = '';
    fields[blank].reportValidity();
    return;
  }
  const name = names.join(' ');
  const button = $('add-submit');
  button.disabled = true;
  addSheet.dataset.saving = '';
  try {
    const student = await api('POST', '/students', { name });
    if (!addSheet.open) return;
    addSheet.close();
    haptic();
    await showStudent(student.id);
    toast('Ученик добавлен в журнал');
  } catch (err) {
    if (err instanceof LoginRequired) return;
    $('add-error').textContent = err.message;
    $('add-error').hidden = false;
  } finally {
    button.disabled = false;
    delete addSheet.dataset.saving;
  }
};

// ---------- Экран "Ученик" ----------

async function loadStudentLessons(id) {
  const request = ++lessonsRequest;
  const isCurrent = () => request === lessonsRequest && state.studentId === id && !$('screen-student').hidden;
  try {
    const lessons = await api('GET', `/schedule/upcoming?student_id=${id}`);
    if (!isCurrent()) return;
    $('student-lessons').replaceChildren(...lessons.map((lesson) => h('li', {},
      h('button', { type: 'button', className: 'journal-row', onclick: () => openSchedule(lesson.date) },
        h('span', { className: 'grow' },
          h('strong', { textContent: lessonLabel(lesson) }),
          h('span', { className: 'sub', textContent: `${lesson.duration} мин${lesson.weekly ? ' · Еженедельно' : ''}` }),
        ),
        h('span', { className: 'journal-chevron', textContent: '›', ariaHidden: 'true' }),
      ))));
    $('student-lessons-status').hidden = lessons.length > 0;
    $('student-lessons-status').textContent = lessons.length ? '' : 'Занятий пока нет';
  } catch (err) {
    if (!isCurrent() || err instanceof LoginRequired) return;
    $('student-lessons-status').hidden = false;
    $('student-lessons-status').textContent = 'Не удалось загрузить ближайшие занятия';
  }
}

// push: false — когда перерисовываем того же ученика (поставили оценку)
// или пришли сюда кнопкой «Вперёд» браузера: тогда новую запись в историю не добавляем.
// credentials — { login, password }: только что выданный доступ, показываем один раз.
export async function showStudent(id, { push = true, credentials = null } = {}) {
  const request = ++profileRequest;
  const origin = location.hash;
  const isCurrent = () => request === profileRequest && location.hash === origin && $('screen-login').hidden;
  try {
    const [{ student, grades }, tasks] = await Promise.all([
      api('GET', `/students/${id}/grades`),
      api('GET', `/students/${id}/assignments`),
      loadCategories(),
    ]);
    if (!isCurrent()) return;
    renderCategoryChips();
    // Средний балл по каждому типу — строкой «таблеток» под общим средним
    $('student-cat-stats').replaceChildren(...statsByCategory(grades).map((c) =>
      h('span', { className: 'chip', textContent: `${c.emoji} ${c.name} · ${c.avg.toFixed(1)}`, title: `${c.count} ${plural(c.count, 'оценка', 'оценки', 'оценок')}` })));
    $('student-name').textContent = student.name;
    $('student-avatar').textContent = initials(student.name);
    $('student-avatar').dataset.tone = avatarTone(student.id);
    $('student-add-lesson').onclick = () => addLessonFor(student, () => loadStudentLessons(student.id));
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
    if (!isCurrent()) return;
    showError(err);
    if (!(err instanceof LoginRequired)) goBack();
    return;
  }

  // Как и в showList, экран меняем только когда данные уже на месте —
  // иначе на долю секунды мелькнул бы предыдущий ученик.
  const opening = state.studentId !== id;
  if (opening) {
    resetTaskForm();
    $('student-lessons').replaceChildren();
    $('student-lessons-status').hidden = false;
    $('student-lessons-status').textContent = 'Загружаем занятия…';
  }
  state.studentId = id;
  if (push && opening) history.pushState({ student: id }, '', `#student-${id}`);
  show('screen-student');
  if (opening) window.scrollTo(0, 0);
  loadStudentLessons(id);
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
// работает отовсюду одинаково: кнопка «‹ Журнал», кнопка браузера, свайп на iPhone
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
