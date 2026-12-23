#!/bin/sh
# Synthetic test of the backup retention in lm-deploy-receive.sh: its own temporary directory, invented files with
# fake sizes (truncate) and fake ages (touch -d), a simulated disk. It never touches /root/lm-prod, real backups,
# docker or the network. Run from anywhere: sh lm-deploy-receive.test.sh
#
# The receiver is run as written, with exactly two lines replaced in a temporary copy: its root folder, and its
# free-space reading (here: a fixed disk size minus the bytes in the test's backups folder).
set -u
umask 077
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT INT TERM
RSH=${RECEIVER_SHELL:-sh}  # the VPS runs it with /bin/sh (dash)
R="$T/root"; B="$R/backups"; DISK="$T/disk_mb"; OVR="$T/free_override"; RECV="$T/receive.sh"; FAILS=0; N=0
echo 100000 > "$DISK"

sed -e "s#^D=/root/lm-prod; #D=$R; #" \
  -e "s#^    free_mb() { df -Pm \"\$BK\" | awk 'NR==2{print \$4}'; }\$#    free_mb() { if [ -f $OVR ]; then cat $OVR; else echo \$(( \$(cat $DISK) - \$(find \"\$BK\" -type f -exec stat -c %s {} + 2>/dev/null | awk '{s+=\$1} END{print int(s/1048576)}') )); fi; }#" \
  "$HERE/lm-deploy-receive.sh" > "$RECV"

expect() { # name, actual, wanted
  N=$((N + 1))
  if [ "$2" = "$3" ]; then echo "ok $N $1"; else echo "FAIL $N $1: got '$2', wanted '$3'"; sed 's/^/    | /' "$T/out" 2>/dev/null | tail -n 15; FAILS=$((FAILS + 1)); fi
}
expect "the copy points at the test folder, once" "$(grep -c "^D=$R; " "$RECV")" 1
expect "the copy reads the simulated disk, once" "$(grep -c "cat $DISK" "$RECV")" 1
expect "nothing else in the copy differs" "$(diff "$HERE/lm-deploy-receive.sh" "$RECV" | grep -c '^[<>]')" 4

reset() { rm -rf "$R" "$OVR"; mkdir -p "$B"; chmod 700 "$B"; echo 100000 > "$DISK"; : > "$T/out"; }
utc() { date -u -d "$1" +%Y%m%dT%H%M%SZ; }  # a stamp relative to now, e.g. utc '+2 days'
OLD=4  # days: older than the receiver's 3-day guard, younger than its 14-day age limit
stamp() { printf '202611%02dT%02d0000Z' $((1 + $1 / 24)) $(($1 % 24)); }  # hour index -> a valid, ordered stamp
# A stored pair: stamp, days old, MB of the database file (the files bundle is 1 MB), "v" when recorded as verified.
pair() {
  for f in "lm-db-$1.dump.age" "lm-files-$1.tar.age"; do
    case "$f" in lm-db-*) truncate -s "$3M" "$B/$f";; *) truncate -s 1M "$B/$f";; esac
    touch -d "$2 days ago" "$B/$f"
    [ "${4:-}" = v ] && printf '%s %s %s %s\n' 1700000000 "$f" "$(stat -c %s "$B/$f")" 0000 >> "$B/verified.log"
  done
  return 0
}
# Stores one invented age file through the receiver. name [wrong-sha|not-age|other]. Prints the exit code.
store() {
  if [ "${2:-}" = not-age ]; then printf 'plain text, not age %s\n' "$1" > "$T/in"; else printf 'age-encryption.org/v1 synthetic %s\n' "$1" > "$T/in"; fi
  [ "${2:-}" = other ] && printf 'age-encryption.org/v1 OTHER bytes %s\n' "$1" > "$T/in"
  sum=$(sha256sum "$T/in" | cut -d' ' -f1); [ "${2:-}" = wrong-sha ] && sum=$(printf '%064d' 0)
  SSH_ORIGINAL_COMMAND="backup $1 $sum" $RSH "$RECV" < "$T/in" > "$T/out" 2>&1; echo $?
}
has() { [ -e "$B/$1" ] && echo yes || echo no; }
nsets() { ls -1 "$B" | sed -n 's/^lm-db-\(.*Z\)\.dump\.age$/\1/p; s/^lm-files-\(.*Z\)\.tar\.age$/\1/p' | sort -u | wc -l | tr -d ' '; }
parts() { ls -1a "$B" | grep -c '\.part$'; }
NEW=20261201T120000Z

