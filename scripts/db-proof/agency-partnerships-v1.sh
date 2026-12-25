#!/usr/bin/env bash
# ============================================================================
# agency-partnerships-v1 — REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Loads, verbatim from the repository: 20261210120000_agency_placement_terms_v1, the live
# respond_agency_candidate_offer_v1, 20261210121000_agency_partnerships_commissions_v1 and its
# rollback, over the two preludes' stand-ins. SYNTHETIC companies and people only.
#
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=58741 bash scripts/db-proof/agency-partnerships-v1.sh
#
# Uses database `apc1` (dropped and rebuilt). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
TERMS="$REPO/supabase/migrations/20261210120000_agency_placement_terms_v1.sql"
NAME=20261210121000_agency_partnerships_commissions_v1
MIG="$REPO/supabase/migrations/$NAME.sql"
DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
V1SRC="$REPO/supabase/migrations/20261008090000_chain_proof_unshare_withdraws_offers_v1.sql"
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-58741}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
ADMINP="psql -h $HOST -p $PORT -U postgres -d postgres -tA -q"
PSQL="psql -h $HOST -p $PORT -U postgres -d apc1 -tA -q"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

$ADMINP -c "drop database if exists apc1" -c "create database apc1" >/dev/null 2>&1 \
  || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-78s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-78s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
