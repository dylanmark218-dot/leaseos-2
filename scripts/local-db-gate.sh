#!/usr/bin/env bash
# Run from a full checkout on a local, service-managed MariaDB 10.11 host.
# The canonical gate recreates the named database and its scratch siblings.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if (( $# > 1 )) || { (( $# == 1 )) && [[ $1 != --check ]]; }; then
  echo "Usage: bash scripts/local-db-gate.sh [--check]" >&2; exit 2
fi
# Match the same simple URL syntax as ci-gate.sh, but require a disposable,
# local, per-run schema. Never manage a remote service or print a URL.
url_re='^mysql://([A-Za-z0-9_]+)(:([^@:/?#[:space:]]+))?@127\.0\.0\.1:3306/(leaseos46_[A-Za-z0-9_]{1,28})$'
if [[ ! ${DATABASE_URL:-} =~ $url_re ]]; then
  echo "Use 127.0.0.1:3306 and a disposable leaseos46_<run> schema (1-28 suffix characters)." >&2
  exit 2
fi
user=${BASH_REMATCH[1]}; password=${BASH_REMATCH[3]:-}
if [[ -n ${WIDGET_DB_SOCKET:-} ]]; then
  echo "Unset WIDGET_DB_SOCKET so the widget tests use this run's disposable database." >&2; exit 2
fi
for bin in mysql service; do command -v "$bin" >/dev/null || { echo "Missing $bin" >&2; exit 2; }; done
probe() {
  MYSQL_PWD="$password" mysql --no-defaults --protocol=TCP --connect-timeout=2 -h 127.0.0.1 -P 3306 -u "$user" -NB -e "SELECT 1" >/dev/null
}
logdir=${LEASEOS_DB_LOG_DIR:-${TMPDIR:-/tmp}}
log=$(mktemp "$logdir/leaseos46-db.XXXXXXXX")
stamp() {
  date -u +%FT%TZ
  cat /proc/sys/kernel/random/boot_id /proc/uptime 2>/dev/null || true
  ps -p 1 -o pid=,lstart=,comm= || true
  ps -C mariadbd -o pid=,lstart=,comm= || true
}
evidence() {
  {
    echo "== $1 =="; stamp
    service mariadb status || true
    stat /run/mysqld/mysqld.pid /run/mysqld/mysqld.sock 2>/dev/null || true
    if command -v journalctl >/dev/null; then
      journalctl --list-boots --no-pager -n 3 || true
      journalctl -u mariadb --no-pager -n 80 || true
      journalctl -k --since "$since" --no-pager -n 120 | grep -Ei 'oom|out of memory|killed process|mariadbd' || true
    fi
    if command -v dmesg >/dev/null; then
      dmesg | grep -Ei 'oom|out of memory|killed process|mariadbd' | tail -n 30 || true
    fi
    for path in /var/log/mysql/error.log /var/log/mariadb/mariadb.log /var/lib/mysql/*.err; do
      if [[ -f $path && -r $path ]]; then tail -n 50 "$path"; fi
    done
  } >>"$log" 2>&1
  echo "Local database evidence ($1): $log" >&2
}
since=$(date -u '+%Y-%m-%d %H:%M:%S UTC')
stamp >"$log"
echo "Local MariaDB diagnostics: $log" >&2
if ! probe 2>>"$log"; then
  evidence "initial probe failed"
  rc=0; status=$(LC_ALL=C service mariadb status 2>&1) || rc=$?
  # LSB code 3 means stopped. Some SysV scripts instead return 1 and
  # explicitly report that MariaDB is stopped, including after a VM restart.
  if [[ $rc != 3 ]] && ! { [[ $rc == 1 ]] && [[ $status == *"is stopped"* ]]; }; then
    echo "Database unreachable; service is running or its state is unknown." >&2; exit 1
  fi
  if ! service mariadb start >>"$log" 2>&1; then evidence "start failed"; exit 1; fi
  ready=false
  for ((n=0; n<10; n++)); do
    if probe 2>>"$log"; then ready=true; break; fi
    if (( n < 9 )); then sleep 1; fi
  done
  if [[ $ready != true ]]; then evidence "readiness failed"; exit 1; fi
fi
if [[ ${1:-} == --check ]]; then echo "MariaDB answered the local TCP SQL probe."; exit 0; fi
if bash scripts/ci-gate.sh; then exit 0; else rc=$?; fi
if probe 2>>"$log"; then evidence "gate failed; database answering"; else evidence "gate failed; database unreachable"; fi
exit "$rc"
