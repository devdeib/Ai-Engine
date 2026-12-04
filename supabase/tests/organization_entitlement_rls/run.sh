#!/usr/bin/env bash
# Apply tenant entitlement RLS on disposable local PostgreSQL.
# Confirmation is the explicit argument --confirm-drop-test-schemas.
# Pass that argument on the command. ZEUS_RLS_TEST_CONFIRM is not accepted.
# Does not read production credentials.
set -euo pipefail
set +x

die() {
  printf '%s\n' "$1" >&2
  exit 1
}

reject_override() {
  local name="$1"
  local value="${!name-}"
  if [ -n "$value" ]; then
    die "Refusing to run: ${name} must be unset."
  fi
  unset "$name"
}

# Exactly one argument. Checked before any connection or SQL.
# An inherited ZEUS_RLS_TEST_CONFIRM value does not confirm this run.
if [ "$#" -ne 1 ] || [ "${1-}" != "--confirm-drop-test-schemas" ]; then
  die "Refusing to run: pass exactly --confirm-drop-test-schemas. ZEUS_RLS_TEST_CONFIRM is not accepted."
fi
unset ZEUS_RLS_TEST_CONFIRM

if [ "${PGDATABASE-}" != "zeus_entitlement_rls_test" ]; then
  die "Refusing to run: PGDATABASE must be zeus_entitlement_rls_test."
fi

# libpq can redirect or alter the session after PGHOST is chosen.
# PGHOSTADDR selects the TCP address. PGSERVICE and PGSERVICEFILE can
# supply host, hostaddr, port, and dbname. PGOPTIONS can set role and
# other session parameters before the preflight query. PGTARGETSESSIONATTRS
# and PGLOADBALANCEHOSTS choose among hosts. Values are not printed.
reject_override PGHOSTADDR
reject_override PGSERVICE
reject_override PGSERVICEFILE
reject_override PGOPTIONS
reject_override PGTARGETSESSIONATTRS
reject_override PGLOADBALANCEHOSTS

case "${PGHOST-}" in
  /var/run/postgresql)
    endpoint_class=socket
    ;;
  127.0.0.1|::1)
    endpoint_class=tcp
    ;;
  *)
    die "Refusing to run: PGHOST must be 127.0.0.1, ::1, or /var/run/postgresql."
    ;;
esac

if [ -z "${PGPORT-}" ]; then
  PGPORT=5432
else
  case "$PGPORT" in
    *[!0-9]*)
      die "Refusing to run: PGPORT must be a decimal integer from 1 through 65535."
      ;;
  esac
  if [ "${#PGPORT}" -gt 5 ] || [ "$PGPORT" != "${PGPORT#0}" ]; then
    die "Refusing to run: PGPORT must be a decimal integer from 1 through 65535."
  fi
  port_value=$((10#$PGPORT))
  if [ "$port_value" -lt 1 ] || [ "$port_value" -gt 65535 ]; then
    die "Refusing to run: PGPORT must be a decimal integer from 1 through 65535."
  fi
  unset port_value
fi

if [ -z "${PGUSER-}" ]; then
  die "Refusing to run: PGUSER is required."
fi
if [ -z "${PGPASSWORD-}" ]; then
  die "Refusing to run: PGPASSWORD is required."
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
TEST_DIR="${ROOT}/supabase/tests/organization_entitlement_rls"
MIGRATION="${ROOT}/supabase/migrations/20261203131726_organization_entitlement_rls.sql"

PSQL=(
  psql
  -X
  -w
  -h "$PGHOST"
  -p "$PGPORT"
  -U "$PGUSER"
  -d "$PGDATABASE"
  -v ON_ERROR_STOP=1
)

# Fixed SQL. The database name is a literal, not an environment value.
socket_preflight=$(cat <<'SQL'
DO $$
BEGIN
  IF current_database() IS DISTINCT FROM 'zeus_entitlement_rls_test' THEN
    RAISE EXCEPTION 'preflight refused: connected database is not zeus_entitlement_rls_test';
  END IF;
  IF inet_server_addr() IS NOT NULL OR inet_client_addr() IS NOT NULL THEN
    RAISE EXCEPTION 'preflight refused: Unix socket session is not local';
  END IF;
END
$$;
SQL
)

tcp_preflight=$(cat <<'SQL'
DO $$
BEGIN
  IF current_database() IS DISTINCT FROM 'zeus_entitlement_rls_test' THEN
    RAISE EXCEPTION 'preflight refused: connected database is not zeus_entitlement_rls_test';
  END IF;
  IF inet_server_addr() IS NULL
     OR inet_client_addr() IS NULL
     OR inet_server_addr() <> ALL (ARRAY['127.0.0.1'::inet, '::1'::inet])
     OR inet_client_addr() <> ALL (ARRAY['127.0.0.1'::inet, '::1'::inet])
  THEN
    RAISE EXCEPTION 'preflight refused: TCP session is not loopback';
  END IF;
END
$$;
SQL
)

if [ "$endpoint_class" = "socket" ]; then
  "${PSQL[@]}" -c "$socket_preflight"
else
  "${PSQL[@]}" -c "$tcp_preflight"
fi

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

echo "Running remaining organization-resource policy assertions"
"${PSQL[@]}" -f "${TEST_DIR}/remaining-resources.sql"

echo "PostgreSQL organization entitlement RLS integration passed"
