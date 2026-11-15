// Ядро: Telegram, поиск элементов, запросы к API, сообщения, форматирование.
// Этот модуль ничего не импортирует — от него зависят все остальные.

export const tg = window.Telegram?.WebApp;
export const inTelegram = Boolean(tg?.initData);

// Нативные функции (кнопка "Назад", вибрация) трогаем только внутри Telegram:
// в обычном браузере SDK считает их неподдерживаемыми.
export const native = inTelegram ? tg : null;

if (native) {
  native.ready();   // сообщаем Telegram, что приложение загрузилось (убирает лоадер)
  native.expand();  // раскрываем на всю высоту
}

export const $ = (id) => document.getElementById(id);

// ---------- Помощники ----------

// Что делать, когда сервер ответил «нужно войти». Обработчик регистрирует login.js:
// так core.js ни от кого не зависит (иначе модули импортировали бы друг друга по кругу).
let loginRequiredHandler = () => {};
export function onLoginRequired(fn) { loginRequiredHandler = fn; }

// Ошибка «нужно войти»: экран входа уже показан, всплывашка с ошибкой не нужна.
export class LoginRequired extends Error {}

// Внутри Telegram каждый запрос подписываем initData — по ней сервер узнаёт репетитора.
// В браузере заголовок не шлём: там вход по паролю, и браузер сам прикладывает cookie сессии.
export async function api(method, url, body) {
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
    loginRequiredHandler();
    throw new LoginRequired();
  }
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

// Создание DOM-элемента. Текст ставим через textContent —
// так имя вроде "<script>" не превратится в HTML (защита от XSS).
export function h(tag, { dataset, ...props } = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  // dataset — только для чтения, поэтому data-атрибуты копируем по одному
  if (dataset) Object.assign(el.dataset, dataset);
  for (const c of children) if (c != null) el.append(c);
  return el;
}

export function badge(value, text = value) {
  return h('span', { className: 'badge', textContent: text, dataset: { g: Math.round(value) || '' } });
}

export function haptic(type = 'success') {
  native?.HapticFeedback?.notificationOccurred(type);
}

let toastTimer;
export function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2500);
}

export function showError(err) {
  if (err instanceof LoginRequired) return;
  haptic('error');
  toast(err.message);
}

// Подтверждение: в Telegram — нативный диалог, в браузере — обычный confirm.
export function confirmAction(text) {
  return new Promise((resolve) => {
    if (native?.showConfirm) native.showConfirm(text, resolve);
    else resolve(window.confirm(text));
  });
}

export function formatDate(sqliteUtc) {
  // SQLite хранит "YYYY-MM-DD HH:MM:SS" в UTC
  return new Date(sqliteUtc.replace(' ', 'T') + 'Z')
    .toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export const snippet = (text, n = 60) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

// Подпись к оценке за домашнее задание: за какое именно
export const homeworkLabel = (g) => (g.assignment_id
  ? h('div', { className: 'sub hw', textContent: `📎 Задание: ${snippet(g.assignment_text, 50)}` })
  : null);

// Тип оценки + дата: «🧪 Тест · 15 нояб., 23:16»
export const gradeMeta = (g) => h('div', {
  className: 'sub',
  textContent: [g.category_name ? `${g.category_emoji} ${g.category_name}` : null, formatDate(g.created_at)]
    .filter(Boolean).join(' · '),
});

// Средний балл и количество по каждому типу (оценки без типа — «Без типа», в конце).
// Порядок — как у типов в списке репетитора (category_position приходит с оценкой).
export function statsByCategory(grades) {
  const groups = new Map();
  for (const g of grades) {
    const key = g.category_id ?? 'none';
    if (!groups.has(key)) {
      groups.set(key, {
        id: g.category_id ?? null, name: g.category_name || 'Без типа', emoji: g.category_emoji || '🏷️',
        position: g.category_position ?? Infinity, values: [],
      });
    }
    groups.get(key).values.push(g.value);
  }
  return [...groups.values()]
    .map((c) => ({ ...c, count: c.values.length, avg: c.values.reduce((s, v) => s + v, 0) / c.values.length }))
    .sort((a, b) => a.position - b.position);
}
