#!/usr/bin/env bash
# ============================================================================
# AGENCY OPEN-NEED CANDIDATES v1 + COMPANY OFFER TO WORK v1 — REAL PostgreSQL proof (PR #3651).
#
# Applies, VERBATIM and in order, the two not-yet-applied migrations
#   20261209230000_company_offer_to_work_v1
#   20261209233000_agency_open_need_candidates_v1
# (and their rollbacks) on a THROWAWAY native PostgreSQL 16 cluster.
#
# Baseline = the reused preludes of team-demand-offer.sh + agency-open-need-candidates-v1.prelude.sql
# (minimal stubs), then these REAL earlier migrations, unmodified:
#   20260613100100 booking_requests              20261007150000 team_demand_offer_v1
#   20260711210000 work_tasks_v1                 20261008090000 chain_proof (respond_agency_candidate_offer_v1, latest)
#   20260716121000 request_rate_limits_v3        20261011200000 supply_offer_negotiation_v1 (terms, party side)
#   20260723180000 agency_real_client_bridge_v1  20261019070000 discoverability (worker_profile_discoverable, latest)
#   20260817150000 work_objects_v1               20261020015000 demand_company_one_rule_v2
#   20260903101000 agency_candidate_offer_decision_v1
#   20260928180000 agency_capability_one_rule_v1 (company_acts_as_agency)
#   20260928210000 agency_placement_booking_role_v1
#   20261003150600 brigade_work_assignment_v1 (team_assignments)
#   20261021095200 booking_propose_reachable_open_v1 (propose_booking_request, latest)
#   20261114100000 booking_refuses_closed_need_v1 (open-need trigger)
# Baseline files are applied with check_function_bodies=off (a few of their unrelated SQL functions read
# tables outside this proof); the two migrations under test are applied with the DEFAULT (on), so every
# one of their bodies is validated. Before the apply, the Supabase default privileges are emulated
# (ALTER DEFAULT PRIVILEGES ... GRANT ALL/EXECUTE TO anon, authenticated, service_role), so the
# migrations' own REVOKEs are what decide.
#
# Every probe runs as `set role authenticated|anon` with PostgREST-style claims
# (request.jwt.claim.sub + request.jwt.claims), so RLS and EXECUTE grants genuinely decide.
#
# Usage:
#   D=$(mktemp -d /var/tmp/pgproof.XXXX); chown postgres $D
#   su postgres -c "initdb -D $D/data -U postgres --auth=trust -E UTF8 && \
#     pg_ctl -D $D/data -o '-p 58761 -c listen_addresses=127.0.0.1' -l $D/pg.log start"
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=58761 bash scripts/db-proof/agency-open-need-candidates-v1.sh
# Never point this at production or at a shared stack. It DROPs schema public.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
M="$REPO/supabase/migrations"
RB="$REPO/supabase/rollbacks"
LFD="$(mktemp -d)"
trap 'rm -rf "$LFD"' EXIT
BASE_MIGS="20260613100100_booking_requests 20260711210000_work_tasks_v1 20260716121000_request_rate_limits_v3
20260723180000_agency_real_client_bridge_v1 20260817150000_work_objects_v1 20260903101000_agency_candidate_offer_decision_v1
20260928180000_agency_capability_one_rule_v1 20260928210000_agency_placement_booking_role_v1
20261003150600_brigade_work_assignment_v1 20261007150000_team_demand_offer_v1 20261008090000_chain_proof_unshare_withdraws_offers_v1
20261011200000_supply_offer_negotiation_v1 20261019070000_discoverability_paused_by_open_deletion_request_v1
20261020015000_demand_company_one_rule_v2 20261021095200_booking_propose_reachable_open_v1 20261114100000_booking_refuses_closed_need_v1"
for f in $BASE_MIGS 20261209230000_company_offer_to_work_v1 20261209233000_agency_open_need_candidates_v1; do
  [ -f "$M/$f.sql" ] || { echo "missing migration $f"; exit 1; }
  tr -d '\r' < "$M/$f.sql" > "$LFD/$f.sql"
done
MIG1="$LFD/20261209230000_company_offer_to_work_v1.sql"
MIG2="$LFD/20261209233000_agency_open_need_candidates_v1.sql"
tr -d '\r' < "$RB/20261209230000_company_offer_to_work_v1.down.sql" > "$LFD/rb1.sql"
tr -d '\r' < "$RB/20261209233000_agency_open_need_candidates_v1.down.sql" > "$LFD/rb2.sql"
RB1="$LFD/rb1.sql"; RB2="$LFD/rb2.sql"

PGPROOF_HOST=${PGPROOF_HOST:-127.0.0.1}
PGPROOF_PORT=${PGPROOF_PORT:-58761}
case "$PGPROOF_HOST" in 127.0.0.1|localhost|::1|/*) ;; *) echo "refusing non-local host $PGPROOF_HOST"; exit 2;; esac
PSQL="psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d postgres -tA -q"
$PSQL -c "select 1" >/dev/null 2>&1 || { echo "no local PostgreSQL at $PGPROOF_HOST:$PGPROOF_PORT"; exit 2; }
echo "Server: $($PSQL -c 'show server_version;')"

echo "Rebuilding a clean proof database ..."
$PSQL -c "drop schema if exists public cascade; create schema public; drop schema if exists auth cascade; drop schema if exists proof_snap cascade;" >/dev/null 2>&1
for f in "$HERE/work-tasks-stage-subtask.prelude.sql" "$HERE/team-assignment-canonical.prelude2.sql" \
         "$HERE/team-demand-offer.prelude.sql" "$HERE/agency-open-need-candidates-v1.prelude.sql"; do
  tr -d '\r' < "$f" | $PSQL -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$LFD/err" || { echo "PRELUDE FAILED: $f"; cat "$LFD/err"; exit 1; }
done
for f in $BASE_MIGS; do
  PGOPTIONS='-c check_function_bodies=off' $PSQL -v ON_ERROR_STOP=1 -f "$LFD/$f.sql" >/dev/null 2>"$LFD/err" \
    || { echo "BASELINE FAILED: $f"; cat "$LFD/err"; exit 1; }
done
tr -d '\r' < "$HERE/agency-open-need-candidates-v1.seed.sql" | $PSQL -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$LFD/err" || { echo "SEED FAILED"; cat "$LFD/err"; exit 1; }

# ── ids ──────────────────────────────────────────────────────────────────────
PA=a1000000-0000-0000-0000-000000000001; PAM=a1000000-0000-0000-0000-000000000002
PB=a2000000-0000-0000-0000-000000000001
PC=c1000000-0000-0000-0000-000000000001; PCM=c1000000-0000-0000-0000-000000000002
PS=5a000000-0000-0000-0000-000000000001; PX=ffffffff-0000-0000-0000-0000000000ff
AGA=a1c00000-0000-0000-0000-000000000001; AGB=a2c00000-0000-0000-0000-000000000001; CL=c1c00000-0000-0000-0000-000000000001
OA=0a000000-0000-0000-0000-00000000000a; OB=0b000000-0000-0000-0000-00000000000b
OE=0e000000-0000-0000-0000-00000000000e; OT=07000000-0000-0000-0000-000000000007
R=d1000000-0000-0000-0000-000000000001; RE=d1000000-0000-0000-0000-000000000002
PROJ=9c000000-0000-0000-0000-000000000001
BR1=7b000000-0000-0000-0000-000000000001; BREMPTY=7b000000-0000-0000-0000-000000000002
BROTHER=7b000000-0000-0000-0000-000000000003; BRFOREIGN=7b000000-0000-0000-0000-000000000004
w()  { printf 'b1000000-0000-0000-0000-0000000000%02d' "$1"; }   # worker id of Wn
wp() { printf 'b0000000-0000-0000-0000-0000000000%02d' "$1"; }   # profile id of Wn
WND=b1000000-0000-0000-0000-0000000000a1; WPA=b1000000-0000-0000-0000-0000000000a2
WOFF=b1000000-0000-0000-0000-0000000000a3; WB=b1000000-0000-0000-0000-0000000000a4
PWOFF=b0000000-0000-0000-0000-0000000000a3

pass=0; fail=0
as() { local who="$1"; shift
  local pre="set role authenticated; set request.jwt.claim.sub='$who'; set request.jwt.claims='{\"sub\":\"$who\",\"role\":\"authenticated\"}';"
  [ "$who" = "anon" ] && pre="set role anon; set request.jwt.claim.sub=''; set request.jwt.claims='{\"role\":\"anon\"}';"
  [ -z "$who" ] && pre="set role authenticated; set request.jwt.claim.sub=''; set request.jwt.claims='{}';"
  printf '%s\n' "$pre $*" | $PSQL -f - 2>&1 | tr -d '\r' | sed 's/^psql:<stdin>:[0-9]*: //'; }
check() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; pass=$((pass+1)); else echo "  FAIL  $1 (expected [$2], got [$3])"; fail=$((fail+1)); fi; }
has()   { if printf '%s' "$3" | grep -qE "$2"; then echo "  PASS  $1"; pass=$((pass+1)); else echo "  FAIL  $1 (wanted /$2/, got [$3])"; fail=$((fail+1)); fi; }
hasnt() { if printf '%s' "$3" | grep -qiE "$2"; then echo "  FAIL  $1 (found /$2/ in [$3])"; fail=$((fail+1)); else echo "  PASS  $1"; pass=$((pass+1)); fi; }
info()  { echo "  INFO  $1"; }
q()  { $PSQL -c "$1" 2>&1 | tr -d '\r' | head -1; }
su() { $PSQL -c "$1" 2>&1 | tr -d '\r'; }
cid() { printf '%s' "$1" | sed -n 's/.*"candidate_id": *"\([0-9a-f-]*\)".*/\1/p'; }
jv()  { printf '%s' "$2" | sed -n "s/.*\"$1\": *\"\\([0-9a-f-]*\\)\".*/\\1/p"; }
pseudo() { printf 'Candidate %s' "$(printf '%s' "$1" | tr -d '-' | cut -c1-6 | tr 'a-f' 'A-F')"; }

