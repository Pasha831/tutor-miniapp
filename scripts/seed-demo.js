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

// Оценки: [значение, комментарий, сколько дней назад, тип оценки]
const DEMO = [
  { name: 'Маша Иванова', login: 'masha', grades: [
    [5, 'Отлично решила уравнения', 20, 'Тест'], [4, 'Небольшая ошибка в знаке', 13, 'Работа на уроке'],
    [5, 'Сочинение на отлично', 6, 'Домашнее задание'], [5, null, 1, 'Поведение'],
  ] },
  { name: 'Петя Смирнов', login: 'petya', grades: [
    [3, 'Не выучил формулы', 18, 'Тест'], [4, null, 11, 'Работа на уроке'],
    [2, 'Домашка не сделана', 7, 'Домашнее задание'], [4, 'Стало лучше!', 2, 'Поведение'],
  ] },
  { name: 'Аня Козлова', login: 'anya', grades: [
    [5, 'Олимпиадная задача — решена', 15, 'Тест'], [5, null, 8, 'Домашнее задание'],
    [5, 'Без единой ошибки', 3, 'Работа на уроке'],
  ] },
  { name: 'Дима Орлов', login: 'dima', grades: [
    [2, 'Пропустил тему', 16, 'Работа на уроке'], [3, null, 9, 'Домашнее задание'],
    [3, 'Нужно повторить дроби', 4, 'Тест'],
  ] },
];

// "YYYY-MM-DD HH:MM:SS" в UTC — так SQLite хранит datetime('now')
const daysAgo = (days) => new Date(Date.now() - days * 86400e3).toISOString().slice(0, 19).replace('T', ' ');

// Типы оценок по названию → id (стартовый набор создаётся сам)
const categoryId = Object.fromEntries(db.listCategories(TUTOR_ID).map((c) => [c.name, c.id]));

const rows = [];
for (const kid of DEMO) {
  const existing = db.findStudentByLogin(kid.login);
  // Ученик создан раньше, когда типов оценок ещё не было, — проставляем типы его демо-оценкам
  if (existing) {
    const old = db.listGrades(existing.id).filter((g) => g.category_id === null);
    for (const [value, comment, , category] of kid.grades) {
      const g = old.find((x) => x.value === value && x.comment === comment && !x.tagged);
      if (g) { g.tagged = true; db.setGradeCategory(g.id, categoryId[category]); }
    }
  }
  if (existing && !RESET) {
    rows.push([kid.name, kid.login, null]);
    continue;
  }
  const id = existing?.id ?? db.addStudent(TUTOR_ID, kid.name).id;
  if (!existing) {
    for (const [value, comment, ago, category] of kid.grades) {
      db.addGrade(id, value, comment, daysAgo(ago), categoryId[category]);
    }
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
