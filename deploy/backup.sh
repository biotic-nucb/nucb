#!/usr/bin/env bash
# A backup is only successful after its S3 bytes restore into a new PostgreSQL
# instance and contain the sentinel committed through the running application.
set -Eeuo pipefail

reason="${1:-daily}"
case "$reason" in daily|predeploy) ;; *) echo "Usage: $0 <daily|predeploy>" >&2; exit 2;; esac

root=/opt/nucb
app_dir="$root/app"
compose=(docker compose -f "$app_dir/deploy/compose.ec2.yaml" --env-file "$root/.env")
run_id="$(cat /proc/sys/kernel/random/uuid)"
started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
timestamp="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
stage=initializing
completed=0
sentinel_live=0
restore_container="nucb-backup-restore-${run_id}"
restore_volume="nucb-backup-restore-${run_id}"
restore_container_created=0
restore_volume_created=0
temp_dir=""
archive=""
download=""
manifest=""

source "$root/.env"
: "${BACKUP_S3_BUCKET:?BACKUP_S3_BUCKET is required}"
: "${BACKUP_S3_PREFIX:?BACKUP_S3_PREFIX is required}"
: "${NUCB_DEPLOYMENT_ENVIRONMENT:?NUCB_DEPLOYMENT_ENVIRONMENT is required}"
case "$BACKUP_S3_PREFIX" in */) ;; *) BACKUP_S3_PREFIX="$BACKUP_S3_PREFIX/";; esac
archive_key="${BACKUP_S3_PREFIX}${timestamp}-${run_id}.dump"
manifest_key="${archive_key%.dump}.verified.json"
archive_uri="s3://${BACKUP_S3_BUCKET}/${archive_key}"
manifest_uri="s3://${BACKUP_S3_BUCKET}/${manifest_key}"

log() {
  local outcome="$1" message="$2"
  mkdir -p /var/log/nucb
  printf '{"timestamp":"%s","runId":"%s","reason":"%s","stage":"%s","outcome":"%s","archiveKey":"%s","message":"%s"}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$run_id" "$reason" "$stage" "$outcome" "$archive_key" "${message//\"/\\\"}" \
    >> /var/log/nucb/backup.jsonl
  logger -t nucb-backup -- "run_id=$run_id reason=$reason stage=$stage outcome=$outcome archive_key=$archive_key $message" || true
}

metric() {
  local name="$1" value="$2"
  aws cloudwatch put-metric-data --region "${AWS_REGION:-us-west-2}" --namespace Nucb/Backups \
    --metric-data "MetricName=${name},Dimensions=[{Name=Environment,Value=${NUCB_DEPLOYMENT_ENVIRONMENT}},{Name=Reason,Value=${reason}}],Value=${value},Unit=Count" \
    >/dev/null
}

api_insert() {
  local id="$1" value="$2"
  "${compose[@]}" exec -T app node -e '
const [id, value] = process.argv.slice(1);
const controller = new AbortController();
setTimeout(() => controller.abort(), 20_000).unref();
const response = await fetch("http://127.0.0.1:3000/internal/backup-sentinels", {
  method: "POST", signal: controller.signal,
  headers: { "content-type": "application/json", "x-nucb-backup-token": process.env.BACKUP_SENTINEL_TOKEN ?? "" },
  body: JSON.stringify({ id, value }),
});
if (!response.ok) throw new Error(`sentinel insert returned ${response.status}`);
const body = await response.json();
if (body.id !== id || body.value !== value) throw new Error("sentinel insert response mismatch");
' "$id" "$value" >/dev/null
}

api_delete() {
  local id="$1"
  "${compose[@]}" exec -T app node -e '
const [id] = process.argv.slice(1);
const controller = new AbortController();
setTimeout(() => controller.abort(), 20_000).unref();
const response = await fetch(`http://127.0.0.1:3000/internal/backup-sentinels/${id}`, {
  method: "DELETE", signal: controller.signal,
  headers: { "x-nucb-backup-token": process.env.BACKUP_SENTINEL_TOKEN ?? "" },
});
if (!response.ok) throw new Error(`sentinel delete returned ${response.status}`);
' "$id" >/dev/null
}

cleanup() {
  local status="$?"
  local failed_stage="$stage"
  local cleanup_failed=0
  set +e
  if [[ "$restore_container_created" == 1 ]] && ! docker rm -f "$restore_container" >/dev/null 2>&1; then cleanup_failed=1; fi
  if [[ "$restore_volume_created" == 1 ]] && ! docker volume rm -f "$restore_volume" >/dev/null 2>&1; then cleanup_failed=1; fi
  if [[ -n "$temp_dir" ]] && ! rm -rf "$temp_dir"; then cleanup_failed=1; fi
  if [[ "$sentinel_live" == 1 ]]; then
    stage=sentinel_cleanup
    if ! api_delete "$sentinel_id"; then
      log warning "live sentinel cleanup failed"
      cleanup_failed=1
    fi
  fi
  if [[ "$cleanup_failed" == 1 ]]; then
    log warning "backup cleanup did not complete"
    metric BackupCleanupFailed 1 || log warning "cleanup-failure metric could not be delivered"
  fi
  if [[ "$status" != 0 && "$completed" != 1 ]]; then
    stage="$failed_stage"
    log failure "backup failed"
    metric BackupFailed 1 || log warning "failure metric could not be delivered"
    metric BackupVerified 0 || true
  fi
  exit "$status"
}
trap cleanup EXIT

