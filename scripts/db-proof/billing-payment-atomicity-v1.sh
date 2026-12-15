#!/usr/bin/env bash
# ============================================================================
# billing-payment-atomicity-v1 — REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# The REAL migrations 20261209210000 + 20261214120000 and the rollback run verbatim over
# the prelude's stand-ins. Every write runs AS service_role (the webhook's role), so the
# grants are proven too. SYNTHETIC ids only; nothing here touches any real database or Stripe.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 58742 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=58742 bash scripts/db-proof/billing-payment-atomicity-v1.sh
#
# Uses database `bpa1` (dropped and rebuilt). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
BASE=20261209210000_billing_subject_customers_one_time_v1
NAME=20261214120000_billing_payment_atomicity_v1
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-58742}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
ADMINP="psql -h $HOST -p $PORT -U postgres -d postgres -tA -q"
PSQL="psql -h $HOST -p $PORT -U postgres -d bpa1 -tA -q"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

$ADMINP -c "drop database if exists bpa1" -c "create database bpa1" >/dev/null 2>&1 \
  || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-78s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-78s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
run_file() { $PSQL -v ON_ERROR_STOP=1 -f "$1" >/dev/null 2>"$TMP/e" || { echo "FAILED: $1"; cat "$TMP/e"; exit 1; }; }
su() { $PSQL -c "$1" 2>&1 | tr -d '\r' | head -1; }
# svc <sql> — as service_role (the webhook / checkout role), first output line.
svc() { printf "set role service_role;\n%s\n" "$1" | $PSQL -v ON_ERROR_STOP=0 -f - 2>&1 | tr -d '\r' \
  | sed 's/^psql:<stdin>:[0-9]*: //' | grep -vE '^(SET|$)' | head -1; }
js() { sed -n "s/.*\"$1\" *: *\"\{0,1\}\([a-z_0-9A-Z.:-]*\)\"\{0,1\}.*/\1/p" <<< "$2" | head -1; }

P1=a0000000-0000-4000-8000-000000000001   # a person (synthetic)
P2=a0000000-0000-4000-8000-000000000002   # a second person
ORG=b0000000-0000-4000-8000-00000000000b  # an organization
TS="'2027-03-01T10:00:00Z'::timestamptz"

refund() { # pi amount full test_mode event_id
  svc "select record_payment_refund_v1('$1', $2, $3, 'eur', $4, '$5', $TS);"; }
onetime() { # pi status test_mode owner plan
  svc "insert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode, kind,
         provider_checkout_session_id, provider_payment_intent_id, cancel_at_period_end)
       values ('${4:-$P1}', '${5:-person_once_$1}', 'onetime_cs_$1_$3', '$2', $3, 'one_time', 'cs_$1_$3', '$1', true) returning status;"; }
status_of() { su "select status from billing_subscriptions where provider_payment_intent_id='$1' and test_mode=${2:-true}"; }

echo "== apply (real migrations, verbatim) ==========================================="
run_file "$HERE/billing-payment-atomicity-v1.prelude.sql"
run_file "$REPO/supabase/migrations/$BASE.sql"
run_file "$REPO/supabase/migrations/$NAME.sql"
P3=a0000000-0000-4000-8000-000000000003   # a third person (bundle scenarios)
$PSQL -c "insert into profiles (id) values ('$P1'),('$P2'),('$P3'); insert into organizations (id) values ('$ORG');" >/dev/null

echo; echo "== 1. refund state per payment intent =========================================="
R="$(refund pi_A 990 true true evt_rA)"
check "refund BEFORE checkout is recorded durably (nothing to end yet)" "0" "$(js ended "$R")"
check "  the refund row exists, in full" "true|990" "$(su "select fully_refunded||'|'||amount_refunded_cents from billing_payment_refunds where provider_payment_intent_id='pi_A'")"
check "  the later checkout row is born cancelled (trigger), never active" "cancelled" "$(onetime pi_A active true)"
check "  a redelivered checkout cannot revive it" "cancelled" \
  "$(svc "update billing_subscriptions set status='active' where provider_payment_intent_id='pi_A' returning status;")"

