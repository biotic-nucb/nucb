#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 ]]; then
	echo "Usage: $0 <stag|prod> [fast]" >&2
	exit 2
fi

mode="${2:-full}"
if [[ "$mode" != "full" && "$mode" != "fast" ]]; then
	echo "Usage: $0 <stag|prod> [fast]" >&2
	exit 2
fi

case "$1" in
	stag)
		environment=staging
		;;
	prod)
		environment=production
		;;
	*)
		echo "Usage: $0 <stag|prod> [fast]" >&2
		exit 2
		;;
esac

root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -f "$root/env-deploy.sh" || ! -r "$root/env-deploy.sh" ]]; then
	echo 'Missing or unreadable env-deploy.sh. Copy env-deploy-template.sh to env-deploy.sh and fill it in.' >&2
	exit 1
fi
source "$root/env-deploy.sh"
bash "$root/deploy_confirm_env.sh"
if [[ "$mode" == "fast" ]]; then
	echo "Fast deploy: skipping Terraform changes and database migrations. A verified predeploy backup is still required."
	exec "$root/deploy/aws-upload.sh" "$environment" fast
fi
exec "$root/deploy/aws-deploy.sh" "$environment"
