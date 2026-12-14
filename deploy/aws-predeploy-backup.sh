#!/usr/bin/env bash
set -euo pipefail

environment="${1:?Usage: deploy/aws-predeploy-backup.sh <staging|production>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
infra="$root/infra/aws"
vars="$infra/environments/$environment.tfvars"
[[ -f "$vars" ]] || { echo "Missing $vars." >&2; exit 2; }
"$root/deploy/aws-terraform-init.sh" "$environment"

# A missing state entry is not interpreted as a failed backup. The caller must
# use the explicit bootstrap path for a genuinely new environment.
terraform -chdir="$infra" state show aws_instance.app >/dev/null 2>&1 || {
  echo "No existing instance is recorded; use NUCB_BOOTSTRAP=1 for a first installation." >&2
  exit 2
}
host="$(terraform -chdir="$infra" output -raw instance_public_ip)"
key_path="$(terraform -chdir="$infra" console -var-file="$vars" <<< 'var.ssh_public_key_path' | tr -d '\"')"
private_key="${key_path%.pub}"
[[ -f "$private_key" ]] || { echo "Private SSH key not found: $private_key" >&2; exit 2; }
ssh_opts=(-i "$private_key" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)

echo "Verifying the current application and database before predeploy backup on $host..."
readiness_check='set -euo pipefail
  cd /opt/nucb
  if ! test -x app/deploy/backup.sh; then
    echo "Verified-backup runner is not installed on this host. This is a legacy host; run the documented one-time additive rollout with NUCB_BACKUP_ROLLOUT=1." >&2
    exit 1
  fi
  if ! sudo test -x /usr/local/bin/nucb-backup; then
    echo "Stable backup wrapper is not installed on this host." >&2
    exit 1
  fi
  if ! docker compose -f app/deploy/compose.ec2.yaml --env-file .env ps --status running -q app | grep -q .; then
    echo "Current application container is not running; refusing predeploy backup." >&2
    exit 1
  fi
  if ! docker compose -f app/deploy/compose.ec2.yaml --env-file .env exec -T db pg_isready -U nucb -d nucb >/dev/null; then
    echo "Current database is not ready; refusing predeploy backup." >&2
    exit 1
  fi
  if ! docker compose -f app/deploy/compose.ec2.yaml --env-file .env exec -T app node -e "const r = await fetch(\"http://127.0.0.1:3000/health/ready\"); if (!r.ok) throw new Error(\`current app readiness returned \${r.status}\`)"; then
    echo "Current application readiness endpoint failed; refusing predeploy backup." >&2
    exit 1
  fi'

if [[ "$environment" == staging ]]; then
  # EC2 can be running while SSH and the application are still starting.
  for _ in {1..12}; do
    if ssh "${ssh_opts[@]}" "ec2-user@$host" "$readiness_check" >/dev/null 2>&1; then
      break
    fi
    sleep 5
  done
fi
ssh "${ssh_opts[@]}" "ec2-user@$host" "$readiness_check
  sudo /usr/local/bin/nucb-backup predeploy"
