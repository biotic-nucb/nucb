#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
"$root/deploy/aws-terraform-init.sh" staging

task_host="$(terraform -chdir=infra/aws output -raw instance_public_ip)"
task_key="$(terraform -chdir=infra/aws console \
  -var-file=environments/staging.tfvars \
  <<< 'var.ssh_public_key_path' | tr -d '"')"

ssh -i "${task_key%.pub}" "ec2-user@${task_host}" <<'EOF'
set -euo pipefail
cd /opt/nucb
set -a
source .env
set +a
[[ "${NUCB_DEPLOYMENT_ENVIRONMENT:-}" == staging ]]
docker compose -f app/deploy/compose.ec2.yaml --env-file .env \
  run --rm -T --no-deps app /bin/sh /app/confirm_env.sh </dev/null

docker compose -f app/deploy/compose.ec2.yaml --env-file .env down
docker volume rm deploy_postgres-data
docker compose -f app/deploy/compose.ec2.yaml --env-file .env up -d db

until docker compose -f app/deploy/compose.ec2.yaml --env-file .env \
  exec -T db pg_isready -U nucb -d nucb; do sleep 2; done

docker compose -f app/deploy/compose.ec2.yaml --env-file .env run --rm app \
  packages/database/node_modules/.bin/tsx packages/database/src/migrate-deploy.ts

docker compose -f app/deploy/compose.ec2.yaml --env-file .env run --rm app \
  packages/database/node_modules/.bin/tsx packages/database/src/initialize.ts --if-empty

docker compose -f app/deploy/compose.ec2.yaml --env-file .env \
  up -d --force-recreate app
EOF
