#!/bin/bash
# Real test of variant B on a throw-away CI machine: real users, real systemd units, the real receiver, invented
# secrets and invented backups. It refuses to run anywhere else, so it can never touch the VPS.
#   sudo env GITHUB_ACTIONS="$GITHUB_ACTIONS" bash ops/vps/lm-watch-sandbox.test.sh      (GitHub Actions only)
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "REFUSED: runs only on a throw-away CI machine"; exit 2; }
[ "$(id -u)" = "0" ] || { echo "REFUSED: needs root on the CI machine"; exit 2; }
[ ! -e /root/lm-prod ] || { echo "REFUSED: /root/lm-prod exists here"; exit 2; }
FAILS=0; N=0
ok() { N=$((N + 1)); if [ "$2" = "$3" ]; then echo "ok $N $1"; else echo "FAIL $N $1: got '$2', wanted '$3'"; FAILS=$((FAILS + 1)); fi; }

D=/root/lm-prod; BK=$D/backups; S=/var/lib/lm-watch; Q=/var/lib/lm-seo; OPT=/opt/lm-watch
mkdir -p $D/bin; chmod 700 /root $D
umask 077
echo "invented env secret" > $D/env; echo "invented key" > $D/backup.age.key
PL=/var/lib/planted-docker/containers/x; mkdir -p $PL /opt/planted /srv/planted /var/spool/planted
for f in $PL/config.v2.json /opt/planted/secret /srv/planted/secret /var/spool/planted/secret /etc/planted-secret; do echo "invented secret" > "$f"; chmod 600 "$f"; done
# World-readable, as another app's careless .env might be: file permissions can't stop these, only the view can.
install -d -m 755 /backup
chmod 755 /opt/planted /srv/planted /var/spool/planted
for f in /opt/planted/.env /srv/planted/.env /var/spool/planted/.env /backup/planted.env; do echo "invented secret" > "$f"; chmod 644 "$f"; done
# The real Docker path too: this is where a container's environment normally sits in clear text.
RD=/var/lib/docker/containers/lm-test; mkdir -p $RD; echo "invented secret" > $RD/config.v2.json; chmod 600 $RD/config.v2.json
umask 022
install -m 700 "$HERE/lm-deploy-receive.sh" $D/bin/lm-deploy-receive.sh

# Stores one invented backup through the real receiver.
store() { # name
  printf 'age-encryption.org/v1 invented %s %s\n' "$1" "$RANDOM" > /tmp/in
  SSH_ORIGINAL_COMMAND="backup $1 $(sha256sum /tmp/in | cut -d' ' -f1)" sh $D/bin/lm-deploy-receive.sh < /tmp/in 2>&1 | tail -n 1
}
mode() { stat -c '%a %U %G' "$1"; }
st() { date -u +%Y%m%dT%H%M%SZ; }

