#!/usr/bin/env bash
# Restore one explicitly chosen, verified production archive into the LIVE
# production database. This is intentionally destructive: everything written
# since that backup is lost. A fresh verified safety backup is taken first, so
# the pre-restore state stays recoverable.
set -euo pipefail

usage="Usage: deploy/restore-production.sh [<production-manifest-s3-uri> --confirm-restore-production [--skip-safety-backup]]  (no args: list recent backups)"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
vars="$root/infra/aws/environments/production.tfvars"
[[ -f "$vars" ]] || { echo "Missing $vars." >&2; exit 2; }
tfvar() { sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\"\(.*\)\".*/\1/p" "$vars" | head -n 1; }
region="$(tfvar aws_region)"; project="$(tfvar project)"; key_path="$(tfvar ssh_public_key_path)"
private_key="${key_path%.pub}"
[[ -n "$region" && -n "$project" && -n "$key_path" ]] || { echo "Could not read aws_region/project/ssh_public_key_path from $vars." >&2; exit 2; }
[[ -f "$private_key" ]] || { echo "Private SSH key not found: $private_key" >&2; exit 2; }

sha256_of() { if command -v sha256sum >/dev/null; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi; }

# No Terraform: the bucket is the one named <project>-production-backup-*, and
# the host is the Elastic IP tagged Name=<project>-production.
prod_bucket="$(aws s3api list-buckets --query "Buckets[?starts_with(Name, '${project}-production-backup-')].Name | [0]" --output text)"
[[ -n "$prod_bucket" && "$prod_bucket" != None ]] || { echo "Could not find the production backup bucket." >&2; exit 1; }
expected_prefix="nucb/production/"

manifest_uri="${1:-}"
if [[ -z "$manifest_uri" ]]; then
  echo "Recent verified production backups (newest last); pass one as the first argument:"
  aws s3 ls "s3://${prod_bucket}/${expected_prefix}" | grep 'verified.json' | tail -n 8 | awk -v b="$prod_bucket" -v p="$expected_prefix" '{print $1, $2, "s3://" b "/" p $4}'
  exit 0
fi
confirmation="${2:-}"
# Only for resuming a restore that failed after the app was stopped: the safety
# backup needs the running app, and the pre-restore backup was already taken.
skip_safety="${3:-}"
[[ -z "$skip_safety" || "$skip_safety" == --skip-safety-backup ]] || { echo "$usage" >&2; exit 2; }
[[ "$confirmation" == --confirm-restore-production ]] || { echo "Refusing destructive restore of production. Repeat with --confirm-restore-production." >&2; exit 2; }

temp_dir="$(mktemp -d)"
trap 'rm -rf "$temp_dir"' EXIT
case "$manifest_uri" in "s3://${prod_bucket}/${expected_prefix}"*.verified.json) ;; *)
  echo "Manifest must be a verified object in s3://${prod_bucket}/${expected_prefix}." >&2; exit 2;; esac

manifest="$temp_dir/manifest.json"
archive="$temp_dir/production.dump"
aws s3 cp "$manifest_uri" "$manifest" --only-show-errors
object_key="$(jq -er '.objectKey' "$manifest")"
sha256="$(jq -er '.sha256' "$manifest")"
verification="$(jq -er '.verification' "$manifest")"
[[ "$object_key" == "$expected_prefix"*.dump ]] || { echo "Manifest archive key is not a production dump." >&2; exit 1; }
[[ "$sha256" =~ ^[a-f0-9]{64}$ ]] || { echo "Manifest has an invalid SHA-256." >&2; exit 1; }
[[ "$verification" == restored-sentinel-exact-match ]] || { echo "Manifest does not record an exact restored-sentinel verification." >&2; exit 1; }
aws s3 cp "s3://${prod_bucket}/${object_key}" "$archive" --only-show-errors
[[ "$(sha256_of "$archive")" == "$sha256" ]] || { echo "Archive checksum differs from its manifest." >&2; exit 1; }
echo "Archive $object_key verified against its manifest."

# Safety backup of the current production state before anything is replaced.
if [[ "$skip_safety" == --skip-safety-backup ]]; then
  safety_key="(skipped: use the safety backup from the earlier failed run)"
  echo "Skipping the safety backup as requested."
else
  echo "Taking a verified safety backup of current production..."
  "$root/deploy/backup-production.sh" 2>&1 | tee "$temp_dir/safety.log"
  safety_key="$(sed -n 's/^verified backup: //p' "$temp_dir/safety.log" | tail -n 1)"
  [[ -n "$safety_key" ]] || { echo "Could not confirm the safety backup; aborting before any change." >&2; exit 1; }
fi

host="$(aws ec2 describe-addresses --region "$region" --filters "Name=tag:Name,Values=${project}-production" --query 'Addresses[0].PublicIp' --output text)"
[[ -n "$host" && "$host" != None ]] || { echo "Could not find the production Elastic IP in $region." >&2; exit 1; }
ssh_opts=(-i "$private_key" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)

remote_archive="/var/tmp/nucb-restore-${sha256}.dump"
scp "${ssh_opts[@]}" "$archive" "ec2-user@$host:$remote_archive"

echo "Restoring $object_key into production on $host (site is down until the app restarts)..."
if ! ssh "${ssh_opts[@]}" "ec2-user@$host" "sudo env ARCHIVE='$remote_archive' flock -w 600 /var/lock/nucb-backup.lock bash -s" <<'REMOTE'
set -euo pipefail
cd /opt/nucb
compose=(docker compose -f app/deploy/compose.ec2.yaml --env-file .env)
container="$("${compose[@]}" ps -q db)"
# Always bring the app back, even if the restore below fails.
trap '"${compose[@]}" up -d app >/dev/null 2>&1 || true' EXIT
"${compose[@]}" stop app
"${compose[@]}" exec -T db psql -U nucb -d postgres -v ON_ERROR_STOP=1 <<'SQL'
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'nucb' AND pid <> pg_backend_pid();
DROP DATABASE nucb;
CREATE DATABASE nucb OWNER nucb;
SQL
docker cp "$ARCHIVE" "$container:/tmp/restore.dump"
"${compose[@]}" exec -T db pg_restore -U nucb -d nucb --exit-on-error --no-owner --no-acl /tmp/restore.dump
"${compose[@]}" exec -T db rm -f /tmp/restore.dump
rm -f "$ARCHIVE"
"${compose[@]}" up -d app
for _ in {1..30}; do
  if "${compose[@]}" exec -T app node -e 'const r = await fetch("http://127.0.0.1:3000/health/ready"); if (!r.ok) process.exit(1)' >/dev/null 2>&1; then exit 0; fi
  sleep 2
done
echo "App did not become ready after restore." >&2
exit 1
REMOTE
then
  echo "RESTORE FAILED. The app was restarted anyway, so the site may be serving an empty or partial database. See the error above." >&2
  echo "Pre-restore state is in the safety backup: $safety_key (to go back to it, use its .verified.json manifest with this script; add --skip-safety-backup if the app is not healthy enough to back up)." >&2
  exit 1
fi

echo "Restored production from $object_key."
echo "Pre-restore state is preserved in the safety backup: $safety_key"
echo "Assets are not restored by this script; only PostgreSQL was replaced."