check "checkout BEFORE refund: the row starts active" "active" "$(onetime pi_B active true)"
R="$(refund pi_B 990 true true evt_rB)"
check "  the full refund ends exactly that row, in the same transaction" "1" "$(js ended "$R")"
check "  status" "cancelled" "$(status_of pi_B)"
check "both orders end in the same state" "$(status_of pi_A)" "$(status_of pi_B)"

R="$(refund pi_B 990 true true evt_rB)"
check "a replay of the same event is a no-op (nothing ended again)" "0" "$(js ended "$R")"
check "  still one refund row for that payment" "1" "$(su "select count(*) from billing_payment_refunds where provider_payment_intent_id='pi_B'")"

check "partial refund: the row stays active" "active" "$(onetime pi_C active true)"
refund pi_C 100 false true evt_rC1 >/dev/null
check "  amount recorded, entitlement kept" "active|100|false" \
  "$(su "select s.status||'|'||r.amount_refunded_cents||'|'||r.fully_refunded from billing_subscriptions s join billing_payment_refunds r on r.provider_payment_intent_id=s.provider_payment_intent_id where s.provider_payment_intent_id='pi_C'")"
refund pi_C 50 false true evt_rC0 >/dev/null
check "  an OLDER, smaller event delivered late never lowers the amount" "100" \
  "$(su "select amount_refunded_cents from billing_payment_refunds where provider_payment_intent_id='pi_C'")"
refund pi_C 990 true true evt_rC2 >/dev/null
check "  the final full refund ends it" "cancelled" "$(status_of pi_C)"

echo; echo "== 2. a subscription-invoice refund ends nothing else ==========================="
svc "insert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode, organization_id)
     values ('$P2','company_business','sub_org_1','active',true,'$ORG');" >/dev/null
svc "insert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode)
     values ('$P2','person_ai_plus','sub_person_1','active',true);" >/dev/null
onetime pi_D active true "$P2" person_once_d >/dev/null
R="$(refund pi_INVOICE 2900 true true evt_rInv)"
check "a full refund of a subscription invoice ends no row" "0" "$(js ended "$R")"
check "  the organization plan, the recurring add-on and the one-time add-on stay active" "active,active,active" \
  "$(su "select string_agg(status, ',' order by plan_key) from billing_subscriptions where owner_id='$P2'")"

echo; echo "== 3. TEST and LIVE never meet ================================================="
onetime pi_E active true >/dev/null
R="$(refund pi_E 990 true false evt_rE_live)"
check "a LIVE refund never ends a TEST row of the same payment id" "0|active" "$(js ended "$R")|$(status_of pi_E true)"
refund pi_F 990 true false evt_rF_live >/dev/null
check "a TEST checkout is not born cancelled by a LIVE refund" "active" "$(onetime pi_F active true)"
check "  the refund rows are per mode" "2" "$(su "select count(*) from billing_payment_refunds where provider_payment_intent_id in ('pi_E','pi_F') and not test_mode")"

echo; echo "== 4. concurrency: the per-payment lock orders checkout and refund ==============="
# checkout holds the lock first, the refund waits for its commit and then ends the row
( printf "set role service_role;\nbegin;\ninsert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode, kind, provider_checkout_session_id, provider_payment_intent_id) values ('$P1','person_once_g','onetime_cs_g','active',true,'one_time','cs_g','pi_G');\nselect pg_sleep(1.5);\ncommit;\n" | $PSQL >/dev/null 2>&1 ) &
sleep 0.5
refund pi_G 990 true true evt_rG >/dev/null; wait
check "checkout in flight, refund concurrent: cancelled" "cancelled" "$(status_of pi_G)"
# the refund holds the lock first, the checkout waits and then reads the refund
( printf "set role service_role;\nbegin;\nselect record_payment_refund_v1('pi_H', 990, true, 'eur', true, 'evt_rH', now());\nselect pg_sleep(1.5);\ncommit;\n" | $PSQL >/dev/null 2>&1 ) &
sleep 0.5
check "refund in flight, checkout concurrent: born cancelled" "cancelled" "$(onetime pi_H active true)"; wait

