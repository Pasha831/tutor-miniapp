// E2E: доступ ученика — выдача логина и пароля репетитором и вход от лица ученика.
import { test, expect } from '@playwright/test';
import { E2E_PASSWORD } from '../playwright.config.js';

const uniq = (prefix) => `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

async function loginTutor(page) {
  await page.goto('/');
  await page.getByPlaceholder('Пароль').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: 'Ученики' })).toBeVisible();
}

async function loginStudent(page, login, password) {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Ученик' }).click();
  await page.getByPlaceholder('Логин', { exact: true }).fill(login);
  await page.getByPlaceholder('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
}

// Репетитор добавляет ученика с логином; возвращает показанные логин и пароль.
async function addStudentWithLogin(page, name, login) {
  await page.getByPlaceholder('Имя нового ученика').fill(name);
  await page.getByPlaceholder('Логин (необязательно)').fill(login);
  await page.getByRole('button', { name: 'Добавить' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.locator('#credentials')).toBeVisible();
  return {
    login: await page.locator('#cred-login').textContent(),
    password: await page.locator('#cred-password').textContent(),
  };
}

test('переключатель «Репетитор / Ученик» показывает поле логина только ученику', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByPlaceholder('Логин', { exact: true })).toBeHidden();
  await page.getByRole('tab', { name: 'Ученик' }).click();
  await expect(page.getByPlaceholder('Логин', { exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Ученик' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Репетитор' })).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByText('Логин и пароль выдаёт репетитор')).toBeVisible();
  await page.getByRole('tab', { name: 'Репетитор' }).click();
  await expect(page.getByPlaceholder('Логин', { exact: true })).toBeHidden();
});

test('неверный логин ученика — понятная ошибка', async ({ page }) => {
  await loginStudent(page, 'nobody-here', 'whatever');
  await expect(page.getByRole('alert')).toHaveText('Неверный логин или пароль');
});

test('репетитор выдаёт доступ, ученик входит и видит свои оценки', async ({ page, browser }) => {
  await loginTutor(page);
  const name = uniq('Ученица ');
  const creds = await addStudentWithLogin(page, name, uniq('kid'));
  expect(creds.password).toMatch(/^\w{10}$/);
  await expect(page.locator('#access-login')).toHaveText(creds.login);
  await expect(page.locator('#access-form')).toBeHidden(); // форма «Выдать» не нужна, логин уже есть

  // Ставим оценку с комментарием — потом ученик должен её увидеть
  await page.getByPlaceholder('Комментарий (необязательно)').fill('Хорошая работа');
  await page.locator('#grade-buttons').getByRole('button', { name: '4' }).click();
  await expect(page.locator('#grades li')).toHaveCount(1);
  await expect(page.locator('#credentials')).toBeHidden(); // пароль показывается один раз

  // Ученик — в отдельном браузерном контексте (свои cookie, как другое устройство)
  const studentContext = await browser.newContext();
  const kid = await studentContext.newPage();
  await loginStudent(kid, creds.login, creds.password);

  // Главная: приветствие по имени, цитата, плитки со сводкой
  await expect(kid.getByRole('heading', { name: 'Привет, Ученица 👋' })).toBeVisible();
  await expect(kid.locator('#me-quote-text')).not.toBeEmpty();
  await expect(kid.locator('#tile-grades')).toContainText('Средний балл: 4.0');
  await expect(kid.locator('#tile-grades')).toContainText('1 оценка');
  await expect(kid.locator('#tile-grades')).toContainText('Последняя: 4');
  await expect(kid.locator('#tile-tasks')).toContainText('Заданий пока нет');
  await expect(kid.locator('#tile-grades')).toContainText('Все оценки ›');
  // Ни оценок поставить, ни учеников увидеть ученик не может
  await expect(kid.locator('#grade-buttons')).toBeHidden();
  await expect(kid.locator('#screen-list')).toBeHidden();

  // Плитка «Оценки» → все оценки
  await kid.locator('#tile-grades').click();
  await expect(kid.getByRole('heading', { name: 'Мои оценки' })).toBeVisible();
  await expect(kid.locator('#me-avg')).toHaveText('4.0');
  // Кружок среднего балла окрашен по оценке, а не серым «нет оценок»
  const [avgColor, hintColor] = await kid.evaluate(() => [
    getComputedStyle(document.getElementById('me-avg')).color,
    getComputedStyle(document.getElementById('me-count')).color,
  ]);
  expect(avgColor).not.toBe(hintColor);
  await expect(kid.locator('#me-grades li')).toHaveCount(1);
  await expect(kid.locator('#me-grades')).toContainText('Хорошая работа');

  // Назад на главную — кнопкой и кнопкой «Назад» браузера (свайпом на iPhone)
  await kid.getByRole('button', { name: '‹ Главная' }).click();
  await expect(kid.getByRole('heading', { name: 'Привет, Ученица 👋' })).toBeVisible();
  await kid.locator('#tile-grades').click();
  await expect(kid.getByRole('heading', { name: 'Мои оценки' })).toBeVisible();
  await kid.goBack();
  await expect(kid.getByRole('heading', { name: 'Привет, Ученица 👋' })).toBeVisible();

  // Сессия ученика переживает перезагрузку, «Выйти» возвращает на вход
  await kid.reload();
  await expect(kid.getByRole('heading', { name: 'Привет, Ученица 👋' })).toBeVisible();
  kid.once('dialog', (d) => d.accept());
  await kid.getByRole('button', { name: 'Выйти' }).click();
  await expect(kid.locator('#screen-login')).toBeVisible();
  await studentContext.close();
});

test('новый пароль: старый перестаёт подходить, новый работает', async ({ page, browser }) => {
  await loginTutor(page);
  const first = await addStudentWithLogin(page, uniq('Сброс '), uniq('reset'));

  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Новый пароль' }).click();
  await expect(page.locator('#cred-password')).not.toHaveText(first.password);
  const second = await page.locator('#cred-password').textContent();

  const ctx = await browser.newContext();
  const kid = await ctx.newPage();
  await loginStudent(kid, first.login, first.password);
  await expect(kid.getByRole('alert')).toHaveText('Неверный логин или пароль');
  await kid.getByPlaceholder('Пароль').fill(second);
  await kid.getByRole('button', { name: 'Войти' }).click();
  await expect(kid.getByRole('heading', { name: /^Привет, Сброс/ })).toBeVisible();
  await ctx.close();
});

test('доступ можно выдать позже на карточке ученика', async ({ page }) => {
  await loginTutor(page);
  const name = uniq('Без логина ');
  await page.getByPlaceholder('Имя нового ученика').fill(name);
  await page.getByRole('button', { name: 'Добавить' }).click();
  await page.locator('#students li', { hasText: name }).click();
  await expect(page.locator('#credentials')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Новый пароль' })).toBeHidden();

  const login = uniq('later');
  await page.getByPlaceholder('Логин для ученика').fill(login);
  await page.getByRole('button', { name: 'Выдать' }).click();
  await expect(page.locator('#cred-login')).toHaveText(login);
  await expect(page.locator('#access-login')).toHaveText(login);
  await expect(page.locator('#access-form')).toBeHidden();

  // В списке учеников видно, у кого есть вход
  await page.getByRole('button', { name: '‹ Ученики' }).click();
  await expect(page.locator('#students li', { hasText: name })).toContainText(`🔑 ${login}`);
});

test('при каждом новом входе ученик видит другую цитату', async ({ page }) => {
  await loginTutor(page);
  const creds = await addStudentWithLogin(page, uniq('Цитаты '), uniq('quotes'));
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '‹ Ученики' }).click();
  await page.getByRole('button', { name: 'Выйти' }).click();

  const seen = [];
  for (let i = 0; i < 3; i++) {
    await loginStudent(page, creds.login, creds.password);
    await expect(page.locator('#me-quote-text')).not.toBeEmpty();
    seen.push(await page.locator('#me-quote-text').textContent());
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Выйти' }).click();
    await expect(page.locator('#screen-login')).toBeVisible();
  }
  expect(seen[1]).not.toBe(seen[0]);
  expect(seen[2]).not.toBe(seen[1]);
});

test('ученик без оценок: на плитке «Оценок пока нет», на экране оценок — прочерк', async ({ page, browser }) => {
  await loginTutor(page);
  const creds = await addStudentWithLogin(page, uniq('Новичок '), uniq('newbie'));
  const ctx = await browser.newContext();
  const kid = await ctx.newPage();
  await loginStudent(kid, creds.login, creds.password);
  await expect(kid.locator('#tile-grades')).toContainText('Оценок пока нет');
  await kid.locator('#tile-grades').click();
  await expect(kid.locator('#me-avg')).toHaveText('—');
  await expect(kid.locator('#me-empty')).toBeVisible();
  await ctx.close();
});

