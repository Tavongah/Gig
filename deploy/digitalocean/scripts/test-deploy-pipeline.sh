#!/usr/bin/env bash
# Non-production checks for deploy rollback, release metadata, and secret preflight.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
if python3 -c 'import sys' >/dev/null 2>&1; then
  PY_BIN="python3"
elif python -c 'import sys' >/dev/null 2>&1; then
  PY_BIN="python"
elif py -3 -c 'import sys' >/dev/null 2>&1; then
  PY_BIN="py -3"
else
  echo "FAIL: python is required" >&2
  exit 1
fi
export SEPARATOR="$SCRIPT_DIR/separate-backup-storage.py"
DEPLOY_SH="$REPO_ROOT/deploy/digitalocean/scripts/deploy.sh"
PREFLIGHT_SH="$REPO_ROOT/deploy/digitalocean/scripts/require-deploy-secrets.sh"
WORKFLOW="$REPO_ROOT/.github/workflows/deploy-digitalocean.yml"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

pass() {
  echo "PASS: $*"
}

bash -n "$DEPLOY_SH"
pass "deploy.sh syntax"

bash -n "$PREFLIGHT_SH"
pass "require-deploy-secrets.sh syntax"

python - "$WORKFLOW" <<'PY'
import sys
path = sys.argv[1]
text = open(path, encoding="utf-8").read()
try:
    import yaml
except ImportError:
    yaml = None
if yaml is not None:
    yaml.safe_load(text)
else:
    # Structural check when PyYAML is unavailable.
    if text.count("jobs:") != 1 or "appleboy/ssh-action" not in text:
        raise SystemExit("workflow structure missing jobs or ssh step")
pre = text.find("require-deploy-secrets.sh")
ssh = text.find("appleboy/ssh-action")
if pre < 0 or ssh < 0 or pre > ssh:
    raise SystemExit("secret preflight must run before SSH")
for name in ("DO_HOST", "DO_SSH_USER", "DO_SSH_KEY", "API_DOMAIN", "MARKETING_DOMAIN"):
    if f"{name}:" not in text and f"{name} " not in text:
        raise SystemExit(f"workflow does not reference {name}")
print("workflow yaml checked")
PY
pass "workflow syntax and preflight order"

if ! grep -q 'branches: \[main\]' "$WORKFLOW"; then
  fail "production workflow no longer deploys main"
fi
if ! grep -q 'command_timeout: 60m' "$WORKFLOW"; then
  fail "production deploy has no time for build, backup, and migration"
fi
if ! grep -q 'GIGFLOW_DEPLOY_EXECED=1' "$WORKFLOW"; then
  fail "workflow does not execute the checked-out deploy script"
fi
if grep -qi 'disable workflow' "$WORKFLOW"; then
  fail "workflow disables itself"
fi
reset_at="$(grep -n 'reset --hard' "$WORKFLOW" | head -n 1 | cut -d: -f1)"
exec_at="$(grep -n 'exec bash deploy/digitalocean/scripts/deploy.sh' "$WORKFLOW" | head -n 1 | cut -d: -f1)"
[[ -n "$reset_at" && -n "$exec_at" && "$reset_at" -lt "$exec_at" ]] || fail "workflow executes deploy.sh before checking out the release SHA"
pass "workflow stays enabled and checks out the release before deploy"

