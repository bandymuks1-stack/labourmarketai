#!/usr/bin/env bash
# ============================================================================
# CONVERSATION COUNTERPART PROFESSIONAL VIEW v1 — REAL PostgreSQL proof (#3991).
#
# Applies the real 20261021095500 (worker_skill_confirmations_standing_v1) on a
# stand-in schema, records its exact definition, ACL, comment and answers, then
# applies 20261207120000 and proves:
#   1. it applies and re-applies;
#   2. the shared helper has no EXECUTE for anon / authenticated / service_role;
#   3. worker_skill_confirmations_standing_v1 answers EXACTLY as before for
#      every caller (gate kept: can_view_worker is not widened);
#   4. the conversation view gives each skill its STANDING state
#      (standing / withdrawn / self_confirmed / null), never the raw flag,
#      only to the request's recipient, and no contact field;
#   5. the rollback restores worker_skills_confirmations_standing_v1 byte for
#      byte (definition, ACL, comment), removes both new functions, and the
#      migration + rollback pair can run twice.
#
# Usage:
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 54371 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=54371 bash scripts/db-proof/conversation-counterpart-professional-view-v1.sh
# Never point this at production or a shared local Supabase stack. It DROPs schema public.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
LFD="$(mktemp -d)"
tr -d '\r' < "$REPO/supabase/migrations/20261021095500_worker_skill_confirmation_standing_v1.sql" > "$LFD/standing.sql"
tr -d '\r' < "$REPO/supabase/migrations/20261207120000_conversation_counterpart_professional_view_v1.sql" > "$LFD/mig.sql"
tr -d '\r' < "$REPO/supabase/rollbacks/20261207120000_conversation_counterpart_professional_view_v1.down.sql" > "$LFD/rb.sql"
tr -d '\r' < "$HERE/conversation-counterpart-professional-view-v1.prelude.sql" > "$LFD/prelude.sql"

PGPROOF_HOST=${PGPROOF_HOST:-127.0.0.1}
PGPROOF_PORT=${PGPROOF_PORT:-54371}
case "$PGPROOF_HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $PGPROOF_HOST"; exit 2;; esac
PSQL="psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d postgres -tA -q"

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; pass=$((pass+1)); else echo "  FAIL  $1 (expected [$2], got [$3])"; fail=$((fail+1)); fi; }
has() { if printf '%s' "$3" | grep -qE "$2"; then echo "  PASS  $1"; pass=$((pass+1)); else echo "  FAIL  $1 (wanted /$2/, got [$3])"; fail=$((fail+1)); fi; }
q() { $PSQL -c "$1" 2>&1 | tr -d '\r'; }
as() { local who="$1"; shift
  local pre="set role authenticated; set request.jwt.claim.sub='$who';"
  [ "$who" = "anon" ] && pre="set role anon;"
  [ "$who" = "service_role" ] && pre="set role service_role; set request.jwt.claim.sub='';"
  printf '%s\n' "$pre $*" | $PSQL -f - 2>&1 | tr -d '\r' | sed 's/^psql:<stdin>:[0-9]*: //'; }

echo "Rebuilding a clean proof database ..."
$PSQL -c "drop schema if exists public cascade; create schema public; drop schema if exists auth cascade;" >/dev/null 2>&1
$PSQL -v ON_ERROR_STOP=1 -f "$LFD/prelude.sql" >/dev/null || { echo "prelude FAILED"; exit 1; }
$PSQL -v ON_ERROR_STOP=1 -f "$LFD/standing.sql" >/dev/null || { echo "20261021095500 FAILED"; exit 1; }

