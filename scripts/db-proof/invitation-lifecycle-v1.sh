#!/usr/bin/env bash
# ============================================================================
# invitation-lifecycle-v1 -- REAL PostgreSQL proof of the full invitation lifecycle
# for 20261204130000_invitation_registered_in_time_v1 (PR #4003, review round 30).
# Synthetic data only. No Docker, no Supabase, no existing server.
#
#   bash scripts/db-proof/invitation-lifecycle-v1.sh      (needs initdb/pg_ctl/psql 16 on PATH)
#
# SELF-CONTAINED: the script never connects to a cluster it did not create.
#   - initdb into a fresh `mktemp -d` directory, start it on its own loopback
#     port (no Unix socket) with a random `cluster_name`, and refuse to go on
#     unless the server answering on that port reports exactly that name;
#   - one uniquely named database inside it;
#   - an EXIT trap stops that cluster and removes only that directory;
#   - `set -euo pipefail` and `psql -v ON_ERROR_STOP=1` on every step,
#     administrative and rollback-snapshot steps included.
#
# Steps: the rollback installs the production bodies on the prelude's stand-ins,
# the real migration is applied, the lifecycle runs, the rollback must restore
# every replaced body and ACL exactly AND leave the full public function set
# identical (non-empty, nothing added or lost), and the migration must re-apply.
# ============================================================================
set -euo pipefail
export PGCLIENTENCODING=UTF8
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261204130000_invitation_registered_in_time_v1
MIG="$REPO/supabase/migrations/$NAME.sql"; DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
for f in "$MIG" "$DOWN" "$HERE/invitation-lifecycle-v1.prelude.sql" "$HERE/invitation-lifecycle-v1.sql"; do
  [ -f "$f" ] || { echo "missing $f" >&2; exit 2; }
done
for bin in initdb pg_ctl psql pg_isready od; do
  command -v "$bin" >/dev/null || { echo "missing $bin on PATH" >&2; exit 2; }
done
# No external target can be named: the old PGPROOF_HOST/PGPROOF_PORT knobs are refused.
if [ -n "${PGPROOF_HOST:-}${PGPROOF_PORT:-}" ]; then
  echo "refusing PGPROOF_HOST/PGPROOF_PORT: this proof only runs on a cluster it creates itself" >&2; exit 2
fi

# ---- own temporary cluster -------------------------------------------------
WORK="$(mktemp -d "${TMPDIR:-/tmp}/invitation-lifecycle-v1.XXXXXXXX")"
DATA="$WORK/data"; ERR="$WORK/err.log"
STARTED=0
cleanup() {
  local rc=$?
  set +e
  if [ "$STARTED" = 1 ]; then pg_ctl -D "$DATA" -m immediate -w stop >/dev/null 2>&1; fi
  # Only the directory this run created (the mktemp result, shape-checked).
  case "$WORK" in */invitation-lifecycle-v1.????????) rm -rf -- "$WORK" ;; esac
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

HEX=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
TOKEN="ilv1_$HEX"
DB="invitation_lifecycle_v1_$HEX"
initdb -D "$DATA" -U postgres --auth=trust -E UTF8 --no-locale >"$WORK/initdb.log" 2>&1 \
  || { echo "initdb failed" >&2; cat "$WORK/initdb.log" >&2; exit 1; }
{
  echo "listen_addresses = '127.0.0.1'"
  echo "unix_socket_directories = ''"
  echo "cluster_name = '$TOKEN'"
} >>"$DATA/postgresql.conf"

PORT=""
for _ in $(seq 1 20); do
  cand=$(( 20000 + $(od -An -N2 -tu2 /dev/urandom | tr -d ' ') % 40000 ))
  # Something already answers there: not ours, pick another port.
  if pg_isready -q -h 127.0.0.1 -p "$cand" >/dev/null 2>&1; then continue; fi
  echo "port = $cand" >>"$DATA/postgresql.conf"   # the last `port` line wins
  if pg_ctl -D "$DATA" -w -t 60 -l "$WORK/pg.log" start >/dev/null 2>&1; then
    STARTED=1; PORT=$cand; break
  fi
done
[ -n "$PORT" ] || { echo "could not start the temporary cluster" >&2; cat "$WORK/pg.log" >&2 2>/dev/null || true; exit 1; }