"$PY_BIN" - <<'PY'
import os, subprocess, sys, tempfile
from pathlib import Path
script = Path(os.environ["SEPARATOR"])
work = Path(tempfile.mkdtemp())
env = work / "app.env"
container = work / "container.env"
backup = work / "backup.spaces.env"
env.write_text("\n".join([
    "POSTGRES_PASSWORD=db-secret-do-not-log",
    "SPACES_BUCKET=backup-bucket",
    "SPACES_REGION=sfo3",
    "SPACES_ENDPOINT=https://sfo3.digitaloceanspaces.com",
    "SPACES_ACCESS_KEY_ID=backup-key",
    "SPACES_SECRET_ACCESS_KEY=backup-secret-do-not-log",
    "API_DOMAIN=api.example.test",
]) + "\n", encoding="utf-8")
container.write_text("\n".join([
    "SPACES_BUCKET=app-bucket",
    "SPACES_REGION=nyc3",
    "SPACES_ENDPOINT=https://nyc3.digitaloceanspaces.com",
    "SPACES_ACCESS_KEY_ID=app-key",
    "SPACES_SECRET_ACCESS_KEY=app-secret-do-not-log",
    "SPACES_CDN_URL=https://app-bucket.nyc3.cdn.digitaloceanspaces.com",
]) + "\n", encoding="utf-8")
result = subprocess.run([sys.executable, str(script), "--env-file", str(env), "--container-env", str(container), "--backup-env", str(backup)], check=True, capture_output=True, text=True)
text = result.stdout
if "application_bucket=app-bucket" not in text or "backup_bucket=backup-bucket" not in text:
    raise SystemExit(text)
app = env.read_text(encoding="utf-8")
saved = backup.read_text(encoding="utf-8")
if "backup-secret-do-not-log" in app or "backup-bucket" in app:
    raise SystemExit("backup credentials remained in the application env")
if "app-secret-do-not-log" in saved or "app-bucket" in saved:
    raise SystemExit("application credentials were copied into the backup env")
if "db-secret-do-not-log" not in app or "app-bucket" not in app:
    raise SystemExit("application env lost its database or storage settings")
second = subprocess.run([sys.executable, str(script), "--env-file", str(env), "--container-env", str(container), "--backup-env", str(backup)], check=True, capture_output=True, text=True)
if "backup-secret-do-not-log" not in backup.read_text(encoding="utf-8"):
    raise SystemExit("rerun replaced the dedicated backup secret")
if "backup_bucket=backup-bucket" not in second.stdout:
    raise SystemExit(second.stdout)
print("storage separation checked")
PY
pass "backup credentials are separated from application storage"

capture_line="$(grep -n 'rev-parse HEAD' "$DEPLOY_SH" | head -n 1 | cut -d: -f1)"
fetch_line="$(grep -n 'fetch origin main' "$DEPLOY_SH" | head -n 1 | cut -d: -f1)"
reset_line="$(grep -n 'reset --hard origin/main' "$DEPLOY_SH" | head -n 1 | cut -d: -f1)"
[[ -n "$capture_line" && -n "$fetch_line" && -n "$reset_line" ]] || fail "could not find rollback ordering lines"
[[ "$capture_line" -lt "$fetch_line" && "$fetch_line" -lt "$reset_line" ]] || fail "PREVIOUS_COMMIT is not captured before fetch/reset"
pass "previous HEAD is captured before fetch and reset"

if grep -q 'restore-postgres.sh' "$DEPLOY_SH"; then
  fail "deploy.sh must not invoke restore-postgres.sh"
fi
pass "database restore is not automatic"

run_preflight() {
  local missing="$1"
  local out
  out="$(mktemp)"
  set +e
  env \
    DO_HOST="host-value-should-not-print" \
    DO_SSH_USER="user-value-should-not-print" \
    DO_SSH_KEY="key-value-should-not-print" \
    API_DOMAIN="api-value-should-not-print" \
    MARKETING_DOMAIN="marketing-value-should-not-print" \
    bash -c "unset ${missing}; bash \"$PREFLIGHT_SH\"" >"$out" 2>&1
  local rc=$?
  set -e
  [[ "$rc" -ne 0 ]] || fail "preflight succeeded while ${missing} was missing"
  grep -qx "Missing required deployment secret: ${missing}" "$out" || fail "preflight message for ${missing} was $(cat "$out")"
  if grep -q 'should-not-print' "$out"; then
    fail "preflight printed a secret value while checking ${missing}"
  fi
  rm -f "$out"
  pass "missing ${missing}"
}

run_preflight DO_HOST
run_preflight DO_SSH_USER
run_preflight DO_SSH_KEY
run_preflight API_DOMAIN
run_preflight MARKETING_DOMAIN

