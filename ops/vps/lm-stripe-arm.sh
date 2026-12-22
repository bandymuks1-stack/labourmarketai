#!/bin/sh
# Arm or disarm Stripe billing on the production VPS for the PILOT organizations only
# (owner 2026-10-21). OWNER-RUN, interactive. Every secret is read with the echo off and
# handed to lm-env-set.sh on stdin: it never appears in argv, the shell history, a log,
# chat, a file or GitHub.
#
#   sh lm-stripe-arm.sh test   # Stripe TEST keys + the pilot organization id(s)
#   sh lm-stripe-arm.sh live   # Stripe LIVE keys + the owner token + the pilot id(s)
#   sh lm-stripe-arm.sh off    # PAYMENTS_ENABLED=false (keys stay; billing reads off)
#   sh lm-stripe-arm.sh pilot-pass-off  # write BILLING_PILOT_PASS_ENABLED=false (the pass is retired, FN-7.6; the app no longer reads it)
#   sh lm-stripe-arm.sh restore [FILE]  # put back the env exactly as it was before an arm/off run
#
# KEEP WHAT IS THERE (owner 2026-10-21): at every prompt, Enter keeps the value already in
# /root/lm-prod/env when it is valid for the mode being armed (secret key prefix; webhook
# secret and prices only when STRIPE_MODE already equals that mode, because neither carries
# its mode in its own text). Nothing is re-typed, nothing new is created in Stripe.
#
# SNAPSHOT + RESTORE: every arm/off run first copies the whole env file to
# /root/lm-prod/env.prearm-<UTC> (600). lm-env-set.sh prunes its per-change env.bak-* to the
# newest 10, so a single run could otherwise push the pre-run state out; the prearm
# snapshot is never pruned by any script. `restore` (no FILE = the newest snapshot) saves
# the current env as env.prerestore-<UTC>, puts the snapshot back and restarts once.
#
# Billing is DENY BY DEFAULT in the app (BILLING_PILOT_ORGANIZATION_IDS): only the ids
# typed here see checkout, the order button and plan limits. The pilot is written BEFORE
# PAYMENTS_ENABLED, and the container restarts once, at the end.
#
# PUBLISHABLE KEY (pk_live_..., public by design): the browser never uses it, because checkout and
# portal are Stripe-hosted pages opened by redirect. Only the server reads it, as proof that the live
# key set is complete, so `live` asks for it and stores it as STRIPE_PUBLISHABLE_KEY; no GitHub
# variable and no redeploy. A key built into the release (the old way) still counts.
#
# CUSTOMER PORTAL: before anything is changed here, the one portal configuration the app accepts
# (metadata labourmarket_portal=organization_vat_v1) is looked up in Stripe with the typed secret key
# and created if it is missing. The key goes to curl on stdin, never in argv.
#
# REPAIR OF MISSED PAYMENT EVENTS: arming schedules billing-recovery, `off` takes it out, `restore`
# follows the restored env (lm-cron-install.sh --billing; no other scheduled job is touched).
set -eu
umask 077
BIN="$(cd "$(dirname "$0")" && pwd)"
SET="$BIN/lm-env-set.sh"
CRON="$BIN/lm-cron-install.sh"
ROOT="${LM_ROOT:-/root/lm-prod}"   # overridden only by the test
MODE="${1:?usage: lm-stripe-arm.sh test|live|off|pilot-pass-off|restore [FILE]}"
[ -f "$SET" ] || { echo "STOP: $SET missing"; exit 1; }
# Only arming needs the newer validations; switching off and restoring must always work.
case "$MODE" in test|live)
  grep -q STRIPE_PRICE_COMPANY_PREMIUM "$SET" || { echo "STOP: $SET is older than the BUSINESS / PREMIUM price validation; update it first"; exit 1; }
  grep -q BILLING_PILOT_ORGANIZATION_IDS "$SET" || { echo "STOP: $SET is older than the pilot validation; update it first"; exit 1; }
  grep -q '[^_]STRIPE_PUBLISHABLE_KEY' "$SET" || { echo "STOP: $SET is older than the publishable key validation; update it first"; exit 1; }
  grep -q -e --billing "$CRON" 2>/dev/null || { echo "STOP: $CRON is missing or older than this script; update it first"; exit 1; }
  grep -q '^#PAYMENTS-ON .* billing-recovery$' "$BIN/labourmarket.cron" 2>/dev/null || { echo "STOP: $BIN/labourmarket.cron is missing or older than this script; update it first"; exit 1; }
  command -v jq >/dev/null || { echo "STOP: jq is missing on this server"; exit 1; }
