// Помощники для API-тестов: запуск настоящего server.js в отдельном процессе.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Запускает сервер на свободном порту с пустой временной базой.
// Возвращает { url, request, stop, dir } (dir — временная папка с базой и uploads/). env — режим: PASSWORD_HASH, BOT_TOKEN и т. д.
export async function startServer(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-test-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, PORT: '0', DB_PATH: path.join(dir, 'test.db'), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  // Ждём строку "http://localhost:<порт>" — значит, сервер готов принимать запросы.
  const url = await new Promise((resolve, reject) => {
    let out = '';
    const onData = (chunk) => {
      out += chunk;
      const m = out.match(/http:\/\/localhost:(\d+)/);
      if (m) resolve(`http://localhost:${m[1]}`);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`Сервер завершился с кодом ${code}:\n${out}`)));
    setTimeout(() => reject(new Error(`Сервер не запустился за 10 с:\n${out}`)), 10_000);
  });

  // fetch с удобствами: JSON-тело, разбор ответа, cookie и заголовки.
  // raw — «сырое» тело (Buffer с картинкой), тип задаётся через contentType.
  async function request(method, urlPath, { body, raw, contentType = 'image/png', cookie, headers = {} } = {}) {
    const res = await fetch(url + urlPath, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(raw ? { 'Content-Type': contentType } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    const text = bytes.toString('utf8');
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data, bytes, headers: res.headers };
  }

  async function stop() {
    if (child.exitCode === null) {
      const exited = new Promise((r) => child.once('exit', r));
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { url, request, stop, dir };
}

// Подписывает initData так же, как это делает Telegram (для тестов режима Mini App).
export function signInitData(fields, botToken) {
  const params = new URLSearchParams(fields);
  const dataCheckString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex'));
  return params.toString();
}

// Достаёт "session=..." из Set-Cookie ответа, чтобы слать в следующих запросах.
export function sessionFrom(res) {
  return (res.headers.get('set-cookie') || '').split(';')[0];
}