present_out="$(mktemp)"
env \
  DO_HOST="host-value-should-not-print" \
  DO_SSH_USER="user-value-should-not-print" \
  DO_SSH_KEY="key-value-should-not-print" \
  API_DOMAIN="api-value-should-not-print" \
  MARKETING_DOMAIN="marketing-value-should-not-print" \
  bash "$PREFLIGHT_SH" >"$present_out"
[[ ! -s "$present_out" ]] || fail "preflight printed output when secrets were present"
rm -f "$present_out"
pass "preflight accepts all required secrets without printing them"

if grep -q '/home/deploy' "$REPO_ROOT/deploy/digitalocean/docker-compose.prod.yml"; then
  fail "release directory must not be a container mount"
fi
pass "release path is outside container rebuild mounts"

if grep -q 'MIGRATE_BEFORE_LISTEN: "true"' "$REPO_ROOT/deploy/digitalocean/docker-compose.prod.yml"; then
  fail "API must not migrate on boot by default"
fi
pass "MIGRATE_BEFORE_LISTEN is not hardcoded true"

if ! grep -q 'MIGRATE_BEFORE_LISTEN:-false' "$REPO_ROOT/deploy/digitalocean/docker-compose.prod.yml"; then
  fail "compose must default MIGRATE_BEFORE_LISTEN off"
fi
pass "compose defaults MIGRATE_BEFORE_LISTEN off"

make_repo() {
  local origin="$1"
  local work="$2"
  git init --bare "$origin" >/dev/null
  git init "$work" >/dev/null
  git -C "$work" checkout -B main >/dev/null
  mkdir -p "$work/apps/api/src/modules/auth" "$work/apps/api/src/lib"
  printf '%s\n' 'env.NODE_ENV !== "production"' > "$work/apps/api/src/modules/auth/verification.service.ts"
  printf '%s\n' 'env.NODE_ENV !== "production"' > "$work/apps/api/src/lib/email.ts"
  echo a > "$work/a.txt"
  git -C "$work" add a.txt apps/api/src/modules/auth/verification.service.ts apps/api/src/lib/email.ts
  git -C "$work" -c user.email="test@example.com" -c user.name="test" commit -m A >/dev/null
  git -C "$work" remote add origin "$origin"
  git -C "$work" push -u origin main >/dev/null 2>&1
  echo b > "$work/b.txt"
  git -C "$work" add b.txt
  git -C "$work" -c user.email="test@example.com" -c user.name="test" commit -m B >/dev/null
  git -C "$work" push origin main >/dev/null 2>&1
  git -C "$work" reset --hard HEAD~1 >/dev/null
  mkdir -p "$work/deploy/digitalocean/scripts" "$work/deploy/nginx/conf.d" "$work/deploy/digitalocean/backups"
  printf 'name: gigflow\n' > "$work/deploy/digitalocean/docker-compose.prod.yml"
  cat > "$work/.env.production" <<'EOF'
API_DOMAIN=api.example.test
MARKETING_DOMAIN=www.example.test
POSTGRES_USER=gigflow
POSTGRES_DB=gigflow
SPACES_BUCKET=backup-bucket
SPACES_REGION=sfo3
SPACES_ENDPOINT=https://sfo3.digitaloceanspaces.com
SPACES_ACCESS_KEY_ID=backup-key
SPACES_SECRET_ACCESS_KEY=backup-secret-do-not-log
EOF
}

