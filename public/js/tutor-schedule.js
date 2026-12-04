import { $, api, plural, showError, toast, LoginRequired } from './core.js';
import { show } from './screens.js';
import { LESSON_PRICES, calendarDate, canCancel, clock, hasEnded, minutes, monday, moscowTime, removalAction, shiftDay, weekday } from './schedule-dates.js';

const screen = $('screen-schedule');
const dialog = $('schedule-dialog');
const weekdays = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
const shortDays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const dayFormat = new Intl.DateTimeFormat('ru', { timeZone: 'UTC', day: 'numeric', month: 'long' });
const labelFormat = new Intl.DateTimeFormat('ru', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const monthFormat = new Intl.DateTimeFormat('ru', { timeZone: 'UTC', month: 'long' });
const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 });

let selected = moscowTime().date;
let weekLessons = [];
let students = [];
let version = 0;
let loading = false;
let loadFailed = false;
let editing;
let renderedAt;

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const countText = (count) => `${count} ${plural(count, 'занятие', 'занятия', 'занятий')}`;
const lessonKey = (lesson) => `${lesson.id}/${lesson.occurrence}`;
const endTime = (lesson) => clock(minutes(lesson.start) + lesson.duration);
const getLesson = (key) => weekLessons.find((lesson) => lessonKey(lesson) === key);
const symbol = (name) => {
  const paths = {
    back: 'm14 18-6-6 6-6', next: 'm10 6 6 6-6 6', plus: 'M12 5v14M5 12h14', close: 'm6 6 12 12M18 6 6 18',
    clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
    trash: 'M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5', calendar: 'M3 9h18M8 3v4m8-4v4M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  };
  return `<svg class="schedule-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
};

function weekHeading(start, end) {
  const first = monthFormat.format(calendarDate(start));
  const last = monthFormat.format(calendarDate(end));
  const startYear = start.slice(0, 4);
  const endYear = end.slice(0, 4);
  if (startYear !== endYear) return `${first} ${startYear} — ${last} ${endYear}`;
  return `${first === last ? last : `${first} — ${last}`} ${endYear}`;
}

function dayButton(date, index, today) {
  const count = weekLessons.filter((item) => item.date === date).length;
  return `<button type="button" class="calendar-day" data-action="day" data-date="${date}" aria-pressed="${date === selected}"
    ${date === today ? 'aria-current="date"' : ''} aria-label="${labelFormat.format(calendarDate(date))}, ${countText(count)}">
    <span>${shortDays[index]}</span><strong>${calendarDate(date).getUTCDate()}</strong><span class="calendar-mark" aria-hidden="true">${count ? '•' : '&nbsp;'}</span>
  </button>`;
}

function lessonRow(lesson, now) {
  const action = removalAction(lesson, now);
  const ended = hasEnded(lesson, now);
  const key = lessonKey(lesson);
  const card = `<button type="button" class="lesson-card" data-action="detail" data-key="${key}">
    <strong>${escape(lesson.student_name)}</strong>
    ${lesson.price || lesson.weekly ? `<span class="lesson-card-meta">
      ${lesson.price ? `<span class="lesson-price">${rubles.format(lesson.price)}</span>` : ''}
      ${lesson.weekly ? '<span class="lesson-repeat">Еженедельно</span>' : ''}
    </span>` : ''}
  </button>`;
  return `<li class="lesson-row${ended ? ' is-past' : ''}">
    <div class="lesson-time"><strong>${lesson.start}</strong><span>${endTime(lesson)}</span></div>
    ${action ? `<div class="lesson-swipe">${card}<button type="button" class="lesson-trash" data-action="cancel" data-key="${key}"
      aria-label="${action} занятие: ${escape(lesson.student_name)}, ${lesson.start}">${symbol('trash')}</button></div>` : card}
  </li>`;
}

function todaySummary(items, now) {
  const remaining = items.filter((lesson) => !hasEnded(lesson, now)).length;
  const total = items.reduce((sum, lesson) => sum + (lesson.price ?? 0), 0);
  return `<div class="agenda-summary">
    <p class="schedule-muted">Осталось сегодня · ${countText(remaining)}</p>
    <p>Прибыль за сегодня · <strong>${total.toLocaleString('ru-RU')} ${plural(total, 'рубль', 'рубля', 'рублей')}</strong></p>
  </div>`;
}

function render(focus) {
  const now = moscowTime();
  renderedAt = now;
  const start = monday(selected);
  const items = weekLessons.filter((item) => item.date === selected);
  const day = selected === now.date ? 'Сегодня' : selected === shiftDay(now.date, 1) ? 'Завтра' : weekdays[weekday(selected)];
  screen.innerHTML = `<div class="schedule-title"><div><h1>Расписание</h1><p class="schedule-muted schedule-timezone">${symbol('clock')} Московское время</p></div>
    <button class="secondary" type="button" data-action="today">Сегодня</button></div>
    <section class="week-card card" aria-label="Неделя">
      <div class="week-header"><h2>${weekHeading(start, shiftDay(start, 6))}</h2><div class="week-controls">
        <button class="calendar-arrow" type="button" data-action="previous" aria-label="Предыдущая неделя">${symbol('back')}</button>
        <button class="calendar-arrow" type="button" data-action="next" aria-label="Следующая неделя">${symbol('next')}</button>
      </div></div>
      <div class="week-days">${shortDays.map((_, index) => dayButton(shiftDay(start, index), index, now.date)).join('')}</div>
    </section>
    <section class="agenda" aria-labelledby="schedule-day-title" aria-busy="${loading}">
      <div class="agenda-head"><div><h2 id="schedule-day-title">${day}</h2><p class="schedule-muted">${dayFormat.format(calendarDate(selected))}${!loading && !loadFailed ? ` · ${countText(items.length)}` : ''}</p></div>
        <button type="button" data-action="add" ${loading || loadFailed ? 'disabled' : ''}>${symbol('plus')} Занятие</button>
      </div>
      ${loading ? '<p class="card schedule-muted" role="status">Загружаем расписание…</p>'
        : loadFailed ? '<div class="card"><p>Не удалось загрузить расписание.</p><button type="button" class="secondary" data-action="retry">Повторить</button></div>'
          : items.length ? `<ol class="lesson-list">${items.map((item) => lessonRow(item, now)).join('')}</ol>`
            : `<div class="card schedule-empty">${symbol('calendar')}<strong>День свободен</strong><p class="schedule-muted">На эту дату занятий пока нет.</p></div>`}
      ${selected === now.date && !loading && !loadFailed ? todaySummary(items, now) : ''}
    </section>`;
  if (focus) screen.querySelector(focus)?.focus({ preventScroll: true });
}

async function load(focus) {
  const request = ++version;
  loading = true;
  loadFailed = false;
  weekLessons = [];
  render(focus);
  try {
    const [items, roster] = await Promise.all([api('GET', `/schedule?week=${monday(selected)}`), api('GET', '/students')]);
    if (request !== version || screen.hidden) return;
    weekLessons = items;
    students = roster;
  } catch (error) {
    if (request !== version || error instanceof LoginRequired) return;
    loadFailed = true;
  } finally {
    if (request === version) {
      loading = false;
      if (!screen.hidden) render(focus);
    }
  }
}

export function showSchedule() {
  show('screen-schedule');
  return load();
}

function selectDate(date, focus) {
  const sameWeek = monday(date) === monday(selected);
  selected = date;
  if (sameWeek && !loadFailed) render(focus);
  else load(focus);
}

function showDialog(title, body) {
  dialog.innerHTML = `<div class="lesson-dialog-head"><h2 id="lesson-dialog-title">${title}</h2>
    <button class="calendar-arrow" type="button" data-action="close" aria-label="Закрыть">${symbol('close')}</button></div>${body}`;
  if (!dialog.open) {
    delete dialog.dataset.closing;
    dialog.showModal();
  }
  else dialog.querySelector('button').focus();
}

async function dismissDialog() {
  if (!dialog.open || 'closing' in dialog.dataset) return;
  const { transform, opacity } = getComputedStyle(dialog);
  dialog.style.setProperty('--lesson-dialog-exit-from', transform);
  dialog.style.setProperty('--lesson-dialog-exit-opacity', opacity);
  dialog.style.setProperty('--lesson-backdrop-exit-opacity', getComputedStyle(dialog, '::backdrop').opacity);
  dialog.dataset.closing = '';
  const exit = dialog.getAnimations().find((animation) => animation.animationName === 'lesson-dialog-exit');
  await exit?.finished.catch(() => {});
  if ('closing' in dialog.dataset) {
    if (dialog.open) dialog.close();
    delete dialog.dataset.closing;
  }
}

function isBackdrop(event) {
  if (event.target !== dialog) return false;
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
}

function lessonDetails(lesson) {
  const key = lessonKey(lesson);
  const action = removalAction(lesson);
  showDialog('Занятие', `<div class="lesson-detail">
    <strong class="lesson-name">${escape(lesson.student_name)}</strong>
    <p>${labelFormat.format(calendarDate(lesson.date))}</p>
    <p>${lesson.start}–${endTime(lesson)} · ${lesson.duration} мин</p>
    ${lesson.price ? `<p class="lesson-detail-price"><span>Стоимость</span><strong>${rubles.format(lesson.price)}</strong></p>` : ''}
    ${lesson.weekly ? '<p class="schedule-muted">Еженедельное занятие</p>' : ''}
    ${lesson.note ? `<p class="lesson-note">${escape(lesson.note)}</p>` : ''}
    ${action ? `<div class="lesson-detail-actions">
      ${canCancel(lesson) ? `<button type="button" class="secondary" data-action="edit" data-key="${key}">Изменить</button>` : ''}
      <button type="button" class="cancel-lesson-button" data-action="cancel" data-key="${key}">${symbol('trash')} ${action}</button></div>` : ''}
  </div>`);
}

function timePicker(label, value = '00:00') {
  const [hour, minute] = value.split(':');
  function options(count, step, selected) {
    return Array.from({ length: count }, (_, index) => {
      const value = String(index * step).padStart(2, '0');
      return `<option value="${value}" ${value === selected ? 'selected' : ''}>${value}</option>`;
    }).join('');
  }
  return `<div class="time-picker" role="group" aria-label="${label}">
    <select aria-label="Часы" data-hour>${options(24, 1, hour)}</select><span aria-hidden="true">:</span>
    <select aria-label="Минуты" data-minute>${options(12, 5, minute)}</select></div>`;
}

function readTime(picker) {
  return `${picker.querySelector('[data-hour]').value}:${picker.querySelector('[data-minute]').value}`;
}

function repeatFields() {
  return `<fieldset class="repeat-panel"><legend>Повтор</legend>
    <label class="repeat-switch"><input name="repeat" type="checkbox" aria-controls="schedule-repeat-options"> Каждую неделю</label>
    <div id="schedule-repeat-options" class="repeat-options" hidden>
      <p class="schedule-muted">Первый день уже включён. Для других дней можно выбрать своё время.</p>
      <div class="repeat-days" role="group" aria-label="Дни недели">
        ${shortDays.map((label, index) => `<label class="repeat-day"><input type="checkbox" aria-label="${weekdays[index]}" data-repeat-day="${index}"><span>${label}</span></label>`).join('')}
      </div>
      <div class="repeat-time repeat-first" data-repeat-first><div><strong data-repeat-first-day></strong><span>Первое занятие</span></div><output data-repeat-first-time></output></div>
      ${weekdays.map((day, index) => `<div class="repeat-time" data-repeat-row="${index}" hidden><strong>${day}</strong>${timePicker(`Время: ${day}`)}</div>`).join('')}
    </div></fieldset>`;
}

function editLesson(lesson) {
  editing = lesson;
  if (!lesson && !students.length) {
    showDialog('Добавить занятие', '<p>Сначала добавьте ученика в журнал.</p><button class="secondary" type="button" data-action="journal">Открыть журнал</button>');
    return;
  }
  const now = moscowTime();
  const halfHour = 30 * 60 * 1000;
  const rounded = moscowTime(Math.ceil(Date.now() / halfHour) * halfHour);
  const item = lesson || { date: selected === now.date ? rounded.date : selected, start: rounded.start, duration: 60, note: '' };
  showDialog(lesson ? 'Изменить занятие' : 'Добавить занятие', `<form class="lesson-form">
    ${lesson ? `<p class="lesson-name">${escape(lesson.student_name)}</p>` : `<label class="schedule-field">Ученик<select name="student" required>
      <option value="" disabled selected>Выберите ученика</option>${students.map((student) => `<option value="${student.id}">${escape(student.name)}</option>`).join('')}</select></label>`}
    <div class="lesson-fields">
      <label class="schedule-field">${lesson ? 'Дата' : 'Первое занятие'}<input type="date" name="date" required value="${item.date}"></label>
      <div class="schedule-field" data-lesson-start><span>Начало</span>${timePicker('Начало', item.start)}</div>
    </div>
    <label class="schedule-field">Длительность<select name="duration">${[30, 45, 60, 90].map((time) => `<option value="${time}" ${time === item.duration ? 'selected' : ''}>${time} мин</option>`).join('')}</select></label>
    <fieldset class="price-panel"><legend>Стоимость занятия</legend>
      <div class="price-options">${LESSON_PRICES.map((price) => `<label class="price-option">
        <input type="radio" name="price" value="${price}" ${price === item.price ? 'checked' : ''}><span>${rubles.format(price)}</span>
      </label>`).join('')}</div>
      <label class="price-empty"><input type="radio" name="price" value="" ${!item.price ? 'checked' : ''}> Без стоимости</label>
    </fieldset>
    ${lesson ? (lesson.weekly ? '<p class="schedule-muted">Изменения применятся к этому занятию.</p>' : '') : repeatFields()}
    <label class="schedule-field">Заметка<textarea name="note" rows="2" maxlength="160" placeholder="Необязательно">${escape(item.note)}</textarea></label>
    <p class="schedule-error" role="alert" hidden></p>
    <button type="submit">Сохранить занятие</button>
  </form>`);
}

function updateRepeat(form, target) {
  const enabled = form.elements.repeat.checked;
  const date = form.elements.date.value;
  const first = weekday(date);
  const time = readTime(form.querySelector('[data-lesson-start]'));
  form.querySelector('#schedule-repeat-options').hidden = !enabled;
  form.querySelector('[data-repeat-first]').hidden = !date;
  form.querySelector('[data-repeat-first-day]').textContent = weekdays[first] || '';
  form.querySelector('[data-repeat-first-time]').textContent = time;
  for (const checkbox of form.querySelectorAll('[data-repeat-day]')) {
    const day = Number(checkbox.dataset.repeatDay);
    if (day === first && checkbox.dataset.first !== 'true') {
      checkbox.dataset.wasChecked = String(checkbox.checked);
      checkbox.checked = true;
    } else if (day !== first && checkbox.dataset.first === 'true') checkbox.checked = checkbox.dataset.wasChecked === 'true';
    checkbox.dataset.first = String(day === first);
    checkbox.disabled = day === first;
    const row = form.querySelector(`[data-repeat-row="${day}"]`);
    row.hidden = !enabled || day === first || !checkbox.checked;
    if (!row.hidden && target === checkbox && !row.dataset.initialized) {
      const [hour, minute] = time.split(':');
      row.querySelector('[data-hour]').value = hour;
      row.querySelector('[data-minute]').value = minute;
      row.dataset.initialized = 'true';
    }
  }
  form.querySelector('[type="submit"]').textContent = enabled ? 'Сохранить расписание' : 'Сохранить занятие';
}

function confirmCancellation(lesson) {
  const action = removalAction(lesson);
  if (!action) return;
  showDialog(`${action} занятие?`, `<p><strong>${escape(lesson.student_name)}</strong> · ${dayFormat.format(calendarDate(lesson.date))} · ${lesson.start}</p>
    ${lesson.weekly ? '<p class="schedule-muted">Остальные занятия по расписанию сохранятся.</p>' : ''}
    <p class="schedule-error" role="alert" hidden></p>
    <div class="cancel-lesson-actions"><button class="secondary" type="button" data-action="close" autofocus>Оставить</button>
      <button class="cancel-lesson-button" type="button" data-action="confirm" data-key="${lessonKey(lesson)}">${action}</button></div>`);
  dialog.querySelector('[autofocus]').focus();
}

async function write(button, method, url, body, date, message) {
  const error = dialog.querySelector('.schedule-error');
  button.disabled = true;
  try {
    await api(method, url, body);
    if (!button.isConnected || screen.hidden) return;
    dialog.close();
    selected = date;
    await load('[data-action="add"]');
    toast(message);
  } catch (err) {
    if (err instanceof LoginRequired) return;
    if (!error) { showError(err); return; }
    error.textContent = err.message;
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
}

const actions = {
  day: (button) => selectDate(button.dataset.date, '[data-action="day"][aria-pressed="true"]'),
  previous: () => selectDate(shiftDay(selected, -7), '[data-action="previous"]'),
  next: () => selectDate(shiftDay(selected, 7), '[data-action="next"]'),
  today: () => selectDate(moscowTime().date, '[data-action="today"]'),
  retry: () => load(),
  add: () => editLesson(),
  detail: (button) => lessonDetails(getLesson(button.dataset.key)),
  edit: (button) => editLesson(getLesson(button.dataset.key)),
  cancel: (button) => confirmCancellation(getLesson(button.dataset.key)),
  confirm: (button) => write(button, 'DELETE', `/schedule/${button.dataset.key}`, undefined, selected,
    hasEnded(getLesson(button.dataset.key)) ? 'Занятие удалено' : 'Занятие отменено'),
  close: dismissDialog,
  journal: () => { dialog.close(); $('nav-journal').click(); },
};

dialog.addEventListener('input', (event) => {
  const form = event.target.form;
  if (!form) return;
  form.querySelector('.schedule-error').hidden = true;
  if (form.elements.repeat && event.target.matches('[name="repeat"], [name="date"], [data-lesson-start] select, [data-repeat-day]')) updateRepeat(form, event.target);
});

dialog.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  const { date, duration, note, price, student, repeat } = form.elements;
  const body = {
    date: date.value, start: readTime(form.querySelector('[data-lesson-start]')), duration: Number(duration.value),
    note: note.value, price: price.value ? Number(price.value) : null,
  };
  if (editing) {
    write(event.submitter, 'PATCH', `/schedule/${lessonKey(editing)}`, body, body.date, 'Занятие изменено');
    return;
  }
  body.student_id = Number(student.value);
  if (repeat.checked) body.repeat = [...form.querySelectorAll('[data-repeat-row]:not([hidden])')].map((row) => ({
    day: Number(row.dataset.repeatRow), start: readTime(row),
  }));
  write(event.submitter, 'POST', '/schedule', body, body.date, repeat.checked ? 'Еженедельное расписание сохранено' : 'Занятие добавлено');
});

let backdropPressed = false;
dialog.addEventListener('pointerdown', (event) => {
  backdropPressed = event.isPrimary && event.button === 0 && isBackdrop(event);
});
dialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  dismissDialog();
});
dialog.addEventListener('click', (event) => {
  if ('closing' in dialog.dataset) return;
  if (backdropPressed && isBackdrop(event)) {
    backdropPressed = false;
    dismissDialog();
    return;
  }
  const button = event.target.closest('[data-action]');
  if (button) actions[button.dataset.action](button);
});

let swipe;
let swipedCard;

function showTrash(row, open) {
  row.classList.toggle('is-open', open);
  row.classList.remove('is-dragging');
  row.style.removeProperty('--swipe-offset');
}

screen.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  swipedCard = null;
  swipe = undefined;
  const card = event.target.closest('.lesson-card');
  if (!card) return;
  const row = card.closest('.lesson-swipe');
  const pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, card };
  if (!row || !removalAction(getLesson(card.dataset.key))) {
    swipe = pointer;
    return;
  }
  const previous = screen.querySelector('.lesson-swipe.is-open');
  if (previous && previous !== row) showTrash(previous, false);
  const gap = Number.parseFloat(getComputedStyle(row).getPropertyValue('--trash-gap'));
  const width = row.querySelector('.lesson-trash').offsetWidth + gap;
  const open = row.classList.contains('is-open');
  swipe = { ...pointer, row, width, open };
});

screen.addEventListener('pointermove', (event) => {
  if (!swipe || swipe.id !== event.pointerId) return;
  const dx = event.clientX - swipe.x;
  const dy = event.clientY - swipe.y;
  if (!swipe.row) {
    if (Math.abs(dx) >= 8 && Math.abs(dx) > Math.abs(dy)) swipe.ignored = true;
    return;
  }
  if (swipe.offset === undefined) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
    if (Math.abs(dx) <= Math.abs(dy) || (dx > 0 && !swipe.open)) { swipe = undefined; return; }
    swipe.card.setPointerCapture(event.pointerId);
    swipe.row.classList.add('is-dragging');
  }
  swipe.offset = Math.max(-swipe.width, Math.min(0, dx - (swipe.open ? swipe.width : 0)));
  swipe.row.style.setProperty('--swipe-offset', `${swipe.offset}px`);
});

function finishSwipe(event) {
  if (!swipe || swipe.id !== event.pointerId) return;
  if (swipe.offset !== undefined) {
    showTrash(swipe.row, event.type === 'pointercancel' ? swipe.open : swipe.offset < -swipe.width / 2);
  }
  if (swipe.offset !== undefined || swipe.ignored) swipedCard = swipe.card;
  swipe = undefined;
}

screen.addEventListener('pointerup', finishSwipe);
screen.addEventListener('pointercancel', finishSwipe);
screen.addEventListener('keydown', (event) => {
  const row = event.target.closest('.lesson-swipe');
  if (!row) return;
  if (event.key === 'ArrowLeft' && removalAction(getLesson(row.querySelector('.lesson-card').dataset.key))) {
    event.preventDefault();
    const previous = screen.querySelector('.lesson-swipe.is-open');
    if (previous && previous !== row) showTrash(previous, false);
    showTrash(row, true);
    row.querySelector('.lesson-trash').focus();
  } else if (['Escape', 'ArrowRight'].includes(event.key) && row.classList.contains('is-open')) {
    event.preventDefault();
    showTrash(row, false);
    row.querySelector('.lesson-card').focus();
  }
});

screen.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (swipedCard && button === swipedCard && event.detail > 0) {
    swipedCard = null;
    return;
  }
  const openRow = screen.querySelector('.lesson-swipe.is-open');
  if (openRow && !event.target.closest('.lesson-swipe, dialog')) showTrash(openRow, false);
  if (button) actions[button.dataset.action](button);
});

setInterval(() => {
  if (screen.hidden || document.hidden || !renderedAt || loading || loadFailed || dialog.open || swipe) return;
  const now = moscowTime();
  if (now.date === renderedAt.date && !weekLessons.some((lesson) => lesson.date === selected &&
      removalAction(lesson, renderedAt) !== removalAction(lesson, now))) return;
  if (screen.querySelector(':focus-visible')) return;
  render();
}, 15_000);
