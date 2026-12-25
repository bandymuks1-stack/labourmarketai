#!/usr/bin/env bash
# ============================================================================
# listing-rentals-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Replays the repository's WHOLE migration chain up to 20261225080000, so the
# listings, the purchase requests, manages_organization, the erasure functions and the RLS policies are
# the real ones, then proves the migration and its rollback. Only pg_cron (not
# installed here) may fail in the chain. SYNTHETIC ids only.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 54378 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=54378 bash scripts/db-proof/listing-rentals-v1.sh
#
# Uses databases `lr_base` and `lr1` (dropped and rebuilt; PGPROOF_KEEP_BASE=1
# keeps the replayed base). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8 PGOPTIONS="--client-min-messages=warning"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261225080000_listing_rentals_v1
UP="$REPO/supabase/migrations/$NAME.sql"; DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-54378}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
db() { psql -X -h "$HOST" -p "$PORT" -U "$1" -d "$2" -tA -q "${@:3}"; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
db postgres postgres -c "select 1" >/dev/null 2>&1 || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-92s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-92s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
clean() { sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(SET|CONTEXT|$)' | head -1; }
su() { printf '%s\n' "$1" | db postgres lr1 -f - 2>&1 | clean; }
as() { local who="$1" pre="set role authenticated; set request.jwt.claim.sub = '$1';"   # an API request
       [ "$who" = anon ] && pre="set role anon;"
       printf '%s\n%s\n' "$pre" "$2" | db authenticator lr1 -f - 2>&1 | clean; }
refused() { grep -qiE "$1" <<< "$2" && echo REFUSED || echo "ALLOWED: $2"; }
code() { printf '%s\n' '\set VERBOSITY sqlstate' "set role authenticated; set request.jwt.claim.sub = '$1';" "$2" | db authenticator lr1 -f - 2>&1 | clean; }

echo "== the real migration chain ===================================================="
if [ "${PGPROOF_KEEP_BASE:-}" != 1 ] || ! db postgres lr_base -c "select 1" >/dev/null 2>&1; then
  db postgres postgres -c "drop database if exists lr_base" -c "create database lr_base" || exit 1
  db postgres postgres -c "alter database lr_base set search_path = public, extensions" || exit 1
  db postgres lr_base -v ON_ERROR_STOP=1 -f "$HERE/team-roles-project-role-v1.prelude.sql" >/dev/null 2>"$TMP/e" || { cat "$TMP/e"; exit 1; }
  ran=0; bad=""
  for f in "$REPO"/supabase/migrations/*.sql; do
    [[ "$(basename "$f")" < "$NAME" ]] || continue
    ran=$((ran+1))
    db postgres lr_base -1 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$TMP/e" || {
      grep -q 'extension "pg_cron" is not available' "$TMP/e" || { bad="$bad $(basename "$f")"; grep -m1 ERROR "$TMP/e"; }; }
  done
  check "every migration before this one applies ($ran files; pg_cron alone excused)" "" "$bad"
fi
db postgres postgres -c "drop database if exists lr1" -c "create database lr1 template lr_base" || exit 1
db postgres postgres -c "alter database lr1 set search_path = public, extensions" || exit 1

p() { echo "a0000000-0000-4000-8000-00000000000$1"; }
SELL=$(p 1)   # sells as a person
BUY=$(p 2)    # buys as a person
OUT=$(p 3)    # a stranger
OWN=$(p 4)    # owns the selling company
MGR=$(p 5)    # manages the selling company
BOWN=$(p 6)   # owns the buying company
BUY2=$(p 7)   # a second buyer
BMGR=$(p 8)   # manages the buying company
seed() { printf '%s\n' "$1" | db postgres lr1 -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$TMP/e" || { echo "SEED FAILED"; cat "$TMP/e"; exit 1; }; }
seed "insert into auth.users (id, email, email_confirmed_at) select ('a0000000-0000-4000-8000-00000000000'||n)::uuid, 'person'||n||'@example.invalid', now() from generate_series(1,8) n;"
seed "insert into public.profiles (id) select id from auth.users on conflict do nothing; update public.profiles set full_name = 'Person '||right(id::text,1), active_role = null where id::text like 'a0000000%';"
seed "insert into public.companies (id, profile_id, legal_name) values ('d0000000-0000-4000-8000-000000000001','$OWN','Company One'),('d0000000-0000-4000-8000-000000000002','$BOWN','Company Two');"
SORG=$(su "select id from public.organizations where legacy_company_id = 'd0000000-0000-4000-8000-000000000001'")
BORG=$(su "select id from public.organizations where legacy_company_id = 'd0000000-0000-4000-8000-000000000002'")
seed "insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, hash_self) values ('$MGR','$SORG','manager','h1'), ('$BMGR','$BORG','manager','h2');"
l() { echo "b0000000-0000-4000-8000-0000000000$1"; }
listing() { # id owner org kind category title qty status expires
  seed "insert into public.marketplace_listings (id, owner_id, organization_id, listing_kind, category, title, price_amount, currency, quantity, unit, status, expires_at)
        values ('$(l "$1")','$2',$3,'$4','$5','$6',120.50,'EUR',$7,'pcs','$8',$9);"; }
listing 01 "$SELL" null rental accommodation 'House, 6 places' 6 active null
listing 02 "$OWN" "'$SORG'" rental machinery 'Excavator' 1 active null
listing 03 "$SELL" null sale tools 'Saw for sale' 1 active null
listing 04 "$SELL" null rental premises 'Workshop' null active null
listing 05 "$SELL" null rental accommodation 'Paused room' 1 paused null
listing 06 "$SELL" null wanted accommodation 'Room wanted' 1 active null
listing 07 "$SELL" null rental accommodation 'Two rooms' 2 active null
listing 08 "$SELL" null rental tools 'Drill' 2 active null
listing 09 "$SELL" null rental accommodation 'Flat' 1 active null
listing 10 "$SELL" null rental accommodation 'Cabin' 1 active null
listing 11 "$SELL" null rental accommodation 'Removed cabin' 1 active null
listing 12 "$SELL" null rental accommodation 'Early departure' 1 active null
PR1=c0000000-0000-4000-8000-000000000001; PR2=c0000000-0000-4000-8000-000000000002
seed "insert into public.projects (id, organization_id, title, status) values ('$PR1','$BORG','Site of the renter','live'), ('$PR2','$SORG','Site of the owner','live');"

shape() { db postgres lr1 -c "select 'c', table_name, column_name, data_type, is_nullable from information_schema.columns where table_schema='public'
  union all select 'f', p.proname, md5(p.prosrc), p.prosecdef::text, coalesce(array_to_string(p.proacl,','),'') from pg_proc p where p.pronamespace='public'::regnamespace
  union all select 'p', polrelid::regclass::text, polname, pg_get_expr(polqual,polrelid), coalesce(pg_get_expr(polwithcheck,polrelid),'') from pg_policy
  union all select 'r', c.relname, c.relkind::text, coalesce(array_to_string(c.relacl,','),''), '' from pg_class c where c.relnamespace='public'::regnamespace
  union all select 't', tgrelid::regclass::text, tgname, pg_get_triggerdef(oid), '' from pg_trigger where not tgisinternal
  union all select 'k', conrelid::regclass::text, conname, pg_get_constraintdef(oid), '' from pg_constraint where connamespace='public'::regnamespace
  union all select 'g', table_name, column_name, treatment, '' from public.privacy_erasure_registry_v3 order by 1,2,3,4,5"; }
shape > "$TMP/before"

echo "== up =========================================================================="
# A purchase made before this migration, under the functions of 20261223173000.
check "a purchase before the migration" "made" "$(as "$BUY" "select 'made' from (select public.request_listing_purchase_v1('$(l 03)', 1, 'pickup') r) x")"
OLD=$(su "select to_jsonb(p) from public.listing_purchases p")
db postgres lr1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "the migration applies" "" "$(grep -m1 ERROR "$TMP/e")"
shape > "$TMP/after"
check "of what existed only one function body and one NOT NULL differ" "c|listing_purchases|fulfilment_method f|transition_listing_purchase_v1" \
  "$(grep -vxFf "$TMP/after" "$TMP/before" | cut -d'|' -f1-3 | sed -E 's/^(f\|[a-z_0-9]+)\|.*/\1/' | paste -sd' ')"
check "the purchase is untouched" "t" "$(su "select to_jsonb(p) - array['starts_on','ends_on','ended_on','ended_by','project_id'] = '$OLD'::jsonb from public.listing_purchases p")"
check "the replaced function keeps its grants" "1|0" "$(su "select count(*) filter (where has_function_privilege('authenticated', oid, 'execute'))||'|'||count(*) filter (where has_function_privilege('anon', oid, 'execute')) from pg_proc where proname = 'transition_listing_purchase_v1'")"
check "the new request function: signed-in people only" "1|0" "$(su "select count(*) filter (where has_function_privilege('authenticated', oid, 'execute'))||'|'||count(*) filter (where has_function_privilege('anon', oid, 'execute')) from pg_proc where proname = 'request_listing_rental_v1'")"
check "the count of rented places: nobody may call it" "0|0" "$(su "select count(*) filter (where has_function_privilege('authenticated', oid, 'execute'))||'|'||count(*) filter (where has_function_privilege('anon', oid, 'execute')) from pg_proc where proname = 'listing_rental_peak_v1'")"
check "the table still has its one policy and only SELECT for signed-in people" "1|SELECT" "$(su "select (select count(*) from pg_policy where polrelid='public.listing_purchases'::regclass)||'|'||(select string_agg(privilege_type, ',') from information_schema.role_table_grants where table_name='listing_purchases' and grantee='authenticated')")"

rent() { # who listing quantity from to extra: days are counted from today
  as "$1" "select 'made' from (select public.request_listing_rental_v1('$(l "$2")', $3, current_date + $4, current_date + $5${6:-}) r) x where r is not null"; }
go() { as "$1" "select public.transition_listing_purchase_v1('$2', '$3'${4:-})"; }
rid() { su "select id from public.listing_purchases where listing_id = '$(l "$1")' and buyer_id = '$2' order by created_at desc, id limit 1"; }
st() { su "select status from public.listing_purchases where id = '$1'"; }
room() { su "update public.listing_purchases set created_at = created_at - interval '2 days'" >/dev/null; }   # past the five a day

echo "== asking to rent =============================================================="
check "places in a house, for a company and its project" "made" "$(rent "$BOWN" 01 4 1 30 ", null, 'Four people', null, null, '$BORG', '$PR1'")"
R1=$(rid 01 "$BOWN")
check "the terms are the listing's own, the rest is what was asked" "House, 6 places|120.50|EUR|pcs|4.000|$SELL|$BORG|$PR1|Four people|requested|1|30|-" \
  "$(su "select concat_ws('|', listing_title, price_amount, currency, unit, quantity, seller_id, buyer_organization_id, project_id, buyer_note, status, starts_on - current_date, ends_on - current_date, coalesce(fulfilment_method,'-')) from public.listing_purchases where id='$R1'")"
check "a repeated press writes nothing, with a code PostgREST answers once" "already_requested 23505" "$(rent "$BOWN" 01 4 1 30) $(code "$BOWN" "select public.request_listing_rental_v1('$(l 01)', 1, current_date, current_date + 1)" | grep -o 23505)"
check "one's own listing, and one's company's" "cannot_rent_own_listing cannot_rent_own_listing" "$(rent "$SELL" 01 1 1 2) $(rent "$MGR" 02 1 1 2 ", 'pickup'")"
check "a sale, a wanted listing" "listing_not_rentable listing_not_rentable" "$(rent "$BUY2" 03 1 1 2 ", 'pickup'") $(rent "$BUY2" 06 1 1 2)"
check "a paused listing and one that does not exist" "listing_not_active listing_not_active" "$(rent "$BUY2" 05 1 1 2) $(rent "$BUY2" 99 1 1 2)"
check "more places than there are; none; no number" "quantity_exceeds_listing invalid_quantity invalid_quantity" "$(rent "$BUY2" 01 7 1 2) $(rent "$BUY2" 01 0 1 2) $(rent "$BUY2" 01 "'NaN'" 1 2)"
check "leaving before arriving, a house for no night, a past start" "invalid_rental_period invalid_rental_period invalid_rental_period" "$(rent "$BUY2" 01 1 5 4) $(rent "$BUY2" 01 1 5 5) $(rent "$BUY2" 01 1 -3 5)"
for d in "null, current_date" "current_date, null" "current_date, 'infinity'" "'-infinity', current_date"; do
  check "a period of ($d)" "invalid_rental_period" "$(as "$BUY2" "select public.request_listing_rental_v1('$(l 01)', 1, $d)")"
done
check "a machine needs its handover, a delivery its place, a real country" "invalid_fulfilment_method delivery_place_required invalid_country" \
  "$(rent "$BUY2" 02 1 1 2) $(rent "$BUY2" 02 1 1 2 ", 'delivery'") $(rent "$BUY2" 02 1 1 2 ", 'delivery', null, 'Site', 'ZZ'")"
check "for an organization the person does not manage" "not_authorized_for_organization" "$(rent "$BUY2" 01 1 1 2 ", null, null, null, null, '$BORG'")"
check "for another company's project, and a project without the company" "project_not_of_organization project_not_of_organization" \
  "$(rent "$BOWN" 07 1 1 2 ", null, null, null, null, '$BORG', '$PR2'") $(rent "$BOWN" 07 1 1 2 ", null, null, null, null, null, '$PR1'")"
check "without a person; not signed in" "not_authenticated REFUSED" "$(as '' "select public.request_listing_rental_v1('$(l 01)', 1, current_date, current_date + 1)") $(refused 'permission denied' "$(as anon "select public.request_listing_rental_v1('$(l 01)', 1, current_date, current_date + 1)")")"
check "nobody asks how much is rented out" "REFUSED" "$(refused 'permission denied' "$(as "$SELL" "select public.listing_rental_peak_v1('$(l 01)', current_date, current_date + 1)")")"
check "none of the refusals wrote a row" "2" "$(su "select count(*) from public.listing_purchases")"
check "a rental listing is still not for sale" "listing_not_purchasable" "$(as "$BUY2" "select public.request_listing_purchase_v1('$(l 02)', 1, 'pickup')")"
check "a stranger sees nothing and their steps get the answer of an unknown id" "0 not_found not_found not_found" "$(as "$OUT" "select count(*) from public.listing_purchases") $(go "$OUT" "$R1" accept) $(go "$OUT" "$R1" end_rental) $(go "$OUT" 00000000-0000-4000-8000-0000000000ff end_rental)"

echo "== never more than there is ===================================================="
check "the owner accepts four of six places" "ok accepted" "$(go "$SELL" "$R1" accept) $(st "$R1")"
check "three more in the same days are refused, two are not" "period_not_available made" "$(rent "$BUY2" 01 3 10 12) $(rent "$BUY2" 01 2 10 12)"
check "a period around them, over their start, over their end" "period_not_available period_not_available period_not_available" "$(rent "$BUY" 01 3 0 40) $(rent "$BUY" 01 3 0 2) $(rent "$BUY" 01 3 29 40)"
check "the day they leave is free, and so are the days before they come" "made" "$(rent "$BUY" 01 6 30 40)"
R2=$(rid 01 "$BUY"); check "... and accepted" "ok" "$(go "$SELL" "$R2" accept)"
check "a stay that ends on their first day" "made ok" "$(rent "$BUY" 01 6 0 1) $(go "$SELL" "$(su "select id from public.listing_purchases where status='requested' and buyer_id='$BUY' and starts_on is not null")" accept)"
R3=$(rid 01 "$BUY2")
check "two waiting places are accepted: the house is full" "ok period_not_available" "$(go "$SELL" "$R3" accept) $(rent "$BUY2" 01 1 11 12)"
check "beside the two days of the full house there is room" "made" "$(rent "$BUY2" 01 2 12 30)"
room
check "two separate short stays do not add up" "made ok made ok made" \
  "$(rent "$BUY" 07 1 1 5) $(go "$SELL" "$(rid 07 "$BUY")" accept) $(rent "$BUY" 07 1 5 9) $(go "$SELL" "$(su "select id from public.listing_purchases where status='requested' and listing_id='$(l 07)'")" accept) $(rent "$BUY2" 07 1 1 9)"
check "what waits takes no place; what is accepted does" "ok period_not_available" "$(go "$SELL" "$(rid 07 "$BUY2")" accept) $(rent "$BUY2" 07 1 4 6)"
check "the listing now offers fewer: a waiting request no longer fits" "made period_not_available requested" \
  "$(rent "$OUT" 07 1 20 25) $(su "update public.marketplace_listings set quantity = 0.5 where id='$(l 07)'" >/dev/null; go "$SELL" "$(rid 07 "$OUT")" accept) $(st "$(rid 07 "$OUT")")"
check "a listing without a quantity is its owner's to count" "made ok made ok" "$(rent "$BUY" 04 3 1 9) $(go "$SELL" "$(rid 04 "$BUY")" accept) $(rent "$BUY2" 04 3 1 9) $(go "$SELL" "$(rid 04 "$BUY2")" accept)"
check "a drill for one day, twice; the third is one too many; the next day is free" "made ok period_not_available made" \
  "$(rent "$BUY" 08 2 3 3 ", 'pickup'") $(go "$SELL" "$(rid 08 "$BUY")" accept) $(rent "$BUY2" 08 1 3 3 ", 'pickup'") $(rent "$BUY2" 08 1 4 4 ", 'pickup'")"
check "a cancelled rental gives its places back" "ok made" "$(go "$BUY" "$(rid 08 "$BUY")" cancel) $(rent "$OUT" 08 2 3 3 ", 'pickup'")"

echo "== the handover, and an earlier end ============================================"
check "a rental is not ended before both marked the handover" "invalid_transition invalid_transition" "$(go "$BOWN" "$R1" end_rental) $(go "$BOWN" "$R1" handed_over >/dev/null; go "$BOWN" "$R1" end_rental)"
check "both marks: handed over; it cannot be cancelled" "ok fulfilled invalid_transition" "$(go "$SELL" "$R1" handed_over) $(st "$R1") $(go "$BOWN" "$R1" cancel)"
su "update public.listing_purchases set starts_on = current_date - 10 where id = '$R1'" >/dev/null
check "the renter leaves early: the agreed days stay, the end is today and theirs" "ok fulfilled|-10|30|0|buyer" \
  "$(go "$BOWN" "$R1" end_rental) $(su "select concat_ws('|', status, starts_on - current_date, ends_on - current_date, ended_on - current_date, ended_by) from public.listing_purchases where id='$R1'")"
check "it ends once" "invalid_transition" "$(go "$SELL" "$R1" end_rental)"
room
check "the places are free from that day" "made" "$(rent "$OUT" 01 4 13 20)"
su "update public.listing_purchases set status='fulfilled', seller_handed_over_at=now(), buyer_handed_over_at=now(), starts_on=current_date-5, ends_on=current_date where id='$R3'" >/dev/null
check "a rental that is over has nothing to end" "invalid_transition" "$(go "$SELL" "$R3" end_rental)"
P0=$(rid 03 "$BUY")
check "a purchase goes on as before, and has no rental to end" "ok ok ok fulfilled invalid_transition" "$(go "$SELL" "$P0" accept) $(go "$SELL" "$P0" handed_over) $(go "$BUY" "$P0" handed_over) $(st "$P0") $(go "$SELL" "$P0" end_rental)"
check "a purchase cannot lose its handover method, nor a rental half its period" "REFUSED REFUSED" \
  "$(refused 'listing_purchases_method_or_rental' "$(su "update public.listing_purchases set fulfilment_method = null where id='$P0'")") $(refused 'listing_purchases_rental_period' "$(su "update public.listing_purchases set ends_on = null where id='$R1'")")"

echo "== two at once ================================================================="
both() { { printf '%s\n' "set role authenticated; set request.jwt.claim.sub = '$1'; begin; $2; select pg_sleep(1); commit;" | db authenticator lr1 -f - 2>&1 | clean > "$TMP/one"; } & local j=$!
  sleep 0.4; as "$3" "$4" > "$TMP/two"; wait $j; echo "$(cat "$TMP/one") $(cat "$TMP/two")"; }
act() { echo "select public.transition_listing_purchase_v1('$1','$2')"; }
rent "$BUY" 09 1 1 9 >/dev/null; rent "$BUY2" 09 1 5 12 >/dev/null
check "one flat, two requests, both accepted at once: one gets it" "ok period_not_available 1" \
  "$(both "$SELL" "$(act "$(rid 09 "$BUY")" accept)" "$SELL" "$(act "$(rid 09 "$BUY2")" accept)") $(su "select count(*) from public.listing_purchases where listing_id='$(l 09)' and status='accepted'")"
room
check "two pending requests before deletion" "made made" "$(rent "$BUY" 11 1 1 9) $(rent "$BUY2" 11 1 1 9)"
D1=$(rid 11 "$BUY"); D2=$(rid 11 "$BUY2")
as "$SELL" "select public.delete_marketplace_listing_v1('$(l 11)')" >/dev/null
check "deletion prevents both acceptances but preserves both requests" "period_not_available period_not_available requested requested" \
  "$(go "$SELL" "$D1" accept) $(go "$SELL" "$D2" accept) $(st "$D1") $(st "$D2")"
check "arrival today" "made" "$(rent "$BUY" 12 1 0 3)"
EARLY=$(rid 12 "$BUY")
check "occupied until explicit checkout" "ok ok ok period_not_available" \
  "$(go "$SELL" "$EARLY" accept) $(go "$SELL" "$EARLY" handed_over) $(go "$BUY" "$EARLY" handed_over) $(rent "$BUY2" 12 1 0 1)"
check "checkout on arrival day releases tonight" "ok made ok" \
  "$(go "$BUY" "$EARLY" end_rental) $(rent "$BUY2" 12 1 0 1) $(go "$SELL" "$(rid 12 "$BUY2")" accept)"
room

rent "$BUY" 10 1 1 9 >/dev/null; C=$(rid 10 "$BUY")
check "the listing is deleted while the request is accepted: no deadlock, the request stands" "ok accepted|-" \
  "$(both "$SELL" "$(act "$C" accept)" "$SELL" "select public.delete_marketplace_listing_v1('$(l 10)')" | awk '{print $1}') $(su "select status||'|'||coalesce(listing_id::text,'-') from public.listing_purchases where id='$C'")"

echo "== who stays there ============================================================="
W1=e0000000-0000-4000-8000-000000000001; W2=e0000000-0000-4000-8000-000000000002; W3=e0000000-0000-4000-8000-000000000003
seed "insert into public.workers (id, profile_id, display_name) values ('$W1','$OUT','One'),('$W2','$BUY2','Two'),('$W3','$BUY','Three') on conflict (profile_id) do update set id = excluded.id;"
seed "insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at) values ('$BORG','$OUT','member','active',now()),('$BORG','$BUY2','member','active',now()),('$SORG','$BUY','member','active',now()) on conflict do nothing;"
seed "update public.marketplace_listings set quantity = 9, location_label = 'Oslo' where id = '$(l 07)'; delete from public.listing_purchases where listing_id = '$(l 07)';"
check "a house for the company, still waiting" "made" "$(rent "$BOWN" 07 4 1 30 ", null, null, null, null, '$BORG'")"
R7=$(su "select id from public.listing_purchases where listing_id = '$(l 07)' and buyer_id = '$BOWN'")
put() { as "$1" "select public.set_listing_rental_person_v1('$2', '$3'${4:+, current_date + $4, current_date + $5})"; }
stays() { su "select coalesce(string_agg(right(worker_id::text,1)||':'||(starts_on - current_date)||'-'||(ends_on - current_date), ' ' order by worker_id),'-') from public.listing_rental_people where rental_id = '$1'"; }
check "nobody is named before the owner accepts" "invalid_transition ok" "$(put "$BOWN" "$R7" "$W1" 1 30) $(go "$SELL" "$R7" accept)"
check "a manager of the company names two people; naming one again changes the days" "ok ok ok 1:2-9 2:1-30" "$(put "$BMGR" "$R7" "$W1" 1 30) $(put "$BOWN" "$R7" "$W2" 1 30) $(put "$BOWN" "$R7" "$W1" 2 9) $(stays "$R7")"
check "the row holds the place and the town, no terms" "Two rooms|Oslo|$BORG" "$(su "select concat_ws('|', place, location_label, organization_id) from public.listing_rental_people where worker_id = '$W1'")"
check "days outside the rental, no night, one day missing" "invalid_days invalid_days invalid_days invalid_days" \
  "$(put "$BOWN" "$R7" "$W1" 0 9) $(put "$BOWN" "$R7" "$W1" 2 31) $(put "$BOWN" "$R7" "$W1" 3 3) $(as "$BOWN" "select public.set_listing_rental_person_v1('$R7', '$W1', current_date + 2)")"
check "somebody of another company; nobody" "person_not_in_organization person_not_in_organization" "$(put "$BOWN" "$R7" "$W3" 1 9) $(put "$BOWN" "$R7" 00000000-0000-4000-8000-000000000009 1 9)"
check "the owner of the listing, a stranger, the person: none of them names or removes" "not_found not_found not_found not_found" "$(put "$SELL" "$R7" "$W1" 1 9) $(put "$OWN" "$R7" "$W1") $(put "$OUT" "$R7" "$W1") $(put "$BOWN" "$P0" "$W1" 1 9)"
check "not signed in" "REFUSED REFUSED" "$(refused 'permission denied' "$(as anon "select public.set_listing_rental_person_v1('$R7', '$W1')")") $(refused 'permission denied' "$(as anon "select count(*) from public.listing_rental_people")")"
check "nobody writes the table directly" "REFUSED REFUSED" "$(refused 'permission denied' "$(as "$BOWN" "delete from public.listing_rental_people")") $(refused 'permission denied' "$(as "$BOWN" "update public.listing_rental_people set place = 'x'")")"
check "who reads: the company both, the person their own, the owner of the house none" "2 2 1 0" \
  "$(as "$BOWN" "select count(*) from public.listing_rental_people") $(as "$BMGR" "select count(*) from public.listing_rental_people") $(as "$OUT" "select count(*) from public.listing_rental_people") $(as "$SELL" "select count(*) from public.listing_rental_people")"
check "the person does not see the rental itself" "0" "$(as "$OUT" "select count(*) from public.listing_purchases where id = '$R7'")"
M=$(rid 08 "$BUY2"); su "update public.listing_purchases set buyer_organization_id = '$BORG', status = 'accepted' where id = '$M'" >/dev/null
check "nobody lives in a drill" "invalid_transition" "$(as "$BOWN" "select public.set_listing_rental_person_v1('$M', '$W1', current_date + 4, current_date + 5)")"
check "taken off, and taken off again" "ok ok 1:2-9" "$(put "$BOWN" "$R7" "$W2") $(put "$BOWN" "$R7" "$W2") $(stays "$R7")"
su "update public.listing_purchases set starts_on = current_date - 10, status = 'fulfilled', seller_handed_over_at = now(), buyer_handed_over_at = now() where id = '$R7'" >/dev/null
put "$BOWN" "$R7" "$W2" -5 20 >/dev/null
check "the rental ends today: who is there leaves today, who had not come is not expected" "ok 2:-5-0" "$(go "$BOWN" "$R7" end_rental) $(stays "$R7")"
check "after the end nobody is named for later days" "invalid_days" "$(put "$BOWN" "$R7" "$W1" 1 5)"
room; rent "$BOWN" 07 1 40 50 ", null, null, null, null, '$BORG'" >/dev/null
R8=$(su "select id from public.listing_purchases where listing_id = '$(l 07)' and starts_on = current_date + 40"); go "$SELL" "$R8" accept >/dev/null; put "$BOWN" "$R8" "$W1" 40 50 >/dev/null
check "a cancelled rental keeps nobody" "1:40-50 ok -" "$(stays "$R8") $(go "$SELL" "$R8" cancel) $(stays "$R8")"
rent "$BOWN" 07 1 60 70 ", null, null, null, null, '$BORG'" >/dev/null
R9=$(su "select id from public.listing_purchases where listing_id = '$(l 07)' and starts_on = current_date + 60"); go "$SELL" "$R9" accept >/dev/null
check "the rental is cancelled while a person is named: nobody is left in it" "ok invalid_transition -" \
  "$(both "$SELL" "$(act "$R9" cancel)" "$BOWN" "select public.set_listing_rental_person_v1('$R9', '$W1', current_date + 60, current_date + 70)") $(stays "$R9")"
check "the person's column has its erasure decision" "allow_cascade" "$(su "select treatment from public.privacy_erasure_registry_v3 where table_name = 'listing_rental_people'")"
su "delete from public.workers where id = '$W2'" >/dev/null
check "a deleted person leaves no stay, the rental remains" "- fulfilled" "$(stays "$R7") $(st "$R7")"

echo "== the project, and erasure ===================================================="
su "delete from public.projects where id='$PR1'" >/dev/null
check "a deleted project leaves the rental" "fulfilled|-" "$(su "select status||'|'||coalesce(project_id::text,'-') from public.listing_purchases where id='$R1'")"
check "no new person column: the erasure decisions stay the three there were" "buyer_id,carrier_note_by,seller_id" "$(su "select string_agg(column_name, ',' order by column_name) from public.privacy_erasure_registry_v3 where table_name='listing_purchases'")"
check "every person column of the table has its decision" "0" "$(su "select count(*) from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum = any(c.conkey) where c.conrelid='public.listing_purchases'::regclass and c.confrelid='public.profiles'::regclass and a.attname not in (select column_name from public.privacy_erasure_registry_v3 where table_name='listing_purchases')")"

echo "== rollback ===================================================================="
db postgres lr1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$TMP/e"
check "it refuses while a rental exists" "REFUSED" "$(refused 'rollback refused' "$(cat "$TMP/e")")"
su "delete from public.listing_purchases where starts_on is not null" >/dev/null
db postgres lr1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$TMP/e"; check "without rentals it runs, and the purchase stays" "|1" "$(grep -m1 ERROR "$TMP/e")|$(su "select count(*) from public.listing_purchases")"
shape > "$TMP/down"; check "the schema is exactly what it was" "" "$(diff "$TMP/before" "$TMP/down" | head -1)"
db postgres lr1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "and the migration applies again" "" "$(grep -m1 ERROR "$TMP/e")"

echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" = 0 ]
