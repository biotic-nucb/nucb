#!/usr/bin/env bash
set -euo pipefail

environment="${1:?Usage: deploy/aws-terraform-init.sh <staging|production>}"
if [[ "$environment" != staging && "$environment" != production ]]; then
  echo "Environment must be staging or production." >&2
  exit 2
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
infra="$root/infra/aws"
source "$root/deploy/aws-target.sh"
if [[ ! -f "$infra/backend.hcl" ]]; then
  echo "Missing $infra/backend.hcl. Run deploy/aws-bootstrap-state.sh first." >&2
  exit 2
fi

verify_aws_target

# The local .terraform directory remembers the last backend. Always select the
# environment's own key explicitly, without migrating or copying another state.
state_key="nucb/$environment/terraform.tfstate"
echo "Selecting AWS account $expected_account_id, Terraform state $state_key"
terraform -chdir="$infra" init -reconfigure \
  -backend-config="$infra/backend.hcl" \
  -backend-config="bucket=$state_bucket" \
  -backend-config="key=$state_key"

vars="$infra/environments/$environment.tfvars"
if [[ -f "$vars" ]]; then
  configured_environment="$(terraform -chdir="$infra" console -var-file="$vars" <<< 'var.environment' | tr -d '"')"
  if [[ "$configured_environment" != "$environment" ]]; then
    echo "Refusing deployment: $vars sets environment=$configured_environment, expected $environment." >&2
    exit 1
  fi
fi
