// Общие шаги для E2E-тестов.
import { expect } from '@playwright/test';
import { E2E_PASSWORD } from '../playwright.config.js';

export const uniq = (prefix) => `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

export async function loginTutor(page, { tab = 'journal' } = {}) {
  await page.goto('/');
  await page.getByPlaceholder('Пароль').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('heading', { name: 'Расписание', exact: true })).toBeVisible();
  if (tab === 'journal') {
    await page.getByRole('button', { name: 'Журнал', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Ученики' })).toBeVisible();
  }
}

export async function loginStudent(page, login, password) {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Ученик' }).click();
  await page.getByPlaceholder('Логин', { exact: true }).fill(login);
  await page.getByPlaceholder('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
}

// Репетитор добавляет ученика с логином; возвращает показанные логин и пароль.
export async function addStudentWithLogin(page, name, login) {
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

// Картинка PNG для загрузки (1×1) — как будто выбрали фото в галерее
export const PNG_FILE = {
  name: 'photo.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
};
