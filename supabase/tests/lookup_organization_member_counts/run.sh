#!/usr/bin/env bash
# Apply and execute the member-count lookup on disposable PostgreSQL 15.
# Requires PGHOST, PGUSER, PGPASSWORD, and PGDATABASE.
# Does not read production credentials.
set -euo pipefail

: "${PGHOST:?PGHOST is required}"
: "${PGUSER:?PGUSER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${PGDATABASE:?PGDATABASE is required}"
PGPORT="${PGPORT:-5432}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
TEST_DIR="${ROOT}/supabase/tests/lookup_organization_member_counts"
MIGRATION="${ROOT}/supabase/migrations/20261203130000_lookup_organization_member_counts.sql"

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

echo "Applying member-count migration"
"${PSQL[@]}" -f "$MIGRATION"

echo "Running permission and count assertions"
"${PSQL[@]}" -f "${TEST_DIR}/assertions.sql"

echo "PostgreSQL 15 organization member-count integration passed"
