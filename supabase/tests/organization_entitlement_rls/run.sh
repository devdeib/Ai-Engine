#!/usr/bin/env bash
# Apply tenant entitlement RLS on disposable PostgreSQL.
# Requires PGHOST, PGUSER, PGPASSWORD, and PGDATABASE.
# Does not read production credentials.
set -euo pipefail

: "${PGHOST:?PGHOST is required}"
: "${PGUSER:?PGUSER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${PGDATABASE:?PGDATABASE is required}"
PGPORT="${PGPORT:-5432}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
TEST_DIR="${ROOT}/supabase/tests/organization_entitlement_rls"
MIGRATION="${ROOT}/supabase/migrations/20261203131726_organization_entitlement_rls.sql"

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

echo "Applying entitlement RLS migration"
"${PSQL[@]}" -f "$MIGRATION"

echo "Reapplying entitlement RLS migration"
"${PSQL[@]}" -f "$MIGRATION"

echo "Running authenticated policy assertions"
"${PSQL[@]}" -f "${TEST_DIR}/assertions.sql"

echo "PostgreSQL organization entitlement RLS integration passed"
