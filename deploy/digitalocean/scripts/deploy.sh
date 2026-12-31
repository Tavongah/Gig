#!/usr/bin/env bash
# Production deploy — run on the droplet as deploy, normally from GitHub Actions.
# A failed deploy restores the previous application image and does not restore
# the database. Application rollback does not reverse Prisma migrations.
set -Eeuo pipefail
umask 077

ROOT="${GIGFLOW_ROOT:-/opt/gigflow}"
ENV_FILE="${GIGFLOW_ENV_FILE:-$ROOT/.env.production}"
COMPOSE_FILE="$ROOT/deploy/digitalocean/docker-compose.prod.yml"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
STATE_DIR="${GIGFLOW_BACKUP_STATE_DIR:-/home/deploy/.gigflow}"
BACKUP_ENV="${GIGFLOW_BACKUP_ENV_FILE:-$STATE_DIR/backup.spaces.env}"
RELEASE_SHA_FILE="${GIGFLOW_RELEASE_SHA_FILE:-/home/deploy/.gigflow/RELEASE_SHA}"
MIGRATION_DIR="${GIGFLOW_MIGRATION_DIR:-$ROOT/apps/api/prisma/migrations}"
CANDIDATE_LATEST_MIGRATION="20261231020000_customs_retention_manual_delivery"
PUBLIC_HEALTH_TIMEOUT_SECONDS="${GIGFLOW_PUBLIC_HEALTH_TIMEOUT_SECONDS:-120}"
PUBLIC_HEALTH_INTERVAL_SECONDS="${GIGFLOW_PUBLIC_HEALTH_INTERVAL_SECONDS:-3}"
API_CONTAINER="${GIGFLOW_API_CONTAINER:-gigflow-api-1}"
NGINX_CONTAINER="${GIGFLOW_NGINX_CONTAINER:-gigflow-nginx-1}"
KNOWN_ROLLBACK_TAG="gigflow-api:rollback-a1d2cd107593083f3f24fd3a665bdde6c4472f76"
KNOWN_ROLLBACK_ID="sha256:1f92c9256f07f28a4af9728948d0a46799e6913b083879670a124a780b22d7a9"
PHASE="running"
PREVIOUS_COMMIT="${GIGFLOW_PREVIOUS_COMMIT:-}"
ROLLBACK_TAG=""
APP_BUCKET=""
APP_ENDPOINT_HOST=""
BACKUP_BUCKET=""

cd "$ROOT"
export PATH="${PATH}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export GIGFLOW_ENV_FILE="$ENV_FILE"
export GIGFLOW_BACKUP_ENV_FILE="$BACKUP_ENV"
export GIGFLOW_BACKUP_STATE_DIR="$STATE_DIR"
mkdir -p "$STATE_DIR"
chmod 700 "$STATE_DIR" || true

if python3 -c 'import sys' >/dev/null 2>&1; then
  PY="python3"
elif python -c 'import sys' >/dev/null 2>&1; then
  PY="python"
elif py -3 -c 'import sys' >/dev/null 2>&1; then
  PY="py -3"
else
  echo "GATE_FAIL: python is required" >&2
  exit 1
fi

die() {
  trap - ERR
  echo "GATE_FAIL: $*" >&2
  if [[ "$PHASE" == "stopped" ]]; then
    PHASE="restoring"
    restore_previous_application
  fi
  exit 1
}

restore_previous_application() {
  trap - ERR
  echo "Deploy failed — restoring previous application image ${ROLLBACK_TAG:-unknown}. Database was not restored."
  if [[ -n "$ROLLBACK_TAG" ]] && docker image inspect "$ROLLBACK_TAG" >/dev/null 2>&1; then
    docker tag "$ROLLBACK_TAG" gigflow-api
    docker compose -p gigflow --env-file "$ENV_FILE" -f "$COMPOSE_FILE" up -d --no-build --no-deps api nginx || true
  fi
}

on_error() {
  local rc=$?
  trap - ERR
  if [[ "$PHASE" == "stopped" ]]; then
    PHASE="restoring"
    restore_previous_application
  fi
  exit "$rc"
}
trap on_error ERR