# ── snapshot machinery (superuser-only schema, outside public) ───────────────
su "create schema proof_snap;
create table proof_snap.cat (tag text, kind text, key text, val text);
create table proof_snap.fps (tag text, tbl text, fp text);
create function proof_snap.fp(p_tbl text, p_drop text[], p_where text default 'true') returns text
language plpgsql as \$\$ declare r text; begin
  execute format('select count(*)::text || '':'' || md5(coalesce(string_agg(x, E''\n'' order by x), '''')) from (select (to_jsonb(t) - \$1)::text x from %s t where %s) s', p_tbl, p_where)
    into r using p_drop; return r; end \$\$;
create function proof_snap.take(p_tag text) returns void language plpgsql as \$\$ begin
  delete from proof_snap.cat where tag = p_tag;
  insert into proof_snap.cat
    select p_tag, 'proc', p.oid::regprocedure::text,
           md5(p.prosrc)||'|'||p.prosecdef||'|'||coalesce(p.proconfig::text,'')||'|'||coalesce(p.proacl::text,'NULL')||'|'||p.provolatile::text
      from pg_proc p where p.pronamespace in ('public'::regnamespace, 'auth'::regnamespace)
    union all
    select p_tag, 'policy', c.relname||'.'||pol.polname,
           pol.polcmd::text||'|'||pol.polroles::text||'|'||md5(coalesce(pg_get_expr(pol.polqual, pol.polrelid),'')||'#'||coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid),''))
      from pg_policy pol join pg_class c on c.oid = pol.polrelid
    union all
    select p_tag, 'table', c.relname, coalesce(c.relacl::text,'NULL')||'|'||c.relrowsecurity||'|'||c.relforcerowsecurity
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
    union all
    select p_tag, 'constraint', co.conrelid::regclass::text||'.'||co.conname, pg_get_constraintdef(co.oid)
      from pg_constraint co where co.connamespace = 'public'::regnamespace
    union all
    select p_tag, 'trigger', tg.tgrelid::regclass::text||'.'||tg.tgname, tg.tgfoid::regprocedure::text||'|'||tg.tgenabled::text
      from pg_trigger tg where not tg.tgisinternal;
end \$\$;
create function proof_snap.take_fp(p_tag text) returns void language plpgsql as \$\$
declare t text; nc text[] := array['unit_team_org_id','place_text','supplier_confirmed_at','supplier_confirmed_by','receiver_confirmed_at','receiver_confirmed_by'];
begin
  delete from proof_snap.fps where tag = p_tag;
  foreach t in array array['team_demand_offers','team_demand_offer_terms','agency_client_connections','agency_client_request_shares',
    'agency_candidate_offers','booking_requests','booking_request_events','customer_requests','company_workers','workers','organizations',
    'companies','team_assignments','engagement_contexts','profiles','privacy_consent_events'] loop
    insert into proof_snap.fps values (p_tag, t, proof_snap.fp('public.'||t, nc));
  end loop;
  insert into proof_snap.fps values (p_tag, 'privacy_erasure_registry_v3(pre-existing rows)',
    proof_snap.fp('public.privacy_erasure_registry_v3', '{}', \$w\$ not (table_name = 'team_demand_offer_candidates' or (table_name = 'team_demand_offer_terms' and column_name in ('supplier_confirmed_by','receiver_confirmed_by'))) \$w\$));
end \$\$;" >/dev/null
# snap TAG [cat] [fp]: takes the snapshot(s) and ABORTS if one is empty (a failed snapshot must never pass vacuously).
snap() { local t="$1"; shift
  for k in "$@"; do
    if [ "$k" = cat ]; then su "select proof_snap.take('$t');" >"$LFD/snap" 2>&1; n=$(q "select count(*) from proof_snap.cat where tag='$t' and kind='proc';")
    else su "select proof_snap.take_fp('$t');" >"$LFD/snap" 2>&1; n=$(q "select count(*) from proof_snap.fps where tag='$t';"); fi
    case "$n" in ''|0|*[!0-9]*) echo "SNAPSHOT $t/$k FAILED:"; cat "$LFD/snap"; exit 1;; esac
  done; }
fpdiff() { q "select count(*) from (select * from proof_snap.fps where tag='$1') a full join (select * from proof_snap.fps where tag='$2') b using (tbl) where a.fp is distinct from b.fp;"; }
catlost() { q "select count(*) from proof_snap.cat b where b.tag = '$1' and not exists (select 1 from proof_snap.cat a where a.tag = '$2' and a.kind = b.kind and a.key = b.key and a.val = b.val);"; }
catnew() { q "select coalesce(string_agg(a.key, ',' order by a.key), '') from proof_snap.cat a where a.tag = '$2' and a.kind = '$3' and not exists (select 1 from proof_snap.cat b where b.tag = '$1' and b.kind = a.kind and b.key = a.key);"; }

snap base cat fp
ROWS_BEFORE=$(q "select (select count(*) from public.team_demand_offers)||'|'||(select count(*) from public.team_demand_offer_terms)||'|'||(select count(*) from public.agency_client_connections)||'|'||(select count(*) from public.agency_candidate_offers)||'|'||(select count(*) from public.booking_requests)||'|'||(select count(*) from public.privacy_erasure_registry_v3);")

# Supabase default privileges: every NEW table / function in public is granted to the API roles unless
# the migration revokes it — exactly the production condition the migrations' REVOKEs must handle.
su "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated, service_role;" >/dev/null

# ════════════════════════════════════════════════════════════════════════════
echo; echo "== A — APPLY (verbatim, in order, check_function_bodies ON)"
if $PSQL -v ON_ERROR_STOP=1 -f "$MIG1" >/dev/null 2>"$LFD/err"; then echo "  PASS  A1 20261209230000_company_offer_to_work_v1 applies cleanly on the baseline"; pass=$((pass+1)); else echo "  FAIL  A1 migration 1 did not apply:"; cat "$LFD/err"; fail=$((fail+1)); echo " RESULT: $pass passed, $fail failed"; exit 1; fi
if $PSQL -v ON_ERROR_STOP=1 -f "$MIG2" >/dev/null 2>"$LFD/err"; then echo "  PASS  A2 20261209233000_agency_open_need_candidates_v1 applies cleanly after it"; pass=$((pass+1)); else echo "  FAIL  A2 migration 2 did not apply:"; cat "$LFD/err"; fail=$((fail+1)); echo " RESULT: $pass passed, $fail failed"; exit 1; fi
snap applied cat fp
if $PSQL -v ON_ERROR_STOP=1 -f "$MIG1" >/dev/null 2>"$LFD/err"; then echo "  PASS  A3 migration 1 re-applies without error (idempotent)"; pass=$((pass+1)); else echo "  FAIL  A3 migration 1 re-apply: $(cat "$LFD/err")"; fail=$((fail+1)); fi
if $PSQL -v ON_ERROR_STOP=1 -f "$MIG2" >/dev/null 2>"$LFD/err"; then echo "  PASS  A4 migration 2 re-applies without error (idempotent)"; pass=$((pass+1)); else echo "  FAIL  A4 migration 2 re-apply: $(cat "$LFD/err")"; fail=$((fail+1)); fi
snap reapplied cat fp
check "A5 re-apply changes no catalog object (functions, ACLs, policies, constraints, triggers) vs first apply" "0|0" "$(catlost applied reapplied)|$(catlost reapplied applied)"
check "A6 re-apply changes no data (fingerprints identical) and adds no registry duplicate" "0|5" "$(fpdiff applied reapplied)|$(q "select count(*) from public.privacy_erasure_registry_v3 where table_name='team_demand_offer_candidates' or column_name in ('supplier_confirmed_by','receiver_confirmed_by');")"

# ════════════════════════════════════════════════════════════════════════════
echo; echo "== B — EFFECT ON EXISTING DATA AND OBJECTS"
check "B1 fingerprint of every pre-existing row in 16 touched/related tables unchanged by the apply" "0" "$(fpdiff base applied)"
check "B2 row counts unchanged (offers|terms|connections|candidate offers|bookings) and registry +5 rows" "5|1|1|0|1|6" "$(q "select (select count(*) from public.team_demand_offers)||'|'||(select count(*) from public.team_demand_offer_terms)||'|'||(select count(*) from public.agency_client_connections)||'|'||(select count(*) from public.agency_candidate_offers)||'|'||(select count(*) from public.booking_requests)||'|'||(select count(*) from public.privacy_erasure_registry_v3);")"
info "row counts before apply: $ROWS_BEFORE (offers|terms|connections|candidate offers|bookings|registry)"
check "B3 the pre-existing erasure-registry row is untouched" "1" "$(q "select count(*) from public.privacy_erasure_registry_v3 where table_name='team_demand_offer_terms' and column_name='proposed_by' and note='pre-existing row';")"
check "B4 new columns hold NULL on every existing row (unit|place|s_at|s_by|r_at|r_by)" "0|0|0|0|0|0" "$(q "select (select count(*) from public.team_demand_offers where unit_team_org_id is not null)||'|'||(select count(*) from public.team_demand_offer_terms where place_text is not null)||'|'||(select count(*) from public.team_demand_offer_terms where supplier_confirmed_at is not null)||'|'||(select count(*) from public.team_demand_offer_terms where supplier_confirmed_by is not null)||'|'||(select count(*) from public.team_demand_offer_terms where receiver_confirmed_at is not null)||'|'||(select count(*) from public.team_demand_offer_terms where receiver_confirmed_by is not null);")"
check "B5 the six new columns are nullable with NO default" "6|0|0" "$(q "select count(*)||'|'||count(*) filter (where is_nullable <> 'YES')||'|'||count(*) filter (where column_default is not null) from information_schema.columns where table_schema='public' and ((table_name='team_demand_offers' and column_name='unit_team_org_id') or (table_name='team_demand_offer_terms' and column_name in ('place_text','supplier_confirmed_at','supplier_confirmed_by','receiver_confirmed_at','receiver_confirmed_by')));")"
check "B6 no pre-existing function is replaced or re-granted (prosrc, secdef, search_path, ACL, volatility)" "0" "$(q "select count(*) from proof_snap.cat b where b.tag='base' and b.kind='proc' and not exists (select 1 from proof_snap.cat a where a.tag='applied' and a.kind='proc' and a.key=b.key and a.val=b.val);")"
check "B7 no pre-existing policy is changed or dropped" "0" "$(q "select count(*) from proof_snap.cat b where b.tag='base' and b.kind='policy' and not exists (select 1 from proof_snap.cat a where a.tag='applied' and a.kind='policy' and a.key=b.key and a.val=b.val);")"
check "B8 no pre-existing table ACL / RLS flag is changed" "0" "$(q "select count(*) from proof_snap.cat b where b.tag='base' and b.kind='table' and not exists (select 1 from proof_snap.cat a where a.tag='applied' and a.kind='table' and a.key=b.key and a.val=b.val);")"
check "B9 no pre-existing constraint or trigger is changed or dropped" "0" "$(q "select count(*) from proof_snap.cat b where b.tag='base' and b.kind in ('constraint','trigger') and not exists (select 1 from proof_snap.cat a where a.tag='applied' and a.kind=b.kind and a.key=b.key and a.val=b.val);")"
check "B10 exactly the 15 announced functions are new" "add_offer_candidate_v1(uuid,uuid),confirm_team_demand_offer_terms_v1(uuid,integer),hand_off_team_demand_offer_v2(uuid,uuid,uuid,uuid),list_my_offer_candidacies_v1(),list_offer_candidates_v1(uuid),list_offer_crew_options_v1(uuid),list_team_demand_offer_terms_v2(uuid),name_team_demand_offer_unit_v1(uuid,uuid),offer_agency_company_v1(uuid),offer_candidate_available_v1(uuid,uuid),offer_crew_eligible_v1(uuid,uuid),propose_team_demand_offer_terms_v2(uuid,integer,text,date,date,text,text,text),select_offer_candidate_v1(uuid,text),team_demand_offer_progress_v1(uuid),withdraw_offer_candidate_v1(uuid)" "$(catnew base applied proc)"
check "B11 no new policy anywhere; the one new table" "|team_demand_offer_candidates" "$(catnew base applied policy)|$(catnew base applied table)"

# ════════════════════════════════════════════════════════════════════════════
echo; echo "== C — SECURITY OF EVERY NEW OBJECT"
RPCS="propose_team_demand_offer_terms_v2(uuid,integer,text,date,date,text,text,text) list_team_demand_offer_terms_v2(uuid) confirm_team_demand_offer_terms_v1(uuid,integer) list_offer_crew_options_v1(uuid) name_team_demand_offer_unit_v1(uuid,uuid) team_demand_offer_progress_v1(uuid) hand_off_team_demand_offer_v2(uuid,uuid,uuid,uuid) add_offer_candidate_v1(uuid,uuid) withdraw_offer_candidate_v1(uuid) list_my_offer_candidacies_v1() list_offer_candidates_v1(uuid) select_offer_candidate_v1(uuid,text)"
INTERNAL="offer_crew_eligible_v1(uuid,uuid) offer_agency_company_v1(uuid) offer_candidate_available_v1(uuid,uuid)"
acl() { q "select p.prosecdef||'|'||coalesce('search_path=public' = any(p.proconfig), false)||'|'||has_function_privilege('anon', p.oid, 'EXECUTE')||'|'||(p.proacl is null or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0))||'|'||has_function_privilege('authenticated', p.oid, 'EXECUTE') from pg_proc p where p.oid = 'public.$1'::regprocedure;"; }
for f in $RPCS; do check "C1 $f: secdef|search_path=public|anon EXEC|PUBLIC EXEC|authenticated EXEC" "true|true|false|false|true" "$(acl "$f")"; done
for f in $INTERNAL; do check "C2 internal $f: secdef|search_path=public|anon|PUBLIC|authenticated" "true|true|false|false|false" "$(acl "$f")"; done
Z=00000000-0000-0000-0000-000000000000
for call in "propose_team_demand_offer_terms_v2('$Z',1)" "list_team_demand_offer_terms_v2('$Z')" "confirm_team_demand_offer_terms_v1('$Z',1)" \
            "list_offer_crew_options_v1('$Z')" "name_team_demand_offer_unit_v1('$Z','$Z')" "team_demand_offer_progress_v1('$Z')" \
            "hand_off_team_demand_offer_v2('$Z','$Z')" "add_offer_candidate_v1('$Z','$Z')" "withdraw_offer_candidate_v1('$Z')" \
            "list_my_offer_candidacies_v1()" "list_offer_candidates_v1('$Z')" "select_offer_candidate_v1('$Z')" \
            "offer_crew_eligible_v1('$Z','$Z')" "offer_agency_company_v1('$Z')" "offer_candidate_available_v1('$Z','$Z')"; do
  has "C3 anon calls $call -> permission denied" 'permission denied for function' "$(as anon "select * from public.$call;")"
done
for call in "offer_crew_eligible_v1('$OE','$BR1')" "offer_agency_company_v1('a1000000-0000-0000-0000-00000000000a')" "offer_candidate_available_v1('$AGA','$(w 1)')"; do
  has "C4 authenticated (the agency owner) calls internal $call -> permission denied" 'permission denied for function' "$(as $PA "select public.$call;")"
done
for call in "list_my_offer_candidacies_v1()" "list_offer_candidates_v1('$OA')" "team_demand_offer_progress_v1('$OE')"; do
  has "C5 signed-in role with no user id: $call -> Not authenticated" 'Not authenticated' "$(as '' "select * from public.$call;")"
done
check "C6 team_demand_offer_candidates: RLS enabled|forced|policies" "true|true|0" "$(q "select c.relrowsecurity||'|'||c.relforcerowsecurity||'|'||(select count(*) from pg_policy where polrelid=c.oid) from pg_class c where c.oid='public.team_demand_offer_candidates'::regclass;")"
check "C7 no table privilege for anon / authenticated / PUBLIC (despite default privileges)" "false|false|false|false|false|false|0" "$(q "select has_table_privilege('authenticated','public.team_demand_offer_candidates','select')||'|'||has_table_privilege('authenticated','public.team_demand_offer_candidates','insert')||'|'||has_table_privilege('authenticated','public.team_demand_offer_candidates','update')||'|'||has_table_privilege('authenticated','public.team_demand_offer_candidates','delete')||'|'||has_table_privilege('anon','public.team_demand_offer_candidates','select')||'|'||has_table_privilege('anon','public.team_demand_offer_candidates','insert')||'|'||(select count(*) from pg_class c, aclexplode(c.relacl) a where c.oid='public.team_demand_offer_candidates'::regclass and a.grantee=0);")"

# ════════════════════════════════════════════════════════════════════════════
echo; echo "== D — AGENCY NAMED CANDIDATES ON AN OPEN NEED (through the RPCs, as each role)"
RA=$(as $PA "select public.add_offer_candidate_v1('$OA','$(w 1)');"); C1=$(cid "$RA")
has "D1 Alpha's owner adds its rostered, discoverable worker W1 to its company offer: added" '"outcome": *"added"' "$RA"
has "D2 adding W1 again: already_added (same candidate)" "already_added.*$C1" "$(as $PA "select public.add_offer_candidate_v1('$OA','$(w 1)');")"
has "D3 a consenting worker NOT on Alpha's roster: worker_not_on_roster" 'worker_not_on_roster' "$(as $PA "select public.add_offer_candidate_v1('$OA','$WOFF');")"
has "D4 a PAUSED roster worker: worker_not_on_roster" 'worker_not_on_roster' "$(as $PA "select public.add_offer_candidate_v1('$OA','$WPA');")"
has "D5 Beta's roster worker on Alpha's offer: worker_not_on_roster" 'worker_not_on_roster' "$(as $PA "select public.add_offer_candidate_v1('$OA','$WB');")"
has "D6 an active roster worker WITHOUT discoverability consent: worker_not_discoverable" 'worker_not_discoverable' "$(as $PA "select public.add_offer_candidate_v1('$OA','$WND');")"
has "D7 NULL worker: worker_not_on_roster" 'worker_not_on_roster' "$(as $PA "select public.add_offer_candidate_v1('$OA',null);")"
has "D8 Alpha's org MANAGER (not the company owner) cannot add" 'Not authorized to propose' "$(as $PAM "select public.add_offer_candidate_v1('$OA','$(w 2)');")"
has "D9 Beta's owner cannot add to Alpha's offer" 'Not authorized to propose' "$(as $PB "select public.add_offer_candidate_v1('$OA','$(w 2)');")"
has "D10 the client cannot add" 'Not authorized to propose' "$(as $PC "select public.add_offer_candidate_v1('$OA','$(w 2)');")"
has "D11 a stranger cannot add" 'Not authorized to propose' "$(as $PX "select public.add_offer_candidate_v1('$OA','$(w 2)');")"
has "D12 non-agency supplier on its own company offer: not_an_agency_offer" 'not_an_agency_offer' "$(as $PS "select public.add_offer_candidate_v1('$OE','e1000000-0000-0000-0000-000000000001');")"
has "D13 a stranger on that non-agency offer learns nothing (same 42501 as a missing offer)" 'Not authorized to propose' "$(as $PX "select public.add_offer_candidate_v1('$OE','e1000000-0000-0000-0000-000000000001');")"
has "D14 nonexistent offer: Not authorized (no oracle)" 'Not authorized to propose' "$(as $PA "select public.add_offer_candidate_v1('$Z','$(w 1)');")"
RB_=$(as $PB "select public.add_offer_candidate_v1('$OB','$WB');"); CB=$(cid "$RB_")
has "D15 Beta (agency by DECLARED ORG-2 role, no staffing type) adds its own worker to its offer: added" '"outcome": *"added"' "$RB_"
declare -A C; C[1]=$C1
for n in 2 3 4 5 6 7 8 9 10; do C[$n]=$(cid "$(as $PA "select public.add_offer_candidate_v1('$OA','$(w $n)');")"); done
check "D16 ten open candidates on Alpha's offer" "10" "$(q "select count(*) from public.team_demand_offer_candidates where offer_id='$OA' and status='offered';")"
has "D17 the 11th open candidate is refused: candidate_limit_reached" 'candidate_limit_reached' "$(as $PA "select public.add_offer_candidate_v1('$OA','$(w 11)');")"
check "D18 refusals wrote nothing (Alpha 10 rows, Beta 1 row, audit rows = 11 adds)" "10|1|11" "$(q "select (select count(*) from public.team_demand_offer_candidates where offer_id='$OA')||'|'||(select count(*) from public.team_demand_offer_candidates where offer_id='$OB')||'|'||(select count(*) from public.audit_logs where action='offer_candidate_added_v1');")"

echo "  -- who reads what"
check "D19 Alpha's owner lists 10 rows with its own workers' display names" "10|10" "$(as $PA "select count(*)||'|'||count(*) filter (where label like 'Secretname Worker%') from public.list_offer_candidates_v1('$OA');")"
check "D20 Beta's owner reads NOTHING of Alpha's offer" "0" "$(as $PB "select count(*) from public.list_offer_candidates_v1('$OA');")"
check "D21 Alpha's owner reads NOTHING of Beta's offer" "0" "$(as $PA "select count(*) from public.list_offer_candidates_v1('$OB');")"
check "D22 Alpha's org manager (supplier side, not owner) reads nothing" "0" "$(as $PAM "select count(*) from public.list_offer_candidates_v1('$OA');")"
check "D23 a stranger reads nothing" "0" "$(as $PX "select count(*) from public.list_offer_candidates_v1('$OA');")"
check "D24 a candidate worker reads nothing through the party list" "0" "$(as $(wp 1) "select count(*) from public.list_offer_candidates_v1('$OA');")"
check "D25 the client reads 10 candidates on Alpha's offer and 1 on Beta's" "10|1" "$(as $PC "select (select count(*) from public.list_offer_candidates_v1('$OA'))||'|'||(select count(*) from public.list_offer_candidates_v1('$OB'));")"
check "D26 the client's org manager (demand access) reads them too" "10" "$(as $PCM "select count(*) from public.list_offer_candidates_v1('$OA');")"
CLR=$(as $PC "select label||'|'||status||'|'||experience_years||'|'||work_country||'|'||availability||'|'||available_from||'|'||languages::text||'|'||skills::text||'|'||coalesce(booking_status,'-')||'|'||available from public.list_offer_candidates_v1('$OA') where candidate_id='$C1';")
check "D27 the client sees W1 as a pseudonym with professional facts only" "$(pseudo "$C1")|offered|3|LT|available_now|2026-12-15|[{\"lang\": \"en\", \"level\": \"B2\"}, {\"lang\": \"lt\", \"level\": \"native\"}]|[{\"slug\": \"fitting\", \"confirmed\": false}, {\"slug\": \"welding\", \"confirmed\": true}]|-|true" "$CLR"
ALLC=$(as $PC "select coalesce(json_agg(t),'[]') from public.list_offer_candidates_v1('$OA') t;")$(as $PC "select coalesce(json_agg(t),'[]') from public.list_offer_candidates_v1('$OB') t;")
check "D28 every label the client reads is 'Candidate XXXXXX'" "0" "$(as $PC "select count(*) from public.list_offer_candidates_v1('$OA') where label !~ '^Candidate [0-9A-F]{6}\$';")"
hasnt "D29 no name, e-mail, worker id or profile id anywhere in the client's candidate output" 'Secretname|@|b1000000|b0000000' "$ALLC"
check "D30 the RPC's result columns carry no identity/contact column" "0" "$(q "select count(*) from pg_proc p, unnest(p.proargnames) a where p.oid='public.list_offer_candidates_v1(uuid)'::regprocedure and a ~* '(worker_id|profile|name|email|phone|contact|photo|avatar|bio|headline|document|address)';")"
has "D31 client: direct SELECT on team_demand_offer_candidates -> permission denied" 'permission denied for table' "$(as $PC "select count(*) from public.team_demand_offer_candidates;")"
has "D32 agency owner: direct SELECT -> permission denied" 'permission denied for table' "$(as $PA "select count(*) from public.team_demand_offer_candidates;")"
has "D33 agency owner: direct INSERT -> permission denied" 'permission denied for table' "$(as $PA "insert into public.team_demand_offer_candidates(offer_id, worker_id) values ('$OA','$(w 11)');")"
has "D34 worker: direct UPDATE of own candidacy -> permission denied" 'permission denied for table' "$(as $(wp 1) "update public.team_demand_offer_candidates set status='selected';")"
check "D35 before any choice the client reads no candidate offer / booking / connection rows of Alpha's" "0|0|0" "$(as $PC "select (select count(*) from public.agency_candidate_offers)||'|'||(select count(*) from public.booking_requests where worker_id='$(w 1)')||'|'||(select count(*) from public.agency_client_connections where status='active');")"

echo "  -- the worker's own view and 'do not propose me'"
MY=$(as $(wp 1) "select agency_name||'|'||role||'|'||status||'|'||coalesce(booking_status,'-') from public.list_my_offer_candidacies_v1();")
check "D36 W1 sees its own candidacy: agency, the need's heading, status; no booking yet" "Agency Alpha|Welders for a hull section|offered|-" "$MY"
hasnt "D37 W1's view never names the client" 'Clientco|client-private' "$(as $(wp 1) "select coalesce(json_agg(t),'[]') from public.list_my_offer_candidacies_v1() t;")"
check "D38 a consenting worker never proposed sees nothing; the stranger sees nothing" "0|0" "$(as $PWOFF "select count(*) from public.list_my_offer_candidacies_v1();")|$(as $PX "select count(*) from public.list_my_offer_candidacies_v1();")"
check "D39 the agency owner (not a worker) sees nothing in the worker list" "0" "$(as $PA "select count(*) from public.list_my_offer_candidacies_v1();")"
check "D40 W2 withdraws itself ('do not propose me')" "withdrawn" "$(as $(wp 2) "select public.withdraw_offer_candidate_v1('${C[2]}');")"
check "D41 withdrawal is idempotent" "already_withdrawn" "$(as $(wp 2) "select public.withdraw_offer_candidate_v1('${C[2]}');")"
has "D42 another worker (W1) cannot withdraw W3" 'Not authorized to withdraw' "$(as $(wp 1) "select public.withdraw_offer_candidate_v1('${C[3]}');")"
has "D43 Beta's owner cannot withdraw Alpha's candidate" 'Not authorized to withdraw' "$(as $PB "select public.withdraw_offer_candidate_v1('${C[3]}');")"
has "D44 the client cannot withdraw a candidate" 'Not authorized to withdraw' "$(as $PC "select public.withdraw_offer_candidate_v1('${C[3]}');")"
has "D45 Alpha's org manager (not owner) cannot withdraw" 'Not authorized to withdraw' "$(as $PAM "select public.withdraw_offer_candidate_v1('${C[3]}');")"
check "D46 Alpha's owner withdraws W4" "withdrawn" "$(as $PA "select public.withdraw_offer_candidate_v1('${C[4]}');")"
check "D47 audit records who withdrew (worker|agency)" "worker|agency" "$(q "select string_agg(payload->>'by', '|' order by occurred_at, payload->>'by' desc) from public.audit_logs where action='offer_candidate_withdrawn_v1';")"
check "D48 the client no longer sees the withdrawn two (8 left); the agency keeps 10 rows" "8|10" "$(as $PC "select count(*) from public.list_offer_candidates_v1('$OA');")|$(as $PA "select count(*) from public.list_offer_candidates_v1('$OA');")"
check "D49 W2's own list shows its withdrawal" "withdrawn|true" "$(as $(wp 2) "select status||'|'||(withdrawn_at is not null) from public.list_my_offer_candidacies_v1();")"
C[11]=$(cid "$(as $PA "select public.add_offer_candidate_v1('$OA','$(w 11)');")")
check "D50 the freed place takes W11 (cap counts OPEN candidates)" "9" "$(q "select count(*) from public.team_demand_offer_candidates where offer_id='$OA' and status='offered';")"
has "D51 after W2 said 'do not propose me', Alpha cannot re-add W2 to the SAME offer" 'worker_declined' "$(as $PA "select public.add_offer_candidate_v1('$OA','$(w 2)');")"
check "D51b ...and nothing was written" "1" "$(q "select count(*) from public.team_demand_offer_candidates where offer_id='$OA' and worker_id='$(w 2)';")"
check "D51c the worker's own withdrawal is recorded as theirs; the agency's is not" "true|false" "$(q "select (select withdrawn_by_worker::text from public.team_demand_offer_candidates where id='${C[2]}')||'|'||(select withdrawn_by_worker::text from public.team_demand_offer_candidates where id='${C[4]}');")"

# Review S1: the worker's "no" holds for this agency on this NEED — a re-offer
# (withdraw the offer, offer again on the same need) does not reset it.
OA2=0a000000-0000-0000-0000-0000000000a2
su "update public.team_demand_offers set status='withdrawn' where id='$OA';
    create temp table oa2 as select * from public.team_demand_offers where id='$OA';
    update oa2 set id='$OA2', status='offered';
    insert into public.team_demand_offers select * from oa2;" >/dev/null
has "D51d Alpha re-offers on the same need: W2's 'do not propose me' still holds (worker_declined)" 'worker_declined' "$(as $PA "select public.add_offer_candidate_v1('$OA2','$(w 2)');")"
check "D51e ...nothing written; W4 (withdrawn by the agency, not by the worker) can be proposed on the re-offer" "0|added" "$(q "select count(*) from public.team_demand_offer_candidates where offer_id='$OA2' and worker_id='$(w 2)';")|$(jv outcome "$(as $PA "select public.add_offer_candidate_v1('$OA2','$(w 4)');")")"
su "delete from public.audit_logs where action='offer_candidate_added_v1' and entity_id='$OA2';
    delete from public.team_demand_offer_candidates where offer_id='$OA2';
    delete from public.team_demand_offers where id='$OA2';
    update public.team_demand_offers set status='offered' where id='$OA';" >/dev/null
check "D51f the worker records their own 'no' on a row the agency withdrew first" "already_withdrawn|true" "$(as $(wp 4) "select public.withdraw_offer_candidate_v1('${C[4]}');")|$(q "select withdrawn_by_worker::text from public.team_demand_offer_candidates where id='${C[4]}';")"
has "D51g ...and from then on Alpha cannot re-add W4 on this need" 'worker_declined' "$(as $PA "select public.add_offer_candidate_v1('$OA','$(w 4)');")"

echo "  -- consent withdrawn / offer no longer open"
su "insert into public.privacy_consent_events (user_id, purpose, action, consent_text_version) values ('$(wp 5)','profile_discoverability','withdrawn','2026-07-11.v1');" >/dev/null
check "D52 W5 withdrew discoverability: hidden from the client, kept for the agency as unavailable" "0|false" "$(as $PC "select count(*) from public.list_offer_candidates_v1('$OA') where candidate_id='${C[5]}';")|$(as $PA "select available::text from public.list_offer_candidates_v1('$OA') where candidate_id='${C[5]}';")"
has "D53 choosing W5 now: candidate_not_available" 'candidate_not_available' "$(as $PC "select public.select_offer_candidate_v1('${C[5]}');")"
su "update public.team_demand_offers set status='withdrawn' where id='$OB';" >/dev/null
check "D54 Beta's offer withdrawn: the client sees none of its open candidates" "0" "$(as $PC "select count(*) from public.list_offer_candidates_v1('$OB');")"
has "D55 adding to a withdrawn offer: offer_not_open" 'offer_not_open' "$(as $PB "select public.add_offer_candidate_v1('$OB','$WB');")"
has "D56 choosing on a withdrawn offer: candidate_not_open" 'candidate_not_open' "$(as $PC "select public.select_offer_candidate_v1('$CB');")"
su "update public.team_demand_offers set status='offered' where id='$OB';" >/dev/null

echo "  -- the client's choice"
ACT_CONN="select count(*) from public.agency_client_connections where agency_company_id='$AGA' and client_company_id='$CL' and status='active'"
has "D57 Beta's owner cannot choose Alpha's candidate" 'Not authorized to choose' "$(as $PB "select public.select_offer_candidate_v1('$C1');")"
has "D58 Alpha's owner cannot choose its own candidate" 'Not authorized to choose' "$(as $PA "select public.select_offer_candidate_v1('$C1');")"
has "D59 the worker cannot choose itself" 'Not authorized to choose' "$(as $(wp 1) "select public.select_offer_candidate_v1('$C1');")"
has "D60 a stranger cannot choose" 'Not authorized to choose' "$(as $PX "select public.select_offer_candidate_v1('$C1');")"
has "D61 anon cannot choose" 'permission denied for function' "$(as anon "select public.select_offer_candidate_v1('$C1');")"
has "D62 the client's org manager (receiver, not the need's poster) is refused up front: not_need_owner" 'not_need_owner' "$(as $PCM "select public.select_offer_candidate_v1('$C1');")"
check "D62b can_select: true for the need's poster, false for the client's org manager and the agency" "true|false|false" "$(as $PC "select bool_or(can_select)::text from public.list_offer_candidates_v1('$OA');")|$(as $PCM "select bool_or(can_select)::text from public.list_offer_candidates_v1('$OA');")|$(as $PA "select bool_or(can_select)::text from public.list_offer_candidates_v1('$OA');")"
check "D63 ...and that refusal leaves no residue (no connection, share, candidate offer, booking; candidate still offered)" "0|0|0|0|offered" "$(q "$ACT_CONN")|$(q "select count(*) from public.agency_client_request_shares")|$(q "select count(*) from public.agency_candidate_offers")|$(q "select count(*) from public.booking_requests where worker_id='$(w 1)'")|$(q "select status from public.team_demand_offer_candidates where id='$C1'")"
su "update public.customer_requests set status='closed' where id='$R';" >/dev/null
has "D64 need closed: demand_closed" 'demand_closed' "$(as $PC "select public.select_offer_candidate_v1('${C[6]}');")"
su "update public.customer_requests set status='submitted' where id='$R';" >/dev/null
SEL=$(as $PC "select public.select_offer_candidate_v1('$C1', 'Start 2027-01-10');")
has "D65 the client (need owner + company owner) chooses W1: selected" '"outcome": *"selected"' "$SEL"
ACO=$(jv candidate_offer_id "$SEL"); BK=$(jv booking_id "$SEL")
hasnt "D66 the choice's answer carries no name / worker id" 'Secretname|b1000000|b0000000' "$SEL"
has "D66b review N2: the client's org manager on the CHOSEN candidate is still refused not_need_owner (no ids back)" 'not_need_owner' "$(as $PCM "select public.select_offer_candidate_v1('$C1');")"
CONN=$(q "select id from public.agency_client_connections where agency_company_id='$AGA' and client_company_id='$CL' and status='active';")
check "D67 a NEW active standing connection Alpha<->Client (the old REVOKED one is not reused)" "1|active|$PC|true|1" "$(q "$ACT_CONN")|$(q "select status||'|'||accepted_by||'|'||(accepted_at is not null) from public.agency_client_connections where id='$CONN';")|$(q "select count(*) from public.agency_client_connections where id='ac000000-0000-0000-0000-000000000001' and status='revoked'")"
check "D68 its invited_email is the non-routable marker, never a person's address" "open-need+$(printf '%s' "$CL" | tr -d '-')@connection.invalid" "$(q "select invited_email from public.agency_client_connections where id='$CONN';")"
check "D69 one active need share on that connection for this need" "1|$R" "$(q "select count(*)||'|'||min(request_id::text) from public.agency_client_request_shares where connection_id='$CONN' and status='active';")"
check "D70 a STANDARD candidate offer: Alpha's, for W1, accepted, with the booking, created_by Alpha's owner" "$AGA|$CL|$R|$(w 1)|accepted|$BK|$PA|$PC" "$(q "select agency_company_id||'|'||client_company_id||'|'||request_id||'|'||worker_id||'|'||status||'|'||booking_id||'|'||created_by||'|'||decided_by from public.agency_candidate_offers where id='$ACO';")"
check "D71 the booking is PROPOSED to the worker (nobody accepted for them), owned by the client, one 'proposed' event" "proposed|$PC|$R|$(w 1)|welder|1" "$(q "select b.status||'|'||b.owner_id||'|'||b.request_id||'|'||b.worker_id||'|'||b.role_text||'|'||(select count(*) from public.booking_request_events e where e.booking_request_id=b.id and e.event_type='proposed') from public.booking_requests b where b.id='$BK';")"
check "D72 the candidate is 'selected', by the client, linked to the candidate offer" "selected|$PC|$ACO" "$(q "select status||'|'||selected_by||'|'||candidate_offer_id from public.team_demand_offer_candidates where id='$C1';")"
check "D73 no engagement / assignment was created by the choice" "0|0" "$(q "select count(*) from public.engagement_contexts where profile_id='$(wp 1)'")|$(q "select count(*) from public.team_assignments")"
CLR2=$(as $PC "select label||'|'||status||'|'||coalesce(booking_status,'-') from public.list_offer_candidates_v1('$OA') where candidate_id='$C1';")
check "D74 after the choice the client still sees only the pseudonym (+ booking state)" "$(pseudo "$C1")|selected|proposed" "$CLR2"
hasnt "D75 after the choice: still no name / e-mail / worker id in the client's candidate output" 'Secretname|@|b1000000|b0000000' "$(as $PC "select coalesce(json_agg(t),'[]') from public.list_offer_candidates_v1('$OA') t;")"
check "D76 the worker sees it was chosen and the booking awaits its answer" "selected|proposed" "$(as $(wp 1) "select status||'|'||booking_status from public.list_my_offer_candidacies_v1();")"
check "D77 choosing again is idempotent (same candidate offer + booking)" "already_selected|$ACO|$BK" "$(r=$(as $PC "select public.select_offer_candidate_v1('$C1');"); printf '%s|%s|%s' "$(printf '%s' "$r" | sed -n 's/.*"outcome": *"\([a-z_]*\)".*/\1/p')" "$(jv candidate_offer_id "$r")" "$(jv booking_id "$r")")"
has "D78 a chosen candidate cannot be withdrawn by the agency" 'candidate_already_selected' "$(as $PA "select public.withdraw_offer_candidate_v1('$C1');")"
has "D79 ...nor by the worker (from here it is the worker's booking decision)" 'candidate_already_selected' "$(as $(wp 1) "select public.withdraw_offer_candidate_v1('$C1');")"
has "D80 the client chooses a second candidate (W3)" '"outcome": *"selected"' "$(as $PC "select public.select_offer_candidate_v1('${C[3]}');")"
check "D81 ...reusing the SAME connection and share (1 active connection, 1 share, 2 candidate offers)" "1|1|2" "$(q "$ACT_CONN")|$(q "select count(*) from public.agency_client_request_shares")|$(q "select count(*) from public.agency_candidate_offers")"
check "D82 Beta still reads nothing of Alpha's offer and holds no connection to the client" "0|0" "$(as $PB "select count(*) from public.list_offer_candidates_v1('$OA');")|$(as $PB "select count(*) from public.agency_client_connections;")"
check "D83 the stranger reads no connection, share, candidate offer or booking" "0|0|0|0" "$(as $PX "select (select count(*) from public.agency_client_connections)||'|'||(select count(*) from public.agency_client_request_shares)||'|'||(select count(*) from public.agency_candidate_offers)||'|'||(select count(*) from public.booking_requests);")"
check "D84 Alpha (its own party) reads the new connection and sees only the marker as the address" "1|open-need+$(printf '%s' "$CL" | tr -d '-')@connection.invalid" "$(as $PA "select count(*)||'|'||min(invited_email) from public.agency_client_connections where status='active';")"
info "D85 the client can read worker_id through the EXISTING booking_requests / agency_candidate_offers RLS after choosing: booking.worker_id=$(as $PC "select worker_id from public.booking_requests where id='$BK';"), candidate_offer.worker_id=$(as $PC "select worker_id from public.agency_candidate_offers where id='$ACO';") (resolving it to a name is the job of caller_has_worker_relation_v1 / workers+profiles RLS, which this proof stubs without RLS and does NOT evaluate)"

# ════════════════════════════════════════════════════════════════════════════
echo; echo "== E — COMPANY OFFER TO WORK (Supplier Works -> Client, need RE)"
has "E1 the supplier proposes v2 terms with a place while the offer is still 'offered'" '"version": *2' "$(as $PS "select public.propose_team_demand_offer_terms_v2('$OE', 2, '32 EUR/h', '2027-02-01', '2027-04-30', 'Pipe fitting, deck 3', 'PPE by supplier', 'Klaipeda shipyard, dock 2');")"
check "E2 the client lists v2 with the place and no confirmation; v1 is superseded" "2|supplier|false|Klaipeda shipyard, dock 2|proposed|false|false|false;1|supplier|superseded" "$(as $PC "select string_agg(version||'|'||proposed_side||case when version=2 then '|'||mine||'|'||place_text||'|'||status||'|'||supplier_confirmed||'|'||receiver_confirmed||'|'||confirmed_by_me else '|'||status end, ';' order by version desc) from public.list_team_demand_offer_terms_v2('$OE');")"
check "E3 a stranger / another agency list nothing" "0|0" "$(as $PX "select count(*) from public.list_team_demand_offer_terms_v2('$OE');")|$(as $PB "select count(*) from public.list_team_demand_offer_terms_v2('$OE');")"
has "E4 a stranger cannot propose terms" 'Not authorized to negotiate' "$(as $PX "select public.propose_team_demand_offer_terms_v2('$OE', 2);")"
has "E5 empty terms refused" 'terms_empty' "$(as $PS "select public.propose_team_demand_offer_terms_v2('$OE');")"
has "E6 end before start refused" 'terms_invalid' "$(as $PS "select public.propose_team_demand_offer_terms_v2('$OE', null, null, '2027-05-01', '2027-04-01');")"
has "E7 confirming before the client's preliminary yes: offer_not_accepted" 'offer_not_accepted' "$(as $PS "select public.confirm_team_demand_offer_terms_v1('$OE', 2);")"
check "E8 the client's preliminary yes through the EXISTING respond_team_demand_offer_v1" "accepted" "$(as $PC "select public.respond_team_demand_offer_v1('$OE','accept');")"
has "E9 after the yes the old v1 proposal door still refuses (unchanged): offer_not_open" 'offer_not_open' "$(as $PC "select public.propose_team_demand_offer_terms_v1('$OE', 3);")"
has "E10 after the yes the client counter-proposes v3 through v2" '"version": *3' "$(as $PC "select public.propose_team_demand_offer_terms_v2('$OE', 3, '30 EUR/h', '2027-02-01', '2027-04-30', 'Pipe fitting, deck 3', null, 'Klaipeda shipyard, dock 2');")"
has "E11 confirming the version no longer on screen (v2): terms_changed" 'terms_changed' "$(as $PS "select public.confirm_team_demand_offer_terms_v1('$OE', 2);")"
has "E12 a stranger cannot confirm" 'Not authorized to confirm' "$(as $PX "select public.confirm_team_demand_offer_terms_v1('$OE', 3);")"
has "E13 another agency's owner cannot confirm" 'Not authorized to confirm' "$(as $PB "select public.confirm_team_demand_offer_terms_v1('$OE', 3);")"
has "E14 the supplier confirms v3: confirmed (not yet agreed)" '"outcome": *"confirmed"' "$(as $PS "select public.confirm_team_demand_offer_terms_v1('$OE', 3);")"
has "E15 confirming twice: already_confirmed" 'already_confirmed' "$(as $PS "select public.confirm_team_demand_offer_terms_v1('$OE', 3);")"
check "E16 each side confirms for itself only: supplier yes, receiver no" "true|false|false" "$(as $PS "select supplier_confirmed||'|'||receiver_confirmed||'|'||agreed from public.team_demand_offer_progress_v1('$OE');")"
check "E17 progress: parties only (stranger / other agency get 0 rows)" "0|0" "$(as $PX "select count(*) from public.team_demand_offer_progress_v1('$OE');")|$(as $PB "select count(*) from public.team_demand_offer_progress_v1('$OE');")"
has "E18 hand-off before both confirmed: terms_not_agreed" 'terms_not_agreed' "$(as $PC "select public.hand_off_team_demand_offer_v2('$OE','$PROJ');")"
has "E19 the client confirms the SAME version: agreed" '"outcome": *"agreed"' "$(as $PC "select public.confirm_team_demand_offer_terms_v1('$OE', 3);")"
check "E20 v3 is accepted, both confirmations and confirmers stored" "accepted|$PS|$PC" "$(q "select status||'|'||supplier_confirmed_by||'|'||receiver_confirmed_by from public.team_demand_offer_terms where offer_id='$OE' and version=3;")"
has "E21 agreed but no crew named: unit_not_named" 'unit_not_named' "$(as $PC "select public.hand_off_team_demand_offer_v2('$OE','$PROJ');")"
check "E22 crew options: the supplier sees only its eligible brigade; the client sees none" "$BR1|Crew One Brigade|2|0" "$(as $PS "select string_agg(unit_team_org_id||'|'||name||'|'||member_count, ';') from public.list_offer_crew_options_v1('$OE');")|$(as $PC "select count(*) from public.list_offer_crew_options_v1('$OE');")"
has "E23 the client cannot name the crew" 'Not authorized to name' "$(as $PC "select public.name_team_demand_offer_unit_v1('$OE','$BR1');")"
has "E24 a stranger cannot name the crew" 'Not authorized to name' "$(as $PX "select public.name_team_demand_offer_unit_v1('$OE','$BR1');")"
has "E25 a brigade with no active member: unit_has_no_members" 'unit_has_no_members' "$(as $PS "select public.name_team_demand_offer_unit_v1('$OE','$BREMPTY');")"
has "E26 another owner's brigade: unit_not_yours" 'unit_not_yours' "$(as $PS "select public.name_team_demand_offer_unit_v1('$OE','$BRFOREIGN');")"
has "E27 the owner's brigade whose members are on ANOTHER company's roster: unit_not_of_company" 'unit_not_of_company' "$(as $PS "select public.name_team_demand_offer_unit_v1('$OE','$BROTHER');")"
has "E28 a company organization as the crew: unit_not_yours" 'unit_not_yours' "$(as $PS "select public.name_team_demand_offer_unit_v1('$OE','5a000000-0000-0000-0000-00000000000b');")"
has "E29 NULL crew: unit_not_yours" 'unit_not_yours' "$(as $PS "select public.name_team_demand_offer_unit_v1('$OE',null);")"
has "E30 naming a crew on a BRIGADE offer: not_an_organization_offer" 'not_an_organization_offer' "$(as $PS "select public.name_team_demand_offer_unit_v1('$OT','$BR1');")"
check "E31 no refusal changed the offer (crew still NULL, still agreed)" "|true" "$(q "select coalesce(unit_team_org_id::text,'') from public.team_demand_offers where id='$OE';")|$(as $PC "select agreed::text from public.team_demand_offer_progress_v1('$OE');")"
has "E32 the supplier names its eligible crew AFTER agreement: confirmations cleared" '"confirmations_cleared": *true.*"outcome": *"named"|"outcome": *"named".*"confirmations_cleared": *true' "$(as $PS "select public.name_team_demand_offer_unit_v1('$OE','$BR1');")"
check "E33 both confirmations are gone; the progress names the crew and its size" "true|Crew One Brigade|2|false|false|false" "$(as $PC "select unit_named||'|'||unit_name||'|'||unit_member_count||'|'||supplier_confirmed||'|'||receiver_confirmed||'|'||agreed from public.team_demand_offer_progress_v1('$OE');")"
has "E34 naming the same crew again: unchanged" '"outcome": *"unchanged"' "$(as $PS "select public.name_team_demand_offer_unit_v1('$OE','$BR1');")"
has "E35 hand-off with the crew but confirmations cleared: terms_not_agreed" 'terms_not_agreed' "$(as $PC "select public.hand_off_team_demand_offer_v2('$OE','$PROJ');")"
as $PS "select public.confirm_team_demand_offer_terms_v1('$OE', 3);" >/dev/null
has "E36 both re-confirm v3 (crew included): agreed" '"outcome": *"agreed"' "$(as $PC "select public.confirm_team_demand_offer_terms_v1('$OE', 3);")"
has "E37 a NEWER version after agreement (supplier v4)" '"version": *4' "$(as $PS "select public.propose_team_demand_offer_terms_v2('$OE', 2, '31 EUR/h', '2027-02-01', '2027-04-30', null, null, 'Klaipeda shipyard, dock 2');")"
check "E38 ...starts with no confirmation: not agreed" "4|false|false|false" "$(as $PS "select latest_version||'|'||supplier_confirmed||'|'||receiver_confirmed||'|'||agreed from public.team_demand_offer_progress_v1('$OE');")"
has "E39 hand-off on the unconfirmed newer version: terms_not_agreed" 'terms_not_agreed' "$(as $PC "select public.hand_off_team_demand_offer_v2('$OE','$PROJ');")"
as $PC "select public.confirm_team_demand_offer_terms_v1('$OE', 4);" >/dev/null
has "E40 both confirm v4: agreed" '"outcome": *"agreed"' "$(as $PS "select public.confirm_team_demand_offer_terms_v1('$OE', 4);")"
has "E41 the supplier cannot hand off (receiver only)" 'Not authorized to assign' "$(as $PS "select public.hand_off_team_demand_offer_v2('$OE','$PROJ');")"
has "E42 a stranger cannot hand off" 'Not authorized to assign' "$(as $PX "select public.hand_off_team_demand_offer_v2('$OE','$PROJ');")"
has "E43 anon cannot hand off" 'permission denied for function' "$(as anon "select public.hand_off_team_demand_offer_v2('$OE','$PROJ');")"
has "E44 NULL project: project_required" 'project_required' "$(as $PC "select public.hand_off_team_demand_offer_v2('$OE',null);")"
HO=$(as $PC "select public.hand_off_team_demand_offer_v2('$OE','$PROJ');")
has "E45 agreed terms + named crew: the client hands off to its own project" '"outcome": *"created"' "$HO"
check "E46 ONE team assignment of the CREW (never the whole company) on the project" "1|$BR1|$PROJ" "$(q "select count(*)||'|'||min(team_org_id::text)||'|'||min(project_id::text) from public.team_assignments;")"
check "E47 the offer is 'assigned' and linked" "assigned|true|true" "$(q "select status||'|'||(assignment_id is not null)||'|'||(handed_off_at is not null) from public.team_demand_offers where id='$OE';")"
has "E48 hand-off is idempotent: already_assigned" 'already_assigned' "$(as $PC "select public.hand_off_team_demand_offer_v2('$OE','$PROJ');")"
has "E49 after hand-off confirmation is closed: offer_not_accepted" 'offer_not_accepted' "$(as $PS "select public.confirm_team_demand_offer_terms_v1('$OE', 4);")"
has "E50 after hand-off the crew cannot be changed: offer_not_open" 'offer_not_open' "$(as $PS "select public.name_team_demand_offer_unit_v1('$OE','$BR1');")"
check "E51 the list never names who confirmed (no profile id column in list v2 / progress)" "0" "$(q "select count(*) from pg_proc p, unnest(p.proargnames) a where p.oid in ('public.list_team_demand_offer_terms_v2(uuid)'::regprocedure, 'public.team_demand_offer_progress_v1(uuid)'::regprocedure) and a ~* '(_by\$|profile|name\$|email)' and a <> 'unit_name';")"

# ════════════════════════════════════════════════════════════════════════════
echo; echo "== F — ROLLBACKS"
out="$($PSQL -v ON_ERROR_STOP=1 -f "$RB2" 2>&1 | tr -d '\r')"
has "F1 rollback 2 REFUSES while candidate rows exist" 'offer candidates exist - forward-fix' "$out"
check "F2 ...and changed nothing (table + 7 functions present)" "1|7" "$(q "select count(*) from pg_class where oid=to_regclass('public.team_demand_offer_candidates')")|$(q "select count(*) from pg_proc where proname in ('select_offer_candidate_v1','list_offer_candidates_v1','list_my_offer_candidacies_v1','withdraw_offer_candidate_v1','add_offer_candidate_v1','offer_candidate_available_v1','offer_agency_company_v1');")"
su "delete from public.team_demand_offer_candidates;" >/dev/null   # synthetic cleanup: the only way the guard opens
snap pre_rb2 cat fp
CHAIN_ROWS=$(q "select (select count(*) from public.agency_client_connections)||'|'||(select count(*) from public.agency_client_request_shares)||'|'||(select count(*) from public.agency_candidate_offers)||'|'||(select count(*) from public.booking_requests);")
$PSQL -v ON_ERROR_STOP=1 -f "$RB2" >/dev/null 2>"$LFD/err"; rc=$?
check "F3 with no candidate row, rollback 2 succeeds" "0" "$rc"
check "F4 table, 7 functions and its 3 registry rows are gone" "0|0|0" "$(q "select count(*) from pg_class where relname='team_demand_offer_candidates'")|$(q "select count(*) from pg_proc where proname in ('select_offer_candidate_v1','list_offer_candidates_v1','list_my_offer_candidacies_v1','withdraw_offer_candidate_v1','add_offer_candidate_v1','offer_candidate_available_v1','offer_agency_company_v1');")|$(q "select count(*) from public.privacy_erasure_registry_v3 where table_name='team_demand_offer_candidates'")"
snap post_rb2 cat fp
check "F5 rollback 2 changes no other data (all fingerprints identical; chain rows kept: conn|share|offers|bookings)" "0|$CHAIN_ROWS" "$(fpdiff pre_rb2 post_rb2)|$(q "select (select count(*) from public.agency_client_connections)||'|'||(select count(*) from public.agency_client_request_shares)||'|'||(select count(*) from public.agency_candidate_offers)||'|'||(select count(*) from public.booking_requests);")"
check "F6 rollback 2 touches no other catalog object" "0" "$(q "select count(*) from proof_snap.cat b where b.tag='pre_rb2' and b.key not like '%offer_candidate%' and b.key not like '%offer_agency_company_v1%' and b.key not like '%offer_candidacies%' and b.key not like 'team_demand_offer_candidates%' and not exists (select 1 from proof_snap.cat a where a.tag='post_rb2' and a.kind=b.kind and a.key=b.key and a.val=b.val);")"
out="$($PSQL -v ON_ERROR_STOP=1 -f "$RB1" 2>&1 | tr -d '\r')"
has "F7 rollback 1 REFUSES while a named crew exists" 'named crews exist - forward-fix' "$out"
su "update public.team_demand_offers set unit_team_org_id = null;" >/dev/null
out="$($PSQL -v ON_ERROR_STOP=1 -f "$RB1" 2>&1 | tr -d '\r')"
has "F8 rollback 1 REFUSES while a confirmation or place exists" 'confirmed terms or places exist - forward-fix' "$out"
check "F9 ...and changed nothing (8 functions + 6 columns present)" "8|6" "$(q "select count(*) from pg_proc where proname in ('hand_off_team_demand_offer_v2','team_demand_offer_progress_v1','name_team_demand_offer_unit_v1','list_offer_crew_options_v1','offer_crew_eligible_v1','confirm_team_demand_offer_terms_v1','list_team_demand_offer_terms_v2','propose_team_demand_offer_terms_v2');")|$(q "select count(*) from information_schema.columns where table_schema='public' and column_name in ('unit_team_org_id','place_text','supplier_confirmed_at','supplier_confirmed_by','receiver_confirmed_at','receiver_confirmed_by');")"
su "update public.team_demand_offer_terms set place_text=null, supplier_confirmed_at=null, supplier_confirmed_by=null, receiver_confirmed_at=null, receiver_confirmed_by=null;" >/dev/null
snap pre_rb1 fp
$PSQL -v ON_ERROR_STOP=1 -f "$RB1" >/dev/null 2>"$LFD/err"; rc=$?
check "F10 with nothing confirmed / placed / named, rollback 1 succeeds" "0" "$rc"
check "F11 8 functions, 6 columns and its 2 registry rows are gone" "0|0|0" "$(q "select count(*) from pg_proc where proname in ('hand_off_team_demand_offer_v2','team_demand_offer_progress_v1','name_team_demand_offer_unit_v1','list_offer_crew_options_v1','offer_crew_eligible_v1','confirm_team_demand_offer_terms_v1','list_team_demand_offer_terms_v2','propose_team_demand_offer_terms_v2');")|$(q "select count(*) from information_schema.columns where table_schema='public' and column_name in ('unit_team_org_id','place_text','supplier_confirmed_at','supplier_confirmed_by','receiver_confirmed_at','receiver_confirmed_by');")|$(q "select count(*) from public.privacy_erasure_registry_v3 where column_name in ('supplier_confirmed_by','receiver_confirmed_by')")"
snap post_rb1 cat fp
check "F12 rollback 1 keeps every row (fingerprints over the original columns identical)" "0" "$(fpdiff pre_rb1 post_rb1)"
check "F13 after both rollbacks the catalog equals the pre-apply baseline (nothing lost, nothing left over)" "0|0" "$(q "select count(*) from proof_snap.cat b where b.tag='base' and not exists (select 1 from proof_snap.cat a where a.tag='post_rb1' and a.kind=b.kind and a.key=b.key and a.val=b.val);")|$(q "select count(*) from proof_snap.cat a where a.tag='post_rb1' and not exists (select 1 from proof_snap.cat b where b.tag='base' and b.kind=a.kind and b.key=a.key);")"
check "F14 the pre-existing registry row survived both rollbacks" "1" "$(q "select count(*) from public.privacy_erasure_registry_v3 where note='pre-existing row';")"
if $PSQL -v ON_ERROR_STOP=1 -f "$MIG1" >/dev/null 2>"$LFD/err" && $PSQL -v ON_ERROR_STOP=1 -f "$MIG2" >/dev/null 2>>"$LFD/err"; then
  echo "  PASS  F15 both migrations re-apply after the rollbacks (round trip)"; pass=$((pass+1))
else echo "  FAIL  F15 re-apply after rollback: $(cat "$LFD/err")"; fail=$((fail+1)); fi
snap reapplied2 cat
check "F16 the re-applied catalog equals the first apply (functions, ACLs, RLS, constraints)" "0|0" "$(catlost applied reapplied2)|$(catlost reapplied2 applied)"
check "F17 the re-applied flow works: Alpha adds W6 again" "added" "$(as $PA "select public.add_offer_candidate_v1('$OA','$(w 6)')->>'outcome';")"

echo; echo "=============================================================="
printf " RESULT: %d passed, %d failed\n" "$pass" "$fail"
echo "=============================================================="
[ "$fail" -eq 0 ]
