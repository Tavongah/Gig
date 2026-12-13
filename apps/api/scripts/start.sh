#!/bin/sh
set -e

SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
}

trap cleanup INT TERM

apply_migrations() {
  echo "Waiting for database..."
  attempt=1
  max_attempts=30
  until npx prisma migrate deploy; do
    if [ "$attempt" -ge "$max_attempts" ]; then
      echo "Database migration failed after ${max_attempts} attempts."
      cleanup
      exit 1
    fi
    echo "Migration attempt ${attempt} failed, retrying in 5s..."
    attempt=$((attempt + 1))
    sleep 5
  done

  if [ "${RUN_SEED:-false}" = "true" ]; then
    echo "Seeding database..."
    npx prisma db seed || echo "Seed skipped or failed (non-fatal on redeploy)."
  fi
}

# Default: never migrate on API boot. Owner runs a one-shot migrate job after backup.
# Emergency opt-in: MIGRATE_BEFORE_LISTEN=true migrates, then starts.
# Render-style opt-in: MIGRATE_ON_BOOT=true starts, then migrates.
if [ "${MIGRATE_BEFORE_LISTEN:-false}" = "true" ]; then
  echo "Applying migrations before the API accepts traffic (MIGRATE_BEFORE_LISTEN=true)..."
  apply_migrations
  node scripts/assert-delivery-estimate-columns.mjs
  echo "Migrations complete. Starting API server on port ${PORT:-4000}..."
  exec node dist/server.js
fi

if [ "${MIGRATE_ON_BOOT:-false}" = "true" ]; then
  echo "Starting API server on port ${PORT:-4000} (MIGRATE_ON_BOOT=true, then migrate)..."
  node dist/server.js &
  SERVER_PID=$!
  apply_migrations
  echo "Migrations complete. API running (pid ${SERVER_PID})."
  wait "$SERVER_PID"
  exit $?
fi

echo "Starting API server on port ${PORT:-4000} without boot migrations."
exec node dist/server.js