echo "== the receiver with no group lmwatch: exactly as today"
A=$(st)
ok "stores" "$(store lm-db-$A.dump.age)" "BACKUP_OK lm-db-$A.dump.age"
ok "folder 700" "$(mode $BK)" "700 root root"
ok "file 600" "$(mode $BK/lm-db-$A.dump.age)" "600 root root"
rm -f $BK/*

echo "== users"
groupadd -r lmwatch; useradd -r -g lmwatch -d /nonexistent -M -s /usr/sbin/nologin lmwatch
groupadd -r lmseo; useradd -r -g lmseo -d /nonexistent -M -s /usr/sbin/nologin lmseo
ok "lmwatch is in one group" "$(id -nG lmwatch)" "lmwatch"
ok "lmseo is not in lmwatch" "$(id -nG lmseo)" "lmseo"

echo "== installer state handoff and reinstallation"
# Exercise only the two installed-file helpers against synthetic state.
source <(sed -n '/^prepare_watch_state() {/,/^}/p; /^write_watch_address() {/,/^}/p' "$HERE/install-backup-watchdog.sh")
fixture=$(mktemp -d)
chmod 711 "$fixture"
sentinel="$fixture/outside-state"
printf 'unrelated file\n' > "$sentinel"
chmod 600 "$sentinel"
before_sentinel="$(mode "$sentinel") $(sha256sum "$sentinel")"
for account in lmwatch lmseo; do
  dir="$fixture/$account"
  install -d -m 700 "$dir"
  printf 'invented credential\n' > "$dir/env"
  ok "$account initial handoff" "$(prepare_watch_state "$dir" "$account"; echo $?)" 0
  ok "$account environment permissions" "$(mode "$dir/env")" "600 $account $account"
  ok "$account state permissions" "$(mode "$dir")" "700 $account $account"
  ok "$account repeat handoff" "$(prepare_watch_state "$dir" "$account"; echo $?)" 0

  runuser -u "$account" -- ln -s "$sentinel" "$dir/backup-watchdog.conf"
  ok "$account atomic address installation" "$(write_watch_address "$dir" "$account" nobody@example.invalid; echo $?)" 0
  ok "$account config is a plain private file" "$([ ! -L "$dir/backup-watchdog.conf" ] && mode "$dir/backup-watchdog.conf")" "600 $account $account"
  ok "$account config content" "$(cat "$dir/backup-watchdog.conf")" "ALERT_TO=nobody@example.invalid"
  runuser -u "$account" -- mv "$dir/env" "$dir/saved-env"
  runuser -u "$account" -- ln -s "$sentinel" "$dir/env"
  ok "$account refuses a linked credential on reinstall" "$(prepare_watch_state "$dir" "$account"; echo $?)" 1
  ok "$account preserves the unrelated file" "$(mode "$sentinel") $(sha256sum "$sentinel")" "$before_sentinel"
done
rm -rf -- "$fixture"

echo "== the receiver with the group"
chmod g+s $BK
A=$(st)
ok "stores the database" "$(store lm-db-$A.dump.age)" "BACKUP_OK lm-db-$A.dump.age"
ok "stores the files" "$(store lm-files-$A.tar.age)" "BACKUP_OK lm-files-$A.tar.age"
ok "folder 750, setgid cleared" "$(mode $BK)" "750 root lmwatch"
ok "file 640" "$(mode $BK/lm-db-$A.dump.age)" "640 root lmwatch"
ok "record 640" "$(mode $BK/verified.log)" "640 root lmwatch"
ok "the key is untouched" "$(mode $D/backup.age.key)" "600 root root"
ok "env is untouched" "$(mode $D/env)" "600 root root"

echo "== the receiver never follows a planted link"
cp -p $BK/verified.log /tmp/rec; rm $BK/verified.log; ln -s $D/env $BK/verified.log
B=$(st | sed 's/Z$/1Z/')
ok "link as the record: still stores" "$(store lm-db-$B.dump.age)" "BACKUP_OK lm-db-$B.dump.age"
ok "env mode not changed through the link" "$(mode $D/env)" "600 root root"
ok "env content not changed through the link" "$(cat $D/env)" "invented env secret"
rm $BK/verified.log $BK/lm-db-$B.dump.age; cp -p /tmp/rec $BK/verified.log
C=$(st | sed 's/Z$/2Z/')
ln -s $D/backup.age.key $BK/lm-db-$C.dump.age
# A stored name is never replaced (2026-12-08): a link planted at the target name is refused, not replaced.
KEYSUM=$(sha256sum $D/backup.age.key | cut -d' ' -f1); RECS=$(wc -l < $BK/verified.log)
printf 'age-encryption.org/v1 invented %s\n' "lm-db-$C.dump.age" > /tmp/in
SSH_ORIGINAL_COMMAND="backup lm-db-$C.dump.age $(sha256sum /tmp/in | cut -d' ' -f1)" sh $D/bin/lm-deploy-receive.sh < /tmp/in > /tmp/out 2>&1; rc=$?
ok "link as the target name: refused" "$(tail -n 1 /tmp/out)" "BACKUP_FAIL exists: a stored backup is never replaced"
ok "link as the target name: non-zero exit" "$([ "$rc" -ne 0 ] && echo nonzero)" nonzero
ok "the planted link is still the same link" "$(readlink $BK/lm-db-$C.dump.age)" "$D/backup.age.key"
ok "the key not changed through the link" "$(mode $D/backup.age.key) $(sha256sum $D/backup.age.key | cut -d' ' -f1)" "600 root root $KEYSUM"
ok "nothing stored, nothing recorded, no partial, no lock left" "$(grep -c "lm-db-$C" $BK/verified.log) $(wc -l < $BK/verified.log) $(ls -1A $BK | grep -c -e '\.part$' -e '^\.receive\.lock')" "0 $RECS 0"
rm $BK/lm-db-$C.dump.age
mv $BK /tmp/bk-real; ln -s /tmp/bk-real $BK
ok "the folder itself a link: refused" "$(store lm-db-$C.dump.age)" "BACKUP_FAIL the folder is a link"
rm $BK; mv /tmp/bk-real $BK

echo "== units"
install -d -m 755 $OPT
for f in lm-backup-watchdog.sh lm-seo-watch.sh; do install -m 755 "$HERE/$f" $OPT/$f; done
for f in lm-backup-watchdog.service lm-backup-watchdog.timer lm-seo-watch.service lm-seo-watch.timer; do install -m 644 "$HERE/$f" /etc/systemd/system/$f; done
install -d -m 700 -o lmwatch -g lmwatch $S $S/backups
install -d -m 700 -o lmseo -g lmseo $Q
systemctl daemon-reload
for f in lm-backup-watchdog.service lm-backup-watchdog.timer lm-seo-watch.service lm-seo-watch.timer; do
  ok "systemd-analyze verify $f" "$(systemd-analyze verify /etc/systemd/system/$f 2>&1 | grep -c "$f")" 0
done
ok "no unit opens a file in a service user's folder" "$(grep -cE '^Standard(Output|Error)=(append|file|truncate):' /etc/systemd/system/lm-backup-watchdog.service /etc/systemd/system/lm-seo-watch.service | awk -F: '{s+=$2} END {print s}')" 0
ok "unit has no test flags" "$(grep -cE 'mail-file|skip-access-check|--now' /etc/systemd/system/lm-backup-watchdog.service /etc/systemd/system/lm-seo-watch.service | awk -F: '{s+=$2} END {print s}')" 0

# The same unit with another ExecStart: the sandbox stays exactly as shipped.
with() { # service, command
  mkdir -p "/etc/systemd/system/$1.d"
  printf '[Service]\nExecStart=\nExecStart=%s\n' "$2" > "/etc/systemd/system/$1.d/t.conf"
  systemctl daemon-reload; systemctl reset-failed "$1" 2>/dev/null
  systemctl start "$1"; echo $?
}
clean() { rm -rf "/etc/systemd/system/$1.d"; systemctl daemon-reload; }

echo "== a service user can't reach root through its log"
# systemd must not open anything in these folders as root: both users own their folder and could plant a link.
umask 077; echo "original" > /etc/planted-target; umask 022; chmod 600 /etc/planted-target
for pair in "lm-seo-watch.service lmseo $Q/seo-watch.log" "lm-backup-watchdog.service lmwatch $S/backup-watchdog.log"; do
  set -- $pair
  rm -f "$3"; runuser -u "$2" -- ln -s /etc/planted-target "$3"
  with "$1" "/bin/sh -c 'echo planted-through-the-link'" >/dev/null
  ok "$2: a link as its log doesn't write as root" "$(cat /etc/planted-target)" "original"
  ok "$2: the link target keeps owner and mode" "$(mode /etc/planted-target)" "600 root root"
  echo original > /etc/planted-target; rm -f "$3"; clean "$1"
done

cat > $OPT/probe.sh <<'PROBE'
#!/bin/sh
# One line per path: name=read or name=refused. Writes too.
r() { if cat "$1" >/dev/null 2>&1; then echo "$1=read"; else echo "$1=refused"; fi; }
for p in "$@"; do r "$p"; done
ls /var/lib/planted-docker >/dev/null 2>&1 && echo "ls-docker=listed" || echo "ls-docker=refused"
( : >> "$ROOTDIR/backups/verified.log" ) 2>/dev/null && echo "write-record=written" || echo "write-record=refused"
touch "$ROOTDIR/backups/planted" 2>/dev/null && echo "new-file=written" || echo "new-file=refused"
rm "$ROOTDIR/backups/verified.log" 2>/dev/null && echo "delete=done" || echo "delete=refused"
echo "uid=$(id -u) groups=$(id -nG)"
echo "caps=$(grep -E '^CapEff' /proc/self/status | awk '{print $2}')"
ls /proc | grep -cE '^[0-9]+$' | sed 's/^/procs=/'
curl -s --max-time 4 -o /dev/null http://127.0.0.1:18765/ && echo "localhost=reached" || echo "localhost=blocked"
curl -s --max-time 4 -o /dev/null http://169.254.169.254/ && echo "metadata=reached" || echo "metadata=blocked"
for t in $(cat /opt/lm-watch/probe.targets); do curl -s --max-time 4 -o /dev/null "http://$t/" && echo "net:$t=reached" || echo "net:$t=blocked"; done
getent hosts github.com >/dev/null && echo "dns=works" || echo "dns=failed"
curl -s --max-time 15 -o /dev/null https://api.github.com/zen && echo "tls=works" || echo "tls=failed"
curl -s --max-time 15 --ssl-reqd smtps://smtp.gmail.com:465 >/dev/null 2>&1; rc=$?
case "$rc" in 6|7|28) echo "smtps=unreachable:$rc";; *) echo "smtps=reachable";; esac
PROBE
chmod 755 $OPT/probe.sh
PATHS="$D/env $D/backup.age.key $PL/config.v2.json /opt/planted/secret /srv/planted/secret /var/spool/planted/secret /opt/planted/.env /srv/planted/.env /backup/planted.env /etc/planted-secret /etc/shadow $RD/config.v2.json"
python3 -m http.server --bind 127.0.0.1 18765 >/dev/null 2>&1 &
HTTP=$!
# Private addresses on this machine, and a real container on a real Docker bridge: the way round a port published
# only on 127.0.0.1, and round nginx and Cloudflare.
ip link add lmtest0 type dummy; ip link set lmtest0 up; sysctl -qw net.ipv6.conf.lmtest0.disable_ipv6=0
LISTENERS=""
for a in 10.99.0.1 172.20.99.1 192.168.99.1; do
  ip addr add "$a/32" dev lmtest0
  python3 -m http.server --bind "$a" 18766 >/dev/null 2>&1 &
  LISTENERS="$LISTENERS $!"
done
ip -6 addr add fd00:99::1/128 dev lmtest0 nodad
python3 -m http.server --bind fd00:99::1 18766 >/dev/null 2>&1 &
LISTENERS="$LISTENERS $!"
docker run -d --name lm-test-app --expose 3000 busybox:1.36 httpd -f -p 3000 >/dev/null
APP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' lm-test-app)
TARGETS="10.99.0.1:18766 172.20.99.1:18766 192.168.99.1:18766 [fd00:99::1]:18766 $APP:3000"
echo "$TARGETS" > $OPT/probe.targets; chmod 644 $OPT/probe.targets
sleep 2
ok "the local test server answers from outside the unit" "$(curl -s --max-time 4 -o /dev/null -w '%{http_code}' http://127.0.0.1:18765/)" 200
for t in $TARGETS; do ok "$t answers from outside the unit" "$(curl -s --max-time 4 -o /dev/null http://$t/ && echo reached)" reached; done
net() { # output file
  ok "local app routes are blocked" "$(grep -c '^localhost=blocked' "$1")" 1
  ok "cloud metadata is blocked" "$(grep -c '^metadata=blocked' "$1")" 1
  for t in $TARGETS; do ok "private address $t is blocked" "$(grep -cF "net:$t=blocked" "$1")" 1; done
  ok "DNS still works" "$(grep -c '^dns=works' "$1")" 1
  ok "TLS to the internet still works" "$(grep -c '^tls=works' "$1")" 1
  ok "an SMTPS server is still reachable" "$(grep -c '^smtps=reachable' "$1")" 1
  ok "known limit, for the owner's check: a world-readable file outside the hidden folders is readable" "$(grep -c '^/var/spool/planted/.env=read' "$1")" 1
}
echo "== inside the watchdog's unit"
ok "probe ran" "$(with lm-backup-watchdog.service "/bin/sh -c 'ROOTDIR=$S exec /bin/sh $OPT/probe.sh $PATHS $S/backups/lm-db-$A.dump.age $S/backups/verified.log /proc/1/environ /var/spool/planted/.env > $S/probe.out 2>&1'")" 0
cat $S/probe.out
net $S/probe.out
for p in $PATHS /proc/1/environ; do ok "lmwatch can't read $p" "$(grep -c "^$p=refused" $S/probe.out)" 1; done
ok "lmwatch reads the encrypted backup" "$(grep -c "lm-db-$A.dump.age=read" $S/probe.out)" 1
ok "lmwatch reads the record" "$(grep -c "verified.log=read" $S/probe.out)" 1
ok "can't list planted docker" "$(grep -c '^ls-docker=refused' $S/probe.out)" 1
ok "can't write the record" "$(grep -c '^write-record=refused' $S/probe.out)" 1
ok "can't add a file" "$(grep -c '^new-file=refused' $S/probe.out)" 1
ok "can't delete" "$(grep -c '^delete=refused' $S/probe.out)" 1
ok "no capabilities" "$(grep -c '^caps=0000000000000000' $S/probe.out)" 1
ok "not root, one group" "$(grep -c "groups=lmwatch\$" $S/probe.out)" 1
ok "sees only its own processes" "$(awk -F= '/^procs=/ {print ($2 <= 5)}' $S/probe.out)" 1
clean lm-backup-watchdog.service

echo "== inside the SEO watch's unit: no backups at all"
ok "probe ran" "$(with lm-seo-watch.service "/bin/sh -c 'ROOTDIR=$Q exec /bin/sh $OPT/probe.sh $PATHS $BK/lm-db-$A.dump.age $S/backups/lm-db-$A.dump.age $S/env /var/spool/planted/.env > $Q/probe.out 2>&1'")" 0
cat $Q/probe.out
net $Q/probe.out
for p in $PATHS $BK/lm-db-$A.dump.age $S/backups/lm-db-$A.dump.age $S/env; do ok "lmseo can't read $p" "$(grep -c "^$p=refused" $Q/probe.out)" 1; done
ok "no capabilities" "$(grep -c '^caps=0000000000000000' $Q/probe.out)" 1
clean lm-seo-watch.service

echo "== the real watchdog in its real unit"
logs() { journalctl --sync 2>/dev/null; journalctl -u "$1" -o cat --no-pager | grep 'Z status=' ; }
last() { logs lm-backup-watchdog.service | tail -n 1; }
now=$(date -u +%s); M=$S/mail; rm -f $S/backup-watchdog.state $S/backup-watchdog.lastrun $S/backup-watchdog.alive
run() { # extra arguments
  ok "unit ran" "$(with lm-backup-watchdog.service "/bin/sh $OPT/lm-backup-watchdog.sh --root $S --mail-file $M $*")" 0
}
subjects() { if [ -f $M ]; then grep -c '^Subject: .*Backup problem' $M; else echo 0; fi; }
run; ok "healthy pair: ok, with the access check on" "$(last | grep -c 'status=ok ')" 1
ok "no mail" "$(subjects)" 0

echo "== a backup that never starts: only the clock changes, no file arrives"
run --now $((now + 25 * 3600)); ok "25 h: still ok" "$(last | grep -c 'status=ok ')" 1
run --now $((now + 27 * 3600)); ok "27 h with no new file: stale" "$(last | grep -c 'status=stale ')" 1
ok "one alert" "$(subjects)" 1
run --now $((now + 28 * 3600)); ok "28 h: still one alert" "$(subjects)" 1
rm -f $M $S/backup-watchdog.state $S/backup-watchdog.lastrun $S/backup-watchdog.alive

echo "== the timer fires with no new file"
mkdir -p /etc/systemd/system/lm-backup-watchdog.timer.d
printf '[Timer]\nOnCalendar=\nOnActiveSec=1s\nAccuracySec=1s\n' > /etc/systemd/system/lm-backup-watchdog.timer.d/t.conf
mkdir -p /etc/systemd/system/lm-backup-watchdog.service.d
printf '[Service]\nExecStart=\nExecStart=/bin/sh %s/lm-backup-watchdog.sh --root %s --mail-file %s --now %s\n' $OPT $S $M $((now + 27 * 3600)) > /etc/systemd/system/lm-backup-watchdog.service.d/t.conf
systemctl daemon-reload; before=$(logs lm-backup-watchdog.service | wc -l); systemctl start lm-backup-watchdog.timer
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do [ "$(logs lm-backup-watchdog.service | wc -l)" -gt "$before" ] && break; sleep 1; done
ok "the timer ran it, and it alerted" "$(last | grep -c 'status=stale ')" 1
ok "the timer's alert" "$(subjects)" 1
systemctl stop lm-backup-watchdog.timer; rm -rf /etc/systemd/system/lm-backup-watchdog.timer.d; clean lm-backup-watchdog.service
rm -f $M $S/backup-watchdog.state $S/backup-watchdog.lastrun $S/backup-watchdog.alive

echo "== alerts for wider access, through the real bind mount"
scenario() { # name, reason
  run; ok "$1: $2" "$(last | grep -c "status=$2 ")" 1; ok "$1: one alert" "$(subjects)" 1
  rm -f $M $S/backup-watchdog.state
}
F=$BK/lm-db-$A.dump.age
chmod 644 $F; scenario "file world-readable" mode_too_wide; chmod 640 $F
chmod 755 $BK; scenario "folder world-readable" mode_too_wide; chmod 750 $BK
chgrp root $F; scenario "file in another group" wrong_group; chgrp lmwatch $F
ln -s $D/env $BK/planted.link; scenario "planted symlink" symlink; rm $BK/planted.link
mkdir $BK/planted.dir; scenario "planted folder" unexpected_entry; rmdir $BK/planted.dir
if command -v setfacl >/dev/null; then
  setfacl -m u:lmseo:r $F; scenario "ACL on a file" acl_present; setfacl -b $F; chmod 640 $F
  setfacl -d -m u:lmseo:r $BK; scenario "default ACL on the folder" acl_present; setfacl -b $BK; chmod 750 $BK
else
  ok "setfacl is installed" missing present
fi
cp -p $F /tmp/keep; rm $F; scenario "file gone" missing_file; cp -p /tmp/keep $F
cp -p $F /tmp/keep; chmod 600 $F; chgrp root $F; scenario "file no longer readable" unreadable; cp -p /tmp/keep $F
chgrp root $BK; chmod 700 $BK; scenario "folder fell back to 700 root:root" unreadable; chgrp lmwatch $BK; chmod 750 $BK
chmod 600 $BK/verified.log; scenario "record no longer readable" unreadable; chmod 640 $BK/verified.log
: > $BK/lm-db-X.dump.age.part; chmod 600 $BK/lm-db-X.dump.age.part; touch -d '3 hours ago' $BK/lm-db-X.dump.age.part; scenario "transfer left behind" failed_transfer; rm $BK/lm-db-X.dump.age.part

echo "== a wrong account is reported, not trusted"
usermod -a -G adm lmwatch
run; ok "in group adm: access_too_wide" "$(last | grep -c 'status=access_too_wide ')" 1
rm -f $M $S/backup-watchdog.state; gpasswd -d lmwatch adm >/dev/null
usermod -a -G lmwatch lmseo
ok "lmseo in lmwatch: reported" "$(with lm-seo-watch.service "/bin/sh $OPT/lm-seo-watch.sh --root $Q --mail-file $Q/mail")" 0
ok "reported as access_too_wide" "$(logs lm-seo-watch.service | tail -n 1 | grep -c 'access_too_wide')" 1
gpasswd -d lmseo lmwatch >/dev/null; clean lm-seo-watch.service

echo "== rollback as in the runbook"
clean lm-backup-watchdog.service
systemctl disable --now lm-backup-watchdog.timer lm-seo-watch.timer 2>/dev/null
rm /etc/systemd/system/lm-seo-watch.* /etc/systemd/system/lm-backup-watchdog.*; systemctl daemon-reload
find $BK -maxdepth 1 -type f \( -name 'lm-db-*.dump.age' -o -name 'lm-files-*.tar.age' -o -name verified.log \) -exec chgrp -h root {} + -exec chmod 600 {} +
chgrp -h root $BK; chmod 700 $BK
ok "folder back to 700" "$(mode $BK)" "700 root root"
ok "file back to 600" "$(mode $F)" "600 root root"
userdel lmwatch; userdel lmseo; groupdel lmseo 2>/dev/null; groupdel lmwatch 2>/dev/null
D2=$(st | sed 's/Z$/9Z/')
ok "the receiver stores as before" "$(store lm-db-$D2.dump.age)" "BACKUP_OK lm-db-$D2.dump.age"
ok "and at 600" "$(mode $BK/lm-db-$D2.dump.age)" "600 root root"

kill $HTTP 2>/dev/null

echo "== the installer's real steps, pinned to this checkout, on a clean machine state"
# Exercise the refusal even once the checked-in installer carries approved pins.
unpinned=$(mktemp)
sed 's/^PIN=.*/PIN=UNSET/' "$HERE/install-backup-watchdog.sh" > "$unpinned"
ok "unpinned, it stops" "$(sh "$unpinned" a@example.test | head -1 | cut -c1-17)" "STOP: not pinned:"
rm -f -- "$unpinned"
rm -rf $S $Q $OPT
umask 077; mkdir -p $S $Q; chmod 700 $S $Q; echo "LM_SMTP_HOST=invalid.test" > $S/env; cp $S/env $Q/env; umask 022
printf '#!/bin/sh\necho old receiver\n' > $D/bin/lm-deploy-receive.sh; chmod 700 $D/bin/lm-deploy-receive.sh
# The real folder's shape: nothing recorded, old files at 600, an old database with no partner, several pairs.
find $BK -mindepth 1 -delete; chgrp root $BK; chmod 700 $BK
umask 077
OLDF="lm-db-20261101T000000Z.dump.age lm-db-20261102T000000Z.dump.age lm-files-20261102T000000Z.tar.age lm-db-20261103T000000Z.dump.age lm-files-20261103T000000Z.tar.age"
ARCH="archive-a-20261017T000000Z.jsonl.gz.age archive-a-20261017T000000Z.jsonl.gz.age.sha256 archive-b-20261017T000000Z.jsonl.gz.age archive-b-20261017T000000Z.jsonl.gz.age.sha256"
for f in $OLDF $ARCH; do printf 'age-encryption.org/v1 invented old\n' > "$BK/$f"; touch -d '2 days ago' "$BK/$f"; done
umask 022
X=/tmp/installer; rm -rf $X; mkdir -p $X/bin $X/src; cp "$HERE"/* $X/src/
sum() { sha256sum "$1" | cut -d' ' -f1; }
pinned() { # the seo unit's pin
  sed -e "s/^PIN=[0-9a-f]*$/PIN=testpin/" \
    -e "s/^RECEIVER_BEFORE=[0-9a-f]*$/RECEIVER_BEFORE=$OLDSUM/" \
    -e "s/^RECEIVER_AFTER=[0-9a-f]*$/RECEIVER_AFTER=$(sum "$HERE/lm-deploy-receive.sh")/" \
    -e "s/^WATCHDOG=[0-9a-f]*$/WATCHDOG=$(sum "$HERE/lm-backup-watchdog.sh")/" \
    -e "s/^WATCHDOG_TEST=[0-9a-f]*$/WATCHDOG_TEST=$(sum "$HERE/lm-backup-watchdog.test.sh")/" \
    -e "s/^SEO=[0-9a-f]*$/SEO=$(sum "$HERE/lm-seo-watch.sh")/" \
    -e "s/^WATCHDOG_UNIT=[0-9a-f]*$/WATCHDOG_UNIT=$(sum "$HERE/lm-backup-watchdog.service")/" \
    -e "s/^WATCHDOG_TIMER=[0-9a-f]*$/WATCHDOG_TIMER=$(sum "$HERE/lm-backup-watchdog.timer")/" \
    -e "s/^SEO_UNIT=[0-9a-f]*$/SEO_UNIT=$1/" \
    -e "s/^SEO_TIMER=[0-9a-f]*$/SEO_TIMER=$(sum "$HERE/lm-seo-watch.timer")/" \
    "$HERE/install-backup-watchdog.sh"
}
OLDSUM=$(sum $D/bin/lm-deploy-receive.sh)
pinned "$(sum "$HERE/lm-seo-watch.service")" > $X/install.sh
# Serves the pinned files from a copy of this checkout instead of the network; anything else is the real curl.
cat > $X/bin/curl <<STUB
#!/bin/sh
case "\$*" in *raw.githubusercontent.com*) ;; *) exec /usr/bin/curl "\$@";; esac
while [ \$# -gt 0 ]; do case "\$1" in -o) out="\$2"; shift 2;; --max-time) shift 2;; -*) shift;; *) url="\$1"; shift;; esac; done
cp "$X/src/\$(basename "\$url")" "\$out"
STUB
chmod 755 $X/bin/curl
PATH=$X/bin:$PATH command sh $X/install.sh a@example.test > $X/out 2>&1; rc=$?
cat $X/out | tail -n 25
ok "the installer finishes" "$rc" 0
[ "$rc" = 0 ] || exit 1 # Later checks require the accounts and units this creates.
ok "lmwatch: no login, one group" "$(id -nG lmwatch) $(getent passwd lmwatch | cut -d: -f7)" "lmwatch /usr/sbin/nologin"
ok "lmseo: no login, one group" "$(id -nG lmseo) $(getent passwd lmseo | cut -d: -f7)" "lmseo /usr/sbin/nologin"
ok "env handed to its user, 600" "$(mode $S/env)" "600 lmwatch lmwatch"
ok "receiver replaced" "$(sum $D/bin/lm-deploy-receive.sh)" "$(sum "$HERE/lm-deploy-receive.sh")"
ok "old receiver kept" "$(grep -c 'old receiver' $D/bin/lm-deploy-receive.sh.bak-variant-b)" 1
ok "folder 750" "$(mode $BK)" "750 root lmwatch"
ok "the network rule was proven inside the watchdog's unit" "$(grep -c 'lm-backup-watchdog.service: [1-9][0-9]* private addresses refused, DNS and TLS work' $X/out)" 1
ok "the network rule was proven inside the SEO unit" "$(grep -c 'lm-seo-watch.service: [1-9][0-9]* private addresses refused, DNS and TLS work' $X/out)" 1
ok "the proving drop-ins are gone" "$(ls /etc/systemd/system/lm-backup-watchdog.service.d /etc/systemd/system/lm-seo-watch.service.d 2>/dev/null | wc -l)" 0
ok "the proving script is gone" "$(find "$OPT" -name 'lm-net-check.*' | wc -l)" 0
ok "the watchdog's timer is on" "$(systemctl is-enabled lm-backup-watchdog.timer)" enabled
ok "the SEO timer is on" "$(systemctl is-enabled lm-seo-watch.timer)" enabled
ok "the first run reports no_record" "$(logs lm-backup-watchdog.service | tail -n 1 | grep -c 'status=no_record ')" 1
ok "the installer reports the initial mail failure" "$(grep -c 'alert could not be handed to the mail server' "$X/out")" 1
# A running install must be left alone, even if a persistent timer has just fired.
PATH=$X/bin:$PATH command sh $X/install.sh a@example.test > $X/busy 2>&1; rc=$?
ok "reinstall with active timers refuses before replacing units" "$rc" 1
ok "reinstall explains the refusal" "$(grep -c 'watch units are running or timers are enabled' "$X/busy")" 1
for timer in lm-backup-watchdog.timer lm-seo-watch.timer; do
  ok "refusing to reinstall preserves $timer" "$(systemctl is-active "$timer") $(systemctl is-enabled "$timer")" "active enabled"
done
# An enabled timer still matters when it is inactive: it can start on the next boot.
systemctl stop lm-backup-watchdog.timer lm-seo-watch.timer lm-backup-watchdog.service lm-seo-watch.service
PATH=$X/bin:$PATH command sh $X/install.sh a@example.test > $X/enabled 2>&1; rc=$?
ok "reinstall with enabled but inactive timers refuses" "$rc" 1
ok "enabled timer guard explains the refusal" "$(grep -c 'watch units are running or timers are enabled' "$X/enabled")" 1
for timer in lm-backup-watchdog.timer lm-seo-watch.timer; do
  ok "refusing to reinstall preserves inactive $timer" "$(systemctl is-active "$timer") $(systemctl is-enabled "$timer")" "inactive enabled"
done
quiesce() {
  systemctl disable --now lm-backup-watchdog.timer lm-seo-watch.timer
  systemctl stop lm-backup-watchdog.service lm-seo-watch.service
}
timers_off() {
  for timer in lm-backup-watchdog.timer lm-seo-watch.timer; do
    ok "$1: $timer stays off" "$(systemctl is-active "$timer") $(systemctl is-enabled "$timer")" "inactive disabled"
  done
}
quiesce

echo "== the real folder's shape, as installed"
ok "the installer says that is expected" "$(grep -c 'status=no_record. This is expected, not a fault' $X/out)" 1
ok "no record invented" "$(ls $BK/verified.log 2>/dev/null | wc -l)" 0
ok "old backup 640" "$(mode $BK/lm-db-20261102T000000Z.dump.age)" "640 root lmwatch"
ok "old database with no partner 640" "$(mode $BK/lm-db-20261101T000000Z.dump.age)" "640 root lmwatch"
ok "archive left at 600" "$(mode $BK/archive-a-20261017T000000Z.jsonl.gz.age)" "600 root root"
ok "archive checksum left at 600" "$(mode $BK/archive-a-20261017T000000Z.jsonl.gz.age.sha256)" "600 root root"
now=$(date -u +%s); rm -f $M $S/backup-watchdog.state $S/backup-watchdog.lastrun $S/backup-watchdog.alive
run; ok "still no_record, and nothing else" "$(last | grep -c 'status=no_record ')" 1
ok "one alert" "$(subjects)" 1
N2=$(st)
ok "first database through the new receiver" "$(store lm-db-$N2.dump.age)" "BACKUP_OK lm-db-$N2.dump.age"
run; ok "half a pair: still no_record" "$(last | grep -c 'status=no_record ')" 1
ok "first files through the new receiver" "$(store lm-files-$N2.tar.age)" "BACKUP_OK lm-files-$N2.tar.age"
ok "archive still there" "$(ls $BK/archive-* | wc -l)" 4
run; ok "the new pair: ok, old files and archives raise nothing" "$(last | grep -c 'status=ok ')" 1
ok "one recovery" "$(grep -c 'Backup recovered' $M)" 1
ok "no second problem" "$(subjects)" 1
for f in $OLDF; do chgrp root $BK/$f; chmod 600 $BK/$f; done
run; ok "old files still 600, folder 750, new files 640: ok" "$(last | grep -c 'status=ok ')" 1
ok "folder is 750 at that point" "$(mode $BK)" "750 root lmwatch"
ok "still no second problem" "$(subjects)" 1
run --now $((now + 27 * 3600)); ok "27 h later with no new file: stale" "$(last | grep -c 'status=stale ')" 1
clean lm-backup-watchdog.service

echo "== the installer again, and with the rule not enforced"
PATH=$X/bin:$PATH command sh $X/install.sh a@example.test > $X/out2 2>&1
ok "a quiescent reinstall succeeds" "$?" 0
quiesce

echo "== a failed or skipped probe cannot reuse a previous result"
runuser -u lmwatch -- sh -c 'printf "%s\n" refused dns-works tls-works > "$1/net-check.out"' sh "$S"
unit=lm-backup-watchdog.service
mkdir -p "/etc/systemd/system/$unit.d"
for fixture in failure skip; do
  if [ "$fixture" = failure ]; then
    printf '[Service]\nExecStartPre=/bin/false\n' > "/etc/systemd/system/$unit.d/test.conf"
    reason="network proof failed"
  else
    printf '[Unit]\nConditionPathExists=/opt/lm-watch/test-condition-absent\n' > "/etc/systemd/system/$unit.d/test.conf"
    reason="current network proof missing"
  fi
  systemctl daemon-reload
  PATH=$X/bin:$PATH command sh $X/install.sh a@example.test > "$X/$fixture" 2>&1; rc=$?
  ok "$fixture stops installation" "$rc" 1
  ok "$fixture is identified by the current probe" "$(grep -c "STOP: $unit: $reason" "$X/$fixture")" 1
  ok "$fixture removes its proving drop-in" "$(test ! -e "/etc/systemd/system/$unit.d/net-check.conf" && echo removed)" removed
  ok "$fixture removes its proving script" "$(find "$OPT" -name 'lm-net-check.*' | wc -l)" 0
  timers_off "$fixture"
done
rm "/etc/systemd/system/$unit.d/test.conf"
systemctl daemon-reload

sed -i '/^IPAddressDeny=/d' $X/src/lm-seo-watch.service
pinned "$(sum $X/src/lm-seo-watch.service)" > $X/install-neg.sh
PATH=$X/bin:$PATH command sh $X/install-neg.sh a@example.test > $X/out3 2>&1; rc=$?
ok "with the rule missing, the installer stops" "$(test "$rc" != 0 && echo stopped)" stopped
ok "and says so" "$(grep -c "STOP: lm-seo-watch.service: network proof failed" $X/out3)" 1
ok "the proving drop-in is gone after a stop" "$(ls /etc/systemd/system/lm-seo-watch.service.d 2>/dev/null | wc -l)" 0
timers_off "missing network rule"

kill $LISTENERS 2>/dev/null; docker rm -f lm-test-app >/dev/null 2>&1; ip link del lmtest0
rm -rf $RD /backup
echo "$N checks, $FAILS failed"
[ "$FAILS" = 0 ]