# ── fixture ──────────────────────────────────────────────────────────────
PW=a0000000-0000-4000-8000-000000000001   # the worker who expressed interest (INITIATOR)
PC=a0000000-0000-4000-8000-000000000002   # the company owner who owns the need (RECIPIENT)
PS=a0000000-0000-4000-8000-000000000003   # a stranger company owner
PM=a0000000-0000-4000-8000-000000000004   # a manager who confirmed work (has can_view_worker)
W=b0000000-0000-4000-8000-000000000001
ORG=c0000000-0000-4000-8000-000000000001
R=d0000000-0000-4000-8000-000000000001
CONV=e0000000-0000-4000-8000-000000000001
S1=f0000000-0000-4000-8000-000000000001; S2=f0000000-0000-4000-8000-000000000002
S3=f0000000-0000-4000-8000-000000000003; S4=f0000000-0000-4000-8000-000000000004
S5=f0000000-0000-4000-8000-000000000005
E1=90000000-0000-4000-8000-000000000001; E2=90000000-0000-4000-8000-000000000002
E3=90000000-0000-4000-8000-000000000003
$PSQL -v ON_ERROR_STOP=1 >/dev/null <<SQL || { echo "fixture FAILED"; exit 1; }
insert into public.organizations values ('$ORG','$PC','Need Co',null,'company','LT',null,null,'co@example.test','+37000000000','https://x.test','REG-1');
insert into public.workers values ('$W','$PW','Jonas','Tiler','LT','available','2027-01-01','w@example.test','+37011111111');
insert into public.viewer_grants values ('$PM','$W');
insert into public.customer_requests values ('$R','$PC','$ORG');
insert into public.demand_interest_signals values ('$R','$W','active');
insert into public.conversations values ('$CONV','direct','demand_interest','$R');
insert into public.conversation_participants values ('$CONV','$PW',null),('$CONV','$PC',null);
insert into public.skills values ('$S1','tiling'),('$S2','plastering'),('$S3','grouting'),('$S4','painting'),('$S5','screeding');
-- S1 manager-confirmed, the approved entry E1 is linked to it      -> standing
-- S2 manager-confirmed, its entry E2 was later rejected              -> withdrawn
-- S3 flagged by the person themselves, no later approval              -> self_confirmed
-- S4 never confirmed                                                  -> null
-- S5 flagged by the person, an independent approval AFTER the flag    -> standing
insert into public.worker_skills values
  ('$W','$S1',true,'$PM',now()-interval '30 days','manager_confirmed'),
  ('$W','$S2',true,'$PM',now()-interval '30 days','manager_confirmed'),
  ('$W','$S3',true,'$PW',now()-interval '30 days','self'),
  ('$W','$S4',false,null,null,'self'),
  ('$W','$S5',true,'$PW',now()-interval '30 days','self');
insert into public.journal_entries values ('$E1','$W',null,null,null),('$E2','$W',null,null,null),('$E3','$W',null,null,null);
insert into public.journal_entry_skills values ('$E1','$S1'),('$E2','$S2'),('$E3','$S5');
insert into public.journal_entry_confirmations (entry_id, confirmer_id, confirmation_scope, created_at) values
  ('$E1','$PM','{"decision":"approved"}', now()-interval '20 days'),
  ('$E2','$PM','{"decision":"approved"}', now()-interval '20 days'),
  ('$E2','$PM','{"decision":"rejected"}', now()-interval '10 days'),
  ('$E3','$PM','{"decision":"approved"}', now()-interval '5 days');
insert into public.worker_documents values ('$W','a1','verified','2027-01-01','ready','x/y.pdf');
SQL

STD_SIG="public.worker_skill_confirmations_standing_v1(uuid[])"
snapshot() { q "select md5(pg_get_functiondef('$STD_SIG'::regprocedure))||'|'||coalesce(array_to_string(p.proacl,','),'')||'|'||md5(coalesce(obj_description(p.oid,'pg_proc'),'')) from pg_proc p where p.oid='$STD_SIG'::regprocedure;"; }
answers() { for who in $PM $PW $PC $PS; do printf '%s=' "$who"; as $who "select coalesce(string_agg(skill_id||':'||state, ',' order by skill_id),'-') from public.worker_skill_confirmations_standing_v1(array['$W']::uuid[]);"; done; }
BEFORE_DEF=$(snapshot); BEFORE_ANS=$(answers)
BEFORE_SRC=$(q "select pg_get_functiondef('$STD_SIG'::regprocedure);")

