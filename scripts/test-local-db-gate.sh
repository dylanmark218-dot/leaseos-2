#!/usr/bin/env bash
# Hermetic contract for the local wrapper, including its destructive boundary.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
lab=$(mktemp -d)
trap 'rm -rf -- "$lab"' EXIT
mkdir -p "$lab/bin" "$lab/scripts" "$lab/logs"
cp "$src/local-db-gate.sh" "$lab/scripts/"
wrapper="$lab/scripts/local-db-gate.sh"
cd "$lab"
export LEASEOS_DB_LOG_DIR="$lab/logs" TEST_STATE="$lab" PATH="$lab/bin:$PATH"
unset WIDGET_DB_SOCKET
cat > bin/mysql <<'MOCK'
#!/bin/sh
echo probe >> "$TEST_STATE/events"
[ -f "$TEST_STATE/ready" ]
MOCK
cat > bin/service <<'MOCK'
#!/bin/sh
echo "$2" >> "$TEST_STATE/events"
case $2 in
  status) if [ -f "$TEST_STATE/stopped" ]; then echo "MariaDB is stopped"; exit "${STATUS_STOP_RC:-3}"; fi ;;
  start) if [ -f "$TEST_STATE/start_error" ]; then exit 1; fi
         rm -f "$TEST_STATE/stopped"; if [ ! -f "$TEST_STATE/stays_unready" ]; then touch "$TEST_STATE/ready"; fi ;;
esac
MOCK
for bin in journalctl dmesg sleep; do
  echo -e '#!/bin/sh\nexit 0' > "bin/$bin"
done
cat > scripts/ci-gate.sh <<'MOCK'
echo gate >> "$TEST_STATE/events"
if [ -f "$TEST_STATE/crash" ]; then rm -f "$TEST_STATE/ready"; fi
exit "${GATE_RC:-0}"
MOCK
chmod +x bin/*
export DATABASE_URL='mysql://runner:example@127.0.0.1:3306/leaseos46_test'
run_rc() {
  local expected=$1 rc=0
  shift
  : > events
  bash "$wrapper" "$@" > output 2>&1 || rc=$?
  [[ $rc == "$expected" ]] || { cat output; exit 1; }
}
no_start() { ! grep -qx start events; }
count() { grep -cx "$1" events || true; }

touch ready
run_rc 0 --check
[[ $(count probe) == 1 && $(count gate) == 0 ]] && no_start || exit 1
run_rc 2 ''
[[ ! -s events ]]
DATABASE_URL='mysql://user@elsewhere:3306/leaseos46_test' run_rc 2
[[ ! -s events ]]
DATABASE_URL='mysql://user@127.0.0.1:3306/production' run_rc 2
[[ ! -s events ]]
WIDGET_DB_SOCKET=/tmp/other run_rc 2
[[ ! -s events ]]
rm ready; touch stopped
run_rc 0
[[ $(count start) == 1 && $(count probe) == 2 && $(count gate) == 1 ]]
rm ready
run_rc 1
no_start
[[ $(count gate) == 0 ]]
touch stopped start_error
run_rc 1
[[ $(count start) == 1 && $(count gate) == 0 ]]
rm start_error
touch stays_unready
STATUS_STOP_RC=1 run_rc 1
[[ $(count start) == 1 && $(count probe) == 11 && $(count gate) == 0 ]]
grep -q 'readiness failed' output
rm stays_unready
touch ready
GATE_RC=17 run_rc 17
no_start
[[ $(count gate) == 1 ]]
grep -q 'gate failed; database answering' output
touch crash
GATE_RC=23 run_rc 23
no_start
[[ $(count gate) == 1 ]]
grep -q 'gate failed; database unreachable' output
if grep -R -q 'runner:example\|mysql://' output logs; then exit 1; fi
echo "PASS local preflight and gate exit-status checks (stubbed service and SQL client)"
