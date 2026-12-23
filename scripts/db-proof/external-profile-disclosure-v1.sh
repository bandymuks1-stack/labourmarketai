#!/usr/bin/env bash
# ============================================================================
# external-profile-disclosure-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Runs 20261223090000 and its rollback verbatim over the REAL consent ledger, contact ask, links
# table and 20261210091000 function bodies. SYNTHETIC ids and values only.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 58747 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=58747 bash scripts/db-proof/external-profile-disclosure-v1.sh
#
# Uses database `epd1` (dropped and rebuilt). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
M="$REPO/supabase/migrations"; R="$REPO/supabase/rollbacks"
NAME=20261223090000_external_profile_disclosure_v1
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-58747}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
PSQL="psql -h $HOST -p $PORT -U postgres -d epd1 -X -tA -q"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
psql -h "$HOST" -p "$PORT" -U postgres -d postgres -X -q -c "drop database if exists epd1" -c "create database epd1" >/dev/null 2>&1 \
  || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-84s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-84s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
file() { $PSQL -v ON_ERROR_STOP=1 -f "$1" >/dev/null 2>"$TMP/e" || { echo "FAILED: $1"; cat "$TMP/e"; exit 1; }; }
refused() { $PSQL -v ON_ERROR_STOP=1 -f "$1" 2>&1 | grep -oE "$2" | head -1; }
su() { $PSQL -c "$1" 2>&1; }
as() { # one signed-in person, one statement; an error answers with its SQLSTATE
  printf '\\set VERBOSITY sqlstate\nset role authenticated;\nset request.jwt.claim.sub = %s;\n%s;\n' "'$1'" "$2" | $PSQL 2>&1 | sed 's/^psql:<stdin>:[0-9]*: //'
}
fn_text() { # one function as 20261210091000 writes it
  awk -v s="CREATE OR REPLACE FUNCTION public.$1(" 'index($0,s)==1{p=1} p{print} p&&/^\$function\$$/{print ";"; exit}' \
    "$M/20261210091000_proposal_paths_refuse_withdrawn_interest_v1.sql"
}
GRANT_SIG="public.grant_employer_data_disclosure(text,text,text,text,uuid,text,uuid,jsonb)"
ASK_SIG="public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)"
md5fn() { su "select md5(pg_get_functiondef('$1'::regprocedure))"; }

W=a0000000-0000-4000-8000-000000000001   # the worker
W2=a0000000-0000-4000-8000-000000000002  # another worker
C=a0000000-0000-4000-8000-000000000003   # owner of company A, creator of the need
CM=a0000000-0000-4000-8000-000000000004  # manager of company A
D=a0000000-0000-4000-8000-000000000005   # owner of company B
X=a0000000-0000-4000-8000-000000000006   # a stranger
WID=c0000000-0000-4000-8000-000000000001; W2ID=c0000000-0000-4000-8000-000000000002
OA=b0000000-0000-4000-8000-00000000000a; OB=b0000000-0000-4000-8000-00000000000b
N=d0000000-0000-4000-8000-000000000001; N2=d0000000-0000-4000-8000-000000000002; NB=d0000000-0000-4000-8000-00000000000b
V2="'2026-07-11.v2', '6f57d9167a6313220ba34ae46a1ca03357db0737d17f5985b3dd5f1e75b6fb81'"
V3="'2026-10-18.v3', '20a9156662998bd93797e9dfae811ac8acfbfeabb84eb68ecf135eb29130eefa'"
grant() { # who, pinned text, organization, need, fields
  as "$1" "select coalesce(r->>'error', r->>'status') from public.grant_employer_data_disclosure($2, 'lt', 'privacy_contact_request', '$3', 'company_need', '$4', '$5') r"
}
withdraw() { as "$1" "select r->>'ok' from public.withdraw_employer_data_disclosure('$2', 'company_need', '$3', 'privacy_contact_request') r"; }
contact() { as "$1" "select full_name, phone, email from public.get_disclosed_contact_details_v1('$2', '$3', '$4')"; }
links() { as "$1" "select platform || ' ' || url from public.list_disclosed_external_profiles_v1('$2', '$3', '$4')"; }
ask() { as "$1" "select coalesce(r->>'error', r->>'status') from public.propose_contact_disclosure_request_v1('$2', '$3', '$4', '$5') r"; }
ALL8='["full_name","phone","email","cv_document","preferred_locations","availability_details","salary_expectation","external_profiles"]'
PERSON='Rasa Bandymė|+000 000|rasa@example.test'

