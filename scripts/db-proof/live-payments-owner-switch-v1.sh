#!/usr/bin/env bash
# ============================================================================
# live-payments-owner-switch-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Runs 20261221230000 (the owner's live-payments switch) and 20261221231000 (a
# plan for an organization that pays by invoice) and both rollbacks verbatim,
# over the REAL lmc_settings part of 20260720190000 / 20260828090000 and the
# REAL billing migrations. SYNTHETIC ids only; nothing here touches any real database or Stripe.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 58743 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=58743 bash scripts/db-proof/live-payments-owner-switch-v1.sh
#
# Uses database `lpos1` (dropped and rebuilt). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
M="$REPO/supabase/migrations"; R="$REPO/supabase/rollbacks"
FOUND="$M/20260720190000_lmc_ledger_foundation_v1.sql"
SPEND="$M/20260828090000_lmc_spend_compensation_v1.sql"
SWITCH=20261221230000_live_payments_owner_switch_v1
PLAN=20261221231000_organization_invoice_plan_v1
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-58743}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
ADMINP="psql -h $HOST -p $PORT -U postgres -d postgres -tA -q"
PSQL="psql -h $HOST -p $PORT -U postgres -d lpos1 -tA -q"
API="psql -h $HOST -p $PORT -U authenticator -d lpos1 -tA -q"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

$ADMINP -c "drop database if exists lpos1" -c "create database lpos1" >/dev/null 2>&1 \
  || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-86s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-86s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
