#!/usr/bin/env bash
set -euo pipefail

environment="${1:?Usage: deploy/aws-upload.sh <staging|production> [fast] [preverified]}"
mode="${2:-full}"
preverified="${3:-}"
rollout="${NUCB_BACKUP_ROLLOUT:-}"
initialize_database="${NUCB_INITIALIZE_DATABASE:-0}"
if [[ "$mode" != "full" && "$mode" != "fast" ]]; then
  echo "Usage: deploy/aws-upload.sh <staging|production> [fast]" >&2
  exit 2
fi
case "$environment" in
  staging) version_environment=stag ;;
  production) version_environment=prod ;;
  *)
    echo "Usage: deploy/aws-upload.sh <staging|production> [fast]" >&2
    exit 2
    ;;
esac
if [[ "$initialize_database" != 0 && "$initialize_database" != 1 ]] || [[ "$initialize_database" == 1 && "$mode" == fast ]]; then
  echo "Database initialization requires a full deploy and NUCB_INITIALIZE_DATABASE=1." >&2
  exit 2
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
infra="$root/infra/aws"
vars="$infra/environments/$environment.tfvars"

if [[ ! -f "$vars" ]]; then
  echo "Missing $vars." >&2
  exit 2
fi
"$root/deploy/aws-terraform-init.sh" "$environment"

if [[ "$environment" == staging && "$preverified" != preverified ]]; then
  bash "$root/deploy/aws-start-staging.sh"
fi

host="$(terraform -chdir="$infra" output -raw instance_public_ip)"
prototype_url="$(terraform -chdir="$infra" output -raw prototype_url)"
asset_bucket="$(terraform -chdir="$infra" output -raw asset_bucket)"
api_public_url="${prototype_url%/}"
workspace_origin="$(terraform -chdir="$infra" output -raw workspace_origin)"
workspace_host="$(terraform -chdir="$infra" output -raw workspace_domain_name)"
key_path="$(terraform -chdir="$infra" console -var-file="$vars" <<< 'var.ssh_public_key_path' | tr -d '\"')"
private_key="${key_path%.pub}"
if [[ ! -f "$private_key" ]]; then
  echo "Expected the private SSH key next to $key_path; could not find $private_key." >&2
  exit 2
fi

ssh_opts=(-i "$private_key" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
echo "Waiting for SSH on $host..."
for _ in {1..36}; do
  if ssh "${ssh_opts[@]}" "ec2-user@$host" true 2>/dev/null; then
    break
  fi
  sleep 5
done
ssh "${ssh_opts[@]}" "ec2-user@$host" true

echo "Waiting for instance bootstrap on $host..."
for _ in {1..72}; do
  if ssh "${ssh_opts[@]}" "ec2-user@$host" 'test -f /opt/nucb/.env && test -w /opt/nucb/app && docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1' 2>/dev/null; then
    break
  fi
  sleep 5
done
ssh "${ssh_opts[@]}" "ec2-user@$host" 'test -f /opt/nucb/.env && test -w /opt/nucb/app && docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1'
runtime_env="env-$environment.sh"
printf -v runtime_env_command 'bash -c %q -- %q' \
  "$(<"$root/deploy/install-backend-env.sh")" "/opt/nucb/$runtime_env"
if ssh -n "${ssh_opts[@]}" "ec2-user@$host" "$runtime_env_command check"; then
  echo "Using existing backend configuration on $host."
else
  status=$?
  if [[ "$status" != 3 ]]; then
    exit "$status"
  fi
  if [[ ! -f "$root/$runtime_env" || ! -r "$root/$runtime_env" || ! -s "$root/$runtime_env" ]]; then
    echo "Fill in $runtime_env locally before uploading to an instance without backend configuration." >&2
    exit 1
  fi
  ssh -T "${ssh_opts[@]}" "ec2-user@$host" "$runtime_env_command install" < "$root/$runtime_env"
fi

# Build the image here rather than on the instance: a production web build
# needs more memory than a small instance can spare while it serves traffic.
remote_arch="$(ssh "${ssh_opts[@]}" "ec2-user@$host" 'uname -m')"
case "$remote_arch" in
  aarch64 | arm64) image_platform=linux/arm64 ;;
  x86_64) image_platform=linux/amd64 ;;
  *)
    echo "Unsupported instance architecture: $remote_arch" >&2
    exit 1
    ;;
esac
prototype_path="$(ssh "${ssh_opts[@]}" "ec2-user@$host" 'set -a; source /opt/nucb/.env; printf %s "$PROTOTYPE_PATH"')"
if [[ "$prototype_path" == "/" ]]; then
  vite_base_path="/"
  vite_api_url="/api/v1"
else
  vite_base_path="$prototype_path/"
  vite_api_url="$prototype_path/api/v1"
