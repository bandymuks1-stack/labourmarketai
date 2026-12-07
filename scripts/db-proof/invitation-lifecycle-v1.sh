#!/usr/bin/env bash
# ============================================================================
# invitation-lifecycle-v1 -- REAL PostgreSQL proof of the full invitation lifecycle
# for 20261204070000_invitation_registered_in_time_v1 (PR #4003, review round 30).
# Throwaway local PG16, no Docker, no Supabase. Synthetic data only.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 58743 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=58743 bash scripts/db-proof/invitation-lifecycle-v1.sh
#
# Steps: the rollback installs the production bodies on the prelude's stand-ins,
# the real migration is applied, the lifecycle runs, the rollback must restore
# every replaced body and ACL exactly, and the migration must re-apply.
# Uses database `invitation_lifecycle_v1` (dropped and rebuilt). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261204070000_invitation_registered_in_time_v1
MIG="$REPO/supabase/migrations/$NAME.sql"; DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
PGPROOF_HOST=${PGPROOF_HOST:-127.0.0.1}; PGPROOF_PORT=${PGPROOF_PORT:-58743}
case "$PGPROOF_HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $PGPROOF_HOST"; exit 2;; esac
DB=invitation_lifecycle_v1
ADMINP="psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d postgres -tA -q"
PSQL="psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d $DB -tA -q -v ON_ERROR_STOP=1"
$ADMINP -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1 || { echo "cannot reach postgres on $PGPROOF_PORT"; exit 2; }
for role in anon authenticated service_role; do
  $ADMINP -c "do \$\$ begin create role $role nologin; exception when duplicate_object then null; end \$\$" >/dev/null
done
ERR=$(mktemp)
run_file() { $PSQL -f "$1" >/dev/null 2>"$ERR" || { echo "FAILED: $1"; cat "$ERR"; exit 1; }; }
run_file "$HERE/invitation-lifecycle-v1.prelude.sql"
run_file "$DOWN"
$PSQL -c "revoke all on function public.get_invitation_preview_v1(text), public.get_invitation_preview_v2(text), public.confirm_my_email_v1() from public, anon" \
      -c "grant execute on function public.get_invitation_preview_v1(text), public.get_invitation_preview_v2(text), public.confirm_my_email_v1() to authenticated" >/dev/null
BODIES="select proname||'('||pg_get_function_identity_arguments(oid)||')|'||md5(prosrc)||'|'||coalesce(proacl::text,'') from pg_proc
 where pronamespace='public'::regnamespace and proname in ('accept_invitation_by_id_v2','list_invitations_for_me_v1','list_my_referral_context_v1',
 'accept_invitation_v2','revoke_invitation_v1','decline_invitation_v2','confirm_my_email_v1','get_invitation_preview_v1','get_invitation_preview_v2',
 'request_email_verification_v1') order by 1"
BEFORE=$($PSQL -c "$BODIES")
run_file "$MIG"
OUT=$($PSQL -f "$HERE/invitation-lifecycle-v1.sql" 2>"$ERR" | tr -d '\r' | grep -v '^$') || { echo "FAILED: lifecycle"; cat "$ERR"; exit 1; }
printf '%s\n' "$OUT"
run_file "$DOWN"
AFTER=$($PSQL -c "$BODIES")
[ "$BEFORE" = "$AFTER" ] && echo "ROLLBACK IDENTICAL" || { echo "ROLLBACK DIFFERS"; exit 1; }
run_file "$MIG"; echo "re-apply after rollback OK"
printf '%s\n' "$OUT" | grep -q '^TOTAL [0-9]* FAIL 0' || exit 1
