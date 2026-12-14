#!/usr/bin/env bash
# Development refresh, distinct from the unmigrated recovery import in deploy/.
set -euo pipefail
umask 077

usage() {
  cat <<'USAGE'
Usage: ./scripts/pull-prod-db.sh --replace-local [--profile NAME]
       ./scripts/pull-prod-db.sh --assets-only [--profile NAME]

Take a fresh verified production backup, save the current local database,
replace local Postgres with production, and apply this checkout's migrations.
Copy production images/uploads into the local filesystem store as well.
Use --assets-only to fetch missing images without replacing the database.
Stop the local API/dev server before running. Production stays online.

Requires Docker, Node 24, pnpm install, AWS CLI credentials, jq, and the SSH
key configured in infra/aws/environments/production.tfvars. Source env-deploy.sh
for AWS_PROFILE and NUCB_AWS_ACCOUNT_ID. Use --profile to select another profile
for the same account. Expired SSO sessions trigger aws sso login.
Database dumps are kept under _local/backups/.
S3 is read only; the local API uses its own filesystem copy of assets.
USAGE
}

aws_profile="${AWS_PROFILE:-}"
replace_local=0
assets_only=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --replace-local) replace_local=1; shift;;
    --assets-only) assets_only=1; shift;;
    --profile)
      [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || { usage >&2; exit 2; }
      aws_profile="$2"; shift 2;;
    --help|-h) usage; exit 0;;
    *) usage >&2; exit 2;;
  esac
done
[[ "$replace_local" != "$assets_only" ]] || { usage >&2; exit 2; }

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
export AWS_PROFILE="$aws_profile"
# An inherited AWS_DEFAULT_PROFILE must not select a different account.
export AWS_DEFAULT_PROFILE="$aws_profile"
bash "$root/deploy_confirm_env.sh"
for tool in aws docker jq node pnpm ssh; do
  command -v "$tool" >/dev/null || { echo "Missing required command: $tool" >&2; exit 2; }
done
if command -v sha256sum >/dev/null; then
  sha256_of() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null; then
  sha256_of() { shasum -a 256 "$1" | awk '{print $1}'; }
else
  echo "Install sha256sum or shasum first." >&2; exit 2
fi
[[ -x node_modules/.bin/dotenv && -x packages/database/node_modules/.bin/prisma && -x apps/api/node_modules/.bin/tsx ]] || {
  echo "Run pnpm install first." >&2; exit 2;
}
[[ -f .env ]] || { cp .env.example .env; echo "Created .env from .env.example"; }

# Match the API's dotenv precedence, including an exported DATABASE_URL. Never
# let a production URL or a connection-string host override reach migrations.
pnpm exec dotenv -e "$root/.env" -- node --input-type=module <<'JS'
let valid = false;
try {
  const url = new URL(process.env.DATABASE_URL);
  valid = ["postgres:", "postgresql:"].includes(url.protocol)
    && ["localhost", "127.0.0.1"].includes(url.hostname)
    && (url.port === "" || url.port === "5432")
    && url.pathname === "/nucb"
    && url.username === "nucb" && url.password === "nucb"
    && !url.hash
    && [...url.searchParams].every(([key, value]) => key === "schema" && value === "public");
} catch {}
if (!valid) {
  console.error("Refusing import: effective DATABASE_URL must point to the local Compose database (nucb:nucb, localhost:5432/nucb, schema public).");
  process.exit(2);
}
if (process.env.ASSET_S3_BUCKET) {
  console.error("Unset ASSET_S3_BUCKET in your shell/.env so the local API uses the filesystem asset store.");
  process.exit(2);
}
JS

# A local connection string alone is insufficient if Docker targets a remote
# daemon. Pin both the daemon and Compose file/project before doing any writes.
docker_endpoint="${DOCKER_HOST:-}"
if [[ -z "$docker_endpoint" ]]; then
  docker_endpoint="$(docker context inspect "$(docker context show)" --format '{{.Endpoints.docker.Host}}')"
fi
case "$docker_endpoint" in unix:///*) ;; *)
  echo "Refusing import: Docker must use a local Unix socket, not a remote daemon." >&2; exit 2;;
esac
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
project_name="$(basename "$root" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
compose=(docker --host "$docker_endpoint" compose --project-directory "$root"
  --project-name "$project_name" --file "$root/compose.yaml" --env-file /dev/null)
docker --host "$docker_endpoint" info >/dev/null

vars="$root/infra/aws/environments/production.tfvars"
[[ -f "$vars" ]] || { echo "Missing $vars." >&2; exit 2; }
echo "Using AWS profile $AWS_PROFILE..."
if ! account_id="$(aws sts get-caller-identity --query Account --output text)"; then
  echo "AWS authentication failed for $AWS_PROFILE; starting SSO login..."
  aws sso login --profile "$AWS_PROFILE"
  account_id="$(aws sts get-caller-identity --query Account --output text)"
fi
[[ "$account_id" == "$NUCB_AWS_ACCOUNT_ID" ]] || {
  echo "Refusing pull: profile $AWS_PROFILE uses AWS account $account_id; expected $NUCB_AWS_ACCOUNT_ID. Select the correct credentials with --profile NAME." >&2
  exit 2
}

