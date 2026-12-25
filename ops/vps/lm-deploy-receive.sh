#!/bin/sh
# LabourMarket.ai — forced-command deploy receiver on the Agentai VPS.
#
# Installed ONCE by the owner (not by CI) as the only thing the GitHub deploy key may run:
#   useradd -r -m -s /bin/sh lmdeploy            (unprivileged; sudo limited to the two commands below)
#   /etc/sudoers.d/lmdeploy:
#     lmdeploy ALL=(root) NOPASSWD: /root/lm-prod/bin/lm-deploy-receive.sh *
#   /home/lmdeploy/.ssh/authorized_keys (one line):
#     command="sudo /root/lm-prod/bin/lm-deploy-receive.sh $SSH_ORIGINAL_COMMAND",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty,restrict ssh-ed25519 AAAA... deploy@github
# so `ssh lmdeploy@vps "<anything>"` always runs THIS script, which only honours:
#   deploy <sha> <sha256>   (tarball on stdin)  — extract, start, health, rollback on failure
#   status                  — current release + container health
#   rollback <sha>          — restart a previous release that is still on disk
#   backup <name> <sha256>  — store an age-encrypted backup from stdin (db-backup.yml):
#                             lm-db-<stamp>.dump.age (pg_dump) or lm-files-<stamp>.tar.age (Storage files + cron jobs);
#                             retention: at most 20 sets AND 14 days, a free-space floor, the newest verified set kept
# It prints names, sizes, http codes and outcomes only; never env values.
set -eu
umask 022
D=/root/lm-prod; REL=$D/releases; BIN=$D/bin; KEEP=3
CMD="${SSH_ORIGINAL_COMMAND:-$*}"
set -- $CMD
ACTION="${1:-}"; SHA="${2:-}"; SUM="${3:-}"
hex40() { case "$1" in *[!0-9a-f]*|"") return 1;; esac; [ "${#1}" -eq 40 ]; }
hex64() { case "$1" in *[!0-9a-f]*|"") return 1;; esac; [ "${#1}" -eq 64 ]; }
current() { readlink "$D/current" 2>/dev/null | sed 's#.*/##'; }
health() { docker inspect --format '{{.State.Health.Status}}' labourmarket-prod 2>/dev/null || echo none; }
wait_healthy() { i=0; while [ $i -lt 36 ]; do s=$(health); [ "$s" = "healthy" ] && return 0; [ "$(docker inspect --format '{{.State.Status}}' labourmarket-prod 2>/dev/null)" != "running" ] && return 1; i=$((i+1)); sleep 5; done; return 1; }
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
case "$ACTION" in
  status)
    echo "current=$(current) health=$(health) restarts=$(docker inspect --format '{{.RestartCount}}' labourmarket-prod 2>/dev/null || echo -)"
    ls -1 "$REL" 2>/dev/null | sed 's/^/release /';;
  deploy)
    hex40 "$SHA" && hex64 "$SUM" || { echo "DEPLOY_FAIL bad arguments"; exit 1; }
    PREV=$(current); echo "previous=${PREV:-none}"
    umask 077; T=$(mktemp -d "$D/.incoming.XXXXXX"); trap 'rm -rf "$T"' EXIT INT TERM
    cat > "$T/release.tgz"
    echo "received bytes=$(stat -c %s "$T/release.tgz")"
    echo "$SUM  $T/release.tgz" | sha256sum -c - >/dev/null || { echo "DEPLOY_FAIL sha256 mismatch"; exit 1; }
    # held until this deploy, its health check and a possible rollback are over
    prod_lock "$D" || { echo "DEPLOY_FAIL another deploy or restart is still running"; exit 1; }
    PREV=$(current)
    rm -rf "$REL/$SHA.new"; mkdir -p "$REL/$SHA.new"; tar -C "$REL/$SHA.new" -xzf "$T/release.tgz"
    [ -f "$REL/$SHA.new/apps/web/server.js" ] || { echo "DEPLOY_FAIL artefact lacks apps/web/server.js"; rm -rf "$REL/$SHA.new"; exit 1; }
    chown -R 1000:1000 "$REL/$SHA.new"; chmod -R u+rwX,go+rX "$REL/$SHA.new"
    rm -rf "$REL/$SHA"; mv "$REL/$SHA.new" "$REL/$SHA"
    echo "extracted files=$(find "$REL/$SHA" -type f | wc -l)"
    if sh "$BIN/lm-prod-run.sh" "$SHA" && wait_healthy; then
      code=$(curl -s -o /dev/null -m 20 -w '%{http_code}' -H 'Host: labourmarket.ai' -H 'X-Forwarded-Proto: https' http://127.0.0.1:$(cat /root/lm-prod/active-port 2>/dev/null || echo 3200)/api/health)
      echo "health=$(health) http=$code"
      if [ "$code" = "200" ]; then
        # keep the newest $KEEP releases (never the one just started, never the previous one)
        ls -1t "$REL" | grep -vE "^($SHA|${PREV:-none})$" | tail -n +$((KEEP-1)) | while read -r old; do rm -rf "$REL/$old" && echo "pruned $old"; done
        echo "DEPLOY_OK $SHA"; exit 0
      fi
    fi
    echo "deploy of $SHA unhealthy: $(docker logs --tail 20 labourmarket-prod 2>&1 | grep -ciE 'error|fatal') error lines in the last 20"
    if [ -n "$PREV" ] && [ -d "$REL/$PREV" ]; then
      sh "$BIN/lm-prod-run.sh" "$PREV" >/dev/null && wait_healthy && echo "ROLLED_BACK to $PREV health=$(health)" || echo "ROLLBACK_FAILED $PREV health=$(health)"
    else
      echo "ROLLBACK_IMPOSSIBLE no previous release"
    fi
    echo "DEPLOY_FAIL $SHA"; exit 1;;
  rollback)
    hex40 "$SHA" && [ -d "$REL/$SHA" ] || { echo "ROLLBACK_FAIL release not on disk"; exit 1; }
    prod_lock "$D" || { echo "ROLLBACK_FAIL another deploy or restart is still running"; exit 1; }
    sh "$BIN/lm-prod-run.sh" "$SHA" >/dev/null && wait_healthy && echo "ROLLBACK_OK $SHA health=$(health)" || { echo "ROLLBACK_FAIL $SHA health=$(health)"; exit 1; };;
  backup)
    # backup <name> <sha256>  — an age-ENCRYPTED backup on stdin (db-backup.yml): the pg_dump
    # (lm-db-*.dump.age) or the Storage-files bundle (lm-files-*.tar.age). Stored 600 under a 700 dir (640 under 750 for group lmwatch once that exists),
    # verified, then retention (below). The age private key (/root/lm-prod/backup.age.key, 600) is never read here.
    NAME="$SHA"; SUM="$3"; BK=$D/backups
    case "$NAME" in lm-db-[0-9]*T[0-9]*Z.dump.age|lm-files-[0-9]*T[0-9]*Z.tar.age) ;; *) echo "BACKUP_FAIL bad name"; exit 1;; esac
    case "$NAME" in *[!A-Za-z0-9.-]*) echo "BACKUP_FAIL bad name"; exit 1;; esac
    hex64 "$SUM" || { echo "BACKUP_FAIL bad sha256"; exit 1; }
    umask 077; mkdir -p "$BK"
    [ ! -L "$BK" ] || { echo "BACKUP_FAIL the folder is a link"; exit 1; }
    # >>> group read (variant B): only with an owner-installed group lmwatch; without it, exactly as before (700, 600).
    # Never follows a link: plain files only, -h on chgrp, no recursion. Never fatal: a watchdog that cannot read alerts.
    group_read() {
      getent group lmwatch >/dev/null 2>&1 || return 0
      [ ! -L "$1" ] && [ -f "$1" ] || { echo "group read refused: not a plain file"; return 0; }
      chgrp -h lmwatch "$1" 2>/dev/null && chmod 640 "$1" 2>/dev/null || echo "group read not set"
    }
    if getent group lmwatch >/dev/null 2>&1; then
      chgrp -h lmwatch "$BK" 2>/dev/null && chmod u=rwx,g=rx,o=,g-s "$BK" 2>/dev/null || { chmod 700 "$BK"; echo "group read not set"; }
    else
      chmod 700 "$BK"
    fi
    # <<< group read
    # >>> retention (2026-12-08). A "set" is one stamp: lm-db-<stamp>.dump.age + lm-files-<stamp>.tar.age.
    #   After a new file is verified and recorded, a set is deleted when it is older than MAX_AGE_DAYS (mtime,
    #   either file) OR not among the KEEP_SETS newest stamps. The count cap and the space pruning only ever
    #   delete a set that ARRIVED more than GUARD_MIN minutes ago (file mtime, set by this receiver, not by the
    #   name), so a flood of uploads cannot push out the last good set. Before an upload, free space must be at
    #   least 2 x the largest set on disk + FLOOR_MB (free space that cannot be read = refused); if not, the
    #   oldest sets go first, never the MIN_KEEP_SETS newest; if that is still not enough the upload is REFUSED
    #   (BACKUP_FAIL low disk, exit 1, nothing read or stored). A stamp more than 1 day ahead of this clock is refused.
    #   Never deleted by either rule: the newest set whose database file is in verified.log, the newest set whose
    #   two files are both in it (without verified.log: the newest database and the newest whole pair on disk),
    #   and the set being stored. Only exact receiver names in this folder are deleted; links and other files never.
    KEEP_SETS=20; MAX_AGE_DAYS=14; MIN_KEEP_SETS=3; FLOOR_MB=4096; GUARD_MIN=4320
    free_mb() { df -Pm "$BK" | awk 'NR==2{print $4}'; }
    # Fail closed: free space that cannot be read as a whole number refuses the store.
    read_free() { fm=$(free_mb 2>/dev/null || true); case "$fm" in ''|*[!0-9]*) echo "BACKUP_FAIL cannot read free space"; exit 1;; esac; }
    STAMP=${NAME#lm-db-}; STAMP=${STAMP#lm-files-}; STAMP=${STAMP%.dump.age}; STAMP=${STAMP%.tar.age}
    # The stamp is a UTC time (db-backup.yml: date -u +%Y%m%dT%H%M%SZ). One more than 1 day ahead of this clock is
    # refused: it would sort newest for ever and push real sets out.
    sd=${STAMP%%T*}; st=${STAMP#*T}; st=$(printf '%.6s' "$st")
    case "$sd$st" in *[!0-9]*) echo "BACKUP_FAIL bad stamp"; exit 1;; esac
    [ "${#sd}" -eq 8 ] && [ "${#st}" -eq 6 ] || { echo "BACKUP_FAIL bad stamp"; exit 1; }
    se=$(date -u -d "$(printf '%.4s-%.2s-%.2s %.2s:%.2s:%.2s' "$sd" "${sd#????}" "${sd#??????}" "$st" "${st#??}" "${st#????}")" +%s 2>/dev/null) \
      || { echo "BACKUP_FAIL bad stamp"; exit 1; }
    [ "$se" -le $(( $(date -u +%s) + 86400 )) ] || { echo "BACKUP_FAIL stamp in the future: more than 1 day ahead of the VPS clock; nothing stored"; exit 1; }
    PART="$BK/$NAME.part"; LOCK="$BK/.receive.lock"; HAVE_LOCK=0
    TOKEN="$$-$(date -u +%s%N 2>/dev/null)-$(od -An -N4 -tu4 /dev/urandom 2>/dev/null | tr -d ' ')"
    # The lock is removed only while it still holds OUR token: a store that hung past the stale-lock takeover
    # below never removes the lock of the store that took over.
    release() {
      [ "$HAVE_LOCK" = 1 ] || return 0
      rm -f "$PART"
      if [ ! -L "$LOCK/owner" ] && [ "$(cat "$LOCK/owner" 2>/dev/null)" = "$TOKEN" ]; then rm -f "$LOCK/owner"; rmdir "$LOCK" 2>/dev/null || true; fi
      return 0
    }
    trap release EXIT; trap 'exit 1' INT TERM HUP PIPE
    # One store at a time: a set is never pruned while another upload is in progress. A lock left by a killed
    # run (older than 2 h; an upload takes minutes) is taken over ATOMICALLY: renamed to a path named after our own
    # token (rename succeeds for one store only), checked to be the same stale lock that was judged, then removed.
    if ! mkdir "$LOCK" 2>/dev/null; then
      took=0; STALE="$LOCK.stale.$TOKEN"
      if [ -d "$LOCK" ] && [ ! -L "$LOCK" ] && [ -n "$(find "$LOCK" -maxdepth 0 -mmin +120 2>/dev/null)" ]; then
        old=$(cat "$LOCK/owner" 2>/dev/null || true)
        if mv -T "$LOCK" "$STALE" 2>/dev/null; then
          if [ "$(cat "$STALE/owner" 2>/dev/null || true)" = "$old" ] && [ -n "$(find "$STALE" -maxdepth 0 -mmin +120 2>/dev/null)" ]; then
            rm -f "$STALE/owner"; rmdir "$STALE" 2>/dev/null || echo "stale lock kept aside: ${STALE##*/}"
            mkdir "$LOCK" 2>/dev/null && took=1
          else
            # Not the lock that was judged stale (another store took over meanwhile): give it back untouched.
            mv -T "$STALE" "$LOCK" 2>/dev/null || echo "lock moved aside, not ours: ${STALE##*/}"
          fi
        fi
      fi
      [ "$took" = 1 ] || { echo "BACKUP_FAIL busy: another backup is being stored"; exit 1; }
      echo "stale lock removed"
    fi
    printf '%s\n' "$TOKEN" > "$LOCK/owner"; HAVE_LOCK=1
    # A stored backup is never replaced: the same name again is refused before anything is read or pruned,
    # unless the stored file already has exactly the sha256 offered (a retry of a store that succeeded):
    # then the answer is BACKUP_OK and nothing is written.
    if [ -e "$BK/$NAME" ] || [ -L "$BK/$NAME" ]; then
      if [ ! -L "$BK/$NAME" ] && [ -f "$BK/$NAME" ] && [ "$(sha256sum "$BK/$NAME" | cut -d' ' -f1)" = "$SUM" ]; then
        echo "already stored with this sha256; nothing written"; echo "BACKUP_OK $NAME"; exit 0
      fi
      echo "BACKUP_FAIL exists: a stored backup is never replaced"; exit 1
    fi
    # Partial uploads of killed runs: only receiver names, plain files, older than 2 h.
    find "$BK" -maxdepth 1 -type f \( -name 'lm-db-*.dump.age.part' -o -name 'lm-files-*.tar.age.part' \) -mmin +120 -print 2>/dev/null \
      | while read -r f; do if rm -f -- "$f"; then echo "removed partial ${f##*/}"; else echo "partial not removed ${f##*/}"; fi; done
    sets() { ls -1 "$BK" 2>/dev/null | sed -n 's/^lm-db-\([0-9][A-Za-z0-9.-]*Z\)\.dump\.age$/\1/p; s/^lm-files-\([0-9][A-Za-z0-9.-]*Z\)\.tar\.age$/\1/p' | sort -u; }
    plain() { [ -f "$BK/$1" ] && [ ! -L "$BK/$1" ]; }
    set_mb() { b=0; for f in "lm-db-$1.dump.age" "lm-files-$1.tar.age"; do if plain "$f"; then b=$((b + $(stat -c %s "$BK/$f"))); fi; done; echo $(( (b + 1048575) / 1048576 )); }
    protected() {
      rec=""; if [ -f "$BK/verified.log" ] && [ ! -L "$BK/verified.log" ]; then rec=$(awk 'NF>=4{print $2}' "$BK/verified.log" 2>/dev/null || true); fi
      v_db=""; v_pair=""; a_db=""; a_pair=""
      for s in $(sets); do
        db="lm-db-$s.dump.age"; fl="lm-files-$s.tar.age"
        plain "$db" || continue
        a_db=$s; if plain "$fl"; then a_pair=$s; fi
        if printf '%s\n' "$rec" | grep -qxF "$db"; then
          v_db=$s
          if plain "$fl" && printf '%s\n' "$rec" | grep -qxF "$fl"; then v_pair=$s; fi
        fi
      done
      printf '%s\n' "${v_db:-$a_db}" "${v_pair:-$a_pair}" "$STAMP"
    }
    # True when every file of the set arrived more than GUARD_MIN minutes ago (mtime, set when it was stored here).
    settled() { [ -z "$(find "$BK" -maxdepth 1 -type f \( -name "lm-db-$1.dump.age" -o -name "lm-files-$1.tar.age" \) ! -mmin +"$GUARD_MIN" 2>/dev/null)" ]; }
    delete_set() { # stamp, word
      [ -n "$1" ] || return 0
      for f in "lm-db-$1.dump.age" "lm-files-$1.tar.age"; do
        if plain "$f"; then if rm -f -- "$BK/$f"; then echo "$2 $BK/$f"; else echo "not deleted $BK/$f"; fi; fi
      done
      return 0
    }
    largest=0; for s in $(sets); do m=$(set_mb "$s"); [ "$m" -le "$largest" ] || largest=$m; done
    need=$((2 * largest + FLOOR_MB))
    read_free
    if [ "$fm" -lt "$need" ]; then
      keep=$(protected; sets | tail -n "$MIN_KEEP_SETS")
      for s in $(sets); do
        read_free; [ "$fm" -lt "$need" ] || break
        printf '%s\n' "$keep" | grep -qxF "$s" && continue
        if settled "$s"; then delete_set "$s" "pruned for space"; fi
      done
      read_free
      if [ "$fm" -lt "$need" ]; then
        echo "BACKUP_FAIL low disk: free_mb=$fm need_mb=$need (2 x largest set ${largest} MB + floor ${FLOOR_MB} MB); nothing stored, the newest sets kept"
        exit 1
      fi
    fi
    # <<< retention (pre-upload)
    if ! cat > "$PART"; then echo "BACKUP_FAIL could not write the upload (free_mb=$(free_mb))"; exit 1; fi
    echo "$SUM  $PART" | sha256sum -c - >/dev/null 2>&1 || { echo "BACKUP_FAIL sha256 mismatch"; exit 1; }
    head -c 8 "$PART" | grep -q 'age-encr' || { echo "BACKUP_FAIL not an age file"; exit 1; }
    # Never over an existing file: a hard link fails if the name appeared meanwhile; then the part is dropped.
    if ! ln "$PART" "$BK/$NAME" 2>/dev/null; then
      if [ -e "$BK/$NAME" ] || [ -L "$BK/$NAME" ]; then echo "BACKUP_FAIL exists: a stored backup is never replaced"; else echo "BACKUP_FAIL could not store"; fi
      exit 1
    fi
    rm -f "$PART"; chmod 600 "$BK/$NAME"; group_read "$BK/$NAME"
    # What was verified above, for the backup watchdog (lm-backup-watchdog.sh): time, name, bytes, sha256.
    if [ -L "$BK/verified.log" ]; then
      echo "verified record not written: it is a link"
    else
      printf '%s %s %s %s\n' "$(date -u +%s)" "$NAME" "$(stat -c %s "$BK/$NAME")" "$SUM" >> "$BK/verified.log" || echo "verified record not written"
      group_read "$BK/verified.log"
    fi
    # Retention, only now that the new file is verified and recorded.
    keep=$(protected); n=$(sets | wc -l); i=0
    for s in $(sets); do
      i=$((i + 1))
      printf '%s\n' "$keep" | grep -qxF "$s" && continue
      if [ "$i" -le $((n - KEEP_SETS)) ] && settled "$s"; then delete_set "$s" rotated; continue; fi
      if [ -n "$(find "$BK" -maxdepth 1 -type f \( -name "lm-db-$s.dump.age" -o -name "lm-files-$s.tar.age" \) -mtime +"$MAX_AGE_DAYS" 2>/dev/null)" ]; then delete_set "$s" rotated; fi
    done
    echo "stored bytes=$(stat -c %s "$BK/$NAME") kept=$(ls -1 "$BK" | grep -c 'dump.age$') kept_files=$(ls -1 "$BK" | grep -c '^lm-files-.*tar.age$') sets=$(sets | wc -l) free_mb=$(free_mb) need_mb=$need"
    echo "BACKUP_OK $NAME";;
  *) echo "refused: unknown command"; exit 1;;
esac