prepare_fakes() {
  local work="$1"
  local bin="$2"
  local health_ok="$3"
  mkdir -p "$bin"
  cat > "$work/deploy/digitalocean/scripts/render-nginx-conf.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
echo rendered
EOF
  cat > "$bin/docker" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "\${DOCKER_LOG:?}"
if [[ "\$1" == "inspect" ]]; then
  if [[ "\$*" == *Config.Env* ]]; then
    printf '%s\n' \
      "SPACES_BUCKET=app-bucket" \
      "SPACES_REGION=nyc3" \
      "SPACES_ENDPOINT=https://nyc3.digitaloceanspaces.com" \
      "SPACES_ACCESS_KEY_ID=app-key" \
      "SPACES_SECRET_ACCESS_KEY=app-secret-do-not-log" \
      "SPACES_CDN_URL=https://app-bucket.nyc3.cdn.digitaloceanspaces.com"
    exit 0
  fi
  printf '%s\n' "sha256:previousimage"
  exit 0
fi
if [[ "\$*" == *' run '* && "\$*" == *--no-build* ]]; then
  echo "unknown flag: --no-build" >&2
  exit 1
fi
if [[ "\$1" == "image" ]]; then
  if [[ "\$*" == *gigflow-migrate* ]]; then
    printf '%s\n' "sha256:migrateimage"
    exit 0
  fi
  if [[ "\$*" == *rollback-a1d2cd107593083f3f24fd3a665bdde6c4472f76* ]]; then
    printf '%s\n' "sha256:1f92c9256f07f28a4af9728948d0a46799e6913b083879670a124a780b22d7a9"
    exit 0
  fi
  printf '%s\n' "sha256:previousimage"
  exit 0
fi
if [[ "\$*" == *BACKUP_SPACES_BUCKET* ]]; then
  exit 0
fi
if [[ "\$*" == *SPACES_ENDPOINT* ]]; then
  printf '%s' "https://nyc3.digitaloceanspaces.com"
  exit 0
fi
if [[ "\$*" == *SPACES_BUCKET* ]]; then
  printf '%s' "app-bucket"
  exit 0
fi
if [[ "\$*" == *pg_dump* ]]; then
  printf '%s\n' "-- PostgreSQL database dump" "-- PostgreSQL database dump complete"
  exit 0
fi
if [[ "\$*" == *_prisma_migrations* ]]; then
  printf '%s\n' "\${GIGFLOW_FAKE_MIGRATION_STATUS:?}"
  exit 0
fi
if [[ "\$*" == *pg_stat_activity* ]]; then
  printf '%s\n' "0"
  exit 0
fi
if [[ "\$*" == *CommerceOrder* || "\$*" == *Payment* ]]; then
  printf '%s\n' "4"
  exit 0
fi
if [[ "\$*" == *wget* ]]; then
  if [[ "${health_ok}" != "yes" && "\$*" == *"/health"* ]]; then
    exit 1
  fi
  if [[ "\$*" == *"/ready"* ]]; then
    printf '%s\n' '{"ready":true}'
  else
    printf '%s\n' '{"ok":true}'
  fi
  exit 0
fi
exit 0
EOF
  cat > "$bin/curl" <<'EOF'
#!/usr/bin/env bash
output=""
previous=""
for arg in "$@"; do
  if [[ "$previous" == "-o" ]]; then
    output="$arg"
  fi
  previous="$arg"
done
args="$*"
write_body() {
  if [[ -n "$output" && "$output" != "/dev/null" ]]; then
    printf '%s' "$1" > "$output"
  else
    printf '%s' "$1"
  fi
}
if [[ "$args" == *digitaloceanspaces* || "$args" == *whatsapp/twilio* ]]; then
  printf '403'
  exit 0
fi
if [[ "$args" == *cart/checkout* ]]; then
  printf '401'
  exit 0
fi
if [[ "$args" == *"/privacy"* ]]; then
  write_body "Privacy Policy December 17, 2026"
  exit 0
fi
if [[ "$args" == *www.example.test/health* ]]; then
  write_body "ok"
  exit 0
fi
if [[ "$args" == *www.example.test/* ]]; then
  write_body "DUTS"
  exit 0
fi
if [[ "$args" == *public-config* ]]; then
  write_body '{"whatsappDigits":"263","smartBasketEnabled":true,"multiShopCheckoutEnabled":false,"bigieEnabled":true,"bigieAccess":"public","bigiePublicCustomers":true,"bigieMotorizedEnabled":false,"bigieDocumentUploadsEnabled":false,"authenticatedCartEnabled":false,"androidDownload":{"available":true,"version":"1.0.0","comingSoon":false}}'
  exit 0
fi
if [[ "$args" == *"/products"* ]]; then
  write_body '{"products":[{"name":"sample"}],"total":1}'
  exit 0
fi
if [[ "$args" == *"/ready"* ]]; then
  write_body '{"ready":true}'
  exit 0
fi
write_body '{"ok":true}'
EOF
  cat > "$bin/aws" <<'EOF'
#!/usr/bin/env bash
if [[ "${AWS_SECRET_ACCESS_KEY:-}" != "backup-secret-do-not-log" ]]; then
  exit 3
fi
src=""
dest=""
previous=""
for arg in "$@"; do
  if [[ "$previous" == "cp" ]]; then
    src="$arg"
  elif [[ -n "$src" && -z "$dest" && "$arg" != --* ]]; then
    dest="$arg"
  fi
  previous="$arg"
done
if [[ "$dest" == s3://* ]]; then
  printf '%s\n' "$src" > "${GIGFLOW_BACKUP_STATE_DIR:?}/uploaded.path"
  exit 0
fi
if [[ "$src" == s3://* ]]; then
  cp "$(tr -d '\r' < "${GIGFLOW_BACKUP_STATE_DIR}/uploaded.path")" "$dest"
  exit 0
fi
exit 4
EOF
  cat > "$bin/flock" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
  chmod +x "$bin/docker" "$bin/curl" "$bin/aws" "$bin/flock" "$work/deploy/digitalocean/scripts/render-nginx-conf.sh"
}

line_of() {
  local pattern="$1" file="$2"
  grep -n "$pattern" "$file" | head -n 1 | cut -d: -f1
}

simulate() {
  local mode="$1"
  local tmp
  tmp="$(mktemp -d)"
  local origin="$tmp/origin.git"
  local work="$tmp/work"
  local bin="$tmp/bin"
  local release="$tmp/state/RELEASE_SHA"
  local docker_log="$tmp/docker.log"
  make_repo "$origin" "$work"
  local sha_a sha_b
  sha_a="$(git -C "$work" rev-parse HEAD)"
  sha_b="$(git -C "$origin" rev-parse main)"
  [[ "$sha_a" != "$sha_b" ]] || fail "fixture commits were not distinct"
  mkdir -p "$(dirname "$release")"
  printf '%s\n' "$sha_a" > "$release"
  if [[ "$mode" == "success" ]]; then
    prepare_fakes "$work" "$bin" yes
  else
    prepare_fakes "$work" "$bin" no
  fi
  set +e
  PATH="$bin:$PATH" \
    GIGFLOW_ROOT="$work" \
    GIGFLOW_ENV_FILE="$work/.env.production" \
    GIGFLOW_RELEASE_SHA_FILE="$release" \
    GIGFLOW_BACKUP_STATE_DIR="$tmp/state" \
    GIGFLOW_BACKUP_ENV_FILE="$tmp/state/backup.spaces.env" \
    GIGFLOW_BACKUP_EXTRA_PATH="$bin" \
    GIGFLOW_MIGRATION_DIR="$REPO_ROOT/apps/api/prisma/migrations" \
    GIGFLOW_FAKE_MIGRATION_STATUS="$MIGRATION_STATUS" \
    GIGFLOW_HEALTH_ATTEMPTS=1 \
    GIGFLOW_HEALTH_SLEEP_SECONDS=0 \
    DOCKER_LOG="$docker_log" \
    bash "$DEPLOY_SH" >"$tmp/deploy.out" 2>&1
  local rc=$?
  set -e
  local head recorded
  head="$(git -C "$work" rev-parse HEAD)"
  recorded="$(tr -d '[:space:]' < "$release")"
  if grep -q 'do-not-log' "$tmp/deploy.out"; then
    fail "${mode} deploy printed a storage secret"
  fi
  if [[ "$mode" == "success" ]]; then
    [[ "$rc" -eq 0 ]] || fail "successful deploy exited ${rc}: $(cat "$tmp/deploy.out")"
    [[ "$head" == "$sha_b" ]] || fail "successful deploy HEAD ${head} was not target ${sha_b}"
    [[ "$recorded" == "$sha_b" ]] || fail "successful release file recorded ${recorded} instead of ${sha_b}"
    local build_line stop_line migrate_line start_line
    build_line="$(line_of ' build api migrate nginx' "$docker_log")"
    stop_line="$(line_of ' stop nginx api' "$docker_log")"
    migrate_line="$(line_of ' run --pull never --rm --no-deps migrate' "$docker_log")"
    start_line="$(line_of ' up -d --no-build --no-deps api' "$docker_log")"
    [[ -n "$build_line" && -n "$stop_line" && -n "$migrate_line" && -n "$start_line" ]] || fail "deploy did not build, stop, migrate, and start"
    [[ "$build_line" -lt "$stop_line" && "$stop_line" -lt "$migrate_line" && "$migrate_line" -lt "$start_line" ]] || fail "deploy ran migration before the backup window"
    grep -q 'application_bucket=app-bucket' "$tmp/deploy.out" || fail "application bucket was not preserved"
    grep -q 'backup_bucket=backup-bucket' "$tmp/deploy.out" || fail "backup bucket was not dedicated"
    grep -q 'app-bucket' "$work/.env.production" || fail "application bucket was not written back"
    if grep -q 'backup-secret-do-not-log' "$work/.env.production"; then
      fail "backup secret remained in the application env"
    fi
    grep -q "BACKUP_SPACES_BUCKET='backup-bucket'" "$tmp/state/backup.spaces.env" || fail "dedicated backup bucket was not saved"
    if grep -q 'app-secret-do-not-log' "$tmp/state/backup.spaces.env"; then
      fail "application secret was written to the backup env"
    fi
    if grep -q -- '--build' "$docker_log"; then
      fail "deploy rebuilt a container during the maintenance window"
    fi
    if grep -q 'run --no-build' "$docker_log"; then
      fail "deploy used the unsupported compose run flag"
    fi
    grep -q 'Applying database migrations from sha256:migrateimage' "$tmp/deploy.out" || fail "deploy did not record the migration image id"
    grep -q 'rollback-a1d2cd107593083f3f24fd3a665bdde6c4472f76' "$docker_log" || fail "deploy did not check the existing rollback image"
  else
    [[ "$rc" -ne 0 ]] || fail "failed deploy exited 0"
    [[ "$head" == "$sha_b" ]] || fail "failed deploy removed the candidate backup script"
    [[ "$recorded" == "$sha_a" ]] || fail "failed deploy release file recorded ${recorded} instead of previous ${sha_a}"
    [[ "$recorded" != "$sha_b" ]] || fail "failed deploy recorded the new commit"
    grep -q 'Database was not restored' "$tmp/deploy.out" || fail "failed deploy did not say the database was left in place"
    grep -q 'wget' "$docker_log" || fail "failed deploy did not reach the health check"
    grep -q ' up -d --no-build --no-deps api nginx' "$docker_log" || fail "rollback did not start the preserved image"
    if grep -q -- '--build' "$docker_log"; then
      fail "rollback rebuilt the application image"
    fi
    if grep -q 'restore-postgres.sh' "$tmp/deploy.out" "$docker_log"; then
      fail "failed deploy invoked a database restore"
    fi
  fi
  rm -rf "$tmp"
  printf '%s %s\n' "$sha_a" "$sha_b"
}

export REPO_ROOT
MIGRATION_STATUS="$("$PY_BIN" - <<'PY'
import os
from pathlib import Path
root = Path(os.environ["REPO_ROOT"]) / "apps" / "api" / "prisma" / "migrations"
names = sorted(path.name for path in root.iterdir() if path.is_dir())
if len(names) != 72 or names[-1] != "20261218210000_reviewer_demonstration":
    raise SystemExit(f"candidate migrations are {len(names)} ending {names[-1] if names else 'none'}")
print(f"{len(names)}|0|0|{names[-1]}")
PY
)"
[[ "$MIGRATION_STATUS" == "72|0|0|20261218210000_reviewer_demonstration" ]] || fail "migration status was ${MIGRATION_STATUS}"
pass "candidate contains 72 successful migration directories"

simulate failure >/dev/null
pass "failed deploy restores the previous image without the release marker or a database restore"

simulate success >/dev/null
pass "successful deploy preserves storage, migrates, and records the release SHA"

echo "ALL_PIPELINE_TESTS=PASS"