fi
git_sha="$(git -C "$root" rev-parse HEAD)"
deployed_at="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
version="$version_environment · $git_sha · $deployed_at"
echo "Building the $image_platform image locally ($version)..."
# Use working copies of tracked files so the build can include edits without including private local files.
git -C "$root" ls-files -z --cached |
  while IFS= read -r -d '' file; do
    if [[ -f "$root/$file" || -L "$root/$file" ]]; then
      printf '%s\0' "$file"
    fi
  done |
  tar -C "$root" -cf - --null -T - |
  docker buildx build --platform "$image_platform" --load --provenance=false --sbom=false \
  --build-arg "VITE_BASE_PATH=$vite_base_path" \
  --build-arg "VITE_API_URL=$vite_api_url" \
  --build-arg "VITE_NUCB_DEPLOYMENT_ENVIRONMENT=$environment" \
  --build-arg "VITE_NUCB_DEPLOYMENT_VERSION=$version" \
  --build-arg "VITE_NUCB_LEGAL_OPERATOR=${VITE_NUCB_LEGAL_OPERATOR:-}" \
  --build-arg "VITE_NUCB_LEGAL_CONTACT_EMAIL=${VITE_NUCB_LEGAL_CONTACT_EMAIL:-}" \
  -t nucb-prototype:incoming -

if [[ "$preverified" != "preverified" && "$rollout" != 1 ]]; then
  "$root/deploy/aws-predeploy-backup.sh" "$environment"
fi
if [[ "$rollout" == 1 && "$mode" != full ]]; then
  echo "NUCB_BACKUP_ROLLOUT=1 is only valid for the one-time full additive rollout." >&2
  exit 2
fi
if [[ "$rollout" == 1 ]]; then
  if ! ssh "${ssh_opts[@]}" "ec2-user@$host" 'test ! -e /opt/nucb/.verified-backup-rollout-complete'; then
    echo "The verified-backup rollout was already completed; refusing to bypass the normal predeploy gate." >&2
    exit 1
  fi
fi

# Application code ships in the image. Upload Compose and the host job scripts separately.
(
  cd "$root"
  rsync -azR -e "ssh -i '$private_key' -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10" \
    deploy/compose.ec2.yaml deploy/backup.sh deploy/install-backup.sh deploy/nucb-backup-wrapper.sh \
    deploy/install-email-check.sh \
    "ec2-user@$host:/opt/nucb/app/"
)

echo "Uploading the image to $host..."
docker save nucb-prototype:incoming | gzip -1 | ssh "${ssh_opts[@]}" "ec2-user@$host" 'gunzip | docker load'

remote_command=$(cat <<'EOF'
set -euo pipefail
cd /opt/nucb
deployment_api_public_url="$API_PUBLIC_URL"
deployment_workspace_origin="$WORKSPACE_ORIGIN"
deployment_workspace_host="$WORKSPACE_HOST"
deployment_asset_bucket="$ASSET_S3_BUCKET"
deployment_environment="$NUCB_DEPLOYMENT_ENVIRONMENT"
deployment_initialize_database="$INITIALIZE_DATABASE"
set -a
source .env
set +a
# The instance .env supplies secrets, but deployment-specific public values
# are passed by the uploader and must not be replaced by empty placeholders.
export API_PUBLIC_URL="$deployment_api_public_url"
export WORKSPACE_ORIGIN="$deployment_workspace_origin"
export WORKSPACE_HOST="$deployment_workspace_host"
export ASSET_S3_BUCKET="$deployment_asset_bucket"
export NUCB_DEPLOYMENT_ENVIRONMENT="$deployment_environment"
export INITIALIZE_DATABASE="$deployment_initialize_database"
# Persist the public URL so compose invocations that only read .env (the
# verified backup runner) resolve it instead of warning about a blank value.
if grep -q '^API_PUBLIC_URL=' .env; then
  sed -i "s|^API_PUBLIC_URL=.*|API_PUBLIC_URL=$API_PUBLIC_URL|" .env
else
  printf 'API_PUBLIC_URL=%s\n' "$API_PUBLIC_URL" >> .env
fi
for public_key in WORKSPACE_ORIGIN WORKSPACE_HOST; do
  public_value="${!public_key}"
  if grep -q "^$public_key=" .env; then
    sed -i "s|^$public_key=.*|$public_key=$public_value|" .env
  else
    printf '%s=%s\n' "$public_key" "$public_value" >> .env
  fi
done
if ! grep -q '^BACKUP_SENTINEL_TOKEN=' .env; then
  printf 'BACKUP_SENTINEL_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^BACKUP_S3_BUCKET=' .env; then
  printf 'BACKUP_S3_BUCKET=%s\n' "$BACKUP_S3_BUCKET" >> .env
fi
if ! grep -q '^BACKUP_S3_PREFIX=' .env; then
  printf 'BACKUP_S3_PREFIX=%s\n' "$BACKUP_S3_PREFIX" >> .env
fi
if ! grep -q '^NUCB_DEPLOYMENT_ENVIRONMENT=' .env; then
  printf 'NUCB_DEPLOYMENT_ENVIRONMENT=%s\n' "$NUCB_DEPLOYMENT_ENVIRONMENT" >> .env
fi
if ! grep -q '^AWS_REGION=' .env; then
  printf 'AWS_REGION=%s\n' "$AWS_REGION" >> .env
fi
chmod 600 .env
sudo app/deploy/install-backup.sh
if [[ "$PROTOTYPE_PATH" == "/" ]]; then
  vite_api_url="/api/v1"
else
  vite_api_url="$PROTOTYPE_PATH/api/v1"
fi
export vite_api_url
flock -w "${DEPLOY_LOCK_TIMEOUT_SECONDS:-600}" /var/lock/nucb-backup.lock bash -s <<'MUTATION'
set -euo pipefail
email_check_status="$(
  NUCB_APP_IMAGE=nucb-prototype:incoming docker compose -f app/deploy/compose.ec2.yaml --env-file .env \
    run --rm -T --no-deps app /bin/sh -ec '
      /bin/sh /app/confirm_env.sh
      if [ "$NUCB_DEPLOYMENT_ENVIRONMENT" = production ]; then
        node apps/api/dist/auth/email.js --check-config
      fi
    ' </dev/null
)"
docker tag nucb-prototype:incoming nucb-prototype:latest
docker compose -f app/deploy/compose.ec2.yaml --env-file .env up -d db
until docker compose -f app/deploy/compose.ec2.yaml --env-file .env exec -T db pg_isready -U nucb -d nucb </dev/null; do sleep 3; done
if [[ "$DEPLOY_MODE" != "fast" ]]; then
  docker compose -f app/deploy/compose.ec2.yaml --env-file .env run --rm app packages/database/node_modules/.bin/tsx packages/database/src/migrate-deploy.ts </dev/null
  if [[ "$INITIALIZE_DATABASE" == 1 ]]; then
    docker compose -f app/deploy/compose.ec2.yaml --env-file .env run --rm app packages/database/node_modules/.bin/tsx packages/database/src/initialize.ts --if-empty </dev/null
  fi
