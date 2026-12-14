#!/usr/bin/env bash
# Restore one explicitly chosen, verified production archive into staging or a
# local development database. This is intentionally destructive and never
# accepts production as a target.
set -euo pipefail

target="${1:?Usage: deploy/import-production-backup.sh <staging|dev> <production-manifest-s3-uri> --confirm-import-production}"
manifest_uri="${2:?Usage: deploy/import-production-backup.sh <staging|dev> <production-manifest-s3-uri> --confirm-import-production}"
confirmation="${3:-}"
[[ "$target" == staging || "$target" == dev ]] || { echo "Target must be staging or dev; production imports are forbidden." >&2; exit 2; }
[[ "$confirmation" == --confirm-import-production ]] || { echo "Refusing destructive import. Repeat with --confirm-import-production." >&2; exit 2; }

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
infra="$root/infra/aws"
prod_vars="$infra/environments/production.tfvars"
[[ -f "$prod_vars" ]] || { echo "Missing $prod_vars." >&2; exit 2; }

temp_dir="$(mktemp -d)"
trap 'rm -rf "$temp_dir"' EXIT
configure_state() {
  "$root/deploy/aws-terraform-init.sh" "$1" >/dev/null
}
configure_state production
prod_bucket="$(terraform -chdir="$infra" output -raw backup_bucket)"
expected_prefix="nucb/production/"
case "$manifest_uri" in "s3://${prod_bucket}/${expected_prefix}"*.verified.json) ;; *)
  echo "Manifest must be a verified object in the production backup prefix." >&2; exit 2;; esac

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
[[ "$(sha256sum "$archive" | awk '{print $1}')" == "$sha256" ]] || { echo "Production archive checksum differs from its manifest." >&2; exit 1; }

if [[ "$target" == dev ]]; then
  echo "Replacing the local development database from $object_key..."
  docker compose up -d postgres
  docker compose exec -T postgres psql -U nucb -d postgres -v ON_ERROR_STOP=1 <<'SQL'
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'nucb' AND pid <> pg_backend_pid();
DROP DATABASE nucb;
CREATE DATABASE nucb OWNER nucb;
SQL
  docker cp "$archive" "$(docker compose ps -q postgres):/tmp/production.dump"
  docker compose exec -T postgres pg_restore -U nucb -d nucb --exit-on-error --no-owner --no-acl /tmp/production.dump
  docker compose exec -T postgres psql -U nucb -d nucb -v ON_ERROR_STOP=1 -c 'SELECT 1' >/dev/null
  echo "Imported verified production archive into local development. Do not run seed or migrations before inspecting the imported data."
  exit 0
fi

# Preserve the staging database with its own verified predeploy backup before
# replacing it. This also makes a concurrent deploy wait on the same lock.
configure_state staging
"$root/deploy/aws-predeploy-backup.sh" staging
stage_vars="$infra/environments/staging.tfvars"
[[ -f "$stage_vars" ]] || { echo "Missing $stage_vars." >&2; exit 2; }
stage_host="$(terraform -chdir="$infra" output -raw instance_public_ip)"
key_path="$(terraform -chdir="$infra" console -var-file="$stage_vars" <<< 'var.ssh_public_key_path' | tr -d '\"')"
private_key="${key_path%.pub}"
[[ -f "$private_key" ]] || { echo "Private SSH key not found: $private_key" >&2; exit 2; }
ssh_opts=(-i "$private_key" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
remote_archive="/var/tmp/nucb-production-${sha256}.dump"
scp "${ssh_opts[@]}" "$archive" "ec2-user@$stage_host:$remote_archive"
ssh "${ssh_opts[@]}" "ec2-user@$stage_host" "sudo env ARCHIVE='$remote_archive' flock -w 600 /var/lock/nucb-backup.lock bash -s" <<'REMOTE' | tee "$temp_dir/staging-restore.log"
set -euo pipefail
cd /opt/nucb
compose=(docker compose -f app/deploy/compose.ec2.yaml --env-file .env)
container="$("${compose[@]}" ps -q db)"
cleanup() {
  "${compose[@]}" exec -T db rm -f /tmp/production.dump </dev/null || true
  "${compose[@]}" up -d app >/dev/null 2>&1 || true
  rm -f "$ARCHIVE"
}
trap cleanup EXIT
test -s "$ARCHIVE"
docker cp "$ARCHIVE" "$container:/tmp/production.dump"
"${compose[@]}" exec -T db pg_restore --list /tmp/production.dump </dev/null >/dev/null
"${compose[@]}" stop app
"${compose[@]}" exec -T db psql -U nucb -d postgres -v ON_ERROR_STOP=1 <<'SQL'
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'nucb' AND pid <> pg_backend_pid();
DROP DATABASE nucb;
CREATE DATABASE nucb OWNER nucb;
SQL
"${compose[@]}" exec -T db pg_restore -U nucb -d nucb --exit-on-error --no-owner --no-acl /tmp/production.dump </dev/null
"${compose[@]}" up -d app
for _ in {1..30}; do
  if "${compose[@]}" exec -T app node -e 'const r = await fetch("http://127.0.0.1:3000/health/ready"); if (!r.ok) process.exit(1)' </dev/null >/dev/null 2>&1; then
    echo "Staging restore and readiness check passed."
    exit 0
  fi
  sleep 2
done
echo "Staging did not become ready after import." >&2
exit 1
REMOTE
grep -Fxq 'Staging restore and readiness check passed.' "$temp_dir/staging-restore.log"
echo "Imported verified production archive $object_key into staging."
