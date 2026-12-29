#!/bin/sh
# Copy to env-production.sh at the repository root before the first deploy.
# Use SES or SMTP. For SES on AWS, use the address from the ses_email_from Terraform output.
export PROBLEM_REPORT_EMAIL="" # Put the inbox that should receive production problem reports here.
export SES_EMAIL_FROM="" # Put the verified production SES sender here when using SES.
export NUCB_EMAIL_CHECK_TO="" # Optional operator inbox for the daily production SES email check.
export SMTP_HOST="" # Put the production SMTP server here when using SMTP.
export SMTP_PORT="587" # Put the SMTP port here.
export SMTP_SECURE="false" # Put true here for implicit TLS.
export SMTP_USER="" # Put the SMTP username here if authentication is required.
export SMTP_PASSWORD="" # Put the SMTP password here if authentication is required.
export EMAIL_FROM="" # Put the production sender address here when using SMTP.
