#!/usr/bin/env bash
# ============================================================================
# need-draft-per-organization-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Runs 20261222170000 and its rollback verbatim over the REAL text of the
# migrations that made customer_requests, its triggers, its row policies and
# the draft functions. SYNTHETIC ids only; nothing here touches any real database.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 58744 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=58744 bash scripts/db-proof/need-draft-per-organization-v1.sh
#
# Uses database `ndpo1` (dropped and rebuilt). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
M="$REPO/supabase/migrations"; R="$REPO/supabase/rollbacks"
NAME=20261222170000_need_draft_per_organization_v1
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-58744}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
ADMINP="psql -h $HOST -p $PORT -U postgres -d postgres -tA -q"
PSQL="psql -h $HOST -p $PORT -U postgres -d ndpo1 -tA -q"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
$ADMINP -c "drop database if exists ndpo1" -c "create database ndpo1" >/dev/null 2>&1 \
  || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-86s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-86s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
run_file() { $PSQL -v ON_ERROR_STOP=1 -f "$1" >/dev/null 2>"$TMP/e" || { echo "FAILED: $1"; cat "$TMP/e"; exit 1; }; }
clean() { sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(SET|DETAIL|CONTEXT|$)' | head -1; }
su() { printf '%s\n' "$1" | $PSQL -f - 2>&1 | clean; }
# An API request of a signed-in person.
as() { printf "set role authenticated; set request.uid = '%s';\n%s\n" "$1" "$2" | $PSQL -f - 2>&1 | clean; }
refused() { grep -qE "$1" <<< "$2" && echo REFUSED || echo "NOT REFUSED: $2"; }

P=a0000000-0000-4000-8000-000000000001    # has left A, manages B and C
MGR=a0000000-0000-4000-8000-000000000002  # manages A
OUT=a0000000-0000-4000-8000-000000000003  # no organization
A=b0000000-0000-4000-8000-00000000000a; B=b0000000-0000-4000-8000-00000000000b; C=b0000000-0000-4000-8000-00000000000c

echo "== build (real migrations, verbatim) =========================================="
cat > "$TMP/prelude.sql" <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
create table public.profiles (id uuid primary key);
create table public.customers (id uuid primary key default gen_random_uuid(), profile_id uuid);
create table public.organizations (id uuid primary key);
create table public.company_memberships (organization_id uuid, profile_id uuid, role text, status text);
create function public.is_admin() returns boolean language sql stable as $$ select false $$;
SQL
run_file "$TMP/prelude.sql"
run_file "$M/0028_customer_requests.sql"
run_file "$M/20260530150000_demand_intake_consolidation.sql"
SPINE="$M/20260806200000_org_demand_spine_v2.sql"
fn_of() { sed -n "/^create or replace function public.$1(/,/^\(end \)\?\$\$;/p" "$2"; }
{ echo "alter table public.customer_requests add column organization_id uuid references public.organizations(id);"
  fn_of has_org_demand_access "$SPINE"
  fn_of demand_org_attribution_guard "$SPINE"
  sed -n '/^create trigger customer_requests_org_guard/,/;$/p' "$SPINE"
  fn_of save_demand_draft_v2 "$SPINE"
  echo "revoke all on function public.save_demand_draft_v2(text,text,jsonb,text,uuid) from public, anon;"
  fn_of customer_requests_status_transition_guard "$M/20261109120000_privacy_cancel_account_deletion.sql"
  sed -n '/^create trigger customer_requests_status_transition_guard/,/;$/p' "$M/20260705150000_customer_requests_status_transition_guard.sql"
  sed -n '/^-- ── B1\./,/^-- ── B3\./p' "$M/20261121100200_former_member_access_arms_v1.sql"
} > "$TMP/spine.sql"
run_file "$TMP/spine.sql"
su "insert into profiles values ('$P'),('$MGR'),('$OUT'); insert into organizations values ('$A'),('$B'),('$C');
insert into company_memberships values ('$A','$P','manager','revoked'),('$B','$P','manager','active'),('$C','$P','owner','active'),('$A','$MGR','owner','active');" >/dev/null

save() { local org=null; [ -n "$2" ] && org="'$2'"; as "$1" "select save_demand_draft_v2('company_request','$3','{\"capabilities\":\"$3\"}','en',$org);"; }
drafts() { su "select coalesce(string_agg(coalesce(right(organization_id::text,1),'-')||':'||title||':'||(payload->>'capabilities'), ' ' order by organization_id nulls first),'none') from customer_requests where profile_id='$P' and status='draft' and kind='company_request'"; }
# P's draft written while P still worked for A.
reset() { su "delete from customer_requests; insert into customer_requests (profile_id,kind,title,payload,status,organization_id) values ('$P','company_request','Need of A','{\"capabilities\":\"Need of A\"}','draft','$A');" >/dev/null; }
# What the application does when it sees no draft (openEmptyDraft): the kept empty row, else a new one, gets the kind.
KEPT="kind is null and status='draft' and payload @> '{\"empty_draft\":true}'"
PROBE="create temp table x as select id from customer_requests where $KEPT limit 1; insert into x select save_customer_request(null,'—') where not exists (select 1 from x); update customer_requests set kind='company_request', customer_id=null, payload='{}' where id=(select id from x) and status='draft' and kind is null returning 'free';"
AGAIN="update customer_requests set kind=null, customer_id=null, payload='{\"empty_draft\":true}' where kind is null and status='draft' and organization_id is null and payload='{}' returning 'kept';" # emptyDraftAgain
state() { su "select md5(string_agg(c::text, '|' order by id)) from customer_requests c where organization_id='$A'"; }
fns() { su "select string_agg(proname||':'||md5(prosrc), ' ' order by proname) from pg_proc where proname like 'save_demand_draft%'"; }
may() { su "select concat_ws('|', has_function_privilege('anon', v1, 'execute'), has_function_privilege('anon', v2, 'execute'), has_function_privilege('authenticated', v1, 'execute'), has_function_privilege('authenticated', v2, 'execute')) from (values ('public.save_demand_draft(text,text,jsonb,text)', 'public.save_demand_draft_v2(text,text,jsonb,text,uuid)')) as f(v1, v2)"; }
su "grant create, temporary on database ndpo1 to authenticated" >/dev/null

echo; echo "== 1. before: the defect, and what the application does about it ==============="
reset; OLD="$(fns)"
check "row security hides A's draft from a person who left A" "0" "$(as "$P" "select count(*) from customer_requests;")"
save "$P" "$B" "Need of B" >/dev/null
check "DEFECT: the need of B is written into A's draft" "a:Need of B:Need of B" "$(drafts)"
check "  and a manager of A reads it" "Need of B" "$(as "$MGR" "select payload->>'capabilities' from customer_requests;")"
reset; BEFORE="$(state)"
check "the application's empty row meets the unique index" "REFUSED" "$(refused 'duplicate key.*one_draft_per_kind' "$(as "$P" "$PROBE")")"
check "  A's draft is unchanged, to the byte" "$BEFORE" "$(state)"
check "  the empty row is kept, and is the one asked with next time" "kept|REFUSED|1" "$(as "$P" "$AGAIN")|$(refused 'duplicate key' "$(as "$P" "$PROBE")")|$(su "select count(*) from customer_requests where kind is null")"
su "delete from customer_requests where organization_id='$A'" >/dev/null
check "with no hidden draft the empty row becomes the draft" "free" "$(as "$P" "$PROBE")"
check "  and the save fills that very row for B" "1|b:Need of B:Need of B" "$(save "$P" "$B" "Need of B" >/dev/null; su "select count(*) from customer_requests")|$(drafts)"

echo; echo "== 2. drift guard ============================================================="
reset
su "begin; $(fn_of save_demand_draft_v2 "$SPINE" | sed 's/not_org_member/other_text/') commit;" >/dev/null
check "a changed function stops the migration" "REFUSED" "$(refused 'MIGRATION REFUSED: public.save_demand_draft_v2' "$($PSQL -v ON_ERROR_STOP=1 -f "$M/$NAME.sql" 2>&1)")"
check "  and the index is still the old one" "1" "$(su "select count(*) from pg_indexes where indexname='customer_requests_one_draft_per_kind'")"
fn_of save_demand_draft_v2 "$SPINE" > "$TMP/v2.sql"; run_file "$TMP/v2.sql"
check "the original functions are back" "$OLD" "$(fns)"
check "the migration gives up after five seconds behind a long lock" "REFUSED" "$(printf 'begin; lock table customer_requests in access share mode; select pg_sleep(9); commit;\n' | $PSQL -f - >/dev/null 2>&1 & sleep 1; refused 'lock timeout' "$($PSQL -v ON_ERROR_STOP=1 -f "$M/$NAME.sql" 2>&1)")"
check "  and the index is still the old one" "1" "$(su "select count(*) from pg_indexes where indexname='customer_requests_one_draft_per_kind'")"
run_file "$M/$NAME.sql"
check "applied; A's draft is unchanged" "1" "$(su "select count(*) from customer_requests where organization_id='$A' and title='Need of A'")"

echo; echo "== 3. after: each organization has its own draft =============================="
BEFORE="$(state)"
save "$P" "$B" "Need of B" >/dev/null; save "$P" "$C" "Need of C" >/dev/null; save "$P" "" "Personal" >/dev/null
check "A, B, C and the personal one stand side by side" "-:Personal:Personal a:Need of A:Need of A b:Need of B:Need of B c:Need of C:Need of C" "$(drafts)"
check "  A's draft is unchanged, to the byte" "$BEFORE" "$(state)"
save "$P" "$B" "Second need of B" >/dev/null
check "saving again for B updates B's draft only" "-:Personal:Personal a:Need of A:Need of A b:Second need of B:Second need of B c:Need of C:Need of C" "$(drafts)"
check "a manager of A reads A's draft and no other" "Need of A|1" "$(as "$MGR" "select max(title)||'|'||count(*) from customer_requests;")"
as "$P" "select save_demand_draft('company_request','Through v1','{\"capabilities\":\"v1\"}','en');" >/dev/null
check "v1 writes the draft without an organization, never another" "-:Through v1:v1 a:Need of A:Need of A b:Second need of B:Second need of B c:Need of C:Need of C" "$(drafts)"
su "delete from customer_requests where organization_id='$B'" >/dev/null
save "$P" "$B" "Taken over" >/dev/null
check "a draft without an organization is taken over by the one that saves it" "a:Need of A:Need of A b:Taken over:Taken over c:Need of C:Need of C" "$(drafts)"
save "$P" "$B" "" >/dev/null
check "no title: the old one is kept, as before" "Taken over" "$(su "select title from customer_requests where organization_id='$B'")"
check "a person who left A cannot save for A" "REFUSED" "$(refused not_org_member "$(save "$P" "$A" "x")")"
check "an outsider cannot save for B" "REFUSED" "$(refused not_org_member "$(save "$OUT" "$B" "x")")"
check "an unknown kind is refused" "REFUSED" "$(refused invalid_kind "$(as "$P" "select save_demand_draft_v2('x','t','{}','en',null);")")"
check "no signed-in person: refused" "REFUSED" "$(refused 'Not authenticated' "$(as '' "select save_demand_draft_v2('company_request','t','{}','en',null);")")"
check "anon has no EXECUTE on either; authenticated has" "f|f|t|t" "$(may)"
check "two drafts of one kind in one organization are still impossible" "REFUSED" "$(refused 'duplicate key' "$(su "insert into customer_requests (profile_id,kind,title,status,organization_id) values ('$P','company_request','t','draft','$C')")")"
su "insert into customer_requests (profile_id,kind,title,status) values ('$P','buyer_request','t','draft')" >/dev/null
check "  nor two without an organization" "REFUSED" "$(refused 'duplicate key' "$(su "insert into customer_requests (profile_id,kind,title,status) values ('$P','buyer_request','t','draft')")")"
check "a buyer still has several requests without a kind" "2" "$(as "$P" "select save_customer_request(null,'One'); select save_customer_request(null,'Two');" >/dev/null; su "select count(*) from customer_requests where kind is null")"
reset
check "the application's empty row now passes beside A's hidden draft: no app change needed" "free" "$(as "$P" "$PROBE")"
check "  and B's need goes into it" "a:Need of A:Need of A b:Need of B:Need of B" "$(save "$P" "$B" "Need of B" >/dev/null; drafts)"
# Two saves at once: the second finds or meets the first; never two rows, never a mix.
su "delete from customer_requests" >/dev/null
printf "begin; set role authenticated; set request.uid='%s'; select save_demand_draft_v2('company_request','First','{}','en','%s'); select pg_sleep(2); commit;\n" "$P" "$B" | $PSQL -f - >/dev/null 2>&1 & FIRST=$!
sleep 1; save "$P" "$B" "Second" >/dev/null; wait $FIRST
check "two saves at once leave one draft" "1" "$(su "select count(*) from customer_requests")"
su "delete from customer_requests" >/dev/null; save "$P" "" "Personal" >/dev/null
printf "begin; set role authenticated; set request.uid='%s'; select save_demand_draft_v2('company_request','For B','{\"capabilities\":\"For B\"}','en','%s'); select pg_sleep(2); commit;\n" "$P" "$B" | $PSQL -f - >/dev/null 2>&1 & FIRST=$!
sleep 1; as "$P" "select save_demand_draft('company_request','Through v1','{\"capabilities\":\"v1\"}','en');" >/dev/null; wait $FIRST
check "v1 waiting while B takes the personal draft never writes into B's" "-:Through v1:v1 b:For B:For B" "$(drafts)"

echo; echo "== 4. rollback ================================================================"
reset; save "$P" "$B" "Need of B" >/dev/null; BEFORE="$(drafts)"
check "refused while someone has two drafts of one kind" "REFUSED" "$(refused 'ROLLBACK REFUSED: someone has drafts' "$($PSQL -v ON_ERROR_STOP=1 -f "$R/$NAME.down.sql" 2>&1)")"
check "  nothing changed" "$BEFORE" "$(drafts)"
su "update customer_requests set status='closed' where organization_id='$B'" >/dev/null
run_file "$R/$NAME.down.sql"
check "both functions are byte-identical to before" "$OLD" "$(fns)"
check "  anon has no EXECUTE on either; authenticated has" "f|f|t|t" "$(may)"
check "the old index is back, the new one is gone" "customer_requests_one_draft_per_kind" "$(su "select string_agg(indexname, ' ') from pg_indexes where indexname like 'customer_requests_one_draft%'")"
run_file "$M/$NAME.sql"
check "it applies again" "customer_requests_one_draft_per_kind_org" "$(su "select string_agg(indexname, ' ') from pg_indexes where indexname like 'customer_requests_one_draft%'")"

# Reuse this synthetic database and the exact per-organization predecessor.
BUYER=20261231130420_buyer_note_revision_v1
run_file "$M/$BUYER.sql"
cat > "$TMP/buyer-revision.sql" <<'SQL'
begin;
set local role authenticated;
set local request.uid = 'a0000000-0000-4000-8000-000000000003';
do $proof$
declare
  empty_view jsonb := '{"id":null,"updatedAt":null}';
  seen jsonb;
  original uuid;
  replacement uuid;
begin
  original := public.save_demand_draft_v2('buyer_request',null,'{"notes":"first"}','lt',null,empty_view);
  select jsonb_build_object('id',id,'updatedAt',updated_at) into strict seen
    from public.customer_requests where id = original;
  perform public.save_demand_draft_v2('buyer_request',null,'{"notes":"edited"}','lt',null,seen);
  begin
    perform public.save_demand_draft_v2('buyer_request',null,'{"notes":"late"}','lt',null,seen);
    raise exception 'stale version accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'buyer_draft_changed' then raise; end if;
  end;
  update public.customer_requests set status = 'closed' where id = original;
  replacement := public.save_demand_draft_v2('buyer_request',null,'{"notes":"second"}','lt',null,empty_view);
  foreach seen in array array[seen,empty_view] loop
    begin
      perform public.save_demand_draft_v2('buyer_request',null,'{"notes":"late"}','lt',null,seen);
      raise exception 'stale or empty form accepted';
    exception when sqlstate 'P0001' then
      if sqlerrm <> 'buyer_draft_changed' then raise; end if;
    end;
  end loop;
  if not exists (select 1 from public.customer_requests where id = replacement
                  and status = 'draft' and payload = '{"notes":"second"}'::jsonb) then
    raise exception 'replacement changed';
  end if;
end $proof$;
rollback;
SQL
run_file "$TMP/buyer-revision.sql"
run_file "$R/$BUYER.down.sql"
check "rollback removes only the guarded overload" "t" "$(su "select to_regprocedure('public.save_demand_draft_v2(text,text,jsonb,text,uuid,jsonb)') is null")"

echo; echo "passed=$pass failed=$fail"; [ "$fail" = 0 ]
