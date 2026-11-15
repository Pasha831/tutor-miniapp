#!/bin/sh
# Задать логин и пароль для входа на сайт:  npm run set-password -- root@1.2.3.4
# Пароль не попадает ни в историю терминала, ни в файлы: на сервере хранится
# только его bcrypt-хеш (его считает сам Caddy командой hash-password).
set -e
TARGET="${1:?Укажи сервер: npm run set-password -- root@IP}"
DIR=/opt/tutor-miniapp

printf 'Логин: '; read -r LOGIN
stty -echo; printf 'Пароль (не отображается): '; read -r PASS; stty echo; echo
[ -n "$LOGIN" ] && [ -n "$PASS" ] || { echo 'Логин и пароль не могут быть пустыми'; exit 1; }

HASH=$(printf '%s' "$PASS" | ssh "$TARGET" "docker run --rm -i caddy:2 caddy hash-password")

# Удаляем старые AUTH_-строки и дописываем новые. Одинарные кавычки нужны,
# чтобы docker compose не принял символы $ из хеша за переменные.
ssh "$TARGET" "cd $DIR && touch .env && chmod 600 .env && sed -i '/^AUTH_/d' .env && cat >> .env" <<EOF
AUTH_USER='$LOGIN'
AUTH_HASH='$HASH'
EOF

# Если сайт уже запущен — перезапускаем Caddy, чтобы он подхватил новый пароль.
ssh "$TARGET" "cd $DIR && if [ -n \"\$(docker compose ps -q caddy 2>/dev/null)\" ]; then docker compose up -d caddy; fi"
echo "Готово: логин $LOGIN сохранён на сервере."