echo; echo "== 4b. one-time rows never move backwards (pending < live < ended) ============="
pend() { svc "insert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode, kind, provider_checkout_session_id, provider_payment_intent_id, cancel_at_period_end)
  values ('$P1','$2','onetime_cs_$1','$3',true,'one_time','cs_$1','$1',true)
  on conflict (provider, provider_subscription_id) do update set status = excluded.status returning status;"; }
check "pending, then paid: active" "active" "$(pend pi_J person_once_j incomplete >/dev/null; pend pi_J person_once_j active)"
check "a late pending write never moves it back" "active" "$(pend pi_J person_once_j incomplete)"
check "failed (expired) is never revived by a late success" "expired" "$(pend pi_K person_once_k incomplete >/dev/null; pend pi_K person_once_k expired >/dev/null; pend pi_K person_once_k active)"
# Concurrent: the success upsert holds the row; the pending upsert waits and must not overwrite it.
( printf "set role service_role;\nbegin;\ninsert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode, kind, provider_checkout_session_id, provider_payment_intent_id, cancel_at_period_end) values ('$P1','person_once_l','onetime_cs_pi_L','active',true,'one_time','cs_pi_L','pi_L',true) on conflict (provider, provider_subscription_id) do update set status = excluded.status;\nselect pg_sleep(1.5);\ncommit;\n" | $PSQL >/dev/null 2>&1 ) &
sleep 0.5
pend pi_L person_once_l incomplete >/dev/null; wait
check "concurrent pending vs success (both saw no row): active wins" "active" "$(status_of pi_L)"

echo; echo "== 4c. a new purchase after an ended one-time purchase gets its OWN row ========="
onetime pi_M active true "$P2" person_once_m >/dev/null
refund pi_M 990 true true evt_rM >/dev/null
check "the first purchase is refunded in full: ended" "cancelled" "$(status_of pi_M)"
check "buying the same add-on again: a NEW row, active" "active" \
  "$(svc "insert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode, kind, provider_checkout_session_id, provider_payment_intent_id, cancel_at_period_end)
     values ('$P2','person_once_m','onetime_cs_pi_M2','active',true,'one_time','cs_pi_M2','pi_M2',true)
     on conflict (provider, provider_subscription_id) do update set status = excluded.status returning status;")"
check "  the old row keeps its history (session, payment, cancelled)" "cancelled|cs_pi_M_true|2" \
  "$(su "select status||'|'||provider_checkout_session_id||'|'||(select count(*) from billing_subscriptions where owner_id='$P2' and plan_key='person_once_m') from billing_subscriptions where provider_payment_intent_id='pi_M'")"
check "  a second LIVE row of the same add-on is still refused (one active purchase rule)" "DENIED" \
  "$(svc "insert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode, kind, provider_checkout_session_id, provider_payment_intent_id) values ('$P2','person_once_m','onetime_cs_pi_M3','active',true,'one_time','cs_pi_M3','pi_M3');" | grep -qi "duplicate key" && echo DENIED || echo ALLOWED)"
check "the order rule binds the SAME purchase only: a re-keyed row (new provider id) may go live" "active" \
  "$(svc "insert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode, kind, provider_checkout_session_id, provider_payment_intent_id, cancel_at_period_end) values ('$P2','person_once_n','onetime_cs_pi_N','expired',true,'one_time','cs_pi_N','pi_N',true);" >/dev/null; svc "update billing_subscriptions set provider_subscription_id='onetime_cs_pi_N2', provider_checkout_session_id='cs_pi_N2', provider_payment_intent_id='pi_N2', status='active' where provider_subscription_id='onetime_cs_pi_N' returning status;")"

# Many ended rows never hide the colliding one: the index predicate in the query, before the limit.
for i in $(seq 1 25); do $PSQL -c "insert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode, kind, provider_checkout_session_id) values ('$P2','person_once_m','onetime_cs_old_$i','cancelled',true,'one_time','cs_old_$i')" >/dev/null; done
check "25 ended rows + the live one: the predicate-first lookup (limit 20) finds exactly the live row" "1|onetime_cs_pi_M2" \
  "$(su "select count(*)||'|'||max(provider_subscription_id) from (select provider_subscription_id from billing_subscriptions where provider='stripe' and plan_key='person_once_m' and owner_id='$P2' and origin_organization_id is null and (kind <> 'one_time' or status not in ('cancelled','expired')) limit 20) h")"