echo "== build (real migrations, verbatim) =========================================="
file "$HERE/external-profile-disclosure-v1.prelude.sql"
for f in 20260711130000_privacy_consent_and_disclosure_v1 20260711150000_privacy_consent_event_ordering_fix_v1 \
         20260711170000_privacy_consent_text_v2_controller_identity 20260716120000_contact_disclosure_requests_v1 \
         20260914210000_external_profiles_v1 20260920173000_privacy_consent_locale_pl_hash_repin_v1 \
         20260922140000_privacy_consent_rpc_locale_pl_v1; do file "$M/$f.sql"; done
{ fn_text grant_employer_data_disclosure; fn_text propose_contact_disclosure_request_v1; } > "$TMP/live.sql"
file "$TMP/live.sql"
su "insert into profiles values
 ('$W','worker','Rasa Bandymė','rasa@example.test','+000 000'),('$W2','worker','Kitas Žmogus','kitas@example.test',null),
 ('$C','company','Owner A',null,null),('$CM','company','Manager A',null,null),('$D','company','Owner B',null,null),('$X','company','Stranger',null,null);
insert into workers values ('$WID','$W','Rasa'),('$W2ID','$W2','Kitas');
insert into organizations (id, owner_profile_id, name) values ('$OA','$C','A'),('$OB','$D','B');
insert into org_managers values ('$OA','$C'),('$OA','$CM'),('$OB','$D');
insert into customer_requests values ('$N','$C','$OA','Need'),('$N2','$C','$OA','Second need'),('$NB','$D','$OB','Need B');
insert into privacy_consent_events (user_id, purpose, action, consent_text_version, consent_text_hash, locale, source)
 select id, 'profile_discoverability', 'granted', current_version, current_text_hash, 'lt', 'proof' from profiles, privacy_consent_purposes
  where active_role = 'worker' and purpose = 'profile_discoverability'"
check "the grant function is the live 20261210091000 body" 6572422eabd1f46ae6eff89a474cdd7a "$(md5fn "$GRANT_SIG")"
check "the ask function is the live 20261210091000 body" 162c13979375e4c2bde5a0128a141f97 "$(md5fn "$ASK_SIG")"
ACL="select string_agg(coalesce(proacl::text,''), ' ' order by proname) from pg_proc where oid in ('$GRANT_SIG'::regprocedure, '$ASK_SIG'::regprocedure)"
ACL_BEFORE="$(su "$ACL")"

echo; echo "== 1. the migration refuses an unexpected start ==============================="
sed 's/v_count > 7/v_count > 6/' "$TMP/live.sql" > "$TMP/drift.sql"; file "$TMP/drift.sql"
check "a changed function body stops it" "re-review required" "$(refused "$M/$NAME.sql" 're-review required')"
file "$TMP/live.sql"
check "a live grant of the old text stops it" granted "$(grant $W "$V2" $OA $N '["full_name"]')"
check "  the person's permission is never ended silently" "would end 1 live grant" "$(refused "$M/$NAME.sql" 'would end 1 live grant')"
check "  nothing is left behind" 0 "$(su "select count(*) from pg_proc where proname in ('list_disclosed_external_profiles_v1','get_disclosed_contact_details_v1')")"
check "  once the person withdrew it, it applies" true "$(withdraw $W $OA $N)"
file "$M/$NAME.sql"
check "grants on the two replaced functions are unchanged" "$ACL_BEFORE" "$(su "$ACL")"

echo; echo "== 2. the worker's per-link choice ============================================"
as $W "select 1 from public.save_worker_external_profile_v1('github','https://github.com/example-a')" >/dev/null
as $W "select 1 from public.save_worker_external_profile_v1('portfolio','https://private.example.test')" >/dev/null
as $W "select 1 from public.save_worker_external_profile_v1('behance','https://behance.net/example-c')" >/dev/null
link() { su "select id from worker_external_profiles where platform='$1'"; }
G="$(link github)"; B="$(link behance)"
check "a new link starts private" "private,private,private" "$(su "select string_agg(visibility, ',') from worker_external_profiles")"
check "the owner marks a link shareable" t "$(as $W "select set_external_profile_visibility_v1('$G','employers')")"
check "another worker cannot" "ERROR:  P0002" "$(as $W2 "select set_external_profile_visibility_v1('$G','private')")"
check "the company cannot" "ERROR:  P0002" "$(as $C "select set_external_profile_visibility_v1('$G','private')")"
check "an unknown value is refused" "ERROR:  22023" "$(as $W "select set_external_profile_visibility_v1('$G','public')")"
as $W "select set_external_profile_visibility_v1('$B','employers')" >/dev/null
as $W "select disconnect_external_profile_v1('$B')" >/dev/null
check "a disconnected link cannot be marked" "ERROR:  P0002" "$(as $W "select set_external_profile_visibility_v1('$B','employers')")"

