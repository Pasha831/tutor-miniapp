import { test, expect } from '@playwright/test';
import { addStudentWithLogin, loginStudent, loginTutor, uniq } from './helpers.js';
import { monday, moscowTime, shiftDay } from '../public/js/schedule-dates.js';

test('панель видна репетитору, переключает вкладки и поддерживает историю', async ({ page, browser }) => {
  const nav = page.getByRole('navigation', { name: 'Разделы репетитора' });
  await page.goto('/');
  await expect(nav).toBeHidden();
  await loginTutor(page, { tab: 'schedule' });
  await expect(nav.getByRole('button').first()).toHaveText('Расписание');
  await expect(nav.getByRole('button', { name: 'Расписание' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.schedule-timezone')).toHaveText('Московское время');
  await expect(page.locator('.schedule-timezone svg')).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Расписание' })).toBeVisible();
  await nav.getByRole('button', { name: 'Журнал' }).click();
  const name = uniq('Маша ');
  const creds = await addStudentWithLogin(page, name, uniq('schedule'));
  await expect(nav).toHaveCSS('position', 'fixed');
  await expect(nav.getByRole('button', { name: 'Журнал' })).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('button', { name: 'Расписание' }).click();
  await expect(page.getByRole('heading', { name: 'Расписание' })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Расписание' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.calendar-day[aria-current="date"]')).toHaveCount(1);
  await page.goBack();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Расписание' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Расписание' })).toBeVisible();
  await nav.getByRole('button', { name: 'Журнал' }).click();
  await expect(page.getByRole('heading', { name: 'Журнал', exact: true })).toBeVisible();

  let releaseGrades;
  const pendingGrades = new Promise((resolve) => { releaseGrades = resolve; });
  await page.route('**/api/students/*/grades', async (route) => {
    await pendingGrades;
    await route.continue();
  }, { times: 1 });
  const grades = page.waitForResponse(/\/api\/students\/\d+\/grades$/);
  try {
    await page.locator('#students li').filter({ hasText: name }).click();
    await nav.getByRole('button', { name: 'Расписание' }).click();
  } finally { releaseGrades(); }
  await (await grades).finished();
  await expect(page).toHaveURL(/#schedule$/);
  await expect(page.getByRole('heading', { name: 'Расписание' })).toBeVisible();

  const context = await browser.newContext();
  try {
    const kid = await context.newPage();
    await loginStudent(kid, creds.login, creds.password);
    await expect(kid.locator('#screen-me')).toBeVisible();
    await kid.goto('/#schedule');
    await expect(kid.locator('#screen-me')).toBeVisible();
    await expect(kid.getByRole('navigation', { name: 'Разделы репетитора' })).toBeHidden();
  } finally { await context.close(); }
});