$PSQL -c "delete from billing_subscriptions where provider_subscription_id like 'onetime_cs_old_%'" >/dev/null

echo; echo "== 5. one sale record per payment intent ======================================="
sale() { # object_kind object_id pi country net vat_treatment vat_consumer test_mode sold_at candidate threshold
  svc "select record_billing_sale_v1(jsonb_build_object(
    'provider','stripe','object_kind','$1','provider_object_id','$2','provider_payment_intent_id',$3,
    'purchase_kind','one_time','subject_type','profile','owner_id','$P1','buyer_type','consumer',
    'test_mode',$8,'seller_vat_code','LT100000000000','billing_country','$4','location_conflict',false,
    'currency','eur','amount_net',$5,'amount_vat',0,'amount_gross',$5,'vat_treatment','$6',
    'vat_consumer',$7,'review_required',false,'sold_at','$9'), ${10},
    array['AT','BE','BG','CY','CZ','DE','DK','EE','ES','FI','FR','GR','HR','HU','IE','IT','LU','LV','MT','NL','PL','PT','RO','SE','SI','SK'], ${11:-1000});"; }
check "session first: recorded" "ok" "$(js outcome "$(sale checkout_session cs_x "'pi_X'" LT 299 domestic_standard true true 2027-02-01T00:00:00Z false)")"
check "  then its receipt invoice (same payment): duplicate" "duplicate" "$(js outcome "$(sale invoice in_x "'pi_X'" LT 299 domestic_standard true true 2027-02-01T00:00:00Z false)")"
check "invoice (or the backfill) first: recorded" "ok" "$(js outcome "$(sale invoice in_y "'pi_Y'" LT 299 domestic_standard true true 2027-02-01T00:00:00Z false)")"
check "  then the session: duplicate" "duplicate" "$(js outcome "$(sale checkout_session cs_y "'pi_Y'" LT 299 domestic_standard true true 2027-02-01T00:00:00Z false)")"
check "  one row per payment" "1|1" "$(su "select (select count(*) from billing_sale_records where provider_payment_intent_id='pi_X')||'|'||(select count(*) from billing_sale_records where provider_payment_intent_id='pi_Y')")"
check "an invoice with no payment intent is still recorded by its own id" "ok" "$(js outcome "$(sale invoice in_nopi null LT 100 domestic_standard true true 2027-02-01T00:00:00Z false)")"

echo; echo "== 6. OSS: decision + insert in one transaction, chronological ================="
# LIVE mode (false) so the TEST rows above never count. Threshold 1000 for the proof.
check "first cross-border consumer sale (600): below the line" "domestic_standard" "$(js vat_treatment "$(sale checkout_session cs_o1 "'pi_o1'" DE 600 domestic_standard true false 2027-03-01T00:00:00Z true)")"
check "second (500, sold later): crosses — OSS from the crossing sale" "oss_destination" "$(js vat_treatment "$(sale checkout_session cs_o2 "'pi_o2'" FR 500 domestic_standard true false 2027-03-02T00:00:00Z true)")"
check "a VIES-valid business (reverse charge) passes through unchanged" "reverse_charge" "$(js vat_treatment "$(svc "select record_billing_sale_v1(jsonb_build_object(
    'provider','stripe','object_kind','invoice','provider_object_id','in_rc','provider_payment_intent_id','pi_rc',
    'purchase_kind','recurring','subject_type','organization','organization_id','$ORG','owner_id','$P2','buyer_type','business',
    'test_mode',false,'seller_vat_code','LT100000000000','billing_country','DE','location_conflict',false,
    'currency','eur','amount_net',5000,'amount_vat',0,'amount_gross',5000,'vat_treatment','reverse_charge',
    'vat_consumer',false,'buyer_vat_number','DE123456789','vies_result','valid','vies_checked_at','2027-03-03T00:00:00Z',
    'review_required',false,'sold_at','2027-03-03T00:00:00Z'), false, array['DE','FR'], 1000);")")"