echo; echo "== 3. the ask and the grant ==================================================="
check "company without a grant reads no contact" "" "$(contact $C $WID $OA $N)"
check "company without a grant reads no link" "" "$(links $C $WID $OA $N)"
check "the ask accepts the new field" created "$(ask $C $N $WID $OA "$ALL8")"
check "the ask refuses an unknown field" field_not_allowed "$(ask $C $N2 $WID $OA '["full_name","home_address"]')"
check "the ask refuses a duplicate field" invalid_requested_fields "$(ask $C $N2 $WID $OA '["email","email"]')"
check "a grant on the old text is refused" stale_consent_version "$(grant $W "$V2" $OA $N '["full_name"]')"
check "a grant with an unknown field is refused" field_not_allowed "$(grant $W "$V3" $OA $N '["home_address"]')"
su "insert into demand_interest_signals values ('$N','$WID','withdrawn')" >/dev/null
check "the withdrawn worker: the ask is refused" worker_unavailable "$(ask $C $N $WID $OA '["full_name"]')"
check "the withdrawn worker: the grant is refused" worker_unavailable "$(grant $W "$V3" $OA $N "$ALL8")"
su "update demand_interest_signals set status='interested'" >/dev/null
check "an ask or a refused grant opens nothing" "" "$(contact $C $WID $OA $N)$(links $C $WID $OA $N)"
check "a grant of all eight fields" granted "$(grant $W "$V3" $OA $N "$ALL8")"

echo; echo "== 4. who reads after the grant ==============================================="
check "the company's owner reads the contact" "$PERSON" "$(contact $C $WID $OA $N)"
check "the company's manager reads the contact" "$PERSON" "$(contact $CM $WID $OA $N)"
check "only the shareable, connected link is returned" "github https://github.com/example-a" "$(links $C $WID $OA $N)"
check "a stranger naming the company reads nothing" "" "$(contact $X $WID $OA $N)$(links $X $WID $OA $N)"
check "another company without a grant reads nothing" "" "$(contact $D $WID $OB $N)$(links $D $WID $OB $N)"
check "another company naming the granted one reads nothing" "" "$(contact $D $WID $OA $N)$(links $D $WID $OA $N)"
check "the same company for another need reads nothing" "" "$(contact $C $WID $OA $N2)$(links $C $WID $OA $N2)"
check "the same company for another worker reads nothing" "" "$(contact $C $W2ID $OA $N)$(links $C $W2ID $OA $N)"
check "the links table itself stays closed to the company" 0 "$(as $C 'select count(*) from worker_external_profiles')"
check "the profile row itself stays closed to the company" 0 "$(as $C "select count(*) from profiles where id='$W'")"
check "a caller with no session is refused" "ERROR:  42501" "$(contact '' $WID $OA $N)"
for f in "get_disclosed_contact_details_v1(uuid,uuid,uuid)" "list_disclosed_external_profiles_v1(uuid,uuid,uuid)" "set_external_profile_visibility_v1(uuid,text)"; do
  check "anon has no EXECUTE on ${f%%(*}" f "$(su "select has_function_privilege('anon','public.$f','execute')")"
done