test('серия с разным временем, отмена свайпом и перенос одного урока', async ({ page, browserName }) => {
  await loginTutor(page);
  const name = uniq('Лёва ');
  const snapshot = await page.request.post('/api/students', { data: { name } });
  const { id } = await snapshot.json();
  const base = monday(shiftDay(moscowTime().date, 8));
  const old = monday(shiftDay(moscowTime().date, -7));
  const oldRes = await page.request.post('/api/schedule', { data: { student_id: id, date: old, start: '11:00', duration: 45 } });
  expect(oldRes.ok()).toBe(true);
  await page.getByRole('button', { name: 'Расписание', exact: true }).click();
  await page.getByRole('button', { name: 'Предыдущая неделя' }).click();
  await page.locator(`.calendar-day[data-date="${old}"]`).click();
  const previous = page.locator('.lesson-card').filter({ hasText: name });
  await expect(previous).toBeVisible();
  await expect(previous.locator('../..')).toHaveClass(/is-past/);
  await previous.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Отменить', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Удалить', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Закрыть' }).click();

  await page.getByRole('button', { name: 'Сегодня', exact: true }).click();
  await page.getByRole('button', { name: 'Занятие', exact: true }).click();
  await dialog.getByLabel('Ученик').selectOption(String(id));
  await dialog.getByLabel('Первое занятие').fill(base);
  const first = dialog.getByRole('group', { name: 'Начало' });
  await first.getByLabel('Часы').selectOption('16');
  await first.getByLabel('Минуты').selectOption('05');
  await dialog.getByRole('radio', { name: /900/ }).check();
  await expect(first.getByLabel('Минуты').locator('option')).toHaveCount(12);
  await dialog.getByRole('checkbox', { name: 'Каждую неделю' }).check();
  await expect(dialog.getByRole('checkbox', { name: 'Понедельник' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Четверг' }).check();
  const thursday = dialog.getByRole('group', { name: 'Время: Четверг' });
  await thursday.getByLabel('Часы').selectOption('18');
  await thursday.getByLabel('Минуты').selectOption('30');
  await dialog.getByRole('button', { name: 'Сохранить расписание' }).click();
  await expect(dialog).toBeHidden();
  const card = page.locator('.lesson-card').filter({ hasText: name });
  await expect(card).toContainText('Еженедельно');
  await expect(card).toContainText(/900\s*₽/);
  await expect(page.locator('.lesson-time')).toContainText('16:05');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await card.click();
  await expect(dialog).toHaveCSS('animation-name', 'lesson-dialog-enter');
  const edit = dialog.getByRole('button', { name: 'Изменить', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Отменить', exact: true });
  const editBounds = await edit.boundingBox();
  const cancelBounds = await cancel.boundingBox();
  expect(editBounds.width).toBeCloseTo(cancelBounds.width, 0);
  expect(editBounds.height).toBe(cancelBounds.height);
  expect(editBounds.height).toBe(40);
  await dialog.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
  const sheetBounds = await dialog.boundingBox();
  await page.touchscreen.tap(sheetBounds.x + 6, sheetBounds.y + 38);
  await expect(dialog).toBeVisible();
  await page.touchscreen.tap(20, 20);
  await expect(dialog).toHaveCSS('animation-name', 'lesson-dialog-exit');
  await expect(dialog).toBeHidden();
  await expect(card).toBeVisible();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await card.click();
  await expect(dialog).toHaveCSS('animation-name', 'none');
  await page.touchscreen.tap(20, 20);
  await expect(dialog).toBeHidden();
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  const bounds = await card.boundingBox();
  const x = Math.round(bounds.x + bounds.width * .7);
  const y = Math.round(bounds.y + bounds.height / 2);
  if (browserName === 'chromium') {
    const client = await page.context().newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (const delta of [15, 40, 85]) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - delta, y }] });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await client.detach();
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 85, y, { steps: 6 });
    await page.mouse.up();
  }
  const trash = page.getByRole('button', { name: /Отменить занятие:.*16:05/ });
  await expect(trash).toBeVisible();
  const revealed = await card.boundingBox();
  const trashBounds = await trash.boundingBox();
  expect(revealed.height).toBe(bounds.height);
  expect(trashBounds.height).toBe(bounds.height);
  expect(trashBounds.y).toBe(revealed.y);
  await expect(trash).toHaveCSS('border-top-left-radius', '12px');
  await expect(trash).toHaveCSS('border-bottom-left-radius', '12px');
  await expect.poll(async () => {
    const cardBounds = await card.boundingBox();
    return trashBounds.x - cardBounds.x - cardBounds.width;
  }).toBeCloseTo(6, 0);
  await trash.click();
  await expect(dialog.getByRole('heading', { name: 'Отменить занятие?' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Оставить' }).click();
  await expect(card).toBeVisible();
  await trash.click();
  await dialog.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByText('Занятие отменено', { exact: true })).toBeVisible();
  await page.locator(`.calendar-day[data-date="${shiftDay(base, 3)}"]`).click();
  await expect(page.locator('.lesson-time')).toContainText('18:30');
  await page.getByRole('button', { name: 'Следующая неделя' }).click();
  await page.locator(`.calendar-day[data-date="${shiftDay(base, 7)}"]`).click();
  await expect(page.locator('.lesson-time')).toContainText('16:05');

  await card.click();
  await dialog.getByRole('button', { name: 'Изменить', exact: true }).click();
  const movedDate = shiftDay(base, 10);
  await dialog.getByLabel('Дата', { exact: true }).fill(movedDate);
  const newTime = dialog.getByRole('group', { name: 'Начало' });
  await newTime.getByLabel('Часы').selectOption('18');
  await newTime.getByLabel('Минуты').selectOption('30');
  const save = dialog.getByRole('button', { name: 'Сохранить занятие' });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Это время занято');
  await newTime.getByLabel('Часы').selectOption('19');
  await newTime.getByLabel('Минуты').selectOption('45');
  await dialog.getByLabel('Заметка').fill('Однократный перенос');
  await expect(dialog.getByRole('radio', { name: /900/ })).toBeChecked();
  await dialog.getByRole('radio', { name: /1\s*100/ }).check();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.lesson-time').filter({ hasText: '19:45' })).toBeVisible();
  await expect(page.locator('.lesson-time').filter({ hasText: '18:30' })).toBeVisible();
  await card.last().click();
  await expect(dialog.getByText('Однократный перенос')).toBeVisible();
  await expect(dialog.locator('.lesson-detail-price')).toContainText(/1\s*100\s*₽/);
  await dialog.getByRole('button', { name: 'Закрыть' }).click();
  await page.locator(`.calendar-day[data-date="${shiftDay(base, 7)}"]`).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: 'Следующая неделя' }).click();
  await expect(page.locator('.lesson-time').filter({ hasText: '16:05' })).toBeVisible();
  await expect(card).toContainText(/900\s*₽/);
});

test('репетитор видит дневную сумму, удаление прошедшего урока пересчитывает её', async ({ page }) => {
  const date = shiftDay(moscowTime().date, -1);
  await page.clock.setFixedTime(new Date(`${date}T09:00:00Z`));
  await loginTutor(page);
  const name = uniq('Маша ');
  const roster = await page.request.post('/api/students', { data: { name } });
  const { id } = await roster.json();
  for (const [start, price] of [['09:00', 700], ['14:00', 1200], ['16:00', null]]) {
    const response = await page.request.post('/api/schedule', {
      data: { student_id: id, date, start, duration: 60, price },
    });
    expect(response.ok()).toBe(true);
  }
  await page.getByRole('button', { name: 'Расписание', exact: true }).click();
  const summary = page.locator('.agenda-summary');
  await expect(summary).toContainText('Осталось сегодня · 2 занятия');
  await expect(summary).toContainText(/Прибыль за сегодня · 1\s*900 рублей/);
  const pastRow = page.locator('.lesson-row').filter({ hasText: '09:00' });
  await expect(pastRow).toHaveClass(/is-past/);
  await pastRow.getByRole('button', { name: name.trim(), exact: false }).first().press('ArrowLeft');
  await pastRow.getByRole('button', { name: /Удалить занятие/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Удалить занятие?' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(pastRow).toHaveCount(0);
  await expect(summary).toContainText(/Прибыль за сегодня · 1\s*200 рублей/);
  await expect(summary).toContainText('Осталось сегодня · 2 занятия');
});
