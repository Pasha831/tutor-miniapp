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
    await expect(page.getByRole('heading', { name: 'Журнал', exact: true })).toBeVisible();
  }
}

export async function loginStudent(page, login, password) {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Ученик' }).click();
  await page.getByPlaceholder('Логин', { exact: true }).fill(login);
  await page.getByPlaceholder('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
}

export async function addStudent(page, name) {
  const [first, ...last] = name.split(' ');
  await page.getByRole('button', { name: 'Добавить ученика' }).click();
  const sheet = page.getByRole('dialog', { name: 'Добавить ученика' });
  await sheet.getByLabel('Имя', { exact: true }).fill(first);
  await sheet.getByLabel('Фамилия', { exact: true }).fill(last.join(' '));
  await sheet.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

// Доступ выдаётся из карточки, пароль показывается после выдачи.
export async function addStudentWithLogin(page, name, login) {
  await addStudent(page, name);
  await page.getByPlaceholder('Логин для ученика').fill(login);
  await page.getByRole('button', { name: 'Выдать' }).click();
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