;; esac

ENVF="$ROOT/env"
put() { printf '%s' "$2" | sh "$SET" "$1"; }
cur() { sed -n "s/^$1=//p" "$ENVF" | head -n1; }   # value stays in a shell variable, never printed
restart() {
  CUR=$(readlink "$ROOT/current" | sed 's#.*/##')
  sh "$BIN/lm-prod-run.sh" "$CUR"
  sleep 20
  echo "health=$(docker inspect --format '{{.State.Health.Status}}' labourmarket-prod)"
}
# The billing-recovery line of the cron file follows the env: in while payments are on, out while off.
cron_sync() { grep -q -e --billing "$CRON" 2>/dev/null && sh "$CRON" --billing; }
cron_failed() { echo "WARNING: the schedule of billing-recovery was not updated. Run again: sh $CRON --billing"; }
[ "$(stat -c %a "$ENVF")" = "600" ] || { echo "STOP: $ENVF is not 600"; exit 1; }

if [ "$MODE" = restore ]; then
  SNAP="${2:-$(ls -1t "$ROOT"/env.prearm-* 2>/dev/null | head -n1)}"
  [ -n "$SNAP" ] && [ -f "$SNAP" ] || { echo "STOP: no prearm snapshot to restore"; exit 1; }
  [ "$(stat -c %a "$SNAP")" = "600" ] || { echo "STOP: $SNAP is not 600"; exit 1; }
  printf 'Restore %s over %s? Type RESTORE: ' "$SNAP" "$ENVF" >&2
  IFS= read -r OK; [ "$OK" = RESTORE ] || { echo "not restored"; exit 1; }
  KEEP="$ROOT/env.prerestore-$(date -u +%Y%m%dT%H%M%SZ)"
  cp -p "$ENVF" "$KEEP"; chmod 600 "$KEEP"
  cp -p "$SNAP" "$ENVF.new"; chmod 600 "$ENVF.new"; mv "$ENVF.new" "$ENVF"
  echo "restored $SNAP (the env before restore is in $KEEP)"
  restart
  cron_sync || cron_failed
  echo "restore: done. Nothing secret was printed."
  exit 0
fi

SNAP="$ROOT/env.prearm-$(date -u +%Y%m%dT%H%M%SZ)"
cp -p "$ENVF" "$SNAP"; chmod 600 "$SNAP"
echo "snapshot: $SNAP (undo: sh $BIN/lm-stripe-arm.sh restore $SNAP)" >&2
OLDMODE=$(cur STRIPE_MODE)
secret() { # $1 prompt → the value on stdout; echo off while typing
  printf '%s: ' "$1" >&2; stty -echo; IFS= read -r v; stty echo; printf '\n' >&2; printf '%s' "$v"
}

# $1 plan  $2 EUR  $3 variable → the price id on stdout, empty = the plan stays unsold. Enter keeps
# the current id only when STRIPE_MODE already equals the mode being armed (a price id does not
# carry its mode), otherwise it leaves the plan unset.
optional_price() {
  KEEP=""; [ "$OLDMODE" != "$MODE" ] || KEEP=$(cur "$3")
  printf 'Stripe %s price id of %s EUR %s/month, VAT excluded (price_...; Enter %s): ' "$MODE" "$1" "$2" \
    "$([ -n "$KEEP" ] && echo 'keeps the current one' || echo 'leaves the plan not sold')" >&2
  IFS= read -r v || v=""
  [ -n "$v" ] || v="$KEEP"
  case "$v" in ""|price_*) printf '%s' "$v";; *) return 1;; esac
}
# Write a price slot, or remove a leftover one (for example the other mode's id).
put_optional() {
  if [ -z "$2" ]; then
    if grep -q "^$1=" "$ENVF"; then sh "$SET" "$1" --unset; fi
  elif [ "$2" = "$(cur "$1")" ]; then echo "$1: kept"
  else put "$1" "$2"; fi
}

