#!/bin/sh
# Arm or disarm Stripe billing on the production VPS for the named organizations, or for every
# organization (owner 2026-10-21, 2026-12-23). OWNER-RUN, interactive. Every secret is read with the echo off and
# handed to lm-env-set.sh on stdin: it never appears in argv, the shell history, a log,
# chat, a file or GitHub.
#
#   sh lm-stripe-arm.sh test   # Stripe TEST keys + the pilot organization id(s); refused on a server that shows any
#                              # sign of LIVE (owner decision: production is never switched to TEST mode)
#   sh lm-stripe-arm.sh live   # Stripe LIVE keys + the owner token + the pilot id(s)
#   sh lm-stripe-arm.sh off    # PAYMENTS_ENABLED=false (keys stay; billing reads off)
#   sh lm-stripe-arm.sh pilot-pass-off  # write BILLING_PILOT_PASS_ENABLED=false (the pass is retired, FN-7.6; the app no longer reads it)
#   sh lm-stripe-arm.sh restore [FILE]  # put back the env exactly as it was before an arm/off run (refused for a
#                                       # snapshot with payments on in TEST mode)
#
# KEEP WHAT IS THERE (owner 2026-10-21): at every prompt, Enter keeps the value already in
# /root/lm-prod/env when it is valid for the mode being armed (secret key prefix; webhook
# secret only when STRIPE_MODE already equals that mode, because it does not carry its mode in
# its own text). Nothing is re-typed. The price ids are never asked for: they are found in Stripe.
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
# PRICES: before anything is changed, here or in Stripe, the price of each plan is found with the same key: active, in
# the right mode, EUR, once a month, VAT excluded and exactly the figure below. The app checks the same before every
# order (checkout-price-check-core.ts); plan-catalogue-consistency.test.ts keeps the figures equal to the approved ones.
#
# WHO NEVER PAYS: the permanent VIP organizations (apps/web/lib/billing/vip-organizations.ts; a guard keeps both lists
# equal) are refused, and the app refuses their orders under ALL_ORGANIZATIONS too.
#
# PUBLIC SALE: ALL_ORGANIZATIONS as the answer (live only) lets every other organization order. BILLING_SALES_OPENED_AT
# is then set to this moment and kept while the sale is on: organizations created before it keep everything they have
# (owner 2026-12-09).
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
VIP_IDS="20b2c802-c624-43c0-b368-8fa6c1fbeae3 19f47e78-7bd1-4120-9937-603dba769f8a"
export LM_RESTART_FOLLOWS=1   # lm-env-set.sh: no restart reminder per variable, this script restarts at the end
MODE="${1:?usage: lm-stripe-arm.sh test|live|off|pilot-pass-off|restore [FILE]}"
[ -f "$SET" ] || { echo "STOP: $SET missing"; exit 1; }
# Only arming needs the newer validations; switching off and restoring must always work.
case "$MODE" in test|live)
  grep -q STRIPE_PRICE_COMPANY_PREMIUM "$SET" || { echo "STOP: $SET is older than the BUSINESS / PREMIUM price validation; update it first"; exit 1; }
  grep -q BILLING_PILOT_ORGANIZATION_IDS "$SET" || { echo "STOP: $SET is older than the pilot validation; update it first"; exit 1; }
  grep -q BILLING_SALES_OPENED_AT "$SET" || { echo "STOP: $SET is older than the public sale validation; update it first"; exit 1; }
  grep -q '[^_]STRIPE_PUBLISHABLE_KEY' "$SET" || { echo "STOP: $SET is older than the publishable key validation; update it first"; exit 1; }
  grep -q -e --billing "$CRON" 2>/dev/null || { echo "STOP: $CRON is missing or older than this script; update it first"; exit 1; }
  grep -q '^#PAYMENTS-ON .* billing-recovery$' "$BIN/labourmarket.cron" 2>/dev/null || { echo "STOP: $BIN/labourmarket.cron is missing or older than this script; update it first"; exit 1; }
  grep -q '^prod_lock "\$D"' "$BIN/lm-prod-run.sh" 2>/dev/null || { echo "STOP: $BIN/lm-prod-run.sh is missing or older than this script; update it first"; exit 1; }
  command -v jq >/dev/null || { echo "STOP: jq is missing on this server"; exit 1; }
;; esac

