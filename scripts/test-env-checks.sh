#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for command in node caddy aws; do
  printf '#!/bin/sh\nprintf "unexpected command: %%s\\n" "$0" >&2\nexit 98\n' > "$tmp/$command"
  chmod +x "$tmp/$command"
done

check_failure() {
  expected=$1
  shift
  if "$@" >"$tmp/output" 2>&1; then
    printf 'Expected failure for %s\n' "$expected" >&2
    return 1
  fi
  if ! grep -Fq "$expected" "$tmp/output" || grep -Fq 'unexpected command:' "$tmp/output"; then
    cat "$tmp/output" >&2
    printf 'Expected an early error naming %s\n' "$expected" >&2
    return 1
  fi
}

failed=0
check_failure PROBLEM_REPORT_EMAIL env -i PATH="$tmp:$PATH" \
  NODE_ENV=production NUCB_DEPLOYMENT_ENVIRONMENT=production \
  DATABASE_HOST=db DATABASE_NAME=nucb DATABASE_USER=nucb DATABASE_PASSWORD=test \
  PROTOTYPE_PATH=/ SES_EMAIL_FROM=sender@example.com \
  /bin/sh "$root/deploy/docker-entrypoint.sh" || failed=1

check_failure PROBLEM_REPORT_EMAIL env -i NODE_ENV=production \
  DATABASE_URL=fixture SES_EMAIL_FROM=sender@example.com PROBLEM_REPORT_EMAIL='   ' \
  /bin/sh "$root/confirm_env.sh" || failed=1

check_failure EMAIL_FROM env -i NUCB_DEPLOYMENT_ENVIRONMENT=staging \
  DATABASE_URL=fixture PROBLEM_REPORT_EMAIL=reports@example.com SMTP_HOST=smtp.example.com \
  /bin/sh "$root/confirm_env.sh" || failed=1

check_failure SMTP_PASSWORD env -i NODE_ENV=production DATABASE_URL=fixture \
  PROBLEM_REPORT_EMAIL=reports@example.com SMTP_HOST=smtp.example.com \
  EMAIL_FROM=sender@example.com SMTP_USER=fixture \
  /bin/sh "$root/confirm_env.sh" || failed=1

deploy_root="$tmp/deploy-fixture"
mkdir -p "$deploy_root/deploy"
cp "$root/deploy.sh" "$root/deploy_confirm_env.sh" "$deploy_root/"
cat > "$deploy_root/deploy/aws-deploy.sh" <<'EOF'
#!/bin/sh
printf '%s %s %s %s\n' "$1" "${2:-full}" "$AWS_PROFILE" "$NUCB_AWS_ACCOUNT_ID"
EOF
cp "$deploy_root/deploy/aws-deploy.sh" "$deploy_root/deploy/aws-upload.sh"
chmod +x "$deploy_root/deploy/"*.sh

check_failure env-deploy.sh env -i PATH="$tmp:$PATH" \
  AWS_PROFILE=ambient NUCB_AWS_ACCOUNT_ID=999999999999 \
  /bin/bash "$deploy_root/deploy.sh" prod || failed=1
printf '%s\n' 'export AWS_PROFILE=fixture NUCB_AWS_ACCOUNT_ID=""' > "$deploy_root/env-deploy.sh"
check_failure NUCB_AWS_ACCOUNT_ID env -i PATH="$tmp:$PATH" \
  AWS_PROFILE=ambient NUCB_AWS_ACCOUNT_ID=999999999999 \
  /bin/bash "$deploy_root/deploy.sh" prod || failed=1
printf '%s\n' 'export AWS_PROFILE=fixture NUCB_AWS_ACCOUNT_ID=111111111111' > "$deploy_root/env-deploy.sh"
production=$(env -i PATH="$tmp:$PATH" /bin/bash "$deploy_root/deploy.sh" prod) || failed=1
[ "$production" = 'production full fixture 111111111111' ] || failed=1
staging=$(env -i PATH="$tmp:$PATH" /bin/bash "$deploy_root/deploy.sh" stag fast) || failed=1
[ "$(printf '%s\n' "$staging" | tail -n 1)" = 'staging fast fixture 111111111111' ] || failed=1

env -i DATABASE_URL=fixture /bin/sh "$root/confirm_env.sh" || failed=1
env -i NODE_ENV=production DATABASE_URL=fixture PROBLEM_REPORT_EMAIL=reports@example.com \
  SES_EMAIL_FROM=sender@example.com /bin/sh "$root/confirm_env.sh" || failed=1
env -i NUCB_DEPLOYMENT_ENVIRONMENT=staging DATABASE_URL=fixture \
  PROBLEM_REPORT_EMAIL=reports@example.com SMTP_HOST=smtp.example.com EMAIL_FROM=sender@example.com \
  /bin/sh "$root/confirm_env.sh" || failed=1
env -i PATH="$PATH" AWS_PROFILE=example NUCB_AWS_ACCOUNT_ID=111111111111 \
  /bin/bash "$root/deploy_confirm_env.sh" || failed=1

installer="$root/deploy/install-backend-env.sh"
remote_env="$tmp/env-production.sh"
printf '%s\n' 'export PROBLEM_REPORT_EMAIL="example@example.test"' > "$tmp/local-env"
status=0
/bin/bash "$installer" "$remote_env" check || status=$?
[ "$status" -eq 3 ] || failed=1
check_failure 'Backend configuration file is empty' /bin/bash "$installer" "$remote_env" install </dev/null || failed=1
[ ! -e "$remote_env" ] || failed=1
/bin/bash "$installer" "$remote_env" install < "$tmp/local-env" || failed=1
/bin/bash "$installer" "$remote_env" check || failed=1
case "$(LC_ALL=C ls -ld "$remote_env")" in
  -rw-------*) ;;
  *) failed=1 ;;
esac
printf '%s\n' 'export PROBLEM_REPORT_EMAIL="different@example.test"' |
  /bin/bash "$installer" "$remote_env" install || failed=1
cmp -s "$tmp/local-env" "$remote_env" || failed=1

# Simulate another deploy creating the destination between the last check and link.
cat > "$tmp/ln" <<'EOF'
#!/bin/sh
cat "$RACING_CONFIG" > "$3$(basename "$2")"
exec /bin/ln "$@"
EOF
chmod +x "$tmp/ln"
printf '%s\n' 'export PROBLEM_REPORT_EMAIL="other-deploy@example.test"' > "$tmp/racing-env"
PATH="$tmp:$PATH" RACING_CONFIG="$tmp/racing-env" \
  /bin/bash "$installer" "$tmp/env-staging.sh" install < "$tmp/local-env" || failed=1
cmp -s "$tmp/racing-env" "$tmp/env-staging.sh" || failed=1

exit "$failed"
