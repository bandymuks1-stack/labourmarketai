#!/usr/bin/env bash
# =====================================================================
# Concurrency test for 20261210091000_proposal_paths_refuse_withdrawn_interest_v1.
#
# Throwaway local database ONLY (the isolated stack, every migration
# replayed). Two real sessions race the worker WITHDRAWING their raised hand
# against the employer's booking write on the same need, in both orders:
#
#   R1 withdrawal first, then new dates (reschedule_booking_proposal_v1):
#      the reschedule must WAIT for the withdrawal, then be refused
#      ('worker_unavailable'); the proposal keeps its old dates.
#   R2 new dates first, then withdrawal: the withdrawal must WAIT for the
#      reschedule (it holds FOR SHARE on the interest row), then succeed;
#      the new dates were stored while the hand still stood.
#   R3 withdrawal first, then a new proposal (propose_booking_request_v3):
#      the proposal must WAIT, then be refused ('worker_unavailable'); no
#      booking row is written.
#   R4 withdrawal first, then the worker's ACCEPT of an earlier proposal
#      (respond_booking_request_v3): the accept must WAIT, then be refused;
#      the proposal stays open in history (owner decision 2026-12-07).
#   R5 withdrawal first, then a respond-by date
#      (set_booking_response_deadline_v1): it must WAIT, then be refused;
#      no deadline is stored.
#   R6 accept first, then withdrawal: the withdrawal must WAIT for the
#      accept (FOR SHARE on the interest row), then succeed; the accept was
#      made while the hand still stood and stands, with exactly ONE accepted
#      event row.
#   R7 respond-by date first, then withdrawal (the other ordering of R5):
#      the withdrawal must WAIT for the deadline's FOR SHARE, then succeed;
#      the date was stored while the hand still stood, with exactly ONE
#      'deadline_set' event row.
#   R8 accept first, then a respond-by date: the deadline reads the booking
#      row FOR UPDATE, so it must WAIT for the accept, then judge the CURRENT
#      locked state and be refused ('Booking is no longer open'); no date and
#      no 'deadline_set' event is written on the accepted booking.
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
N4='a1d4d001-0000-4000-8000-000000000104'  # need for R4
N5='a1d4d001-0000-4000-8000-000000000105'  # need for R5
N6='a1d4d001-0000-4000-8000-000000000106'  # need for R6
N7='a1d4d001-0000-4000-8000-000000000107'  # need for R7
N8='a1d4d001-0000-4000-8000-000000000108'  # need for R8

