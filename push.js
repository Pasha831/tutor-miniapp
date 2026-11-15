// Push-уведомления ученикам: «новое задание», «задание проверено».
//
// VAPID — пара ключей, которой сервер подписывает каждое уведомление.
// Публичный ключ браузер получает при подписке, приватный знает только сервер.
// Push-сервис (у iPhone — Apple, у Chrome — Google) доставляет уведомление,
// только если подпись сделана «тем самым» сервером. Ключи генерируются один раз
// и лежат в data/vapid.json: если их сменить, все подписки станут недействительны.
//
// PUSH_OUTBOX=<файл> — тестовый режим: вместо отправки уведомление дописывается
// строкой JSON в этот файл (настоящий push-сервис из тестов недоступен).
import * as webpush from 'web-push'; // в web-push 4 только именованные экспорты
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db.js';

const OUTBOX = process.env.PUSH_OUTBOX;
const VAPID_FILE = path.join(path.dirname(db.UPLOADS_DIR), 'vapid.json');

function loadVapidKeys() {
  if (!fs.existsSync(VAPID_FILE)) {
    fs.mkdirSync(path.dirname(VAPID_FILE), { recursive: true });
    fs.writeFileSync(VAPID_FILE, JSON.stringify(webpush.generateVAPIDKeys(), null, 2));
    console.log(`Сгенерированы VAPID-ключи → ${VAPID_FILE}`);
  }
  return JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
}

let vapid = null;
function ensureVapid() {
  if (!vapid) {
    vapid = loadVapidKeys();
    // subject — контакт владельца сервера (https: или mailto:), его видит push-сервис
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', vapid.publicKey, vapid.privateKey);
  }
  return vapid;
}

export const vapidPublicKey = () => ensureVapid().publicKey;

// Отправить уведомление на все устройства ученика. Ошибки не роняют запрос:
// уведомление — дополнение, задание создано в любом случае.
// payload: { title, body, url } — его показывает service worker (public/sw.js).
export async function notifyStudent(studentId, payload) {
  const subs = db.listPushSubscriptions(studentId);
  if (OUTBOX) {
    for (const s of subs) fs.appendFileSync(OUTBOX, `${JSON.stringify({ endpoint: s.endpoint, ...payload })}\n`);
    return;
  }
  ensureVapid();
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 24 * 60 * 60 }, // если телефон выключен — push-сервис хранит уведомление сутки
      );
    } catch (err) {
      // 404/410 — устройство отписалось (удалили приложение, запретили уведомления)
      if (err.statusCode === 404 || err.statusCode === 410) db.deletePushSubscription(s.endpoint);
      else console.error('Push не отправлен:', err.statusCode || err.message);
    }
  }));
}
