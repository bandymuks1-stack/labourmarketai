#!/usr/bin/env bash
# ============================================================================
# invitation-revival-stable-identity-v1 -- REAL PostgreSQL proof of
# 20261209060000_invitation_revival_stable_identity_v1 (historical Gmail revival from
# facts a later sign-in does not move; post-deploy finding D1 of PR #4003).
# Synthetic data only. No Docker, no Supabase, no existing server.
#
#   bash scripts/db-proof/invitation-revival-stable-identity-v1.sh   (needs initdb/pg_ctl/psql 16 on PATH)
#
# SELF-CONTAINED: the script never connects to a cluster it did not create.
#   - initdb into a fresh `mktemp -d` directory, start it on its own loopback
#     port (no Unix socket) with a random `cluster_name`, and refuse to go on
#     unless the server answering on that port reports exactly that name;
#   - two uniquely named scratch databases inside it;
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
# STEPS: the invitation-lifecycle-v1 prelude and rollback give production's state
# before #4003; the #4003 migration is applied and EVERY function it created or
# replaced is checked against production's md5(prosrc) and ACL (read 2026-12-08),
# so the scratch database is production today. #4003's original lifecycle must
# pass; the D1 case is shown refused on that state; a drifted body must make the
# new migration refuse with nothing changed; the new migration must replace exactly
# one body; the lifecycle is replayed with the revised LC2M expectations;
# the new cases and two races run; the rollback must restore production's
# body exactly and leave the full public function set identical; then the round
# trip (re-apply identical, roll back again) is repeated.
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
BASE=20261204130000_invitation_registered_in_time_v1
BASE_MIG="$REPO/supabase/migrations/$BASE.sql"; BASE_DOWN="$REPO/supabase/rollbacks/$BASE.down.sql"
NAME=20261209060000_invitation_revival_stable_identity_v1
MIG="$REPO/supabase/migrations/$NAME.sql"; DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
P=invitation-revival-stable-identity-v1
for f in "$BASE_MIG" "$BASE_DOWN" "$MIG" "$DOWN" "$HERE/invitation-lifecycle-v1.prelude.sql" "$HERE/invitation-lifecycle-v1.sql" "$HERE/$P.prelude.sql" "$HERE/$P.pre.sql" "$HERE/$P.sql" "$HERE/$P.race.sql"; do
  [ -f "$f" ] || { echo "missing $f" >&2; exit 2; }
done
for bin in initdb pg_ctl psql pg_isready od awk; do
  command -v "$bin" >/dev/null || { echo "missing $bin on PATH" >&2; exit 2; }
done
# No external target can be named: the old PGPROOF_HOST/PGPROOF_PORT knobs are refused.
if [ -n "${PGPROOF_HOST:-}${PGPROOF_PORT:-}" ]; then
  echo "refusing PGPROOF_HOST/PGPROOF_PORT: this proof only runs on a cluster it creates itself" >&2; exit 2
fi

# ---- own temporary cluster -------------------------------------------------
WORK="$(mktemp -d "${TMPDIR:-/tmp}/invitation-revival-stable-identity-v1.XXXXXXXX")"
DATA="$WORK/data"; ERR="$WORK/err.log"
STARTED=0
cleanup() {
  local rc=$?
  set +e
  if [ "$STARTED" = 1 ]; then pg_ctl -D "$DATA" -m immediate -w stop >/dev/null 2>&1; fi
  # Only the directory this run created (the mktemp result, shape-checked).
  case "$WORK" in */invitation-revival-stable-identity-v1.????????) rm -rf -- "$WORK" ;; esac
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

HEX=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
TOKEN="irsi_$HEX"
DB="invitation_revival_si_$HEX"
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
run_file "$HERE/$P.prelude.sql"
run_file "$BASE_DOWN"
"${PSQL[@]}" -c "revoke all on function public.get_invitation_preview_v1(text), public.get_invitation_preview_v2(text), public.confirm_my_email_v1() from public, anon" \
             -c "grant execute on function public.get_invitation_preview_v1(text), public.get_invitation_preview_v2(text), public.confirm_my_email_v1() to authenticated" >/dev/null
run_file "$BASE_MIG"

