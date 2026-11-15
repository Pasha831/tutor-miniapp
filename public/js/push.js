// Push-уведомления ученику.
// На iPhone push работает только в журнале, добавленном на экран «Домой» (iOS 16.4+).

import { $, api, haptic, toast, showError, inTelegram } from './core.js';

// На iPhone push работает только в журнале, добавленном на экран «Домой» (iOS 16.4+).
// Порядок: service worker → разрешение пользователя → подписка в push-сервисе →
// подписку (адрес устройства + ключи шифрования) отправляем на наш сервер.

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent);
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// Публичный VAPID-ключ приходит строкой base64url, а браузеру нужен массив байт
function base64UrlToBytes(str) {
  const b64 = (str + '='.repeat((4 - (str.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// serviceWorker.ready ждёт вечно, если воркер не зарегистрировался, — ограничим 5 секундами
const swReady = () => Promise.race([
  navigator.serviceWorker.ready,
  new Promise((_, reject) => setTimeout(() => reject(new Error('service worker не готов')), 5000)),
]);

export async function setupPushCard() {
  const card = $('push-card');
  const say = (text, withButton) => {
    $('push-text').textContent = text;
    $('push-enable').hidden = !withButton;
    card.hidden = false;
  };
  card.hidden = true;
  if (inTelegram) return;
  if (!pushSupported) {
    // iPhone в обычном Safari: push станет доступен после установки на экран «Домой»
    if (isIos && !isStandalone) say('Чтобы узнавать о новых заданиях, добавьте журнал на экран «Домой»: «Поделиться» → «На экран „Домой“»', false);
    return;
  }
  if (Notification.permission === 'denied') return say('Уведомления запрещены в настройках телефона', false);
  try {
    const reg = await swReady();
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') {
      // Уже подписаны — напоминаем серверу, чья это подписка (вдруг вошёл другой ученик)
      await api('POST', '/push/subscribe', sub.toJSON());
      return;
    }
  } catch { /* покажем кнопку — попробуем подписаться заново */ }
  say('Сообщим о новых заданиях и оценках', true);
}

$('push-enable').onclick = async () => {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return setupPushCard();
    const reg = await swReady();
    const { publicKey } = await api('GET', '/push/key');
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
    await api('POST', '/push/subscribe', sub.toJSON());
    $('push-card').hidden = true;
    haptic();
    toast('Уведомления включены 🔔');
  } catch (err) {
    showError(new Error(`Не удалось включить уведомления: ${err.message}`));
  }
};

export async function unsubscribePush() {
  try {
    if (!pushSupported) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await api('POST', '/push/unsubscribe', { endpoint: sub.endpoint });
    await sub.unsubscribe();
  } catch { /* выйти всё равно нужно */ }
}
