// Типы оценок (категории): выбор типа перед выставлением балла
// и экран, где репетитор добавляет, переименовывает и удаляет типы.
import { $, h, api, haptic, toast, showError, confirmAction, plural } from './core.js';
import { show } from './screens.js';

let categories = []; // [{ id, name, emoji, kind, grades_count }] — кэш, обновляется loadCategories()

export async function loadCategories() {
  categories = await api('GET', '/categories');
  return categories;
}

// ---------- Выбор типа на карточке ученика ----------

// Последний выбранный тип помним в браузере: репетитор часто ставит подряд оценки одного типа
const LAST_KEY = 'gradeCategory';
function readLast() { try { return Number(localStorage.getItem(LAST_KEY)) || null; } catch { return null; } }
function saveLast(id) { try { localStorage.setItem(LAST_KEY, String(id)); } catch { /* не страшно */ } }

let selectedId = null;
export const selectedCategoryId = () => selectedId;

// По умолчанию — прошлый выбор, иначе первый тип, кроме «Домашнего задания»
// (оценки за ДЗ обычно ставит проверка задания)
function defaultCategoryId() {
  const last = readLast();
  if (categories.some((c) => c.id === last)) return last;
  return (categories.find((c) => c.kind !== 'homework') || categories[0])?.id ?? null;
}

export function renderCategoryChips() {
  if (!categories.some((c) => c.id === selectedId)) selectedId = defaultCategoryId();
  $('grade-categories').replaceChildren(
    ...categories.map((c) => h('button', {
      type: 'button',
      className: 'cat-chip',
      role: 'radio',
      ariaChecked: String(c.id === selectedId),
      textContent: `${c.emoji} ${c.name}`,
      onclick: () => { selectedId = c.id; saveLast(c.id); renderCategoryChips(); },
    })),
    h('button', { type: 'button', className: 'cat-chip cat-chip-add', textContent: '+ тип', onclick: () => showCategories() }),
  );
}

// ---------- Экран «Типы оценок» ----------

function renderCategoryList() {
  $('categories').replaceChildren(...categories.map((c) => h('li', {},
    h('button', {
      type: 'button', className: 'cat-emoji', textContent: c.emoji, ariaLabel: `Сменить эмодзи «${c.name}»`,
      onclick: () => editCategory(c, 'emoji'),
    }),
    h('div', { className: 'grow' },
      h('div', { className: 'name', textContent: c.name }),
      h('div', {
        className: 'sub',
        textContent: [
          c.grades_count ? `${c.grades_count} ${plural(c.grades_count, 'оценка', 'оценки', 'оценок')}` : 'оценок нет',
          c.kind === 'homework' ? 'ставится при проверке ДЗ' : null,
        ].filter(Boolean).join(' · '),
      }),
    ),
    h('button', { type: 'button', className: 'icon-btn', textContent: '✎', ariaLabel: `Переименовать «${c.name}»`, onclick: () => editCategory(c, 'name') }),
    // «Домашнее задание» удалить нельзя — его ставит проверка задания
    c.kind === 'homework' ? null : h('button', {
      type: 'button', className: 'icon-btn', textContent: '✕', ariaLabel: `Удалить «${c.name}»`, onclick: () => deleteCategory(c),
    }),
  )));
}

export async function showCategories({ push = true } = {}) {
  try {
    await loadCategories();
  } catch (err) {
    if (location.hash === '#schedule') return;
    showError(err);
    return;
  }
  if (location.hash === '#schedule') return;
  renderCategoryList();
  if (push) history.pushState({ ...history.state, view: 'categories' }, '', '#categories');
  show('screen-categories');
  window.scrollTo(0, 0);
}

// Переименовать (field = 'name') или сменить эмодзи (field = 'emoji')
async function editCategory(c, field) {
  const value = window.prompt(field === 'name' ? 'Новое название типа' : 'Новый эмодзи', c[field]);
  if (value === null || value.trim() === c[field]) return;
  try {
    await api('PATCH', `/categories/${c.id}`, { [field]: value });
    haptic();
    await showCategories({ push: false });
  } catch (err) {
    showError(err);
  }
}

async function deleteCategory(c) {
  const note = c.grades_count ? ` Оценки (${c.grades_count}) останутся, но без типа.` : '';
  if (!(await confirmAction(`Удалить тип «${c.name}»?${note}`))) return;
  try {
    await api('DELETE', `/categories/${c.id}`);
    haptic('warning');
    await showCategories({ push: false });
  } catch (err) {
    showError(err);
  }
}

$('category-form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('category-name').value.trim();
  if (!name) return $('category-name').focus();
  try {
    const created = await api('POST', '/categories', { name, emoji: $('category-emoji').value });
    $('category-name').value = '';
    $('category-emoji').value = '';
    document.activeElement.blur();
    haptic();
    toast(`Тип «${created.emoji} ${created.name}» добавлен`);
    await showCategories({ push: false });
  } catch (err) {
    showError(err);
  }
};

$('categories-back').onclick = () => {
  if (history.state?.view === 'categories') history.back();
  else show('screen-list');
};
$('open-categories').onclick = () => showCategories();