echo; echo "== PROOF 1 — the migration applies, and re-applies"
if $PSQL -v ON_ERROR_STOP=1 -f "$LFD/mig.sql" >/dev/null 2>"$LFD/err"; then echo "  PASS  migration applies"; pass=$((pass+1)); else echo "  FAIL  migration: $(cat "$LFD/err")"; fail=$((fail+1)); fi
if $PSQL -v ON_ERROR_STOP=1 -f "$LFD/mig.sql" >/dev/null 2>&1; then echo "  PASS  migration re-applies"; pass=$((pass+1)); else echo "  FAIL  migration is not re-runnable"; fail=$((fail+1)); fi

echo; echo "== PROOF 2 — the shared helper is internal: nobody but the owner may execute it"
H="public.worker_skill_confirmation_states_internal_v1(uuid[])"
check "EXECUTE on the helper: anon|authenticated|service_role|public" "f|f|f|f" \
  "$(q "select has_function_privilege('anon','$H','execute')||'|'||has_function_privilege('authenticated','$H','execute')||'|'||has_function_privilege('service_role','$H','execute')||'|'||exists(select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid='$H'::regprocedure and a.grantee=0);" | sed 's/true/t/g; s/false/f/g')"
has "a signed-in user calling the helper directly is refused" 'permission denied' "$(as $PC "select * from public.worker_skill_confirmation_states_internal_v1(array['$W']::uuid[]);")"
has "anon calling the helper directly is refused" 'permission denied' "$(as anon "select * from public.worker_skill_confirmation_states_internal_v1(array['$W']::uuid[]);")"
check "the helper is SECURITY INVOKER" "f" "$(q "select prosecdef from pg_proc where oid='$H'::regprocedure;")"
check "view EXECUTE: anon f, authenticated t" "f|t" \
  "$(q "select has_function_privilege('anon','public.conversation_counterpart_professional_view_v1(uuid)','execute')||'|'||has_function_privilege('authenticated','public.conversation_counterpart_professional_view_v1(uuid)','execute');" | sed 's/true/t/g; s/false/f/g')"

echo; echo "== PROOF 3 — worker_skill_confirmations_standing_v1 answers exactly as before (gate kept)"
AFTER_ANS=$(answers)
check "every caller gets the same rows as under 20261021095500" "$BEFORE_ANS" "$AFTER_ANS"
check "the manager with can_view_worker: S1 standing, S2 withdrawn, S3 self_confirmed, S5 standing" \
  "$S1:standing,$S2:withdrawn,$S3:self_confirmed,$S5:standing" \
  "$(as $PM "select string_agg(skill_id||':'||state, ',' order by skill_id) from public.worker_skill_confirmations_standing_v1(array['$W']::uuid[]);")"
check "the request recipient WITHOUT can_view_worker still gets nothing here (not widened)" "-" \
  "$(as $PC "select coalesce(string_agg(skill_id||':'||state, ','),'-') from public.worker_skill_confirmations_standing_v1(array['$W']::uuid[]);")"
has "a signed-in role with no user id is still refused" 'Not authenticated' "$(as "" "select * from public.worker_skill_confirmations_standing_v1(array['$W']::uuid[]);")"
check "grants and comment unchanged (create or replace)" "$(echo "$BEFORE_DEF" | cut -d'|' -f2-)" "$(snapshot | cut -d'|' -f2-)"

