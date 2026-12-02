#!/usr/bin/env bash
# Apply and execute the platform-admin bootstrap migration on a disposable
# PostgreSQL 15 database. Requires PGHOST, PGUSER, PGPASSWORD, and PGDATABASE.
# Does not read production credentials.
set -euo pipefail

: "${PGHOST:?PGHOST is required}"
: "${PGUSER:?PGUSER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${PGDATABASE:?PGDATABASE is required}"
PGPORT="${PGPORT:-5432}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
TEST_DIR="${ROOT}/supabase/tests/platform_admin_bootstrap"
MIGRATION="${ROOT}/supabase/migrations/20261202190000_platform_admin_bootstrap.sql"

PSQL=(psql
  -h "$PGHOST"
  -p "$PGPORT"
  -U "$PGUSER"
  -d "$PGDATABASE"
  -v ON_ERROR_STOP=1
  -X
)

echo "PostgreSQL version:"
"${PSQL[@]}" -c "SELECT version();"

echo "Applying test fixture"
"${PSQL[@]}" -f "${TEST_DIR}/fixture.sql"

echo "Applying bootstrap migration"
"${PSQL[@]}" -f "$MIGRATION"
echo "Migration applied"

echo "Running partial-failure transaction"
set +e
partial_output="$("${PSQL[@]}" -f "${TEST_DIR}/partial_failure.sql" 2>&1)"
partial_status=$?
set -e
printf '%s\n' "$partial_output"
if [[ "$partial_status" -eq 0 ]]; then
  echo "partial bootstrap was expected to fail"
  exit 1
fi
if [[ "$partial_output" != *"forced event failure"* ]]; then
  echo "partial bootstrap failed for an unexpected reason"
  exit 1
fi
partial_admins="$("${PSQL[@]}" -tA -c "SELECT count(*) FROM public.platform_admins;")"
partial_events="$("${PSQL[@]}" -tA -c "SELECT count(*) FROM public.platform_admin_events;")"
partial_admins="$(echo "$partial_admins" | tr -d '[:space:]')"
partial_events="$(echo "$partial_events" | tr -d '[:space:]')"
if [[ "$partial_admins" != "0" || "$partial_events" != "0" ]]; then
  echo "failed bootstrap left admins=${partial_admins} events=${partial_events}"
  exit 1
fi
echo "Failed bootstrap left no admin or audit row"

echo "Running privilege, RLS, bootstrap, and idempotency assertions"
"${PSQL[@]}" -f "${TEST_DIR}/assertions.sql"

echo "Running overlapping bootstrap attempts"
USER_C="dddddddd-dddd-4ddd-8ddd-dddddddddddd"
USER_D="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
"${PSQL[@]}" -c "TRUNCATE public.platform_admins, public.platform_admin_events;"
"${PSQL[@]}" -c "INSERT INTO auth.users (id) VALUES ('${USER_C}'::uuid), ('${USER_D}'::uuid);"

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

cat >"${tmpdir}/session-a.sql" <<SQL
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.bootstrap_first_platform_admin('${USER_C}'::uuid);
SELECT pg_sleep(4);
COMMIT;
SQL

"${PSQL[@]}" -f "${tmpdir}/session-a.sql" >"${tmpdir}/session-a.out" 2>&1 &
pid_a=$!

held="0"
for _ in $(seq 1 50); do
  if ! kill -0 "$pid_a" 2>/dev/null; then
    echo "first bootstrap session exited before the lock was observed"
    cat "${tmpdir}/session-a.out"
    wait "$pid_a" || true
    exit 1
  fi
  held="$("${PSQL[@]}" -tA -c "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND classid = 814271 AND objid = 1 AND granted;")"
  held="$(echo "$held" | tr -d '[:space:]')"
  if [[ "$held" == "1" ]]; then
    break
  fi
  sleep 0.2
done

if [[ "$held" != "1" ]]; then
  echo "advisory lock was not held by the first bootstrap transaction"
  cat "${tmpdir}/session-a.out"
  kill "$pid_a" 2>/dev/null || true
  wait "$pid_a" || true
  exit 1
fi

cat >"${tmpdir}/session-b.sql" <<SQL
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.bootstrap_first_platform_admin('${USER_D}'::uuid);
COMMIT;
SQL
session_b="$("${PSQL[@]}" -tA -f "${tmpdir}/session-b.sql")"
set +e
wait "$pid_a"
status_a=$?
set -e
echo "Session A:"
cat "${tmpdir}/session-a.out"
echo "Session B: ${session_b}"
if [[ "$status_a" -ne 0 ]]; then
  echo "first bootstrap session failed"
  exit "$status_a"
fi

case "$session_b" in
  *'"ok": false'*ALREADY_BOOTSTRAPPED*) ;;
  *)
    echo "overlapping second bootstrap was not rejected"
    exit 1
    ;;
esac

admin_count="$("${PSQL[@]}" -tA -c "SELECT count(*) FROM public.platform_admins;")"
event_count="$("${PSQL[@]}" -tA -c "SELECT count(*) FROM public.platform_admin_events WHERE action = 'bootstrap';")"
winner="$("${PSQL[@]}" -tA -c "SELECT user_id FROM public.platform_admins;")"
admin_count="$(echo "$admin_count" | tr -d '[:space:]')"
event_count="$(echo "$event_count" | tr -d '[:space:]')"
winner="$(echo "$winner" | tr -d '[:space:]')"

if [[ "$admin_count" != "1" || "$event_count" != "1" || "$winner" != "$USER_C" ]]; then
  echo "concurrency result admins=${admin_count} events=${event_count} winner=${winner}"
  exit 1
fi

echo "Concurrent bootstrap created exactly one administrator"
echo "PostgreSQL 15 bootstrap integration passed"