# PRODUCTION TODAY (#4003 applied): md5(prosrc) and ACL of every function #4003 created or
# replaced, plus the exact-production helpers the rule calls (read 2026-12-08).
A='{postgres=X/postgres,authenticated=X/postgres}'; O='{postgres=X/postgres}'
PROD_NOW=$(LC_ALL=C sort <<PRODNOW
accept_invitation_by_id_v2(uuid,boolean)|3f1c6aa14d37182f460a327f3acadf42|$A
accept_invitation_revival_v1(uuid)|e175f7b13b0f9805f73d76c7da9a86a2|$O
accept_invitation_v2(text)|bf344608a6bb8c666c73bbd54cd13cdb|$A
confirm_my_email_v1()|570337ddc049d507875298b2b231c686|$A
confirm_my_email_v1(boolean)|46e671de2f62c4872e24a43601300b44|$A
decline_invitation_by_id_v1(uuid)|827922596c53b9929e2061d02222a146|$A
decline_invitation_revival_v1(uuid)|22ff73f3bb7503858b72b3d40df4a06a|$O
decline_invitation_v2(text)|a9803537f24adc34a2e90bcb063de87c|$A
email_is_verified_v1(uuid,text)|7a8301fe972db960a4bc12fba60b2dff|$O
get_invitation_preview_v1(text)|ffd26b49ecc568bb2ded2da3d7c5c040|$A
get_invitation_preview_v2(text)|906ff20f7633c77c3e37547aa7afc92a|$A
invitation_account_email_current_v1()|449ee390c863eabd8a01a2178ec5712c|$O
invitation_closed_for_acceptance_v1(uuid,boolean)|ef7c6beaf01cfc03586a43ef44595a2f|$O
invitation_google_identity_v1(boolean)|b390472cb37a571fe7eb78906b010323|$O
invitation_mailbox_current_v1()|dd7baa0d0fff938e4e0ee680b171aab0|$O
invitation_registered_in_time_core_v1(uuid,boolean)|3511f895b012d58cc9e0e137b9f0fd4e|$O
invitation_registered_in_time_v1(uuid)|83a9e318d292ab40c838bce7a91954b9|$A
invitation_same_source_accepted_v1(uuid)|d1c875cee7f569f4c350594a88eb0be3|$A
list_invitations_for_me_v1(boolean,uuid)|67603b0a1cfdbf7e5d0cf5fa92bde955|$A
list_my_referral_context_v1(uuid,timestamp with time zone,uuid,integer,boolean)|cc53e778bf108e6bd7de87b44454163d|$A
profiles_onboarded_at_keep_v1()|59416f3e8be39065312b0bdb3b462022|$O
request_email_verification_v1()|5a89919183aa1abfdf38405f9efe0ac6|$A
request_email_verification_v1(boolean)|5840d5b412191c6c9848f7f9413fea58|$A
revoke_invitation_v1(uuid)|b4c87c6d18d1f3a80133d9cd7611f8ea|$A
session_email_verified_v1()|8ca6263215d5c55d5b33fd2c3d72cf33|$A
PRODNOW
)
NOW_SQL="select p.oid::regprocedure::text||'|'||md5(p.prosrc)||'|'||coalesce(p.proacl::text,'') from pg_proc p
 where p.pronamespace='public'::regnamespace and p.proname in ('accept_invitation_by_id_v2','accept_invitation_revival_v1','accept_invitation_v2','confirm_my_email_v1','decline_invitation_by_id_v1','decline_invitation_revival_v1','decline_invitation_v2','email_is_verified_v1','get_invitation_preview_v1','get_invitation_preview_v2','invitation_account_email_current_v1','invitation_closed_for_acceptance_v1','invitation_google_identity_v1','invitation_mailbox_current_v1','invitation_registered_in_time_core_v1','invitation_registered_in_time_v1','invitation_same_source_accepted_v1','list_invitations_for_me_v1','list_my_referral_context_v1','profiles_onboarded_at_keep_v1','request_email_verification_v1','revoke_invitation_v1','session_email_verified_v1') order by 1"
now_sorted() { snap "$NOW_SQL" | LC_ALL=C sort; }
NOW=$(now_sorted)
if [ "$NOW" != "$PROD_NOW" ]; then
  echo "SCRATCH STATE DIFFERS FROM PRODUCTION TODAY"; diff <(printf '%s\n' "$PROD_NOW") <(printf '%s\n' "$NOW") || true; exit 1