ENVF="$ROOT/env"
put() { printf '%s' "$2" | sh "$SET" "$1"; }
cur() { sed -n "s/^$1=//p" "$ENVF" | head -n1; }   # value stays in a shell variable, never printed
# >>> prod lock (the same lines in lm-prod-run.sh, lm-deploy-receive.sh, lm-stripe-arm.sh, lm-env-set.sh)
# One deploy or restart at a time. The lock belongs to the process (flock), so a killed run leaves none behind.
# A script that holds it hands it to lm-prod-run.sh as file descriptor 9; that call does not wait for itself.
prod_lock() { # $1 = the root folder
  command -v flock >/dev/null || { echo "warning: flock is missing; deploys and restarts are not kept apart" >&2; return 0; }
  if [ "${LM_PROD_LOCK:-}" = 9 ] && flock -n 9 2>/dev/null; then return 0; fi
  exec 9>>"$1/.prod.lock"
  flock -n 9 || { echo "another deploy or restart is running; waiting for it (up to 10 minutes)" >&2; flock -w 600 9; } || return 1
  LM_PROD_LOCK=9; export LM_PROD_LOCK
}
# <<< prod lock
restart() {
  prod_lock "$ROOT" || return 1   # before "current" is read: a deploy that just ended must not be undone
  CUR=$(readlink "$ROOT/current" | sed 's#.*/##')
  sh "$BIN/lm-prod-run.sh" "$CUR" || return 1
  sleep 20
  echo "health=$(docker inspect --format '{{.State.Health.Status}}' labourmarket-prod)"
}
# $1 = how to undo. The env is already written when this runs.
restart_failed() {
  echo "STOP: the settings are saved in $ENVF, but the app was not restarted. It most likely still runs with the settings it had before; the next restart or deploy will use the saved ones. The schedule of billing-recovery was not changed. Run this again$1."
  exit 1
}
# The billing-recovery line of the cron file follows the env: in while payments are on, out while off.
# 0 = done, 3 = scheduled but its first run failed, 4 = the cron script cannot do it, other = not updated.
cron_sync() {
  grep -q -e --billing "$CRON" 2>/dev/null || return 4   # an older one would run a full install instead
  sh "$CRON" --billing
}
cron_report() { # $1 = the result of cron_sync
  case "$1" in
    0) ;;
    3) echo "WARNING: billing-recovery is scheduled every 30 minutes, but its first run failed (see $ROOT/cron.log).";;
    4) echo "WARNING: the schedule of billing-recovery was not changed: $CRON is missing or older than this script. Update the script first.";;
    *) echo "WARNING: the schedule of billing-recovery was not updated. Run again: sh $CRON --billing";;
  esac
}
# A release may carry a publishable key built in (NEXT_PUBLIC_*, the old way). Match a real key
# (pk_live_ + its long body), never the bare prefix: the app's own validation regex /^pk_live_/ is
# compiled into every release, and the bare-prefix check stopped `test` on a build with no
# publishable key at all (2026-10-22).
BUILD=$(readlink -f "$ROOT/current" || true)
baked_live() { grep -rEq 'pk_live_[A-Za-z0-9]{20,}' "$BUILD" 2>/dev/null; }
[ "$(stat -c %a "$ENVF")" = "600" ] || { echo "STOP: $ENVF is not 600"; exit 1; }
if [ "$MODE" = test ] && { grep -Eq '^(STRIPE_MODE=live|(NEXT_PUBLIC_)?STRIPE_PUBLISHABLE_KEY=pk_live_|STRIPE_SECRET_KEY=(sk|rk)_live_)' "$ENVF" || baked_live; }; then
  echo "STOP: this server is set up for LIVE payments, and production is never switched to Stripe TEST mode (owner decision). Nothing was changed."; exit 1
fi

