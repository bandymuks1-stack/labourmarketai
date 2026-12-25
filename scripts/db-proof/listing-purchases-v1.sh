#!/usr/bin/env bash
# ============================================================================
# listing-purchases-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Replays the repository's WHOLE migration chain up to 20261223173000, so the
# listings, manages_organization, the erasure functions and the RLS policies are
# the real ones, then proves the migration and its rollback. Only pg_cron (not
# installed here) may fail in the chain. SYNTHETIC ids only.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 54378 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=54378 bash scripts/db-proof/listing-purchases-v1.sh
#
# Uses databases `lp_base` and `lp1` (dropped and rebuilt; PGPROOF_KEEP_BASE=1
# keeps the replayed base). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8 PGOPTIONS="--client-min-messages=warning"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261223173000_listing_purchases_v1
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
su() { printf '%s\n' "$1" | db postgres lp1 -f - 2>&1 | clean; }
as() { local who="$1" pre="set role authenticated; set request.jwt.claim.sub = '$1';"   # an API request
       [ "$who" = anon ] && pre="set role anon;"
       printf '%s\n%s\n' "$pre" "$2" | db authenticator lp1 -f - 2>&1 | clean; }
refused() { grep -qiE "$1" <<< "$2" && echo REFUSED || echo "ALLOWED: $2"; }
code() { printf '%s\n' '\set VERBOSITY sqlstate' "set role authenticated; set request.jwt.claim.sub = '$1';" "$2" | db authenticator lp1 -f - 2>&1 | clean; }

