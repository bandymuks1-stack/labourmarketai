#!/usr/bin/env bash
# ============================================================================
# 20261209150000_needs_board_type_synthetic_offer_guard_v1 — access proof.
#
# Runs against a LOCAL Supabase stack (`supabase start`, every migration
# replayed): the board and the offer door depend on the whole demand /
# organization model (demand_company_id_v1, has_org_demand_access,
# manages_organization, the synthetic-fixture helpers), so a stub prelude
# would prove a model, not the schema. Refuses any non-local host.
#
#   supabase start            # in the repo, migrations replayed
#   bash scripts/db-proof/needs-board-type-synthetic-offer-guard-v1.sh
#
# Order: rollback (prior bodies) -> seed -> BEFORE checks (the gaps exist)
#        -> migration -> AFTER checks -> rollback -> ROLLBACK checks
#        -> migration again -> cleanup of the seeded rows (fixed ids).
# Every offer is written inside a rolled-back transaction. Synthetic rows only.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261209150000_needs_board_type_synthetic_offer_guard_v1
UP="$REPO/supabase/migrations/$NAME.sql"
DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
PGPROOF_HOST=${PGPROOF_HOST:-127.0.0.1}; PGPROOF_PORT=${PGPROOF_PORT:-54322}
case "$PGPROOF_HOST" in 127.0.0.1|localhost) ;; *) echo "refusing non-local host $PGPROOF_HOST"; exit 2;; esac
export PGPASSWORD=${PGPASSWORD:-postgres}
PSQL="psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d postgres -tA -q -v ON_ERROR_STOP=1"

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; pass=$((pass+1)); else echo "  FAIL  $1 (expected [$2], got [$3])"; fail=$((fail+1)); fi; }
has() { case "$3" in *"$2"*) echo "  PASS  $1"; pass=$((pass+1));; *) echo "  FAIL  $1 (expected to contain [$2], got [$3])"; fail=$((fail+1));; esac; }
su() { $PSQL -c "$1" 2>&1 | tr -d '\r'; }
# as <uid|qa:<uid>|anon|nojwt> <sql>: one statement in a role-switched, rolled-back transaction.
# qa:<uid> carries app_metadata.qa_synthetic = true (a QA identity).
as() { local who="$1"; shift
  case "$who" in
    anon)  pre="set local role anon;";;
    nojwt) pre="set local role authenticated;";;
    qa:*)  pre="select set_config('request.jwt.claims', json_build_object('sub','${who#qa:}','role','authenticated','app_metadata',json_build_object('qa_synthetic',true))::text, true); set local role authenticated;";;
    *)     pre="select set_config('request.jwt.claims', json_build_object('sub','$who','role','authenticated')::text, true); set local role authenticated;";;
  esac
  printf 'begin;\n%s\n%s\nrollback;\n' "$pre" "$*" | $PSQL -f - 2>&1 | tr -d '\r' | grep -v '^$' | sed 's/^psql:<stdin>:[0-9]*: //' | grep -v '^CONTEXT:' | tail -1; }
apply() { $PSQL -f "$1" >/dev/null 2>/tmp/_nbt_err_$$ || { echo "APPLY FAILED: $1"; cat /tmp/_nbt_err_$$; rm -f /tmp/_nbt_err_$$; exit 1; }; rm -f /tmp/_nbt_err_$$; }

S=f6000000-0000-4000-8000-000000000001     # owner of a real company organization (the would-be subcontractor)
SY=f6000000-0000-4000-8000-000000000002    # owner of a fixture-labelled organization
CL=f6000000-0000-4000-8000-000000000003    # the real need's poster
FX=f6000000-0000-4000-8000-000000000004    # the fixture need's poster
OUT=f6000000-0000-4000-8000-000000000005   # signed-in outsider, manages nothing
OT=f6000000-0000-4000-8000-000000000006    # owner of an organization of type 'other' (a service provider)
OTORG=f7000000-0000-4000-8000-000000000005
SORG=f7000000-0000-4000-8000-000000000001; SYORG=f7000000-0000-4000-8000-000000000002
CLORG=f7000000-0000-4000-8000-000000000003; FXORG=f7000000-0000-4000-8000-000000000004
CLC=f8000000-0000-4000-8000-000000000003; FXC=f8000000-0000-4000-8000-000000000004
REQ=f9000000-0000-4000-8000-000000000001    # real need, subcontract
REQBAD=f9000000-0000-4000-8000-000000000002 # real need, values outside the vocabularies
REQFX=f9000000-0000-4000-8000-000000000003  # fixture need
CLIENT="Proof Builder Client"

