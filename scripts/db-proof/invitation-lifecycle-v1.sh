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
#   - `set -euo pipefail` (+ inherit_errexit) and `psql -v ON_ERROR_STOP=1`
#     on every step, administrative and rollback-snapshot steps included; the
#     lifecycle result is checked right after it runs, so the first failure
#     stops the run with a non-zero exit;
#   - every inherited libpq / database variable (PG*, DATABASE_URL, *_DB_URL,
#     *_DATABASE_URL, SUPABASE_*, POSTGRES_*) is unset first, and the run
#     refuses to go on if one survives: no leaked environment can point any
#     psql/pg_ctl call at another server, database, user or password.
#
# PRE-STATE: the prelude builds the production objects the migration reads,
# the rollback installs production's bodies of the replaced functions, and the
# runner then checks every replaced body, and the exact-production helpers,
# against production's md5(prosrc) and ACL (read 2026-12-08) before applying.
#
# RACES: two sessions call a completion door for the SAME referral at once
# (token door twice; by-id revival twice; token + by-id): exactly one
# 'accepted', the other 'already_accepted', one acceptance row, use_count 1,
# and the second session is seen waiting on the first (real overlap).
#
# Steps: the rollback installs the production bodies on the prelude's stand-ins,
# the pre-state is checked against production, the real migration is applied,
# the lifecycle and the races run, the rollback must restore every replaced body
# and ACL exactly AND leave the full public function set identical (non-empty,
# nothing added or lost); then the round trip repeats: re-apply (identical to
# the first apply) and roll back again (identical to the pre-state).
# ============================================================================
set -euo pipefail
shopt -s inherit_errexit
# ---- environment isolation -------------------------------------------------
# libpq reads PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE/PGSERVICE/PGSERVICEFILE/
# PGPASSFILE/PGOPTIONS/PGSSL*/PGSYSCONFDIR..., pg_ctl/initdb read PGDATA. None may
# reach this run: unset them all (and the URL-style variables tools derive
# connections from), then prove nothing survived.
while IFS= read -r v; do
  case "$v" in
    PG*|DATABASE_URL|*_DATABASE_URL|*_DB_URL|SUPABASE_*|POSTGRES_*|PSQLRC|PSQL_HISTORY) unset "$v" ;;
  esac
done < <(compgen -e)
LEAK=$(compgen -e | grep -E '^(PG|DATABASE_URL$|SUPABASE_|POSTGRES_|PSQLRC$)|_DATABASE_URL$|_DB_URL$' || true)
[ -z "$LEAK" ] || { echo "refusing: database environment still set: $LEAK" >&2; exit 2; }
export PGCLIENTENCODING=UTF8 PGCONNECT_TIMEOUT=10
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261204130000_invitation_registered_in_time_v1
MIG="$REPO/supabase/migrations/$NAME.sql"; DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
for f in "$MIG" "$DOWN" "$HERE/invitation-lifecycle-v1.prelude.sql" "$HERE/invitation-lifecycle-v1.sql" "$HERE/invitation-lifecycle-v1.race.sql"; do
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

