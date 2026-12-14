#!/bin/sh

set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
UI_URL=${UI_URL:-http://localhost:5183}

cd "$ROOT_DIR"

if [ ! -f .env ]; then
  cp .env.example .env
  printf '%s\n' "Created .env from .env.example"
fi

pnpm install
pnpm --filter @nucb/database prisma:generate
docker compose up -d --wait
pnpm db:migrate
pnpm db:init --if-empty

pnpm dev &
DEV_PID=$!

cleanup() {
  trap - INT TERM EXIT
  kill "$DEV_PID" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

printf '%s\n' "Waiting for the UI at $UI_URL ..."
attempt=0
while ! curl -fsS "$UI_URL" >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    printf '%s\n' "The UI did not become available at $UI_URL" >&2
    exit 1
  fi
  sleep 1
done

if command -v open >/dev/null 2>&1; then
  open -a Firefox "$UI_URL" >/dev/null 2>&1 || printf '%s\n' "Could not open Firefox; open $UI_URL manually"
else
  printf '%s\n' "Open $UI_URL in Firefox"
fi

printf '%s\n' "NucleusB is running. UI: $UI_URL | API: http://localhost:3000 | API docs: http://localhost:3000/docs"
wait "$DEV_PID"
