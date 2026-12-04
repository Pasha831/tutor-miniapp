// E2E: домашние задания целиком — репетитор задаёт, ученик сдаёт, репетитор проверяет.
import { test, expect } from '@playwright/test';
import { uniq, loginTutor, loginStudent, addStudentWithLogin, PNG_FILE } from './helpers.js';

// Подтверждения (confirm) в этих сценариях всегда принимаем
test.beforeEach(({ page }) => { page.on('dialog', (d) => d.accept()); });

// Репетитор задаёт задание открытому ученику
async function giveTask(page, text, { photo = false } = {}) {
  await page.getByRole('button', { name: '+ Новое' }).click();
  await page.getByPlaceholder(/Что сделать/).fill(text);
  if (photo) {
    await page.locator('#task-photo-input').setInputFiles(PNG_FILE);
    await expect(page.locator('#task-photos .photo')).toHaveCount(1);
  }
  await page.getByRole('button', { name: 'Задать' }).click();
  await expect(page.locator('#tasks li', { hasText: text })).toBeVisible();
}

// Картинка действительно загрузилась (а не битая ссылка)
async function expectImagesLoaded(locator) {
  await expect(locator.first()).toBeVisible();
  await expect.poll(() => locator.evaluateAll((imgs) => imgs.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
}

test('полный цикл: задание с фото → сдача с фото → проверка с оценкой', async ({ page, browser }) => {
  // --- Репетитор задаёт ---
  await loginTutor(page);
  const name = uniq('Ваня ');
  const creds = await addStudentWithLogin(page, name, uniq('vanya'));
  const text = `Прочитать рассказ на с. 42 ${uniq('#')}`;
  await giveTask(page, text, { photo: true });
  await expect(page.locator('#tasks li', { hasText: text })).toContainText('до ');
  await expect(page.locator('#tasks li', { hasText: text })).toContainText('📷 1');

  // --- Ученик видит новое задание ---
  const ctx = await browser.newContext();
  const kid = await ctx.newPage();
  kid.on('dialog', (d) => d.accept());
  await loginStudent(kid, creds.login, creds.password);
  await expect(kid.locator('#tile-tasks-badge')).toHaveText('1');
  await expect(kid.locator('#tile-tasks')).toContainText('1 активное');

  await kid.locator('#tile-tasks').click();
  await expect(kid.getByRole('heading', { name: 'Задания' })).toBeVisible();
  const item = kid.locator('#my-tasks-groups li', { hasText: text });
  await expect(item.locator('.dot')).toBeVisible(); // «новое»
  await item.click();

  await expect(kid.locator('#my-task-body')).toHaveText(text);
  await expectImagesLoaded(kid.locator('#my-task-tutor-photos img'));
  // Фото на весь экран и обратно
  await kid.locator('#my-task-tutor-photos .photo').click();
  await expect(kid.locator('#lightbox')).toBeVisible();
  await kid.locator('#lightbox').click();
  await expect(kid.locator('#lightbox')).toBeHidden();

  // --- Ученик прикладывает фото (одно лишнее удаляет) и сдаёт ---
  await kid.getByPlaceholder('Комментарий для репетитора (необязательно)').fill('Прочитал, вопрос 3 не понял');
  await kid.locator('#my-task-photo-input').setInputFiles([PNG_FILE, { ...PNG_FILE, name: 'second.png' }]);
  await expect(kid.locator('#my-task-photos .photo')).toHaveCount(2);
  await expect(kid.getByPlaceholder('Комментарий для репетитора (необязательно)')).toHaveValue('Прочитал, вопрос 3 не понял');
  await kid.locator('#my-task-photos .photo-del').first().click();
  await expect(kid.locator('#my-task-photos .photo')).toHaveCount(1);

  await kid.getByRole('button', { name: 'Отметить выполненным' }).click();
  await expect(kid.locator('#my-task-status')).toHaveText('Ждёт проверки');
  await expect(kid.getByRole('button', { name: 'Отметить выполненным' })).toBeHidden();
  await expect(kid.locator('#my-task-photos .photo-del')).toHaveCount(0); // после сдачи не удалить
  await expect(kid.locator('#my-task-comment-view')).toHaveText('Прочитал, вопрос 3 не понял');

  // --- Репетитор проверяет ---
  await page.getByRole('button', { name: '‹ Ученики' }).click();
  await expect(page.locator('#students li', { hasText: name })).toContainText('📥 1 на проверке');
  await page.locator('#students li', { hasText: name }).click();
  const task = page.locator('#tasks li', { hasText: text });
  await expect(task).toContainText('Сдано — проверить');
  await task.click();

  await expect(page.getByRole('heading', { name: 'Задание' })).toBeVisible();
  await expect(page.locator('#task-student-comment')).toHaveText('Прочитал, вопрос 3 не понял');
  await expectImagesLoaded(page.locator('#task-student-photos img'));
  await page.getByPlaceholder('Отзыв для ученика (необязательно)').fill('Хорошо! Вопрос 3 разберём на уроке');
  await page.locator('#review-buttons').getByRole('button', { name: '4' }).click();
  await expect(page.locator('#task-review-grade')).toHaveText('4');
  await expect(page.locator('#task-review-feedback')).toHaveText('Хорошо! Вопрос 3 разберём на уроке');
  await expect(page.locator('#task-review-form')).toBeHidden();

  // Оценка за ДЗ — в общей истории ученика с пометкой
  await page.getByRole('button', { name: '‹ Ученик' }).click();
  await expect(page.locator('#grades li').first()).toContainText('📎 Задание: Прочитать рассказ');
  await expect(page.locator('#tasks li', { hasText: text })).toContainText('Проверено · 4');

  // --- Ученик видит проверку ---
  await kid.goto('/');
  await expect(kid.locator('#tile-tasks-badge')).toHaveText('1'); // проверенное — снова «новое»
  await expect(kid.locator('#tile-grades')).toContainText('Последняя: 4');
  await kid.locator('#tile-tasks').click();
  await kid.locator('#my-tasks-groups li', { hasText: text }).click();
  await expect(kid.locator('#my-task-grade')).toHaveText('4');
  await expect(kid.locator('#my-task-feedback')).toHaveText('Хорошо! Вопрос 3 разберём на уроке');

  // Назад: задание → список → главная (кнопками и историей браузера)
  await kid.getByRole('button', { name: '‹ Задания' }).click();
  await expect(kid.getByRole('heading', { name: 'Задания' })).toBeVisible();
  await kid.goBack();
  await expect(kid.getByRole('heading', { name: /^Привет/ })).toBeVisible();
  await expect(kid.locator('#tile-tasks-badge')).toBeHidden(); // всё просмотрено

  await kid.locator('#tile-grades').click();
  await expect(kid.locator('#me-grades li').first()).toContainText('📎 Задание');
  await expect(kid.locator('#me-grades li').first()).toContainText('📝 Домашнее задание');
  await ctx.close();
});

test('ссылка из уведомления открывает задание, «назад» ведёт на главную', async ({ page, browser }) => {
  await loginTutor(page);
  const creds = await addStudentWithLogin(page, uniq('Ссылка '), uniq('link'));
  const text = `По ссылке ${uniq('#')}`;
  await giveTask(page, text);
  await page.locator('#tasks li', { hasText: text }).click();
  await expect(page).toHaveURL(/#task-\d+$/);
  const taskId = page.url().match(/#task-(\d+)/)[1];

  const ctx = await browser.newContext();
  const kid = await ctx.newPage();
  await loginStudent(kid, creds.login, creds.password);
  await expect(kid.getByRole('heading', { name: /^Привет/ })).toBeVisible();
  // Журнал уже открыт: меняется только #task-… в адресе (так делает service worker)
  await kid.goto(`/#task-${taskId}`);
  await expect(kid.locator('#my-task-body')).toHaveText(text);
  await kid.goBack();
  await expect(kid.getByRole('heading', { name: /^Привет/ })).toBeVisible();

  // Журнал был закрыт: открывается сразу по ссылке
  const fresh = await ctx.newPage();
  await fresh.goto(`/#task-${taskId}`);
  await expect(fresh.locator('#my-task-body')).toHaveText(text);
  await fresh.getByRole('button', { name: '‹ Задания' }).click();
  await expect(fresh.getByRole('heading', { name: 'Задания' })).toBeVisible();
  await ctx.close();
});

test('удаление задания репетитором', async ({ page }) => {
  await loginTutor(page);
  await addStudentWithLogin(page, uniq('Удаление '), uniq('del'));
  const text = `Удалить меня ${uniq('#')}`;
  await giveTask(page, text);
  await page.locator('#tasks li', { hasText: text }).click();
  await page.getByRole('button', { name: 'Удалить задание' }).click();
  await expect(page.locator('#screen-student')).toBeVisible();
  await expect(page.locator('#tasks li', { hasText: text })).toHaveCount(0);
  await expect(page.locator('#no-tasks')).toBeVisible();
});

test('форма задания: срок по умолчанию через неделю, «Отмена» очищает форму', async ({ page }) => {
  await loginTutor(page);
  await addStudentWithLogin(page, uniq('Форма '), uniq('form'));
  await page.getByRole('button', { name: '+ Новое' }).click();
  const expected = await page.evaluate(() => {
    const d = new Date(); d.setDate(d.getDate() + 7);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await expect(page.locator('#task-due')).toHaveValue(expected);
  await page.getByPlaceholder(/Что сделать/).fill('черновик');
  await page.locator('#task-photo-input').setInputFiles(PNG_FILE);
  await page.getByRole('button', { name: 'Отмена' }).click();
  await expect(page.locator('#task-form')).toBeHidden();
  await page.getByRole('button', { name: '+ Новое' }).click();
  await expect(page.getByPlaceholder(/Что сделать/)).toHaveValue('');
  await expect(page.locator('#task-photos .photo')).toHaveCount(0);
});

test('карточка уведомлений: «Включить», «запрещены», а на iPhone без установки — подсказка', async ({ page, browser }) => {
  await loginTutor(page);
  const creds = await addStudentWithLogin(page, uniq('Пуш '), uniq('push'));

  async function contextWithPush(permission) {
    const context = await browser.newContext();
    await context.addInitScript((initialPermission) => {
      // Playwright не устанавливает приложение и не открывает системный диалог iOS.
      // Подставляем только API устройства, путь запроса подписки работает с настоящим сервером.
      Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
      Object.defineProperty(window, 'Notification', { configurable: true, value: {
        permission: initialPermission, requestPermission: async () => 'granted',
      } });
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
        register: async () => {},
        ready: Promise.resolve({ pushManager: {
          getSubscription: async () => null,
          subscribe: async () => ({ toJSON: () => ({
            endpoint: 'https://push.example/browser-test', keys: { p256dh: 'public-key', auth: 'auth-key' },
          }) }),
        } }),
      } });
    }, permission);
    return context;
  }

  // Разрешение ещё не спрашивали → кнопка «Включить»
  const ctx = await contextWithPush('default');
  const kid = await ctx.newPage();
  await loginStudent(kid, creds.login, creds.password);
  await expect(kid.locator('#push-card')).toBeVisible();
  await expect(kid.locator('#push-text')).toHaveText('Сообщим о новых заданиях и оценках');
  const subscription = kid.waitForResponse((response) => response.url().endsWith('/api/push/subscribe'));
  await kid.getByRole('button', { name: 'Включить' }).click();
  expect((await subscription).status()).toBe(201);
  await expect(kid.locator('#push-card')).toBeHidden();
  await expect(kid.locator('#toast')).toHaveText('Уведомления включены 🔔');
  await ctx.close();

  // Уведомления запрещены в настройках → только подсказка
  const denied = await contextWithPush('denied');
  const blocked = await denied.newPage();
  await loginStudent(blocked, creds.login, creds.password);
  await expect(blocked.locator('#push-text')).toHaveText('Уведомления запрещены в настройках телефона');
  await expect(blocked.getByRole('button', { name: 'Включить' })).toBeHidden();
  await denied.close();

  // iPhone в обычном Safari: Push API нет, пока журнал не добавлен на экран «Домой»
  const ios = await browser.newContext({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  await ios.addInitScript(() => { delete window.PushManager; });
  const iphone = await ios.newPage();
  await loginStudent(iphone, creds.login, creds.password);
  await expect(iphone.locator('#push-text')).toContainText('добавьте журнал на экран «Домой»');
  await expect(iphone.getByRole('button', { name: 'Включить' })).toBeHidden();
  await ios.close();
});