if [ "$MODE" = restore ]; then
  SNAP="${2:-$(ls -1t "$ROOT"/env.prearm-* 2>/dev/null | head -n1)}"
  [ -n "$SNAP" ] && [ -f "$SNAP" ] || { echo "STOP: no prearm snapshot to restore"; exit 1; }
  [ "$(stat -c %a "$SNAP")" = "600" ] || { echo "STOP: $SNAP is not 600"; exit 1; }
  # STRIPE_MODE unset means test in the app (env.ts), so only an explicit live counts as live.
  if grep -q '^PAYMENTS_ENABLED=true' "$SNAP" && ! grep -q '^STRIPE_MODE=live$' "$SNAP"; then
    echo "STOP: $SNAP has payments on in Stripe TEST mode, and production is never switched to TEST mode (owner decision). Nothing was changed. Name another snapshot (sh $BIN/lm-stripe-arm.sh restore FILE), or switch billing off: sh $BIN/lm-stripe-arm.sh off"; exit 1
  fi
  printf 'Restore %s over %s? Type RESTORE: ' "$SNAP" "$ENVF" >&2
  IFS= read -r OK; [ "$OK" = RESTORE ] || { echo "not restored"; exit 1; }
  KEEP="$ROOT/env.prerestore-$(date -u +%Y%m%dT%H%M%SZ)"
  cp -p "$ENVF" "$KEEP"; chmod 600 "$KEEP"
  cp -p "$SNAP" "$ENVF.new"; chmod 600 "$ENVF.new"; mv "$ENVF.new" "$ENVF"
  echo "restored $SNAP (the env before restore is in $KEEP)"
  restart || restart_failed ""
  RC=0; cron_sync || RC=$?
  cron_report "$RC"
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

# Write a price slot, or remove a leftover one (for example the other mode's id).
put_optional() {
  if [ -z "$2" ]; then
    if grep -q "^$1=" "$ENVF"; then sh "$SET" "$1" --unset; fi
  elif [ "$2" = "$(cur "$1")" ]; then echo "$1: kept"
  else put "$1" "$2"; fi
}

# One Stripe call: the key on stdin (curl -K -), the answer in $BODY, never printed. $WHAT is asked for; the key must
# be allowed to $NEED.
PORTAL=https://api.stripe.com/v1/billing_portal/configurations
stripe() {
  R=$(printf 'user = "%s:"\n' "$SK" | curl -sS -K - --max-time 30 -w '\n%{http_code}' "$@") || { echo "STOP: Stripe could not be reached. Nothing was changed on this server; run this again."; exit 1; }
  CODE=$(printf '%s\n' "$R" | tail -n1); BODY=$(printf '%s\n' "$R" | sed '$d')
  case "$CODE" in
    200) ;;
    401) echo "STOP: Stripe does not accept this secret key. Nothing was changed on this server."; exit 1;;
    403) echo "STOP: this restricted key may not $NEED. Nothing was changed on this server."; exit 1;;
    404) echo "STOP: Stripe does not know $WHAT with this key (another account, or not a live id). Nothing was changed on this server."; exit 1;;
    *) echo "STOP: Stripe answered HTTP $CODE for $WHAT. Nothing was changed on this server."; exit 1;;
  esac
}
unreadable() { echo "STOP: the answer of Stripe about $WHAT could not be read. Nothing was changed on this server; run this again." >&2; exit 1; }
q() { printf '%s\n' "$BODY" | jq -r --argjson live "$([ "$MODE" = live ] && echo true || echo false)" --argjson cents "${CENTS:-0}" --arg product "${PRODUCT:-}" "$1" 2>/dev/null || unreadable; }
shape() { printf '%s\n' "$BODY" | jq -e "$1" >/dev/null 2>&1 || unreadable; }   # an empty or incomplete answer stops here
CONFIG='type == "object" and (.id | type == "string" and . != "") and (.login_page.enabled | type == "boolean")'
MARKED='.metadata.labourmarket_portal == "organization_vat_v1"'
# The same conditions as createPortalSession in apps/web/lib/billing/providers/stripe-test.ts;
# organization-portal-adapter.test.ts fails when only one of the two changes.
USABLE='(.active == true and .is_default == false and .livemode == $live and has("application") and .application == null
  and .login_page.enabled == false and (.features |
    .customer_update.enabled == true and ((.customer_update.allowed_updates // []) |
      (["email","name"] - . == []) and (. - ["email","name","phone"] == []))
    and .subscription_update.enabled == false and (.subscription_pause == null or .subscription_pause.enabled == false)
    and .subscription_cancel.enabled == true and .subscription_cancel.mode == "at_period_end"
    and .subscription_cancel.proration_behavior == "none"
    and .invoice_history.enabled == true and .payment_method_update.enabled == true))'
