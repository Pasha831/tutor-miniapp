// Репетитор: задания ученика — создание с фото, экран задания, проверка с оценкой.

import { $, h, api, badge, haptic, toast, showError, confirmAction, formatDate, snippet } from './core.js';
import { state } from './state.js';
import { show } from './screens.js';
import { todayYmd, addDaysYmd, shortDay, statusChip } from './dates.js';
import { compressImage, uploadPhoto, renderPhotos } from './photos.js';
import { showStudent } from './tutor-students.js';

export function renderTutorTasks(tasks) {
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

export function resetTaskForm() {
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
    const { id } = await api('POST', `/students/${state.studentId}/assignments`, { text, due_date: $('task-due').value });
    for (const p of pendingPhotos) await uploadPhoto(`/assignments/${id}/photos`, p.blob);
    haptic();
    toast('Задание отправлено ученику');
    resetTaskForm();
    await showStudent(state.studentId, { push: false });
  } catch (err) {
    showError(err);
  } finally {
    button.disabled = false;
    button.textContent = 'Задать';
  }
};

let currentTaskId = null;

// Экран задания у репетитора: условие, решение ученика, проверка
export async function showTask(id, { push = true } = {}) {
  let a;
  try {
    a = await api('GET', `/assignments/${id}`);
  } catch (err) {
    if (location.hash === '#schedule') return;
    showError(err);
    return;
  }
  if (location.hash === '#schedule') return;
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

  if (push) history.pushState({ student: state.studentId, task: id }, '', `#task-${id}`);
  show('screen-task');
  window.scrollTo(0, 0);
}

$('task-back').onclick = () => {
  if (history.state?.task) history.back();
  else showStudent(state.studentId, { push: false });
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
