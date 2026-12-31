#!/usr/bin/env bash
# Non-production checks for the guarded rollback. Uses a fake docker command.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
: > "$tmp/env"
cat > "$tmp/docker" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
case "$*" in
  run*) [[ "${FAKE_NEW:-0}" == 1 ]] ;;
  *pg_trigger*) echo "${FAKE_GUARDS:-2}" ;;
  *blocksDelivery*) echo "${FAKE_HOLDS:-0}" ;;
  *REJECTED*) echo "${FAKE_OPEN:-0}" ;;
  *BigieCustomsRequest*) echo "${FAKE_RECORDS:-0}" ;;
  *CommerceCheckout*) echo "${FAKE_MANUAL:-0}" ;;
  *CommerceOrder*) echo 0 ;;
esac
EOF
chmod +x "$tmp/docker"
export FAKE_LOG="$tmp/log" GIGFLOW_ROOT="$tmp" GIGFLOW_ENV_FILE="$tmp/env" GIGFLOW_RELEASE_SHA_FILE="$tmp/sha" PATH="$tmp:$PATH"

run() { : > "$FAKE_LOG"; bash "$SCRIPT_DIR/rollback-customs-release.sh" "$SHA" > "$tmp/out" 2>&1; }
refused() {
  if env CONFIRM_ROLLBACK=YES "$@" bash "$SCRIPT_DIR/rollback-customs-release.sh" "$SHA" > "$tmp/out" 2>&1; then echo "FAIL: accepted $*"; exit 1; fi
  grep -q ROLLBACK_REFUSED "$tmp/out" || { cat "$tmp/out"; exit 1; }
  if grep -q '^tag ' "$FAKE_LOG"; then echo "FAIL: changed image for $*"; exit 1; fi
  echo "PASS: refused $*"
}

: > "$FAKE_LOG"
refused FAKE_GUARDS=1 FAKE_NEW=1
refused FAKE_HOLDS=1
refused FAKE_HOLDS=error
refused FAKE_OPEN=1
refused FAKE_MANUAL=1
refused FAKE_RECORDS=1
refused BIGIE_INTERNATIONAL_CHECKOUT=enabled
run
grep -q ROLLBACK_CHECK_PASSED "$tmp/out"
if grep -q '^tag ' "$FAKE_LOG"; then echo "FAIL: check changed image"; exit 1; fi
echo "PASS: check alone changes nothing"
CONFIRM_ROLLBACK=YES run
[[ "$(cat "$tmp/sha")" == "$SHA" ]]
CONFIRM_ROLLBACK=YES FAKE_NEW=1 FAKE_HOLDS=1 FAKE_MANUAL=1 run
echo "PASS: confirmed rollback to a compatible release"
