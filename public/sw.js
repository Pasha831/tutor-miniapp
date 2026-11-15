// «Kill switch»: самоуничтожающийся service worker.
//
// Раньше на этом домене жило PWA Demo со своим service worker. Он отдаёт страницы
// из кэша и сам никуда не денется: у журнала нет своего sw.js, поэтому браузеру
// «нечем обновиться». Этот файл лежит по тому же адресу /sw.js, и браузер
// принимает его за новую версию старого воркера. Новая версия:
//   1) сразу включается, не дожидаясь кнопки «Обновить»;
//   2) удаляет все кэши демо;
//   3) снимает себя с регистрации;
//   4) перезагружает открытые вкладки, и они уже грузятся с сервера.
// Журнал сам этот файл не регистрирует: он нужен только тем, у кого осталось демо.

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
    await self.registration.unregister();
    const windows = await self.clients.matchAll({ type: 'window' });
    windows.forEach((win) => win.navigate(win.url));
  })());
});