cleanup() {
  su "set session_replication_role = replica;
      delete from public.team_demand_offers where request_id in ('$REQ','$REQBAD','$REQFX');
      delete from public.customer_requests where id in ('$REQ','$REQBAD','$REQFX');
      delete from public.organizations where id in ('$SORG','$SYORG','$CLORG','$FXORG','$OTORG');
      delete from public.companies where id in ('$CLC','$FXC');
      delete from auth.users where id in ('$S','$SY','$CL','$FX','$OUT','$OT');" >/dev/null
}
seed() {
  cleanup
  $PSQL -c "set session_replication_role = replica;
      insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
        values ('00000000-0000-0000-0000-000000000000','$S','authenticated','authenticated','proof-s@example.test',now(),now()),
               ('00000000-0000-0000-0000-000000000000','$SY','authenticated','authenticated','proof-sy@example.test',now(),now()),
               ('00000000-0000-0000-0000-000000000000','$CL','authenticated','authenticated','proof-cl@example.test',now(),now()),
               ('00000000-0000-0000-0000-000000000000','$FX','authenticated','authenticated','proof-fx@example.test',now(),now()),
               ('00000000-0000-0000-0000-000000000000','$OUT','authenticated','authenticated','proof-out@example.test',now(),now()),
               ('00000000-0000-0000-0000-000000000000','$OT','authenticated','authenticated','proof-ot@example.test',now(),now());
      insert into public.profiles (id) values ('$S'),('$SY'),('$CL'),('$FX'),('$OUT'),('$OT') on conflict (id) do nothing;
      insert into public.companies (id, profile_id, legal_name, display_name, country, verification_status, company_type)
        values ('$CLC','$CL','$CLIENT UAB','$CLIENT','LT','verified','construction'),
               ('$FXC','$FX','QA-SYNTHETIC Proof Fixture Client','QA-SYNTHETIC Proof Fixture Client','LT','verified','construction');
      insert into public.organizations (id, owner_profile_id, organization_type, legal_name, display_name, country, legacy_company_id)
        values ('$SORG','$S','company','Proof Subcontractor UAB','Proof Subcontractor','LT',null),
               ('$SYORG','$SY','company','QA-SYNTHETIC Proof Offerer','QA-SYNTHETIC Proof Offerer','LT',null),
               ('$CLORG','$CL','company','$CLIENT UAB','$CLIENT','LT','$CLC'),
               ('$FXORG','$FX','company','QA-SYNTHETIC Proof Fixture Client','QA-SYNTHETIC Proof Fixture Client','LT','$FXC'),
               ('$OTORG','$OT','other','Proof Services UAB','Proof Services','LT',null);
      insert into public.customer_requests (id, profile_id, title, role_or_work_type, country, team_size, start_period,
                                            notes, need_summary, status, kind, organization_id, payload)
        values ('$REQ','$CL','Facade crew','facade-installer','LT',6,'flexible','Call $CLIENT on +370 600 00000',
                '$CLIENT needs a facade subcontractor','submitted','company_request','$CLORG',
                '{\"structured_v2\":{\"opportunity_type\":\"subcontract\",\"target_supply\":\"company\",\"engagement_form\":\"company_subcontract\"}}'::jsonb),
               ('$REQBAD','$CL','Other','tiler','LT',2,'flexible',null,null,'submitted','company_request','$CLORG',
                '{\"structured_v2\":{\"opportunity_type\":\"Call $CLIENT\",\"target_supply\":[\"team\"],\"engagement_form\":\"Main street 1\"}}'::jsonb),
               ('$REQFX','$FX','Fixture need','tiler','LT',2,'flexible',null,null,'submitted','company_request','$FXORG',
                '{\"structured_v2\":{\"opportunity_type\":\"employment\",\"target_supply\":\"individual\",\"engagement_form\":\"direct_employment\"}}'::jsonb);" \
    > /tmp/_nbt_seed_$$ 2>&1 || { echo "SEED FAILED"; cat /tmp/_nbt_seed_$$; rm -f /tmp/_nbt_seed_$$; exit 1; }
  rm -f /tmp/_nbt_seed_$$
}

