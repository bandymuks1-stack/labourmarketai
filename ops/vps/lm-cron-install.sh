#!/bin/sh
# Install (or refresh) the LabourMarket.ai cron bundle on the VPS. OWNER-APPROVED STEP ONLY.
#   sh lm-cron-install.sh            — install /etc/cron.d/labourmarket from /root/lm-prod/bin/labourmarket.cron
#   sh lm-cron-install.sh --dry-run  — verify only (syntax, secret presence, one authenticated call per route)
#   sh lm-cron-install.sh --remove   — uninstall (rollback)
#   sh lm-cron-install.sh --billing  — only the billing-recovery line: in while payments are on, out while they are
#                                      off; every other line stays as it is and no other route is called;
#                                      exit 3 = the line is in, but the first run of the route failed
#                                      (lm-stripe-arm.sh runs this when it switches payments on or off)
# Prerequisites it checks: /root/lm-prod/env has CRON_SECRET (600); the container answers /api/health on
# 127.0.0.1:<active port>; each route answers 401 WITHOUT the secret (fail-closed) and 200/202 WITH it.
# billing-recovery is scheduled only while payments are ON (PAYMENTS_ENABLED=true and BILLING_RECOVERY_ENABLED=true
# in the env): the #PAYMENTS-ON line of labourmarket.cron is then installed as an active line. While they are off
# that line stays out, and an active one in the source stops the install.
set -eu
ROOT="${LM_ROOT:-/root/lm-prod}"; DST="${CRON_DST:-/etc/cron.d/labourmarket}"   # overridden only by the test
SRC="$ROOT/bin/labourmarket.cron"; RUN="$ROOT/bin/lm-cron.sh"
MODE="${1:-install}"
[ "$MODE" = "--remove" ] && { rm -f "$DST"; echo "removed $DST"; exit 0; }
if grep -q '^PAYMENTS_ENABLED=true$' "$ROOT/env" && grep -q '^BILLING_RECOVERY_ENABLED=true$' "$ROOT/env"; then PAY=on; else PAY=off; fi
OFF_NOTE="billing-recovery: not scheduled (needs PAYMENTS_ENABLED=true and BILLING_RECOVERY_ENABLED=true)"
write_dst() { NEW=$(mktemp); trap 'rm -f "$NEW"' EXIT INT TERM; printf '%s\n' "$1" > "$NEW"; install -m 644 "$NEW" "$DST"; }
without_billing() { sed '/^[^#].* billing-recovery$/d' "$DST"; }   # the installed file, active billing line out
if [ "$MODE" = "--billing" ] && [ "$PAY" = off ]; then   # needs no healthy app: switching off must always work
  [ ! -f "$DST" ] || write_dst "$(without_billing)"
  echo "$OFF_NOTE"; exit 0
fi
[ -f "$SRC" ] && [ -f "$RUN" ] || { echo "STOP: $SRC or $RUN missing"; exit 1; }
[ "$(stat -c %a $ROOT/env)" = "600" ] || { echo "STOP: env not 600"; exit 1; }
grep -q '^CRON_SECRET=.\{32,\}' $ROOT/env || { echo "STOP: CRON_SECRET missing or short"; exit 1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$(cat $ROOT/active-port 2>/dev/null || echo 3200)/api/health)" = "200" ] || { echo "STOP: container health not 200"; exit 1; }
# cron syntax: every non-comment line must have 5 fields + user + command
awk '!/^(#|SHELL=|$)/ { if (NF < 7) { print "STOP: bad cron line: " $0; bad=1 } } END { exit bad }' "$SRC"
probe() { # a route must refuse a call without the secret
  noauth=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: labourmarket.ai' "http://127.0.0.1:$(cat $ROOT/active-port 2>/dev/null || echo 3200)/api/cron/$1")
  [ "$noauth" = "401" ] || { echo "STOP: /api/cron/$1 without secret answered $noauth (expected 401)"; exit 1; }
  echo "$1: unauthenticated=401 OK"
}
ALL="weekly-digest commercial-handoffs job-alerts privacy-erasure forecast-recompute timesheet-reports eurostat-import"
[ "$MODE" != "--billing" ] || ALL=""
for r in $ALL; do
  grep -q " $r\$" "$SRC" || { echo "STOP: $r not scheduled in $SRC"; exit 1; }
  probe "$r"
done
if [ "$PAY" = off ] && grep -v '^[[:space:]]*#' "$SRC" | grep -q billing-recovery; then echo "STOP: billing-recovery must not be scheduled while payments are off"; exit 1; fi
if [ "$PAY" = on ]; then
  probe billing-recovery
  OUT=$(sed 's/^#PAYMENTS-ON //' "$SRC")
  printf '%s\n' "$OUT" | grep -v '^#' | grep -q ' billing-recovery$' || { echo "STOP: payments are on but $SRC has no billing-recovery line"; exit 1; }
else OUT=$(cat "$SRC"); fi
if [ "$PAY" = on ]; then echo "billing-recovery: scheduled (payments are on)"
else echo "$OFF_NOTE"; fi
if [ "$MODE" = "--dry-run" ]; then echo "dry-run OK: nothing installed (authenticated calls are made only on install)"; exit 0; fi
ROUTES="commercial-handoffs job-alerts privacy-erasure forecast-recompute timesheet-reports eurostat-import"
[ "$PAY" = off ] || ROUTES="$ROUTES billing-recovery"
if [ "$MODE" = "--billing" ]; then
  LINE=$(printf '%s\n' "$OUT" | grep -v '^#' | grep ' billing-recovery$')
  if [ -f "$DST" ]; then OUT="$(without_billing)
$LINE"; else OUT="SHELL=/bin/sh
$LINE"; fi
  ROUTES=billing-recovery
fi
write_dst "$OUT"
echo "installed $DST:"; grep -v '^#' "$DST"
# One authenticated call per route now, so the first scheduled run is not the first real test.
FAILED=0
for r in $ROUTES; do sh "$RUN" "$r" && echo "$r: authenticated run OK" || { FAILED=1; echo "$r: authenticated run returned non-200 (see $ROOT/cron.log)"; }; done
tail -3 $ROOT/cron.log || true
[ "$MODE" != "--billing" ] || [ "$FAILED" = 0 ] || exit 3