run_file() { $PSQL -v ON_ERROR_STOP=1 -f "$1" >/dev/null 2>"$TMP/e" || { echo "FAILED: $1"; cat "$TMP/e"; exit 1; }; }
clean() { tr -d '\r' | sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(SET|CONTEXT|$)' | head -1; }
su() { printf '%s\n' "$1" | $PSQL -f - 2>&1 | clean; }                           # the database owner role
as() { printf 'set role %s;\n%s\n' "$1" "$2" | $API -f - 2>&1 | clean; }          # an API request: authenticator + role
denied() { grep -qiE "$1" <<< "$2" && echo REFUSED || echo "ALLOWED: $2"; }

ADM=a0000000-0000-4000-8000-000000000001   # platform admin (active_role)
ADM2=a0000000-0000-4000-8000-000000000002  # platform admin (profile_roles only)
USR=a0000000-0000-4000-8000-000000000003   # an ordinary person, owner of ORG
ORG=b0000000-0000-4000-8000-00000000000a
ORG2=b0000000-0000-4000-8000-00000000000b  # owner known only from the membership
ORG3=b0000000-0000-4000-8000-00000000000c  # nobody owns it
flag() { su "select enabled from lmc_settings where key='${1:-live_payments_enabled}'"; }
audits() { su "select count(*) from audit_logs where action='$1'"; }
sw() { su "select public.live_payments_owner_switch_v1($1, '${2:-$ADM}', '${3:-Owner opens sales, order 1}');"; }

echo "== build (real migrations, verbatim) =========================================="
run_file "$HERE/billing-payment-atomicity-v1.prelude.sql"
run_file "$HERE/live-payments-owner-switch-v1.prelude.sql"
# lmc_settings, its policy / guard / audit / setter / read functions: the text of the migration itself.
{ sed -n '/^create table if not exists public.lmc_settings/,/^create or replace function public.lmc_require_flag_v1/p' "$FOUND" | sed '$d'
  sed -n '/^create or replace function public.lmc_flag_policy_v1/,/^\$\$;/p' "$SPEND"
  grep -E '^(alter table public\.lmc_settings enable|revoke .* on public\.lmc_settings |grant .* on public\.lmc_settings |(revoke|grant) .* on function public\.lmc_(set_flag_v1|flag_enabled|flag_policy_v1)\()' "$FOUND"
} > "$TMP/lmc.sql"
run_file "$TMP/lmc.sql"
$PSQL -c "revoke all on function lmc_set_flag_v1(text,boolean,uuid) from public, anon, authenticated" >/dev/null # 20261006100300
run_file "$M/20261209210000_billing_subject_customers_one_time_v1.sql"
run_file "$M/20261214120000_billing_payment_atomicity_v1.sql"
$PSQL >/dev/null <<SQL
insert into profiles (id, active_role) values ('$ADM','admin'),('$ADM2','worker'),('$USR','worker');
insert into profile_roles values ('$ADM2','admin'),('$USR','worker');
insert into organizations (id, owner_profile_id) values ('$ORG','$USR'),('$ORG2',null),('$ORG3',null);
insert into company_memberships (organization_id, profile_id, role, status) values ('$ORG2','$USR','owner','active'),('$ORG3','$USR','manager','active');
SQL
BEFORE="$(su "select string_agg(proname||':'||md5(prosrc), ' ' order by proname) from pg_proc where proname like 'lmc\_%'")"
check "the guard under test is the production text (md5 read from production 2026-12-21)" "32dff3c3da1741ed4c51f6f183b9df59" \
  "$(su "select md5(prosrc) from pg_proc where proname='lmc_settings_update_guard'")"

echo; echo "== 1. before the migration: nobody can switch live payments on ================="
check "the shared setter refuses" "REFUSED" "$(denied lmc_owner_only_flag "$(su "select lmc_set_flag_v1('live_payments_enabled', true, '$ADM')")")"
check "a direct UPDATE by the database owner is refused" "REFUSED" "$(denied lmc_owner_only_flag "$(su "update lmc_settings set enabled=true, updated_by='$ADM' where key='live_payments_enabled'")")"

echo; echo "== 2. drift guard ============================================================="
$PSQL -c "create or replace function lmc_settings_update_guard() returns trigger language plpgsql set search_path=public as 'begin return new; end'" >/dev/null
check "a changed guard body stops the migration" "REFUSED" "$(denied 'differs from 20260720190000' "$($PSQL -v ON_ERROR_STOP=1 -f "$M/$SWITCH.sql" 2>&1 | grep ERROR)")"
check "  and leaves nothing behind" "0" "$(su "select count(*) from pg_proc where proname='live_payments_owner_switch_v1'")"
run_file "$TMP/lmc.sql"
$PSQL -c "revoke all on function lmc_set_flag_v1(text,boolean,uuid) from public, anon, authenticated" >/dev/null
run_file "$M/$SWITCH.sql"
check "applied over the real body; nothing is switched on by the migration" "f" "$(flag)"

echo; echo "== 3. who may call ============================================================"
for role in anon authenticated service_role; do
  check "$role has no EXECUTE" "f" "$(su "select has_function_privilege('$role','public.live_payments_owner_switch_v1(boolean,uuid,text)','execute')")"
  check "  an API request as $role is refused" "REFUSED" "$(denied 'permission denied for function' "$(as "$role" "select public.live_payments_owner_switch_v1(true,'$ADM','Owner opens sales, order 1');")")"
done
$PSQL -c "create function public.leak() returns text language sql security definer as \$q\$ select public.live_payments_owner_switch_v1(true,'$ADM','through a definer function') \$q\$; grant execute on function public.leak() to service_role" >/dev/null
check "even a SECURITY DEFINER wrapper cannot do it for an API request" "REFUSED" "$(denied live_payments_owner_only "$(as service_role 'select public.leak();')")"
$PSQL -c "drop function public.leak()" >/dev/null
check "still off" "f" "$(flag)"

echo; echo "== 4. what the owner must state ==============================================="
check "no reason: refused" "REFUSED" "$(denied live_payments_reason_required "$(sw true "$ADM" 'short')")"
check "a person who is no admin: refused" "REFUSED" "$(denied live_payments_actor_not_admin "$(sw true "$USR")")"
check "nobody named: refused" "REFUSED" "$(denied live_payments_actor_not_admin "$(su "select public.live_payments_owner_switch_v1(true, null, 'Owner opens sales, order 1');")")"
check "null value: refused" "REFUSED" "$(denied live_payments_invalid_value "$(sw null)")"
check "no audit row from any refusal" "0" "$(audits live_payments_switched)"

echo; echo "== 5. on and off =============================================================="
check "on" "on" "$(sw true)"
check "  the app's own read (service_role, lmc_flag_enabled) says so" "t" "$(as service_role "select lmc_flag_enabled('live_payments_enabled');")"
check "  who and why are recorded" "$ADM|false|true|Owner opens sales, order 1|postgres" \
  "$(su "select actor_id||'|'||(payload->>'from')||'|'||(payload->>'to')||'|'||(payload->>'reason')||'|'||(payload->>'database_role') from audit_logs where action='live_payments_switched'")"
check "  the existing flag audit row is written too" "1" "$(audits lmc_flag_changed)"
check "  the row names the person" "$ADM" "$(su "select updated_by from lmc_settings where key='live_payments_enabled'")"
check "on again changes and records nothing" "unchanged|1" "$(sw true "$ADM2")|$(audits live_payments_switched)"
check "rollback refuses while live payments are on" "REFUSED" "$(denied 'ROLLBACK REFUSED' "$($PSQL -v ON_ERROR_STOP=1 -f "$R/$SWITCH.down.sql" 2>&1 | grep ERROR)")"
check "off (an admin known only by profile_roles)" "off|f" "$(sw false "$ADM2" 'Sales paused for a price review')|$(flag)"
check "  recorded" "2" "$(audits live_payments_switched)"

echo; echo "== 6. everything else refuses exactly as before ================================"
check "the shared setter still refuses live payments, on" "REFUSED" "$(denied lmc_owner_only_flag "$(su "select lmc_set_flag_v1('live_payments_enabled', true, '$ADM')")")"
check "  and off" "REFUSED" "$(denied lmc_owner_only_flag "$(su "select lmc_set_flag_v1('live_payments_enabled', false, '$ADM')")")"
check "a direct UPDATE is still refused" "REFUSED" "$(denied lmc_owner_only_flag "$(su "update lmc_settings set enabled=true, updated_by='$ADM' where key='live_payments_enabled'")")"
check "  also with a guessed marker" "REFUSED" "$(denied lmc_owner_only_flag "$(su "set labourmarket.live_payments_owner_switch='on'; update lmc_settings set enabled=true, updated_by='$ADM' where key='live_payments_enabled'")")"
check "  also later in the transaction of a real switch" "REFUSED" "$(denied lmc_owner_only_flag "$(su "begin; do \$q\$ begin perform public.live_payments_owner_switch_v1(true,'$ADM','Owner opens sales, order 1'); perform public.live_payments_owner_switch_v1(false,'$ADM','Owner closes sales again'); end \$q\$; update lmc_settings set enabled=true, updated_by='$ADM' where key='live_payments_enabled'; rollback;")")"
check "the other owner_only flag cannot be enabled, marker or not" "REFUSED" "$(denied lmc_owner_only_flag "$(su "begin; select set_config('labourmarket.live_payments_owner_switch', pg_current_xact_id()::text, true) \\g /dev/null
update lmc_settings set enabled=true, updated_by='$ADM' where key='stripe_lmc_topups_enabled'; rollback;")")"
check "service_role still has no UPDATE on the settings" "REFUSED" "$(denied 'permission denied' "$(as service_role "update lmc_settings set enabled=true where key='live_payments_enabled';")")"
check "an admin flag still switches through the shared setter" "t" "$(su "select lmc_set_flag_v1('lmc_referrals_enabled', true, '$ADM')" >/dev/null; flag lmc_referrals_enabled)"
check "all flags but that one are off" "1" "$(su "select count(*) from lmc_settings where enabled")"

echo; echo "== 7. a plan for an organization that pays by invoice =========================="
run_file "$M/$PLAN.sql"
FN="public.set_organization_invoice_plan_v1"
give() { as service_role "select $FN('$1','$2',${3:-now()+interval '1 year'},'${4:-INV-1}','${5:-$ADM}');"; }
rows() { su "select string_agg(plan_key||':'||status||':'||test_mode, ' ' order by created_at, plan_key) from billing_subscriptions where organization_id='$1'"; }
# What effective-entitlements.ts reads: the organization's LIVE rows, a current manual one.
plan_of() { su "select coalesce((select plan_key from billing_subscriptions where organization_id='$1' and test_mode=false and provider_subscription_id like 'manual\_%' and status='active' and current_period_end > now() order by updated_at desc limit 1),'none')"; }
check "anon and authenticated have no EXECUTE" "f|f|t" "$(su "select has_function_privilege('anon','$FN(uuid,text,timestamptz,text,uuid)','execute')||'|'||has_function_privilege('authenticated','$FN(uuid,text,timestamptz,text,uuid)','execute')||'|'||has_function_privilege('service_role','$FN(uuid,text,timestamptz,text,uuid)','execute')" | sed 's/false/f/g; s/true/t/g')"
check "a recorded person who is no admin: refused" "REFUSED" "$(denied actor_not_admin "$(give "$ORG" company_pilot '' INV-1 "$USR")")"
check "an unknown plan: refused" "REFUSED" "$(denied invalid_plan "$(give "$ORG" worker_plus)")"
check "no invoice number: refused" "REFUSED" "$(denied invoice_reference_required "$(give "$ORG" company_pilot '' ' ')")"
check "an end date in the past: refused" "REFUSED" "$(denied invalid_until "$(give "$ORG" company_pilot "now()-interval '1 day'")")"
check "an organization nobody owns: refused" "REFUSED" "$(denied organization_has_no_owner "$(give "$ORG3" company_pilot)")"
check "an unknown organization: refused" "REFUSED" "$(denied organization_not_found "$(give "$USR" company_pilot)")"
check "nothing was written by a refusal" "0|0" "$(su "select count(*) from billing_subscriptions")|$(audits organization_invoice_plan_granted)"
check "START until a date" "granted|company_pilot" "$(give "$ORG" company_pilot)|$(plan_of "$ORG")"
check "  audit: who, the organization, the plan, the invoice" "$ADM|$ORG|company_pilot|INV-1" \
  "$(su "select actor_id||'|'||entity_id||'|'||(payload->>'plan_key')||'|'||(payload->>'invoice_reference') from audit_logs where action='organization_invoice_plan_granted'")"
check "extend: the same row, a later date" "granted|1" "$(give "$ORG" company_pilot "now()+interval '2 years'" INV-2)|$(su "select count(*) from billing_subscriptions where organization_id='$ORG' and current_period_end > now()+interval '18 months'")"
check "a larger plan replaces it: one live grant" "granted|company_business|1" "$(give "$ORG" company_business '' INV-3)|$(plan_of "$ORG")|$(su "select count(*) from billing_subscriptions where organization_id='$ORG' and status='active'")"
check "end now" "ended|none" "$(as service_role "select $FN('$ORG','company_business',null,null,'$ADM');")|$(plan_of "$ORG")"
check "  audited; ending again says so and records nothing" "nothing_to_end|1" "$(as service_role "select $FN('$ORG','company_business',null,null,'$ADM');")|$(audits organization_invoice_plan_ended)"
$PSQL -c "insert into billing_subscriptions (owner_id, organization_id, plan_key, provider_subscription_id, status, test_mode) values ('$USR','$ORG2','company_pilot','pilotpass_1','active',false),('$USR','$ORG2','company_business','sub_dead','cancelled',false)" >/dev/null
check "owner taken from the membership; an old pilot pass gives up the slot and stays as history" "granted|company_pilot|1|$USR" \
  "$(give "$ORG2" company_pilot)|$(plan_of "$ORG2")|$(su "select count(*) from billing_subscriptions where provider_subscription_id='pilotpass_1' and status='expired' and plan_key like 'retired:company\_pilot:%'")|$(su "select owner_id from billing_subscriptions where organization_id='$ORG2' and status='active'")"
check "an ended card subscription gives up the slot too" "granted|company_business" "$(give "$ORG2" company_business)|$(plan_of "$ORG2")"
$PSQL -c "update billing_subscriptions set status='active' where provider_subscription_id='sub_dead'" >/dev/null
check "a company with a running card subscription: refused, whatever the plan" "REFUSED" "$(denied organization_has_subscription "$(give "$ORG2" company_premium)")"
$PSQL -c "update billing_subscriptions set status='none' where provider_subscription_id='sub_dead'" >/dev/null
check "  also while its first payment event has not arrived; its row is untouched" "REFUSED|none" "$(denied organization_has_subscription "$(give "$ORG2" company_business)")|$(su "select status from billing_subscriptions where provider_subscription_id='sub_dead'")"
$PSQL -c "update billing_subscriptions set status='cancelled' where provider_subscription_id='sub_dead'" >/dev/null
op() { su "delete from billing_checkout_operations; insert into billing_checkout_operations (owner_id, organization_id, scope_key, plan_key, provider_price_id, idempotency_key, status, test_mode, expires_at) values ('$USR','$ORG','organization:$ORG','company_pilot','price_1','k1','$1',$2,now()+interval '$3');" >/dev/null; }
op open false '40 minutes'
check "a card checkout that can still be paid: refused, whatever the plan" "REFUSED|none" "$(denied organization_has_open_checkout "$(give "$ORG" company_business)")|$(plan_of "$ORG")"
op open false '-10 minutes'
check "  also just after it closed, while its result may be on the way" "REFUSED" "$(denied organization_has_open_checkout "$(give "$ORG" company_business)")"
check "  another organization is not affected" "granted" "$(give "$ORG2" company_business)"
op superseded false '-10 minutes'
check "  also one replaced without Stripe's answer" "REFUSED" "$(denied organization_has_open_checkout "$(give "$ORG" company_business)")"
op expired false '40 minutes'; check "an ended checkout does not block" "granted" "$(give "$ORG" company_business)"
op open true '40 minutes';     check "a TEST checkout does not block" "granted" "$(give "$ORG" company_business)"
op open false '-4 days';       check "a forgotten one stops blocking after three days" "granted" "$(give "$ORG" company_business)"
su "delete from billing_checkout_operations" >/dev/null
# Both at once: the plan is written but not committed when a checkout is recorded.
printf 'begin; set role service_role;\nselect %s;\nselect pg_sleep(3); commit;\n' "$FN('$ORG','company_pilot',now()+interval '1 year','INV-9','$ADM')" | $PSQL -f - >/dev/null 2>&1 & GRANT=$!
sleep 1
check "a checkout started during the grant waits, and then sees the plan" "t|company_pilot" \
  "$(su "do \$q\$ begin perform set_config('x.t0', clock_timestamp()::text, false); insert into billing_checkout_operations (owner_id, organization_id, scope_key, plan_key, provider_price_id, idempotency_key, test_mode, expires_at) values ('$USR','$ORG','organization:$ORG','company_premium','price_1','k2',false,now()+interval '40 minutes'); end \$q\$; select clock_timestamp() - current_setting('x.t0')::timestamptz > interval '1 second';")|$(plan_of "$ORG")"
wait $GRANT; su "delete from billing_checkout_operations" >/dev/null
# The webhook writes the subscription, then completes the operation, while the grant waits for the lock.
op open false '40 minutes'
su "update billing_subscriptions set status='cancelled' where organization_id='$ORG'" >/dev/null
printf "begin; update billing_checkout_operations set updated_at=now(); select pg_sleep(2);\ninsert into billing_subscriptions (owner_id, organization_id, plan_key, provider_subscription_id, status, test_mode) values ('$USR','$ORG','company_premium','sub_late','none',false); update billing_checkout_operations set status='completed'; commit;\n" | $PSQL -f - >/dev/null 2>&1 & HOOK=$!
sleep 1
check "a payment recorded while the grant waits: refused, never both" "REFUSED|none" "$(denied organization_has_subscription "$(give "$ORG" company_business)")|$(plan_of "$ORG")"
wait $HOOK; su "delete from billing_checkout_operations; delete from billing_subscriptions where provider_subscription_id='sub_late'" >/dev/null
printf "begin; lock table billing_checkout_operations in row exclusive mode; select pg_sleep(5); commit;\n" | $PSQL -f - >/dev/null 2>&1 & HOLD=$!
sleep 1; check "a stuck checkout write stops the grant after three seconds, not for ever" "REFUSED" "$(denied 'lock timeout' "$(give "$ORG" company_business)")"
wait $HOLD
give "$ORG" company_business >/dev/null

echo; echo "== 8. rollback ================================================================"
run_file "$R/$PLAN.down.sql"
check "the plan function is gone, a paid plan stays" "0|company_business" "$(su "select count(*) from pg_proc where proname='set_organization_invoice_plan_v1'")|$(plan_of "$ORG2")"
run_file "$R/$SWITCH.down.sql"
check "every lmc function is byte-identical to before" "$BEFORE" "$(su "select string_agg(proname||':'||md5(prosrc), ' ' order by proname) from pg_proc where proname like 'lmc\_%'")"
check "the switch is gone and enabling is refused again" "0|REFUSED" "$(su "select count(*) from pg_proc where proname='live_payments_owner_switch_v1'")|$(denied lmc_owner_only_flag "$(su "update lmc_settings set enabled=true, updated_by='$ADM' where key='live_payments_enabled'")")"
run_file "$M/$SWITCH.sql"; run_file "$M/$PLAN.sql"
check "both apply again" "2" "$(su "select count(*) from pg_proc where proname in ('live_payments_owner_switch_v1','set_organization_invoice_plan_v1')")"

echo; echo "passed=$pass failed=$fail"; [ "$fail" = 0 ]