checkre() { if echo "$3" | grep -qE "$2"; then printf '  PASS  %-78s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-78s\n        wanted /%s/\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
run_file() { $PSQL -v ON_ERROR_STOP=1 -f "$1" >/dev/null 2>"$TMP/e" || { echo "FAILED: $1"; cat "$TMP/e"; exit 1; }; }
su() { $PSQL -c "$1" 2>&1 | tr -d '\r' | head -1; }
# as <uid> <email|-> <sql>: one statement as an authenticated caller with that e-mail claim.
as() { local uid="$1" email="$2"; shift 2; [ "$email" = "-" ] && email=""
  printf "set local role authenticated;\nset local app.uid='%s';\nset local app.email='%s';\n%s\n" "$uid" "$email" "$*" \
  | { echo "begin;"; cat; echo "commit;"; } | $PSQL -v ON_ERROR_STOP=0 -f - 2>&1 \
  | tr -d '\r' | sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(BEGIN|COMMIT|ROLLBACK|SET|$)' | head -1; }
# as_unverified <uid> <email> <sql>: the same caller, but with the e-mail NOT proven (R2 P2-2).
as_unverified() { local uid="$1" email="$2"; shift 2
  printf "set local role authenticated;\nset local app.uid='%s';\nset local app.email='%s';\nset local app.email_verified='false';\n%s\n" "$uid" "$email" "$*" \
  | { echo "begin;"; cat; echo "commit;"; } | $PSQL -v ON_ERROR_STOP=0 -f - 2>&1 \
  | tr -d '\r' | sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(BEGIN|COMMIT|ROLLBACK|SET|$)' | head -1; }

L=a0000000-0000-4000-8000-00000000000a     # owner of the LEAD agency
P=a0000000-0000-4000-8000-00000000000b     # owner of the PARTNER agency (invited as partner@example.test)
X=a0000000-0000-4000-8000-00000000000c     # owner of a THIRD agency
EMP=e0000000-0000-4000-8000-00000000000e   # the client
ADM=0a000000-0000-4000-8000-00000000000a
LC=10000000-0000-4000-8000-00000000000a; PC=10000000-0000-4000-8000-00000000000b
XC=10000000-0000-4000-8000-00000000000c; EC=10000000-0000-4000-8000-00000000000e
WP1=d0000000-0000-4000-8000-000000000001   # on the partner's roster
WP2=d0000000-0000-4000-8000-000000000002   # on the partner's roster
WL=d0000000-0000-4000-8000-000000000003    # on the lead's roster
WN=d0000000-0000-4000-8000-000000000004    # on nobody's roster
CONN=20000000-0000-4000-8000-0000000000c1; CONNX=20000000-0000-4000-8000-0000000000c2
REQ=20000000-0000-4000-8000-000000000001; SH=20000000-0000-4000-8000-000000000002
REQX=20000000-0000-4000-8000-000000000003; SHX=20000000-0000-4000-8000-000000000004
PE=partner@example.test

run_file "$HERE/agency-placement-terms-v1.prelude.sql"
# The migration lets the service role read who proposed an offer (four columns, nothing else).
su "do \$\$ begin create role service_role nologin; exception when duplicate_object then null; end \$\$;" >/dev/null
awk '/^create or replace function public.respond_agency_candidate_offer_v1/{p=1} p{print} p&&/^\$function\$;/{exit}' "$V1SRC" > "$TMP/v1.sql"
[ -s "$TMP/v1.sql" ] || { echo "could not cut respond_agency_candidate_offer_v1"; exit 1; }
run_file "$TMP/v1.sql"
# as main leaves it (20260928210000 :84-85): not public, not anon, signed-in callers only
su "revoke all on function public.respond_agency_candidate_offer_v1(uuid,text,text) from public" >/dev/null
su "grant execute on function public.respond_agency_candidate_offer_v1(uuid,text,text) to authenticated" >/dev/null
# 20261210120000 replaces #3651's select_offer_candidate_v1 and first checks it is the reviewed
# revision (md5): load that revision verbatim from 20261209233000.
awk '/^create or replace function public.select_offer_candidate_v1\(/{p=1} p{print} p&&/^\$\$;/{exit}' \
  "$REPO/supabase/migrations/20261209233000_agency_open_need_candidates_v1.sql" > "$TMP/selcand.sql"
[ -s "$TMP/selcand.sql" ] || { echo "could not cut select_offer_candidate_v1"; exit 1; }
PGOPTIONS='-c check_function_bodies=off' run_file "$TMP/selcand.sql"
run_file "$TERMS"
run_file "$HERE/agency-partnerships-v1.prelude.sql"
# Exercise the real prior booking policy and its membership predicate under authenticated.
awk '/^create or replace function public.has_org_demand_access/{p=1} p{print} p&&/^grant execute/{exit}' \
  "$REPO/supabase/migrations/20260806200000_org_demand_spine_v2.sql" > "$TMP/org-access.sql"
run_file "$TMP/org-access.sql"
awk '/^create policy booking_requests_select/{p=1} p{print} p&&/^  \);/{exit}' \
  "$REPO/supabase/migrations/20261121100200_former_member_access_arms_v1.sql" > "$TMP/booking-policy.sql"
run_file "$TMP/booking-policy.sql"

$PSQL -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into profiles (id, full_name, is_admin) values
 ('$L','QA-SYNTHETIC Lead owner',false),('$P','QA-SYNTHETIC Partner owner',false),
 ('$X','QA-SYNTHETIC Third agency owner',false),('$EMP','QA-SYNTHETIC Client',false),
 ('$ADM','QA-SYNTHETIC Admin',true),
 ('f0000000-0000-4000-8000-000000000001','QA-SYNTHETIC W1',false),('f0000000-0000-4000-8000-000000000002','QA-SYNTHETIC W2',false),
 ('f0000000-0000-4000-8000-000000000003','QA-SYNTHETIC W3',false),('f0000000-0000-4000-8000-000000000004','QA-SYNTHETIC W4',false);
insert into workers (id, profile_id) values
 ('$WP1','f0000000-0000-4000-8000-000000000001'),('$WP2','f0000000-0000-4000-8000-000000000002'),
 ('$WL','f0000000-0000-4000-8000-000000000003'),('$WN','f0000000-0000-4000-8000-000000000004');
insert into companies (id, profile_id, legal_name, company_type) values
 ('$LC','$L','QA-SYNTHETIC Lead agency','staffing_agency'),
 ('$PC','$P','QA-SYNTHETIC Partner agency','staffing_agency'),
 ('$XC','$X','QA-SYNTHETIC Third agency','staffing_agency'),
 ('$EC','$EMP','QA-SYNTHETIC Client company','employer');
insert into company_workers (company_id, worker_id, status) values
 ('$PC','$WP1','active'),('$PC','$WP2','active'),('$LC','$WL','active');
insert into customer_requests (id, title, country) values
 ('$REQ','QA-SYNTHETIC need','LT'),('$REQX','QA-SYNTHETIC other need','LT');
insert into agency_client_connections (id, agency_company_id, client_company_id, status) values
 ('$CONN','$LC','$EC','active'),('$CONNX','$XC','$EC','active');
update agency_client_request_shares set connection_id = null where false;
insert into agency_client_request_shares (id, status, connection_id, request_id) values
 ('$SH','active','$CONN','$REQ'),('$SHX','active','$CONNX','$REQX');
SQL

# The client's candidate list as main has it (20261003100000), to prove what the client sees.
V1LIST="$REPO/supabase/migrations/20260901052300_agency_disclosure_revocation_v1.sql"
awk '/^create or replace function public.list_agency_offered_candidates_for_request_v1/{p=1} p{print} p&&/^\$\$;/{exit}' "$V1LIST" > "$TMP/v1list.sql"
[ -s "$TMP/v1list.sql" ] || { echo "could not cut list_agency_offered_candidates_for_request_v1"; exit 1; }
run_file "$TMP/v1list.sql"
V2LIST="$REPO/supabase/migrations/20261003100000_list_agency_offered_candidates_v2_connection_gate_v1.sql"
awk '/^create or replace function public.list_agency_offered_candidates_for_request_v2/{p=1} p{print} p&&/^\$\$;/{exit}' "$V2LIST" > "$TMP/v2list.sql"
[ -s "$TMP/v2list.sql" ] || { echo "could not cut list_agency_offered_candidates_for_request_v2"; exit 1; }
run_file "$TMP/v2list.sql"
su "grant execute on function public.list_agency_offered_candidates_for_request_v2(uuid) to authenticated" >/dev/null
su "update customer_requests set profile_id = '$EMP' where id in ('$REQ','$REQX')" >/dev/null
# main's own agency functions, verbatim (the migration no longer replaces them): the lead's direct
# offer, its withdrawal, and the agency's own reads, which now also carry its FORWARDED candidates.
cut_fn() { awk -v fn="$2" 'index($0, "create or replace function public." fn "(")==1{p=1} p{print} p&&/^\$(function)?\$;/{exit}' "$REPO/supabase/migrations/$1" > "$TMP/$2.sql"
  [ -s "$TMP/$2.sql" ] || { echo "could not cut $2"; exit 1; }; run_file "$TMP/$2.sql"; }
cut_fn 20261210110000_worker_forbids_agency_proposals_v1.sql submit_agency_candidate_offer_v1
# The real proposal writer and the real signed-in door, as main leaves them.
cut_fn 20261210110000_worker_forbids_agency_proposals_v1.sql propose_booking_request
sed 's/^CREATE OR REPLACE FUNCTION public\./create or replace function public./; s/^\$function\$$/$function$;/' \
  "$REPO/supabase/migrations/20261210091000_proposal_paths_refuse_withdrawn_interest_v1.sql" \
  | awk '/^create or replace function public.propose_booking_request_v3\(/{p=1} p{print} p&&/^\$function\$;/{exit}' > "$TMP/v3.sql"
[ -s "$TMP/v3.sql" ] || { echo "could not cut propose_booking_request_v3"; exit 1; }
run_file "$TMP/v3.sql"
su "revoke all on function public.propose_booking_request(uuid,uuid,text,text,text,text,text) from public; revoke all on function public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text) from public; grant execute on function public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text) to authenticated" >/dev/null
echo "writer md5 $(su "select md5(pg_get_functiondef('public.propose_booking_request(uuid,uuid,text,text,text,text,text)'::regprocedure))") door md5 $(su "select md5(pg_get_functiondef('public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)'::regprocedure))")"
cut_fn 20260723180000_agency_real_client_bridge_v1.sql withdraw_agency_candidate_offer_v1
cut_fn 20260901052300_agency_disclosure_revocation_v1.sql list_agency_offer_progress_v1
cut_fn 20260928190000_agency_delegated_demand_and_placement_v1.sql list_agency_placements_v1
for f in "submit_agency_candidate_offer_v1(uuid,uuid,text)" "withdraw_agency_candidate_offer_v1(uuid)" \
         "list_agency_offer_progress_v1()" "list_agency_placements_v1()"; do
  su "revoke all on function public.$f from public; grant execute on function public.$f to authenticated" >/dev/null
done

# An agency booking whose source was erased before this migration is never guessed at: it refuses.
su "insert into audit_logs (action, entity, entity_id) values ('agency_client_connection_accepted', 'agency_client_connections', '99999999-0000-4000-8000-000000000099')" >/dev/null
checkre "a lost agency connection from before the migration stops it" "reconcile the bookings" \
  "$($PSQL -v ON_ERROR_STOP=1 -f "$MIG" 2>&1 | tr -d '\r' | grep -m1 ERROR)"
check "and nothing of it was kept" "0/0" \
  "$(su "select (select count(*) from information_schema.columns where table_name='booking_requests' and column_name='agency_origin')||'/'||(select count(*) from pg_class where relname='agency_partnerships')")"
su "delete from audit_logs where entity_id='99999999-0000-4000-8000-000000000099'" >/dev/null
# Bookings from before the migration, when every decision on one person reused one row: HB1 made by one
# offer; HB2 reached by two offers; HB3 made directly and later reached by an offer.
HB1=40000000-0000-4000-8000-000000000001; HB2=40000000-0000-4000-8000-000000000002; HB3=40000000-0000-4000-8000-000000000003
HO1=41000000-0000-4000-8000-000000000001
su "insert into booking_requests (id,owner_id,request_id,worker_id,status,created_at) values
 ('$HB1','$EMP','$REQX','$WP1','withdrawn','2026-01-01'),('$HB2','$EMP','$REQX','$WP2','proposed','2026-01-01'),('$HB3','$EMP','$REQX','$WL','expired','2026-01-01');
insert into agency_candidate_offers (id,connection_id,request_share_id,agency_company_id,client_company_id,request_id,worker_id,status,booking_id,decided_at) values
 ('$HO1','$CONNX','$SHX','$XC','$EC','$REQX','$WP1','accepted','$HB1','2026-01-01'),
 (gen_random_uuid(),'$CONNX','$SHX','$XC','$EC','$REQX','$WP2','accepted','$HB2','2026-01-01'),
 (gen_random_uuid(),'$CONN','$SHX','$LC','$EC','$REQX','$WP2','accepted','$HB2','2026-01-02'),
 (gen_random_uuid(),'$CONNX','$SHX','$XC','$EC','$REQX','$WL','accepted','$HB3','2026-01-05');" >/dev/null
checkre "a LIVE old booking that two offers reached stops the migration" "no single source offer" \
  "$($PSQL -v ON_ERROR_STOP=1 -f "$MIG" 2>&1 | tr -d '\r' | grep -m1 ERROR)"
su "update booking_requests set status='expired' where id='$HB2'" >/dev/null
run_file "$MIG"
check "an old booking keeps its source only when exactly one offer made it" "$HO1/-/-" \
  "$(su "select string_agg(coalesce(agency_offer_id::text,'-'), '/' order by id) from booking_requests where id in ('$HB1','$HB2','$HB3')")"
check "and all three keep the worker withheld" "0" \
  "$(as $EMP - "select count(worker_id) from booking_register_v1 where id in ('$HB1','$HB2','$HB3');")"
check "the client's list links no old booking of unclear source, and still the certain one" "0/1" \
  "$(as $EMP - "select count(*) filter (where booking_id in ('$HB2','$HB3'))||'/'||count(*) filter (where booking_id='$HB1') from list_agency_offered_candidates_for_request_v2('$REQX');")"
checkre "nor does the offer row itself" "permission denied" \
  "$(as $EMP - "select booking_id from agency_candidate_offers where request_id='$REQX';")"
for old in "$HB2" "$HB3"; do
  checkre "an old booking of unclear source is not proposed again through some other offer" "^booking_not_reopenable" \
    "$(as $EMP - "select repropose_agency_booking_v1('$old',null,null,null,null,null);")"
done
check "the old booking of one certain source is" "$HB1" \
  "$(as $EMP - "select repropose_agency_booking_v1('$HB1',null,null,null,null,null);")"
su "delete from booking_request_events where booking_request_id='$HB1'; delete from agency_candidate_offers where request_id='$REQX'; delete from booking_requests where request_id='$REQX'" >/dev/null
COND="QA-SYNTHETIC condition: due only on an actual placement"

echo "== 1. THE LEAD INVITES A PARTNER AGENCY ========================================="
check "another agency's owner cannot invite for the lead" "not_owner" \
  "$(as $P - "select invite_agency_partner_v1('$LC', '$PE', 20);")"
check "an employer company cannot invite" "not_agency" \
  "$(as $EMP - "select invite_agency_partner_v1('$EC', '$PE', 20);")"
check "a share of 0 % is refused" "invalid_share" "$(as $L - "select invite_agency_partner_v1('$LC', '$PE', 0);")"
check "a share of 100 % is refused" "invalid_share" "$(as $L - "select invite_agency_partner_v1('$LC', '$PE', 100);")"
check "a share finer than 0.01 % is refused" "invalid_share" "$(as $L - "select invite_agency_partner_v1('$LC', '$PE', 12.345);")"
check "a malformed e-mail is refused" "invalid_email" "$(as $L - "select invite_agency_partner_v1('$LC', 'not-an-email', 20);")"
PID=$(as $L - "select invite_agency_partner_v1('$LC', '$PE', 20);")
checkre "the lead invites the partner at a 20 % share" "^[0-9a-f-]{36}$" "$PID"
check "a second open invitation to the same address is refused" "already_invited" \
  "$(as $L - "select invite_agency_partner_v1('$LC', '$PE', 25);")"
check "the invitation is pending, with no partner company yet" "pending/-/20.00" \
  "$(su "select status||'/'||coalesce(partner_company_id::text,'-')||'/'||partner_share_percent from agency_partnerships where id='$PID'")"
check "the audit trail records the invitation" "1" \
  "$(su "select count(*) from audit_logs where action='agency_partnership_invited' and entity_id='$PID'")"

echo "== 2. THE INVITED AGENCY ACCEPTS, FOR AN AGENCY IT GOVERNS ======================"
check "a caller with another e-mail learns nothing" "invitation_not_found" \
  "$(as $X x@example.test "select accept_agency_partnership_v1('$PID', '$XC');")"
check "R2 P2-2: an UNVERIFIED session with the invited address cannot accept" "invitation_not_found" \
  "$(as_unverified $P $PE "select accept_agency_partnership_v1('$PID', '$PC');")"
check "R2 P2-2: nor decline" "invitation_not_found" \
  "$(as_unverified $P $PE "select decline_agency_partnership_v1('$PID');")"
check "R2 P2-2: nor see the invitation in its list" "0" \
  "$(as_unverified $P $PE "select count(*) from list_agency_partnerships_v1();")"
check "R2 P2-2: the refused attempts changed nothing" "pending" "$(su "select status from agency_partnerships where id='$PID'")"
check "the addressee cannot accept for an agency they do not govern" "not_owner" \
  "$(as $P $PE "select accept_agency_partnership_v1('$PID', '$XC');")"
check "the addressee sees the invitation in their list" "invited/QA-SYNTHETIC Lead agency/-" \
  "$(as $P $PE "select side||'/'||lead_name||'/'||coalesce(invited_email,'-') from list_agency_partnerships_v1();")"
check "the addressee accepts for its own agency" "$PID" "$(as $P $PE "select accept_agency_partnership_v1('$PID', '$PC');")"
check "the partnership is active with the partner company named" "active/$PC" \
  "$(su "select status||'/'||partner_company_id from agency_partnerships where id='$PID'")"
check "the partner reads its side" "partner/20.00" \
  "$(as $P - "select side||'/'||partner_share_percent from list_agency_partnerships_v1();")"
check "the lead reads its side and the invited address" "lead/QA-SYNTHETIC Partner agency/$PE" \
  "$(as $L - "select side||'/'||partner_name||'/'||invited_email from list_agency_partnerships_v1();")"
check "a third agency reads no partnership row" "0" "$(as $X - "select count(*) from agency_partnerships;")"
check "the client reads no partnership row" "0" "$(as $EMP - "select count(*) from agency_partnerships;")"
checkre "nobody writes the table directly" "permission denied" \
  "$(as $L - "insert into agency_partnerships (lead_company_id, invited_email, partner_share_percent) values ('$LC','a@b.cc',10);")"
PID2=$(as $L - "select invite_agency_partner_v1('$LC', 'other@example.test', 30);")
check "a second invitee declines" "declined" \
  "$(as $X other@example.test "select decline_agency_partnership_v1('$PID2');" >/dev/null; su "select status from agency_partnerships where id='$PID2'")"

echo "== 3. THE LEAD PASSES ITS CLIENT'S NEED TO THE PARTNER =========================="
check "the partner cannot pass a need" "partnership_not_active" \
  "$(as $P - "select share_request_with_partner_v1('$PID', '$SH');")"
check "the lead cannot pass a need shared with ANOTHER agency" "share_not_active" \
  "$(as $L - "select share_request_with_partner_v1('$PID', '$SHX');")"
PS=$(as $L - "select share_request_with_partner_v1('$PID', '$SH');")
checkre "the lead passes its client's need" "^[0-9a-f-]{36}$" "$PS"
check "passing it again returns the same pass" "$PS" "$(as $L - "select share_request_with_partner_v1('$PID', '$SH');")"
check "the partner reads the need: lead, country, share" "QA-SYNTHETIC Lead agency/LT/20.00" \
  "$(as $P - "select lead_name||'/'||country||'/'||partner_share_percent from list_partner_shared_requests_v1();")"
check "the partner's read has no client column" "0" \
  "$(su "select count(*) from pg_proc p, unnest(p.proargnames) a where p.proname='list_partner_shared_requests_v1' and a like '%client%'")"
check "a third agency reads no passed need" "0" "$(as $X - "select count(*) from list_partner_shared_requests_v1();")"

echo "== 4. THE PARTNER PROPOSES; THE LEAD REVIEWS (owner decision 2026-11-20) ====="
check "a worker not on the partner's roster is refused" "worker_not_on_roster" \
  "$(as $P - "select propose_partner_candidate_v1('$PS', '$WN');")"
check "the lead's own worker is not the partner's to propose" "worker_not_on_roster" \
  "$(as $P - "select propose_partner_candidate_v1('$PS', '$WL');")"
check "a third agency cannot propose on the pass" "not_owner" \
  "$(as $X - "select propose_partner_candidate_v1('$PS', '$WP1');")"
su "insert into proof_hidden_workers values ('$WP1')" >/dev/null
check "a worker who did not choose to be discoverable cannot be proposed" "worker_not_discoverable" \
  "$(as $P - "select propose_partner_candidate_v1('$PS', '$WP1');")"
su "delete from proof_hidden_workers; insert into proof_forbids values ('$LC', '$WP1')" >/dev/null
check "OI-198: a worker who forbade the LEAD cannot be proposed to it" "worker_unavailable" \
  "$(as $P - "select propose_partner_candidate_v1('$PS', '$WP1');")"
su "delete from proof_forbids; insert into demand_interest_signals values ('$REQ', '$WP1', 'withdrawn')" >/dev/null
check "a worker who withdrew from the need cannot be proposed on it" "worker_unavailable" \
  "$(as $P - "select propose_partner_candidate_v1('$PS', '$WP1');")"
su "delete from demand_interest_signals" >/dev/null
PR1=$(as $P - "select propose_partner_candidate_v1('$PS', '$WP1', 'QA-SYNTHETIC partner note');")
checkre "the partner proposes its worker" "^[0-9a-f-]{36}$" "$PR1"
check "proposing again re-affirms the same proposal" "$PR1" \
  "$(as $P - "select propose_partner_candidate_v1('$PS', '$WP1');")"
check "(a) before the lead forwards, no offer exists at all" "0" \
  "$(su "select count(*) from agency_candidate_offers where request_id='$REQ' and worker_id='$WP1'")"
check "(a) the client's candidate list shows nothing" "0" \
  "$(as $EMP - "select count(*) from list_agency_offered_candidates_for_request_v2('$REQ');")"
check "(a) the client cannot read the proposal, nor list it" "0/0" \
  "$(as $EMP - "select (select count(*) from agency_partner_candidate_proposals)||'/'||(select count(*) from list_partner_candidate_proposals_v1());")"
check "the lead reviews it: partner, a pseudonym and no worker id, the partner's note" \
  "lead/QA-SYNTHETIC Partner agency/pseudonym/-/QA-SYNTHETIC partner note/proposed" \
  "$(as $L - "select side||'/'||counterpart_name||'/'||case when worker_name like 'Candidate %' then 'pseudonym' else worker_name end||'/'||coalesce(worker_id::text,'-')||'/'||note||'/'||status from list_partner_candidate_proposals_v1() where proposal_id='$PR1';")"
checkre "the lead cannot read the worker's id from the table either" "permission denied" \
  "$(as $L - "select worker_id from agency_partner_candidate_proposals;")"
check "the partner reads its own worker's name" "QA-SYNTHETIC W1" \
  "$(as $P - "select worker_name from list_partner_candidate_proposals_v1() where proposal_id='$PR1';")"
check "the partner follows it, naming the lead" "partner/QA-SYNTHETIC Lead agency/proposed" \
  "$(as $P - "select side||'/'||counterpart_name||'/'||status from list_partner_candidate_proposals_v1() where proposal_id='$PR1';")"
check "the proposals read has no client column" "0" \
  "$(su "select count(*) from pg_proc p, unnest(p.proargnames) a where p.proname='list_partner_candidate_proposals_v1' and a like '%client%'")"
check "a third agency reads no proposal" "0/0" \
  "$(as $X - "select (select count(*) from agency_partner_candidate_proposals)||'/'||(select count(*) from list_partner_candidate_proposals_v1());")"
check "the proposal is audited with its chain (source, submitter, reviewer); a re-affirm is audited too" "source:$PC/submitter:$PC/reviewer:$LC/$P" \
  "$(su "select string_agg((e->>'role')||':'||(e->>'company_id'), '/' order by i)||'/'||actor_id from (select * from audit_logs where action='agency_partner_candidate_proposed' and entity_id='$PR1' order by id limit 1) a, jsonb_array_elements(a.payload->'chain') with ordinality as c(e, i) group by a.payload, a.actor_id")"
check "the partner cannot forward its own proposal" "not_owner" \
  "$(as $P - "select forward_partner_candidate_v1('$PR1', null);")"
check "a third agency cannot forward it" "not_owner" \
  "$(as $X - "select forward_partner_candidate_v1('$PR1', null);")"

echo "== 4a. (c) THE LEAD RETURNS A PROPOSAL; THE PARTNER WITHDRAWS ONE ============"
PR2=$(as $P - "select propose_partner_candidate_v1('$PS', '$WP2', 'QA-SYNTHETIC second');")
check "the partner cannot return a proposal; only the lead can" "not_owner" \
  "$(as $P - "select return_partner_candidate_v1('$PR2', null);")"
check "(c) the lead returns it, saying why" "$PR2" \
  "$(as $L - "select return_partner_candidate_v1('$PR2', 'QA-SYNTHETIC reason');")"
check "(c) the partner sees it returned, and why; no offer was made" "returned/QA-SYNTHETIC reason/0" \
  "$(as $P - "select status||'/'||return_reason from list_partner_candidate_proposals_v1() where proposal_id='$PR2';")/$(su "select count(*) from agency_candidate_offers where worker_id='$WP2'")"
check "(c) a returned proposal cannot be forwarded" "proposal_not_open" \
  "$(as $L - "select forward_partner_candidate_v1('$PR2', null);")"
check "(c) the client never saw it" "0" \
  "$(as $EMP - "select count(*) from list_agency_offered_candidates_for_request_v2('$REQ');")"
check "(c) the return is audited" "1" \
  "$(su "select count(*) from audit_logs where action='agency_partner_candidate_returned' and entity_id='$PR2'")"
PR3=$(as $P - "select propose_partner_candidate_v1('$PS', '$WP2');")
check "a returned worker can be proposed again (a new proposal)" "t" "$(su "select '$PR3' <> '$PR2'")"
check "the lead cannot withdraw the partner's proposal" "not_owner" \
  "$(as $L - "select withdraw_partner_candidate_v1('$PR3');")"
check "the partner withdraws its own proposal" "$PR3/withdrawn" \
  "$(as $P - "select withdraw_partner_candidate_v1('$PR3');")/$(su "select status from agency_partner_candidate_proposals where id='$PR3'")"
check "a withdrawn proposal cannot be forwarded" "proposal_not_open" \
  "$(as $L - "select forward_partner_candidate_v1('$PR3', null);")"

echo "== 4b. (b) THE LEAD FORWARDS: THE CLIENT SEES ITS OWN AGENCY'S CANDIDATE ======"
check "a forwarded note over 500 characters is refused" "invalid_note" \
  "$(as $L - "select forward_partner_candidate_v1('$PR1', repeat('x', 501));")"
OP=$(as $L - "select forward_partner_candidate_v1('$PR1', 'QA-SYNTHETIC lead note');")
checkre "(b) the lead forwards the partner's candidate to its client" "^[0-9a-f-]{36}$" "$OP"
check "(b) the offer is the LEAD's, by the lead's user, on the client's share and connection, through the pass" \
  "$LC/$EC/$CONN/$SH/$PS/offered/$L" \
  "$(su "select agency_company_id||'/'||client_company_id||'/'||connection_id||'/'||request_share_id||'/'||partner_share_id||'/'||status||'/'||created_by from agency_candidate_offers where id='$OP'")"
check "(b) the client sees it as its own agency's candidate, with the LEAD's note only" "QA-SYNTHETIC Lead agency/QA-SYNTHETIC lead note" \
  "$(as $EMP - "select agency_name||'/'||note from list_agency_offered_candidates_for_request_v2('$REQ') where offer_id='$OP';")"
check "(b) the partner's own note reached no offer" "0" \
  "$(su "select count(*) from agency_candidate_offers where note like '%partner note%'")"
check "(b) the proposal is forwarded and follows the offer" "forwarded/$OP/offered" \
  "$(as $P - "select status||'/'||offer_id||'/'||offer_status from list_partner_candidate_proposals_v1() where proposal_id='$PR1';")"
check "(b) forwarding it again is refused" "proposal_not_open" \
  "$(as $L - "select forward_partner_candidate_v1('$PR1', null);")"
check "decision 0033: the forward is audited with the whole chain, by the lead" \
  "source:$PC/submitter:$PC/reviewer:$LC/presenter_to_client:$LC/$PID/$PS/not_recorded/true/$PR1/$L" \
  "$(su "select string_agg((e->>'role')||':'||(e->>'company_id'), '/' order by i)||'/'||(payload->>'partnership_id')||'/'||(payload->>'partner_share_id')||'/'||(payload->>'agency_verification')||'/'||(payload->>'lead_note_forwarded')||'/'||(payload->>'proposal_id')||'/'||actor_id from audit_logs, jsonb_array_elements(payload->'chain') with ordinality as c(e, i) where action='agency_partner_candidate_forwarded' and entity_id='$OP' group by payload, actor_id")"
check "(a) the audit trail is not readable by the client or either agency" "0/0/0" \
  "$(as $EMP - "select count(*) from audit_logs;")/$(as $L - "select count(*) from audit_logs;")/$(as $P - "select count(*) from audit_logs;")"
check "(a) no readable column of the client's row holds the partner's company or staff id" "0" \
  "$(as $EMP - "select count(*) from (select row_to_json(t)::text j from (select id, connection_id, request_share_id, agency_company_id, client_company_id, request_id, status, note, created_at, withdrawn_at, updated_at, decision_note, decided_by, decided_at, accepted_placement_term_id, placement_term_accepted_at from agency_candidate_offers where id='$OP') t) x where j like '%$PC%' or j like '%$P%';")"
checkre "(a) the client cannot read who created the offer" "permission denied" \
  "$(as $EMP - "select created_by from agency_candidate_offers where id='$OP';")"
checkre "(a) nor, before the worker's consent, WHO the worker is from the row" "permission denied" \
  "$(as $EMP - "select worker_id from agency_candidate_offers where id='$OP';")"
check "the service role reads who proposed and who answered, and no worker" "t/t/f" \
  "$(su "select has_column_privilege('service_role','public.agency_candidate_offers','created_by','select')||'/'||has_column_privilege('service_role','public.agency_candidate_offers','decided_by','select')||'/'||has_column_privilege('service_role','public.agency_candidate_offers','worker_id','select');" | sed 's/true/t/g;s/false/f/g')"
check "(a) the client chooses by the offer: both lists carry it, neither says who the worker is" "1/1/0" \
  "$(as $EMP - "select (select count(*) from list_agency_offered_candidates_for_request_v2('$REQ') where offer_id='$OP')||'/'||(select count(*) from list_agency_offered_candidates_for_request_v1('$REQ') where offer_id='$OP')||'/'||((select count(*) from list_agency_offered_candidates_for_request_v2('$REQ') where worker_id is not null) + (select count(*) from list_agency_offered_candidates_for_request_v1('$REQ') where worker_id is not null));")"
check "the agency's own question names no forwarded worker to the lead, and answers no one else" "0/0/0" \
  "$(as $L - "select count(*) from agency_offers_of_workers_v1(array['$WP1']::uuid[]);")/$(as $EMP - "select count(*) from agency_offers_of_workers_v1(array['$WP1']::uuid[]);")/$(as $X - "select count(*) from agency_offers_of_workers_v1(array['$WP1']::uuid[]);")"
checkre "(a) nor who withdrew an offer" "permission denied" \
  "$(as $EMP - "select withdrawn_by from agency_candidate_offers where id='$OP';")"
checkre "(a) nor that it came through a partner" "permission denied" \
  "$(as $EMP - "select partner_share_id from agency_candidate_offers where id='$OP';")"
check "(a) the client reads no partnership and no passed need" "0/0" \
  "$(as $EMP - "select (select count(*) from agency_partnerships)||'/'||(select count(*) from agency_partner_request_shares);")"
check "(a) nor any partnership read or commission" "0/0" \
  "$(as $EMP - "select (select count(*) from list_agency_partnerships_v1())||'/'||(select count(*) from list_agency_commissions_v1());")"
check "partner: no direct read of the offer row, nor of any row naming the client" "0/0" \
  "$(as $P - "select (select count(*) from agency_candidate_offers where id='$OP')||'/'||(select count(*) from agency_candidate_offers where client_company_id='$EC');")"
check "the lead follows the forwarded candidate, and cannot read its row before the worker's yes" "1/0" \
  "$(as $L - "select (select count(*) from list_agency_offer_progress_v1() where offer_id='$OP')||'/'||(select count(*) from agency_candidate_offers where id='$OP');")"

echo "== 4c. (d) THE DIRECT AGENCY FLOW, UNCHANGED ===================================="
ODIR=$(as $L - "select submit_agency_candidate_offer_v1('$SH', '$WL', 'QA-SYNTHETIC direct');")
checkre "(d) the lead's direct offer is made as before" "^[0-9a-f-]{36}$" "$ODIR"
check "(d) a direct offer: agency = the lead, no partner step" "$LC/true" \
  "$(su "select agency_company_id||'/'||(partner_share_id is null) from agency_candidate_offers where id='$ODIR'")"
check "(d) the lead asks about its own worker and finds its direct offer; the client does not" "$ODIR/$SH/offered/0" \
  "$(as $L - "select offer_id||'/'||request_share_id||'/'||offer_status from agency_offers_of_workers_v1(array['$WL']::uuid[]);")/$(as $EMP - "select count(*) from agency_offers_of_workers_v1(array['$WL']::uuid[]);")"
check "(d) offering it again re-affirms the same offer" "$ODIR" \
  "$(as $L - "select submit_agency_candidate_offer_v1('$SH', '$WL');")"
check "(d) the client sees it under the lead, the lead follows it" "QA-SYNTHETIC Lead agency/1" \
  "$(as $EMP - "select agency_name from list_agency_offered_candidates_for_request_v2('$REQ') where offer_id='$ODIR';")/$(as $L - "select count(*) from list_agency_offer_progress_v1() where offer_id='$ODIR';")"
# A worker on BOTH rosters. The lead's own offer and the partner's forwarded candidate are two offers:
# a refusal of either would tell the lead who the anonymous candidate is.
su "insert into company_workers (company_id, worker_id, status) values ('$PC','$WL','active'),('$LC','$WP1','active')" >/dev/null
PRW=$(as $P - "select propose_partner_candidate_v1('$PS', '$WL');")
OFW=$(as $L - "select forward_partner_candidate_v1('$PRW', null);")
checkre "(d) a partner's candidate the lead already offers itself is forwarded as any other" "^[0-9a-f-]{36}$" "$OFW"
check "(d) as another offer, with its own source, and the lead's own is untouched" "true/true/offered" \
  "$(su "select ('$OFW'<>'$ODIR')||'/'||(select partner_share_id is not null from agency_candidate_offers where id='$OFW')||'/'||(select status from agency_candidate_offers where id='$ODIR' and partner_share_id is null)")"
OWN=$(as $L - "select submit_agency_candidate_offer_v1('$SH', '$WP1');")
checkre "(d) offering an own worker who is also an open anonymous candidate tells nothing" "^[0-9a-f-]{36}$" "$OWN"
check "(d) and re-affirming it returns the own offer, not the partner's" "$OWN/offered" \
  "$(as $L - "select submit_agency_candidate_offer_v1('$SH', '$WP1');")/$(su "select status from agency_candidate_offers where id='$OP'")"
su "update agency_partner_candidate_proposals set status='proposed', offer_id=null, decided_by=null, decided_at=null where id='$PRW'; delete from agency_candidate_offers where id in ('$OFW','$OWN'); delete from company_workers where company_id='$LC' and worker_id='$WP1'" >/dev/null
as $L - "select return_partner_candidate_v1('$PRW', null);" >/dev/null
su "delete from company_workers where company_id='$PC' and worker_id='$WL'" >/dev/null
check "(d) the lead withdraws its direct offer, as before" "t/withdrawn" \
  "$(as $L - "select withdraw_agency_candidate_offer_v1('$ODIR');")/$(su "select status from agency_candidate_offers where id='$ODIR'")"

echo "== 5. THE CLIENT ACCEPTS ON THE LEAD'S TERM ====================================="
as $L - "select set_agency_placement_term_v1('$LC', 900, 'EUR', '$COND', 'en');" >/dev/null
GONE=$(su "select id from agency_placement_terms where company_id='$LC' and retired_at is null")
as $L - "select retire_agency_placement_term_v1('$LC');" >/dev/null
check "a term withdrawn WITHOUT a replacement cannot be accepted any more" "placement_term_not_accepted/offered" \
  "$(as $EMP - "select respond_agency_candidate_offer_v2('$OP', 'accepted', null, '$GONE');")/$(su "select status from agency_candidate_offers where id='$OP'")"
as $L - "select set_agency_placement_term_v1('$LC', 1000, 'EUR', '$COND', 'en');" >/dev/null
as $P - "select set_agency_placement_term_v1('$PC', 500, 'EUR', '$COND', 'en');" >/dev/null
LT=$(su "select id from agency_placement_terms where company_id='$LC' and retired_at is null")
PT=$(su "select id from agency_placement_terms where company_id='$PC' and retired_at is null")
check "naming the PARTNER's own term is refused: the agreement is with the lead" "placement_term_not_accepted" \
  "$(as $EMP - "select respond_agency_candidate_offer_v2('$OP', 'accepted', null, '$PT');")"
check "naming no term is refused" "placement_term_not_accepted" \
  "$(as $EMP - "select respond_agency_candidate_offer_v2('$OP', 'accepted', null, null);")"
# The other order: the employer's own earlier proposal to the same person neither stops, answers for,
# nor is touched by choosing the agency's anonymous candidate, whatever that person said to it.
su "insert into proof_reach values ('$EMP','$WP1')" >/dev/null
EARLY=$(as $EMP - "select propose_booking_request_v3('$REQ','$WP1',null,null,null,null,null);")
for said in proposed withdrawn declined expired; do
  su "set session_replication_role=replica; update booking_requests set status='$said' where id='$EARLY'" >/dev/null
  EB=$(su "select md5(b::text) from booking_requests b where id='$EARLY'")
  check "earlier direct proposal $said: the agency's candidate is chosen as its own masked booking" "t/t/proposed/0" \
    "$(printf "set local role authenticated;\nset local app.uid='%s';\ncreate temp table r on commit drop as select respond_agency_candidate_offer_v2('%s','accepted',null,'%s') id;\nselect case when r.id <> '%s' then 't' else 'f' end||'/t/'||b.status||'/'||count(b.worker_id) from r join booking_register_v1 b on b.id=r.id group by r.id,b.status;\n" "$EMP" "$OP" "$LT" "$EARLY" \
      | { echo "begin;"; cat; echo "rollback;"; } | $PSQL -f - 2>&1 | tr -d '\r' | grep -vE '^(BEGIN|ROLLBACK|SET|CREATE.*|SELECT.*|$)' | head -1)"
  check "earlier direct proposal $said: it stays as it was" "$EB" "$(su "select md5(b::text) from booking_requests b where id='$EARLY'")"
done
su "delete from booking_request_events where booking_request_id='$EARLY'; delete from booking_requests where id='$EARLY'; delete from proof_reach" >/dev/null
checkre "accepting with the LEAD's term proposes the booking" "^[0-9a-f-]{36}$" \
  "$(as $EMP - "select respond_agency_candidate_offer_v2('$OP', 'accepted', null, '$LT');")"
check "the lead's term is recorded on the partner's offer" "accepted/$LT" \
  "$(su "select status||'/'||accepted_placement_term_id from agency_candidate_offers where id='$OP'")"
check "the audit trail names whose term it was and the pass" "$LC/$PS" \
  "$(su "select payload->>'term_company_id'||'/'||(payload->>'partner_share_id') from audit_logs where action='agency_placement_term_accepted' and entity_id='$OP'")"

echo "== 6. COMMISSIONS: DUE ONLY ON A PLACEMENT, SPLIT BY THE AGREED SHARE ==========="
check "before the worker accepts: the lead's part is pending, 80 %, no amount" "lead/QA-SYNTHETIC Partner agency/1000.00/80.00/-/pending" \
  "$(as $L - "select role||'/'||counterpart_name||'/'||fee_amount||'/'||share_percent||'/'||coalesce(amount::text,'-')||'/'||placement_status from list_agency_commissions_v1();")"
check "before the worker accepts: the partner's part is pending, 20 %" "partner/QA-SYNTHETIC Lead agency/20.00/-/pending" \
  "$(as $P - "select role||'/'||counterpart_name||'/'||share_percent||'/'||coalesce(amount::text,'-')||'/'||placement_status from list_agency_commissions_v1();")"
BK=$(su "select booking_id from agency_candidate_offers where id='$OP'")
# Distinguish the raw booking from the redacted projection using the caller's own DB role.
WF=f0000000-0000-4000-8000-000000000001
check "client cannot read the proposed booking's worker id" "0" \
  "$(as $EMP - "select count(worker_id) from booking_requests where id='$BK';")"
check "client reads exactly one masked outgoing booking" "proposed/0/0/0" \
  "$(as $EMP - "select status||'/'||count(worker_id)||'/'||count(readiness_snapshot)||'/'||count(note) from booking_register_v1 where id='$BK' group by status;")"
check "the addressed worker reads the raw proposal" "$WP1" \
  "$(as $WF - "select worker_id from booking_requests where id='$BK';")"
check "an admin reads the proposed worker once" "$WP1" \
  "$(as $ADM - "select worker_id from booking_register_v1 where id='$BK';")"
check "a third party reads no booking or employer summary" "0/0" \
  "$(as $X - "select (select count(*) from booking_register_v1 where id='$BK')||'/'||(select count(*) from employer_booking_cards_v1('$BK'));")"
DIRECT=$(su "insert into booking_requests (owner_id,request_id,worker_id) values ('$EMP','$REQ','$WN') returning id;")
check "the client's direct proposal keeps its worker id" "$WN" \
  "$(as $EMP - "select worker_id from booking_register_v1 where id='$DIRECT';")"
# Changing the worker behind a masked proposal produces the same client register.
FIRSTMASK=$(as $EMP - "select id||'/'||status||'/'||coalesce(worker_id::text,'hidden') from booking_register_v1 where id='$BK';")
su "update booking_requests set worker_id='$WP2' where id='$BK'" >/dev/null
check "the same visible booking facts survive a different withheld worker" "$FIRSTMASK" \
  "$(as $EMP - "select id||'/'||status||'/'||coalesce(worker_id::text,'hidden') from booking_register_v1 where id='$BK';")"
su "update booking_requests set worker_id='$WP1' where id='$BK'" >/dev/null
su "insert into booking_request_events (booking_request_id,event_type,actor_id) values ('$BK','proposed','$EMP')" >/dev/null
check "the owner reads the masked proposal event without an actor id" "proposed/true" \
  "$(as $EMP - "select event_type||'/'||reader_acted from masked_booking_events_v1(array['$BK'::uuid]);")"
check "a stranger reads no masked history" "0" \
  "$(as $X - "select count(*) from masked_booking_events_v1(array['$BK'::uuid]);")"
DIGEST=$(as $EMP - "select booking_need_fingerprint_v1('$REQ');")
checkre "the need's booking fingerprint is opaque" "^[a-f0-9]{64}$" "$DIGEST"
su "update booking_requests set updated_at=updated_at + interval '1 second' where id='$BK'" >/dev/null
check "changing a masked booking invalidates the need's confirmation" "t" \
  "$(as $EMP - "select booking_need_fingerprint_v1('$REQ') <> '$DIGEST';")"
check "the service resolves the recipient only for the matching booking event and owner" "$WF/0/0" \
  "$(su "set role service_role; select agency_booking_notification_recipient_v1('$BK','$EMP','booking_proposed')||'/'||count(agency_booking_notification_recipient_v1('$BK','$X','booking_proposed'))||'/'||count(agency_booking_notification_recipient_v1('$BK','$EMP','booking_withdrawn'));")"
checkre "the client cannot resolve the notification recipient" "permission denied" \
  "$(as $EMP - "select agency_booking_notification_recipient_v1('$BK','$EMP','booking_proposed');")"
# The masked booking is not reachable, returned or rewritten by a proposal keyed by a known worker id.
D7="null,null,null,null,null"
checkre "an agency's offer alone is no direct reach" "worker_not_reachable" \
  "$(as $EMP - "select propose_booking_request_v3('$REQ','$WP1',$D7);")"
su "insert into proof_reach values ('$EMP','$WP1'),('$EMP','$WP2')" >/dev/null
BEFORE=$(su "select md5(b::text)||'/'||(select count(*) from booking_request_events e where e.booking_request_id=b.id) from booking_requests b where id='$BK'")
# The same answer for the person behind the masked booking (WP1) as for anyone else (WP2), in every
# state the masked booking can be in: a new proposal, the same one again, and never the masked row.
for masked in proposed withdrawn declined expired; do
  su "set session_replication_role=replica; update booking_requests set status='$masked' where id='$BK'" >/dev/null
  for who in "$WP1" "$WP2"; do
    FIRST=$(as $EMP - "select propose_booking_request_v3('$REQ','$who',$D7);")
    AGAIN=$(as $EMP - "select propose_booking_request_v3('$REQ','$who',$D7);")
    check "masked $masked: a direct proposal to $( [ "$who" = "$WP1" ] && echo "the masked person" || echo "another person " ) is its own booking, named and repeatable" "t/t/t/proposed/false/$who" \
      "$(echo "$FIRST" | grep -qE '^[0-9a-f-]{36}$' && echo t || echo "$FIRST")/$([ "$FIRST" = "$AGAIN" ] && echo t || echo f)/$([ "$FIRST" != "$BK" ] && echo t || echo f)/$(as $EMP - "select status||'/'||(select agency_origin::text from booking_requests b where b.id=r.id)||'/'||worker_id from booking_register_v1 r where r.id='$FIRST';")"
    su "update booking_requests set status='declined' where id='$FIRST'" >/dev/null
    checkre "masked $masked: that person's own no still stands" "^booking_not_reopenable" "$(as $EMP - "select propose_booking_request_v3('$REQ','$who',$D7);")"
    su "delete from booking_request_events where booking_request_id='$FIRST'; delete from booking_requests where id='$FIRST'" >/dev/null
  done
done
su "set session_replication_role=replica; update booking_requests set status='proposed' where id='$BK'" >/dev/null
check "and the masked booking and its history stay as they were" "$BEFORE" \
  "$(su "select md5(b::text)||'/'||(select count(*) from booking_request_events e where e.booking_request_id=b.id) from booking_requests b where id='$BK'")"
su "delete from proof_reach" >/dev/null
checkre "the internal proposal body is closed to signed-in callers" "permission denied" \
  "$(as $EMP - "select propose_booking_for_pair_v1('$REQ','$WP1',$D7,'$OP'::uuid);")"
# What the database says when it refuses must not carry the withheld row.
raw() { printf "begin;\nset local role authenticated;\nset local app.uid='%s';\n%s\nrollback;\n" "$1" "$2" | $PSQL -v VERBOSITY=verbose -f - 2>&1 | tr -d '\r'; }
su "update booking_requests set status='withdrawn' where id='$BK'" >/dev/null
for bad in "null,null,null,repeat('r',201),null" "null,null,null,null,repeat('n',2001)"; do
  OUT=$(raw $EMP "select repropose_agency_booking_v1('$BK',$bad);")
  check "terms the table refuses: a plain refusal that names no worker" "1/0" \
    "$(echo "$OUT" | grep -c 'invalid_terms')/$(echo "$OUT" | grep -c "$WP1")"
done
su "update booking_requests set status='proposed' where id='$BK'" >/dev/null
checkre "an open masked booking is not proposed again" "booking_not_reopenable" \
  "$(as $EMP - "select repropose_agency_booking_v1('$BK',null,null,null,null,null);")"
su "update booking_requests set status='withdrawn' where id='$BK'" >/dev/null
checkre "nobody else proposes the employer's booking again" "Not your demand" \
  "$(as $X - "select repropose_agency_booking_v1('$BK',null,null,null,null,null);")"
# The agency took its share back: no proposal, and the same answer whether or not the employer
# happens to reach that person itself.
SHR=$(su "select request_share_id from agency_candidate_offers where id='$OP'"); SHWAS=$(su "select status from agency_client_request_shares where id='$SHR'")
su "update agency_client_request_shares set status='revoked' where id='$SHR'" >/dev/null
checkre "a removed share stops proposing again" "^worker_not_reachable" \
  "$(as $EMP - "select repropose_agency_booking_v1('$BK',null,null,null,null,null);")"
su "insert into proof_reach values ('$EMP','$WP1')" >/dev/null
checkre "with the same answer for an employer who reaches that person directly" "^worker_not_reachable" \
  "$(as $EMP - "select repropose_agency_booking_v1('$BK',null,null,null,null,null);")"
su "delete from proof_reach; update agency_client_request_shares set status='$SHWAS' where id='$SHR'" >/dev/null
check "the employer proposes its withdrawn agency booking again, by the booking" "$BK" \
  "$(as $EMP - "select repropose_agency_booking_v1('$BK','2027-02-01',null,null,null,null);")"
check "with the new date and the worker still withheld" "proposed/2027-02-01/0" \
  "$(as $EMP - "select status||'/'||start_date||'/'||count(worker_id) from booking_register_v1 where id='$BK' group by status,start_date;")"
su "update booking_requests set organization_id='$EC' where id='$BK'" >/dev/null
su "insert into company_memberships values ('$EMP','$EC','active','owner'),('$X','$EC','active','manager')" >/dev/null
check "a demand manager sees one masked booking in the register" "0/1" \
  "$(as $X - "select (select count(worker_id) from booking_requests where id='$BK')||'/'||(select count(*) from booking_register_v1 where id='$BK' and worker_id is null);")"
check "the masked booking still names the employer's own organization" "$EC" \
  "$(as $EMP - "select organization_id from booking_register_v1 where id='$BK' and worker_id is null;")"
su "update company_memberships set status='ended' where organization_id='$EC'" >/dev/null
check "a former owner loses the booking register and its card" "0/0" \
  "$(as $EMP - "select (select count(*) from booking_register_v1 where id='$BK')||'/'||(select count(*) from employer_booking_cards_v1('$BK') where id='$BK');")"
# A historical agency agreement that the caller cannot see has the same result
# as no agreement. Both workers are independently reachable on this personal demand.
su "insert into proof_reach values ('$EMP','$WP1'),('$EMP','$WP2'),('$EMP','$WN')" >/dev/null
su "set session_replication_role=replica; update booking_requests set status='accepted' where id='$BK'" >/dev/null
direct_state() {
  su "select coalesce(md5(string_agg(b::text, ',' order by b.id)), '-')||'/'||(select count(*) from booking_request_events e join booking_requests r on r.id=e.booking_request_id where r.request_id='$REQ' and r.owner_id='$EMP') from booking_requests b where b.request_id='$REQ' and b.owner_id='$EMP'"
}
BEFORE_DIRECT=$(direct_state)
for who in "$WP1" "$WP2"; do
  check "an independent direct proposal succeeds regardless of an inaccessible agreement: $who" "true" \
    "$(as $EMP - "select (propose_booking_request_v3('$REQ','$who',$D7) <> '$BK')::text; rollback;")"
done
check "a historical agency agreement also leaves an ordinary direct booking actionable" "$DIRECT" \
  "$(as $EMP - "select propose_booking_request_v3('$REQ','$WN',$D7); rollback;")"
check "rollback of the direct probes restores every booking and event count" "$BEFORE_DIRECT" "$(direct_state)"
su "update booking_requests set organization_id='$EC' where id='$DIRECT'" >/dev/null
BEFORE_DIRECT=$(direct_state)
checkre "a personal demand cannot reopen a direct booking from a former organization" "^Not your demand" \
  "$(as $EMP - "select propose_booking_request_v3('$REQ','$WN',$D7);")"
check "the refused direct booking and history are untouched" "$BEFORE_DIRECT" "$(direct_state)"
su "update booking_requests set organization_id=null where id='$DIRECT'" >/dev/null
su "set session_replication_role=replica; update booking_requests set status='proposed' where id='$BK'" >/dev/null
su "update customer_requests set organization_id='$EC' where id='$REQ'" >/dev/null
for closed_status in withdrawn expired; do
  su "update booking_requests set status='$closed_status' where id='$BK'" >/dev/null
  BEFORE_REOPEN=$(su "select md5(b::text)||'/'||(select count(*) from booking_request_events e where e.booking_request_id=b.id) from booking_requests b where b.id='$BK'")
  checkre "a former member cannot reopen their $closed_status agency booking" "^Not your demand" \
    "$(as $EMP - "select repropose_agency_booking_v1('$BK','2027-03-01',null,null,null,null);")"
  check "the refused $closed_status reopen keeps the row and its events" "$BEFORE_REOPEN" \
    "$(su "select md5(b::text)||'/'||(select count(*) from booking_request_events e where e.booking_request_id=b.id) from booking_requests b where b.id='$BK'")"
done
su "update booking_requests set organization_id=null where id='$BK'" >/dev/null
BEFORE_DIRECT=$(direct_state)
for who in "$WN" "$WP2"; do
  checkre "a former demand organization refuses a personal direct booking and a new one: $who" "^Not your demand" \
    "$(as $EMP - "select propose_booking_request_v3('$REQ','$who',$D7);")"
done
check "the former demand member leaves all direct rows and events intact" "$BEFORE_DIRECT" "$(direct_state)"
checkre "personal booking attribution cannot reopen a former organization's need" "^Not your demand" \
  "$(as $EMP - "select repropose_agency_booking_v1('$BK',null,null,null,null,null);")"
su "update booking_requests set organization_id='$EC' where id='$BK'" >/dev/null
su "update company_memberships set status='active' where profile_id='$EMP'" >/dev/null
check "the restored owner can reopen the same expired booking" "$BK" \
  "$(as $EMP - "select repropose_agency_booking_v1('$BK','2027-03-01',null,null,null,null);")"
su "update booking_requests set status='accepted' where id='$BK'" >/dev/null
BEFORE_DIRECT=$(direct_state)
checkre "the restored owner cannot create a direct duplicate of an accepted agency agreement" "^Booking already accepted" \
  "$(as $EMP - "select propose_booking_request_v3('$REQ','$WP1',$D7);")"
check "the accepted agreement and its event count survive the duplicate refusal" "$BEFORE_DIRECT" "$(direct_state)"
check "the restored owner can still update their ordinary direct booking" "$DIRECT" \
  "$(as $EMP - "select propose_booking_request_v3('$REQ','$WN',$D7);")"
su "delete from proof_reach where profile_id='$EMP' and worker_id in ('$WP1','$WP2','$WN')" >/dev/null
check "client reads the worker's id on the accepted booking exactly once" "$WP1" \
  "$(as $EMP - "select string_agg(worker_id::text, ',') from booking_register_v1 where id='$BK';")"
su "insert into company_worker_engagements (source_booking_id) values ('$BK')" >/dev/null
su "update company_memberships set status='ended' where organization_id='$EC' and profile_id='$EMP'" >/dev/null
check "the former employer cannot read an accepted identity through the offer RPC" "0" \
  "$(as $EMP - "select count(*) from list_agency_offered_candidates_for_request_v2('$REQ') where offer_id='$OP';")"
su "update company_memberships set status='active' where organization_id='$EC' and profile_id='$EMP'" >/dev/null
check "after the worker's own yes the client's list names them" "$WP1" \
  "$(as $EMP - "select worker_id from list_agency_offered_candidates_for_request_v2('$REQ') where offer_id='$OP';")"
check "after the placement: the lead's part is due, 800.00 EUR" "placed/800.00/EUR" \
  "$(as $L - "select placement_status||'/'||amount||'/'||currency from list_agency_commissions_v1();")"
check "after the placement: the partner's part is due, 200.00 EUR" "placed/200.00/EUR" \
  "$(as $P - "select placement_status||'/'||amount||'/'||currency from list_agency_commissions_v1();")"
CL=$(as $L - "select (amount*100)::int from list_agency_commissions_v1();")
CP=$(as $P - "select (amount*100)::int from list_agency_commissions_v1();")
check "the two parts add up to the lead's term" "100000" "$(( CL + CP ))"
check "the client reads no commission row" "0" "$(as $EMP - "select count(*) from list_agency_commissions_v1();")"
check "a third agency reads no commission row" "0" "$(as $X - "select count(*) from list_agency_commissions_v1();")"
OD=30000000-0000-4000-8000-0000000000d1
su "insert into agency_candidate_offers (id, connection_id, request_share_id, agency_company_id, client_company_id, request_id, worker_id) values ('$OD','$CONN','$SH','$LC','$EC','$REQ','$WL')" >/dev/null
as $EMP - "select respond_agency_candidate_offer_v2('$OD', 'accepted', null, '$LT');" >/dev/null
BKD=$(su "select booking_id from agency_candidate_offers where id='$OD'")
check "the lead's own candidate: direct, 100 %, pending until placed" "direct/100/pending" \
  "$(as $L - "select role||'/'||share_percent||'/'||placement_status from list_agency_commissions_v1() where offer_id='$OD';")"
su "update booking_requests set status='declined' where id='$BKD'" >/dev/null
check "a declined booking is not placed and carries no amount" "not_placed/-" \
  "$(as $L - "select placement_status||'/'||coalesce(amount::text,'-') from list_agency_commissions_v1() where offer_id='$OD';")"

echo "== 6b. ANOTHER AGENCY OFFERS THE SAME WORKER FOR THE SAME NEED ==================="
SH2=20000000-0000-4000-8000-0000000000e2; O1=30000000-0000-4000-8000-0000000000e1; O2=30000000-0000-4000-8000-0000000000e2
su "insert into agency_client_request_shares (id,status,connection_id,request_id) values ('$SH2','active','$CONNX','$REQ');
insert into agency_candidate_offers (id,connection_id,request_share_id,agency_company_id,client_company_id,request_id,worker_id) values
 ('$O1','$CONNX','$SH2','$XC','$EC','$REQ','$WP1'),('$O2','$CONNX','$SH2','$XC','$EC','$REQ','$WP2')" >/dev/null
for o in "$O1" "$O2"; do
  OUT=$(raw $EMP "select respond_agency_candidate_offer_v2('$o', null, null, null);")
  check "no decision is refused without the offer's worker in the answer" "1/0" \
    "$(echo "$OUT" | grep -c 'invalid_decision')/$(echo "$OUT" | grep -cE "$WP1|$WP2")"
done
FIRSTB=$(su "select md5(b::text) from booking_requests b where id='$BK'"); FIRSTO=$(su "select md5(o::text) from agency_candidate_offers o where id='$OP'")
# WP1 already agreed through the lead (the client knows that name); WP2 never did. Same answer.
for o in "$O1" "$O2"; do
  as $EMP - "select respond_agency_candidate_offer_v2('$o', 'accepted', 'QA second', null);" >/dev/null
  check "the second agency's candidate gets that offer's own masked booking" "accepted/proposed/true/true/0" \
    "$(su "select o.status||'/'||b.status||'/'||(b.agency_offer_id=o.id)||'/'||(b.id<>'$BK') from agency_candidate_offers o join booking_requests b on b.id=o.booking_id where o.id='$o'")/$(as $EMP - "select count(worker_id) from booking_register_v1 where id='$(su "select booking_id from agency_candidate_offers where id='$o'")';")"
done
B1=$(su "select booking_id from agency_candidate_offers where id='$O1'")
# The worker forbade an agency the CLIENT owns: the client's answer on an anonymous candidate must not
# tell which of two reachable workers that is.
su "insert into companies (id,profile_id,display_name,company_type) values ('c0000000-0000-4000-8000-0000000000ee','$EMP','QA-SYNTHETIC client-owned agency','staffing_agency'); insert into worker_agency_proposal_blocks (worker_id,agency_company_id) values ('$WP1','c0000000-0000-4000-8000-0000000000ee'),('$WP2','c0000000-0000-4000-8000-0000000000ee'); update booking_requests set status='withdrawn' where id='$B1'" >/dev/null
check "a worker's ban on the client's own agency is not told through an anonymous candidate" "$B1" \
  "$(as $EMP - "select repropose_agency_booking_v1('$B1',null,null,null,null,'QA second');")"
su "insert into proof_reach values ('$EMP','$WP2')" >/dev/null
checkre "while a direct proposal by that client is still refused for it" "^worker_unavailable" \
  "$(as $EMP - "select propose_booking_request_v3('$REQ','$WP2',$D7);")"
su "delete from proof_reach; delete from worker_agency_proposal_blocks; delete from companies where id='c0000000-0000-4000-8000-0000000000ee'" >/dev/null
check "the first agency's booking and decision are untouched" "$FIRSTB/$FIRSTO" \
  "$(su "select md5(b::text) from booking_requests b where id='$BK'")/$(su "select md5(o::text) from agency_candidate_offers o where id='$OP'")"
check "each agency follows its own offer: placed for one, waiting for the other" "accepted/booking_started" \
  "$(as $L - "select review_stage from list_agency_offer_progress_v1() where offer_id='$OP';")/$(as $X - "select review_stage from list_agency_offer_progress_v1() where offer_id='$O1';")"
checkre "the worker agrees to one proposal per need, whoever brought it" "^Booking already accepted" \
  "$($PSQL -c "update booking_requests set status='accepted' where id='$B1'" 2>&1 | tr -d '\r' | sed 's/^ERROR: *//' | head -1)"
check "and can still say no to the second" "declined" \
  "$(su "begin; update booking_requests set status='declined' where id='$B1' returning status; rollback;" | grep -m1 declined)"
su "insert into booking_request_events (booking_request_id,event_type,from_status,to_status) values ('$BK','rescheduled','accepted','proposed'); update booking_requests set status='proposed' where id='$BK'" >/dev/null
checkre "an agreement with new dates still stands until the worker answers them" "^Booking already accepted" \
  "$($PSQL -c "update booking_requests set status='accepted' where id='$B1'" 2>&1 | tr -d '\r' | sed 's/^ERROR: *//' | head -1)"
check "and the worker can agree to its new dates" "accepted" "$(su "update booking_requests set status='accepted' where id='$BK' returning status" | head -1)"
FIRSTB=$(su "select md5(b::text) from booking_requests b where id='$BK'")
su "update booking_requests set status='declined' where id='$B1'" >/dev/null
checkre "a withdrawal that crossed the worker's no does not erase it" "^Booking is no longer open" \
  "$($PSQL -c "update booking_requests set status='withdrawn' where id='$B1'" 2>&1 | tr -d '\r' | sed 's/^ERROR: *//' | head -1)"
su "update booking_requests set status='proposed' where id='$B1'; update booking_requests set status='withdrawn' where id='$B1'" >/dev/null
check "proposing the second again reopens the second, with its own terms" "$B1/QA again/$FIRSTB" \
  "$(as $EMP - "select repropose_agency_booking_v1('$B1',null,null,null,null,'QA again');")/$(su "select note from booking_requests where id='$B1'")/$(su "select md5(b::text) from booking_requests b where id='$BK'")"
su "update booking_requests set status='withdrawn' where id='$B1'; update agency_client_request_shares set status='revoked' where id='$SH2'" >/dev/null
checkre "another agency's live offer of the same worker does not stand in for a revoked one" "^worker_not_reachable" \
  "$(as $EMP - "select repropose_agency_booking_v1('$B1',null,null,null,null,null);")"
su "update agency_client_request_shares set status='active' where id='$SH2'; update agency_client_connections set status='revoked' where id='$CONNX'" >/dev/null
checkre "nor for one whose agency connection ended" "^worker_not_reachable" \
  "$(as $EMP - "select repropose_agency_booking_v1('$B1',null,null,null,null,null);")"
su "update agency_client_connections set status='active' where id='$CONNX'; delete from agency_candidate_offers where id='$O1'" >/dev/null
checkre "an erased offer leaves its booking closed for good" "^booking_not_reopenable" \
  "$(as $EMP - "select repropose_agency_booking_v1('$B1',null,null,null,null,null);")"
su "delete from booking_request_events where booking_request_id in (select id from booking_requests where note like 'QA %' and id <> '$BK'); delete from agency_candidate_offers where request_share_id='$SH2'; delete from booking_requests where note like 'QA %' and id <> '$BK'; delete from agency_client_request_shares where id='$SH2'" >/dev/null

echo "== 7. TERM HISTORY: THE PARTNER KEEPS READING THE TERM IT WAS PLACED UNDER ======"
as $L - "select set_agency_placement_term_v1('$LC', 1200, 'EUR', '$COND', 'en');" >/dev/null
check "the lead's old term is retired" "1" "$(su "select count(*) from agency_placement_terms where id='$LT' and retired_at is not null")"
check "the partner still reads the retired term accepted on its offer" "1" \
  "$(as $P - "select count(*) from agency_placement_terms where id='$LT';")"
check "a third agency does not read the retired term" "0" \
  "$(as $X - "select count(*) from agency_placement_terms where id='$LT';")"
check "the commission keeps the term it was accepted under" "800.00" \
  "$(as $L - "select amount from list_agency_commissions_v1() where offer_id='$OP';")"

echo "== 8. TAKING A NEED BACK, AND ENDING THE PARTNERSHIP ============================"
PRO=$(as $P - "select propose_partner_candidate_v1('$PS', '$WP2');")
OP2=$(as $L - "select forward_partner_candidate_v1('$PRO', null);")
PRX=$(as $P - "select propose_partner_candidate_v1('$PS', '$WP1');")
check "the partner cannot take the need back; only the lead can" "partner_share_not_found" \
  "$(as $P - "select unshare_request_with_partner_v1('$PS');")"
as $L - "select unshare_request_with_partner_v1('$PS');" >/dev/null
check "taking it back withdraws the open offer and revokes the pass" "withdrawn/revoked" \
  "$(su "select o.status||'/'||s.status from agency_candidate_offers o, agency_partner_request_shares s where o.id='$OP2' and s.id='$PS'")"
check "R2 P3-b: passing the need is audited once (a repeated pass logs nothing)" "1/$PID/$LC/$PC/$SH/$EC/$REQ" \
  "$(su "select count(*)||'/'||min(payload->>'partnership_id')||'/'||min(payload->>'lead_company_id')||'/'||min(payload->>'partner_company_id')||'/'||min(payload->>'client_share_id')||'/'||min(payload->>'client_company_id')||'/'||min(payload->>'request_id') from audit_logs where action='agency_partner_need_passed' and entity_id='$PS'")"
check "R2 P3-b: taking it back is audited, by the lead, with the offers it withdrew" "1/$L/$PID/1" \
  "$(su "select count(*)||'/'||min(actor_id::text)||'/'||min(payload->>'partnership_id')||'/'||min(payload->>'withdrawn_offers') from audit_logs where action='agency_partner_need_revoked' and entity_id='$PS'")"
check "taking it back also closes the open proposal on it" "withdrawn" \
  "$(su "select status from agency_partner_candidate_proposals where id='$PRX'")"
check "the accepted offer and its placement stay" "accepted" "$(su "select status from agency_candidate_offers where id='$OP'")"
check "an offer on a revoked pass is refused" "share_not_active" \
  "$(as $P - "select propose_partner_candidate_v1('$PS', '$WP2');")"
PS2=$(as $L - "select share_request_with_partner_v1('$PID', '$SH');")
PRO3=$(as $P - "select propose_partner_candidate_v1('$PS2', '$WP2');")
OP3=$(as $L - "select forward_partner_candidate_v1('$PRO3', null);")
PRY=$(as $P - "select propose_partner_candidate_v1('$PS2', '$WP1');")
su "update agency_partnerships set status='ended' where id='$PID'" >/dev/null
check "a partner offer cannot be accepted once the partnership is not active, in the words of any closed offer" "offer_not_open" \
  "$(as $EMP - "select respond_agency_candidate_offer_v2('$OP3', 'accepted', null, (select id from agency_placement_terms where company_id='$LC' and retired_at is null));")"
su "update agency_partnerships set status='active' where id='$PID'" >/dev/null
check "a third agency cannot end the partnership" "partnership_not_found" \
  "$(as $X - "select end_agency_partnership_v1('$PID');")"
check "the partner ends the partnership" "$PID" "$(as $P - "select end_agency_partnership_v1('$PID');")"
check "ending revokes the pass and withdraws the open offer" "ended/revoked/withdrawn" \
  "$(su "select p.status||'/'||s.status||'/'||o.status from agency_partnerships p, agency_partner_request_shares s, agency_candidate_offers o where p.id='$PID' and s.id='$PS2' and o.id='$OP3'")"
check "R2 P3-b: the end's audit row names the passes it took back" "$P/[\"$PS2\"]" \
  "$(su "select actor_id||'/'||(payload->'revoked_partner_share_ids')::text from audit_logs where action='agency_partnership_ended' and entity_id='$PID'")"
check "ending also closes the open proposal" "withdrawn" \
  "$(su "select status from agency_partner_candidate_proposals where id='$PRY'")"
check "the placed offer is history and stays accepted" "accepted" "$(su "select status from agency_candidate_offers where id='$OP'")"
check "an ended partnership cannot pass a need" "partnership_not_active" \
  "$(as $L - "select share_request_with_partner_v1('$PID', '$SH');")"
check "an ended partnership cannot be ended again" "partnership_not_open" \
  "$(as $L - "select end_agency_partnership_v1('$PID');")"
check "the partner no longer reads the need" "0" "$(as $P - "select count(*) from list_partner_shared_requests_v1();")"
check "the commission rows remain readable to both after the end" "1/1" \
  "$(echo "$(as $L - "select count(*) from list_agency_commissions_v1() where offer_id='$OP';")/$(as $P - "select count(*) from list_agency_commissions_v1();")")"

# A PENDING invitation the lead withdraws before any answer: it ends with no
# partner (the CHECK allows it), and the addressee can no longer accept it.
WPID=$(as $L - "select invite_agency_partner_v1('$LC', 'withdrawn-invite@example.test', 15);")
check "the lead withdraws a pending invitation (no partner yet)" "$WPID" "$(as $L - "select end_agency_partnership_v1('$WPID');")"
check "...it is ended, with no partner and the lead recorded as ending it" "ended//$L" \
  "$(su "select status||'/'||coalesce(partner_company_id::text,'')||'/'||ended_by from agency_partnerships where id='$WPID'")"
check "...and it can no longer be accepted" "invitation_not_found" \
  "$(as $P withdrawn-invite@example.test "select accept_agency_partnership_v1('$WPID', '$PC');" | grep -o 'invitation_not_found' | head -1)"

echo "== 8b. TWO SESSIONS: NOTHING IS ADDED UNDER A PARENT THAT IS BEING CLOSED ==="
# Session A does its act and keeps the transaction open; session B starts, must WAIT for A (seen in
# pg_stat_activity), then A commits. Both orders of each pair.
race() { # <uidA> <sqlA> <uidB> <sqlB>  -> RB = B's answer, RW = whether B waited
  local n="race_$RANDOM$RANDOM" i
  rm -f "$TMP/go" "$TMP/a.out" "$TMP/b.out"
  { printf "set application_name='a%s';\nbegin;\nset local role authenticated;\nset local app.uid='%s';\n%s\n" "$n" "$1" "$2"
    while [ ! -e "$TMP/go" ]; do sleep 0.1; done; echo "commit;"; } | $PSQL -v ON_ERROR_STOP=0 > "$TMP/a.out" 2>&1 & local pa=$!
  # A has done its act and holds its locks: idle in the open transaction, last statement the act itself.
  RA=no
  for i in $(seq 1 100); do
    [ "$(su "select count(*) from pg_stat_activity where application_name='a$n' and state='idle in transaction' and query not like 'set %' and query <> 'begin;'")" = 1 ] && { RA=ready; break; }; sleep 0.1; done
  printf "set application_name='%s';\nbegin;\nset local role authenticated;\nset local app.uid='%s';\n%s\ncommit;\n" "$n" "$3" "$4" \
    | $PSQL -v ON_ERROR_STOP=0 > "$TMP/b.out" 2>&1 & local pb=$!
  RW=no
  for i in $(seq 1 30); do
    [ "$(su "select count(*) from pg_stat_activity where application_name='$n' and wait_event_type='Lock'")" = 1 ] && { RW=waited; break; }; sleep 0.1; done
  touch "$TMP/go"; wait $pa $pb
  # A must really have committed its act: an error in A would make B's answer prove nothing.
  { [ "$RA" = ready ] && ! grep -q 'ERROR' "$TMP/a.out"; } || RW="first session failed: $(grep -m1 ERROR "$TMP/a.out")"
  RB=$(tr -d '\r' < "$TMP/b.out" | sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(BEGIN|COMMIT|ROLLBACK|SET|$)' | head -1); }
OPEN_UNDER_CLOSED="select (select count(*) from agency_candidate_offers o join agency_partner_request_shares s on s.id=o.partner_share_id join agency_partnerships p on p.id=s.partnership_id join agency_client_request_shares cs on cs.id=s.client_share_id join agency_client_connections c on c.id=cs.connection_id where o.status='offered' and (s.status<>'active' or p.status<>'active' or cs.status<>'active' or c.status<>'active'))||'/'||(select count(*) from agency_partner_candidate_proposals pr join agency_partner_request_shares s on s.id=pr.partner_share_id where pr.status='proposed' and s.status<>'active')||'/'||(select count(*) from agency_partner_request_shares s join agency_partnerships p on p.id=s.partnership_id where s.status='active' and p.status<>'active')"
awk '/^create or replace function public.revoke_agency_client_connection_v1/{p=1} p{print} p&&/^\$(function)?\$;/{exit}' \
  "$REPO/supabase/migrations/20260901052300_agency_disclosure_revocation_v1.sql" > "$TMP/revoke.sql"
[ -s "$TMP/revoke.sql" ] || { echo "could not cut revoke_agency_client_connection_v1"; exit 1; }
# The columns the real tables have and the small prelude does not.
su "alter table agency_client_connections add column if not exists revoked_by uuid, add column if not exists revoked_at timestamptz; alter table agency_client_request_shares add column if not exists revoked_by uuid, add column if not exists revoked_at timestamptz; alter table agency_candidate_offers add column if not exists updated_at timestamptz" >/dev/null
run_file "$TMP/revoke.sql"
fresh() { # a live partnership, pass and proposal: RP RS RR
  RP=$(as $L - "select invite_agency_partner_v1('$LC', '$PE', 20);")
  as $P $PE "select accept_agency_partnership_v1('$RP', '$PC');" >/dev/null
  RS=$(as $L - "select share_request_with_partner_v1('$RP', '$SH');")
  RR=$(as $P - "select propose_partner_candidate_v1('$RS', '$WP2');"); }
stop() { as $L - "select end_agency_partnership_v1('$RP');" >/dev/null; }

fresh; race $L "select forward_partner_candidate_v1('$RR', null);" $L "select unshare_request_with_partner_v1('$RS');"
check "forward first, unshare waits and withdraws the new offer" "waited/$RS/0/0/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED")"; stop
fresh; race $L "select unshare_request_with_partner_v1('$RS');" $L "select forward_partner_candidate_v1('$RR', null);"
check "unshare first, forward waits and is refused" "waited/proposal_not_open/0/0/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED")"; stop
fresh; race $L "select forward_partner_candidate_v1('$RR', null);" $P "select end_agency_partnership_v1('$RP');"
check "forward first, the partner's end waits and withdraws the new offer" "waited/$RP/0/0/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED")"
fresh; race $P "select end_agency_partnership_v1('$RP');" $L "select forward_partner_candidate_v1('$RR', null);"
check "end first, forward waits and is refused" "waited/proposal_not_open/0/0/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED")"
fresh; race $P "select propose_partner_candidate_v1('$RS', '$WP1');" $L "select unshare_request_with_partner_v1('$RS');"
check "propose first, unshare waits and closes the new proposal" "waited/$RS/0/0/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED")"
race $P "select end_agency_partnership_v1('$RP');" $L "select share_request_with_partner_v1('$RP', '$SH');"
check "end first, a new pass waits and is refused" "waited/partnership_not_active/0/0/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED")"
fresh; race $L "select unshare_request_with_partner_v1('$RS');" $P "select propose_partner_candidate_v1('$RS', '$WP1');"
check "unshare first, propose waits and is refused" "waited/share_not_active/0/0/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED")"
race $L "select share_request_with_partner_v1('$RP', '$SH');" $P "select end_agency_partnership_v1('$RP');"
check "a new pass first, end waits and revokes it" "waited/$RP/0/0/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED")"
fresh; race $L "select forward_partner_candidate_v1('$RR', null);" $EMP "select revoke_agency_client_connection_v1('$CONN');"
check "forward first, the client's own revoke waits and withdraws the new offer" "waited/revoked/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED" | cut -d/ -f1)"
su "update agency_client_connections set status='active' where id='$CONN'; update agency_client_request_shares set status='active' where id='$SH'" >/dev/null; stop
fresh; race $EMP "select revoke_agency_client_connection_v1('$CONN');" $L "select forward_partner_candidate_v1('$RR', null);"
check "the client's revoke first, forward waits and is refused" "waited/proposal_not_open/0" "$RW/$RB/$(su "$OPEN_UNDER_CLOSED" | cut -d/ -f1)"
su "update agency_client_connections set status='active' where id='$CONN'; update agency_client_request_shares set status='active' where id='$SH'" >/dev/null; stop