# One Stripe call: the key on stdin (curl -K -), the answer in $BODY, never printed.
PORTAL=https://api.stripe.com/v1/billing_portal/configurations
stripe() {
  R=$(printf 'user = "%s:"\n' "$SK" | curl -sS -K - --max-time 30 -w '\n%{http_code}' "$@") || { echo "STOP: Stripe could not be reached. Nothing was changed on this server; run this again."; exit 1; }
  CODE=$(printf '%s\n' "$R" | tail -n1); BODY=$(printf '%s\n' "$R" | sed '$d')
  case "$CODE" in
    200) ;;
    401) echo "STOP: Stripe does not accept this secret key. Nothing was changed on this server."; exit 1;;
    403) echo "STOP: this restricted key may not manage the customer portal (it needs 'Customer portal: Write'). Nothing was changed on this server."; exit 1;;
    *) echo "STOP: Stripe answered HTTP $CODE for the customer portal. Nothing was changed on this server."; exit 1;;
  esac
}
q() { printf '%s\n' "$BODY" | jq -r --argjson live "$([ "$MODE" = live ] && echo true || echo false)" "$1" || { echo "STOP: the answer of Stripe could not be read. Nothing was changed on this server." >&2; exit 1; }; }
MARKED='.metadata.labourmarket_portal == "organization_vat_v1"'
# The same conditions as createPortalSession in apps/web/lib/billing/providers/stripe-test.ts.
USABLE='(.active == true and .is_default == false and .livemode == $live and .application == null
  and .login_page.enabled == false and (.features |
    .customer_update.enabled == true and ((.customer_update.allowed_updates // []) |
      (["email","name"] - . == []) and (. - ["email","name","phone"] == []))
    and .subscription_update.enabled == false and (.subscription_pause.enabled // false) == false
    and .subscription_cancel.enabled == true and .subscription_cancel.mode == "at_period_end"
    and .subscription_cancel.proration_behavior == "none"
    and .invoice_history.enabled == true and .payment_method_update.enabled == true))'
portal() {
  stripe -G "$PORTAL" -d active=true -d limit=100
  LOGIN=$(q '[.data[] | select(.login_page.enabled != false)] | length')
  [ "$LOGIN" = 0 ] || { echo "STOP: the customer portal login link is on. Switch it off in Stripe -> Settings -> Billing -> Customer portal, then run this again."; exit 1; }
  MORE=$(q '.has_more == false'); COUNT=$(q "[.data[] | select($MARKED)] | length")
  [ "$MORE" = true ] || { echo "STOP: Stripe has more than 100 active customer portal configurations; the app refuses that. Tell the agent."; exit 1; }
  case "$COUNT" in
    1) OK=$(q ".data[] | select($MARKED) | $USABLE"); DONE="found, kept";;
    0)
      stripe "$PORTAL" \
        -d 'metadata[labourmarket_portal]=organization_vat_v1' \
        -d 'login_page[enabled]=false' \
        -d 'features[customer_update][enabled]=true' \
        -d 'features[customer_update][allowed_updates][]=email' \
        -d 'features[customer_update][allowed_updates][]=name' \
        -d 'features[invoice_history][enabled]=true' \
        -d 'features[payment_method_update][enabled]=true' \
        -d 'features[subscription_update][enabled]=false' \
        -d 'features[subscription_cancel][enabled]=true' \
        -d 'features[subscription_cancel][mode]=at_period_end' \
        -d 'features[subscription_cancel][proration_behavior]=none'
      OK=$(q "$MARKED and $USABLE"); DONE=created;;
    *) echo "STOP: Stripe has $COUNT customer portal configurations marked organization_vat_v1; the app accepts exactly one. Nothing was changed. Tell the agent."; exit 1;;
  esac
  [ "$OK" = true ] || { echo "STOP: the customer portal configuration marked organization_vat_v1 has other settings than the app accepts. Nothing was changed on this server. Tell the agent."; exit 1; }
  echo "customer portal: $DONE"
}
plain_key() { case "$1" in *[!A-Za-z0-9_]*) return 1;; esac; }   # no space, quote or other pasted character

