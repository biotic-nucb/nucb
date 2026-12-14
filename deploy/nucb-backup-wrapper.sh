#!/usr/bin/env bash
set -euo pipefail
exec /opt/nucb/app/deploy/backup.sh "${1:-daily}"