fi
echo "SCRATCH = PRODUCTION TODAY ($(printf '%s\n' "$NOW" | wc -l | tr -d ' ') function bodies and ACLs)"

# Require the exact fixture size, actual passing rows, and one matching summary.
# A missing, partial, duplicated or empty result set must never look green.
run_cases() {
  local label=$1 expected=$2 file=$3 out
  shift 3
  out=$("${PSQL[@]}" "$@" -f "$file" 2>"$ERR" | tr -d '\r') \
    || { echo "FAILED: $label" >&2; cat "$ERR" >&2; exit 1; }
  if ! awk -v n="$expected" '
    /^PASS \| / { passed++ }
    /^FAIL/ { failed++ }
    /^TOTAL/ { totals++; if ($0 != "TOTAL " n " FAIL 0") failed++ }
    END { exit !(n > 0 && passed == n && totals == 1 && !failed) }
  ' <<<"$out"; then
    printf '%s\n' "$out" >&2
    echo "FAILED: $label (expected $expected passes, no failures)" >&2
    exit 1
  fi
  echo "$label: TOTAL $expected FAIL 0"
  printf '%s\n' "$out" | awk '/^(PASS|FAIL) \| /'
}

# Both runs need fresh rows and independent sessions (the lifecycle advances
# wall-clock time). Copy the verified scratch state before any test data exists.
REPLAY_DB="${DB}_replay"
"${ADMINP[@]}" -c "create database $REPLAY_DB template $DB" >/dev/null
run_cases "#4003 lifecycle before UP" 86 "$HERE/invitation-lifecycle-v1.sql"
run_cases "D1 pre-state" 2 "$HERE/$P.pre.sql"

FULLSET="select p.oid::regprocedure::text||'|'||md5(p.prosrc)||'|'||coalesce(p.proacl::text,'')||'|'||p.prosecdef||'|'||coalesce(p.proconfig::text,'')||'|'||pg_get_userbyid(p.proowner)
 from pg_proc p where p.pronamespace='public'::regnamespace order by 1"
FULL_BEFORE=$(snap "$FULLSET")
[ -n "$FULL_BEFORE" ] || { echo "EMPTY function snapshot" >&2; exit 1; }

# DRIFT GUARD: a drifted body makes the migration refuse, with nothing changed.
"${PSQL[@]}" -c "create or replace function public.invitation_registered_in_time_core_v1(p_invitation_id uuid, p_partner_rule boolean) returns boolean language sql stable security definer set search_path = public, pg_temp as \$x\$ select false \$x\$" >/dev/null 2>"$ERR" \
  || { echo "could not install the drifted body" >&2; cat "$ERR" >&2; exit 1; }
DRIFTED=$(snap "$FULLSET")
if "${PSQL[@]}" -f "$MIG" >/dev/null 2>"$ERR"; then echo "migration applied over a DRIFTED body" >&2; exit 1; fi
grep -q "Unexpected definition of public.invitation_registered_in_time_core_v1" "$ERR" || { echo "drift refusal not the guard's:" >&2; cat "$ERR" >&2; exit 1; }
[ "$(snap "$FULLSET")" = "$DRIFTED" ] || { echo "the refused migration changed something" >&2; exit 1; }
echo "drift guard: the migration refuses a drifted body and changes nothing"
# production's body back (the rollback carries it); nothing else moved
run_file "$DOWN"
[ "$(snap "$FULLSET")" = "$FULL_BEFORE" ] || { echo "state after the drift test differs" >&2; exit 1; }