# PRE-STATE = PRODUCTION: md5(prosrc) and ACL as production has them (catalog read
# 2026-12-08). The ten functions the migration replaces, plus the helpers the
# prelude carries with production's exact body. (is_admin, complete_onboarding,
# accept_invitation_apply_v2 and invitation_org_authority_v1 stay reduced stand-ins.)
A='{postgres=X/postgres,authenticated=X/postgres}'; O='{postgres=X/postgres}'
PROD_PRESTATE=$(LC_ALL=C sort <<EOF
accept_invitation_by_id_v2(uuid)|60ddcd117be7c627a05a0d5b8ec8603d|$A
accept_invitation_v2(text)|92f6a26a658627ed7cfd4ad78ee714d1|$A
confirm_my_email_v1()|1992e335ff95e3090e32e2d815df8c54|$A
decline_invitation_v2(text)|ff419d8d931e4e1f03905e6aba11a31a|$A
get_invitation_preview_v1(text)|8ee57c48f189e5ba21c707c1b9dd788f|$A
get_invitation_preview_v2(text)|0b50ab01392144c12d9df8ab7d927fe6|$A
list_invitations_for_me_v1()|839f2a25e4cbe2a48bea9d9d2e555f29|$A
list_my_referral_context_v1(uuid,timestamp with time zone,uuid,integer)|97be23ed68132171a233ad653c08df77|$A
request_email_verification_v1()|5a89919183aa1abfdf38405f9efe0ac6|$A
revoke_invitation_v1(uuid)|1d3957b55e2ae3dbf2d1b64653f3cd1c|$A
email_is_verified_v1(uuid,text)|7a8301fe972db960a4bc12fba60b2dff|$O
session_email_verified_v1()|8ca6263215d5c55d5b33fd2c3d72cf33|$A
invitation_session_email_matches_v1(text)|6402f2d1c10ea7680e4f7c40e9f13587|$O
invitation_mask_email_v1(text)|4e16571dd2f7cfc278f1ea50a62e3f33|$O
EOF
)
PRESTATE_SQL="select p.oid::regprocedure::text||'|'||md5(p.prosrc)||'|'||coalesce(p.proacl::text,'') from pg_proc p
 where p.pronamespace='public'::regnamespace and p.proname in ($IN_LIST,'email_is_verified_v1','session_email_verified_v1','invitation_session_email_matches_v1','invitation_mask_email_v1') order by 1"
PRESTATE=$(snap "$PRESTATE_SQL")
if [ "$PRESTATE" != "$PROD_PRESTATE" ]; then
  echo "PRE-STATE DIFFERS FROM PRODUCTION"; diff <(printf '%s\n' "$PROD_PRESTATE") <(printf '%s\n' "$PRESTATE") || true; exit 1
fi
echo "PRE-STATE = PRODUCTION ($(printf '%s\n' "$PRESTATE" | wc -l | tr -d ' ') function bodies and ACLs)"

run_file "$MIG"
FULL_MIGRATED=$(snap "$FULLSET")
[ "$FULL_MIGRATED" != "$FULL_BEFORE" ] || { echo "migration changed no function" >&2; exit 1; }
printf '%s\n' "$FULL_MIGRATED" | grep -q 'invitation_registered_in_time_v1(uuid)|' \
  || { echo "migration did not create invitation_registered_in_time_v1(uuid)" >&2; exit 1; }

OUT=$("${PSQL[@]}" -f "$HERE/invitation-lifecycle-v1.sql" 2>"$ERR" | tr -d '\r' | grep -v '^$') \
  || { echo "FAILED: lifecycle" >&2; cat "$ERR" >&2; exit 1; }
printf '%s\n' "$OUT"
# Stop at the first failing lifecycle case, before anything else runs.
printf '%s\n' "$OUT" | grep -q '^TOTAL [0-9]* FAIL 0$' || { echo "lifecycle reported failures" >&2; exit 1; }