compose() {
  docker compose -p gigflow --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

require_known_rollback_image() {
  local actual
  actual="$(docker image inspect -f '{{.Id}}' "$KNOWN_ROLLBACK_TAG" 2>/dev/null || true)"
  [[ "$actual" == "$KNOWN_ROLLBACK_ID" ]] || die "existing rollback image is ${actual:-missing}"
}

psql_at() {
  compose exec -T postgres psql -U "${POSTGRES_USER:-gigflow}" -d "${POSTGRES_DB:-gigflow}" -Atc "$1"
}

# Failures inside these probes are expected while a container is starting.
# A non-zero status is stored with "||" so the ERR trap does not roll back early.
public_matches() {
  local url="$1" pattern="$2" result_var="$3"
  local outfile rc=0 ok=0
  outfile="$(mktemp)"
  curl -fsS --connect-timeout 3 --max-time 5 --retry 0 -o "$outfile" "$url" 2>/dev/null || rc=$?
  if [[ "$rc" == "0" ]] && grep -q "$pattern" "$outfile"; then
    ok=1
  fi
  rm -f "$outfile"
  printf -v "$result_var" '%s' "$ok"
}

internal_matches() {
  local path="$1" pattern="$2" result_var="$3"
  local outfile rc=0 ok=0
  outfile="$(mktemp)"
  compose exec -T api wget -q -O - "http://127.0.0.1:4000${path}" >"$outfile" 2>/dev/null || rc=$?
  if [[ "$rc" == "0" ]] && grep -q "$pattern" "$outfile"; then
    ok=1
  fi
  rm -f "$outfile"
  printf -v "$result_var" '%s' "$ok"
}

nginx_is_listening() {
  local result_var="$1"
  local status rc=0 ok=0
  status="$(docker inspect -f '{{.State.Status}}' "$NGINX_CONTAINER" 2>/dev/null || true)"
  curl -k -sS -o /dev/null --connect-timeout 3 --max-time 5 "https://127.0.0.1/health" 2>/dev/null || rc=$?
  if [[ "$status" == "running" && "$rc" != "7" && "$rc" != "28" ]]; then
    ok=1
  fi
  printf -v "$result_var" '%s' "$ok"
}

check_internal_api() {
  local result_var="$1" health_ok=0 ready_ok=0
  internal_matches /health '"ok":true' health_ok
  internal_matches /ready '"ready":true' ready_ok
  if [[ "$health_ok" == "1" && "$ready_ok" == "1" ]]; then
    printf -v "$result_var" '%s' 1
  else
    printf -v "$result_var" '%s' 0
  fi
}

check_public_api() {
  local result_var="$1" health_ok=0 ready_ok=0
  public_matches "$api_base/health" '"ok":true' health_ok
  public_matches "$api_base/ready" '"ready":true' ready_ok
  if [[ "$health_ok" == "1" && "$ready_ok" == "1" ]]; then
    printf -v "$result_var" '%s' 1
  else
    printf -v "$result_var" '%s' 0
  fi
}

wait_for_gate() {
  local label="$1" check="$2"
  local deadline=$((SECONDS + PUBLIC_HEALTH_TIMEOUT_SECONDS))
  local ready=0
  while (( SECONDS < deadline )); do
    ready=0
    "$check" ready
    if [[ "$ready" == "1" ]]; then
      echo "${label} passed"
      return 0
    fi
    echo "${label} waiting"
    sleep "$PUBLIC_HEALTH_INTERVAL_SECONDS"
  done
  echo "${label} failed"
  return 1
}

require_http_match() {
  local url="$1" pattern="$2" label="$3" ignore_case="${4:-}"
  local outfile rc=0 matched=0
  outfile="$(mktemp)"
  curl -fsSL --connect-timeout 3 --max-time 15 --retry 0 -o "$outfile" "$url" 2>/dev/null || rc=$?
  if [[ "$rc" == "0" ]]; then
    if [[ "$ignore_case" == "i" ]]; then
      grep -qi "$pattern" "$outfile" && matched=1
    else
      grep -q "$pattern" "$outfile" && matched=1
    fi
  fi
  rm -f "$outfile"
  [[ "$matched" == "1" ]] || die "$label"
}

trim() {
  printf '%s' "$1" | tr -d '[:space:]'
}

record_release_sha() {
  local sha="$1" dir
  dir="$(dirname "$RELEASE_SHA_FILE")"
  mkdir -p "$dir"
  chmod 700 "$dir" || true
  printf '%s\n' "$sha" > "$RELEASE_SHA_FILE"
  chmod 600 "$RELEASE_SHA_FILE"
}

# Capture the running commit before fetch/reset. Re-exec after the reset so
# this file is the copy from the commit being deployed, not the bytes bash
# had already started reading.
if [[ "${GIGFLOW_DEPLOY_EXECED:-}" != "1" ]]; then
  if [[ -d .git ]]; then
    PREVIOUS_COMMIT="$(git -c safe.directory="$ROOT" rev-parse HEAD)"
    git -c safe.directory="$ROOT" fetch origin main
    if [[ -n "${GIGFLOW_RELEASE_SHA:-}" ]]; then
      git -c safe.directory="$ROOT" reset --hard "$GIGFLOW_RELEASE_SHA"
    else
      git -c safe.directory="$ROOT" reset --hard origin/main
    fi
  fi
  export GIGFLOW_DEPLOY_EXECED=1
  export GIGFLOW_PREVIOUS_COMMIT="$PREVIOUS_COMMIT"
  exec bash "$0"
fi

PREVIOUS_COMMIT="${GIGFLOW_PREVIOUS_COMMIT:-}"
[[ -n "$PREVIOUS_COMMIT" ]] || die "previous commit was not captured"
if [[ -n "${GIGFLOW_RELEASE_SHA:-}" ]]; then
  [[ "$(git -c safe.directory="$ROOT" rev-parse HEAD)" == "$GIGFLOW_RELEASE_SHA" ]] || die "checked out SHA does not match the workflow SHA"
fi
[[ -f "$ENV_FILE" ]] || die "missing $ENV_FILE"

# A later main deploy resets this checkout to origin/main. Refuse that deploy
# when it would put phone verification codes back into production responses.
if ! grep -q 'env.NODE_ENV !== "production"' apps/api/src/modules/auth/verification.service.ts \
  || ! grep -q 'env.NODE_ENV !== "production"' apps/api/src/lib/email.ts; then
  echo "Refusing deploy: production phone verification redaction is missing"
  if [[ -n "$PREVIOUS_COMMIT" && -d .git ]]; then
    git -c safe.directory="$ROOT" checkout --force "$PREVIOUS_COMMIT" || true
  fi
  exit 1
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

RUNNING_RELEASE="$(tr -d '[:space:]' < "$RELEASE_SHA_FILE")"
[[ "$RUNNING_RELEASE" =~ ^[0-9a-f]{40}$ ]] || die "production release marker is missing"
ROLLBACK_TAG="gigflow-api:rollback-${RUNNING_RELEASE}"
running_image="$(docker inspect -f '{{.Image}}' "$API_CONTAINER")"
if [[ "$ROLLBACK_TAG" == "$KNOWN_ROLLBACK_TAG" && "$running_image" != "$KNOWN_ROLLBACK_ID" ]]; then
  die "running image does not match the known rollback image"
fi
docker tag "$running_image" "$ROLLBACK_TAG"
[[ "$(docker image inspect -f '{{.Id}}' "$ROLLBACK_TAG")" == "$running_image" ]] || die "rollback image was not preserved"
require_known_rollback_image
echo "Preserved rollback image ${ROLLBACK_TAG} for release ${RUNNING_RELEASE}"

echo "Building candidate images while the current API keeps serving..."
compose build api migrate nginx
[[ "$(docker inspect -f '{{.Image}}' "$API_CONTAINER")" == "$running_image" ]] || die "build replaced the running API"
[[ "$(docker image inspect -f '{{.Id}}' "$ROLLBACK_TAG")" == "$running_image" ]] || die "build moved the rollback image"
require_known_rollback_image
MIGRATE_IMAGE_ID="$(docker image inspect -f '{{.Id}}' gigflow-migrate)"
[[ "$MIGRATE_IMAGE_ID" == sha256:* ]] || die "migration image identity is missing"
[[ "$MIGRATE_IMAGE_ID" != "$running_image" ]] || die "migration image is the serving API image"

container_env="$(mktemp)"
chmod 600 "$container_env"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$API_CONTAINER" > "$container_env"
storage_summary="$("$PY" "$SCRIPT_DIR/separate-backup-storage.py" \
  --env-file "$ENV_FILE" \
  --container-env "$container_env" \
  --backup-env "$BACKUP_ENV")"
rm -f "$container_env"
storage_summary="$(printf '%s\n' "$storage_summary" | tr -d '\r')"
APP_BUCKET="$(printf '%s\n' "$storage_summary" | awk -F= '$1=="application_bucket"{print $2}')"
BACKUP_BUCKET="$(printf '%s\n' "$storage_summary" | awk -F= '$1=="backup_bucket"{print $2}')"
APP_ENDPOINT_HOST="$(printf '%s\n' "$storage_summary" | awk -F= '$1=="application_endpoint_host"{print $2}')"
printf '%s\n' "$storage_summary"
[[ -n "$APP_BUCKET" && -n "$BACKUP_BUCKET" && "$APP_BUCKET" != "$BACKUP_BUCKET" ]] || die "backup storage is not separate from application storage"

# shellcheck disable=SC1090
source "$ENV_FILE"
orders_before="$(trim "$(psql_at 'SELECT count(*) FROM "CommerceOrder"')")"
payments_before="$(trim "$(psql_at 'SELECT count(*) FROM "Payment"')")"
api_base="https://${API_DOMAIN:?API_DOMAIN is required}"
curl -fsS "$api_base/v1/commerce/public-config" -o "$STATE_DIR/public-config.before"
chmod 600 "$STATE_DIR/public-config.before"

PHASE="stopped"
echo "Stopping public traffic and the API database writers..."
compose stop nginx api
clients="1"
for _ in $(seq 1 30); do
  clients="$(trim "$(psql_at "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid <> pg_backend_pid()")")"
  [[ "$clients" == "0" ]] && break
  sleep 1
done
[[ "$clients" == "0" ]] || die "a production database client is still connected"
if pgrep -x pg_dump >/dev/null 2>&1; then
  die "a database dump is already running"
fi

backup_started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
export GIGFLOW_BACKUP_REQUIRE_DEDICATED=yes
export GIGFLOW_BACKUP_REQUIRE_OFFSITE=yes
backup_rc=0
bash "$SCRIPT_DIR/backup-postgres.sh" >"$STATE_DIR/backup.invoke.out" 2>&1 || backup_rc=$?
if [[ "$backup_rc" -ne 0 ]]; then
  cat "$STATE_DIR/backup.status" >&2 || true
  tail -n 20 "$STATE_DIR/backup.log" >&2 || true
  die "backup script failed"
fi
status_file="$STATE_DIR/backup.status"
[[ -f "$status_file" ]] || die "backup status is missing"
backup_time="$(awk -F= '$1=="time"{print $2}' "$status_file")"
backup_result="$(awk -F= '$1=="result"{print $2}' "$status_file")"
backup_offsite="$(awk -F= '$1=="offsite"{print $2}' "$status_file")"
backup_name="$(awk -F= '$1=="file"{print $2}' "$status_file")"
[[ -n "$backup_time" && ( "$backup_time" > "$backup_started" || "$backup_time" == "$backup_started" ) ]] || die "backup status is stale"
[[ "$backup_result" == "success" && "$backup_offsite" == "uploaded" && -n "$backup_name" ]] || die "backup was not uploaded"
local_backup="$ROOT/deploy/digitalocean/backups/$backup_name"
gzip -t "$local_backup"
# shellcheck disable=SC1090
source "$BACKUP_ENV"
download="$(mktemp)"
chmod 600 "$download"
AWS_ACCESS_KEY_ID="$BACKUP_SPACES_ACCESS_KEY_ID" \
  AWS_SECRET_ACCESS_KEY="$BACKUP_SPACES_SECRET_ACCESS_KEY" \
  aws s3 cp "s3://${BACKUP_SPACES_BUCKET}/backups/postgres/${backup_name}" "$download" \
  --endpoint-url "$BACKUP_SPACES_ENDPOINT" --region "$BACKUP_SPACES_REGION" >/dev/null
gzip -t "$download"
local_sha="$(sha256sum "$local_backup" | awk '{print $1}')"
remote_sha="$(sha256sum "$download" | awk '{print $1}')"
rm -f "$download"
unset BACKUP_SPACES_ACCESS_KEY_ID BACKUP_SPACES_SECRET_ACCESS_KEY
[[ "$local_sha" == "$remote_sha" ]] || die "offsite backup checksum does not match"
endpoint_host="${BACKUP_SPACES_ENDPOINT#https://}"
endpoint_host="${endpoint_host#http://}"
endpoint_host="${endpoint_host%%/*}"
anonymous_code="$(curl -sS -o /dev/null -w '%{http_code}' \
  "https://${BACKUP_SPACES_BUCKET}.${endpoint_host}/backups/postgres/${backup_name}")"
[[ "$anonymous_code" == "403" || "$anonymous_code" == "404" ]] || die "anonymous backup request returned ${anonymous_code}"

current_migrate="$(docker image inspect -f '{{.Id}}' gigflow-migrate)"
[[ "$current_migrate" == "$MIGRATE_IMAGE_ID" ]] || die "migration image changed before execution"
echo "Applying database migrations from ${MIGRATE_IMAGE_ID}..."
# This Compose release rejects "run --no-build". "--pull never" runs the image built above.
migrate_log="$(mktemp)"
chmod 600 "$migrate_log"
migrate_rc=0
compose --profile migrate run --pull never --rm --no-deps migrate >"$migrate_log" 2>&1 || migrate_rc=$?
cat "$migrate_log"
[[ "$migrate_rc" == "0" ]] || die "migration command failed"
if ! grep -q 'No pending migrations to apply' "$migrate_log" \
  && ! grep -q 'All migrations have been successfully applied' "$migrate_log"; then
  rm -f "$migrate_log"
  die "migration command did not report a completed migration state"
fi
rm -f "$migrate_log"
[[ "$(docker image inspect -f '{{.Id}}' gigflow-migrate)" == "$MIGRATE_IMAGE_ID" ]] || die "migration command replaced the migration image"
expected_count=0
expected_latest=""
while IFS= read -r migration_path; do
  expected_count=$((expected_count + 1))
  migration_name="$(basename "$migration_path")"
  if [[ -z "$expected_latest" || "$migration_name" > "$expected_latest" ]]; then
    expected_latest="$migration_name"
  fi
done < <(find "$MIGRATION_DIR" -mindepth 1 -maxdepth 1 -type d | sort)
[[ -d "$MIGRATION_DIR/$CANDIDATE_LATEST_MIGRATION" ]] || die "candidate migration is not in the checkout"
[[ "$expected_count" -ge 90 ]] || die "checkout has ${expected_count} migrations; this release requires at least 90"
migration_status="$(trim "$(psql_at "SELECT count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) || '|' || count(*) FILTER (WHERE finished_at IS NULL) || '|' || count(*) FILTER (WHERE rolled_back_at IS NOT NULL) || '|' || (SELECT migration_name FROM _prisma_migrations ORDER BY finished_at DESC NULLS LAST LIMIT 1) FROM _prisma_migrations")")"
[[ "$migration_status" == "${expected_count}|0|0|${expected_latest}" ]] || die "migration gate returned ${migration_status}"
orders_after="$(trim "$(psql_at 'SELECT count(*) FROM "CommerceOrder"')")"
payments_after="$(trim "$(psql_at 'SELECT count(*) FROM "Payment"')")"
[[ "$orders_after" == "$orders_before" && "$payments_after" == "$payments_before" ]] || die "order or payment count changed during migration"
customs_guards="$(trim "$(psql_at "SELECT count(*) FROM pg_trigger WHERE tgname IN ('bigie_customs_request_guard','bigie_task_customs_hold_guard') AND tgenabled IN ('O','A')")")"
[[ "$customs_guards" == "2" ]] || die "customs hold triggers are missing (${customs_guards} of 2)"

echo "Starting the malware scanner if the compose service is present..."
compose up -d --no-build --no-deps clamav || echo "ClamAV service is not available yet. Production uploads stay fail-closed."

echo "Starting the new API..."
compose up -d --no-build --no-deps api
spaces_ok=0
spaces_deadline=$((SECONDS + PUBLIC_HEALTH_TIMEOUT_SECONDS))
while (( SECONDS < spaces_deadline )); do
  bucket_file="$(mktemp)"
  endpoint_file="$(mktemp)"
  bucket_rc=0
  endpoint_rc=0
  secret_rc=0
  docker exec "$API_CONTAINER" node -e 'process.stdout.write(process.env.SPACES_BUCKET||"")' >"$bucket_file" 2>/dev/null || bucket_rc=$?
  docker exec "$API_CONTAINER" node -e 'process.stdout.write(process.env.SPACES_ENDPOINT||"")' >"$endpoint_file" 2>/dev/null || endpoint_rc=$?
  docker exec "$API_CONTAINER" node -e 'if (process.env.BACKUP_SPACES_BUCKET || process.env.BACKUP_SPACES_ACCESS_KEY_ID || process.env.BACKUP_SPACES_SECRET_ACCESS_KEY) process.exit(1)' >/dev/null 2>&1 || secret_rc=$?
  actual_bucket="$(tr -d '[:space:]' < "$bucket_file")"
  actual_endpoint="$(tr -d '[:space:]' < "$endpoint_file")"
  rm -f "$bucket_file" "$endpoint_file"
  if [[ "$bucket_rc" == "0" && "$endpoint_rc" == "0" && "$secret_rc" == "0" ]]; then
    actual_host="${actual_endpoint#https://}"
    actual_host="${actual_host#http://}"
    actual_host="${actual_host%%/*}"
    if [[ "$actual_bucket" == "$APP_BUCKET" && "$actual_host" == "$APP_ENDPOINT_HOST" ]]; then
      spaces_ok=1
      break
    fi
  fi
  echo "application storage waiting"
  sleep "$PUBLIC_HEALTH_INTERVAL_SECONDS"
done
[[ "$spaces_ok" == "1" ]] || die "new API is not using the preserved application storage settings"

wait_for_gate "internal health" check_internal_api || die "internal health or readiness failed"
compose up -d --no-build --no-deps nginx
wait_for_gate "nginx readiness" nginx_is_listening || die "nginx did not accept connections"
wait_for_gate "public health" check_public_api || die "public health or readiness failed"

config_rc=0
curl -fsS --max-time 15 -o "$STATE_DIR/public-config.after" "$api_base/v1/commerce/public-config" || config_rc=$?
[[ "$config_rc" == "0" ]] || die "public config request failed"
chmod 600 "$STATE_DIR/public-config.after"
"$PY" - "$STATE_DIR/public-config.before" "$STATE_DIR/public-config.after" <<'PY'
import json, sys
before = json.load(open(sys.argv[1], encoding="utf-8"))
after = json.load(open(sys.argv[2], encoding="utf-8"))
keys = (
    "whatsappDigits",
    "smartBasketEnabled",
    "multiShopCheckoutEnabled",
    "bigieEnabled",
    "bigieAccess",
    "bigiePublicCustomers",
    "bigieMotorizedEnabled",
    "bigieDocumentUploadsEnabled",
    "authenticatedCartEnabled",
)
for key in keys:
    if before.get(key) != after.get(key):
        raise SystemExit(f"public config changed: {key}")
for key in ("available", "version", "comingSoon"):
    if (before.get("androidDownload") or {}).get(key) != (after.get("androidDownload") or {}).get(key):
        raise SystemExit(f"android download changed: {key}")
PY
products_rc=0
curl -fsS --max-time 15 -o "$STATE_DIR/products.json" "$api_base/v1/commerce/products" || products_rc=$?
[[ "$products_rc" == "0" ]] || die "marketplace request failed"
chmod 600 "$STATE_DIR/products.json"
"$PY" - "$STATE_DIR/products.json" <<'PY'
import json, sys
body = json.load(open(sys.argv[1], encoding="utf-8"))
products = body.get("products") if isinstance(body, dict) else None
total = body.get("total") if isinstance(body, dict) else None
if not isinstance(products, list) or not isinstance(total, int) or total < 1 or len(products) < 1:
    raise SystemExit("marketplace returned no products")
PY
rm -f "$STATE_DIR/products.json"
twilio_code="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$api_base/v1/whatsapp/twilio")"
checkout_code="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$api_base/v1/commerce/cart/checkout" -H 'content-type: application/json' --data '{}')"
[[ "$twilio_code" == "403" ]] || die "unsigned WhatsApp returned ${twilio_code}"
[[ "$checkout_code" == "401" ]] || die "anonymous checkout returned ${checkout_code}"
if [[ -n "${MARKETING_DOMAIN:-}" ]]; then
  require_http_match "https://${MARKETING_DOMAIN}/health" '^ok' "marketing health failed"
  require_http_match "https://${MARKETING_DOMAIN}/" 'DUTS' "marketing homepage failed" i
  require_http_match "https://${MARKETING_DOMAIN}/privacy" 'Privacy Policy' "privacy policy text is missing"
  require_http_match "https://${MARKETING_DOMAIN}/privacy" 'December 27, 2026' "privacy policy date is missing"
fi

PHASE="accepted"
record_release_sha "$(git -c safe.directory="$ROOT" rev-parse HEAD)"
trap - ERR
echo "RELEASE_ACCEPTED $(tr -d '[:space:]' < "$RELEASE_SHA_FILE")"
