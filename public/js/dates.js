// Сроки заданий и статус задания «таблеткой».

import { h } from './core.js';

// Сегодняшняя дата в часовом поясе пользователя: "YYYY-MM-DD"
export function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDaysYmd(ymd, days) {
  const d = new Date(`${ymd}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const daysUntil = (ymd) => Math.round((new Date(`${ymd}T12:00:00`) - new Date(`${todayYmd()}T12:00:00`)) / 86400e3);
export const shortDay = (ymd) => new Date(`${ymd}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });

// «сегодня», «завтра», «до 20 нояб.» или «просрочено»
export function dueText(ymd) {
  const d = daysUntil(ymd);
  if (d < 0) return `просрочено · было до ${shortDay(ymd)}`;
  if (d === 0) return 'сдать сегодня';
  if (d === 1) return 'сдать завтра';
  return `до ${shortDay(ymd)}`;
}

// Статус задания «таблеткой». forStudent — формулировки для ученика.
export function statusChip(a, forStudent) {
  if (a.status === 'reviewed') return h('span', { className: 'chip chip-ok', textContent: `Проверено${a.grade ? ` · ${a.grade}` : ''}` });
  if (a.status === 'submitted') {
    return h('span', { className: 'chip chip-accent', textContent: forStudent ? 'Ждёт проверки' : 'Сдано — проверить' });
  }
  const overdue = daysUntil(a.due_date) < 0;
  return h('span', { className: `chip${overdue ? ' chip-danger' : ''}`, textContent: dueText(a.due_date) });
}