echo; echo "== 5. only the granted fields, and the newest decision wins ==================="
grant $W "$V3" $OA $N '["email"]' >/dev/null
check "a newer grant of the e-mail alone returns the e-mail alone" "||rasa@example.test" "$(contact $C $WID $OA $N)"
check "  and no link" "" "$(links $C $WID $OA $N)"
grant $W "$V3" $OA $N '["external_profiles"]' >/dev/null
check "links alone return no contact row" "" "$(contact $C $WID $OA $N)"
check "  and the link" "github https://github.com/example-a" "$(links $C $WID $OA $N)"
as $W "select set_external_profile_visibility_v1('$G','private')" >/dev/null
check "a link made private again is closed at once" "" "$(links $C $WID $OA $N)"
as $W "select set_external_profile_visibility_v1('$G','employers')" >/dev/null
check "  marked shareable again, it waits for a new grant" "" "$(links $C $WID $OA $N)"
grant $W "$V3" $OA $N '["external_profiles"]' >/dev/null
check "  and the worker's new grant returns it" "github https://github.com/example-a" "$(links $C $WID $OA $N)"
P="$(link portfolio)"
as $W "select set_external_profile_visibility_v1('$P','employers')" >/dev/null
check "another link marked shareable after the grant is not returned" "github https://github.com/example-a" "$(links $C $WID $OA $N)"
grant $W "$V3" $OA $N '["external_profiles"]' >/dev/null
BOTH="$(printf 'github https://github.com/example-a\nportfolio https://private.example.test')"
check "  until the worker grants again" "$BOTH" "$(links $C $WID $OA $N)"
as $W "select 1 from public.save_worker_external_profile_v1('portfolio','https://changed.example.test','$P')" >/dev/null
check "a link whose address changed after the grant is not returned" "github https://github.com/example-a" "$(links $C $WID $OA $N)"
grant $W "$V3" $OA $N '["external_profiles"]' >/dev/null
BOTH="$(printf 'github https://github.com/example-a\nportfolio https://changed.example.test')"
check "  until the worker grants again" "$BOTH" "$(links $C $WID $OA $N)"
check "a value never entered stays empty" "Kitas Žmogus||kitas@example.test" "$(grant $W2 "$V3" $OA $N '["full_name","phone","email"]' >/dev/null; contact $C $W2ID $OA $N)"
grant $W "$V3" $OA $N "$ALL8" >/dev/null
check "open again before the withdrawal" "$PERSON" "$(contact $C $WID $OA $N)"
check "the worker withdraws the grant" true "$(withdraw $W $OA $N)"
check "withdrawn: no contact, no link" "" "$(contact $C $WID $OA $N)$(links $C $WID $OA $N)"
check "the other worker's grant is untouched" "Kitas Žmogus||kitas@example.test" "$(contact $C $W2ID $OA $N)"

echo; echo "== 6. rollback ================================================================"
grant $W "$V3" $OA $N "$ALL8" >/dev/null
su "insert into personal_data_disclosures (worker_user_id, recipient_organization_id, context_type, context_id, consent_event_id, data_categories, disclosed_by, delivery_method)
 select '$W','$OA','company_need','$N', id, array(select jsonb_array_elements_text('$ALL8'::jsonb)), '$C', 'proof' from privacy_consent_events where user_id='$W' order by seq desc limit 1" >/dev/null
check "refused while a delivery row records 8 categories" "rollback refused" "$(refused "$R/$NAME.down.sql" 'rollback refused')"
su "alter table personal_data_disclosures disable trigger user; delete from personal_data_disclosures; alter table personal_data_disclosures enable trigger user" >/dev/null
file "$R/$NAME.down.sql"
check "the grant function is the 20261210091000 body again" 6572422eabd1f46ae6eff89a474cdd7a "$(md5fn "$GRANT_SIG")"
check "the ask function is the 20261210091000 body again" 162c13979375e4c2bde5a0128a141f97 "$(md5fn "$ASK_SIG")"
check "grants are as before" "$ACL_BEFORE" "$(su "$ACL")"
check "the three new functions are gone" 0 "$(su "select count(*) from pg_proc where proname in ('list_disclosed_external_profiles_v1','get_disclosed_contact_details_v1','set_external_profile_visibility_v1')")"
check "the consent pin is v2 again" "2026-07-11.v2|6f57d9167a63" "$(su "select current_version, left(current_text_hash,12) from privacy_consent_purposes where purpose='employer_data_disclosure'")"
check "the category CHECK is 7 again" t "$(su "select pg_get_constraintdef(oid) like '%<= 7%' from pg_constraint where conname='personal_data_disclosures_data_categories_check'")"
check "a v3 grant no longer counts" f "$(su "select has_employer_data_disclosure('$W','$OA','company_need','$N')")"
check "the withdrawn worker is still refused" worker_unavailable "$(su "update demand_interest_signals set status='withdrawn'" >/dev/null; grant $W "$V2" $OA $N '["full_name"]')"
file "$M/$NAME.sql"
check "it applies again after the rollback" "2026-10-18.v3" "$(su "select current_version from privacy_consent_purposes where purpose='employer_data_disclosure'")"

echo; echo "passed=$pass failed=$fail"; [ "$fail" = 0 ]
