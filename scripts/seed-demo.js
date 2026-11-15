// Демо-ученики с логинами и оценками — посмотреть, как журнал выглядит от лица ученика.
//
//   локально:     node scripts/seed-demo.js
//   на сервере:   docker compose exec app node scripts/seed-demo.js
//   новые пароли: ... seed-demo.js --reset
//
// Ученики создаются у репетитора с id=1 (так устроен режим входа по паролю).
// Уже существующих (по логину) не трогает; с --reset выдаёт им новые пароли.
// Пароли печатаются один раз: в базе хранятся только хеши.
import * as db from '../db.js';
import { hashPassword, generatePassword } from '../session.js';

const TUTOR_ID = 1;
const RESET = process.argv.includes('--reset');

// Оценки: [значение, комментарий, сколько дней назад]
const DEMO = [
  { name: 'Маша Иванова', login: 'masha', grades: [
    [5, 'Отлично решила уравнения', 20], [4, 'Небольшая ошибка в знаке', 13],
    [5, 'Сочинение на отлично', 6], [5, null, 1],
  ] },
  { name: 'Петя Смирнов', login: 'petya', grades: [
    [3, 'Не выучил формулы', 18], [4, null, 11], [2, 'Домашка не сделана', 7], [4, 'Стало лучше!', 2],
  ] },
  { name: 'Аня Козлова', login: 'anya', grades: [
    [5, 'Олимпиадная задача — решена', 15], [5, null, 8], [5, 'Без единой ошибки', 3],
  ] },
  { name: 'Дима Орлов', login: 'dima', grades: [
    [2, 'Пропустил тему', 16], [3, null, 9], [3, 'Нужно повторить дроби', 4],
  ] },
];

// "YYYY-MM-DD HH:MM:SS" в UTC — так SQLite хранит datetime('now')
const daysAgo = (days) => new Date(Date.now() - days * 86400e3).toISOString().slice(0, 19).replace('T', ' ');

const rows = [];
for (const kid of DEMO) {
  const existing = db.findStudentByLogin(kid.login);
  if (existing && !RESET) {
    rows.push([kid.name, kid.login, null]);
    continue;
  }
  const id = existing?.id ?? db.addStudent(TUTOR_ID, kid.name).id;
  if (!existing) {
    for (const [value, comment, ago] of kid.grades) db.addGrade(id, value, comment, daysAgo(ago));
  }
  const password = generatePassword();
  const result = db.setStudentAccess(id, TUTOR_ID, kid.login, hashPassword(password));
  rows.push([kid.name, kid.login, result === 'ok' ? password : `(ошибка: ${result})`]);
}

console.log('Демо-ученики:');
for (const [name, login, password] of rows) {
  const tail = password ? `пароль: ${password}` : 'уже есть, пароль прежний (--reset — выдать новый)';
  console.log(`  ${name.padEnd(14)}  логин: ${login.padEnd(6)}  ${tail}`);
}
