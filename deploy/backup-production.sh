#!/usr/bin/env bash
# Take one verified backup of the live production database, on demand. No
# Terraform and no deploy: the host is found through the AWS CLI and the work
# runs over SSH. The host runs the same verified backup (dump, S3 upload,
# download, isolated restore, sentinel check) as the cron job.
set -euo pipefail

storage_only=0
if [[ $# == 1 && "$1" == --storage-only ]]; then
  storage_only=1
elif [[ $# != 0 ]]; then
  echo "Usage: $0 [--storage-only]" >&2; exit 2
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
vars="$root/infra/aws/environments/production.tfvars"
[[ -f "$vars" ]] || { echo "Missing $vars." >&2; exit 2; }
tfvar() { sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\"\(.*\)\".*/\1/p" "$vars" | head -n 1; }

region="$(tfvar aws_region)"
project="$(tfvar project)"
key_path="$(tfvar ssh_public_key_path)"
private_key="${key_path%.pub}"
[[ -n "$region" && -n "$project" && -n "$key_path" ]] || { echo "Could not read aws_region/project/ssh_public_key_path from $vars." >&2; exit 2; }
[[ -f "$private_key" ]] || { echo "Private SSH key not found: $private_key" >&2; exit 2; }

# The Elastic IP is tagged Name=<project>-production by Terraform.
host="$(aws ec2 describe-addresses --region "$region" \
  --filters "Name=tag:Name,Values=${project}-production" \
  --query 'Addresses[0].PublicIp' --output text)"
[[ -n "$host" && "$host" != None ]] || { echo "Could not find the production Elastic IP in $region." >&2; exit 1; }
ssh_opts=(-i "$private_key" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)

if [[ "$storage_only" == 1 ]]; then
  echo "Reading production storage configuration ($host)..."
else
  echo "Running a verified backup on production ($host). This runs in the foreground and can take several minutes..."
fi
# backup.sh only accepts daily|predeploy; a manual run is recorded as predeploy.
# Its failures are logged to the host's backup log rather than printed, so the
# exit status is captured and the log tail is shown either way.
status=0
# NUCB_DEBUG=1 traces every command of the host's backup.sh (bash -x).
runner=/usr/local/bin/nucb-backup
[[ -z "${NUCB_DEBUG:-}" ]] || runner="bash -x /opt/nucb/app/deploy/backup.sh"
ssh "${ssh_opts[@]}" "ec2-user@$host" "RUNNER='$runner' STORAGE_ONLY='$storage_only'"$'\n''set -euo pipefail
  cd /opt/nucb
  source .env
  backup_prefix="${BACKUP_S3_PREFIX:-}"
  [[ "${NUCB_DEPLOYMENT_ENVIRONMENT:-}" == production && "${backup_prefix%/}" == nucb/production ]] \
    || { echo "Host is not configured for production backups." >&2; exit 1; }
  printf "production backup bucket: %s\n" "${BACKUP_S3_BUCKET:?BACKUP_S3_BUCKET is required}"
  printf "production asset bucket: %s\n" "${ASSET_S3_BUCKET:?ASSET_S3_BUCKET is required}"
  printf "production asset region: %s\n" "${AWS_REGION:-us-west-2}"
  if [[ "$STORAGE_ONLY" == 1 ]]; then exit 0; fi
  sudo test -x /usr/local/bin/nucb-backup || { echo "Backup wrapper is not installed on this host." >&2; exit 1; }
  docker compose -f app/deploy/compose.ec2.yaml --env-file .env exec -T db pg_isready -U nucb -d nucb >/dev/null \
    || { echo "Database is not ready; refusing backup." >&2; exit 1; }
  rc=0
  sudo $RUNNER predeploy || rc=$?
  echo "--- last entries of /var/log/nucb/backup.jsonl ---"
  sudo tail -n 6 /var/log/nucb/backup.jsonl || true
  exit "$rc"' || status=$?

echo
if [[ "$storage_only" == 1 ]]; then exit "$status"; fi
if [[ "$status" == 0 ]]; then
  echo "BACKUP SUCCEEDED (verified by restoring it into an isolated database)."
  echo "Use the manifest matching the 'verified backup:' key above, with .dump replaced by .verified.json."
else
  echo "BACKUP FAILED (exit status $status). See the log entries above for the failing stage." >&2
  exit "$status"
fi
