#!/usr/bin/env bash
# Run from the patched full checkout. The argument selects targeted or two full gates.
# Requires local MariaDB 10.11 and the same database create/drop privileges as CI.
set -euo pipefail
mode=${1:-targeted}
[[ $# -le 1 && ( $mode == targeted || $mode == full ) ]] || { echo "Usage: verify-db.sh [targeted|full]" >&2; exit 2; }
: "${LEASEOS_TEST_DB_USER:?Set the local test MariaDB username}"
[[ $LEASEOS_TEST_DB_USER =~ ^[A-Za-z0-9_]+$ ]] || exit 2
pass=${LEASEOS_TEST_DB_PASSWORD:-}
if [[ $pass =~ [@:/?#[:space:]] ]]; then echo "Use simple test credentials supported by the repo gate URL parser." >&2; exit 2; fi
if [[ -n ${WIDGET_DB_SOCKET:-} ]]; then echo "Unset WIDGET_DB_SOCKET for this check." >&2; exit 2; fi
for path in scripts/ci-gate.sh scripts/local-db-gate.sh server/fixtureUsers.db.test.ts; do [[ -f $path ]] || { echo "Missing $path; run in the patched checkout." >&2; exit 2; }; done
sql() { MYSQL_PWD="$pass" mysql --no-defaults --protocol=TCP -h 127.0.0.1 -P 3306 -u "$LEASEOS_TEST_DB_USER" -NB "$@"; }
new_name() { node -e 'console.log("leaseos46_"+require("node:crypto").randomBytes(8).toString("hex"))'; }
base="mysql://${LEASEOS_TEST_DB_USER}${pass:+:$pass}@127.0.0.1:3306/"
result=$(mktemp -d "${TMPDIR:-/tmp}/leaseos46-results.XXXXXXXX")
echo "Evidence directory: $result"
export LEASEOS_DB_LOG_DIR="${LEASEOS_DB_LOG_DIR:-$result}"
if [[ $mode == full ]]; then
  for run in 1 2; do
    db=$(new_name)
    export DATABASE_URL="$base$db"
    echo "Gate $run uses $db; a failed run leaves its databases for inspection."
    bash scripts/local-db-gate.sh 2>&1 | tee "$result/gate-$run.log"
    grep -Fxq '== PASS ==' "$result/gate-$run.log"
    sql -e "DROP DATABASE \`$db\`; DROP DATABASE \`${db}_widgets\`;"
  done
  exit 0
fi

db=$(new_name); widgets="${db}_widgets"
export DATABASE_URL="$base$db" WIDGET_DB_URL="$base$widgets"
echo "Targeted verification uses $db and $widgets."
bash scripts/local-db-gate.sh --check
version=$(sql -e 'SELECT VERSION()')
[[ $version == 10.11.*MariaDB* ]] || { echo "Expected MariaDB 10.11, got $version" >&2; exit 1; }
# CREATE without IF NOT EXISTS refuses an accidental name collision.
sql -e "CREATE DATABASE \`$db\`; CREATE DATABASE \`$widgets\`;"
bash scripts/apply-migrations.sh >"$result/migrate.log"
run_files() {
  local tag=$1; shift
  pnpm exec vitest run "$@" --reporter=default --reporter=json \
    --outputFile.json="$result/$tag.json" 2>&1 | tee "$result/$tag.log"
  node --input-type=module - "$result/$tag.json" "$@" <<'JS'
import {readFileSync} from 'node:fs';
const [report, ...files] = process.argv.slice(2);
const results = JSON.parse(readFileSync(report, 'utf8')).testResults;
for (const file of files) {
  const suite = results.find(r => r.name === file || r.name.endsWith('/'+file));
  if (!suite?.assertionResults?.length || suite.assertionResults.some(t => t.status !== 'passed'))
    throw new Error('Missing, skipped or failed assertions: '+file);
}
JS
}
for n in 1 2 3; do
  run_files widgets-$n server/widgetPersistence.db.test.ts
done
run_files guard server/testIdBands.test.ts server/fixtureUsers.db.test.ts server/organizationScopedRoles.db.test.ts
for n in 1 2 3; do
  run_files reused-$n server/dispatchRoleUnassign.db.test.ts server/sourceProfile.db.test.ts
done
# Both schemas now contain the widget FK. The scoped query must select exactly one.
found=$(sql "$widgets" -e "SELECT CONCAT(COUNT(*),'/',COALESCE(MIN(DELETE_RULE),'')) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='widgetLayoutItems_layout_fk'")
[[ $found == "1/CASCADE" ]] || { echo "Unexpected FK result $found" >&2; exit 1; }
also=$(sql "$db" -e "SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='widgetLayoutItems_layout_fk'")
[[ $also == 1 ]] || { echo "Missing second-schema widget FK control" >&2; exit 1; }
sql -e "DROP DATABASE \`$db\`; DROP DATABASE \`$widgets\`;"
echo "PASS targeted verification; three widget and three reused-database runs recorded."
