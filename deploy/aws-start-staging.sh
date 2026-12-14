#!/usr/bin/env bash
set -euo pipefail

# Call after selecting the staging Terraform backend.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
infra="$root/infra/aws"
source "$root/deploy/aws-target.sh"
verify_aws_target
instance_id="$(terraform -chdir="$infra" output -raw instance_id)"
region="$(terraform -chdir="$infra" console -var-file="$infra/environments/staging.tfvars" <<< 'var.aws_region' | tr -d '"')"
ec2=(aws ec2 --region "$region")
state="$("${ec2[@]}" describe-instances --instance-ids "$instance_id" \
  --filters Name=tag:Environment,Values=staging \
  --query 'Reservations[0].Instances[0].State.Name' --output text)"

if [[ "$state" == stopping ]]; then
  echo "Waiting for staging instance $instance_id to finish stopping..."
  "${ec2[@]}" wait instance-stopped --instance-ids "$instance_id"
  state=stopped
fi

case "$state" in
  running) exit 0 ;;
  stopped)
    echo "Starting staging instance $instance_id..."
    "${ec2[@]}" start-instances --instance-ids "$instance_id" >/dev/null
    ;;
  pending) ;;
  *)
    echo "Cannot start staging instance $instance_id from state '$state'. Check the instance and its Environment tag." >&2
    exit 1
    ;;
esac

echo "Waiting for staging instance $instance_id to run..."
"${ec2[@]}" wait instance-running --instance-ids "$instance_id"