R="$(sale checkout_session cs_o0 "'pi_o0'" DE 100 domestic_standard true false 2027-02-15T00:00:00Z true)"
check "a LATE event sold before them: decided on sales sold BEFORE it (0)" "0|domestic_standard" "$(js oss_net_before_cents "$R")|$(js vat_treatment "$R")"
check "  and it names the later sales to reconcile" "2" "$(js oss_later_sales "$R")"
check "  its row carries the reconciliation flag" "true|oss_reconcile_out_of_order" "$(su "select review_required||'|'||review_reason from billing_sale_records where provider_object_id='cs_o0'")"
check "previous calendar year over the line: OSS in the next year" "oss_destination" "$(js vat_treatment "$(sale checkout_session cs_n1 "'pi_n1'" DE 10 domestic_standard true false 2028-01-05T00:00:00Z true)")"
# Two concurrent sales of 600 each, threshold 1000, in a fresh year: exactly one crosses.
( svc "select pg_sleep(0); select record_billing_sale_v1(jsonb_build_object('provider','stripe','object_kind','checkout_session','provider_object_id','cs_c1','provider_payment_intent_id','pi_c1','purchase_kind','one_time','subject_type','profile','owner_id','$P1','buyer_type','consumer','test_mode',false,'seller_vat_code','LT100000000000','billing_country','DE','location_conflict',false,'currency','eur','amount_net',600,'amount_vat',0,'amount_gross',600,'vat_treatment','domestic_standard','vat_consumer',true,'review_required',false,'sold_at','2031-05-01T00:00:00Z'), true, array['DE','FR'], 1000);" >/dev/null ) &
( svc "select record_billing_sale_v1(jsonb_build_object('provider','stripe','object_kind','checkout_session','provider_object_id','cs_c2','provider_payment_intent_id','pi_c2','purchase_kind','one_time','subject_type','profile','owner_id','$P1','buyer_type','consumer','test_mode',false,'seller_vat_code','LT100000000000','billing_country','FR','location_conflict',false,'currency','eur','amount_net',600,'amount_vat',0,'amount_gross',600,'vat_treatment','domestic_standard','vat_consumer',true,'review_required',false,'sold_at','2031-05-01T00:00:00Z'), true, array['DE','FR'], 1000);" >/dev/null ) &
wait
check "two concurrent sales near the line: exactly one is decided OSS" "domestic_standard,oss_destination" \
  "$(su "select string_agg(vat_treatment, ',' order by vat_treatment) from billing_sale_records where provider_object_id in ('cs_c1','cs_c2')")"

echo; echo "== 7. one open person add-on checkout per overlap set ==========================="
open_op() { # plan_key conflicting product price test_mode op_id
  svc "select open_person_addon_checkout_operation_v1('$P1', '$1', $2, $3, '$4', $5, 'web', '$6', 'co2_$6', now() + interval '30 minutes');"; }
K="array['person_ai_plus:year','person_ai_cv_bundle','person_ai_cv_bundle:year']"
PK="array['person_ai_plus','person_ai_cv_bundle']"
check "the month opens" "opened" "$(js outcome "$(open_op person_ai_plus "$K" "$PK" price_m true 11111111-0000-4000-8000-000000000001)")"
R="$(open_op person_ai_plus "$K" "$PK" price_m true 11111111-0000-4000-8000-000000000002)"
check "the same order again reuses the SAME operation" "reused|11111111-0000-4000-8000-000000000001" "$(js outcome "$R")|$(js id "$R")"
check "the year (overlapping) is refused while the month is open" "conflict" \
  "$(js outcome "$(open_op person_ai_plus:year "array['person_ai_plus','person_ai_cv_bundle','person_ai_cv_bundle:year']" "$PK" price_y true 11111111-0000-4000-8000-000000000003)")"
