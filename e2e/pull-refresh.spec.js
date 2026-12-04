import { test, expect } from '@playwright/test';
import { addStudentWithLogin, loginStudent, loginTutor, uniq } from './helpers.js';

async function pull(page, screen, distance, end = 'touchend') {
  await page.locator(screen).evaluate((target, { distance, end }) => {
    const send = (type, y) => {
      const touch = { identifier: 1, clientX: 150, clientY: y };
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        touches: { value: ['touchstart', 'touchmove'].includes(type) ? [touch] : [] },
        changedTouches: { value: [touch] },
      });
      target.dispatchEvent(event);
    };
    send('touchstart', 100);
    send('touchmove', 100 + distance);
    if (end) send(end, 100 + distance);
  }, { distance, end });
}

test('жест обновляет главные экраны и не срабатывает внутри формы добавления', async ({ page, browser }) => {
  await loginTutor(page);
  await page.getByRole('button', { name: 'Добавить ученика' }).click();
  const draft = page.getByLabel('Имя', { exact: true });
  await draft.fill('Черновик имени');
  await draft.blur();
  await expect(page.locator('html')).toHaveCSS('overscroll-behavior-y', 'none');

  const indicator = page.locator('#pull-refresh');
  await pull(page, '#journal-add-sheet', 100);
  await expect(indicator).toBeHidden();
  await expect(draft).toHaveValue('Черновик имени');
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await pull(page, '#screen-list', 40, null);
  await expect(indicator).toHaveAttribute('data-phase', 'pulling');
  await expect(indicator.locator('.pull-arrow')).toBeVisible();
  await expect(page.getByRole('status')).toBeEmpty();
  await page.locator('#screen-list').dispatchEvent('touchcancel');
  await expect(indicator).toBeHidden();
  await page.route('**/api/students', async (route) => {
    await expect(indicator).toHaveAttribute('data-phase', 'refreshing');
    await expect(indicator.locator('.pull-spinner')).toBeVisible();
    await expect(indicator.locator('.pull-arrow')).toBeHidden();
    await route.continue();
  }, { times: 1 });
  const [tutorRefresh] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/api/students')),
    pull(page, '#screen-list', 100),
  ]);
  expect(tutorRefresh.ok()).toBe(true);
  await expect(indicator).toBeHidden();
  await expect(page.getByRole('status')).toBeEmpty();

  const name = uniq('Маша ');
  const creds = await addStudentWithLogin(page, name, uniq('kid'));
  const studentContext = await browser.newContext();
  try {
    const kid = await studentContext.newPage();
    await loginStudent(kid, creds.login, creds.password);
    await expect(kid.locator('#tile-tasks')).toContainText('Заданий пока нет');
    await page.getByRole('button', { name: '+ Новое' }).click();
    await page.getByPlaceholder(/Что сделать/).fill('Решить два уравнения');
    await page.getByRole('button', { name: 'Задать' }).click();
    await expect(page.getByText('Решить два уравнения')).toBeVisible();

    await pull(kid, '#screen-me', 100);
    await expect(kid.locator('#tile-tasks')).toContainText('1 активное');
    await expect(kid.locator('#pull-refresh')).toBeHidden();
  } finally {
    await studentContext.close();
  }
});