cleanup() {
  psql_q -c "delete from public.customer_requests where id in ('$N1','$N2','$N3','$N4','$N5','$N6','$N7','$N8');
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
  ('$N3', '$E', 'Withdrawn-interest race 3', 'submitted'),
  ('$N4', '$E', 'Withdrawn-interest race 4', 'submitted'),
  ('$N5', '$E', 'Withdrawn-interest race 5', 'submitted'),
  ('$N6', '$E', 'Withdrawn-interest race 6', 'submitted'),
  ('$N7', '$E', 'Withdrawn-interest race 7', 'submitted'),
  ('$N8', '$E', 'Withdrawn-interest race 8', 'submitted');
-- The worker's hand stands on every need.
insert into public.demand_interest_signals (request_id, worker_id, status)
select n, (select id from public.workers where profile_id = '$W'), 'interested'
  from unnest(array['$N1','$N2','$N3','$N4','$N5','$N6','$N7','$N8']::uuid[]) as n;
-- Open proposals for R1, R2 and R4-R8 (made while the hand stood).
-- Distinct date ranges, so the accepts (R6, R8) never meet a clash.
insert into public.booking_requests (owner_id, request_id, worker_id, status, start_date)
select '$E', n.id, (select id from public.workers where profile_id = '$W'), 'proposed', current_date + n.d
  from (values ('$N1'::uuid, 10), ('$N2'::uuid, 10), ('$N4'::uuid, 40),
               ('$N5'::uuid, 50), ('$N6'::uuid, 60), ('$N7'::uuid, 70), ('$N8'::uuid, 80)) as n(id, d);
SQL

WID=$(psql_q -c "select id from public.workers where profile_id = '$W'")
as_employer="select set_config('request.jwt.claim.sub', '$E', true),
                    set_config('request.jwt.claims', json_build_object('sub', '$E', 'role', 'authenticated')::text, true);"
as_worker="select set_config('request.jwt.claim.sub', '$W', true),
                  set_config('request.jwt.claims', json_build_object('sub', '$W', 'role', 'authenticated')::text, true);"
status_of()   { psql_q -c "select status from public.booking_requests where request_id = '$1'"; }
deadline_of() { psql_q -c "select coalesce(response_deadline_date::text, 'none') from public.booking_requests where request_id = '$1'"; }
withdraw() { echo "update public.demand_interest_signals set status = 'withdrawn' where request_id = '$1' and worker_id = '$WID';"; }
booking_of() { psql_q -c "select id from public.booking_requests where request_id = '$1'"; }
start_of()   { psql_q -c "select start_date - current_date from public.booking_requests where request_id = '$1'"; }
hand_of()    { psql_q -c "select status from public.demand_interest_signals where request_id = '$1'"; }
# events_of <need> <event_type>: how many journal rows of that type the need's booking has.
events_of()  { psql_q -c "select count(*) from public.booking_request_events e join public.booking_requests b on b.id = e.booking_request_id where b.request_id = '$1' and e.event_type = '$2'"; }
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
echo "$out" | grep -q 'worker_unavailable' || fail "R1: refused for another reason: $out"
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
echo "$out" | grep -q 'worker_unavailable' || fail "R3: refused for another reason: $out"
[ "$waited" -ge $((HOLD - 1)) ] || fail "R3: the proposal did not wait for the withdrawal (${waited}s)"
[ -z "$(booking_of "$N3")" ] || fail "R3: a booking row exists"
echo "PASS R3 withdrawal first: proposal waited, then refused; no booking written"

# ── R4: withdrawal first, the worker's accept second ───────────────────
B4=$(booking_of "$N4")
psql_q -c "begin; $(withdraw "$N4") select pg_sleep($HOLD); commit;" >/dev/null &
WITHDRAWER=$!
sleep 1
start=$(date +%s)
set +e
out=$(psql_q -c "begin; $as_worker
  select public.respond_booking_request_v3('$B4', 'accepted', null, null); commit;" 2>&1)
rc=$?
set -e
waited=$(( $(date +%s) - start ))
wait "$WITHDRAWER"
echo "R4 accept: rc=$rc waited=${waited}s output=$(echo "$out" | tr '\n' ' ')"
[ "$rc" -ne 0 ] || fail "R4: an accept after a concurrent withdrawal was stored"
echo "$out" | grep -q 'worker_unavailable' || fail "R4: refused for another reason: $out"
[ "$waited" -ge $((HOLD - 1)) ] || fail "R4: the accept did not wait for the withdrawal (${waited}s)"
[ "$(status_of "$N4")" = "proposed" ] || fail "R4: the proposal did not stay open in history"
[ "$(events_of "$N4" accepted)" = "0" ] || fail "R4: a refused accept wrote an event row"
echo "PASS R4 withdrawal first: accept waited, then refused; proposal kept"

# ── R5: withdrawal first, respond-by date second ───────────────────────
B5=$(booking_of "$N5")
psql_q -c "begin; $(withdraw "$N5") select pg_sleep($HOLD); commit;" >/dev/null &
WITHDRAWER=$!
sleep 1
start=$(date +%s)
set +e
out=$(psql_q -c "begin; $as_employer
  select public.set_booking_response_deadline_v1('$B5', current_date + 5); commit;" 2>&1)
rc=$?
set -e
waited=$(( $(date +%s) - start ))
wait "$WITHDRAWER"
echo "R5 respond-by date: rc=$rc waited=${waited}s output=$(echo "$out" | tr '\n' ' ')"
[ "$rc" -ne 0 ] || fail "R5: a respond-by date after a concurrent withdrawal was stored"
echo "$out" | grep -q 'worker_unavailable' || fail "R5: refused for another reason: $out"
[ "$waited" -ge $((HOLD - 1)) ] || fail "R5: the respond-by date did not wait for the withdrawal (${waited}s)"
[ "$(deadline_of "$N5")" = "none" ] || fail "R5: a respond-by date was stored"
[ "$(events_of "$N5" deadline_set)" = "0" ] || fail "R5: a refused respond-by date wrote an event row"
echo "PASS R5 withdrawal first: respond-by date waited, then refused; nothing stored"

# ── R6: accept first, withdrawal second ────────────────────────────────
B6=$(booking_of "$N6")
psql_q -c "begin; $as_worker
  select public.respond_booking_request_v3('$B6', 'accepted', null, null);
  select pg_sleep($HOLD); commit;" >/dev/null &
ACCEPTER=$!
sleep 1
start=$(date +%s)
psql_q -c "$(withdraw "$N6")" >/dev/null || fail "R6: the withdrawal after a concurrent accept failed"
waited=$(( $(date +%s) - start ))
wait "$ACCEPTER" || fail "R6: the accept itself failed"
echo "R6 withdrawal: waited=${waited}s"
[ "$waited" -ge $((HOLD - 1)) ] || fail "R6: the withdrawal did not wait for the accept (${waited}s)"
[ "$(status_of "$N6")" = "accepted" ] || fail "R6: the accept made while the hand stood was not stored"
[ "$(hand_of "$N6")" = "withdrawn" ] || fail "R6: the hand is not withdrawn"
[ "$(events_of "$N6" accepted)" = "1" ] || fail "R6: the accept did not write exactly one event row"
echo "PASS R6 accept first: withdrawal waited, then stood; the accept made while the hand stood stands"

# ── R7: respond-by date first, withdrawal second ───────────────────────
B7=$(booking_of "$N7")
psql_q -c "begin; $as_employer
  select public.set_booking_response_deadline_v1('$B7', current_date + 5);
  select pg_sleep($HOLD); commit;" >/dev/null &
DEADLINER=$!
sleep 1
start=$(date +%s)
psql_q -c "$(withdraw "$N7")" >/dev/null || fail "R7: the withdrawal after a concurrent respond-by date failed"
waited=$(( $(date +%s) - start ))
wait "$DEADLINER" || fail "R7: the respond-by date itself failed"
echo "R7 withdrawal: waited=${waited}s"
[ "$waited" -ge $((HOLD - 1)) ] || fail "R7: the withdrawal did not wait for the respond-by date (${waited}s)"
[ "$(deadline_of "$N7")" = "$(psql_q -c "select (current_date + 5)::text")" ] || fail "R7: the respond-by date was not stored"
[ "$(events_of "$N7" deadline_set)" = "1" ] || fail "R7: the respond-by date did not write exactly one event row"
[ "$(hand_of "$N7")" = "withdrawn" ] || fail "R7: the hand is not withdrawn"
echo "PASS R7 respond-by date first: withdrawal waited, then stood; the date set while the hand stood stands"

# ── R8: accept first, respond-by date second ───────────────────────────
B8=$(booking_of "$N8")
psql_q -c "begin; $as_worker
  select public.respond_booking_request_v3('$B8', 'accepted', null, null);
  select pg_sleep($HOLD); commit;" >/dev/null &
ACCEPTER=$!
sleep 1
start=$(date +%s)
set +e
out=$(psql_q -c "begin; $as_employer
  select public.set_booking_response_deadline_v1('$B8', current_date + 5); commit;" 2>&1)
rc=$?
set -e
waited=$(( $(date +%s) - start ))
wait "$ACCEPTER" || fail "R8: the accept itself failed"
echo "R8 respond-by date: rc=$rc waited=${waited}s output=$(echo "$out" | tr '\n' ' ')"
[ "$rc" -ne 0 ] || fail "R8: a respond-by date was written on a booking accepted concurrently"
echo "$out" | grep -q 'Booking is no longer open' || fail "R8: refused for another reason: $out"
[ "$waited" -ge $((HOLD - 1)) ] || fail "R8: the respond-by date did not wait for the accept's row lock (${waited}s)"
[ "$(status_of "$N8")" = "accepted" ] || fail "R8: the accept did not stand"
[ "$(deadline_of "$N8")" = "none" ] || fail "R8: a respond-by date was stored on the accepted booking"
[ "$(events_of "$N8" deadline_set)" = "0" ] || fail "R8: a 'deadline_set' event was written on the accepted booking"
[ "$(events_of "$N8" accepted)" = "1" ] || fail "R8: the accept did not write exactly one event row"
echo "PASS R8 accept first: respond-by date waited on the booking row lock, then judged the accepted state and was refused"
