#!/usr/bin/env bash
# =====================================================================
# Concurrency test for 20261207120000_proposal_paths_refuse_withdrawn_interest_v1.
#
# Throwaway local database ONLY (the isolated stack, every migration
# replayed). Two real sessions race the worker WITHDRAWING their raised hand
# against the employer's booking write on the same need, in both orders:
#
#   R1 withdrawal first, then new dates (reschedule_booking_proposal_v1):
#      the reschedule must WAIT for the withdrawal, then be refused
#      ('worker_withdrew'); the proposal keeps its old dates.
#   R2 new dates first, then withdrawal: the withdrawal must WAIT for the
#      reschedule (it holds FOR SHARE on the interest row), then succeed;
#      the new dates were stored while the hand still stood.
#   R3 withdrawal first, then a new proposal (propose_booking_request_v3):
#      the proposal must WAIT, then be refused ('worker_withdrew'); no
#      booking row is written.
#
# The "must wait" half is measured: the second session has to take at least
# HOLD-1 seconds, which proves it blocked on the first one's row lock instead
# of reading a stale hand. Synthetic rows only (fixed test ids, @local.test);
# deleted on exit. Never point this at production.
# =====================================================================
set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-supabase_db_labourmarketai}"
HOLD=4
# PSQL_CMD overrides the connection (e.g. a scratch cluster); default is the stack's container.
psql_q() {
  if [ -n "${PSQL_CMD:-}" ]; then $PSQL_CMD -X -q -v ON_ERROR_STOP=1 -tA "$@";
  else docker exec -i "$DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1 -tA "$@"; fi
}

E='a1d4d001-0000-4000-8000-0000000000e1'   # employer profile
W='a1d4d001-0000-4000-8000-0000000000a1'   # worker profile
N1='a1d4d001-0000-4000-8000-000000000101'  # need for R1
N2='a1d4d001-0000-4000-8000-000000000102'  # need for R2
N3='a1d4d001-0000-4000-8000-000000000103'  # need for R3

cleanup() {
  psql_q -c "delete from public.customer_requests where id in ('$N1','$N2','$N3');
             delete from auth.users where id in ('$E','$W');" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

psql_q >/dev/null <<SQL
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current, phone_change, phone_change_token,
   reauthentication_token, email_change_confirm_status, is_sso_user)
values
  ('00000000-0000-0000-0000-000000000000', '$E', 'authenticated', 'authenticated',
   'withdrawn-race.employer@local.test', '', now(), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"company","locale":"en"}',
   '', '', '', '', '', '', '', '', 0, false),
  ('00000000-0000-0000-0000-000000000000', '$W', 'authenticated', 'authenticated',
   'withdrawn-race.worker@local.test', '', now(), now(), now(),
   '{"provider":"email","providers":["email"]}', '{"role":"worker","locale":"en"}',
   '', '', '', '', '', '', '', '', 0, false);
insert into public.workers (profile_id, display_name) values ('$W', 'Withdrawn-interest race worker')
  on conflict (profile_id) do nothing;
insert into public.customer_requests (id, profile_id, title, status) values
  ('$N1', '$E', 'Withdrawn-interest race 1', 'submitted'),
  ('$N2', '$E', 'Withdrawn-interest race 2', 'submitted'),
  ('$N3', '$E', 'Withdrawn-interest race 3', 'submitted');
-- The worker's hand stands on all three needs.
insert into public.demand_interest_signals (request_id, worker_id, status)
select n, (select id from public.workers where profile_id = '$W'), 'interested'
  from unnest(array['$N1','$N2','$N3']::uuid[]) as n;
-- Open proposals for R1 and R2 (made while the hand stood).
insert into public.booking_requests (owner_id, request_id, worker_id, status, start_date)
select '$E', n, (select id from public.workers where profile_id = '$W'), 'proposed', current_date + 10
  from unnest(array['$N1','$N2']::uuid[]) as n;
SQL

WID=$(psql_q -c "select id from public.workers where profile_id = '$W'")
as_employer="select set_config('request.jwt.claim.sub', '$E', true),
                    set_config('request.jwt.claims', json_build_object('sub', '$E', 'role', 'authenticated')::text, true);"
