#!/usr/bin/env bash
set -euo pipefail

environment="${1:?Usage: deploy/aws-deploy.sh <staging|production>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
infra="$root/infra/aws"
vars="$infra/environments/$environment.tfvars"

if [[ ! -f "$vars" ]]; then
  echo "Missing $vars. Copy the matching .example file and set the secret path and SSH settings." >&2
  exit 2
fi

"$root/deploy/aws-terraform-init.sh" "$environment"
if [[ "$environment" == production ]]; then
  alert_email="$(terraform -chdir="$infra" console -var-file="$vars" <<< 'var.backup_alert_email' | tr -d '"')"
  if [[ "$alert_email" == null || -z "$alert_email" ]]; then
    echo "Set backup_alert_email in $vars before a production deploy." >&2
    exit 2
  fi
fi
state_key="nucb/$environment/terraform.tfstate"
source "$root/deploy/aws-target.sh"
recorded_state="$(aws s3api list-objects-v2 --bucket "$state_bucket" --prefix "$state_key" \
  --query "Contents[?Key=='$state_key'].Key | [0]" --output text)"
if [[ "$recorded_state" == "$state_key" ]]; then
  if ! terraform -chdir="$infra" state show aws_instance.app >/dev/null; then
    echo "Production/staging state exists but has no readable EC2 instance. Refusing bootstrap and deploy." >&2
    exit 1
  fi
  rollout="${NUCB_BACKUP_ROLLOUT:-}"
  if [[ "$rollout" != 1 ]]; then
    if [[ "$environment" == staging ]]; then
      bash "$root/deploy/aws-start-staging.sh"
    fi
    "$root/deploy/aws-predeploy-backup.sh" "$environment"
  else
    echo "Explicit verified-backup rollout: applying only after the plan confirms no instance replacement."
  fi
  plan_file="$(mktemp)"
  trap 'rm -f "$plan_file"' EXIT
  terraform -chdir="$infra" plan -out="$plan_file" -var-file="$vars"
  if terraform -chdir="$infra" show -json "$plan_file" | jq -e '
    [.resource_changes[] | select(.address == "aws_instance.app") | .change.actions[] | select(. == "delete" or . == "create")] | length > 0
  ' >/dev/null; then
    echo "Terraform would replace the EC2 instance. Refusing ordinary deploy; use a separate restore/migration procedure with the verified predeploy artifact." >&2
    exit 1
  fi
  terraform -chdir="$infra" apply -auto-approve "$plan_file"
  if [[ "$rollout" == 1 ]]; then
    exec env NUCB_BACKUP_ROLLOUT=1 "$root/deploy/aws-upload.sh" "$environment" full
  fi
  exec "$root/deploy/aws-upload.sh" "$environment" full preverified
fi
if [[ "${NUCB_BOOTSTRAP:-}" != 1 ]]; then
  echo "No existing environment is recorded. Set NUCB_BOOTSTRAP=1 only for an intentional first installation." >&2
  exit 2
fi
if [[ "${NUCB_BACKUP_ROLLOUT:-}" == 1 ]]; then
  echo "NUCB_BACKUP_ROLLOUT=1 is for a legacy existing host, not a first installation." >&2
  exit 2
fi
terraform -chdir="$infra" apply -auto-approve -var-file="$vars"
exec env NUCB_INITIALIZE_DATABASE=1 "$root/deploy/aws-upload.sh" "$environment" full preverified
