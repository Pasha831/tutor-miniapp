// E2E: плавные переходы между экранами.
import { test, expect } from '@playwright/test';
import { uniq, loginTutor, addStudentWithLogin } from './helpers.js';

// Какая анимация сейчас у экрана: имя CSS-анимации ('none' — без анимации)
const animationOf = (page, id) => page.locator(`#${id}`).evaluate((el) => getComputedStyle(el).animationName);

test('вглубь — справа, назад — слева, выход — проявление', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await loginTutor(page);
  const name = uniq('Переход ');
  await addStudentWithLogin(page, name, uniq('anim')); // открывает карточку ученика
  await page.getByRole('button', { name: '‹ Ученики' }).click();
  await expect(page.locator('#screen-list')).toBeVisible(); // класс мог остаться с прошлого показа
  await expect(page.locator('#screen-list')).toHaveClass(/enter-back/);
  expect(await animationOf(page, 'screen-list')).toBe('enter-back');

  await page.locator('#students li', { hasText: name }).click();
  await expect(page.locator('#screen-student')).toBeVisible(); // класс мог остаться с прошлого показа
  await expect(page.locator('#screen-student')).toHaveClass(/enter-forward/);
  expect(await animationOf(page, 'screen-student')).toBe('enter-forward');

  await page.goBack(); // кнопка «Назад» браузера — тоже «назад»
  await expect(page.locator('#screen-list')).toBeVisible(); // класс мог остаться с прошлого показа
  await expect(page.locator('#screen-list')).toHaveClass(/enter-back/);

  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.locator('#screen-login')).toBeVisible(); // класс мог остаться с прошлого показа
  await expect(page.locator('#screen-login')).toHaveClass(/enter-fade/);
});

test('перерисовка того же экрана (поставили оценку) — без анимации', async ({ page }) => {
  await loginTutor(page);
  await addStudentWithLogin(page, uniq('Без анимации '), uniq('noanim'));
  await page.locator('#screen-student').evaluate((el) => el.classList.remove('enter-forward'));
  await page.locator('#grade-buttons').getByRole('button', { name: '5' }).click();
  await expect(page.locator('#grades li')).toHaveCount(1);
  await expect(page.locator('#screen-student')).not.toHaveClass(/enter-/);
});

test('«Уменьшение движения» в системе — переходы без анимации', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loginTutor(page);
  const name = uniq('Тихо ');
  await addStudentWithLogin(page, name, uniq('calm'));
  await page.getByRole('button', { name: '‹ Ученики' }).click();
  await expect(page.locator('#screen-list')).toBeVisible();
  await expect(page.locator('#screen-list')).not.toHaveClass(/enter-/);
  expect(await animationOf(page, 'screen-list')).toBe('none');
});

test('во время перехода страница ни в один кадр не шире экрана', async ({ page }) => {
  await loginTutor(page);
  const name = uniq('Ширина ');
  await addStudentWithLogin(page, name, uniq('wide'));
  await page.getByRole('button', { name: '‹ Ученики' }).click();
  // Каждый кадр, пока экран едет, замеряем, не стала ли страница шире окна
  await page.evaluate(() => {
    window.__maxOverflow = 0;
    const until = performance.now() + 600;
    const tick = () => {
      const d = document.documentElement;
      window.__maxOverflow = Math.max(window.__maxOverflow, d.scrollWidth - d.clientWidth);
      if (performance.now() < until) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.locator('#students li', { hasText: name }).click();
  await expect(page.locator('#screen-student')).toBeVisible();
  await page.waitForTimeout(600);
  const overflow = await page.evaluate(() => window.__maxOverflow);
  expect(overflow).toBeLessThanOrEqual(0);
});
