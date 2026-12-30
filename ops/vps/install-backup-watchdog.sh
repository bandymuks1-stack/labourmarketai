#!/bin/sh
# Installs variant B on the VPS: users lmwatch and lmseo, the watchdog and SEO watch as systemd timers, group read
# on the encrypted backups, and the receiver's group-read lines. Run once as root, only after the owner's separate
# approval of the install:
#   sh install-backup-watchdog.sh <owner-approved alert address>
#
# The reviewed pins match the current receiver. Do not reinstall it or replace its backup.
# Merging this file does not run it. Installation still requires separate approval.
#
# Takes no secret. Before this runs, the owner creates /var/lib/lm-watch and /var/lib/lm-seo (root, 700) and puts the
# alerts-only credential (LM_SMTP_* lines, never the main mailbox's) in env in each. This hands them to their service users.
# The mail test is separate: test-backup-watchdog-mail.sh. The first check may send one mail: see step 8.
# Removal: VPS_PRODUCTION_RUNBOOK section 9.1.0b.
set -eu
umask 077
PIN=2e40f805e126700ef0201e3eb27dbb0951541ce2
RECEIVER_BEFORE=aed067b4146e11265db5b8f21f81bea971727bb14fc78f165a7b7f1962d61e43
RECEIVER_AFTER=aed067b4146e11265db5b8f21f81bea971727bb14fc78f165a7b7f1962d61e43
WATCHDOG=62c020f8adc1762d89fba02a8c5ee1ee85a4267023414fcc50116f84cd3d3edd
WATCHDOG_TEST=26a344803e28f83aaa7869398ce2417fd9ceeb4ae4e12a4c0f20b5d7dd996797
SEO=c86709fe9f4d0dc4dd449724d1ebae325dbc95934f3a88f5a7497c08ef5060ad
WATCHDOG_UNIT=b0d1a43009a2a8d09763976bd57cd85a0160b5f878d34367b3ea65893c7c736a
WATCHDOG_TIMER=742075cd239fc59258faab6ee49505c9117e6e943fa24c22e44980a409ea8dc5
SEO_UNIT=1a01a09489808b0f4cc367fa4fd7e98f023723c74dd418956832999eb2dadcf9
SEO_TIMER=c3b805f7705e417824b37c132153d5730e91b566d4b94ce406c2693cceec2d6b

stop() { echo "STOP: $1"; exit 1; }
prepare_watch_state() { # directory under root-owned /var/lib, service account
  dir=$1; account=$2
  uid=$(id -u "$account") || return 1
  gid=$(id -g "$account") || return 1
  [ "$uid" != 0 ] && [ ! -L "$dir" ] && [ -d "$dir" ] || return 1
  ownership=$(stat -c '%u:%g:%a' -- "$dir") || return 1
  case "$ownership" in
    0:0:700)
      # Only root can replace a directory entry during the initial handoff.
      [ ! -L "$dir/env" ] && [ -f "$dir/env" ] && [ -s "$dir/env" ] || return 1
      case "$(stat -c '%u:%g:%a:%h' -- "$dir/env")" in
        0:*:*:1)
          chmod 600 -- "$dir/env" && chown "$uid:$gid" -- "$dir/env" || return 1 ;;
        "$uid:$gid:600:1") ;; # A previous handoff stopped before transferring the directory.
        *) return 1 ;;
      esac
      chown "$uid:$gid" -- "$dir" || return 1 ;;
    "$uid:$gid:700") ;; # Reinstallation: all access inside is unprivileged.
    *) return 1 ;;
  esac
  runuser -u "$account" -- sh -ec '
    dir=$1
    [ ! -L "$dir/env" ] && [ -f "$dir/env" ] && [ -r "$dir/env" ] && [ -s "$dir/env" ] &&
      [ "$(stat -c "%u:%g:%a:%h" -- "$dir/env")" = "$(id -u):$(id -g):600:1" ] || exit 1
    if [ "$2" = lmwatch ]; then
      [ ! -L "$dir/backups" ] || exit 1
      [ -d "$dir/backups" ] || mkdir -m 700 -- "$dir/backups"
      [ "$(stat -c "%u:%g:%a" -- "$dir/backups")" = "$(id -u):$(id -g):700" ]
    fi
  ' sh "$dir" "$account"
}

