#!/bin/sh
set -eu

missing=0
require() {
  case "$2" in
    *[![:space:]]*) ;;
    *) printf '%s is required.\n' "$1" >&2; missing=1 ;;
  esac
}

require DATABASE_URL "${DATABASE_URL:-}"

if [ "${NODE_ENV:-}" = production ] || [ "${NODE_ENV:-}" = staging ] || [ -n "${NUCB_DEPLOYMENT_ENVIRONMENT:-}" ]; then
  require PROBLEM_REPORT_EMAIL "${PROBLEM_REPORT_EMAIL:-}"
  if [ -z "${SES_EMAIL_FROM:-}${SMTP_HOST:-}" ]; then
    echo 'SES_EMAIL_FROM or SMTP_HOST is required.' >&2
    missing=1
  fi
fi

if [ -n "${SES_EMAIL_FROM:-}" ]; then
  require SES_EMAIL_FROM "$SES_EMAIL_FROM"
elif [ -n "${SMTP_HOST:-}" ]; then
  require SMTP_HOST "$SMTP_HOST"
  require EMAIL_FROM "${EMAIL_FROM:-}"
  if [ -n "${SMTP_USER:-}${SMTP_PASSWORD:-}" ]; then
    require SMTP_USER "${SMTP_USER:-}"
    require SMTP_PASSWORD "${SMTP_PASSWORD:-}"
  fi
fi

exit "$missing"
