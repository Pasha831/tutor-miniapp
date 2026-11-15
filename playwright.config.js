// E2E-тесты в настоящем браузере: npm run test:e2e
// Playwright сам запускает server.js (webServer ниже) с пустой временной базой
// и известным паролем, прогоняет тесты из e2e/ и останавливает сервер.
import { defineConfig, devices } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';
import { hashPassword } from './session.js';

export const E2E_PASSWORD = 'e2e-пароль';
const PORT = 3199;
const DB_PATH = path.join(os.tmpdir(), `tutor-e2e-${process.pid}.db`);

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,         // база общая, а лимит попыток входа считается по IP
  workers: 1,
  forbidOnly: Boolean(process.env.CI), // на CI случайно оставленный test.only — ошибка
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',  // при падении сохраняется «запись» теста для разбора
    ...devices['iPhone 13'],     // экран и user agent телефона
    browserName: 'chromium',
  },
  webServer: {
    command: 'node server.js',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      DB_PATH,
      PASSWORD_HASH: hashPassword(E2E_PASSWORD),
      SESSION_SECRET: 'e2e-secret',
    },
  },
});