portal() {
  WHAT="the customer portal"; NEED="manage the customer portal (it needs 'Customer portal: Write')"
  stripe -G "$PORTAL" -d active=true -d limit=100
  shape "type == \"object\" and (.data | type == \"array\") and (.has_more | type == \"boolean\") and all(.data[]; $CONFIG)"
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
      shape "$CONFIG"
      OK=$(q "$MARKED and $USABLE"); DONE=created;;
    *) echo "STOP: Stripe has $COUNT customer portal configurations marked organization_vat_v1; the app accepts exactly one. Nothing was changed. Tell the agent."; exit 1;;
  esac
  [ "$OK" = true ] || { echo "STOP: the customer portal configuration marked organization_vat_v1 has other settings than the app accepts. Nothing was changed on this server. Tell the agent."; exit 1; }
  echo "customer portal: $DONE"
}
# The same facts as compareCheckoutPrice in apps/web/lib/billing/checkout-price-check-core.ts, plus the mode.
prices() {
  WHAT="the prices"; NEED="read prices (it needs 'Prices: Read')"
  stripe -G https://api.stripe.com/v1/prices -d active=true -d type=recurring -d limit=100
  shape 'type == "object" and (.has_more | type == "boolean") and (.data | type == "array") and all(.data[]; .object == "price" and (.id | type == "string"))'
  [ "$(q '.has_more == false')" = true ] || { echo "STOP: Stripe has more than 100 active recurring prices. Nothing was changed on this server. Tell the agent."; exit 1; }
}
find_price() { # $1 plan, $2 EUR a month, $3 variable: FOUND = the price id, empty = Stripe has no price for the plan
  WHAT="the prices"; CENTS=$(($2 * 100)); KEEP=$(cur "$3")
  SAME=$(q '.data[] | select(.unit_amount == $cents and ($product == "" or .product == $product) and (.id | startswith("price_"))) | [.id, ([(if .active == true then empty else "it is not active" end),
    (if .livemode == $live then empty else "it is not a \(if $live then "live" else "test" end) price" end),
    (if .currency == "eur" then empty else "its currency is not EUR" end),
    (if .recurring.interval == "month" and .recurring.interval_count == 1 then empty else "it is not charged once a month" end),
    (if .tax_behavior == "exclusive" then empty else "its tax behaviour is \(.tax_behavior), not exclusive" end)] | join("; "))] | join(" ")')
  FOUND=$(printf '%s\n' "$SAME" | sed -n 's/^\(price_[A-Za-z0-9_]*\) $/\1/p')
  case "$FOUND" in
    "") [ -z "$SAME" ] || { echo "STOP: the $1 price in Stripe cannot be used: $SAME. Nothing was changed on this server. Add a price of EUR $2 a month, VAT excluded, to the product in Stripe, then run this again."; exit 1; }
      echo "$1: the product in Stripe has no active price of EUR $2 a month; the plan is not sold"; return 0;;
    *"
"*) printf '%s\n' "$FOUND" | grep -qxF -e "$KEEP" && FOUND=$KEEP || { echo "STOP: Stripe has several active $1 prices of EUR $2 a month: $(printf '%s' "$FOUND" | tr '\n' ' '). Nothing was changed on this server. Archive the extra ones in Stripe, then run this again."; exit 1; };;
  esac
  # The plans are prices of ONE product: the others are looked for only on the product of START.
  [ -n "${PRODUCT:-}" ] || PRODUCT=$(q ".data[] | select(.id == \"$FOUND\") | .product")
  echo "$1 price: $FOUND (EUR $2 a month, VAT excluded)"
}
# Ctrl-C or a lost connection: the terminal shows typing again, and the state left behind is named.
interrupted() {
  if [ "$SAVED" = 1 ]; then echo "STOP: interrupted after the settings began to be saved. Run this again to finish (Enter keeps a saved value)."
  else echo "STOP: interrupted. Nothing was changed on this server."; fi 2>/dev/null || true
  exit "$1"
}
plain_key() { case "$1" in *[!A-Za-z0-9_]*) return 1;; esac; }   # no space, quote or other pasted character

