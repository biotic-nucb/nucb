#!/usr/bin/env bash

# One local quality gate for the whole workspace. Extra arguments are passed
# to each test runner (for example: ./test.sh --reporter=dot).
set -euo pipefail

pnpm lint
pnpm typecheck
pnpm test -- "$@"
pnpm test:integration -- "$@"
pnpm test:e2e -- "$@"