# Proposing again and ending the agency connection at the same moment: one of them waits for the other.
OR=30000000-0000-4000-8000-0000000000f9; NOWT=$(su "select id from agency_placement_terms where company_id='$LC' and retired_at is null")
su "insert into agency_candidate_offers (id,connection_id,request_share_id,agency_company_id,client_company_id,request_id,worker_id) values ('$OR','$CONN','$SH','$LC','$EC','$REQ','$WP2')" >/dev/null
as $EMP - "select respond_agency_candidate_offer_v2('$OR', 'accepted', 'QA race', '$NOWT');" >/dev/null
BR=$(su "select booking_id from agency_candidate_offers where id='$OR'")
su "update booking_requests set status='withdrawn' where id='$BR'" >/dev/null
# An own offer crossing the end of the connection: nothing open is left behind, in either order, and the
# two never wait for each other (both lock the connection first, then the share).
ONWL="select submit_agency_candidate_offer_v1('$SH', '$WL');"
LEFTWL="select count(*) from agency_candidate_offers where worker_id='$WL' and status='offered'"
race $EMP "select revoke_agency_client_connection_v1('$CONN');" $L "$ONWL"
check "connection ended first, the own offer waits and is refused" "waited/share_not_active/0" "$RW/$RB/$(su "$LEFTWL")"
su "update agency_client_connections set status='active', revoked_at=null where id='$CONN'; update agency_client_request_shares set status='active', revoked_at=null where id='$SH'" >/dev/null
race $L "$ONWL" $EMP "select revoke_agency_client_connection_v1('$CONN');"
check "own offer first, ending the connection waits and withdraws it" "waited/0" "$RW/$(su "$LEFTWL")"
su "update agency_client_connections set status='active', revoked_at=null where id='$CONN'; update agency_client_request_shares set status='active', revoked_at=null where id='$SH'" >/dev/null
race $EMP "select revoke_agency_client_connection_v1('$CONN');" $EMP "select repropose_agency_booking_v1('$BR',null,null,null,null,null);"
check "the connection ends first: proposing again waits and is refused" "waited/worker_not_reachable/withdrawn" "$RW/$RB/$(su "select status from booking_requests where id='$BR'")"
su "update agency_client_connections set status='active' where id='$CONN'; update agency_client_request_shares set status='active' where id='$SH'" >/dev/null
race $EMP "select repropose_agency_booking_v1('$BR',null,null,null,null,null);" $L "select revoke_agency_client_connection_v1('$CONN');"
check "proposing again first: the end of the connection waits" "waited/revoked/proposed" "$RW/$RB/$(su "select status from booking_requests where id='$BR'")"
su "update agency_client_connections set status='active' where id='$CONN'; update agency_client_request_shares set status='active' where id='$SH'" >/dev/null
# Two offers on one old booking of unclear source, with a hire behind it: no agency is owed for it.
su "insert into company_worker_engagements (source_booking_id) values ('$BR'); update booking_requests set agency_offer_id=null, status='expired' where id='$BR'" >/dev/null
check "a hire of unclear source remains unattributed with no amount or date" "unresolved/-/-" \
  "$(as $L - "select placement_status||'/'||coalesce(amount::text,'-')||'/'||coalesce(placed_at::text,'-') from list_agency_commissions_v1() where offer_id='$OR';")"