fi
echo "Recreating application container..."
docker compose -f app/deploy/compose.ec2.yaml --env-file .env up -d --force-recreate app
expected_image="$(docker image inspect nucb-prototype:latest --format '{{.Id}}')"
app_container="$(docker compose -f app/deploy/compose.ec2.yaml --env-file .env ps -q app)"
running_image="$(docker inspect "$app_container" --format '{{.Image}}')"
if [[ "$running_image" != "$expected_image" ]]; then
  echo "Application container did not start the rebuilt image." >&2
  exit 1
fi
app_ready=false
for _ in {1..30}; do
  if curl -fsS "http://127.0.0.1:8080$vite_api_url/openapi.json" >/dev/null 2>&1; then
    app_ready=true
    break
  fi
  sleep 2
done
if [[ "$app_ready" != true ]]; then
  echo "Application health check failed after 60 seconds." >&2
  docker compose -f app/deploy/compose.ec2.yaml --env-file .env ps app >&2 || true
  docker compose -f app/deploy/compose.ec2.yaml --env-file .env logs --no-color --tail 100 app >&2 || true
  exit 1
fi
echo "Application health check passed."
if [[ "$NUCB_DEPLOYMENT_ENVIRONMENT" == production ]]; then
  sudo bash app/deploy/install-email-check.sh "$email_check_status" </dev/null
fi
MUTATION
EOF
)
printf -v quoted_workspace_origin '%q' "$workspace_origin"
printf -v quoted_workspace_host '%q' "$workspace_host"
printf -v quoted_api_public_url '%q' "$api_public_url"
printf -v quoted_asset_bucket '%q' "$asset_bucket"
printf -v quoted_deployment_environment '%q' "$environment"
backup_bucket="$(terraform -chdir="$infra" output -raw backup_bucket)"
backup_prefix="nucb/$environment"
aws_region="$(terraform -chdir="$infra" console -var-file="$vars" <<< 'var.aws_region' | tr -d '\"')"
printf -v quoted_backup_bucket '%q' "$backup_bucket"
printf -v quoted_backup_prefix '%q' "$backup_prefix"
printf -v quoted_aws_region '%q' "$aws_region"
ssh "${ssh_opts[@]}" "ec2-user@$host" "WORKSPACE_ORIGIN=$quoted_workspace_origin WORKSPACE_HOST=$quoted_workspace_host API_PUBLIC_URL=$quoted_api_public_url ASSET_S3_BUCKET=$quoted_asset_bucket NUCB_DEPLOYMENT_ENVIRONMENT=$quoted_deployment_environment BACKUP_S3_BUCKET=$quoted_backup_bucket BACKUP_S3_PREFIX=$quoted_backup_prefix AWS_REGION=$quoted_aws_region DEPLOY_MODE=$mode INITIALIZE_DATABASE=$initialize_database bash -s" <<<"$remote_command"
if [[ "$rollout" == 1 ]]; then
  echo "Running the first verified backup after the explicit additive rollout..."
  "$root/deploy/aws-predeploy-backup.sh" "$environment"
  ssh "${ssh_opts[@]}" "ec2-user@$host" 'touch /opt/nucb/.verified-backup-rollout-complete'
fi
printf '%s\n' "$prototype_url"