write_watch_address() { # directory, service account, validated destination
  runuser -u "$2" -- sh -ec '
    umask 077
    tmp=$(mktemp -- "$1/.watch-address.XXXXXX")
    trap '\''rm -f -- "$tmp"'\'' EXIT
    printf "ALERT_TO=%s\n" "$2" > "$tmp"
    mv -fT -- "$tmp" "$1/backup-watchdog.conf"
  ' sh "$1" "$3"
}

TO="${1:-}"
[ "$PIN" != "UNSET" ] || stop "not pinned: installing needs the owner's separate approval and a reviewed PR that sets the pins"
[ "$(id -u)" = "0" ] || stop "run as root"
case "$TO" in ?*@?*.?*) ;; *) stop "usage: sh install-backup-watchdog.sh <owner-approved alert address>";; esac
case "$TO" in *[!A-Za-z0-9.@_+-]*) stop "the address has characters it should not have";; esac
systemctl --version >/dev/null 2>&1 || stop "this host has no systemd"

# Serialize installs and leave any running supervisor alone, including on retries.
exec 9>/run/lm-watch-install.lock
flock -n 9 || stop "another watch installer is running"
busy=$(systemctl list-units --plain --no-legend --state=active,activating,reloading,deactivating \
  lm-backup-watchdog.timer lm-seo-watch.timer lm-backup-watchdog.service lm-seo-watch.service) ||
  stop "cannot check whether watch units are running"
# A named list-unit-files query fails when the timers do not exist on a fresh host.
timer_files=$(systemctl list-unit-files --type=timer --no-legend --no-pager) ||
  stop "cannot check whether watch timers are enabled"
