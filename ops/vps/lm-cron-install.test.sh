#!/bin/sh
# Synthetic test of lm-cron-install.sh: temp LM root, temp cron file and a stub curl, so it never touches
# /etc/cron.d, the app or the network. Run from anywhere: sh lm-cron-install.test.sh
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
S="$HERE/lm-cron-install.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT INT TERM
R="$T/root"; mkdir -p "$R/bin" "$T/bin"
echo 3200 > "$R/active-port"
cp "$HERE/labourmarket.cron" "$R/bin/labourmarket.cron"
# The real runner writes under /root/lm-prod; this one only records which routes the installer called.
printf '#!/bin/sh\necho "$1" >> "%s/runs"\necho "$1 http=200" >> "%s/cron.log"\n' "$R" "$R" > "$R/bin/lm-cron.sh"
FAILS=0; N=0
check() { N=$((N + 1)); if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi; }
cat > "$T/bin/curl" <<'STUB'
#!/bin/sh
for a in "$@"; do U="$a"; done
case "$U" in
  */api/health) printf '%s' "${HEALTH:-200}";;
  */api/cron/billing-recovery) printf '%s' "${RECOVERY_NOAUTH:-401}";;
  */api/cron/*) printf 401;;
esac
STUB
chmod +x "$T/bin/curl"
export PATH="$T/bin:$PATH" LM_ROOT="$R" CRON_DST="$T/cron.d-labourmarket" RECOVERY_DST="$T/cron.d-recovery"
env_file() { { printf 'CRON_SECRET=%s\n' "$(printf 'x%.0s' $(seq 1 40))"; for l in "$@"; do echo "$l"; done; } > "$R/env"; chmod 600 "$R/env"; }
run() { : > "$R/runs"; sh "$S" "$@" > "$T/out" 2>&1; echo $?; }
recovery() { grep -c '^\*/30 \* \* \* \* root sh .*/bin/lm-cron.sh billing-recovery$' "$CRON_DST"; }
bundle() { for r in weekly-digest commercial-handoffs job-alerts privacy-erasure forecast-recompute timesheet-reports; do grep -q "lm-cron.sh $r\$" "$CRON_DST" || return 1; done; }

env_file PAYMENTS_ENABLED=true BILLING_RECOVERY_ENABLED=true
check "dry-run installs nothing" '[ "$(run --dry-run)" = 0 ] && [ ! -f "$CRON_DST" ] && [ ! -s "$R/runs" ]'
check "both switches on: the whole bundle plus exactly one recovery line" '[ "$(run)" = 0 ] && bundle && [ "$(recovery)" = 1 ]'
check "the installed file is 0644" '[ "$(stat -c %a "$CRON_DST")" = 644 ]'
check "both switches on: the sweep is called once at install" '[ "$(grep -c "^billing-recovery$" "$R/runs")" = 1 ]'
check "re-install does not add it twice" '[ "$(run)" = 0 ] && [ "$(recovery)" = 1 ]'
printf 'SHELL=/bin/sh
*/30 * * * * root sh /root/lm-prod/bin/lm-cron.sh billing-recovery
' > "$RECOVERY_DST"; cp "$RECOVERY_DST" "$T/own"
check "the owner's own recovery file: not scheduled twice, and that file is untouched" '[ "$(run)" = 0 ] && bundle && [ "$(recovery)" = 0 ] && grep -q "already scheduled by" "$T/out" && cmp -s "$RECOVERY_DST" "$T/own"'
check "--remove leaves the owner's own file and says so" '[ "$(run --remove)" = 0 ] && [ ! -f "$CRON_DST" ] && cmp -s "$RECOVERY_DST" "$T/own" && grep -q "left in place" "$T/out"'
sed 's/^\*/# */' "$T/own" > "$RECOVERY_DST"
check "a commented-out recovery file does not count as scheduled" '[ "$(run)" = 0 ] && [ "$(recovery)" = 1 ]'
rm -f "$RECOVERY_DST"
check "without that file the installer's own line is back, once" '[ "$(run)" = 0 ] && [ "$(recovery)" = 1 ]'
RECOVERY_NOAUTH=200; export RECOVERY_NOAUTH; cp "$CRON_DST" "$T/before"
check "STOP when the sweep answers without the secret; the installed file is unchanged" '[ "$(run)" = 1 ] && cmp -s "$CRON_DST" "$T/before"'
RECOVERY_NOAUTH=401
for pair in "PAYMENTS_ENABLED=false BILLING_RECOVERY_ENABLED=true" "PAYMENTS_ENABLED=true BILLING_RECOVERY_ENABLED=false" "PAYMENTS_ENABLED=true" "BILLING_RECOVERY_ENABLED=true" "" "PAYMENTS_ENABLED=true BILLING_RECOVERY_ENABLED=true PAYMENTS_ENABLED=false"; do
  # shellcheck disable=SC2086
  env_file $pair
  check "not both on ($pair): the bundle without recovery, and it says so" '[ "$(run)" = 0 ] && bundle && [ "$(recovery)" = 0 ] && ! grep -q billing-recovery "$R/runs" && grep -q "billing-recovery: NOT scheduled" "$T/out"'
done
env_file PAYMENTS_ENABLED=true BILLING_RECOVERY_ENABLED=true
echo '*/30 * * * * root sh /root/lm-prod/bin/lm-cron.sh billing-recovery' >> "$R/bin/labourmarket.cron"
check "STOP when the bundle itself carries an unconditional recovery line" '[ "$(run)" = 1 ] && grep -q "by the env switches" "$T/out"'
check "--remove uninstalls" '[ "$(run --remove)" = 0 ] && [ ! -f "$CRON_DST" ]'
check "the secret never reaches output or logs" '! grep -rq xxxxxxxxxxxxxxxx "$T/out" "$R/cron.log"'

echo "$((N - FAILS))/$N passed"
[ "$FAILS" = 0 ]