su "delete from company_worker_engagements where source_booking_id='$BR'; delete from booking_request_events where booking_request_id='$BR'; delete from agency_candidate_offers where id='$OR'; delete from booking_requests where id='$BR'" >/dev/null

# Nine open proposals; two sessions propose to two people at once: the budget of ten holds.
su "insert into proof_reach values ('$EMP','$WP1'),('$EMP','$WP2');
update booking_requests set status='expired' where owner_id='$EMP' and status='proposed';
set session_replication_role=replica; insert into booking_requests (owner_id,request_id,worker_id,status,note,created_at) select '$EMP', gen_random_uuid(), '$WN', 'proposed', 'QA budget', now() - interval '2 days' from generate_series(1,9)" >/dev/null
BUDGETREQ=20000000-0000-4000-8000-0000000000f1
su "insert into customer_requests (id,title,country,profile_id) values ('$BUDGETREQ','QA-SYNTHETIC budget','LT','$EMP')" >/dev/null
race $EMP "select propose_booking_request_v3('$BUDGETREQ','$WP1',$D7);" $EMP "select propose_booking_request_v3('$BUDGETREQ','$WP2',$D7);"
check "two proposals at once cannot pass the budget of ten together" "waited/Too many open booking proposals/10" \
  "$RW/$RB/$(su "select count(*) from booking_requests where owner_id='$EMP' and status='proposed'")"
