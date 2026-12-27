#!/usr/bin/env bash
# ============================================================================
# service-request-outcome-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Replays the repository's WHOLE migration chain up to 20261224110000, so the
# request functions, the policies, the experience records and the erasure
# executor are the real ones, then proves the migration and its rollback. Only
# pg_cron (not installed here) may fail in the chain. SYNTHETIC ids only.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 54392 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=54392 bash scripts/db-proof/service-request-outcome-v1.sh
#
# Uses databases `sro_base` and `sro1` (dropped and rebuilt; PGPROOF_KEEP_BASE=1
# keeps the replayed base). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8 PGOPTIONS="--client-min-messages=warning"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261224110000_service_request_outcome_v1
UP="$REPO/supabase/migrations/$NAME.sql"; DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-54392}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
db() { psql -X -h "$HOST" -p "$PORT" -U "$1" -d "$2" -tA -q "${@:3}"; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
db postgres postgres -c "select 1" >/dev/null 2>&1 || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-92s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-92s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
clean() { sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(SET|CONTEXT|$)' | head -1; }
su() { printf '%s\n' "$1" | db postgres sro1 -f - 2>&1 | clean; }
as() { local who="$1" pre="set role authenticated; set request.jwt.claim.sub = '$1';"   # an API request
       [ "$who" = anon ] && pre="set role anon;"
       printf '%s\n%s\n' "$pre" "$2" | db authenticator sro1 -f - 2>&1 | clean; }
refused() { grep -qiE "$1" <<< "$2" && echo REFUSED || echo "ALLOWED: $2"; }
code() { printf '%s\n' '\set VERBOSITY sqlstate' "set role authenticated; set request.jwt.claim.sub = '$1';" "$2" | db authenticator sro1 -f - 2>&1 | clean; }

echo "== the real migration chain ===================================================="
if [ "${PGPROOF_KEEP_BASE:-}" != 1 ] || ! db postgres sro_base -c "select 1" >/dev/null 2>&1; then
  db postgres postgres -c "drop database if exists sro_base" -c "create database sro_base" || exit 1
  db postgres postgres -c "alter database sro_base set search_path = public, extensions" || exit 1
  db postgres sro_base -v ON_ERROR_STOP=1 -f "$HERE/team-roles-project-role-v1.prelude.sql" >/dev/null 2>"$TMP/e" || { cat "$TMP/e"; exit 1; }
  ran=0; bad=""
  for f in "$REPO"/supabase/migrations/*.sql; do
    [[ "$(basename "$f")" < "$NAME" ]] || continue
    ran=$((ran+1))
    db postgres sro_base -1 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$TMP/e" || {
      grep -q 'extension "pg_cron" is not available' "$TMP/e" || { bad="$bad $(basename "$f")"; grep -m1 ERROR "$TMP/e"; }; }
  done
  check "every migration before this one applies ($ran files; pg_cron alone excused)" "" "$bad"
fi
fresh() { db postgres postgres -c "drop database if exists sro1" -c "create database sro1 template sro_base" -c "alter database sro1 set search_path = public, extensions" || exit 1; }
fresh

p() { echo "a0000000-0000-4000-8000-00000000000$1"; }
PROV=$(p 1); BUY=$(p 2); OUT=$(p 3); BUY2=$(p 4); PROV2=$(p 5); BUY3=$(p 6)
seed() { printf '%s\n' "$1" | db postgres sro1 -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$TMP/e" || { echo "SEED FAILED"; cat "$TMP/e"; exit 1; }; }
o() { echo "b0000000-0000-4000-8000-00000000000$1"; }
people() {
  seed "insert into auth.users (id, email, email_confirmed_at) select ('a0000000-0000-4000-8000-00000000000'||n)::uuid, 'person'||n||'@example.invalid', now() from generate_series(1,6) n;"
  seed "insert into public.profiles (id) select id from auth.users on conflict do nothing; update public.profiles set full_name = 'Person '||right(id::text,1), active_role = null where id::text like 'a0000000%';"
  seed "insert into public.service_offerings (id, provider_id, title, status) values ('$(o 1)','$PROV','Painting','active'), ('$(o 2)','$PROV2','Tiling','active');"; }
people

shape() { db postgres sro1 -c "select 'c', table_name, column_name, data_type, is_nullable from information_schema.columns where table_schema='public'
  union all select 'f', p.proname, md5(p.prosrc), p.prosecdef::text, coalesce(array_to_string(p.proacl,','),'') from pg_proc p where p.pronamespace='public'::regnamespace
  union all select 'p', polrelid::regclass::text, polname, pg_get_expr(polqual,polrelid), coalesce(pg_get_expr(polwithcheck,polrelid),'') from pg_policy
  union all select 'r', c.relname, c.relkind::text, coalesce(array_to_string(c.relacl,','),''), c.relrowsecurity::text from pg_class c where c.relnamespace='public'::regnamespace
  union all select 't', tgrelid::regclass::text, tgname, pg_get_triggerdef(oid), '' from pg_trigger where not tgisinternal
  union all select 'k', conrelid::regclass::text, conname, pg_get_constraintdef(oid), '' from pg_constraint where connamespace='public'::regnamespace
  union all select 'i', tablename, indexname, indexdef, '' from pg_indexes where schemaname='public'
  union all select 'g', table_name, column_name, treatment, coalesce(array_to_string(scrub_columns,','),'-') from public.privacy_erasure_registry_v3 order by 1,2,3,4,5"; }

# One request through the real functions: ask <buyer> <offering> [message]; answer <provider> <id> <decision> [note]
ask() { as "$1" "select public.request_service_offering('$(o "$2")', '${3:-Hello}')"; }
answer() { as "$1" "select public.respond_service_offering_request('$2', '$3', '${4:-}')"; }
go() { as "$1" "select public.record_service_request_outcome_v1('$2', '$3'${4:+, '$4'})"; }
row() { su "select concat_ws('|', $2) from public.service_offering_requests where id = '$1'"; }
OUTCOME="status, cancelled_by, buyer_cancel_reason, provider_cancel_reason, (cancelled_at is not null)::text, (buyer_completed_at is not null)::text, (provider_completed_at is not null)::text"
sees() { as "$1" "select count(*) from public.service_offering_requests"; }

R0=$(ask "$BUY" 1 'Before the migration'); answer "$PROV" "$R0" accepted 'Yes' >/dev/null
rows_before=$(su "select md5(string_agg(concat_ws('|', id, offering_id, provider_id, buyer_id, message, status, response_note, responded_at, created_at, updated_at), ',' order by id)) from public.service_offering_requests")
shape > "$TMP/before"

echo "== up =========================================================================="
db postgres sro1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "the migration applies over a table that already holds an accepted request" "" "$(grep -m1 ERROR "$TMP/e")"
shape > "$TMP/after"
check "of what existed, two rows of the erasure register and the two rules about the erased person changed" \
  "g|service_offering_requests|buyer_id g|service_offering_requests|provider_id i|service_offering_requests|service_offering_requests_one_open_idx k|service_offering_requests|service_offering_requests_not_self" \
  "$(grep -vxFf "$TMP/after" "$TMP/before" | cut -d'|' -f1-3 | paste -sd' ')"
grep -vxFf "$TMP/before" "$TMP/after" > "$TMP/new"
check "new: ten nullable columns, one function, no policy, no trigger, no table grant" "10 YES|1 record_service_request_outcome_v1|0" \
  "$(grep -c '^c|service_offering_requests|' "$TMP/new") $(grep '^c|' "$TMP/new" | cut -d'|' -f5 | sort -u | paste -sd,)|$(grep -c '^f|' "$TMP/new") $(grep '^f|' "$TMP/new" | cut -d'|' -f2)|$(grep -cE '^(p|t|r)\|' "$TMP/new")"
check "the existing row is unchanged and has no outcome" "$rows_before accepted|false|false|false" \
  "$(su "select md5(string_agg(concat_ws('|', id, offering_id, provider_id, buyer_id, message, status, response_note, responded_at, created_at, updated_at), ',' order by id)) from public.service_offering_requests") $(row "$R0" "$OUTCOME")"
check "the function runs as its owner with an empty search_path" "true search_path=\"\"" "$(su "select prosecdef::text||' '||array_to_string(proconfig, ',') from pg_proc where proname = 'record_service_request_outcome_v1'")"
check "signed-in people may call it; not signed in, no" "true false" \
  "$(su "select has_function_privilege('authenticated', oid, 'execute')::text||' '||has_function_privilege('anon', oid, 'execute')::text from pg_proc where proname = 'record_service_request_outcome_v1'")"
check "it raises one code only, and none that PostgREST repeats" "42501" "$(su "select string_agg(m[1], ',') from pg_proc, regexp_matches(prosrc, 'errcode = ''([^'']+)''', 'g') m where proname = 'record_service_request_outcome_v1'")"

echo "== before the acceptance, and a third person ==================================="
R1=$(ask "$BUY" 1 'My words')
for a in cancel complete report_problem; do check "nobody records '$a' on a request that waits for an answer" "not_accepted not_accepted" "$(go "$BUY" "$R1" $a x) $(go "$PROV" "$R1" $a x)"; done
check "the provider accepts it" "ok" "$(answer "$PROV" "$R1" accepted 'My answer')"
for a in cancel complete report_problem nonsense; do
  check "a stranger's '$a' gets the answer of an unknown id" "not_found|not_found" "$(go "$OUT" "$R1" $a x)|$(go "$OUT" 00000000-0000-4000-8000-0000000000ff $a x)"; done
check "without a person" "42501" "$(code '' "select public.record_service_request_outcome_v1('$R1','cancel')" | grep -o 42501)"
check "not signed in" "REFUSED" "$(refused 'permission denied for function' "$(as anon "select public.record_service_request_outcome_v1('$R1','cancel')")")"
check "a side cannot write the columns past the function" "REFUSED REFUSED" \
  "$(refused 'permission denied' "$(as "$BUY" "update public.service_offering_requests set provider_completed_at = now()")") $(refused 'permission denied' "$(as "$PROV" "update public.service_offering_requests set buyer_problem = 'x'")")"
check "a stranger reads nothing, not signed in nothing" "0 REFUSED" "$(sees "$OUT") $(refused 'permission denied' "$(sees anon)")"
check "none of it wrote anything" "accepted|false|false|false" "$(row "$R1" "$OUTCOME")"

echo "== the work is done ============================================================"
check "an unknown action" "bad_action bad_action" "$(go "$BUY" "$R1" nonsense) $(as "$BUY" "select public.record_service_request_outcome_v1('$R1', null)")"
check "the provider marks it: only their own mark" "ok accepted|false|false|true" "$(go "$PROV" "$R1" complete) $(row "$R1" "$OUTCOME")"
M1=$(row "$R1" "provider_completed_at, updated_at")
check "a repeated press is quiet and changes nothing" "ok $M1" "$(go "$PROV" "$R1" complete) $(row "$R1" "provider_completed_at, updated_at")"
check "who marked it cannot cancel" "already_completed" "$(go "$PROV" "$R1" cancel)"
check "the buyer marks it too; the status stays accepted" "ok accepted|false|true|true" "$(go "$BUY" "$R1" complete) $(row "$R1" "$OUTCOME")"
check "now neither can cancel" "already_completed already_completed" "$(go "$BUY" "$R1" cancel) $(go "$PROV" "$R1" cancel)"

echo "== a problem ==================================================================="
check "without words it is not recorded" "reason_required reason_required" "$(go "$BUY" "$R1" report_problem) $(go "$BUY" "$R1" report_problem '   ')"
check "the buyer reports one after the work was marked" "ok The wall is wet" "$(go "$BUY" "$R1" report_problem '  The wall is wet  ') $(row "$R1" buyer_problem)"
check "a second statement does not replace the first" "already_reported The wall is wet" "$(go "$BUY" "$R1" report_problem 'Other') $(row "$R1" buyer_problem)"
check "the provider states theirs beside it" "ok The wall is wet|It rained" "$(go "$PROV" "$R1" report_problem 'It rained') $(row "$R1" "buyer_problem, provider_problem")"
both_read="select concat_ws('|', status, buyer_problem, provider_problem, (buyer_completed_at is not null)::text) from public.service_offering_requests where id = '$R1'"
check "both sides read both statements" "accepted|The wall is wet|It rained|true accepted|The wall is wet|It rained|true" "$(as "$BUY" "$both_read") $(as "$PROV" "$both_read")"
check "words longer than the limit are cut, not refused" "ok 2000" "$(as "$BUY" "select public.record_service_request_outcome_v1('$R0', 'report_problem', repeat('x', 2500))") $(row "$R0" "char_length(buyer_problem)")"

echo "== a cancellation =============================================================="
R2=$(ask "$BUY2" 1); answer "$PROV" "$R2" accepted >/dev/null
check "the buyer cancels with a reason" "ok accepted|buyer|Plans changed|true|false|false" "$(go "$BUY2" "$R2" cancel 'Plans changed') $(row "$R2" "$OUTCOME")"
check "a cancelled order is neither cancelled again nor marked as done" "already_cancelled already_cancelled already_cancelled already_cancelled" \
  "$(go "$BUY2" "$R2" cancel x) $(go "$PROV" "$R2" cancel x) $(go "$PROV" "$R2" complete) $(go "$BUY2" "$R2" complete)"
check "... and the reason is still the first one" "buyer|Plans changed" "$(row "$R2" "cancelled_by, buyer_cancel_reason, provider_cancel_reason")"
check "a problem can still be reported on it" "ok" "$(go "$PROV" "$R2" report_problem 'Material was already bought')"
R3=$(ask "$BUY2" 2); answer "$PROV2" "$R3" accepted >/dev/null
check "the buyer marked it, the provider cancels without a reason: both statements stay" "ok ok accepted|provider|true|true|false" "$(go "$BUY2" "$R3" complete) $(go "$PROV2" "$R3" cancel) $(row "$R3" "$OUTCOME")"
check "the buyer may ask for the same service again" "accepted|sent" "$(ask "$BUY2" 1 >/dev/null; su "select string_agg(status, '|' order by created_at) from public.service_offering_requests where buyer_id = '$BUY2' and offering_id = '$(o 1)'")"
R4=$(su "select id from public.service_offering_requests where buyer_id = '$BUY2' and status = 'sent'")
check "a declined request has no outcome" "ok not_accepted not_accepted" "$(answer "$PROV" "$R4" declined) $(go "$BUY2" "$R4" cancel) $(go "$PROV" "$R4" report_problem x)"

echo "== what reads 'accepted' still works ==========================================="
check "an experience can be written about a cancelled, disputed order" "true" \
  "$(as "$BUY2" "select (public.submit_experience_record('worker', '$PROV', 'concluded_service_request', '$R2', 'negative', 'It was cancelled'))->>'ok'" )"
check "the table refuses an outcome on a request that is not accepted, and half a cancellation" "REFUSED REFUSED" \
  "$(refused outcome_needs_accepted "$(su "update public.service_offering_requests set buyer_completed_at = now() where id = '$R4'")") $(refused cancel_coherent "$(su "update public.service_offering_requests set cancelled_at = now() where id = '$R1'")")"

echo "== two actions at once ========================================================="
both() { # who1 sql1 who2 sql2: the first holds its row lock while the second starts
  { printf '%s\n' "set role authenticated; set request.jwt.claim.sub = '$1'; begin; $2; select pg_sleep(1); commit;" | db authenticator sro1 -f - 2>&1 | clean > "$TMP/one"; } & local j=$!
  sleep 0.4; as "$3" "$4" > "$TMP/two"; wait $j; echo "$(cat "$TMP/one") $(cat "$TMP/two")"; }
act() { echo "select public.record_service_request_outcome_v1('$1','$2'${3:+,'$3'})"; }
new() { local id; id=$(ask "$BUY3" 1); answer "$PROV" "$id" accepted >/dev/null; echo "$id"; }
R5=$(new); check "both cancel: one cancellation, the first one's" "ok already_cancelled buyer|b" "$(both "$BUY3" "$(act "$R5" cancel b)" "$PROV" "$(act "$R5" cancel p)") $(row "$R5" "cancelled_by, buyer_cancel_reason, provider_cancel_reason")"
R6=$(new); check "both mark the work as done: no mark lost" "ok ok accepted|false|true|true" "$(both "$BUY3" "$(act "$R6" complete)" "$PROV" "$(act "$R6" complete)") $(row "$R6" "$OUTCOME")"
R7=$(new); check "a cancellation, and the other side's mark after it" "ok already_cancelled accepted|provider|true|false|false" "$(both "$PROV" "$(act "$R7" cancel)" "$BUY3" "$(act "$R7" complete)") $(row "$R7" "$OUTCOME")"
R8=$(new); check "both report a problem: no words lost" "ok ok b|p" "$(both "$BUY3" "$(act "$R8" report_problem b)" "$PROV" "$(act "$R8" report_problem p)") $(row "$R8" "buyer_problem, provider_problem")"

echo "== erasure ====================================================================="
check "the words each side wrote go with that side" "buyer_id:message,buyer_cancel_reason,buyer_problem|provider_id:response_note,provider_cancel_reason,provider_problem" \
  "$(su "select string_agg(column_name||':'||array_to_string(scrub_columns, ','), '|' order by column_name) from public.privacy_erasure_registry_v3 where table_name = 'service_offering_requests'")"
check "every text of the table belongs to one side" "" \
  "$(su "select string_agg(column_name, ',') from information_schema.columns where table_schema='public' and table_name='service_offering_requests' and data_type='text' and column_name not in ('status','cancelled_by') and column_name not in (select unnest(scrub_columns) from public.privacy_erasure_registry_v3 where table_name='service_offering_requests')")"
erase() { # person, request id: the real plan, authorization and executor
  su "insert into public.customer_requests (id, profile_id, kind, status, title, payload) values ('$2','$1','customer_request','approved','Account deletion','{\"privacy_request_type\":\"account_deletion\"}') on conflict do nothing;" >/dev/null
  su "insert into public.privacy_erasure_confirmations_v1 (request_id, profile_id, method) values ('$2','$1','owner_written_approval') on conflict do nothing;" >/dev/null
  su "with a as (select public.privacy_erasure_authorize_v3('$2', null, '{\"notice\":\"sent\"}') j) select coalesce(j->>'token', j->>'refusals') from a" > "$TMP/tok"
  if grep -qE '^[0-9a-f]{64}$' "$TMP/tok"; then su "with e as (select public.erase_user_account_v3('$2', '$(cat "$TMP/tok")') j) select case when (j->>'erased')::boolean then 'erased' else j->>'refusals' end from e"; else cat "$TMP/tok"; fi; }
su "delete from public.experience_records" >/dev/null
OUT1=$(erase "$BUY" c1000000-0000-4000-8000-000000000001)
check "as before, a request without a retention period sends the account to a human" "public.service_offering_requests.buyer_id" "$(su "select string_agg(distinct (x->>'table')||'.'||(x->>'column'), ',') from jsonb_array_elements('$(sed "s/'/''/g" <<< "$OUT1")'::jsonb) x")"
su "update public.privacy_erasure_registry_v3 set retention = 'proof only' where table_name = 'service_offering_requests'" >/dev/null
check "with a period the buyer is erased" "erased" "$(erase "$BUY" c1000000-0000-4000-8000-000000000001)"
check "their words are gone; the provider's words, the marks and the order stay" "0 My answer|It rained|true|true|true" \
  "$(su "select count(*) from public.service_offering_requests where buyer_id = public.privacy_erasure_sentinel_profile_id() and num_nonnulls(message, buyer_cancel_reason, buyer_problem) > 0") $(row "$R1" "response_note, provider_problem, (buyer_problem_at is not null)::text, (buyer_completed_at is not null)::text, (provider_completed_at is not null)::text")"
check "the provider can still act on an order whose buyer is gone" "ok" "$(go "$PROV" "$R0" complete)"
R10=$(ask "$BUY2" 1 'Open'); R11=$(ask "$BUY3" 1 'Open too')
check "a second open request of the same person to the same offering is still refused" "1" \
  "$(ask "$BUY3" 1 'Again' >/dev/null; su "select count(*) from public.service_offering_requests where buyer_id = '$BUY3' and offering_id = '$(o 1)' and status = 'sent'")"
check "nobody can be both sides of their own request" "REFUSED" \
  "$(refused 'service_offering_requests_not_self' "$(su "insert into public.service_offering_requests (offering_id, provider_id, buyer_id) values ('$(o 1)', '$PROV', '$PROV')")")"
check "two people with an open request to one offering are both erased" "erased erased sent|sent" \
  "$(erase "$BUY2" c1000000-0000-4000-8000-000000000004) $(erase "$BUY3" c1000000-0000-4000-8000-000000000005) $(row "$R10" status)|$(row "$R11" status)"
check "then the provider of those requests is erased too" "erased" "$(erase "$PROV" c1000000-0000-4000-8000-000000000002)"
check "NOT CHANGED HERE: a provider's erasure deletes their offering and the requests on it" "1 erased 0" \
  "$(su "select count(*) from public.service_offering_requests where id = '$R3'") $(erase "$PROV2" c1000000-0000-4000-8000-000000000003) $(su "select count(*) from public.service_offering_requests where id = '$R3'")"

echo "== rollback ===================================================================="
fresh; people; db postgres sro1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"
R12=$(ask "$BUY" 1); answer "$PROV" "$R12" accepted >/dev/null; go "$PROV" "$R12" complete >/dev/null
db postgres sro1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$TMP/e"
check "it refuses while an outcome is recorded" "REFUSED" "$(refused 'rollback refused' "$(cat "$TMP/e")")"
check "and changed nothing" "accepted|false|false|true" "$(row "$R12" "$OUTCOME")"
fresh; people
R9=$(ask "$BUY" 1 'Words'); answer "$PROV" "$R9" accepted 'Note' >/dev/null
shape > "$TMP/before"
db postgres sro1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; db postgres sro1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>>"$TMP/e"
check "without outcomes it runs over a table with an accepted request" " accepted|Words|Note" "$(grep -m1 ERROR "$TMP/e") $(row "$R9" "status, message, response_note")"
shape > "$TMP/down"; check "the schema is what it was; what serves erasure is kept" \
  "g|service_offering_requests|buyer_id g|service_offering_requests|provider_id i|service_offering_requests|service_offering_requests_one_open_idx k|service_offering_requests|service_offering_requests_not_self" \
  "$(grep -vxFf "$TMP/before" "$TMP/down" | cut -d'|' -f1-3 | paste -sd' ')"
db postgres sro1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "and the migration applies again" "" "$(grep -m1 ERROR "$TMP/e")"

echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" = 0 ]
