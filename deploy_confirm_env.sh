#!/usr/bin/env bash
set -euo pipefail

missing=0
if [[ ! "${NUCB_AWS_ACCOUNT_ID:-}" =~ ^[0-9]{12}$ ]]; then
  echo 'NUCB_AWS_ACCOUNT_ID is required and must be a 12-digit AWS account ID.' >&2
  missing=1
fi
if [[ ! "${AWS_PROFILE:-}" =~ [^[:space:]] ]]; then
  echo 'AWS_PROFILE is required.' >&2
  missing=1
fi
if (( missing )); then
  echo 'Copy env-deploy-template.sh to env-deploy.sh, fill it in, and source it.' >&2
fi
exit "$missing"