echo "== empty folder"
reset; rm -rf "$B"
expect "first database: stored" "$(store lm-db-$NEW.dump.age)" 0
expect "first database: BACKUP_OK last" "$(tail -n 1 "$T/out")" "BACKUP_OK lm-db-$NEW.dump.age"
expect "first files: stored" "$(store lm-files-$NEW.tar.age)" 0
expect "one set, recorded twice" "$(nsets) $(wc -l < "$B/verified.log" | tr -d ' ')" "1 2"
expect "lock released" "$(has .receive.lock)" no

echo "== count cap: at most 20 sets"
reset; i=0; while [ $i -lt 25 ]; do pair "$(stamp $i)" $OLD 1 v; i=$((i + 1)); done
expect "25 sets + 1: stored" "$(store lm-db-$NEW.dump.age)" 0
expect "20 sets left" "$(nsets)" 20
expect "the 6 oldest are gone" "$(for i in 0 1 2 3 4 5; do has "lm-db-$(stamp $i).dump.age"; done | sort -u)" no
expect "the 19 newest old ones stay" "$(i=6; while [ $i -lt 25 ]; do has "lm-files-$(stamp $i).tar.age"; i=$((i + 1)); done | sort -u)" yes
expect "the new one stays" "$(has lm-db-$NEW.dump.age)" yes
expect "deletions are reported" "$(grep -c '^rotated ' "$T/out")" 12

echo "== age: older than 14 days goes, under the cap"
reset; for i in 0 1 2; do pair "$(stamp $i)" 20 1 v; done; for i in 3 4; do pair "$(stamp $i)" 1 1 v; done
expect "stored" "$(store lm-db-$NEW.dump.age)" 0
expect "3 old sets gone, 2 recent + new left" "$(nsets)" 3
expect "13 days old stays" "$(reset; pair "$(stamp 0)" 13 1 v; pair "$(stamp 1)" 1 1 v; store lm-db-$NEW.dump.age >/dev/null; has "lm-db-$(stamp 0).dump.age")" yes

echo "== the newest verified set is never deleted"
reset; for i in 0 1 2; do pair "$(stamp $i)" 30 1 v; done; pair "$(stamp 3)" 30 1
expect "backups stopped a month ago, a database arrives: stored" "$(store lm-db-$NEW.dump.age)" 0
expect "the newest verified pair stays" "$(has "lm-db-$(stamp 2).dump.age") $(has "lm-files-$(stamp 2).tar.age")" "yes yes"
expect "older verified and unverified old sets go" "$(has "lm-db-$(stamp 0).dump.age") $(has "lm-db-$(stamp 1).dump.age") $(has "lm-db-$(stamp 3).dump.age")" "no no no"
reset; for i in 0 1 2; do pair "$(stamp $i)" 30 1; done
expect "no verified.log at all: stored" "$(store lm-db-$NEW.dump.age)" 0
expect "no verified.log: the newest whole pair on disk stays" "$(has "lm-db-$(stamp 2).dump.age") $(has "lm-files-$(stamp 2).tar.age") $(nsets)" "yes yes 2"
reset; i=0; while [ $i -lt 25 ]; do pair "$(stamp $i)" $OLD 1 v; i=$((i + 1)); done
expect "a database of a new set: stored" "$(store lm-db-$NEW.dump.age)" 0
expect "then its files: stored" "$(store lm-files-$NEW.tar.age)" 0
expect "the set in progress is whole, 20 sets" "$(has lm-db-$NEW.dump.age) $(has lm-files-$NEW.tar.age) $(nsets)" "yes yes 20"

