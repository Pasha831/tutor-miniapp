// Service worker журнала. Нужен для push-уведомлений: браузер будит его,
// когда push-сервис (Apple/Google) доставляет уведомление, даже если журнал закрыт.
//
// Офлайн-кэша здесь нет специально: журнал всегда грузится с сервера, поэтому
// после деплоя все сразу видят новую версию.
//
// Раньше на этом домене жило PWA Demo со своим кэширующим service worker.
// Этот файл лежит по тому же адресу /sw.js, браузер считает его новой версией
// старого воркера и меняет его на этот. При активации удаляем все старые кэши.

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

// Пришло уведомление: { title, body, url } (см. push.js на сервере).
// На iOS каждое push ОБЯЗАТЕЛЬНО нужно показать: «тихие» push Safari не разрешает.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* не JSON — покажем как есть */ }
  event.waitUntil(self.registration.showNotification(data.title || 'Журнал репетитора', {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: data.url || '/' },
  }));
});

// Нажали на уведомление — открываем журнал на нужном задании
// (или переключаемся в уже открытое окно журнала).
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = windows.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) {
      await win.focus();
      return win.navigate(url);
    }
    return self.clients.openWindow(url);
  })());
});
