#!/usr/bin/env bash
# Runs the migration and the access tests on a throwaway local PostgreSQL.
set -euo pipefail
cd "$(dirname "$0")/.."
bin=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)
[ -n "$bin" ] || { echo "PostgreSQL is not installed"; exit 1; }
dir=$(mktemp -d)
as=()
if [ "$(id -u)" = 0 ]; then chown postgres "$dir"; as=(runuser -u postgres --); fi # PostgreSQL refuses to run as root
(cd "$dir" && "${as[@]}" "$bin/initdb" -D "$dir/db" -U postgres -A trust >/dev/null)
(cd "$dir" && "${as[@]}" "$bin/pg_ctl" -D "$dir/db" -o "-k $dir -c listen_addresses=" -l "$dir/log" -w start >/dev/null)
trap '(cd "$dir" && "${as[@]}" "$bin/pg_ctl" -D "$dir/db" -m immediate stop >/dev/null)' EXIT
cat tests/stub.sql migrations/*.sql tests/access.sql | "$bin/psql" -h "$dir" -U postgres -X -q -v ON_ERROR_STOP=1 2>&1 | sed 's/^.*WARNING:  //'