echo "== free space"
reset; for i in 0 1 2 3 4 5; do pair "$(stamp $i)" $OLD 9 v; done   # 6 sets of 10 MB: need = 2 x 10 + 4096 = 4116
echo $((4116 + 60 - 25)) > "$DISK"                                  # free 4091: three oldest sets must go
expect "short of space, pruning is enough: stored" "$(store lm-db-$NEW.dump.age)" 0
expect "exactly the 3 oldest pruned" "$(grep -c '^pruned for space .*lm-db-' "$T/out") $(has "lm-db-$(stamp 2).dump.age") $(has "lm-db-$(stamp 3).dump.age")" "3 no yes"
reset; for i in 0 1 2 3; do pair "$(stamp $i)" $OLD 9 v; done
echo $((4116 + 40 - 30)) > "$DISK"                                  # free 4086; even without the one prunable set: 4096
cp "$B/verified.log" "$T/v.before"
expect "not enough even after pruning: refused" "$(store lm-db-$NEW.dump.age)" 1
expect "refusal says why" "$(grep -c '^BACKUP_FAIL low disk: free_mb=4096 need_mb=4116' "$T/out")" 1
expect "refusal: no BACKUP_OK" "$(grep -c BACKUP_OK "$T/out")" 0
expect "refusal: nothing stored, no partial file" "$(has lm-db-$NEW.dump.age) $(parts)" "no 0"
expect "refusal: the 3 newest sets stay" "$(for i in 1 2 3; do has "lm-db-$(stamp $i).dump.age"; has "lm-files-$(stamp $i).tar.age"; done | sort -u)" yes
expect "refusal: nothing recorded" "$(cmp -s "$T/v.before" "$B/verified.log" && echo same)" same
expect "refusal: lock released" "$(has .receive.lock)" no
reset; pair "$(stamp 0)" 0 9 v; echo 100 > "$DISK"
expect "a disk that is simply full: refused, the only set kept" "$(store lm-db-$NEW.dump.age) $(has "lm-db-$(stamp 0).dump.age")" "1 yes"

echo "== the count cap and space pruning never touch a set that arrived in the last 3 days"
reset; i=0; while [ $i -lt 25 ]; do pair "$(stamp $i)" 1 1 v; i=$((i + 1)); done
expect "25 recent sets + 1: stored" "$(store lm-db-$NEW.dump.age)" 0
expect "none of them is capped" "$(nsets) $(grep -c '^rotated ' "$T/out")" "26 0"
reset; for i in 0 1 2 3 4 5; do pair "$(stamp $i)" 1 9 v; done; echo $((4116 + 60 - 25)) > "$DISK"
expect "short of space, every set recent: refused instead of pruned" "$(store lm-db-$NEW.dump.age) $(nsets) $(grep -c '^pruned' "$T/out")" "1 6 0"

echo "== future stamps"
reset; pair "$(stamp 0)" 1 1 v
F=$(utc '+2 days')
expect "2 days ahead: refused" "$(store lm-db-$F.dump.age)" 1
expect "2 days ahead: says so, nothing stored, nothing recorded" "$(grep -c 'BACKUP_FAIL stamp in the future' "$T/out") $(has lm-db-$F.dump.age) $(grep -c "$F" "$B/verified.log")" "1 no 0"
F=$(utc '+23 hours')
expect "23 h ahead (clock skew): stored" "$(store lm-db-$F.dump.age)" 0
expect "a date that does not exist: refused" "$(store lm-db-20261399T000000Z.dump.age; grep -c 'BACKUP_FAIL bad stamp' "$T/out")" "$(printf '1\n1')"
expect "a short stamp: refused" "$(store lm-db-2026T0Z.dump.age; grep -c 'BACKUP_FAIL bad stamp' "$T/out")" "$(printf '1\n1')"

