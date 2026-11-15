// Ученик: список заданий и задание — фото решения, сдача, оценка.

import { $, h, api, badge, haptic, toast, showError, confirmAction, formatDate, snippet } from './core.js';
import { show } from './screens.js';
import { statusChip } from './dates.js';
import { compressImage, uploadPhoto, renderPhotos } from './photos.js';
import { showMe } from './student-home.js';

// Все задания по группам: к выполнению → ждут проверки → проверены
export async function showMyTasks({ push = true } = {}) {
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
export async function showMyTask(id, { push = true, from = null } = {}) {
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