# ---- races: two sessions, one referral, one outcome --------------------------
run_file "$HERE/invitation-lifecycle-v1.race.sql"
# race LABEL USER EMAIL INVITATION CALL_A CALL_B
#   Each session opens a transaction, calls, and holds it for 3 s; B starts 0.5 s
#   after A. Whichever reaches the referral first makes the other wait: the
#   runner polls pg_stat_activity for that wait (proof the calls overlapped).
race() {
  local label=$1 uid=$2 email=$3 inv=$4 ca=$5 cb=$6 pa pb waiting got rows
  "${PSQL[@]}" -c "begin" -c "set local role authenticated" -c "select public.t_as('$uid', '$email')" \
    -c "select 'A=' || public.t_oc($ca)" -c "select pg_sleep(3)" -c "commit" >"$WORK/race_a" 2>"$WORK/race_a.err" &
  pa=$!
  sleep 0.5
  "${PSQL[@]}" -c "begin" -c "set local role authenticated" -c "select public.t_as('$uid', '$email')" \
    -c "select 'B=' || public.t_oc($cb)" -c "select pg_sleep(3)" -c "commit" >"$WORK/race_b" 2>"$WORK/race_b.err" &
  pb=$!
  waiting=0
  for _ in $(seq 1 40); do
    waiting=$(snap "select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")
    [ "$waiting" -ge 1 ] && break
    sleep 0.1
  done
  wait "$pa" || { echo "RACE $label: session A failed" >&2; cat "$WORK/race_a.err" >&2; exit 1; }
  wait "$pb" || { echo "RACE $label: session B failed" >&2; cat "$WORK/race_b.err" >&2; exit 1; }
  got=$(cat "$WORK/race_a" "$WORK/race_b" | tr -d '\r' | grep -E '^[AB]=' | sed 's/^[AB]=//' | LC_ALL=C sort | paste -sd, -)
  rows=$(snap "select (select count(*) from public.invitation_acceptances where invitation_id = '$inv')::text || ':' || status || ':' || use_count from public.invitations where id = '$inv'")
  echo "RACE $label: outcomes=[$got] acceptances:status:use_count=$rows waiting_on_lock=$waiting"
  [ "$got" = "accepted,already_accepted" ] || { echo "RACE $label: expected exactly one accepted and one already_accepted" >&2; exit 1; }
  [ "$rows" = "1:accepted:1" ] || { echo "RACE $label: expected one acceptance row, status accepted, use_count 1" >&2; exit 1; }
  [ "$waiting" -ge 1 ] || { echo "RACE $label: B was not seen waiting on A (no real overlap)" >&2; exit 1; }
}
race "R1 token+token (live)" 00000000-0000-0000-0000-000000009101 race1@x.test 10000000-0000-0000-0000-000000009101 \
  "public.accept_invitation_v2('tok-race1')" "public.accept_invitation_v2('tok-race1')"
race "R2 by-id revival x2 (lapsed 89 days)" 00000000-0000-0000-0000-000000009201 race2@x.test 10000000-0000-0000-0000-000000009201 \
  "public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000009201', true)" "public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000009201', true)"
race "R3 token+by-id (live)" 00000000-0000-0000-0000-000000009301 race3@x.test 10000000-0000-0000-0000-000000009301 \
  "public.accept_invitation_v2('tok-race3')" "public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000009301', true)"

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

# ---- round trip: re-apply (identical to the first apply), roll back again ----
run_file "$MIG"
FULL_REAPPLIED=$(snap "$FULLSET")
if [ "$FULL_REAPPLIED" != "$FULL_MIGRATED" ]; then
  echo "RE-APPLY DIFFERS from the first apply"; diff <(printf '%s\n' "$FULL_MIGRATED") <(printf '%s\n' "$FULL_REAPPLIED") || true; exit 1
fi
echo "re-apply after rollback OK (identical to the first apply)"
run_file "$DOWN"
FULL_AFTER2=$(snap "$FULLSET"); PRESTATE2=$(snap "$PRESTATE_SQL")
[ "$FULL_AFTER2" = "$FULL_BEFORE" ] || { echo "SECOND ROLLBACK DIFFERS (full public function set)"; diff <(printf '%s\n' "$FULL_BEFORE") <(printf '%s\n' "$FULL_AFTER2") || true; exit 1; }
[ "$PRESTATE2" = "$PROD_PRESTATE" ] || { echo "SECOND ROLLBACK is not production"; diff <(printf '%s\n' "$PROD_PRESTATE") <(printf '%s\n' "$PRESTATE2") || true; exit 1; }
echo "second rollback OK (identical to the pre-state = production)"
echo "PROOF PASSED"