run_file "$MIG"
FULL_MIGRATED=$(snap "$FULLSET")
CHANGED=$(diff <(printf '%s\n' "$FULL_BEFORE") <(printf '%s\n' "$FULL_MIGRATED") | grep -E '^[<>]' | sed -E 's/^[<>] ([^|]*)\|.*/\1/' | LC_ALL=C sort -u || true)
[ "$CHANGED" = "invitation_registered_in_time_core_v1(uuid,boolean)" ] || { echo "the migration changed more than the one body: [$CHANGED]" >&2; exit 1; }
META=$(snap "select coalesce(proacl::text,'')||'|'||prosecdef||'|'||coalesce(proconfig::text,'')||'|'||pg_get_userbyid(proowner)||'|'||provolatile::text from pg_proc where oid='public.invitation_registered_in_time_core_v1(uuid,boolean)'::regprocedure")
[ "$META" = '{postgres=X/postgres}|true|{"search_path=public, pg_temp"}|postgres|s' ] || { echo "ACL / definer / config / volatility changed: $META" >&2; exit 1; }
echo "migration replaced exactly one body (ACL, SECURITY DEFINER, search_path, owner, STABLE unchanged)"

# Replay the same 86 checks on the migrated body. LC2M now requires
# refusal of the unconfirmed account; H19/H20 exercise both account states.
MIGRATED_NOW=$(now_sorted)
(
  PSQL=(psql -X -h 127.0.0.1 -p "$PORT" -U postgres -d "$REPLAY_DB" -tA -q -v ON_ERROR_STOP=1)
  run_file "$MIG"
  REPLAY_NOW=$(now_sorted)
  [ "$REPLAY_NOW" = "$MIGRATED_NOW" ] || { echo "replay differs from migrated state" >&2; exit 1; }
  run_cases "#4003 lifecycle after UP (LC2M requires refusal)" 86 "$HERE/invitation-lifecycle-v1.sql" -v stable_identity_up=1
)
run_cases "new cases" 111 "$HERE/$P.sql"

# ---- races: two sessions, one historical Gmail referral, one outcome ---------
run_file "$HERE/$P.race.sql"
race() {
  local label=$1 uid=$2 email=$3 inv=$4 ca=$5 cb=$6 pa pb waiting got rows sess
  sess="select public.t_as_s('$uid', '$email', gen_random_uuid(), 'oauth', public.t_gts('$uid'))"
  "${PSQL[@]}" -c "begin" -c "set local role authenticated" -c "$sess" \
    -c "select 'A=' || public.t_oc($ca)" -c "select pg_sleep(3)" -c "commit" >"$WORK/race_a" 2>"$WORK/race_a.err" &
  pa=$!
  sleep 0.5
  "${PSQL[@]}" -c "begin" -c "set local role authenticated" -c "$sess" \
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
race "R4 historical Gmail: token door + by-id revival" 00000000-0000-0000-0000-000000009401 test-race4@gmail.com 10000000-0000-0000-0000-000000009401 \
  "public.accept_invitation_v2('tok-race4')" "public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000009401', true)"
race "R5 historical Gmail: by-id revival twice" 00000000-0000-0000-0000-000000009501 test-race5@gmail.com 10000000-0000-0000-0000-000000009501 \
  "public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000009501', true)" "public.accept_invitation_by_id_v2('10000000-0000-0000-0000-000000009501', true)"

# ---- rollback: production's body exactly, nothing else moved ----------------
run_file "$DOWN"
FULL_AFTER=$(snap "$FULLSET")
if [ "$FULL_AFTER" != "$FULL_BEFORE" ]; then
  echo "ROLLBACK DIFFERS (full public function set)"; diff <(printf '%s\n' "$FULL_BEFORE") <(printf '%s\n' "$FULL_AFTER") || true; exit 1
fi
[ "$(now_sorted)" = "$PROD_NOW" ] || { echo "ROLLBACK is not production" >&2; exit 1; }
echo "ROLLBACK IDENTICAL ($(printf '%s\n' "$FULL_AFTER" | wc -l | tr -d ' ') public functions; the rule body is production's)"

# ---- round trip --------------------------------------------------------------
run_file "$MIG"
[ "$(snap "$FULLSET")" = "$FULL_MIGRATED" ] || { echo "RE-APPLY DIFFERS from the first apply" >&2; exit 1; }
echo "re-apply after rollback OK (identical to the first apply)"
run_file "$DOWN"
[ "$(snap "$FULLSET")" = "$FULL_BEFORE" ] || { echo "SECOND ROLLBACK DIFFERS" >&2; exit 1; }
[ "$(now_sorted)" = "$PROD_NOW" ] || { echo "SECOND ROLLBACK is not production" >&2; exit 1; }
echo "second rollback OK (identical to production today)"
echo "PROOF PASSED"
