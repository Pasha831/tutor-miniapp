#!/bin/sh
# Деплой с Mac на сервер:  npm run deploy -- root@1.2.3.4
# Проверяет локальную копию релиза и отправляет на сервер именно эту копию.
set -e
cd "$(dirname "$0")/.."

TARGET="${1:?Укажи сервер: npm run deploy -- root@IP}"
DIR=/opt/tutor-miniapp

release_dir=$(mktemp -d "${TMPDIR:-/tmp}/tutor-release.XXXXXX")
keep_reports=0
cleanup() {
  if [ "$keep_reports" -eq 0 ]; then rm -rf -- "$release_dir"; fi
}
trap cleanup EXIT

copy_release() {
  rsync -a \
    --exclude node_modules/ --exclude data/ --exclude .git --exclude .env \
    --exclude /design-prototype/ --exclude /test-results/ --exclude /playwright-report/ --exclude .DS_Store \
    "$@"
}

copy_release ./ "$release_dir/"
if ! (cd "$release_dir" && npm ci --include=dev && npm run verify:release); then
  keep_reports=1
  printf 'Деплой остановлен. Локальная копия и отчёты: %s\n' "$release_dir" >&2
  exit 1
fi

# .env на сервере не перезаписываем — он создаётся там один раз.
ssh "$TARGET" "test -f $DIR/.env || { echo 'Создай $DIR/.env (см. .env.example)'; exit 1; }"
copy_release -z --delete "$release_dir/" "$TARGET:$DIR/"
ssh "$TARGET" "cd $DIR && docker compose up -d --build && docker compose ps"