V3="select concat_ws('|', coalesce(opportunity_type,'-'), coalesce(target_supply,'-'), coalesce(engagement_form,'-')) from public.list_open_needs_for_offer_v3('$SORG') where request_id ="
V3TEXT="select bool_or(row_to_json(r)::text ilike '%$CLIENT%' or row_to_json(r)::text ilike '%+370%' or row_to_json(r)::text ilike '%Main street%' or row_to_json(r)::text ilike '%Facade crew%')::text from public.list_open_needs_for_offer_v3('$SORG') r;"
OFFER() { echo "select public.offer_team_to_demand_v1('$1','$2')->>'outcome';"; }
# The offer as the 'other' organization's owner, then (same rolled-back transaction) its kind read back as the superuser.
OFFERKIND="select public.offer_team_to_demand_v1('$OTORG','$REQ')->>'outcome'; reset role; select o.offer_kind from public.team_demand_offers o where o.team_org_id = '$OTORG' and o.request_id = '$REQ' and o.status = 'offered';"

echo "== BEFORE (prior bodies): the gaps exist"
apply "$DOWN"
seed
check "v3 does not exist" "true" "$(su "select (to_regprocedure('public.list_open_needs_for_offer_v3(uuid)') is null)::text")"
check "the offer door has its production body" "05deea94896a7c98270de9a8df54ad05" "$(su "select md5(prosrc) from pg_proc where oid = 'public.offer_team_to_demand_v1(uuid,uuid,text)'::regprocedure")"
check "gap: a fixture-labelled organization can offer on a real need" "created" "$(as $SY "$(OFFER $SYORG $REQ)")"
check "gap: a QA identity can offer on a real need" "created" "$(as qa:$S "$(OFFER $SORG $REQ)")"
check "before: an 'other' organization gets zero rows on v2" "0" "$(as $OT "select count(*) from public.list_open_needs_for_offer_v2('$OTORG');")"
has "before: an 'other' organization cannot offer" "Not authorized to offer" "$(as $OT "$(OFFER $OTORG $REQ)")"