enabled=$(printf '%s\n' "$timer_files" | awk '
  ($1 == "lm-backup-watchdog.timer" || $1 == "lm-seo-watch.timer") &&
    ($2 == "enabled" || $2 == "enabled-runtime") { print $1 }')
[ -z "$busy$enabled" ] || stop "watch units are running or timers are enabled; leave them in place"

D=/root/lm-prod; BIN="$D/bin"; BK="$D/backups"; REC="$BK/verified.log"; OPT=/opt/lm-watch
RAW="https://raw.githubusercontent.com/bandymuks1-stack/labourmarketai/$PIN/ops/vps"
sha() { sha256sum "$1" | cut -d' ' -f1; }
[ ! -L "$BK" ] && [ -d "$BK" ] || stop "$BK is not a plain folder"
for d in /var/lib/lm-watch /var/lib/lm-seo; do
  [ ! -L "$d" ] && [ -d "$d" ] && [ ! -L "$d/env" ] && [ -f "$d/env" ] && [ -s "$d/env" ] ||
    stop "$d requires a plain directory and the owner's alerts-only credential"
done
if ls "$BK"/*.part >/dev/null 2>&1; then stop "a backup is arriving right now; try again in a few minutes"; fi
now_receiver=$(sha "$BIN/lm-deploy-receive.sh")
[ "$now_receiver" = "$RECEIVER_AFTER" ] || [ "$now_receiver" = "$RECEIVER_BEFORE" ] || stop "the installed receiver is neither the expected old version nor the new one"

echo "1. download pinned commit $PIN"
T=$(mktemp -d); TESTDIR=""
probe_dropin=""; probe_script=""
remove_probe_dropin() {
  if [ -n "$probe_dropin" ]; then
    rm -f -- "$probe_dropin"
    rmdir -- "${probe_dropin%/*}" 2>/dev/null || true
    systemctl daemon-reload
    probe_dropin=""
  fi
}
cleanup() {
  remove_probe_dropin
  if [ -n "$probe_script" ]; then rm -f -- "$probe_script"; fi
  rm -rf -- "$T"
  if [ -n "$TESTDIR" ]; then rm -rf -- "$TESTDIR"; fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM
get() { curl -fsS --max-time 60 -o "$T/$1" "$RAW/$1"; [ "$(sha "$T/$1")" = "$2" ] || stop "$1 does not match its pinned sha256"; echo "   $1 ok"; }
get lm-deploy-receive.sh "$RECEIVER_AFTER"
get lm-backup-watchdog.sh "$WATCHDOG"
get lm-backup-watchdog.test.sh "$WATCHDOG_TEST"
get lm-seo-watch.sh "$SEO"
get lm-backup-watchdog.service "$WATCHDOG_UNIT"
get lm-backup-watchdog.timer "$WATCHDOG_TIMER"
get lm-seo-watch.service "$SEO_UNIT"
get lm-seo-watch.timer "$SEO_TIMER"

echo "2. users with no login and no other group"
getent group lmwatch >/dev/null || groupadd -r lmwatch
id lmwatch >/dev/null 2>&1 || useradd -r -g lmwatch -G "" -d /nonexistent -M -s /usr/sbin/nologin lmwatch
getent group lmseo >/dev/null || groupadd -r lmseo
id lmseo >/dev/null 2>&1 || useradd -r -g lmseo -G "" -d /nonexistent -M -s /usr/sbin/nologin lmseo
[ "$(id -nG lmwatch)" = "lmwatch" ] && [ "$(id -nG lmseo)" = "lmseo" ] || stop "a service user is in another group"

echo "3. scripts and units, after the synthetic test as the new user"
TESTDIR=$(mktemp -d)
cp "$T/lm-backup-watchdog.sh" "$T/lm-backup-watchdog.test.sh" "$TESTDIR/"
chmod 755 "$TESTDIR" "$TESTDIR"/*
runuser -u lmwatch -- sh "$TESTDIR/lm-backup-watchdog.test.sh" > "$T/test.out" 2>&1 || { tail -5 "$T/test.out"; stop "the synthetic test failed; nothing installed"; }
tail -1 "$T/test.out"
prepare_watch_state /var/lib/lm-watch lmwatch || stop "unsafe watchdog directory or credential"
prepare_watch_state /var/lib/lm-seo lmseo || stop "unsafe SEO directory or credential"
install -d -m 755 -o root -g root "$OPT"
for f in lm-backup-watchdog.sh lm-backup-watchdog.test.sh lm-seo-watch.sh; do install -m 755 -o root -g root "$T/$f" "$OPT/$f"; done
for f in lm-backup-watchdog.service lm-backup-watchdog.timer lm-seo-watch.service lm-seo-watch.timer; do install -m 644 -o root -g root "$T/$f" "/etc/systemd/system/$f"; done

echo "4. receiver, old copy kept"
if [ "$now_receiver" != "$RECEIVER_AFTER" ] && [ "$now_receiver" = "$RECEIVER_BEFORE" ]; then
  mode=$(stat -c %a "$BIN/lm-deploy-receive.sh")
  [ -e "$BIN/lm-deploy-receive.sh.bak-variant-b" ] || cp -p "$BIN/lm-deploy-receive.sh" "$BIN/lm-deploy-receive.sh.bak-variant-b"
  cp "$T/lm-deploy-receive.sh" "$BIN/lm-deploy-receive.sh.new"; chmod "$mode" "$BIN/lm-deploy-receive.sh.new"; mv "$BIN/lm-deploy-receive.sh.new" "$BIN/lm-deploy-receive.sh"
fi

echo "5. group read: the folder, the backup files and the record only; never a link, no recursion"
chgrp -h lmwatch "$BK"; chmod u=rwx,g=rx,o=,g-s "$BK"
find "$BK" -maxdepth 1 -type f \( -name 'lm-db-*.dump.age' -o -name 'lm-files-*.tar.age' -o -name verified.log \) -exec chgrp -h lmwatch {} + -exec chmod 640 {} +

echo "6. the network rule on this host: what answers on a private address from here must be refused inside both units"
# Containers on their internal ports, and this host's private addresses on the ports open on them.
private_targets() {
  priv='^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)'
  if command -v docker >/dev/null 2>&1; then
    for c in $(docker ps -q 2>/dev/null); do
      ports=$(docker inspect -f '{{range $p, $_ := .Config.ExposedPorts}}{{$p}} {{end}}' "$c" 2>/dev/null | sed 's#/[a-z]*##g')
      for a in $(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$c" 2>/dev/null); do
        for p in $ports; do echo "$a:$p"; done
      done
    done
  fi
  addrs=$(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | grep -E "$priv" || true)
  ss -ltnH 2>/dev/null | awk '{print $4}' | while read -r l; do
    a=${l%:*}; p=${l##*:}
    case "$a" in
      0.0.0.0|\*) for h in $addrs; do echo "$h:$p"; done;;
      *) if printf '%s\n' "$a" | grep -qE "$priv"; then echo "$a:$p"; fi;;
    esac
  done
}
answering=""
for t in $(private_targets | sort -u | head -n 12); do
  peer=$(curl -s --noproxy '*' --max-time 3 -o /dev/null -w '%{remote_ip}' "http://$t/") || true
  [ -z "$peer" ] || answering="$answering $t"
done
[ -n "$answering" ] || stop "nothing answers on a private address here, so the network rule can't be proven; timers not started"
probe_script=$(mktemp "$OPT/lm-net-check.XXXXXX")
cat > "$probe_script" <<'CHECK'
#!/bin/sh
set -eu
proof=$1; shift
[ "$#" -gt 0 ] || exit 2
for t in "$@"; do
  rc=0; peer=$(curl -s --noproxy '*' --max-time 4 -o /dev/null -w '%{remote_ip}' "http://$t/") || rc=$?
  [ -z "$peer" ] || exit 2
  case "$rc" in 7|28) ;; *) exit 2;; esac
done
getent hosts github.com >/dev/null
curl -s --max-time 15 -o /dev/null https://api.github.com/zen
echo "$proof"
CHECK
chmod 755 "$probe_script"
prove_network() {
  unit=$1; shift
  proof="lm-net-check-$(cat /proc/sys/kernel/random/uuid)"
  mkdir -p "/etc/systemd/system/$unit.d"
  [ ! -e "/etc/systemd/system/$unit.d/net-check.conf" ] || stop "$unit: an existing network probe needs review"
  probe_dropin="/etc/systemd/system/$unit.d/net-check.conf"
  printf '[Service]\nExecStart=\nSuccessExitStatus=\nExecStart=/bin/sh %s %s' "$probe_script" "$proof" > "$probe_dropin"
  printf ' %s' "$@" >> "$probe_dropin"
  printf '\n' >> "$probe_dropin"
  systemctl daemon-reload
  probe_rc=0
  systemctl start "$unit" || probe_rc=$?
  remove_probe_dropin
  [ "$probe_rc" = 0 ] || stop "$unit: network proof failed; timers not started"
  journalctl --sync
  marker=$(journalctl -u "$unit" "MESSAGE=$proof" -n 1 -o cat --no-pager)
  [ "$marker" = "$proof" ] || stop "$unit: current network proof missing; timers not started"
  echo "   $unit: $# private addresses refused, DNS and TLS work"
}
# The arguments are numeric address:port pairs discovered above.
prove_network lm-backup-watchdog.service $answering
prove_network lm-seo-watch.service $answering
rm -f -- "$probe_script"; probe_script=""

echo "7. address"
write_watch_address /var/lib/lm-watch lmwatch "$TO" || stop "could not install the watchdog alert address"
write_watch_address /var/lib/lm-seo lmseo "$TO" || stop "could not install the SEO alert address"

echo "8. the real check through its unit: it must say ok or no_record before any timer starts"
journalctl --sync
cursor=$(journalctl -n 1 --show-cursor -o cat --no-pager | sed -n 's/^-- cursor: //p')
[ -n "$cursor" ] || stop "could not mark the journal before the watchdog check"
check_rc=0
systemctl start lm-backup-watchdog.service || check_rc=$?
journalctl --sync
line=$(journalctl -u lm-backup-watchdog.service --after-cursor="$cursor" -o cat --no-pager | grep 'Z status=' | tail -n 1)
if [ "$check_rc" != 0 ]; then
  # The documented mail failure exits 2 and is retried by the timer.
  [ "$(systemctl show lm-backup-watchdog.service -p Result --value)" = exit-code ] &&
    [ "$(systemctl show lm-backup-watchdog.service -p ExecMainStatus --value)" = 2 ] ||
    stop "the watchdog check did not run successfully; timers not started"
  case "$line" in *' mail=failed:'*|*' note=alive_failed'|*' note=gap') ;; *) stop "the watchdog check failed; timers not started";; esac
fi
case "$line" in
  *" status=ok "*) echo "   status=ok";;
  *" status=no_record "*)
    echo "   status=no_record. This is expected, not a fault: the receiver that was live until step 4 kept no record,"
    echo "   so nothing is verified until the first backup through the new one. It stays no_record until a whole pair"
    echo "   has arrived. Expect one alert mail now and one recovery mail then.";;
  *) stop "the check reported neither ok nor no_record; timers not started";;
esac
case "$line" in *" mail=failed"*) echo "   The alert could not be handed to the mail server. Fix that before relying on this: the mail test below shows it.";; esac

echo "9. timers"
systemctl enable --now lm-backup-watchdog.timer lm-seo-watch.timer
systemctl list-timers 'lm-*' --no-pager

cat <<EOF

DONE. Next: runuser -u lmwatch -- sh test-backup-watchdog-mail.sh <address> sends the two test mails; someone must see them arrive.
EOF
