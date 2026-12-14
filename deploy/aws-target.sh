# Shared by the AWS state bootstrap, Terraform init, and deploy scripts.
bash "$(dirname "${BASH_SOURCE[0]}")/../deploy_confirm_env.sh" || return
expected_account_id="$NUCB_AWS_ACCOUNT_ID"
state_bucket="nucb-terraform-state-$expected_account_id"

verify_aws_target() {
  local account_id
  account_id="$(aws --profile "$AWS_PROFILE" sts get-caller-identity --query Account --output text)" || return
  if [[ "$account_id" != "$expected_account_id" ]]; then
    echo "Refusing deployment: expected AWS account $expected_account_id, got $account_id." >&2
    return 1
  fi
}