echo "== the real migration chain ===================================================="
if [ "${PGPROOF_KEEP_BASE:-}" != 1 ] || ! db postgres lp_base -c "select 1" >/dev/null 2>&1; then
  db postgres postgres -c "drop database if exists lp_base" -c "create database lp_base" || exit 1
  db postgres postgres -c "alter database lp_base set search_path = public, extensions" || exit 1
  db postgres lp_base -v ON_ERROR_STOP=1 -f "$HERE/team-roles-project-role-v1.prelude.sql" >/dev/null 2>"$TMP/e" || { cat "$TMP/e"; exit 1; }
  ran=0; bad=""
  for f in "$REPO"/supabase/migrations/*.sql; do
    [[ "$(basename "$f")" < "$NAME" ]] || continue
    ran=$((ran+1))
    db postgres lp_base -1 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$TMP/e" || {
      grep -q 'extension "pg_cron" is not available' "$TMP/e" || { bad="$bad $(basename "$f")"; grep -m1 ERROR "$TMP/e"; }; }
  done
  check "every migration before this one applies ($ran files; pg_cron alone excused)" "" "$bad"
fi
db postgres postgres -c "drop database if exists lp1" -c "create database lp1 template lp_base" || exit 1
db postgres postgres -c "alter database lp1 set search_path = public, extensions" || exit 1

p() { echo "a0000000-0000-4000-8000-00000000000$1"; }
SELL=$(p 1)   # sells as a person
BUY=$(p 2)    # buys as a person
OUT=$(p 3)    # a stranger
OWN=$(p 4)    # owns the selling company
MGR=$(p 5)    # manages the selling company
BOWN=$(p 6)   # owns the buying company
BUY2=$(p 7)   # a second buyer
BMGR=$(p 8)   # manages the buying company
seed() { printf '%s\n' "$1" | db postgres lp1 -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$TMP/e" || { echo "SEED FAILED"; cat "$TMP/e"; exit 1; }; }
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
listing 01 "$SELL" null sale goods_household 'Oak chair' 4 active null
listing 02 "$OWN" "'$SORG'" sale tools 'Drill' null active null
listing 03 "$SELL" null rental tools 'Saw for rent' 1 active null
listing 04 "$SELL" null sale premises 'Workshop' 1 active null
listing 05 "$SELL" null sale goods_other 'Paused lamp' 1 paused null
listing 06 "$SELL" null sale goods_other 'Closed lamp' 1 closed null
listing 07 "$SELL" null sale goods_other 'Expired lamp' 1 active "now() - interval '1 day'"
listing 08 "$SELL" null wanted goods_other 'Lamp wanted' 1 active null
listing 09 "$SELL" null sale goods_other 'Table' 9 active null
listing 14 "$MGR" "'$SORG'" sale tools 'Ladder' null active null
for n in 10 11 12 13 15; do listing $n "$SELL" null sale goods_other "Item $n" 9 active null; done

shape() { db postgres lp1 -c "select 'c', table_name, column_name, data_type, is_nullable from information_schema.columns where table_schema='public'
  union all select 'f', p.proname, md5(p.prosrc), p.prosecdef::text, coalesce(array_to_string(p.proacl,','),'') from pg_proc p where p.pronamespace='public'::regnamespace
  union all select 'p', polrelid::regclass::text, polname, pg_get_expr(polqual,polrelid), coalesce(pg_get_expr(polwithcheck,polrelid),'') from pg_policy
  union all select 'r', c.relname, c.relkind::text, coalesce(array_to_string(c.relacl,','),''), '' from pg_class c where c.relnamespace='public'::regnamespace
  union all select 't', tgrelid::regclass::text, tgname, pg_get_triggerdef(oid), '' from pg_trigger where not tgisinternal
  union all select 'k', conrelid::regclass::text, conname, pg_get_constraintdef(oid), '' from pg_constraint where connamespace='public'::regnamespace
  union all select 'g', table_name, column_name, treatment, '' from public.privacy_erasure_registry_v3 order by 1,2,3,4,5"; }
shape > "$TMP/before"

echo "== up =========================================================================="
db postgres lp1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "the migration applies" "" "$(grep -m1 ERROR "$TMP/e")"
shape > "$TMP/after"
check "nothing that existed is changed" "" "$(grep -vxFf "$TMP/after" "$TMP/before" | head -1)"
check "one table, one policy, three functions are new" "listing_purchases listing_purchases_select listing_purchase_counterpart_v1,request_listing_purchase_v1,transition_listing_purchase_v1" \
  "$(comm -13 <(sort "$TMP/before") <(sort "$TMP/after") > "$TMP/new"; echo "$(grep '^r|' "$TMP/new" | cut -d'|' -f2,3 | grep '|r$' | cut -d'|' -f1) $(grep '^p|' "$TMP/new" | cut -d'|' -f3) $(grep '^f|' "$TMP/new" | cut -d'|' -f2 | paste -sd,)")"
check "RLS is on and forced" "true|true" "$(su "select relrowsecurity||'|'||relforcerowsecurity from pg_class where oid = 'public.listing_purchases'::regclass" | sed 's/^t|t$/true|true/')"
check "signed-in people may only read the table; anon nothing" "SELECT|none" \
  "$(su "select (select string_agg(privilege_type, ',') from information_schema.role_table_grants where table_name='listing_purchases' and grantee='authenticated')||'|'||coalesce((select string_agg(privilege_type, ',') from information_schema.role_table_grants where table_name='listing_purchases' and grantee in ('anon','PUBLIC')),'none')")"
check "only signed-in people may call the three functions" "3|0" \
  "$(su "select count(*) filter (where has_function_privilege('authenticated', oid, 'execute'))||'|'||count(*) filter (where has_function_privilege('anon', oid, 'execute')) from pg_proc where proname in ('listing_purchase_counterpart_v1','request_listing_purchase_v1','transition_listing_purchase_v1')")"

req() { local who=$1 id=$2 extra=${3:-"1, 'pickup'"}; as "$who" "select 'made' from (select public.request_listing_purchase_v1('$(l "$id")', $extra) r) x where r is not null"; }
go() { as "$1" "select public.transition_listing_purchase_v1('$2', '$3'${4:-})"; }
pid() { su "select id from public.listing_purchases where listing_id = '$(l "$1")' and buyer_id = '$2' order by created_at desc, id limit 1"; }
st() { su "select status from public.listing_purchases where id = '$1'"; }
talk() { as "$1" "select coalesce(public.listing_purchase_counterpart_v1('$2')::text, 'nobody')"; }
sees() { as "$1" "select count(*) from public.listing_purchases"; }

echo "== a buyer asks ================================================================"
check "with delivery: place, country, date and a note" "made" "$(req "$BUY" 01 "2, 'delivery', 'Please call', '  Street 1  ', 'lt', current_date + 7")"
P1=$(pid 01 "$BUY")
check "the terms are the listing's own, the rest is what the buyer wrote" "Oak chair|120.50|EUR|pcs|2.000|$SELL|Street 1|LT|Please call|requested" \
  "$(su "select concat_ws('|', listing_title, price_amount, currency, unit, quantity, seller_id, delivery_location_label, delivery_country, buyer_note, status) from public.listing_purchases where id = '$P1'")"
check "a repeated press writes nothing" "already_requested 1" "$(req "$BUY" 01) $(su "select count(*) from public.listing_purchases")"
check "... with a code PostgREST answers once" "23505" "$(code "$BUY" "select public.request_listing_purchase_v1('$(l 01)', 1, 'pickup')" | grep -o 23505)"
check "own listing" "cannot_purchase_own_listing" "$(req "$SELL" 01)"
check "a manager of the selling company" "cannot_purchase_own_listing" "$(req "$MGR" 02)"
check "a rental" "listing_not_purchasable" "$(req "$BUY" 03)"
check "property" "listing_not_purchasable" "$(req "$BUY" 04)"
check "a wanted listing" "listing_not_purchasable" "$(req "$BUY" 08)"
check "a paused listing" "listing_not_active" "$(req "$BUY" 05)"
check "a closed listing" "listing_not_active" "$(req "$BUY" 06)"
check "an expired listing" "listing_not_active" "$(req "$BUY" 07)"
check "a listing that does not exist gets the same answer" "listing_not_active" "$(req "$BUY" 99)"
check "more than the seller has" "quantity_exceeds_listing" "$(req "$BUY" 09 "10, 'pickup'")"
check "zero, a rounded zero, no number" "invalid_quantity invalid_quantity invalid_quantity" "$(req "$BUY" 09 "0, 'pickup'") $(req "$BUY" 09 "0.0001, 'pickup'") $(req "$BUY" 09 "'NaN', 'pickup'")"
check "delivery without a place" "delivery_place_required" "$(req "$BUY" 09 "1, 'delivery', null, '   '")"
check "an unknown handover" "invalid_fulfilment_method" "$(req "$BUY" 09 "1, 'drone'")"
check "a country that is no country" "invalid_country invalid_country" "$(req "$BUY" 09 "1, 'delivery', null, 'x', 'LTU'") $(req "$BUY" 09 "1, 'delivery', null, 'x', 'ZZ'")"
for d in "current_date - 5" "'infinity'" "'-infinity'" "'10000-01-01'"; do
  check "a wanted day of $d" "invalid_requested_date" "$(req "$BUY" 09 "1, 'pickup', null, null, null, $d")"
done
check "for an organization the buyer does not manage" "not_authorized_for_organization" "$(req "$BUY" 09 "1, 'pickup', null, null, null, null, '$BORG'")"
check "without a person" "not_authenticated" "$(as '' "select public.request_listing_purchase_v1('$(l 09)', 1, 'pickup')")"
check "not signed in" "REFUSED" "$(refused 'permission denied' "$(as anon "select public.request_listing_purchase_v1('$(l 09)', 1, 'pickup')")")"
check "none of the refusals wrote a row" "1" "$(su "select count(*) from public.listing_purchases")"
check "no refusal anywhere uses a code PostgREST repeats" "0" "$(su "select count(*) from pg_proc where proname in ('listing_purchase_counterpart_v1','request_listing_purchase_v1','transition_listing_purchase_v1') and prosrc ~ '40001|40P01'")"

echo "== a third person sees and changes nothing ====================================="
check "the buyer and the seller see it" "1 1" "$(sees "$BUY") $(sees "$SELL")"
check "a stranger sees nothing" "0" "$(sees "$OUT")"
check "not signed in sees nothing" "REFUSED" "$(refused 'permission denied' "$(sees anon)")"
for a in accept decline handed_over cancel nonsense; do
  check "a stranger's '$a' gets the answer of an unknown id" "not_found|not_found" "$(go "$OUT" "$P1" $a)|$(go "$OUT" 00000000-0000-4000-8000-0000000000ff $a)"
done
check "not signed in cannot act" "REFUSED" "$(refused 'permission denied' "$(as anon "select public.transition_listing_purchase_v1('$P1','accept')")")"
check "nobody writes the table directly" "REFUSED REFUSED REFUSED" \
  "$(refused 'permission denied' "$(as "$SELL" "update public.listing_purchases set status = 'accepted'")") $(refused 'permission denied' "$(as "$BUY" "delete from public.listing_purchases")") $(refused 'permission denied' "$(as "$OUT" "insert into public.listing_purchases (seller_id, buyer_id, listing_title, quantity, fulfilment_method) values ('$OUT','$OUT','x',1,'pickup')")")"
check "it is still as the buyer left it" "requested" "$(st "$P1")"

echo "== accept, then both mark the handover ========================================="
check "the buyer cannot accept" "not_seller" "$(go "$BUY" "$P1" accept)"
check "nobody marks a handover before it is accepted" "invalid_transition invalid_transition" "$(go "$BUY" "$P1" handed_over) $(go "$SELL" "$P1" handed_over)"
check "the seller has no cancel on a request, only a decline" "invalid_transition" "$(go "$SELL" "$P1" cancel)"
check "the seller accepts, with a note and the carrier" "ok accepted|See you|Van" "$(go "$SELL" "$P1" accept ", ' See you ', 'Van'") $(su "select concat_ws('|', status, seller_note, carrier_note) from public.listing_purchases where id='$P1'")"
check "accepting again changes nothing" "invalid_transition accepted" "$(go "$SELL" "$P1" accept) $(st "$P1")"
check "the seller marks the handover: not closed yet" "ok accepted" "$(go "$SELL" "$P1" handed_over) $(st "$P1")"
M1=$(su "select seller_handed_over_at||'|'||updated_at from public.listing_purchases where id='$P1'")
check "a repeated press is quiet and changes nothing" "ok $M1" "$(go "$SELL" "$P1" handed_over ", 'n', 'other'") $(su "select seller_handed_over_at||'|'||updated_at from public.listing_purchases where id='$P1'")"
check "the side that marked it cannot cancel" "already_handed_over" "$(go "$SELL" "$P1" cancel)"
check "the buyer marks it too: closed" "ok fulfilled" "$(go "$BUY" "$P1" handed_over) $(st "$P1")"
check "a press on a closed purchase: the same mark is quiet, the rest is refused" "ok invalid_transition invalid_transition" "$(go "$BUY" "$P1" handed_over) $(go "$BUY" "$P1" cancel) $(go "$SELL" "$P1" decline)"
check "an unknown action by a side" "bad_action" "$(go "$BUY" "$P1" nonsense)"
check "a closed purchase leaves room for a new request" "made" "$(req "$BUY" 01)"
P2=$(pid 01 "$BUY"); [ "$P2" = "$P1" ] && P2=$(su "select id from public.listing_purchases where status='requested' and buyer_id='$BUY'")
check "the buyer takes it back" "ok cancelled|buyer" "$(go "$BUY" "$P2" cancel) $(su "select status||'|'||cancelled_by from public.listing_purchases where id='$P2'")"
req "$BUY2" 01 >/dev/null; P3=$(pid 01 "$BUY2")
check "the seller declines another" "ok declined" "$(go "$SELL" "$P3" decline ", 'Sold'") $(st "$P3")"
check "each buyer sees only their own" "2 1" "$(sees "$BUY") $(sees "$BUY2")"

echo "== organizations ==============================================================="
check "a company buys from a company" "made" "$(req "$BOWN" 02 "3, 'pickup', null, null, null, null, '$BORG'")"
P4=$(pid 02 "$BOWN")
check "the two sides talk to each other; a manager of a side too" "$OWN $BOWN $BOWN" "$(talk "$BOWN" "$P4") $(talk "$OWN" "$P4") $(talk "$MGR" "$P4")"
check "a stranger, an unknown id and no person get nobody" "nobody nobody nobody" "$(talk "$OUT" "$P4") $(talk "$OWN" 00000000-0000-4000-8000-0000000000ff) $(talk '' "$P4")"
check "a manager of the selling company sees it and accepts" "1 ok" "$(sees "$MGR") $(go "$MGR" "$P4" accept)"
check "the buyer now talks to who accepted" "$MGR" "$(talk "$BOWN" "$P4")"
check "the owner and the manager are one side: the second mark is not the buyer's" "ok ok accepted" "$(go "$OWN" "$P4" handed_over ", null, 'Blue van'") $(go "$MGR" "$P4" handed_over) $(st "$P4")"
check "the note at the handover keeps its own author beside who accepted" "$MGR|Blue van|$OWN" "$(su "select concat_ws('|', seller_id, carrier_note, carrier_note_by) from public.listing_purchases where id='$P4'")"
su "update public.engagement_contexts set status = 'ended' where profile_id = '$MGR'" >/dev/null
check "a manager who left the company sees and changes nothing" "0 not_found" "$(sees "$MGR") $(go "$MGR" "$P4" cancel)"
check "... also of a request made after they left on the listing THEY published" "made $MGR 0 not_found not_found" \
  "$(req "$BUY2" 14 "1, 'delivery', 'Private note', 'Private street 3', 'LT'") $(su "select seller_id from public.listing_purchases where listing_id='$(l 14)'") $(sees "$MGR") $(go "$MGR" "$(pid 14 "$BUY2")" accept) $(go "$MGR" "$(pid 14 "$BUY2")" decline)"
P10=$(pid 14 "$BUY2")
check "the buyer never talks to who left, also when they accepted; who left to nobody" "$OWN $OWN nobody" "$(talk "$BUY2" "$P10") $(talk "$BOWN" "$P4") $(talk "$MGR" "$P10")"
check "the company's owner answers it, and is the person on it from then on" "ok accepted|$OWN|Ours" "$(go "$OWN" "$P10" accept ", 'Ours'") $(su "select concat_ws('|', status, seller_id, seller_note) from public.listing_purchases where id='$P10'")"
check "a manager of the buying company asks for it" "made ok" "$(req "$BMGR" 14 "2, 'pickup', null, null, null, null, '$BORG'") $(go "$OWN" "$(pid 14 "$BMGR")" accept)"
P11=$(pid 14 "$BMGR")
su "update public.engagement_contexts set status = 'ended' where profile_id = '$BMGR'" >/dev/null
check "after leaving they still read what they asked for, and only that" "1 $P11" "$(sees "$BMGR") $(as "$BMGR" "select id from public.listing_purchases")"
check "... and act no more for the company" "not_found not_found accepted" "$(go "$BMGR" "$P11" handed_over) $(go "$BMGR" "$P11" cancel) $(st "$P11")"
check "the seller talks to who manages the buying company now; the buyer who left to nobody" "$BOWN nobody" "$(talk "$OWN" "$P11") $(talk "$BMGR" "$P11")"
check "the buying company's owner still can" "ok cancelled" "$(go "$BOWN" "$P11" cancel) $(st "$P11")"
check "a cancelled purchase opens no talk" "nobody" "$(talk "$OWN" "$P11")"
# The last owner cannot be removed (the platform's own trigger), so the row is set past it.
su "set session_replication_role = replica; update public.engagement_contexts set status = 'ended' where profile_id = '$OWN'; update public.company_memberships set status='revoked', revoked_at=now() where profile_id='$OWN'" >/dev/null
check "an organization nobody manages has nobody to talk to" "nobody" "$(talk "$BUY2" "$P10")"
su "set session_replication_role = replica; update public.engagement_contexts set status = 'active' where profile_id = '$OWN'; update public.company_memberships set status='active', revoked_at=null where profile_id='$OWN'" >/dev/null
check "... and has them back when they return" "$OWN" "$(talk "$BUY2" "$P10")"
check "deleting an organization cannot turn its purchase into a person's (both keys restrict)" "r,r" \
  "$(su "select string_agg(confdeltype::text, ',') from pg_constraint where conrelid = 'public.listing_purchases'::regclass and confrelid = 'public.organizations'::regclass")"

echo "== limits, and two statements that differ ======================================"
for n in 1 2 3 4 5; do req "$BUY" 15 >/dev/null; go "$BUY" "$(su "select id from public.listing_purchases where status='requested' and listing_id='$(l 15)'")" cancel >/dev/null; done
check "asking, taking back and asking again ends at five a day" "too_many_requests 5" "$(req "$BUY" 15) $(su "select count(*) from public.listing_purchases where listing_id='$(l 15)'")"
check "another buyer is not held back by it" "made" "$(req "$BUY2" 15)"
su "update public.listing_purchases set created_at = created_at - interval '2 days' where buyer_id='$BUY' and listing_id='$(l 15)'" >/dev/null
check "and a day later the same buyer may ask again" "made" "$(req "$BUY" 15)"
P12=$(su "select id from public.listing_purchases where status='requested' and listing_id='$(l 15)' and buyer_id='$BUY'"); go "$SELL" "$P12" accept >/dev/null; go "$SELL" "$P12" handed_over >/dev/null
check "a buyer who did not get it may cancel; the seller's mark stays beside it" "ok cancelled|buyer|true" "$(go "$BUY" "$P12" cancel) $(su "select status||'|'||cancelled_by||'|'||(seller_handed_over_at is not null)::text from public.listing_purchases where id='$P12'")"

echo "== two actions at once ========================================================="
both() { # who1 sql1 who2 sql2: the first holds its row lock while the second starts
  { printf '%s\n' "set role authenticated; set request.jwt.claim.sub = '$1'; begin; $2; select pg_sleep(1); commit;" | db authenticator lp1 -f - 2>&1 | clean > "$TMP/one"; } & local j=$!
  sleep 0.4; as "$3" "$4" > "$TMP/two"; wait $j; echo "$(cat "$TMP/one") $(cat "$TMP/two")"; }
act() { echo "select public.transition_listing_purchase_v1('$1','$2')"; }
req "$BUY" 09 >/dev/null; P5=$(pid 09 "$BUY")
check "accept and the buyer's cancel: the second acts on what the first did" "ok ok cancelled" "$(both "$SELL" "$(act "$P5" accept)" "$BUY" "$(act "$P5" cancel)") $(st "$P5")"
req "$BUY" 09 >/dev/null; P6=$(su "select id from public.listing_purchases where status='requested' and buyer_id='$BUY'")
check "the buyer's cancel and accept: one wins" "ok invalid_transition cancelled" "$(both "$BUY" "$(act "$P6" cancel)" "$SELL" "$(act "$P6" accept)") $(st "$P6")"
req "$BUY" 09 >/dev/null; P7=$(su "select id from public.listing_purchases where status='requested' and buyer_id='$BUY'"); go "$SELL" "$P7" accept >/dev/null
check "both mark the handover at once: closed, no mark lost" "ok ok fulfilled" "$(both "$SELL" "$(act "$P7" handed_over)" "$BUY" "$(act "$P7" handed_over)") $(st "$P7")"
R="select 'made' from (select public.request_listing_purchase_v1('$(l 10)', 1, 'pickup') r) x"
check "the same request twice at once: one row" "made already_requested 1" "$(both "$BUY" "$R" "$BUY" "$R") $(su "select count(*) from public.listing_purchases where listing_id='$(l 10)'")"
check "the seller closes the listing while a buyer asks: the buyer waits and is refused" "listing_not_active 0" \
  "$(both "$SELL" "select public.set_marketplace_listing_status_v2('$(l 11)','closed')" "$BUY" "select public.request_listing_purchase_v1('$(l 11)', 1, 'pickup')" | awk '{print $NF}') $(su "select count(*) from public.listing_purchases where listing_id='$(l 11)'")"
check "a buyer asks while the seller closes: the request stands, the listing is closed" "made 1|closed" \
  "$(both "$BUY" "select 'made' from (select public.request_listing_purchase_v1('$(l 12)', 1, 'pickup') r) x" "$SELL" "select public.set_marketplace_listing_status_v2('$(l 12)','closed')" | sed 's/ *$//') $(su "select (select count(*) from public.listing_purchases where listing_id='$(l 12)')||'|'||(select status from public.marketplace_listings where id='$(l 12)')")"

echo "== the listing goes, the purchase stays ========================================"
P8=$(pid 12 "$BUY")
check "a request on a listing closed later is still answered" "ok" "$(go "$SELL" "$P8" accept)"
as "$SELL" "select public.delete_marketplace_listing_v1('$(l 12)')" >/dev/null
check "a deleted listing leaves the purchase with its title" "-|Item 12|accepted" "$(su "select coalesce(listing_id::text,'-')||'|'||listing_title||'|'||status from public.listing_purchases where id='$P8'")"

echo "== erasure ====================================================================="
req "$BUY" 13 "1, 'delivery', 'My words', 'My street 5', 'LT'" >/dev/null; req "$BUY2" 13 "1, 'delivery', 'More words', 'Other street 9', 'LV'" >/dev/null
check "every person column has a decision; the two sides wait for a legal retention period" "buyer_id:sever_sentinel:true:-,carrier_note_by:set_null:false:-,seller_id:sever_sentinel:true:-" \
  "$(su "select string_agg(column_name||':'||treatment||':'||legal_review||':'||coalesce(retention,'-'), ',' order by column_name) from public.privacy_erasure_registry_v3 where table_name='listing_purchases'")"
erase() { # person, request id: the real plan, authorization and executor
  su "insert into public.customer_requests (id, profile_id, kind, status, title, payload) values ('$2','$1','customer_request','approved','Account deletion','{\"privacy_request_type\":\"account_deletion\"}') on conflict do nothing;" >/dev/null
  su "insert into public.privacy_erasure_confirmations_v1 (request_id, profile_id, method) values ('$2','$1','owner_written_approval') on conflict do nothing;" >/dev/null
  su "with a as (select public.privacy_erasure_authorize_v3('$2', null, '{\"notice\":\"sent\"}') j) select coalesce(j->>'token', j->>'refusals') from a" > "$TMP/tok"
  if grep -qE '^[0-9a-f]{64}$' "$TMP/tok"; then su "with e as (select public.erase_user_account_v3('$2', '$(cat "$TMP/tok")') j) select case when (j->>'erased')::boolean then 'erased' else j->>'refusals' end from e"; else cat "$TMP/tok"; fi; }
R1=c1000000-0000-4000-8000-000000000001; R2=c1000000-0000-4000-8000-000000000002; R3=c1000000-0000-4000-8000-000000000003
OUT1=$(erase "$BUY" $R1)
check "until then a purchase sends the account to a human, and nothing else in it does" "public.listing_purchases.buyer_id" "$(su "select string_agg(distinct (x->>'table')||'.'||(x->>'column'), ',') from jsonb_array_elements('$(sed "s/'/''/g" <<< "$OUT1")'::jsonb) x")"
su "update public.privacy_erasure_registry_v3 set retention = 'proof only' where table_name = 'listing_purchases'" >/dev/null
check "with a period the buyer is erased" "erased" "$(erase "$BUY" $R1)"
check "their words and address are gone, the seller's record stays" "0|t|0" \
  "$(su "select (select count(*) from public.profiles where id='$BUY')||'|'||(select count(*) > 3 from public.listing_purchases where buyer_id = public.privacy_erasure_sentinel_profile_id())||'|'||(select count(*) from public.listing_purchases where buyer_id = public.privacy_erasure_sentinel_profile_id() and (buyer_note is not null or delivery_location_label is not null or delivery_country is not null))" | sed 's,|true|,|t|,;s,|false|,|f|,')"
P9=$(su "select id from public.listing_purchases where listing_id='$(l 13)' and buyer_id = public.privacy_erasure_sentinel_profile_id()")
check "the seller cannot accept a buyer who is gone, and may decline" "other_party_left ok" "$(go "$SELL" "$P9" accept) $(go "$SELL" "$P9" decline)"
su "update public.listing_purchases set status='requested', responded_at=null where id='$P9'" >/dev/null
check "a second buyer with a request on the same listing is erased too" "erased 2" "$(erase "$BUY2" $R2) $(su "select count(*) from public.listing_purchases where listing_id='$(l 13)' and status='requested'")"
check "the seller is erased; their listings go, the purchases stay without their words" "erased 0|0" \
  "$(erase "$SELL" $R3) $(su "select (select count(*) from public.marketplace_listings where owner_id='$SELL')||'|'||(select count(*) from public.listing_purchases where seller_id = public.privacy_erasure_sentinel_profile_id() and (seller_note is not null or carrier_note is not null))")"
su "update public.listing_purchases set seller_note = 'Accepted by the manager' where id = '$P4'" >/dev/null
R4=c1000000-0000-4000-8000-000000000004
check "who accepted is erased: the handover note of the other manager stays" "erased |Blue van|$OWN" "$(erase "$MGR" $R4) $(su "select coalesce(seller_note,'')||'|'||carrier_note||'|'||carrier_note_by from public.listing_purchases where id='$P4'")"
pair="select count(*) from public.listing_purchases where buyer_id = public.privacy_erasure_sentinel_profile_id() and seller_id = public.privacy_erasure_sentinel_profile_id()"
check "there are purchases of an erased pair" "t" "$(su "select ($pair) > 0")"
check "nobody signed in reads them" "0 0 0 0" "$(as "$OUT" "$pair") $(as "$BOWN" "$pair") $(as "$OWN" "$pair") $(as "$MGR" "$pair")"

echo "== rollback ===================================================================="
db postgres lp1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$TMP/e"
check "it refuses while a purchase exists" "REFUSED" "$(refused 'rollback refused' "$(cat "$TMP/e")")"
check "and changed nothing" "t" "$(su "select to_regclass('public.listing_purchases') is not null")"
db postgres postgres -c "drop database lp1" -c "create database lp1 template lp_base" -c "alter database lp1 set search_path = public, extensions" || exit 1
shape > "$TMP/before"
db postgres lp1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; db postgres lp1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>>"$TMP/e"
check "without purchases it runs" "" "$(grep -m1 ERROR "$TMP/e")"
shape > "$TMP/down"; check "the schema is exactly what it was" "" "$(diff "$TMP/before" "$TMP/down" | head -1)"
db postgres lp1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "and the migration applies again" "" "$(grep -m1 ERROR "$TMP/e")"

echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" = 0 ]
