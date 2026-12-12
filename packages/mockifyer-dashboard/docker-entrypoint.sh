#!/bin/sh
# Hosted dashboard entrypoint: bind 0.0.0.0, honour $PORT / $MOCKIFYER_PATH,
# and default to the demo flags from docs/HOSTED_DASHBOARD.md.
# Extra CLI args (or a full flag set) can be passed as container command args.
set -e

MOCK_PATH="${MOCKIFYER_PATH:-/data}"
mkdir -p "$MOCK_PATH"

if [ "$#" -gt 0 ]; then
  exec node dist/cli.js "$@"
fi

set -- \
  --provider sqlite \
  --path "$MOCK_PATH" \
  --host 0.0.0.0 \
  --port "${PORT:-3002}" \
  --no-open \
  --demo

if [ -n "${MOCKIFYER_DASHBOARD_CORS_ORIGINS:-}" ]; then
  set -- "$@" --cors-origins "$MOCKIFYER_DASHBOARD_CORS_ORIGINS"
fi

if [ -n "${MOCKIFYER_CLIENT_LANE_TTL_SEC:-}" ]; then
  set -- "$@" --client-lane-ttl "$MOCKIFYER_CLIENT_LANE_TTL_SEC"
fi

if [ -n "${MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM:-}" ]; then
  set -- "$@" --rate-limit-rpm "$MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM"
fi

exec node dist/cli.js "$@"
