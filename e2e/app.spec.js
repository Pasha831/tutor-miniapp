// E2E: сценарии пользователя в браузере (режим «вход по паролю»).
import { test, expect } from '@playwright/test';
import { E2E_PASSWORD } from '../playwright.config.js';

// Уникальное имя, чтобы тесты не мешали друг другу в общей базе
const uniq = (name) => `${name} ${Date.now().toString(36)}`;

async function login(page) {
  await page.goto('/');
  await page.getByPlaceholder('Пароль').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: 'Ученики' })).toBeVisible();
}

async function addStudent(page, name) {
  await page.getByPlaceholder('Имя нового ученика').fill(name);
  await page.getByRole('button', { name: 'Добавить' }).click();
  await expect(page.locator('#students li', { hasText: name })).toBeVisible();
}

test.describe('вход', () => {
  test('без входа сразу экран входа, а список учеников не мелькает', async ({ page }) => {
    // До загрузки страницы ставим наблюдателя: запомнит, если список хоть раз станет видимым.
    await page.addInitScript(() => {
      window.__listWasShown = false;
      new MutationObserver(() => {
        const list = document.getElementById('screen-list');
        if (list && !list.hidden) window.__listWasShown = true;
      }).observe(document, { attributes: true, subtree: true, attributeFilter: ['hidden'] });
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Журнал репетитора' })).toBeVisible();
    await expect(page.locator('#screen-list')).toBeHidden();
    expect(await page.evaluate(() => window.__listWasShown)).toBe(false);
  });

  test('неверный пароль — ошибка под полем, остаёмся на экране входа', async ({ page }) => {
    await page.goto('/');
    await page.getByPlaceholder('Пароль').fill('совсем не тот');
    await page.getByRole('button', { name: 'Войти' }).click();
    await expect(page.getByRole('alert')).toHaveText('Неверный пароль');
    await expect(page.locator('#screen-list')).toBeHidden();
  });

  test('после входа сессия переживает перезагрузку страницы', async ({ page }) => {
    await login(page);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Ученики' })).toBeVisible();
    await expect(page.locator('#screen-login')).toBeHidden();
  });

  test('«Выйти» возвращает на экран входа, и перезагрузка это не отменяет', async ({ page }) => {
    await login(page);
    page.once('dialog', (d) => d.accept()); // подтверждение «Выйти из журнала?»
    await page.getByRole('button', { name: 'Выйти' }).click();
    await expect(page.getByRole('heading', { name: 'Журнал репетитора' })).toBeVisible();
    await page.reload();
    await expect(page.locator('#screen-login')).toBeVisible();
  });
});

test.describe('ученики и оценки', () => {
  test.beforeEach(async ({ page }) => { await login(page); });

  test('добавить ученика, поставить оценку с комментарием, увидеть средний балл', async ({ page }) => {
    const name = uniq('Маша');
    await addStudent(page, name);

    await page.locator('#students li', { hasText: name }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await expect(page.locator('#no-grades')).toBeVisible();

    await page.getByPlaceholder('Комментарий (необязательно)').fill('Отлично решила задачу');
    await page.locator('#grade-buttons').getByRole('button', { name: '5' }).click();
    await expect(page.locator('#grades li')).toHaveCount(1);
    await expect(page.locator('#grades')).toContainText('Отлично решила задачу');
    await expect(page.locator('#student-stats')).toContainText('Средний балл 5.00');
    await expect(page.getByPlaceholder('Комментарий (необязательно)')).toHaveValue('');

    await page.getByRole('button', { name: '‹ Ученики' }).click();
    await expect(page.locator('#students li', { hasText: name })).toContainText('5.0');
  });

  test('удалить ученика — он пропадает из списка', async ({ page }) => {
    const name = uniq('Удаляемый');
    await addStudent(page, name);
    await page.locator('#students li', { hasText: name }).click();
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Удалить ученика' }).click();
    await expect(page.locator('#screen-list')).toBeVisible();
    await expect(page.locator('#students li', { hasText: name })).toHaveCount(0);
  });
});

test.describe('навигация назад', () => {
  test.beforeEach(async ({ page }) => { await login(page); });

  test('кнопка «‹ Ученики» возвращает к списку', async ({ page }) => {
    const name = uniq('Петя');
    await addStudent(page, name);
    await page.locator('#students li', { hasText: name }).click();
    await expect(page.locator('#screen-student')).toBeVisible();

    await page.getByRole('button', { name: '‹ Ученики' }).click();
    await expect(page.locator('#screen-list')).toBeVisible();
    await expect(page.locator('#screen-student')).toBeHidden();
  });

  test('кнопка «‹ Ученики» не прижата к верхнему краю (там размытие iOS)', async ({ page }) => {
    const name = uniq('Отступ');
    await addStudent(page, name);
    await page.locator('#students li', { hasText: name }).click();
    const box = await page.getByRole('button', { name: '‹ Ученики' }).boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(20);
  });

  test('«Назад» и «Вперёд» браузера (и свайп на iPhone) переключают экраны', async ({ page }) => {
    const name = uniq('Вася');
    await addStudent(page, name);
    await page.locator('#students li', { hasText: name }).click();
    await expect(page).toHaveURL(/#student-\d+$/);

    await page.goBack();
    await expect(page.locator('#screen-list')).toBeVisible();
    await expect(page).not.toHaveURL(/#student/);

    await page.goForward();
    await expect(page.getByRole('heading', { name })).toBeVisible();
  });

  test('при открытии второго ученика первый не мелькает', async ({ page }) => {
    const first = uniq('Первый');
    const second = uniq('Второй');
    await addStudent(page, first);
    await addStudent(page, second);

    await page.locator('#students li', { hasText: first }).click();
    await expect(page.getByRole('heading', { name: first })).toBeVisible();
    await page.getByRole('button', { name: '‹ Ученики' }).click();

    // Запоминаем каждое имя, которое было на видимой карточке ученика
    await page.evaluate(() => {
      window.__shownNames = [];
      new MutationObserver(() => {
        if (!document.getElementById('screen-student').hidden) {
          window.__shownNames.push(document.getElementById('student-name').textContent);
        }
      }).observe(document, { attributes: true, childList: true, subtree: true, characterData: true });
    });
    await page.locator('#students li', { hasText: second }).click();
    await expect(page.getByRole('heading', { name: second })).toBeVisible();
    expect(await page.evaluate(() => window.__shownNames)).not.toContain(first);
  });

  test('перезагрузка на карточке ученика открывает список', async ({ page }) => {
    const name = uniq('Перезагрузка');
    await addStudent(page, name);
    await page.locator('#students li', { hasText: name }).click();
    await expect(page).toHaveURL(/#student-/);
    await page.reload();
    await expect(page.locator('#screen-list')).toBeVisible();
    await expect(page).not.toHaveURL(/#student/);
  });
});
