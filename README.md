# Журнал репетитора: Telegram Mini App

Репетитор добавляет учеников и ставит им оценки 1–5 с комментарием. Открывается кнопкой в боте.
У каждого пользователя Telegram свой список учеников.

## Как устроено

| Файл | Что делает |
|---|---|
| `server.js` | Express: раздаёт `public/` и REST API `/api/...` |
| `auth.js` | Проверка подписи `initData` токеном бота: так сервер узнаёт, кто открыл приложение |
| `db.js` | SQLite (`node:sqlite`, встроен в Node), файл `data/tutor.db` |
| `public/` | Фронтенд без фреймворков + SDK `telegram-web-app.js` |
| `test/` | Тесты проверки подписи (`npm test`) |

API: `GET/POST /api/students`, `DELETE /api/students/:id`,
`GET/POST /api/students/:id/grades`, `DELETE /api/grades/:id`.
Каждый запрос идёт с заголовком `Authorization: tma <initData>`.

## Локальная разработка

```bash
npm install
npm run dev     # http://localhost:3000, DEV_MODE: без Telegram, тестовый репетитор id=1
npm test
```

## Создать бота

1. В Telegram открой **@BotFather** → `/newbot` → придумай имя и username. Получишь **токен**,
   держи его в секрете.
2. `/mybots` → твой бот → **Bot Settings → Menu Button → Configure menu button** →
   пришли адрес `https://твой-домен` и название кнопки, например «Журнал».
3. Открой бота: слева от поля ввода появится кнопка, она и открывает Mini App.

Писать код самого бота не нужно: кнопку меню настраивает BotFather.

## Деплой на VPS

DNS: A-запись домена (например, `tutor.твойдомен.ru`) → IP сервера.

На сервере, один раз:
```bash
curl -fsSL https://get.docker.com | sh
mkdir -p /opt/tutor-miniapp && nano /opt/tutor-miniapp/.env   # DOMAIN и BOT_TOKEN, см. .env.example
```

С Mac:
```bash
npm run deploy -- root@IP_СЕРВЕРА
```

### Без Telegram: обычный сайт с паролем

Если бота нет, журнал открывается как обычный сайт со своим экраном входа.
После входа сервер выдаёт cookie сессии на 30 дней (подписанный токен, см. `session.js`),
так что пароль вводится редко. Репетитор в этом режиме один (id=1).

Задать или сменить пароль, с Mac:
```bash
npm run set-password -- root@IP_СЕРВЕРА
```
Скрипт считает хеш пароля локально, кладёт в `/opt/tutor-miniapp/.env` `PASSWORD_HASH`
и (один раз) `SESSION_SECRET`, затем перезапускает контейнеры. Сам пароль нигде не хранится.
От подбора: после 10 неверных попыток с одного IP вход закрыт на 15 минут.

**Если на том же сервере уже запущен pwa-demo**, у обоих проектов свой Caddy на портах 80/443,
и вместе они не запустятся. Решение: один общий Caddy, который раздаёт оба домена.

Бэкап базы: `docker compose cp app:/app/data/tutor.db ./tutor-backup.db`.