echo "== a flood of 25 uploads cannot push out the last good set"
reset; for i in 0 1 2; do pair "$(stamp $i)" 2 9 v; done
GOOD="$(stamp 2)"
k=1; fut=0; ok=0
while [ $k -le 25 ]; do
  [ "$(store "lm-db-$(utc "+$((k + 1)) days").dump.age")" = 1 ] && fut=$((fut + 1))
  [ "$(store "lm-db-$(utc "+$k minutes").dump.age")" = 0 ] && ok=$((ok + 1))
  k=$((k + 1))
done
expect "25 future stamps refused, 25 near stamps stored" "$fut $ok" "25 25"
expect "the last good pair is still there" "$(has "lm-db-$GOOD.dump.age") $(has "lm-files-$GOOD.tar.age")" "yes yes"
expect "every real set is still there" "$(for i in 0 1 2; do has "lm-db-$(stamp $i).dump.age"; done | sort -u)" yes
expect "no set was deleted" "$(nsets)" 28

echo "== free space that cannot be read"
reset; pair "$(stamp 0)" $OLD 1 v; : > "$OVR"
expect "empty answer: refused" "$(store lm-db-$NEW.dump.age)" 1
expect "empty answer: says so, nothing stored, nothing deleted" "$(grep -c 'BACKUP_FAIL cannot read free space' "$T/out") $(has lm-db-$NEW.dump.age) $(nsets) $(parts)" "1 no 1 0"
echo 'n/a' > "$OVR"
expect "text instead of a number: refused" "$(store lm-db-$NEW.dump.age; grep -c 'BACKUP_FAIL cannot read free space' "$T/out")" "$(printf '1\n1')"
echo '-5' > "$OVR"
expect "a negative number: refused" "$(store lm-db-$NEW.dump.age; grep -c 'BACKUP_FAIL cannot read free space' "$T/out")" "$(printf '1\n1')"
expect "refused: lock released" "$(has .receive.lock)" no

echo "== a stored backup is never replaced"
reset; i=0; while [ $i -lt 25 ]; do pair "$(stamp $i)" $OLD 1 v; i=$((i + 1)); done
expect "the last good database: stored" "$(store lm-db-$NEW.dump.age)" 0
G="$B/lm-db-$NEW.dump.age"; touch -d '2 days ago' "$G"
sum0=$(sha256sum "$G" | cut -d' ' -f1); m0=$(stat -c %Y "$G"); v0=$(wc -l < "$B/verified.log"); n0=$(nsets)
expect "same name, other bytes (valid age header, matching sha256): refused" "$(store lm-db-$NEW.dump.age other)" 1
expect "refusal says why" "$(grep -c 'BACKUP_FAIL exists: a stored backup is never replaced' "$T/out")" 1
expect "the stored bytes and mtime are unchanged" "$(sha256sum "$G" | cut -d' ' -f1) $(stat -c %Y "$G")" "$sum0 $m0"
expect "nothing recorded, nothing pruned, no partial, lock released" "$(wc -l < "$B/verified.log") $(nsets) $(parts) $(has .receive.lock)" "$v0 $n0 0 no"
expect "same name, same bytes (a retry of a store that worked): BACKUP_OK" "$(store lm-db-$NEW.dump.age)" 0
expect "the retry says nothing was written" "$(grep -c 'already stored with this sha256; nothing written' "$T/out") $(tail -n 1 "$T/out")" "1 BACKUP_OK lm-db-$NEW.dump.age"
expect "the retry changes no byte, mtime or record" "$(sha256sum "$G" | cut -d' ' -f1) $(stat -c %Y "$G") $(wc -l < "$B/verified.log") $(nsets)" "$sum0 $m0 $v0 $n0"
expect "a wrong sha256 for a stored name: refused as exists" "$(store lm-db-$NEW.dump.age wrong-sha; grep -c 'BACKUP_FAIL exists' "$T/out")" "$(printf '1\n1')"
reset; mkdir -p "$T/outside"; printf 'keep me\n' > "$T/outside/t2"
ln -s "$T/outside/t2" "$B/lm-db-$NEW.dump.age" 2>/dev/null
if [ -L "$B/lm-db-$NEW.dump.age" ]; then
  expect "a link at the name: refused, the target untouched" "$(store lm-db-$NEW.dump.age) $(cat "$T/outside/t2")" "1 keep me"
