#!/usr/bin/env bash
# One-shot production Prisma migrate. Does not start the API.
# NEVER run unless the owner authorized AFTER a verified backup.
# Application containers must not migrate on boot.
set -euo pipefail

ROOT="${GIGFLOW_ROOT:-/opt/gigflow}"
ENV_FILE="${GIGFLOW_ENV_FILE:-$ROOT/.env.production}"
COMPOSE_FILE="$ROOT/deploy/digitalocean/docker-compose.prod.yml"

if [[ "${CONFIRM_MIGRATE:-}" != "YES" ]]; then
  echo "Refusing: set CONFIRM_MIGRATE=YES after a verified backup."
  echo "Example:"
  echo "  bash $ROOT/deploy/digitalocean/scripts/backup-postgres.sh"
  echo "  CONFIRM_MIGRATE=YES bash $0"
  exit 1
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE"
  exit 1
fi

cd "$ROOT"
echo "Applying prisma migrate deploy in a one-off container..."
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --profile migrate run --pull never --rm --no-deps migrate
echo "Migrate job finished. API was not restarted by this script."