su "delete from booking_request_events where booking_request_id in (select id from booking_requests where request_id='$BUDGETREQ'); delete from booking_requests where note='QA budget' or request_id='$BUDGETREQ'; delete from customer_requests where id='$BUDGETREQ'; delete from proof_reach" >/dev/null

# One principal governs both agencies. The 501 newer rows all belong to B; A's oldest
# currency is outside its own 500-row display. Roll back every synthetic fixture together.
check "commission ledger scopes before the display cap, totals all currencies, and rejects other owners" "t" \
  "$($PSQL -v ON_ERROR_STOP=1 -v caller="$L" -v outsider="$X" -v client="$EC" -v req="$REQ" -v worker="$WL" \
            -v a=91000000-0000-4000-8000-000000000001 -v b=91000000-0000-4000-8000-000000000002 <<'LEDGER'
begin;
insert into companies(id, profile_id, company_type) values
  (:'a', :'caller', 'staffing_agency'), (:'b', :'caller', 'staffing_agency');
insert into agency_placement_terms(company_id, currency, fee_amount, condition_text, condition_language, retired_at) values
  (:'a','EUR',10,'QA','en',null), (:'a','SEK',1.23,'QA','en',now()), (:'b','USD',7,'QA','en',null);
create temp table ledger_fixture on commit drop as
  select t.id as term, t.company_id, gen_random_uuid() as offer, gen_random_uuid() as booking,
    case t.currency when 'SEK' then '2160-01-01'::timestamptz when 'EUR' then '2161-01-01'::timestamptz
      else '2162-01-01'::timestamptz end as accepted_at
    from agency_placement_terms t
    cross join lateral generate_series(1,case when t.currency='SEK' then 1 else 501 end) n
   where t.company_id in (:'a', :'b');
