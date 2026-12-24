#!/usr/bin/env bash
# ============================================================================
# service-offerings-organization-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Replays the repository's WHOLE migration chain up to 20261224100000, so
# service_offerings, its policies, manages_organization and the erasure functions
# are the real ones, then proves the migration and its rollback. Only pg_cron
# (not installed here) may fail in the chain. SYNTHETIC ids only.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 54391 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=54391 bash scripts/db-proof/service-offerings-organization-v1.sh
#
# Uses databases `so_base` and `so1` (dropped and rebuilt; PGPROOF_KEEP_BASE=1
# keeps the replayed base). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8 PGOPTIONS="--client-min-messages=warning"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261224100000_service_offerings_organization_v1
UP="$REPO/supabase/migrations/$NAME.sql"; DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-54391}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
db() { psql -X -h "$HOST" -p "$PORT" -U "$1" -d "$2" -tA -q "${@:3}"; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
db postgres postgres -c "select 1" >/dev/null 2>&1 || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-92s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-92s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
clean() { sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(SET|CONTEXT|$)' | head -1; }
su() { printf '%s\n' "$1" | db postgres so1 -f - 2>&1 | clean; }
as() { local who="$1" pre="set role authenticated; set request.jwt.claim.sub = '$1';"   # an API request
       [ "$who" = anon ] && pre="set role anon;"
       printf '%s\n%s\n' "$pre" "$2" | db authenticator so1 -f - 2>&1 | clean; }

echo "== the real migration chain ===================================================="
if [ "${PGPROOF_KEEP_BASE:-}" != 1 ] || ! db postgres so_base -c "select 1" >/dev/null 2>&1; then
  db postgres postgres -c "drop database if exists so_base" -c "create database so_base" || exit 1
  db postgres postgres -c "alter database so_base set search_path = public, extensions" || exit 1
  db postgres so_base -v ON_ERROR_STOP=1 -f "$HERE/team-roles-project-role-v1.prelude.sql" >/dev/null 2>"$TMP/e" || { cat "$TMP/e"; exit 1; }
  ran=0; bad=""
  for f in "$REPO"/supabase/migrations/*.sql; do
    [[ "$(basename "$f")" < "$NAME" ]] || continue
    ran=$((ran+1))
    db postgres so_base -1 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$TMP/e" || {
      grep -q 'extension "pg_cron" is not available' "$TMP/e" || { bad="$bad $(basename "$f")"; grep -m1 ERROR "$TMP/e"; }; }
  done
  check "every migration before this one applies ($ran files; pg_cron alone excused)" "" "$bad"
fi
fresh() { db postgres postgres -c "drop database if exists so1" -c "create database so1 template so_base" -c "alter database so1 set search_path = public, extensions" || exit 1; }
fresh

p() { echo "a0000000-0000-4000-8000-00000000000$1"; }
OWN=$(p 1)    # owns Company One
MGR=$(p 2)    # manages Company One
OUT=$(p 3)    # a stranger to Company One
OWN2=$(p 4)   # owns Company Two
BUY=$(p 5)    # asks for a service
WRK=$(p 6)    # works at Company One, does not manage it
MGR2=$(p 7)   # manages Company One too
seed() { printf '%s\n' "$1" | db postgres so1 -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$TMP/e" || { echo "SEED FAILED"; cat "$TMP/e"; exit 1; }; }
seed "insert into auth.users (id, email, email_confirmed_at) select ('a0000000-0000-4000-8000-00000000000'||n)::uuid, 'person'||n||'@example.invalid', now() from generate_series(1,7) n;"
seed "insert into public.profiles (id) select id from auth.users on conflict do nothing; update public.profiles set full_name = 'Person '||right(id::text,1), active_role = null where id::text like 'a0000000%';"
seed "insert into public.companies (id, profile_id, legal_name) values ('d0000000-0000-4000-8000-000000000001','$OWN','Company One'),('d0000000-0000-4000-8000-000000000002','$OWN2','Company Two');"
ORG=$(su "select id from public.organizations where legacy_company_id = 'd0000000-0000-4000-8000-000000000001'")
ORG2=$(su "select id from public.organizations where legacy_company_id = 'd0000000-0000-4000-8000-000000000002'")
seed "insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, hash_self) values ('$MGR','$ORG','manager','h1'), ('$WRK','$ORG','employee','h2'), ('$MGR2','$ORG','manager','h3');"
seed "update public.organizations set public_profile_enabled = true, public_slug = 'company-one' where id = '$ORG'; update public.organizations set public_profile_enabled = true, public_slug = 'company-two' where id = '$ORG2';"
s() { echo "b0000000-0000-4000-8000-0000000000$1"; }
# The owner's own services, made before this migration.
seed "insert into public.service_offerings (id, provider_id, title, status, public_search_enabled) values ('$(s 01)','$OWN','Own, members only','active',false), ('$(s 02)','$OWN','Own, public','active',true);"

shown() { as "$1" "select coalesce(string_agg(title, ',' order by title), 'nothing') from public.get_public_business_services_v1('${2:-$ORG}')"; }
shape() { db postgres so1 -c "select 'c', table_name, column_name, data_type, is_nullable from information_schema.columns where table_schema='public'
  union all select 'f', p.proname, md5(p.prosrc), p.prosecdef::text, (select string_agg(a.grantee::regrole::text||':'||a.privilege_type, ',' order by a.grantee::regrole::text) from aclexplode(p.proacl) a where a.grantee <> 0) from pg_proc p where p.pronamespace='public'::regnamespace
  union all select 'p', polrelid::regclass::text, polname, pg_get_expr(polqual,polrelid), coalesce(pg_get_expr(polwithcheck,polrelid),'') from pg_policy
  union all select 'r', c.relname, c.relkind::text, coalesce(array_to_string(c.relacl,','),''), c.relrowsecurity::text from pg_class c where c.relnamespace='public'::regnamespace
  union all select 't', tgrelid::regclass::text, tgname, pg_get_triggerdef(oid), '' from pg_trigger where not tgisinternal
  union all select 'k', conrelid::regclass::text, conname, pg_get_constraintdef(oid), '' from pg_constraint where connamespace='public'::regnamespace
  union all select 'g', table_name, column_name, treatment, '' from public.privacy_erasure_registry_v3 order by 1,2,3,4,5"; }

echo "== before ======================================================================"
check "the read is not bound to services of the organization" "Own, members only,Own, public" "$(shown anon)"
shape > "$TMP/before"

echo "== up =========================================================================="
db postgres so1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "the migration applies" "" "$(grep -m1 ERROR "$TMP/e")"
shape > "$TMP/after"
check "of what existed only the one function differs" "f|get_public_business_services_v1" "$(grep -vxFf "$TMP/after" "$TMP/before" | cut -d'|' -f1,2 | sort -u | paste -sd' ')"
check "new: a column, its key, an index, a trigger and its function" \
  "c|service_offerings|organization_id f|get_public_business_services_v1 f|service_offerings_organization_guard_v1 k|service_offerings|service_offerings_organization_id_fkey r|service_offerings_organization_idx t|service_offerings|service_offerings_organization_guard_v1" \
  "$(grep -vxFf "$TMP/before" "$TMP/after" | awk -F'|' '{print ($1=="f"||$1=="r")? $1"|"$2 : $1"|"$2"|"$3}' | sort -u | paste -sd' ')"
check "who may call the read: anon and signed-in; nobody through PUBLIC" "t|t|f" \
  "$(su "select has_function_privilege('anon', o, 'execute')||'|'||has_function_privilege('authenticated', o, 'execute')||'|'||exists (select 1 from aclexplode((select proacl from pg_proc where oid = o)) a where a.grantee = 0) from (select 'public.get_public_business_services_v1(uuid)'::regprocedure::oid o) x" | sed 's/true/t/g; s/false/f/g')"
check "the trigger function is nobody's to call" "f|f" "$(su "select has_function_privilege('anon', 'public.service_offerings_organization_guard_v1()', 'execute')||'|'||has_function_privilege('authenticated', 'public.service_offerings_organization_guard_v1()', 'execute')" | sed 's/true/t/g; s/false/f/g')"
check "no existing service is moved" "2|0" "$(su "select count(*)||'|'||count(organization_id) from public.service_offerings")"
check "only services of the organization are returned, to everybody" "nothing nothing nothing" "$(shown anon) $(shown "$OUT") $(shown "$OWN")"

echo "== who may offer in an organization's name ====================================="
# id person organization(quoted or null) title status public
make() { as "$2" "insert into public.service_offerings (id, provider_id, organization_id, title, status, public_search_enabled) values ('$(s "$1")','$2',$3,'$4','$5',$6) returning 'made'"; }
check "the owner" "made" "$(make 10 "$OWN" "'$ORG'" 'Painting' active true)"
check "a manager" "made" "$(make 11 "$MGR" "'$ORG'" 'Tiling' active true)"
NO="not authorized for organization"
check "a stranger" "$NO" "$(make 12 "$OUT" "'$ORG'" 'Fake' active true)"
check "somebody who only works there" "$NO" "$(make 12 "$WRK" "'$ORG'" 'Fake' active true)"
check "the owner of another organization" "$NO" "$(make 12 "$OWN2" "'$ORG'" 'Fake' active true)"
check "an organization that does not exist gets the same answer" "$NO" "$(make 12 "$OWN" "'00000000-0000-4000-8000-0000000000ff'" 'Fake' active true)"
check "a manager cannot make one in somebody else's person" "new row violates row-level security policy for table \"service_offerings\"" \
  "$(as "$MGR" "insert into public.service_offerings (provider_id, organization_id, title) values ('$OWN','$ORG','Fake')")"
check "a signed-out visitor writes nothing" "permission denied for table service_offerings" "$(as anon "insert into public.service_offerings (provider_id, organization_id, title) values ('$OWN','$ORG','Fake')")"
check "a personal service needs no organization, as before" "made" "$(make 13 "$OUT" null 'Own work' active true)"
FIXED="the organization of a service cannot be changed"
check "a personal service is not moved into an organization, even by its manager" "$FIXED" "$(as "$OWN" "update public.service_offerings set organization_id = '$ORG' where id = '$(s 02)'")"
check "nor by a stranger" "$FIXED" "$(as "$OUT" "update public.service_offerings set organization_id = '$ORG' where id = '$(s 13)'")"
check "nor from one organization to another" "$FIXED" "$(as "$MGR" "update public.service_offerings set organization_id = '$ORG2' where id = '$(s 11)'")"
check "nor out of its organization, by its author" "$FIXED" "$(as "$MGR" "update public.service_offerings set organization_id = null where id = '$(s 11)'")"
check "writing the same organization back changes nothing" "Tiling" "$(as "$MGR" "update public.service_offerings set organization_id = '$ORG' where id = '$(s 11)' returning title")"

echo "== what the page shows ========================================================="
check "the organization's own services, to everybody" "Painting,Tiling Painting,Tiling" "$(shown anon) $(shown "$OUT")"
check "every row names the organization it was asked about" "1|$ORG" "$(as anon "select count(distinct organization_id)||'|'||min(organization_id::text) from public.get_public_business_services_v1('$ORG')")"
check "another organization's page shows none of them" "nothing" "$(shown anon "$ORG2")"
check "no organization, no services" "0" "$(as anon "select count(*) from public.get_public_business_services_v1(null)")"
hidden() { # what, change, change back
  su "$2" >/dev/null; check "$1" "Tiling" "$(shown anon)"; su "$3" >/dev/null; }
T="update public.service_offerings set"; W="where id = '$(s 10)'"
hidden "a draft is not shown" "$T status='draft' $W" "$T status='active' $W"
hidden "a paused one is not shown" "$T status='paused' $W" "$T status='active' $W"
hidden "a closed one is not shown" "$T status='closed', closed_outcome='completed' $W" "$T status='active', closed_outcome=null $W"
hidden "one meant for members only is not shown" "$T public_search_enabled=false $W" "$T public_search_enabled=true $W"
hidden "an expired one is not shown" "$T expires_at=now() - interval '1 day' $W" "$T expires_at=null $W"
hidden "a test label is not shown" "$T title='[E2E] Painting' $W" "$T title='Painting' $W"
U="update auth.users set raw_app_meta_data = "; V="where id = '$OWN'"
hidden "a test account's is not shown" "$U '{\"qa_synthetic\": true}' $V" "$U '{}' $V"
su "update public.organizations set public_profile_enabled = false where id = '$ORG'" >/dev/null
check "an organization without a published page shows nothing" "nothing" "$(shown anon)"
su "update public.organizations set public_profile_enabled = true where id = '$ORG'" >/dev/null
check "and both again when it is published" "Painting,Tiling" "$(shown anon)"

echo "== who reads and edits: as with a listing ======================================"
sees() { as "$1" "select count(*) from public.service_offerings where id = '$(s "$2")'"; }
make 14 "$MGR" "'$ORG'" 'Draft' draft false >/dev/null
check "a draft: its author only, not the owner, a stranger or a visitor" "1 0 0 permission denied for table service_offerings" "$(sees "$MGR" 14) $(sees "$OWN" 14) $(sees "$OUT" 14) $(sees anon 14)"
check "only the author edits it" "0 1" "$(as "$OWN" "with u as (update public.service_offerings set title='X' where id='$(s 11)' returning 1) select count(*) from u") $(as "$MGR" "with u as (update public.service_offerings set title='Tiling' where id='$(s 11)' returning 1) select count(*) from u")"

echo "== requests go where they went ================================================="
check "a request goes to the author of the service" "$MGR" "$(as "$BUY" "select public.request_service_offering('$(s 11)', 'Please call')" >/dev/null; su "select provider_id from public.service_offering_requests where offering_id = '$(s 11)'")"
check "the author answers it; the owner of the organization does not see it" "0 ok" \
  "$(as "$OWN" "select count(*) from public.service_offering_requests") $(as "$MGR" "select public.respond_service_offering_request(id, 'accepted') from public.service_offering_requests")"

echo "== a person who left the organization =========================================="
su "update public.engagement_contexts set status = 'ended' where profile_id = '$MGR'" >/dev/null
check "their service leaves the organization's page at once" "Painting" "$(shown anon)"
check "they offer nothing new in its name" "$NO" "$(make 15 "$MGR" "'$ORG'" 'New' active true)"
check "they cannot take it with them as their own" "$FIXED" "$(as "$MGR" "update public.service_offerings set organization_id = null where id='$(s 11)'")"
check "they can still pause what they made" "paused" "$(as "$MGR" "update public.service_offerings set status='paused' where id='$(s 11)' returning status")"
check "activating it again does not bring it back to the page" "active Painting" "$(as "$MGR" "update public.service_offerings set status='active' where id='$(s 11)' returning status") $(shown anon)"
check "they can delete what they made" "deleted" "$(as "$MGR" "delete from public.service_offerings where id='$(s 14)' returning 'deleted'")"
su "update public.engagement_contexts set status = 'active' where profile_id = '$MGR'" >/dev/null
check "a manager who returns has it shown again" "Painting,Tiling" "$(shown anon)"

echo "== the organization goes, the account goes ====================================="
seed "insert into public.companies (id, profile_id, legal_name) values ('d0000000-0000-4000-8000-000000000003','$OUT','Company Three');"
ORG3=$(su "select id from public.organizations where legacy_company_id = 'd0000000-0000-4000-8000-000000000003'")
make 16 "$OUT" "'$ORG3'" 'Left behind' active false >/dev/null
check "a service stands in the organization's name" "$ORG3" "$(su "select organization_id from public.service_offerings where id='$(s 16)'")"
check "the platform does not delete an organization that has an owner" "last_owner_membership" "$(su "delete from public.organizations where id = '$ORG3'")"
check "and the key itself does what a listing's does (set null)" "n n" \
  "$(su "select string_agg(confdeltype::text, ' ') from pg_constraint where confrelid='public.organizations'::regclass and conrelid in ('public.service_offerings'::regclass, 'public.marketplace_listings'::regclass)")"
check "nobody clears it while the organization exists" "$FIXED" "$(su "update public.service_offerings set organization_id = null where id='$(s 16)'")"
ORG4=e0000000-0000-4000-8000-000000000004   # no owner membership, so the platform lets it be deleted
seed "set session_replication_role = replica; insert into public.organizations (id, organization_type, display_name) values ('$ORG4','company','Company Four'); update public.service_offerings set organization_id = '$ORG4' where id='$(s 16)';"
check "deleting the organization itself leaves the service to its author" "$ORG4 gone Left behind|" \
  "$(su "select organization_id from public.service_offerings where id='$(s 16)'") $(su "delete from public.organizations where id = '$ORG4' returning 'gone'") $(su "select title||'|'||coalesce(organization_id::text,'') from public.service_offerings where id='$(s 16)'")"
check "every reference from services to a person has its erasure decision, none is new" "provider_id:allow_cascade" \
  "$(su "select string_agg(a.attname||':'||coalesce(r.treatment,'MISSING'), ',') from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1] left join public.privacy_erasure_registry_v3 r on r.table_name='service_offerings' and r.column_name=a.attname where c.contype='f' and c.conrelid='public.service_offerings'::regclass and c.confrelid='public.profiles'::regclass")"
R=c1000000-0000-4000-8000-000000000001
su "insert into public.customer_requests (id, profile_id, kind, status, title, payload) values ('$R','$MGR2','customer_request','approved','Account deletion','{\"privacy_request_type\":\"account_deletion\"}')" >/dev/null
su "insert into public.privacy_erasure_confirmations_v1 (request_id, profile_id, method) values ('$R','$MGR2','owner_written_approval')" >/dev/null
make 17 "$MGR2" "'$ORG'" 'Roofing' active true >/dev/null
TOK=$(su "with a as (select public.privacy_erasure_authorize_v3('$R', null, '{\"notice\":\"sent\"}') j) select coalesce(j->>'token', j->>'refusals') from a")
check "an erased account takes the services it made with it, also in an organization's name, nobody else's" "erased 0 6" \
  "$(su "with e as (select public.erase_user_account_v3('$R', '$TOK') j) select case when (j->>'erased')::boolean then 'erased' else j->>'refusals' end from e") $(su "select count(*) from public.service_offerings where provider_id='$MGR2'") $(su "select count(*) from public.service_offerings")"

echo "== rollback ===================================================================="
db postgres so1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$TMP/e"
check "it refuses while a service belongs to an organization" "1" "$(grep -c 'rollback refused' "$TMP/e")"
check "and changed nothing" "Painting,Tiling" "$(shown anon)"
fresh
shape > "$TMP/before"
db postgres so1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; db postgres so1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>>"$TMP/e"
check "without such a service it runs" "" "$(grep -m1 ERROR "$TMP/e")"
shape > "$TMP/down"
check "everything is as it was, except the body of the one function" "get_public_business_services_v1" "$(diff "$TMP/before" "$TMP/down" | grep '^[<>]' | cut -d'|' -f2 | sort -u | paste -sd' ')"
seed "insert into auth.users (id, email) values ('$OWN','person1@example.invalid'); insert into public.profiles (id) values ('$OWN') on conflict do nothing; insert into public.companies (id, profile_id, legal_name) values ('d0000000-0000-4000-8000-000000000001','$OWN','Company One'); update public.organizations set public_profile_enabled = true, public_slug = 'company-one' where legacy_company_id = 'd0000000-0000-4000-8000-000000000001'; insert into public.service_offerings (provider_id, title, status, public_search_enabled) values ('$OWN','Own, public','active',true);"
check "the read returns nothing after the rollback" "nothing" "$(shown anon "$(su "select id from public.organizations where legacy_company_id = 'd0000000-0000-4000-8000-000000000001'")")"
db postgres so1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "and the migration applies again" "" "$(grep -m1 ERROR "$TMP/e")"

echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" = 0 ]
