#!/bin/sh
# Hosted dashboard entrypoint: bind 0.0.0.0, honour $PORT / $MOCKIFYER_PATH,
# and default to the demo flags from docs/HOSTED_DASHBOARD.md.
# Extra CLI args (or a full command) can be passed as container command args.
set -e

MOCK_PATH="${MOCKIFYER_PATH:-/data}"
mkdir -p "$MOCK_PATH"

# Image default is demo on; set MOCKIFYER_DASHBOARD_DEMO_MODE=false to disable.
is_demo_mode_on() {
  case "$(printf '%s' "${MOCKIFYER_DASHBOARD_DEMO_MODE:-true}" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|on) return 0 ;;
    *) return 1 ;;
  esac
}

if [ "$#" -gt 0 ]; then
  # Full command (e.g. `node dist/cli.js …` for seeding) — run as-is so ENTRYPOINT
  # does not wrap it again as `node dist/cli.js node dist/cli.js …`.
  # Flag-only overrides (e.g. `--provider redis …`) still go to the dashboard CLI.
  case "$1" in
    -*)
      exec node dist/cli.js "$@"
      ;;
    *)
      exec "$@"
      ;;
  esac
fi

set -- \
  --provider sqlite \
  --path "$MOCK_PATH" \
  --host 0.0.0.0 \
  --port "${PORT:-3002}" \
  --no-open

if is_demo_mode_on; then
  set -- "$@" --demo
fi

if [ -n "${MOCKIFYER_DASHBOARD_CORS_ORIGINS:-}" ]; then
  set -- "$@" --cors-origins "$MOCKIFYER_DASHBOARD_CORS_ORIGINS"
fi

if [ -n "${MOCKIFYER_CLIENT_LANE_TTL_SEC:-}" ]; then
  set -- "$@" --client-lane-ttl "$MOCKIFYER_CLIENT_LANE_TTL_SEC"
fi

if [ -n "${MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM:-}" ]; then
  set -- "$@" --rate-limit-rpm "$MOCKIFYER_DASHBOARD_RATE_LIMIT_RPM"
fi

if [ -n "${MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS:-}" ]; then
  set -- "$@" --proxy-allowed-hosts "$MOCKIFYER_DASHBOARD_PROXY_ALLOWED_HOSTS"
fi

exec node dist/cli.js "$@"