insert into agency_candidate_offers(id,agency_company_id,client_company_id,request_id,worker_id,status,
                                   accepted_placement_term_id,placement_term_accepted_at)
  select offer,company_id,:'client',:'req',:'worker','accepted',term,accepted_at from ledger_fixture;
insert into booking_requests(id,request_id,worker_id,status,agency_origin,agency_offer_id)
  select booking,:'req',:'worker','accepted',true,offer from ledger_fixture;
update agency_candidate_offers o set booking_id=f.booking from ledger_fixture f where o.id=f.offer;
insert into company_worker_engagements(source_booking_id) select booking from ledger_fixture;
set local role authenticated;
set local app.uid = :'caller';
with ledger as (select agency_commission_ledger_v1(:'a') as a, agency_commission_ledger_v1(:'b') as b)
select jsonb_array_length(a->'commissions') = 500 and jsonb_array_length(b->'commissions') = 500
   and not exists (select 1 from jsonb_array_elements(a->'commissions') x
                    where x->>'agency_company_id' <> :'a' or x->>'currency' <> 'EUR')
   and not exists (select 1 from jsonb_array_elements(b->'commissions') x where x->>'agency_company_id' <> :'b')
   and a->'due' = '{"EUR":5010,"SEK":1.23}'::jsonb and b->'due' = '{"USD":3507}'::jsonb
   and (select count(*) filter (where agency_company_id=:'a')=500
               and count(*) filter (where agency_company_id=:'b')=500 from list_agency_commissions_v1())
   as owner_ok from ledger \gset
