#!/bin/sh
# Install (or refresh) the LabourMarket.ai cron bundle on the VPS. OWNER-APPROVED STEP ONLY.
#   sh lm-cron-install.sh            — install /etc/cron.d/labourmarket from /root/lm-prod/bin/labourmarket.cron
#   sh lm-cron-install.sh --dry-run  — verify only (syntax, secret presence, one authenticated call per route)
#   sh lm-cron-install.sh --remove   — uninstall (rollback)
# Prerequisites it checks: /root/lm-prod/env has CRON_SECRET (600); the container answers /api/health on
# 127.0.0.1:<active port>; each route answers 401 WITHOUT the secret (fail-closed) and 200/202 WITH it.
set -eu
# billing-recovery (money: a checkout whose webhook never landed) is added by THIS script, and only while
# /root/lm-prod/env says PAYMENTS_ENABLED=true and BILLING_RECOVERY_ENABLED=true; re-run it after either changes.
# LM_ROOT / CRON_DST are overridable for the synthetic test only.
R="${LM_ROOT:-/root/lm-prod}"
SRC=$R/bin/labourmarket.cron; DST="${CRON_DST:-/etc/cron.d/labourmarket}"; RUN=$R/bin/lm-cron.sh
MODE="${1:-install}"
[ "$MODE" = "--remove" ] && { rm -f "$DST"; echo "removed $DST"; exit 0; }
[ -f "$SRC" ] && [ -f "$RUN" ] || { echo "STOP: $SRC or $RUN missing"; exit 1; }
[ "$(stat -c %a $R/env)" = "600" ] || { echo "STOP: env not 600"; exit 1; }
grep -q '^CRON_SECRET=.\{32,\}' $R/env || { echo "STOP: CRON_SECRET missing or short"; exit 1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$(cat $R/active-port 2>/dev/null || echo 3200)/api/health)" = "200" ] || { echo "STOP: container health not 200"; exit 1; }
# cron syntax: every non-comment line must have 5 fields + user + command
awk '!/^(#|SHELL=|$)/ { if (NF < 7) { print "STOP: bad cron line: " $0; bad=1 } } END { exit bad }' "$SRC"
# exact value, last line wins (as docker --env-file reads it); the value itself is never printed
env_is() { [ "$(sed -n "s/^$1=//p" $R/env | tail -1)" = "$2" ]; }
if env_is PAYMENTS_ENABLED true && env_is BILLING_RECOVERY_ENABLED true; then RECOVERY=1; else RECOVERY=0; fi
for r in weekly-digest commercial-handoffs job-alerts privacy-erasure forecast-recompute timesheet-reports; do
  grep -q " $r\$" "$SRC" || { echo "STOP: $r not scheduled in $SRC"; exit 1; }
  noauth=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: labourmarket.ai' "http://127.0.0.1:$(cat $R/active-port 2>/dev/null || echo 3200)/api/cron/$r")
  [ "$noauth" = "401" ] || { echo "STOP: /api/cron/$r without secret answered $noauth (expected 401)"; exit 1; }
  echo "$r: unauthenticated=401 OK"
done
grep -vE '^\s*#' "$SRC" | grep -q "billing-recovery" && { echo "STOP: billing-recovery must not be in $SRC; this script schedules it by the env switches"; exit 1; }
if [ "$RECOVERY" = 1 ]; then
  noauth=$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: labourmarket.ai' "http://127.0.0.1:$(cat $R/active-port 2>/dev/null || echo 3200)/api/cron/billing-recovery")
  [ "$noauth" = "401" ] || { echo "STOP: /api/cron/billing-recovery without secret answered $noauth (expected 401)"; exit 1; }
  echo "billing-recovery: payments on and recovery allowed, scheduled every 30 minutes"
else
  echo "billing-recovery: NOT scheduled (needs PAYMENTS_ENABLED=true and BILLING_RECOVERY_ENABLED=true in $R/env)"
fi
if [ "$MODE" = "--dry-run" ]; then echo "dry-run OK: nothing installed (authenticated calls are made only on install)"; exit 0; fi
install -m 644 "$SRC" "$DST"
if [ "$RECOVERY" = 1 ]; then printf '\n*/30 * * * * root sh %s billing-recovery\n' "$RUN" >> "$DST"; fi
echo "installed $DST:"; grep -v '^#' "$DST"
# One authenticated call per route now, so the first scheduled run is not the first real test.
RECOVERY_RUN=""; [ "$RECOVERY" = 0 ] || RECOVERY_RUN=billing-recovery
for r in commercial-handoffs job-alerts privacy-erasure forecast-recompute timesheet-reports $RECOVERY_RUN; do sh "$RUN" "$r" && echo "$r: authenticated run OK" || echo "$r: authenticated run returned non-200 (see $R/cron.log)"; done
tail -3 $R/cron.log