check "the same key in the OTHER mode is never reused" "conflict" "$(js outcome "$(open_op person_ai_plus "$K" "$PK" price_m false 11111111-0000-4000-8000-000000000004)")"
check "the same key for ANOTHER price is never reused" "conflict" "$(js outcome "$(open_op person_ai_plus "$K" "$PK" price_new true 11111111-0000-4000-8000-000000000005)")"
check "  still exactly one open operation for the person" "1" "$(su "select count(*) from billing_checkout_operations where scope_key='profile:$P1' and status='open'")"
$PSQL -c "update billing_checkout_operations set expires_at = now() - interval '1 minute', provider_session_id = 'cs_held' where scope_key='profile:$P1' and status='open'" >/dev/null
check "past its local window WITH a session: held (the caller asks Stripe), never released" "held_expired|open" \
  "$(js outcome "$(open_op person_ai_plus "$K" "$PK" price_m true 11111111-0000-4000-8000-00000000000a)")|$(su "select status from billing_checkout_operations where provider_session_id='cs_held'")"
$PSQL -c "update billing_checkout_operations set provider_session_id = null where provider_session_id='cs_held'" >/dev/null
$PSQL -c "update billing_checkout_operations set expires_at = now() - interval '30 days', provider_request_started_at = now() - interval '30 days' where scope_key='profile:$P1' and status='open'" >/dev/null
check "past its window, POSSIBLY SENT but no session id (no Stripe proof possible): kept, even days later" "held_expired|1" \
  "$(js outcome "$(open_op person_ai_plus "$K" "$PK" price_m true 11111111-0000-4000-8000-00000000000b)")|$(su "select count(*) from billing_checkout_operations where scope_key='profile:$P1' and status='open'")"
check "  and it blocks the OTHER tariff too (an overlapping operation past its window)" "held_expired|person_ai_plus" \
  "$(R="$(open_op person_ai_plus:year "array['person_ai_plus','person_ai_cv_bundle','person_ai_cv_bundle:year']" "$PK" price_y true 11111111-0000-4000-8000-00000000000c)"; echo "$(js outcome "$R")|$(js plan_key "$R")")"
# The never-sent release (releaseUnsentCheckoutOperation) is conditional: a stamped one is never released.
$PSQL -c "update billing_checkout_operations set status='failed' where scope_key='profile:$P1' and status='open' and provider_session_id is null and provider_request_started_at is null" >/dev/null
check "the conditional never-sent release leaves a STAMPED operation open" "1" "$(su "select count(*) from billing_checkout_operations where scope_key='profile:$P1' and status='open'")"
# Stripe said expired: the caller closes it by its session (expireCheckoutOperationBySession), then opens.
$PSQL -c "update billing_checkout_operations set status='expired' where scope_key='profile:$P1' and status='open'" >/dev/null
check "once closed on Stripe's proof, a fresh one opens" "opened" "$(js outcome "$(open_op person_ai_plus "$K" "$PK" price_m true 11111111-0000-4000-8000-000000000006)")"
# Never sent (terms/customer failed before the stamp), past its window: released at once, own key...
$PSQL -c "update billing_checkout_operations set expires_at = now() - interval '1 minute' where scope_key='profile:$P1' and status='open'" >/dev/null
check "past its window and NEVER SENT (no session, no stamp): closed at once, a fresh one opens" "opened|1" \
  "$(js outcome "$(open_op person_ai_plus "$K" "$PK" price_m true 11111111-0000-4000-8000-00000000000d)")|$(su "select count(*) from billing_checkout_operations where scope_key='profile:$P1' and status='open'")"
# ...and as the OTHER tariff's blocker.
$PSQL -c "update billing_checkout_operations set expires_at = now() - interval '1 minute' where scope_key='profile:$P1' and status='open'" >/dev/null
check "  a never-sent overlapping operation past its window does not block the other tariff" "opened" \
  "$(js outcome "$(open_op person_ai_plus:year "array['person_ai_plus','person_ai_cv_bundle','person_ai_cv_bundle:year']" "$PK" price_y true 11111111-0000-4000-8000-00000000000e)")"
