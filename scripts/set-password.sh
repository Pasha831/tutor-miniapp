#!/bin/sh
# Задать (или сменить) пароль входа в журнал:  npm run set-password -- root@1.2.3.4
#
# Хеш пароля считается здесь, на Mac (node + scrypt), и на сервер уходит только он:
# сам пароль не попадает ни в историю терминала, ни в файлы.
# Заодно скрипт переводит сервер в режим «вход по паролю» и перезапускает приложение.
set -e
cd "$(dirname "$0")/.."
TARGET="${1:?Укажи сервер: npm run set-password -- root@IP}"
DIR=/opt/tutor-miniapp

stty -echo
printf 'Новый пароль (не отображается): '; read -r PASS; echo
printf 'Повтори пароль: '; read -r PASS2; echo
stty echo
[ -n "$PASS" ] || { echo 'Пароль не может быть пустым'; exit 1; }
[ "$PASS" = "$PASS2" ] || { echo 'Пароли не совпадают'; exit 1; }

HASH=$(printf '%s' "$PASS" | node -e "
  import('./session.js').then(async (m) => {
    let pw = ''; for await (const chunk of process.stdin) pw += chunk;
    console.log(m.hashPassword(pw));
  });")

# На сервере: новый PASSWORD_HASH; SESSION_SECRET создаём один раз (если его сменить,
# разлогинятся все устройства). Строки старого режима Basic Auth удаляем.
ssh "$TARGET" "set -e; cd $DIR && touch .env && chmod 600 .env
  sed -i -e '/^PASSWORD_HASH=/d' -e '/^AUTH_/d' -e '/^CADDYFILE=/d' -e '/^DEV_MODE=/d' .env
  echo 'PASSWORD_HASH=$HASH' >> .env
  grep -q '^SESSION_SECRET=' .env || echo \"SESSION_SECRET=\$(openssl rand -hex 32)\" >> .env
  if [ -f compose.yaml ]; then docker compose up -d; fi"
echo 'Готово: пароль сохранён на сервере.'