withdraw() { echo "update public.demand_interest_signals set status = 'withdrawn' where request_id = '$1' and worker_id = '$WID';"; }
booking_of() { psql_q -c "select id from public.booking_requests where request_id = '$1'"; }
start_of()   { psql_q -c "select start_date - current_date from public.booking_requests where request_id = '$1'"; }
hand_of()    { psql_q -c "select status from public.demand_interest_signals where request_id = '$1'"; }
fail() { echo "::error::$*"; exit 1; }

# ── R1: withdrawal first, new dates second ─────────────────────────────
B1=$(booking_of "$N1")
psql_q -c "begin; $(withdraw "$N1") select pg_sleep($HOLD); commit;" >/dev/null &
WITHDRAWER=$!
sleep 1
start=$(date +%s)
set +e
out=$(psql_q -c "begin; $as_employer
  select public.reschedule_booking_proposal_v1('$B1', current_date + 20, null, null); commit;" 2>&1)
rc=$?
set -e
waited=$(( $(date +%s) - start ))
wait "$WITHDRAWER"
echo "R1 reschedule: rc=$rc waited=${waited}s output=$(echo "$out" | tr '\n' ' ')"
[ "$rc" -ne 0 ] || fail "R1: new dates after a concurrent withdrawal were stored"
echo "$out" | grep -q 'worker_withdrew' || fail "R1: refused for another reason: $out"
[ "$waited" -ge $((HOLD - 1)) ] || fail "R1: the reschedule did not wait for the withdrawal (${waited}s)"
[ "$(start_of "$N1")" = "10" ] || fail "R1: the proposal dates changed"
echo "PASS R1 withdrawal first: reschedule waited, then refused; dates unchanged"

# ── R2: new dates first, withdrawal second ─────────────────────────────
B2=$(booking_of "$N2")
psql_q -c "begin; $as_employer
  select public.reschedule_booking_proposal_v1('$B2', current_date + 20, null, null);
  select pg_sleep($HOLD); commit;" >/dev/null &
RESCHEDULER=$!
sleep 1
start=$(date +%s)
psql_q -c "$(withdraw "$N2")" >/dev/null || fail "R2: the withdrawal after a concurrent reschedule failed"
waited=$(( $(date +%s) - start ))
wait "$RESCHEDULER" || fail "R2: the reschedule itself failed"
echo "R2 withdrawal: waited=${waited}s"
[ "$waited" -ge $((HOLD - 1)) ] || fail "R2: the withdrawal did not wait for the reschedule (${waited}s)"
[ "$(start_of "$N2")" = "20" ] || fail "R2: the new dates were not stored"
[ "$(hand_of "$N2")" = "withdrawn" ] || fail "R2: the hand is not withdrawn"
echo "PASS R2 reschedule first: withdrawal waited, then stood; dates stored while the hand stood"

# ── R3: withdrawal first, new proposal second ──────────────────────────
psql_q -c "begin; $(withdraw "$N3") select pg_sleep($HOLD); commit;" >/dev/null &
WITHDRAWER=$!
sleep 1
start=$(date +%s)
set +e
out=$(psql_q -c "begin; $as_employer
  select public.propose_booking_request_v3('$N3', '$WID', (current_date + 14)::text, '', '', 'Race role', ''); commit;" 2>&1)
rc=$?
set -e
waited=$(( $(date +%s) - start ))
wait "$WITHDRAWER"
echo "R3 propose: rc=$rc waited=${waited}s output=$(echo "$out" | tr '\n' ' ')"
[ "$rc" -ne 0 ] || fail "R3: a proposal after a concurrent withdrawal was stored"
echo "$out" | grep -q 'worker_withdrew' || fail "R3: refused for another reason: $out"
[ "$waited" -ge $((HOLD - 1)) ] || fail "R3: the proposal did not wait for the withdrawal (${waited}s)"
[ -z "$(booking_of "$N3")" ] || fail "R3: a booking row exists"
echo "PASS R3 withdrawal first: proposal waited, then refused; no booking written"