$PSQL -c "update billing_checkout_operations set status='expired' where scope_key='profile:$P1' and status='open'" >/dev/null
svc "insert into billing_subscriptions (owner_id, plan_key, provider_subscription_id, status, test_mode) values ('$P1','person_ai_cv_bundle','sub_bundle_1','active',true);" >/dev/null
$PSQL -c "update billing_checkout_operations set status='completed' where scope_key='profile:$P1' and status='open'" >/dev/null
check "a purchase that completed meanwhile (the bundle) refuses under the lock" "subscription_exists" \
  "$(js outcome "$(open_op person_ai_plus "$K" "$PK" price_m true 11111111-0000-4000-8000-000000000007)")"
$PSQL -c "update billing_subscriptions set status='incomplete' where provider_subscription_id='sub_bundle_1'" >/dev/null
check "a purchase still being paid (incomplete) refuses too" "subscription_exists" \
  "$(js outcome "$(open_op person_ai_plus "$K" "$PK" price_m true 11111111-0000-4000-8000-000000000008)")"
$PSQL -c "update billing_subscriptions set status='cancelled' where provider_subscription_id='sub_bundle_1'" >/dev/null
# Concurrent: month and year at the same moment — exactly one opens.
( svc "select open_person_addon_checkout_operation_v1('$P1','person_ai_plus',array['person_ai_plus:year'],array['person_ai_plus'],'price_m',true,'web','22222222-0000-4000-8000-000000000001','co2_c1',now()+interval '30 minutes');" > "$TMP/c1" ) &
( svc "select open_person_addon_checkout_operation_v1('$P1','person_ai_plus:year',array['person_ai_plus'],array['person_ai_plus'],'price_y',true,'web','22222222-0000-4000-8000-000000000002','co2_c2',now()+interval '30 minutes');" > "$TMP/c2" ) &
wait
check "two concurrent overlapping orders: exactly one opened" "conflict,opened" \
  "$(printf '%s\n%s\n' "$(js outcome "$(cat "$TMP/c1")")" "$(js outcome "$(cat "$TMP/c2")")" | sort | paste -sd, -)"

