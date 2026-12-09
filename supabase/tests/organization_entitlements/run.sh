#!/usr/bin/env bash
# Apply the real organization entitlement migrations and run the SQL suite
# on a disposable PostgreSQL database.
# Requires PGHOST, PGUSER, PGPASSWORD, and PGDATABASE.
# Does not read production credentials.
set -euo pipefail

: "${PGHOST:?PGHOST is required}"
: "${PGUSER:?PGUSER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${PGDATABASE:?PGDATABASE is required}"
PGPORT="${PGPORT:-5432}"

if [ "$PGDATABASE" != "zeus_organization_entitlements_test" ]; then
  printf '%s\n' "Refusing to run: PGDATABASE must be zeus_organization_entitlements_test." >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
TEST_DIR="${ROOT}/supabase/tests/organization_entitlements"
MIGRATIONS=(
  "${ROOT}/supabase/migrations/20261202134220_organization_entitlements.sql"
  "${ROOT}/supabase/migrations/20261202144205_free_access_no_organization_cap.sql"
  "${ROOT}/supabase/migrations/20261204141118_reject_reactivate_soft_deleted_organization.sql"
)
SUITE="${ROOT}/supabase/tests/organization_entitlements.sql"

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

echo "Applying organizations prerequisite"
"${PSQL[@]}" -f "${TEST_DIR}/fixture.sql"

for migration in "${MIGRATIONS[@]}"; do
  echo "Applying $(basename "$migration")"
  "${PSQL[@]}" -f "$migration"
done

echo "Applying tenant access prerequisite"
"${PSQL[@]}" -f "${TEST_DIR}/tenant-access-prerequisite.sql"

echo "Applying organization entitlement RLS policies"
"${PSQL[@]}" -f "${ROOT}/supabase/migrations/20261203131726_organization_entitlement_rls.sql"

echo "Running organization entitlements SQL suite"
"${PSQL[@]}" -f "$SUITE"

echo "Running organization entitlement lifecycle"
"${PSQL[@]}" -f "${TEST_DIR}/lifecycle.sql"

echo "PostgreSQL organization entitlements integration passed"