ADMINP=(psql -X -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -tA -q -v ON_ERROR_STOP=1)
PSQL=(psql -X -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" -tA -q -v ON_ERROR_STOP=1)
# Identity proof: the server on this port is the one this run started.
SEEN=$("${ADMINP[@]}" -c "show cluster_name" | tr -d '\r')
[ "$SEEN" = "$TOKEN" ] || { echo "refusing: server on port $PORT is not the cluster this run started" >&2; exit 2; }

"${ADMINP[@]}" -c "create database $DB" >/dev/null
for role in anon authenticated service_role; do
  "${ADMINP[@]}" -c "create role $role nologin" >/dev/null
done

run_file() { "${PSQL[@]}" -f "$1" >/dev/null 2>"$ERR" || { echo "FAILED: $1" >&2; cat "$ERR" >&2; exit 1; }; }
# Used inside $(...): a failure prints to stderr and fails the assignment, which `set -e` stops on.
snap() { "${PSQL[@]}" -c "$1" 2>"$ERR" | tr -d '\r' || { echo "FAILED: snapshot" >&2; cat "$ERR" >&2; return 1; }; }

run_file "$HERE/invitation-lifecycle-v1.prelude.sql"
run_file "$DOWN"
"${PSQL[@]}" -c "revoke all on function public.get_invitation_preview_v1(text), public.get_invitation_preview_v2(text), public.confirm_my_email_v1() from public, anon" \
             -c "grant execute on function public.get_invitation_preview_v1(text), public.get_invitation_preview_v2(text), public.confirm_my_email_v1() to authenticated" >/dev/null

# The ten functions the migration replaces and the rollback must restore (body + ACL), sorted.
EXPECTED="accept_invitation_by_id_v2 accept_invitation_v2 confirm_my_email_v1 decline_invitation_v2 get_invitation_preview_v1 get_invitation_preview_v2 list_invitations_for_me_v1 list_my_referral_context_v1 request_email_verification_v1 revoke_invitation_v1"
IN_LIST="'${EXPECTED// /\',\'}'"
BODIES="select proname||'('||pg_get_function_identity_arguments(oid)||')|'||md5(prosrc)||'|'||coalesce(proacl::text,'') from pg_proc
 where pronamespace='public'::regnamespace and proname in ($IN_LIST) order by 1"
NAMES="select string_agg(distinct proname, ' ' order by proname) from pg_proc where pronamespace='public'::regnamespace and proname in ($IN_LIST)"
# The FULL public function set (signature, body, ACL, security definer, config, owner), minus
# the lifecycle file's own test helpers, which it creates after the migration and never drops.
FULLSET="select p.oid::regprocedure::text||'|'||md5(p.prosrc)||'|'||coalesce(p.proacl::text,'')||'|'||p.prosecdef||'|'||coalesce(p.proconfig::text,'')||'|'||pg_get_userbyid(p.proowner)
 from pg_proc p where p.pronamespace='public'::regnamespace
 and p.proname not in ('t_as','t_as_s','t_exp','t_gts','t_oc','t_receipts') order by 1"

BEFORE=$(snap "$BODIES"); FULL_BEFORE=$(snap "$FULLSET"); NAMES_BEFORE=$(snap "$NAMES")
[ -n "$BEFORE" ] && [ -n "$FULL_BEFORE" ] || { echo "EMPTY function snapshot before migration" >&2; exit 1; }
[ "$NAMES_BEFORE" = "$EXPECTED" ] || { echo "function set before migration incomplete: [$NAMES_BEFORE]" >&2; exit 1; }

run_file "$MIG"
FULL_MIGRATED=$(snap "$FULLSET")
[ "$FULL_MIGRATED" != "$FULL_BEFORE" ] || { echo "migration changed no function" >&2; exit 1; }
printf '%s\n' "$FULL_MIGRATED" | grep -q 'invitation_registered_in_time_v1(uuid)|' \
  || { echo "migration did not create invitation_registered_in_time_v1(uuid)" >&2; exit 1; }

OUT=$("${PSQL[@]}" -f "$HERE/invitation-lifecycle-v1.sql" 2>"$ERR" | tr -d '\r' | grep -v '^$') \
  || { echo "FAILED: lifecycle" >&2; cat "$ERR" >&2; exit 1; }
printf '%s\n' "$OUT"

run_file "$DOWN"
AFTER=$(snap "$BODIES"); FULL_AFTER=$(snap "$FULLSET"); NAMES_AFTER=$(snap "$NAMES")
[ -n "$AFTER" ] && [ -n "$FULL_AFTER" ] || { echo "EMPTY function snapshot after rollback" >&2; exit 1; }
[ "$NAMES_AFTER" = "$EXPECTED" ] || { echo "function set after rollback incomplete: [$NAMES_AFTER]" >&2; exit 1; }
if [ "$BEFORE" != "$AFTER" ]; then
  echo "ROLLBACK DIFFERS (replaced bodies/ACL)"; diff <(printf '%s\n' "$BEFORE") <(printf '%s\n' "$AFTER") || true; exit 1
fi
if [ "$FULL_BEFORE" != "$FULL_AFTER" ]; then
  echo "ROLLBACK DIFFERS (full public function set)"; diff <(printf '%s\n' "$FULL_BEFORE") <(printf '%s\n' "$FULL_AFTER") || true; exit 1
fi
echo "ROLLBACK IDENTICAL ($(printf '%s\n' "$FULL_AFTER" | wc -l | tr -d ' ') public functions, $(printf '%s\n' "$AFTER" | wc -l | tr -d ' ') replaced bodies)"

run_file "$MIG"; echo "re-apply after rollback OK"
printf '%s\n' "$OUT" | grep -q '^TOTAL [0-9]* FAIL 0' || { echo "lifecycle reported failures" >&2; exit 1; }
echo "PROOF PASSED"
