#!/bin/sh
# Деплой с Mac на сервер:  npm run deploy -- root@1.2.3.4
# Копирует проект на сервер (rsync по SSH) и пересобирает контейнеры.
set -e
cd "$(dirname "$0")/.."

TARGET="${1:?Укажи сервер: npm run deploy -- root@IP}"
DIR=/opt/tutor-miniapp

rsync -az --delete \
  --exclude node_modules --exclude data --exclude .git --exclude .env \
  ./ "$TARGET:$DIR/"

# .env на сервере не перезаписываем — он создаётся там один раз.
ssh "$TARGET" "cd $DIR && test -f .env || { echo 'Создай $DIR/.env (см. .env.example)'; exit 1; }; docker compose up -d --build && docker compose ps"