case "$MODE" in
  off)
    put PAYMENTS_ENABLED false
    cron_sync || cron_failed
    ;;
  pilot-pass-off)
    put BILLING_PILOT_PASS_ENABLED false
    ;;
  test|live)
    printf 'Pilot organization id(s), comma-separated (owner-confirmed; Enter keeps the current list): ' >&2
    IFS= read -r PILOT
    [ -n "$PILOT" ] || { PILOT=$(cur BILLING_PILOT_ORGANIZATION_IDS); echo "pilot: keeping the current list" >&2; }
    case "$PILOT" in ""|ALL_ORGANIZATIONS) echo "STOP: name the pilot organization id(s); the public launch is not this script"; exit 1;; esac
    # A release may carry a publishable key built in (NEXT_PUBLIC_*, the old way): a live one
    # keeps test mode blocked and is enough for live mode. Check the release before arming.
    BUILD=$(readlink -f "$ROOT/current")
    # Match a real key (pk_live_ + its long body), never the bare prefix: the app's own
    # validation regex /^pk_live_/ is compiled into every release, and the bare-prefix check
    # stopped `test` on a build with no publishable key at all (2026-10-22).
    if grep -rEq 'pk_live_[A-Za-z0-9]{20,}' "$BUILD" 2>/dev/null; then BAKED=live; else BAKED=none-or-test; fi
    if [ "$MODE" = test ] && [ "$BAKED" = live ]; then
      echo "STOP: this release was built with a LIVE publishable key, so test mode cannot activate. Remove the GitHub variable NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY (or set a pk_test_ key), redeploy, then run this again."; exit 1
    fi
    # The typed key only works in a release that reads STRIPE_PUBLISHABLE_KEY.
    if [ "$MODE" = live ] && [ "$BAKED" != live ] && ! grep -rEq '(^|[^_])STRIPE_PUBLISHABLE_KEY' "$BUILD/apps/web/.next" 2>/dev/null; then
      echo "STOP: the running release is older than this script and cannot read the publishable key. Deploy the current main first, then run this again."; exit 1
    fi
    if [ "$MODE" = test ]; then PFX=sk_test_; WPFX=whsec_; else PFX=sk_live_; WPFX=whsec_; fi
    SK=$(secret "Stripe $MODE secret key ($PFX...; Enter keeps the current one)")
    if [ -z "$SK" ]; then SK=$(cur STRIPE_SECRET_KEY); KEPT_SK=1; else KEPT_SK=0; fi
    case "$SK" in "$PFX"*|rk_live_*) ;; *) echo "STOP: $([ "$KEPT_SK" = 1 ] && echo 'the current' || echo 'that') value is not a $MODE secret key"; exit 1;; esac
    [ "$MODE" = live ] || case "$SK" in rk_live_*) echo "STOP: a live key in test mode"; exit 1;; esac
    plain_key "$SK" || { echo "STOP: the secret key contains a space or another character that does not belong to a key"; exit 1; }
    PK=""; KEPT_PK=1
    if [ "$MODE" = live ]; then
      PK=$(secret "Stripe live publishable key (pk_live_...; Enter keeps the current one)")
      if [ -n "$PK" ]; then KEPT_PK=0; else PK=$(cur STRIPE_PUBLISHABLE_KEY); fi
      case "$PK" in
        pk_live_?*) plain_key "$PK" || { echo "STOP: the publishable key contains a space or another character that does not belong to a key"; exit 1; };;
        "") [ "$BAKED" = live ] || { echo "STOP: no LIVE publishable key. Copy it in Stripe -> Developers -> API keys (pk_live_...), then run this again."; exit 1; };;
        *) echo "STOP: that value is not a live publishable key (pk_live_...)"; exit 1;;
      esac
    fi
    WH=$(secret "Stripe $MODE webhook signing secret ($WPFX...; Enter keeps the current one)")
    if [ -z "$WH" ]; then
      [ "$OLDMODE" = "$MODE" ] || { echo "STOP: the current webhook secret was set for STRIPE_MODE=${OLDMODE:-unset}, not $MODE; type the $MODE one"; exit 1; }
      WH=$(cur STRIPE_WEBHOOK_SECRET); KEPT_WH=1
    else KEPT_WH=0; fi
    case "$WH" in "$WPFX"*) ;; *) echo "STOP: no valid webhook signing secret ($WPFX...)"; exit 1;; esac
    printf 'Stripe %s price id of START EUR 95/month, VAT excluded (price_...; Enter keeps the current one): ' "$MODE" >&2
    IFS= read -r PRICE
    if [ -z "$PRICE" ]; then
      [ "$OLDMODE" = "$MODE" ] || { echo "STOP: the current price was set for STRIPE_MODE=${OLDMODE:-unset}, not $MODE; type the $MODE one"; exit 1; }
      PRICE=$(cur STRIPE_PRICE_COMPANY_PILOT); KEPT_PRICE=1
    else KEPT_PRICE=0; fi
    case "$PRICE" in price_*) ;; *) echo "STOP: no valid price id (price_...)"; exit 1;; esac
    # BUSINESS / PREMIUM are optional: an empty slot means the plan is not sold yet.
    BUSINESS=$(optional_price BUSINESS 495 STRIPE_PRICE_COMPANY_BUSINESS) || { echo "STOP: no valid BUSINESS price id (price_...)"; exit 1; }
    PREMIUM=$(optional_price PREMIUM 995 STRIPE_PRICE_COMPANY_PREMIUM) || { echo "STOP: no valid PREMIUM price id (price_...)"; exit 1; }
    # Two plans on one price would charge one of them the other's figure.
    for PAIR in "$PRICE:$BUSINESS" "$PRICE:$PREMIUM" "$BUSINESS:$PREMIUM"; do
      case "$PAIR" in :*) ;; *) [ "${PAIR%%:*}" != "${PAIR#*:}" ] || { echo "STOP: two plans have the same price id"; exit 1; };; esac
    done
    # 0. the customer portal in Stripe: a STOP here leaves the env file as it was
    portal
    # 1. the pilot first: from here on, nobody else can ever see billing
    put BILLING_PILOT_ORGANIZATION_IDS "$PILOT"
    [ "$KEPT_SK" = 1 ] && echo "STRIPE_SECRET_KEY: kept" || put STRIPE_SECRET_KEY "$SK"
    if [ "$MODE" = test ]; then
      # A leftover live publishable key would keep test mode blocked; test needs none.
      if grep -q '^STRIPE_PUBLISHABLE_KEY=' "$ENVF"; then sh "$SET" STRIPE_PUBLISHABLE_KEY --unset; fi
    elif [ "$KEPT_PK" = 1 ]; then echo "STRIPE_PUBLISHABLE_KEY: kept"
    else put STRIPE_PUBLISHABLE_KEY "$PK"; fi
    [ "$KEPT_WH" = 1 ] && echo "STRIPE_WEBHOOK_SECRET: kept" || put STRIPE_WEBHOOK_SECRET "$WH"
    [ "$KEPT_PRICE" = 1 ] && echo "STRIPE_PRICE_COMPANY_PILOT: kept" || put STRIPE_PRICE_COMPANY_PILOT "$PRICE"
    put_optional STRIPE_PRICE_COMPANY_BUSINESS "$BUSINESS"
    put_optional STRIPE_PRICE_COMPANY_PREMIUM "$PREMIUM"
    SK=""; WH=""
    put BILLING_PROVIDER stripe
    # Owner 2026-10-21: the first paying customer pays from day one (no automatic
    # 14-day trial); test mirrors it so the charge, refund and cancellation are real.
    put BILLING_TRIAL_ENABLED false
    put STRIPE_MODE "$MODE"
    if [ "$MODE" = live ]; then
      put STRIPE_LIVE_ACTIVATION approved-by-owner
    else
      grep -q '^STRIPE_LIVE_ACTIVATION=' "$ENVF" && sh "$SET" STRIPE_LIVE_ACTIVATION --unset || true
    fi
    # The 1 EUR organization pilot pass ended 2026-11-22 and is retired (FN-7.6): the app
    # no longer reads this switch and nothing can sell the pass. Written false only so a
    # stale "true" never lingers in the env file.
    put BILLING_PILOT_PASS_ENABLED false
    put BILLING_RECOVERY_ENABLED true
    put PAYMENTS_ENABLED true
    ;;
  *) echo "STOP: usage: lm-stripe-arm.sh test|live|off|pilot-pass-off|restore [FILE]"; exit 1;;
esac

restart
case "$MODE" in test|live)
  cron_sync || { cron_failed; echo "Billing $MODE is ON, but the repair of missed payment events is not scheduled. Tell the agent."; exit 1; }
;; esac
echo "billing $MODE: done. Nothing secret was printed. Tell the agent: 'Stripe $MODE armed'."