echo "== AFTER (migration)"
apply "$UP"
check "v3 is SECURITY DEFINER with a pinned search_path" "true|search_path=public" "$(su "select p.prosecdef::text || '|' || array_to_string(p.proconfig, ',') from pg_proc p where p.oid = 'public.list_open_needs_for_offer_v3(uuid)'::regprocedure")"
check "anon: no EXECUTE on v3" "false" "$(su "select has_function_privilege('anon','public.list_open_needs_for_offer_v3(uuid)','execute')::text")"
check "authenticated: EXECUTE on v3" "true" "$(su "select has_function_privilege('authenticated','public.list_open_needs_for_offer_v3(uuid)','execute')::text")"
check "anon: still no EXECUTE on the offer door" "false" "$(su "select has_function_privilege('anon','public.offer_team_to_demand_v1(uuid,uuid,text)','execute')::text")"
check "v2 unchanged (production body)" "ad4df9beb12eb4307761a453f07fc806" "$(su "select md5(prosrc) from pg_proc where oid = 'public.list_open_needs_for_offer_v2(uuid)'::regprocedure")"
check "v3: a subcontract need says so (type|supply|form)" "subcontract|company|company_subcontract" "$(as $S "$V3 '$REQ';")"
check "v3: values outside the vocabularies read as NULL" "-|-|-" "$(as $S "$V3 '$REQBAD';")"
check "v3: no client name, title, address or free text in any row" "false" "$(as $S "$V3TEXT")"
check "v3 lists the same needs as v2" "0" "$(as $S "select count(*) from ((select request_id from public.list_open_needs_for_offer_v3('$SORG')) except all (select request_id from public.list_open_needs_for_offer_v2('$SORG'))) d;")"
check "v3: a real organization does not see the fixture need" "0" "$(as $S "select count(*) from public.list_open_needs_for_offer_v3('$SORG') where request_id = '$REQFX';")"
check "outsider (manages nothing): v3 zero rows" "0" "$(as $OUT "select count(*) from public.list_open_needs_for_offer_v3('$SORG');")"
check "the need's own client never sees its need on v3" "0" "$(as $CL "select count(*) from public.list_open_needs_for_offer_v3('$CLORG') where request_id = '$REQ';")"
check "no JWT: v3 refused" "ERROR:  Not authenticated" "$(as nojwt "select count(*) from public.list_open_needs_for_offer_v3('$SORG');")"
check "a real organization still offers on a real need" "created" "$(as $S "$(OFFER $SORG $REQ)")"
has "a fixture-labelled organization cannot offer on a real need" "demand_not_offerable" "$(as $SY "$(OFFER $SYORG $REQ)")"
has "a QA identity cannot offer on a real need" "demand_not_offerable" "$(as qa:$S "$(OFFER $SORG $REQ)")"
check "an 'other' organization's owner sees the subcontract need on v3" "subcontract|company|company_subcontract" "$(as $OT "select concat_ws('|', opportunity_type, target_supply, engagement_form) from public.list_open_needs_for_offer_v3('$OTORG') where request_id = '$REQ';")"
check "v2 keeps its rule: an 'other' organization still gets zero rows on v2" "0" "$(as $OT "select count(*) from public.list_open_needs_for_offer_v2('$OTORG');")"
check "an 'other' organization offers (organization kind)" "organization" "$(as $OT "$OFFERKIND")"
check "a non-manager gets zero rows for the 'other' organization" "0" "$(as $OUT "select count(*) from public.list_open_needs_for_offer_v3('$OTORG');")"
has "a non-manager cannot offer for the 'other' organization" "Not authorized to offer" "$(as $OUT "$(OFFER $OTORG $REQ)")"
check "a fixture-labelled organization offers on a fixture need" "created" "$(as $SY "$(OFFER $SYORG $REQFX)")"
check "a QA identity offers on a fixture need" "created" "$(as qa:$S "$(OFFER $SORG $REQFX)")"

echo "== ROLLBACK"
apply "$DOWN"
check "rollback: v3 dropped" "true" "$(su "select (to_regprocedure('public.list_open_needs_for_offer_v3(uuid)') is null)::text")"
check "rollback: the offer door is the production body again" "05deea94896a7c98270de9a8df54ad05" "$(su "select md5(prosrc) from pg_proc where oid = 'public.offer_team_to_demand_v1(uuid,uuid,text)'::regprocedure")"
has "rollback: an 'other' organization can no longer offer" "Not authorized to offer" "$(as $OT "$(OFFER $OTORG $REQ)")"
check "rollback: anon still has no EXECUTE on the offer door" "false" "$(su "select has_function_privilege('anon','public.offer_team_to_demand_v1(uuid,uuid,text)','execute')::text")"

echo "== RE-APPLY"
apply "$UP"
has "re-apply: the refusal is back" "demand_not_offerable" "$(as $SY "$(OFFER $SYORG $REQ)")"
cleanup
check "cleanup: no seeded row left" "0" "$(su "select count(*) from public.customer_requests where id in ('$REQ','$REQBAD','$REQFX')")"

echo
echo "needs-board-type-synthetic-offer-guard-v1: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
