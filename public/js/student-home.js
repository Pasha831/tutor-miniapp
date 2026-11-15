// Ученик: главная (приветствие, цитата, плитки) и экран «Мои оценки».

import { $, h, api, badge, showError, formatDate, plural, LoginRequired, homeworkLabel } from './core.js';
import { show } from './screens.js';
import { dueText } from './dates.js';
import { setupPushCard } from './push.js';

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
// После выхода следующий вход покажет новую цитату
export function resetQuote() { quoteShown = false; }
export async function showMe() {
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
export async function showMyGrades({ push = true } = {}) {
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