case "$MODE" in
  off)
    put PAYMENTS_ENABLED false
    ;;
  pilot-pass-off)
    put BILLING_PILOT_PASS_ENABLED false
    ;;
  test|live)
    SAVED=0
    trap 'stty echo 2>/dev/null || true' EXIT; trap 'interrupted 130' INT; trap 'interrupted 129' HUP
    printf 'Who may pay: ALL_ORGANIZATIONS, or organization id(s) separated by commas (Enter keeps the current answer): ' >&2
    IFS= read -r PILOT
    PILOT=$(printf '%s' "$PILOT" | tr -d ' \t\r'); EVERYONE=0; OPENED=""
    [ -n "$PILOT" ] || { PILOT=$(cur BILLING_PILOT_ORGANIZATION_IDS); echo "who may pay: keeping the current answer" >&2; }
    [ "$MODE:$PILOT" != live:ALL_ORGANIZATIONS ] || EVERYONE=1
    [ "$EVERYONE" = 1 ] || case "$PILOT" in ""|ALL_ORGANIZATIONS) echo "STOP: say who may pay: organization id(s)$([ "$MODE" = test ] || echo ', or ALL_ORGANIZATIONS')"; exit 1;; esac
    U='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
    [ "$EVERYONE" = 1 ] || printf '%s' "$PILOT" | grep -qiE "^$U(,$U)*\$" || { echo "STOP: the organization id(s) must be full ids (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx), separated by commas"; exit 1; }
    for ID in $VIP_IDS; do
      case "$(printf '%s' "$PILOT" | tr 'A-F' 'a-f')" in *"$ID"*) echo "STOP: $ID is a permanent VIP organization: it has the highest plan at EUR 0 and never pays. Name an organization that can pay$([ "$MODE" = test ] || echo ', or type ALL_ORGANIZATIONS')."; exit 1;; esac
    done
    if baked_live; then BAKED=live; else BAKED=none-or-test; fi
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
    plain_key "$WH" || { echo "STOP: the webhook signing secret contains a space or another character that does not belong to it"; exit 1; }
    # 0. the prices, then the customer portal in Stripe: a STOP here leaves the env file as it was
    prices
    find_price START 95 STRIPE_PRICE_COMPANY_PILOT; PRICE=$FOUND
    [ -n "$PRICE" ] || { echo "STOP: without the START price nothing can be sold. Nothing was changed on this server. Add the price in Stripe (EUR 95 a month, VAT excluded), then run this again."; exit 1; }
    find_price BUSINESS 495 STRIPE_PRICE_COMPANY_BUSINESS; BUSINESS=$FOUND
    find_price PREMIUM 995 STRIPE_PRICE_COMPANY_PREMIUM; PREMIUM=$FOUND
    prod_lock "$ROOT" || { echo "STOP: another deploy or restart is still running. Nothing was changed on this server; run this again later."; exit 1; }
    portal
    echo "organizations that may pay: $PILOT"
    SAVED=1
    # 1. who may pay comes first: from here on, nobody else can ever see billing
    if [ "$EVERYONE" = 1 ]; then
      # Kept only while the sale is on: a moment saved while it was off would count organizations created since as new.
      [ "$(cur BILLING_PILOT_ORGANIZATION_IDS):$(cur PAYMENTS_ENABLED)" != ALL_ORGANIZATIONS:true ] || OPENED=$(cur BILLING_SALES_OPENED_AT)
      [ -n "$OPENED" ] && echo "BILLING_SALES_OPENED_AT: kept" || put BILLING_SALES_OPENED_AT "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    fi
    put BILLING_PILOT_ORGANIZATION_IDS "$PILOT"
    [ "$KEPT_SK" = 1 ] && echo "STRIPE_SECRET_KEY: kept" || put STRIPE_SECRET_KEY "$SK"
    if [ "$KEPT_PK" = 0 ]; then put STRIPE_PUBLISHABLE_KEY "$PK"; elif [ -n "$PK" ]; then echo "STRIPE_PUBLISHABLE_KEY: kept"; fi
    [ "$KEPT_WH" = 1 ] && echo "STRIPE_WEBHOOK_SECRET: kept" || put STRIPE_WEBHOOK_SECRET "$WH"
    put_optional STRIPE_PRICE_COMPANY_PILOT "$PRICE"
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

restart || case "$MODE" in
  test|live) restart_failed " (at its questions Enter keeps the saved values), or undo: sh $BIN/lm-stripe-arm.sh restore $SNAP";;
  *) restart_failed "";;
esac
if [ "$MODE" != pilot-pass-off ]; then   # which changes nothing the schedule depends on
  RC=0; cron_sync || RC=$?
  cron_report "$RC"
  if [ "$MODE" != off ] && [ "$RC" != 0 ]; then
    echo "Billing $MODE is ON. NOT working yet: the repair of missed payment events. Tell the agent."; exit 1
  fi
fi
echo "billing $MODE: done. Nothing secret was printed. Tell the agent: 'Stripe $MODE armed'."