echo; echo "== PROOF 4 — the conversation view: standing state per skill, recipient only, no contact data"
V=$(as $PC "select public.conversation_counterpart_professional_view_v1('$CONV')::text;")
check "recipient: skills with their standing state, the never-confirmed one null" \
  "grouting:self_confirmed,painting:null,plastering:withdrawn,screeding:standing,tiling:standing" \
  "$(as $PC "select string_agg((s->>'slug')||':'||coalesce(s->>'confirmation','null'), ',' order by s->>'slug') from jsonb_array_elements(public.conversation_counterpart_professional_view_v1('$CONV')->'person'->'skills') s;")"
check "standing skills are listed first" "screeding,tiling" \
  "$(as $PC "select string_agg(s->>'slug', ',' order by n) from jsonb_array_elements(public.conversation_counterpart_professional_view_v1('$CONV')->'person'->'skills') with ordinality x(s,n) where n <= 2;")"
check "no raw 'verified' key on a skill" "0" \
  "$(as $PC "select count(*) from jsonb_array_elements(public.conversation_counterpart_professional_view_v1('$CONV')->'person'->'skills') s where s ? 'verified';")"
check "DATE columns travel as plain dates" "2027-01-01|2027-01-01" \
  "$(as $PC "select (v->'person'->>'available_from')||'|'||(v->'person'->'documents'->0->>'valid_until') from (select public.conversation_counterpart_professional_view_v1('$CONV') v) x;")"
check "no full-page id without can_view_worker" "null" "$(as $PC "select coalesce(public.conversation_counterpart_professional_view_v1('$CONV')->'person'->>'full_profile_worker_id','null');")"
if printf '%s' "$V" | grep -qE 'example\.test|\+370|x/y\.pdf|REG-1|"(email|phone|website|file_path|registration_code)"'; then
  echo "  FAIL  contact data in the answer: $V"; fail=$((fail+1)); else echo "  PASS  no contact field or value in the answer"; pass=$((pass+1)); fi
check "the initiator (worker) gets nothing" "NULL" "$(as $PW "select coalesce(public.conversation_counterpart_professional_view_v1('$CONV')::text,'NULL');")"
check "a stranger gets nothing" "NULL" "$(as $PS "select coalesce(public.conversation_counterpart_professional_view_v1('$CONV')::text,'NULL');")"
has "anon is refused" 'permission denied' "$(as anon "select public.conversation_counterpart_professional_view_v1('$CONV');")"
$PSQL -c "update public.demand_interest_signals set status='withdrawn';" >/dev/null
check "a withdrawn interest opens nothing" "NULL" "$(as $PC "select coalesce(public.conversation_counterpart_professional_view_v1('$CONV')::text,'NULL');")"
$PSQL -c "update public.demand_interest_signals set status='active';" >/dev/null

echo; echo "== PROOF 5 — the rollback restores 20261021095500 byte for byte"
rollback_and_check() {
  if $PSQL -v ON_ERROR_STOP=1 -f "$LFD/rb.sql" >/dev/null 2>"$LFD/err"; then echo "  PASS  rollback applies ($1)"; pass=$((pass+1)); else echo "  FAIL  rollback ($1): $(cat "$LFD/err")"; fail=$((fail+1)); fi
  check "definition md5 + ACL + comment identical to 20261021095500 ($1)" "$BEFORE_DEF" "$(snapshot)"
  check "pg_get_functiondef text identical ($1)" "$BEFORE_SRC" "$(q "select pg_get_functiondef('$STD_SIG'::regprocedure);")"
  check "answers identical ($1)" "$BEFORE_ANS" "$(answers)"
  check "view and helper are gone ($1)" "0" "$(q "select count(*) from pg_proc where proname in ('conversation_counterpart_professional_view_v1','worker_skill_confirmation_states_internal_v1');")"
}
rollback_and_check "first"
$PSQL -v ON_ERROR_STOP=1 -f "$LFD/mig.sql" >/dev/null 2>&1 && { echo "  PASS  migration re-applies after rollback"; pass=$((pass+1)); } || { echo "  FAIL  re-apply after rollback"; fail=$((fail+1)); }
rollback_and_check "second"

rm -rf "$LFD"
echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
