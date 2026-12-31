#!/usr/bin/env bash
# Guarded application rollback for the customs and manual delivery release.
# Run on the droplet as deploy. The database is never restored or migrated down.
#
#   bash rollback-customs-release.sh <target-sha>                      # check only
#   CONFIRM_ROLLBACK=YES bash rollback-customs-release.sh <target-sha> # roll back
set -Eeuo pipefail
umask 077

ROOT="${GIGFLOW_ROOT:-/opt/gigflow}"
ENV_FILE="${GIGFLOW_ENV_FILE:-$ROOT/.env.production}"
COMPOSE_FILE="$ROOT/deploy/digitalocean/docker-compose.prod.yml"
RELEASE_SHA_FILE="${GIGFLOW_RELEASE_SHA_FILE:-/home/deploy/.gigflow/RELEASE_SHA}"
TARGET="${1:-}"
TAG="gigflow-api:rollback-${TARGET}"

refuse() {
  echo "ROLLBACK_REFUSED: $*" >&2
  exit 1
}

[[ "$TARGET" =~ ^[0-9a-f]{40}$ ]] || refuse "give the full 40-character commit to roll back to"
[[ -f "$ENV_FILE" ]] || refuse "missing $ENV_FILE"
# shellcheck disable=SC1090
source "$ENV_FILE"

compose() {
  docker compose -p gigflow --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

count() {
  local value
  value="$(compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-gigflow}" -d "${POSTGRES_DB:-gigflow}" -Atc "$1" </dev/null | tr -d '[:space:]')" || refuse "database check failed"
  [[ "$value" =~ ^[0-9]+$ ]] || refuse "database check returned no count"
  printf '%s' "$value"
}

docker image inspect "$TAG" >/dev/null 2>&1 || refuse "image ${TAG} is missing"

guards="$(count "SELECT count(*) FROM pg_trigger WHERE tgname IN ('bigie_customs_request_guard','bigie_task_customs_hold_guard') AND tgenabled IN ('O','A')")"
[[ "$guards" == "2" ]] || refuse "customs hold triggers are missing or disabled (${guards} of 2)"

holds="$(count "SELECT count(*) FROM \"BigieCustomsRequest\" r JOIN \"BigieTask\" t ON t.id = r.\"taskId\" WHERE r.\"blocksDelivery\" AND t.status NOT IN ('CANCELLED','COMPLETED')")"
open_cases="$(count "SELECT count(*) FROM \"BigieCustomsRequest\" WHERE status NOT IN ('REJECTED','RESOLVED')")"
records="$(count 'SELECT count(*) FROM "BigieCustomsRequest"')"
manual="$(count 'SELECT count(*) FROM "CommerceCheckout" WHERE "manualDelivery" OR "deliveryLatitude" IS NULL')"
manual_orders="$(count 'SELECT count(*) FROM "CommerceOrder" WHERE "deliveryLatitude" IS NULL')"
echo "active_customs_holds=${holds} open_customs_cases=${open_cases} customs_records=${records} manual_checkouts=${manual} manual_orders=${manual_orders}"

if docker run --rm --network none --entrypoint test "$TAG" -f /app/apps/api/dist/modules/bigie/customs-retention.js; then
  echo "Target release supports customs clearance and manual delivery."
else
  # Older releases cannot read rows without coordinates or manage customs cases.
  [[ "$holds" == "0" ]] || refuse "${holds} deliveries are held for customs clearance. Fix forward."
  [[ "$open_cases" == "0" ]] || refuse "${open_cases} customs cases are open. Close them or fix forward."
  [[ "$manual" == "0" && "$manual_orders" == "0" ]] || refuse "marketplace rows without coordinates exist and the older release cannot read them. Fix forward."
  [[ "${BIGIE_INTERNATIONAL_CHECKOUT:-}" != "enabled" && "${BIGIE_INTERNATIONAL_CHECKOUT_LIVE:-}" != "armed" ]] || refuse "turn off paid international checkout first. The older release does not enforce declarations."
  if [[ "$records" != "0" && "${ACK_CUSTOMS_RECORDS:-}" != "YES" ]]; then
    refuse "${records} closed customs records stay in the database without the retention sweep or the admin view. Set ACK_CUSTOMS_RECORDS=YES to accept that."
  fi
fi

if [[ "${CONFIRM_ROLLBACK:-}" != "YES" ]]; then
  echo "ROLLBACK_CHECK_PASSED. Nothing changed. Set CONFIRM_ROLLBACK=YES to roll back."
  exit 0
fi

docker tag "$TAG" gigflow-api
compose up -d --no-build --no-deps api
printf '%s\n' "$TARGET" > "$RELEASE_SHA_FILE"
echo "ROLLED_BACK ${TARGET}. Database was not restored."