else
  echo "skip: this system cannot make a symbolic link"
fi

echo "== partial uploads"
reset; pair "$(stamp 0)" 0 1 v
printf 'x' > "$B/lm-db-$(stamp 1).dump.age.part"; touch -d '3 hours ago' "$B/lm-db-$(stamp 1).dump.age.part"
printf 'x' > "$B/lm-files-$(stamp 2).tar.age.part"; touch -d '10 minutes ago' "$B/lm-files-$(stamp 2).tar.age.part"
printf 'x' > "$B/notes.part"; touch -d '3 hours ago' "$B/notes.part"
expect "stored" "$(store lm-db-$NEW.dump.age)" 0
expect "a partial left by a killed run (3 h) is removed" "$(has "lm-db-$(stamp 1).dump.age.part")" no
expect "a recent partial (10 min) is kept" "$(has "lm-files-$(stamp 2).tar.age.part")" yes
expect "a file with another name is never touched" "$(has notes.part)" yes
reset; i=0; while [ $i -lt 25 ]; do pair "$(stamp $i)" 0 1 v; i=$((i + 1)); done
expect "wrong sha256: refused" "$(store lm-db-$NEW.dump.age wrong-sha)" 1
expect "wrong sha256: says so, leaves no partial, nothing rotated" "$(grep -c 'BACKUP_FAIL sha256 mismatch' "$T/out") $(parts) $(nsets)" "1 0 25"
expect "not an age file: refused, nothing kept" "$(store lm-db-$NEW.dump.age not-age) $(has lm-db-$NEW.dump.age) $(parts) $(nsets)" "1 no 0 25"

echo "== one store at a time"
reset; pair "$(stamp 0)" 30 1 v; pair "$(stamp 1)" 30 1 v; mkdir "$B/.receive.lock"; echo other > "$B/.receive.lock/owner"
expect "another store in progress: refused" "$(store lm-db-$NEW.dump.age)" 1
expect "busy: says so, deletes nothing, leaves the other's lock" "$(grep -c 'BACKUP_FAIL busy' "$T/out") $(nsets) $(cat "$B/.receive.lock/owner")" "1 2 other"
touch -d '3 hours ago' "$B/.receive.lock"
expect "a lock left by a killed run (3 h): stored" "$(store lm-db-$NEW.dump.age)" 0
expect "stale lock removed, then released" "$(grep -c 'stale lock removed' "$T/out") $(has .receive.lock)" "1 no"

echo "== stale lock takeover is atomic and removes only its own renamed lock"
reset; pair "$(stamp 0)" 1 1 v
mkdir "$B/.receive.lock"; echo dead > "$B/.receive.lock/owner"; touch -d '3 hours ago' "$B/.receive.lock"
mkdir "$B/.receive.lock.stale.other"; echo other > "$B/.receive.lock.stale.other/owner"
expect "a dead store's lock (3 h): stored" "$(store lm-db-$NEW.dump.age)" 0
expect "taken over and released, nothing left aside" "$(grep -c 'stale lock removed' "$T/out") $(has .receive.lock) $(ls -1a "$B" | grep -c '^\.receive\.lock\.stale\.')" "1 no 1"
expect "someone else's renamed lock is never touched" "$(cat "$B/.receive.lock.stale.other/owner")" other