set local app.uid = :'outsider';
select :'owner_ok'::boolean and agency_commission_ledger_v1(:'a') = '{"commissions":[],"due":{}}'::jsonb
   and agency_commission_ledger_v1(null) = '{"commissions":[],"due":{}}'::jsonb
   and not has_function_privilege('authenticated','public.agency_commission_rows_v1(uuid)','EXECUTE');
rollback;
LEDGER
)"

echo "== 9. GRANTS ======================================================================"
for f in "invite_agency_partner_v1(uuid,text,numeric)" "accept_agency_partnership_v1(uuid,uuid)" \
         "decline_agency_partnership_v1(uuid)" "end_agency_partnership_v1(uuid)" \
         "share_request_with_partner_v1(uuid,uuid)" "unshare_request_with_partner_v1(uuid)" \
         "propose_partner_candidate_v1(uuid,uuid,text)" "forward_partner_candidate_v1(uuid,text)" \
         "return_partner_candidate_v1(uuid,text)" "withdraw_partner_candidate_v1(uuid)" \
         "respond_agency_candidate_offer_v2(uuid,text,text,uuid)" \
         "list_agency_partnerships_v1()" "list_partner_shared_requests_v1()" \
         "list_partner_candidate_proposals_v1()" "list_agency_commissions_v1()" "agency_commission_ledger_v1(uuid)" "agency_offers_of_workers_v1(uuid[])"; do
  check "anon cannot execute $f" "f/t" \
    "$(su "select has_function_privilege('anon','public.$f','execute')||'/'||has_function_privilege('authenticated','public.$f','execute')" | sed 's/true/t/g; s/false/f/g')"
