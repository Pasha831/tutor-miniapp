// E2E: типы оценок — выбор типа при выставлении, управление типами, вид ученика.
import { test, expect } from '@playwright/test';
import { uniq, loginTutor, loginStudent, addStudentWithLogin } from './helpers.js';

const chip = (page, name) => page.locator('#grade-categories').getByRole('radio', { name: new RegExp(name) });
const grade = (page, value) => page.locator('#grade-buttons').getByRole('button', { name: String(value), exact: true });

test('репетитор выбирает тип и ставит балл; тип виден в истории и в средних; выбор запоминается', async ({ page }) => {
  await loginTutor(page);
  const name = uniq('Типы ');
  await addStudentWithLogin(page, name, uniq('types'));

  // Стартовые типы; по умолчанию выбран не «Домашнее задание»
  for (const t of ['Домашнее задание', 'Тест', 'Работа на уроке', 'Поведение']) await expect(chip(page, t)).toBeVisible();
  await expect(chip(page, 'Домашнее задание')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#grade-categories [aria-checked="true"]')).toHaveCount(1);

  await chip(page, 'Поведение').click();
  await expect(chip(page, 'Поведение')).toHaveAttribute('aria-checked', 'true');
  await grade(page, 5).click();
  await expect(page.locator('#grades li').first()).toContainText('🙂 Поведение');

  await chip(page, 'Тест').click();
  await grade(page, 3).click();
  await expect(page.locator('#grades li')).toHaveCount(2);
  await expect(page.locator('#student-cat-stats')).toContainText('🙂 Поведение · 5.0');
  await expect(page.locator('#student-cat-stats')).toContainText('🧪 Тест · 3.0');

  // После перезагрузки выбран последний использованный тип
  await page.reload();
  await page.locator('#students li', { hasText: name }).click();
  await expect(chip(page, 'Тест')).toHaveAttribute('aria-checked', 'true');
});

test('управление типами: добавить, переименовать, сменить эмодзи, удалить', async ({ page }) => {
  await loginTutor(page);
  await page.getByRole('button', { name: 'Типы оценок' }).click();
  await expect(page.getByRole('heading', { name: 'Типы оценок' })).toBeVisible();

  // «Домашнее задание» удалить нельзя — у него нет ✕
  const homework = page.locator('#categories li', { hasText: 'Домашнее задание' });
  await expect(homework).toContainText('ставится при проверке ДЗ');
  await expect(homework.getByRole('button', { name: /Удалить/ })).toHaveCount(0);

  const typeName = uniq('Олимпиада ');
  await page.getByLabel('Эмодзи', { exact: true }).fill('🏅');
  await page.getByLabel('Название', { exact: true }).fill(typeName);
  await page.getByRole('button', { name: 'Добавить' }).click();
  const row = page.locator('#categories li', { hasText: typeName });
  await expect(row).toContainText('🏅');
  await expect(row).toContainText('оценок нет');

  // Переименование и смена эмодзи — через системный запрос (prompt)
  page.once('dialog', (d) => d.accept(`${typeName} школьная`));
  await row.getByRole('button', { name: /Переименовать/ }).click();
  const renamed = page.locator('#categories li', { hasText: `${typeName} школьная` });
  await expect(renamed).toBeVisible();
  page.once('dialog', (d) => d.accept('🥇'));
  await renamed.getByRole('button', { name: /Сменить эмодзи/ }).click();
  await expect(renamed.locator('.cat-emoji')).toHaveText('🥇');

  // Дубль названия — понятная ошибка
  await page.getByLabel('Название', { exact: true }).fill('тест');
  await page.getByRole('button', { name: 'Добавить' }).click();
  await expect(page.locator('#toast')).toContainText('уже есть');

  page.once('dialog', (d) => d.accept());
  await renamed.getByRole('button', { name: /Удалить/ }).click();
  await expect(page.locator('#categories li', { hasText: typeName })).toHaveCount(0);
});

test('новый тип сразу доступен при выставлении; удалили тип — оценка осталась без типа', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await loginTutor(page);
  const typeName = uniq('Диктант ');
  await page.getByRole('button', { name: 'Типы оценок' }).click();
  await page.getByLabel('Название', { exact: true }).fill(typeName);
  await page.getByRole('button', { name: 'Добавить' }).click();
  await expect(page.locator('#categories li', { hasText: typeName })).toContainText('🏷️'); // эмодзи по умолчанию
  await page.getByRole('button', { name: '‹ Назад' }).click();

  await addStudentWithLogin(page, uniq('Диктант '), uniq('dict'));
  await chip(page, typeName).click();
  await grade(page, 4).click();
  await expect(page.locator('#grades li').first()).toContainText(typeName);

  // «+ тип» с карточки ученика → экран типов → «назад» возвращает на карточку
  await page.locator('#grade-categories').getByRole('button', { name: '+ тип' }).click();
  await expect(page.getByRole('heading', { name: 'Типы оценок' })).toBeVisible();
  await expect(page.locator('#categories li', { hasText: typeName })).toContainText('1 оценка');
  await page.locator('#categories li', { hasText: typeName }).getByRole('button', { name: /Удалить/ }).click();
  await expect(page.locator('#categories li', { hasText: typeName })).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('#screen-student')).toBeVisible();
  await expect(chip(page, typeName)).toHaveCount(0);
  await expect(page.locator('#grades li')).toHaveCount(1); // оценка на месте
  await expect(page.locator('#grades li').first()).not.toContainText(typeName);
});

test('ученик видит средние по типам и фильтрует историю', async ({ page, browser }) => {
  await loginTutor(page);
  const creds = await addStudentWithLogin(page, uniq('Ученица '), uniq('bytype'));
  for (const [type, value] of [['Тест', 5], ['Тест', 3], ['Поведение', 5]]) {
    await chip(page, type).click();
    await grade(page, value).click();
    await expect(page.locator('#toast')).toContainText(`Оценка ${value}`);
  }
  await expect(page.locator('#grades li')).toHaveCount(3);

  const ctx = await browser.newContext();
  const kid = await ctx.newPage();
  await loginStudent(kid, creds.login, creds.password);
  await kid.locator('#tile-grades').click();

  const testCard = kid.locator('.cat-card', { hasText: 'Тест' });
  await expect(testCard).toContainText('2 оценки');
  await expect(testCard.locator('.badge')).toHaveText('4.0');
  await expect(kid.locator('.cat-card', { hasText: 'Поведение' }).locator('.badge')).toHaveText('5.0');

  // Порядок карточек — как у типов репетитора (Тест раньше Поведения), а не по алфавиту
  await expect(kid.locator('.cat-card-name')).toHaveText(['Тест', 'Поведение']);
  // Название типа видно целиком, не обрезано
  expect(await kid.locator('.cat-card-name').first().evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  await testCard.click();
  await expect(testCard).toHaveAttribute('aria-pressed', 'true');
  await expect(kid.locator('#me-history-title')).toHaveText('История · 🧪 Тест');
  await expect(kid.locator('#me-grades li')).toHaveCount(2);
  await kid.getByRole('button', { name: 'Все оценки' }).click();
  await expect(kid.locator('#me-grades li')).toHaveCount(3);
  await expect(kid.locator('#me-history-title')).toHaveText('История');
  await ctx.close();
});