echo "== a store that hung past the takeover never removes the new owner's lock"
reset; pair "$(stamp 0)" 1 1 v
printf 'age-encryption.org/v1 synthetic A\n' > "$T/inA"; printf 'age-encryption.org/v1 synthetic B\n' > "$T/inB"
A="lm-db-20261201T130000Z.dump.age"; BN="lm-db-20261201T140000Z.dump.age"
( sleep 8; cat "$T/inA" ) | SSH_ORIGINAL_COMMAND="backup $A $(printf '%064d' 0)" $RSH "$RECV" > "$T/outA" 2>&1 &
PA=$!
w=0; while [ ! -s "$B/.receive.lock/owner" ] && [ $w -lt 40 ]; do sleep 0.25; w=$((w + 1)); done
TA=$(cat "$B/.receive.lock/owner" 2>/dev/null)
expect "store A holds the lock with its token" "$([ -n "$TA" ] && echo held)" held
touch -d '3 hours ago' "$B/.receive.lock"
( sleep 16; cat "$T/inB" ) | SSH_ORIGINAL_COMMAND="backup $BN $(sha256sum "$T/inB" | cut -d' ' -f1)" $RSH "$RECV" > "$T/outB" 2>&1 &
PB=$!
# Until B's own token is in the lock (during the takeover the lock is briefly absent or still holds A's token).
w=0; while { c=$(cat "$B/.receive.lock/owner" 2>/dev/null); [ -z "$c" ] || [ "$c" = "$TA" ]; } && [ $w -lt 60 ]; do sleep 0.25; w=$((w + 1)); done
TB=$(cat "$B/.receive.lock/owner" 2>/dev/null)
expect "store B took the stale lock over" "$([ -n "$TB" ] && [ "$TB" != "$TA" ] && echo taken)" taken
wait $PA
expect "store A then fails (wrong sha256)" "$(grep -c 'BACKUP_FAIL sha256 mismatch' "$T/outA")" 1
expect "and leaves B's lock in place" "$(cat "$B/.receive.lock/owner" 2>/dev/null)" "$TB"
wait $PB
expect "store B finishes" "$(tail -n 1 "$T/outB")" "BACKUP_OK $BN"
expect "and removes its own lock" "$(has .receive.lock)" no

echo "== odd folder contents are never touched"
reset; pair "$(stamp 0)" 30 1 v
for f in archive-a-20261017T000000Z.jsonl.gz.age archive-a-20261017T000000Z.jsonl.gz.age.sha256 notes.txt lm-db-latest.dump.age lm-db-.dump.age; do
  printf 'x\n' > "$B/$f"; touch -d '40 days ago' "$B/$f"
done
mkdir "$B/lm-db-$(stamp 5).dump.age"; touch -d '40 days ago' "$B/lm-db-$(stamp 5).dump.age"
mkdir -p "$T/outside"; printf 'keep me\n' > "$T/outside/target"
ln -s "$T/outside/target" "$B/lm-files-$(stamp 6).tar.age" 2>/dev/null
expect "stored" "$(store lm-db-$NEW.dump.age)" 0
expect "archives, notes and non-stamp names stay" "$(for f in archive-a-20261017T000000Z.jsonl.gz.age archive-a-20261017T000000Z.jsonl.gz.age.sha256 notes.txt lm-db-latest.dump.age lm-db-.dump.age; do has "$f"; done | sort -u)" yes
expect "a directory with a backup's name stays" "$(has "lm-db-$(stamp 5).dump.age")" yes
expect "a file outside the folder is never touched" "$(cat "$T/outside/target")" "keep me"
if [ -L "$B/lm-files-$(stamp 6).tar.age" ]; then
  expect "a link with a backup's name stays a link" "$([ -L "$B/lm-files-$(stamp 6).tar.age" ] && echo link)" link
else
  echo "skip: this system cannot make a symbolic link"
fi
expect "verified.log stays" "$(has verified.log)" yes

echo "== arguments are still checked first"
reset
expect "bad name: refused before anything" "$(store lm-db-x.dump.age; grep -c 'BACKUP_FAIL bad name' "$T/out")" "$(printf '1\n1')"
expect "bad name: no lock left" "$(has .receive.lock)" no

echo
if [ "$FAILS" -eq 0 ]; then echo "PASS $N checks"; exit 0; fi
echo "FAILED $FAILS of $N checks"; exit 1
