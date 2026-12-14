#!/bin/sh
set -eu

: "${DATABASE_HOST:?DATABASE_HOST is required}"
: "${DATABASE_NAME:?DATABASE_NAME is required}"
: "${DATABASE_USER:?DATABASE_USER is required}"
: "${DATABASE_PASSWORD:?DATABASE_PASSWORD is required}"
: "${PROTOTYPE_PATH:?PROTOTYPE_PATH is required}"

export DATABASE_URL="postgresql://${DATABASE_USER}:${DATABASE_PASSWORD}@${DATABASE_HOST}:5432/${DATABASE_NAME}?schema=public"

# An explicit command is used for one-off tasks such as Prisma migrations.
# The image's default `node …server.js` command means run the complete app
# (Fastify behind Caddy), not API-only mode.
if [ "$#" -gt 0 ] && [ "$1" != "node" ]; then
  exec "$@"
fi

# Stop before starting either the API or its reverse proxy.
/bin/sh ./confirm_env.sh

HOST=127.0.0.1 PORT=3000 node apps/api/dist/server.js &
api_pid=$!
trap 'kill -TERM "$api_pid" 2>/dev/null; wait "$api_pid"' INT TERM
if [ "$PROTOTYPE_PATH" = "/" ]; then
  caddy_config=/etc/caddy/Caddyfile.root
else
  caddy_config=/etc/caddy/Caddyfile
fi
caddy run --config "$caddy_config" --adapter caddyfile &
caddy_pid=$!
wait "$caddy_pid"