done

check "the lock helper is internal: no signed-in caller, no anon" "f/f" \
  "$(su "select has_function_privilege('anon','public.lock_partner_chain_v1(uuid,uuid,uuid)','execute')||'/'||has_function_privilege('authenticated','public.lock_partner_chain_v1(uuid,uuid,uuid)','execute')" | sed 's/true/t/g; s/false/f/g')"
check "R2 P2-1: a signed-in caller can no longer call v1 directly" "f" \
  "$(su "select has_function_privilege('authenticated','public.respond_agency_candidate_offer_v1(uuid,text,text)','execute')" | sed 's/true/t/g; s/false/f/g')"
checkre "R2 P2-1: a direct v1 call on the term-carrying partner offer is refused" "permission denied" \
  "$(as $EMP - "select respond_agency_candidate_offer_v1('$OP', 'declined', null);")"

echo "== 10. ROLLBACK =================================================================="
NPART=$(su "select count(*) from agency_partnerships")
checkre "the rollback refuses while partnerships exist" "ROLLBACK REFUSED" \
  "$($PSQL -v ON_ERROR_STOP=1 -f "$DOWN" 2>&1 | tr -d '\r' | grep -m1 'REFUSED')"
check "a refused rollback changed nothing" "$NPART" "$(su "select count(*) from agency_partnerships")"
$PSQL -v ON_ERROR_STOP=1 >/dev/null <<SQL
delete from company_worker_engagements; update agency_candidate_offers set partner_share_id = null, partner_share_percent = null;
delete from agency_partner_candidate_proposals; delete from agency_partner_request_shares; delete from agency_partnerships;
SQL
# A source row can disappear through an agency cascade while its booking survives.
su "delete from agency_candidate_offers where id='$OD'" >/dev/null
check "erasing the source offer keeps the declined worker's identity withheld" "0/declined" \
  "$(as $EMP - "select (select count(worker_id) from booking_requests where id='$BKD')||'/'||(select status from booking_register_v1 where id='$BKD');")"
checkre "rollback refuses to lose an orphan booking's agency origin" "ROLLBACK REFUSED" \
  "$($PSQL -v ON_ERROR_STOP=1 -f "$DOWN" 2>&1 | tr -d '\r' | grep -m1 'REFUSED')"
su "delete from booking_requests where id='$BKD'" >/dev/null
checkre "rollback refuses while an agency booking was proposed again from its exact offer" "proposed again" \
  "$($PSQL -v ON_ERROR_STOP=1 -f "$DOWN" 2>&1 | tr -d '\r' | grep -m1 'REFUSED')"
su "delete from booking_request_events e using booking_requests b where b.id=e.booking_request_id and b.agency_origin and e.event_type='proposed'" >/dev/null
run_file "$DOWN"
check "the rollback leaves one proposal door, open to signed-in callers" "1/0/0/t" \
  "$(su "select (select count(*) from pg_proc where proname='propose_booking_request_v3')||'/'||(select count(*) from pg_proc where proname='propose_booking_for_pair_v1' or (proname='propose_booking_request' and pronargs=8))||'/'||(select count(*) from pg_proc where proname='repropose_agency_booking_v1')||'/'||case when has_function_privilege('authenticated','public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)','execute') then 't' else 'f' end")"
check "and the client's answer calls it again" "ea11f3ef475618bb8d4b96732b61f800" \
  "$(su "select md5(pg_get_functiondef('public.respond_agency_candidate_offer_v1(uuid,text,text)'::regprocedure))")"
check "the rollback removes the booking view, employer function and restrictive policy" "0/0/0" \
  "$(su "select (to_regclass('public.booking_register_v1') is not null)::int||'/'||(to_regprocedure('public.employer_booking_cards_v1(uuid)') is not null)::int||'/'||count(*) from pg_policies where policyname='booking_agency_identity_select';")"
check "the rollback restores the original raw employer read" "$WP1" \
  "$(as $EMP - "select worker_id from booking_requests where id='$BK';")"
check "the rollback drops the three tables and the column" "0/0/0/0" \
  "$(su "select (to_regclass('public.agency_partnerships') is not null)::int||'/'||(to_regclass('public.agency_partner_request_shares') is not null)::int||'/'||(to_regclass('public.agency_partner_candidate_proposals') is not null)::int||'/'||count(*) from information_schema.columns where table_name='agency_candidate_offers' and column_name='partner_share_id'")"
check "the rollback restores 20261210120000's v2 (no partner rule)" "0" \
  "$(su "select count(*) from pg_proc where proname='respond_agency_candidate_offer_v2' and prosrc like '%partner_share%'")"
check "the restored v2 is still executable by signed-in callers only" "f/t" \
  "$(su "select has_function_privilege('anon','public.respond_agency_candidate_offer_v2(uuid,text,text,uuid)','execute')||'/'||has_function_privilege('authenticated','public.respond_agency_candidate_offer_v2(uuid,text,text,uuid)','execute')" | sed 's/true/t/g; s/false/f/g')"
check "the rollback restores the term policy without the offering-agency arm" "0" \
  "$(su "select count(*) from pg_policies where policyname='agency_placement_terms_select' and qual like '%agency_company_id%'")"
check "rolling back only 20261210121000 keeps 20261210120000's revoke of v1 (signed-in callers still use v2)" "f" \
  "$(su "select has_function_privilege('authenticated','public.respond_agency_candidate_offer_v1(uuid,text,text)','execute')" | sed 's/true/t/g; s/false/f/g')"
check "the rollback restores the full read grant" "t" \
  "$(su "select has_column_privilege('authenticated','public.agency_candidate_offers','created_by','select')" | sed 's/true/t/g; s/false/f/g')"
check "main's own agency functions and offer read policy were never touched" "0/0" \
  "$(su "select (select count(*) from pg_proc where proname in ('list_agency_offer_progress_v1','list_agency_placements_v1','withdraw_agency_candidate_offer_v1','submit_agency_candidate_offer_v1') and (prosrc like '%agency_offer_owner_v1%' or prosrc like '%already_offered%'))||'/'||(select count(*) from pg_policies where policyname='agency_candidate_offers_select' and qual like '%partner_share_id%')")"
check "the rollback leaves no new function behind" "0" \
  "$(su "select count(*) from pg_proc where proname in ('invite_agency_partner_v1','list_agency_commissions_v1','agency_commission_ledger_v1','agency_commission_rows_v1','propose_partner_candidate_v1','forward_partner_candidate_v1','list_partner_candidate_proposals_v1','agency_offer_owner_v1','lock_partner_chain_v1','agency_offers_of_workers_v1')")"
run_file "$MIG"
check "the migration re-applies after the rollback" "1" "$(su "select (to_regclass('public.agency_partnerships') is not null)::int")"

echo "=============================================================================="
echo " RESULT: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
