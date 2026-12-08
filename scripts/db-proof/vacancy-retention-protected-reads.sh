#!/usr/bin/env bash
# ============================================================================
# vacancy_retention_protected_id_reads_v1 — scratch PostgreSQL proof.
#
# Spins up a THROWAWAY cluster (initdb in a temp dir, never a shared stack),
# runs vacancy-retention-protected-reads.proof.sql — which executes the
# migration and its rollback verbatim against stand-in tables — prints every
# `PROOF ... PASS|FAIL`, and tears the cluster down. Exit 1 on any FAIL or ERROR.
#
# Usage:  bash scripts/db-proof/vacancy-retention-protected-reads.sh
# Env:    PG_BIN (default: dir of `initdb` on PATH), PGPROOF_PORT (default 55437)
# ============================================================================
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PG_BIN="${PG_BIN:-$(dirname "$(command -v initdb || echo /usr/lib/postgresql/16/bin/initdb)")}"
PORT="${PGPROOF_PORT:-55437}"
DIR="$(mktemp -d -t lmw-vacret-proof.XXXXXX)"
cleanup() { "$PG_BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1; rm -rf "$DIR"; }
trap cleanup EXIT
"$PG_BIN/initdb" -D "$DIR/data" -U postgres --auth=trust >/dev/null || { echo "initdb failed"; exit 2; }
"$PG_BIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -c listen_addresses=127.0.0.1" -l "$DIR/pg.log" -w start >/dev/null \
  || { echo "pg start failed"; cat "$DIR/pg.log"; exit 2; }
OUT="$( cd "$HERE" && "$PG_BIN/psql" -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -qtA \
        -f vacancy-retention-protected-reads.proof.sql 2>&1 )"
echo "$OUT" | grep -E "PROOF|ERROR" | sed -E 's/^(psql:[^ ]+ )?NOTICE:  //'
if echo "$OUT" | grep -q "PROOF .* FAIL"; then echo "RESULT: FAIL"; exit 1; fi
if echo "$OUT" | grep -q "ERROR"; then echo "RESULT: FAIL (error)"; exit 1; fi
echo "$OUT" | grep -c "PASS" | sed 's/^/RESULT: PASS count = /'