mkdir -p "$root/_local/backups"
backup_dir="$(mktemp -d "$root/_local/backups/prod-pull-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")"
local_replaced=0
report_failure() {
  status=$?
  if [[ "$status" != 0 ]]; then
    echo "Pull failed. Backup files retained at: $backup_dir" >&2
    if [[ "$local_replaced" == 1 ]]; then
      echo "Local data may have been replaced. The previous database is in local-before-pull.dump; keep the dev server stopped until the restore/migration error is resolved." >&2
    fi
  fi
}
trap report_failure EXIT

sync_assets() {
  local asset_bucket asset_region
  asset_bucket="$(sed -n 's/^production asset bucket: //p' "$backup_dir/production-backup.log" | tail -n 1)"
  asset_region="$(sed -n 's/^production asset region: //p' "$backup_dir/production-backup.log" | tail -n 1)"
  [[ "$asset_bucket" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ && "$asset_region" =~ ^[a-z]{2}(-[a-z0-9]+)+-[0-9]+$ ]] || {
    echo "Production host did not report a valid asset bucket and region." >&2; return 1;
  }
  DATABASE_URL='postgresql://nucb:nucb@127.0.0.1:5432/nucb?schema=public' AWS_REGION="$asset_region" \
    pnpm exec dotenv -e "$root/.env" -- pnpm --filter @nucb/api exec tsx src/sync-production-assets.ts "$asset_bucket"
}

if [[ "$assets_only" == 1 ]]; then
  "$root/deploy/backup-production.sh" --storage-only 2>&1 | tee "$backup_dir/production-backup.log"
  sync_assets
  echo "Production assets copied locally. The database was not replaced; refresh the page."
  exit 0
fi

echo "Taking a fresh verified production backup..."
"$root/deploy/backup-production.sh" 2>&1 | tee "$backup_dir/production-backup.log"
# Use the bucket actually configured on the production host, rather than
# guessing from account-wide bucket names (which can include old deployments).
prod_bucket="$(sed -n 's/^production backup bucket: //p' "$backup_dir/production-backup.log" | tail -n 1)"
[[ "$prod_bucket" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || {
  echo "Could not read a valid backup bucket from the production host; stopping." >&2; exit 1;
}
object_key="$(sed -n 's/^verified backup: //p' "$backup_dir/production-backup.log" | tail -n 1)"
case "$object_key" in nucb/production/*.dump) ;; *)
  echo "Could not identify the newly verified production backup; stopping." >&2; exit 1;;
esac
manifest_uri="s3://${prod_bucket}/${object_key%.dump}.verified.json"
aws s3 cp "$manifest_uri" "$backup_dir/production.verified.json" --only-show-errors
sha256="$(jq -er --arg key "$object_key" '
  select(.objectKey == $key and .verification == "restored-sentinel-exact-match")
  | .sha256 | select(type == "string" and test("^[a-f0-9]{64}$"))
' "$backup_dir/production.verified.json")"
aws s3 cp "s3://${prod_bucket}/${object_key}" "$backup_dir/production.dump" --only-show-errors
[[ -s "$backup_dir/production.dump" && "$(sha256_of "$backup_dir/production.dump")" == "$sha256" ]] || {
  echo "Production archive is empty or its checksum differs from the verified manifest." >&2; exit 1;
}

"${compose[@]}" up -d --wait postgres
[[ "$("${compose[@]}" port postgres 5432)" == 127.0.0.1:5432 ]] || {
  echo "Local Compose port does not match the migration target; stopping." >&2; exit 1;
}
echo "Saving the current local database to $backup_dir/local-before-pull.dump..."
"${compose[@]}" exec -T postgres pg_dump -U nucb -Fc --no-owner --no-acl nucb \
  > "$backup_dir/local-before-pull.dump.partial"
[[ -s "$backup_dir/local-before-pull.dump.partial" ]]
mv "$backup_dir/local-before-pull.dump.partial" "$backup_dir/local-before-pull.dump"

echo "Replacing local nucb with $object_key..."
local_replaced=1
"${compose[@]}" exec -T postgres psql -U nucb -d postgres -v ON_ERROR_STOP=1 <<'SQL'
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'nucb' AND pid <> pg_backend_pid();
DROP DATABASE nucb;
CREATE DATABASE nucb OWNER nucb;
SQL
"${compose[@]}" exec -T postgres pg_restore -U nucb -d nucb \
  --single-transaction --exit-on-error --no-owner --no-acl < "$backup_dir/production.dump"

echo "Applying pending migrations to local nucb..."
DATABASE_URL='postgresql://nucb:nucb@127.0.0.1:5432/nucb?schema=public' \
  pnpm --filter @nucb/database prisma:migrate
pnpm --filter @nucb/database prisma:generate
"${compose[@]}" exec -T postgres psql -U nucb -d nucb -v ON_ERROR_STOP=1 -c 'SELECT 1' >/dev/null
sync_assets

echo "Production database copied and migrated locally. Backups: $backup_dir"
echo "Start the preview with pnpm dev (http://localhost:5183). Do not use ./dev.sh; it runs seed data."
echo "Sign in with your production credentials. Images/uploads use the local filesystem copy."
