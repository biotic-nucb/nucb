#!/usr/bin/env bash
# Copy to env-deploy.sh and fill in the values. deploy.sh sources it automatically.
# Source it in your shell before running standalone AWS helpers.
export AWS_PROFILE="" # Put the AWS CLI profile for this deployment here.
export NUCB_AWS_ACCOUNT_ID="" # Put the 12-digit AWS account that owns the deployment here.