exec 9>/var/lock/nucb-backup.lock
if ! flock -w "${BACKUP_LOCK_TIMEOUT_SECONDS:-600}" 9; then
  stage=lock
  log failure "backup lock acquisition timed out"
  exit 1
fi

stage=preflight
log started "verified backup started"
"${compose[@]}" exec -T db pg_isready -U nucb -d nucb >/dev/null
db_bytes="$("${compose[@]}" exec -T db psql -At -U nucb -d nucb -c 'SELECT pg_database_size(current_database())')"
[[ "$db_bytes" =~ ^[0-9]+$ ]] || { log failure "could not determine database size"; exit 1; }
temp_dir="$(mktemp -d /var/tmp/nucb-backup.XXXXXX)"
available_bytes="$(( $(df -k --output=avail "$temp_dir" | tail -n 1) * 1024 ))"
required_bytes="$(( db_bytes * 4 + 1024 * 1024 * 1024 ))"
if (( available_bytes < required_bytes )); then
  log failure "insufficient local disk for two archives and isolated restore"
  exit 1
fi

sentinel_id="$(cat /proc/sys/kernel/random/uuid)"
sentinel_value="$(openssl rand -hex 32)"
stage=sentinel_insert
api_insert "$sentinel_id" "$sentinel_value"
sentinel_live=1
log success "committed sentinel inserted"

archive="$temp_dir/${run_id}.dump"
download="$temp_dir/${run_id}.download.dump"
stage=dump
timeout "${BACKUP_DUMP_TIMEOUT_SECONDS:-1800}" "${compose[@]}" exec -T db \
  pg_dump -U nucb -Fc --no-owner --no-acl nucb > "$archive"
[[ -s "$archive" ]] || { log failure "custom-format dump is missing or empty"; exit 1; }
sha256="$(sha256sum "$archive" | awk '{print $1}')"
size="$(wc -c < "$archive" | tr -d ' ')"
[[ "$sha256" =~ ^[a-f0-9]{64}$ && "$size" -gt 0 ]] || { log failure "invalid dump checksum or size"; exit 1; }

stage=upload
# If an astronomically unlikely run-id collision occurs, fail rather than
# replace an object that might already be a recovery artifact.
timeout "${BACKUP_TRANSFER_TIMEOUT_SECONDS:-1800}" aws s3api put-object \
  --bucket "$BACKUP_S3_BUCKET" --key "$archive_key" --body "$archive" --if-none-match '*' >/dev/null
stage=download
timeout "${BACKUP_TRANSFER_TIMEOUT_SECONDS:-1800}" aws s3 cp "$archive_uri" "$download" --only-show-errors
[[ -s "$download" ]] || { log failure "downloaded archive is missing or empty"; exit 1; }
download_sha256="$(sha256sum "$download" | awk '{print $1}')"
[[ "$download_sha256" == "$sha256" ]] || { log failure "downloaded archive checksum mismatch"; exit 1; }

stage=restore_start
docker volume create "$restore_volume" >/dev/null
restore_volume_created=1
restore_container_created=1
docker run -d --name "$restore_container" --mount "source=$restore_volume,target=/var/lib/postgresql/data" \
  --memory "${BACKUP_RESTORE_MEMORY:-768m}" --cpus "${BACKUP_RESTORE_CPUS:-1}" \
  -e POSTGRES_DB=nucb -e POSTGRES_USER=nucb -e POSTGRES_PASSWORD="${POSTGRES_PASSWORD}" \
  postgres:17.6-alpine >/dev/null
# The postgres image first runs a temporary init server that listens only on the
# unix socket, then restarts as the real server. Wait over TCP, which only the
# real server serves, or pg_restore races the restart.
for _ in {1..90}; do
  if docker exec "$restore_container" pg_isready -h 127.0.0.1 -U nucb -d nucb >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$restore_container" pg_isready -h 127.0.0.1 -U nucb -d nucb >/dev/null
docker cp "$download" "$restore_container:/tmp/backup.dump"
stage=restore
timeout "${BACKUP_RESTORE_TIMEOUT_SECONDS:-1800}" docker exec "$restore_container" \
  pg_restore -U nucb -d nucb --exit-on-error --no-owner --no-acl /tmp/backup.dump
stage=verify
restored_value="$(docker exec "$restore_container" psql -At -U nucb -d nucb -v ON_ERROR_STOP=1 \
  -c "SELECT value FROM backup_sentinels WHERE id = '${sentinel_id}'::uuid")"
[[ "$restored_value" == "$sentinel_value" ]] || { log failure "restored sentinel does not exactly match"; exit 1; }

stage=manifest
manifest="$temp_dir/${run_id}.verified.json"
printf '{"runId":"%s","reason":"%s","timestamp":"%s","objectKey":"%s","sha256":"%s","size":%s,"verification":"restored-sentinel-exact-match"}\n' \
  "$run_id" "$reason" "$started_at" "$archive_key" "$sha256" "$size" > "$manifest"
timeout "${BACKUP_TRANSFER_TIMEOUT_SECONDS:-1800}" aws s3api put-object \
  --bucket "$BACKUP_S3_BUCKET" --key "$manifest_key" --body "$manifest" --if-none-match '*' >/dev/null
stage=signal
metric BackupVerified 1
completed=1
elapsed_seconds="$(( $(date -u +%s) - $(date -u -d "$started_at" +%s) ))"
log success "verified backup completed elapsed_seconds=$elapsed_seconds size=$size manifest_key=$manifest_key"
printf 'verified backup: %s\n' "$archive_key"
