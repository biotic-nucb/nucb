#!/usr/bin/env bash
set -euo pipefail

cron_file=/etc/cron.d/nucb-email-check
case "${1:-}" in
  disabled)
    rm -f "$cron_file"
    echo "Daily SES email check is disabled. Set NUCB_EMAIL_CHECK_TO to enable it."
    exit 0
    ;;
  enabled) ;;
  *)
    echo "Expected the email check configuration status (enabled or disabled)." >&2
    exit 2
    ;;
esac

install -d -m 0755 /etc/cron.d
temporary_file="$(mktemp /etc/cron.d/.nucb-email-check.XXXXXX)"
trap 'rm -f "$temporary_file"' EXIT
cat > "$temporary_file" <<'CRON'
CRON_TZ=UTC
SHELL=/bin/bash
MAILTO=""
0 15 * * * ec2-user set -o pipefail; (cd /opt/nucb && /usr/bin/docker compose -f app/deploy/compose.ec2.yaml --env-file .env exec -T app /usr/local/bin/nucb-entrypoint /bin/sh -c 'exec node apps/api/dist/auth/email.js') 2>&1 | /usr/bin/logger -t nucb-email-check
CRON
chmod 0644 "$temporary_file"
mv -f "$temporary_file" "$cron_file"
echo "Installed the daily SES email check for 15:00 UTC."
