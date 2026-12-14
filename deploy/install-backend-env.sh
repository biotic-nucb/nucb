#!/usr/bin/env bash
set -euo pipefail

destination="${1:?Backend environment path is required}"
mode="${2:?Specify check or install}"

if [[ -f "$destination" && -r "$destination" ]]; then
  exit 0
fi
if [[ -e "$destination" || -L "$destination" ]]; then
  echo "Existing backend configuration at $destination is not a readable file." >&2
  exit 1
fi
if [[ "$mode" == check ]]; then
  exit 3
fi
if [[ "$mode" != install ]]; then
  exit 2
fi

umask 077
parent="$(dirname -- "$destination")"
temporary_dir="$(mktemp -d "$parent/.backend-env.XXXXXX")"
temporary_file="$temporary_dir/$(basename -- "$destination")"
trap 'rm -f -- "$temporary_file"; rmdir -- "$temporary_dir"' EXIT
cat > "$temporary_file"
if [[ ! -s "$temporary_file" ]]; then
  echo 'Backend configuration file is empty.' >&2
  exit 1
fi

# Link the complete file into its parent without replacing an existing entry.
if ln -- "$temporary_file" "$parent/" 2>/dev/null; then
  echo "Installed backend configuration at $destination."
elif [[ ! -f "$destination" || ! -r "$destination" ]]; then
  echo "Could not install backend configuration at $destination." >&2
  exit 1
fi
