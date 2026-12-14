#!/usr/bin/env bash
set -euo pipefail

region="${1:-us-west-2}"
environment="${2:-staging}"
if [[ "$environment" != "staging" && "$environment" != "production" ]]; then
  echo "Usage: deploy/aws-bootstrap-state.sh [aws-region] [staging|production]" >&2
  exit 2
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
infra="$root/infra/aws"
source "$root/deploy/aws-target.sh"
verify_aws_target
bucket="$state_bucket"

aws s3api create-bucket \
  --bucket "$bucket" \
  --region "$region" \
  --create-bucket-configuration "LocationConstraint=$region" 2>/dev/null || true
aws s3api put-bucket-versioning --bucket "$bucket" --versioning-configuration Status=Enabled
aws s3api put-public-access-block --bucket "$bucket" --public-access-block-configuration 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true'
aws s3api put-bucket-encryption --bucket "$bucket" --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

cat > "$infra/backend.hcl" <<EOF
bucket       = "$bucket"
key          = "nucb/$environment/terraform.tfstate"
region       = "$region"
encrypt      = true
use_lockfile = true
EOF

echo "Created or verified $bucket and wrote infra/aws/backend.hcl."