echo; echo "== 7b. the bundle overlaps TWO parts: every conflict is re-checked =============="
# op <plan> <expired-minutes-ago> <sent: true|false>
p3op() { $PSQL -c "insert into billing_checkout_operations (owner_id, scope_key, plan_key, provider_price_id, idempotency_key, status, test_mode, expires_at, provider_request_started_at)
  values ('$P3','profile:$P3','$1','price_$1','k_$1_$RANDOM$RANDOM','open',true, now() - interval '$2 minutes', case when $3 then now() - interval '$2 minutes' - interval '20 minutes' end)" >/dev/null; }
p3reset() { $PSQL -c "delete from billing_checkout_operations where scope_key='profile:$P3'" >/dev/null; }
bundle() { svc "select open_person_addon_checkout_operation_v1('$P3','person_ai_cv_bundle',
  array['person_ai_plus','person_ai_plus:year','person_cv_languages','person_cv_languages:year','person_ai_cv_bundle:year'],
  array['person_ai_cv_bundle','person_ai_plus','person_cv_languages'],'price_bundle',true,'web',gen_random_uuid(),'kb_'||gen_random_uuid(),now()+interval '30 minutes');"; }
p3open() { su "select coalesce(string_agg(plan_key, ',' order by plan_key), '-') from billing_checkout_operations where scope_key='profile:$P3' and status='open'"; }
p3reset; p3op person_ai_plus 120 true; p3op person_cv_languages 1 false
R="$(bundle)"
check "AI Plus older + POSSIBLY SENT, CV newer never sent: the bundle is held on AI Plus" "held_expired|person_ai_plus" "$(js outcome "$R")|$(js plan_key "$R")"
check "  the never-sent CV operation is closed; the AI one stays open; no bundle operation" "person_ai_plus" "$(p3open)"
p3reset; p3op person_cv_languages 120 true; p3op person_ai_plus 1 false
R="$(bundle)"
check "reverse: CV older + POSSIBLY SENT, AI newer never sent: held on CV Languages" "held_expired|person_cv_languages" "$(js outcome "$R")|$(js plan_key "$R")"
check "  the never-sent AI operation is closed; the CV one stays open; no bundle operation" "person_cv_languages" "$(p3open)"
p3reset; p3op person_ai_plus 120 false; p3op person_cv_languages 1 false
check "both never sent: both closed, the bundle opens" "opened|person_ai_cv_bundle" "$(js outcome "$(bundle)")|$(p3open)"
p3reset; p3op person_ai_plus 120 true; p3op person_cv_languages 1 true
check "both possibly sent: blocked, both kept, no bundle operation" "held_expired|person_ai_plus,person_cv_languages" "$(js outcome "$(bundle)")|$(p3open)"
p3reset

echo; echo "== 8. grants ==================================================================="
for f in "record_payment_refund_v1(text,bigint,boolean,text,boolean,text,timestamptz)" \
         "record_billing_sale_v1(jsonb,boolean,text[],bigint)" \
         "open_person_addon_checkout_operation_v1(uuid,text,text[],text[],text,boolean,text,uuid,text,timestamptz)"; do
  check "service_role / authenticated / anon may execute ${f%%(*}" "true|false|false" \
    "$(su "select has_function_privilege('service_role','$f','execute')||'|'||has_function_privilege('authenticated','$f','execute')||'|'||has_function_privilege('anon','$f','execute')")"
done
check "the trigger functions are callable by no client role" "false|false|false|false" \
  "$(su "select has_function_privilege('authenticated','billing_one_time_refund_guard_v1()','execute')||'|'||has_function_privilege('anon','billing_one_time_refund_guard_v1()','execute')||'|'||has_function_privilege('authenticated','billing_one_time_status_order_v1()','execute')||'|'||has_function_privilege('anon','billing_one_time_status_order_v1()','execute')")"
check "a signed-in non-admin reads no refund row" "0" \
  "$(printf "set role authenticated;\nselect count(*) from billing_payment_refunds;\n" | $PSQL -f - 2>&1 | tr -d '\r' | grep -vE '^(SET|$)' | head -1)"
check "service_role cannot delete refund state" "DENIED" \
  "$(svc "delete from billing_payment_refunds;" | grep -qi "permission denied" && echo DENIED || echo ALLOWED)"

echo; echo "== 9. rollback ================================================================="
$PSQL -v ON_ERROR_STOP=1 -f "$REPO/supabase/rollbacks/$NAME.down.sql" >/dev/null 2>"$TMP/e"
check "the rollback refuses while refund state exists" "refused" "$(grep -q 'ROLLBACK REFUSED' "$TMP/e" && echo refused || echo ran)"
$PSQL -c "delete from billing_payment_refunds" >/dev/null
$PSQL -v ON_ERROR_STOP=1 -f "$REPO/supabase/rollbacks/$NAME.down.sql" >/dev/null 2>"$TMP/e"
check "it refuses while a person holds a new purchase beside an ended one-time row" "refused" "$(grep -q 'ROLLBACK REFUSED' "$TMP/e" && echo refused || echo ran)"
$PSQL -c "delete from billing_subscriptions where provider_subscription_id='onetime_cs_pi_M2'" >/dev/null
run_file "$REPO/supabase/rollbacks/$NAME.down.sql"
check "with none, it removes the table, functions and trigger" "0|0|0" \
  "$(su "select (select count(*) from pg_class where relname='billing_payment_refunds')||'|'||(select count(*) from pg_proc where proname like '%_v1' and proname in ('record_payment_refund_v1','record_billing_sale_v1','open_person_addon_checkout_operation_v1','billing_one_time_refund_guard_v1'))||'|'||(select count(*) from pg_trigger where tgname='trg_billing_one_time_refund_guard')")"
check "  and restores the one-row-per-plan personal index" "f" \
  "$(su "select pg_get_indexdef('billing_subscriptions_personal_plan_uniq'::regclass) like '%kind%'")"
run_file "$REPO/supabase/migrations/$NAME.sql"
check "and the migration applies again cleanly" "1" "$(su "select count(*) from pg_trigger where tgname='trg_billing_one_time_refund_guard'")"

echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
