#!/bin/sh
# LabourMarket.ai production container on the Agentai VPS — zero-downtime start of a release.
#   sh lm-prod-run.sh <release-sha>
# Release layout: /root/lm-prod/releases/<sha>/  (extracted standalone tgz, owned 1000:1000)
#                 /root/lm-prod/current -> releases/<sha>   (symlink; rollback = rerun with an older sha)
#                 /root/lm-prod/env       (chmod 600, never printed)
#                 /root/lm-prod/active-port  (3200 or 3201: the port nginx serves; scripts read it)
#
# Blue/green (2026-10-19): the old way removed the running container and THEN started the new one,
# so every deploy gave ~10 s of 502s and every page open across the swap failed its next action.
# Now: start the new release on the OTHER port as labourmarket-prod-next, wait until it is healthy,
# point nginx at it (graceful reload: in-flight requests on the old one finish), then remove the
# old container and give the new one the canonical name. If the new release never becomes healthy,
# it is removed and the old one keeps serving — nothing changes for anyone.
# nginx reads the upstream from /etc/nginx/conf.d/domains/labourmarket-upstream.inc (one proxy_pass line).
#
# Agentai OS reaches the app privately (owner decision 2026-11-07, B): the Docker network
# lm-agentai-internal, where the serving container answers as labourmarket-app:3000. It is
# `--internal`, so nothing on it reaches the internet through it; the app keeps its own
# default-bridge connection for Supabase. Agentai's scheduler joins it from its own compose
# file. The alias moves to the new container at the same moment nginx does.
#
# Interrupted swap (2026-12-23): from the nginx switch on, a hangup, Ctrl-C or a closed connection no
# longer stops the script. If it is killed there anyway, the live container is still called
# labourmarket-prod-next: the next run finishes that swap first instead of removing the live container.
set -eu
SHA="${1:?usage: lm-prod-run.sh <release-sha>}"
case "$SHA" in *[!0-9a-f]*|"") echo "bad sha"; exit 1;; esac
D=/root/lm-prod
REL="$D/releases/$SHA"
INC=/etc/nginx/conf.d/domains/labourmarket-upstream.inc
[ -f "$REL/apps/web/server.js" ] || { echo "release $SHA missing"; exit 1; }
[ "$(stat -c %a "$D/env")" = "600" ] || { echo "env must be chmod 600"; exit 1; }
for k in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY CRON_SECRET CONVERSATION_TOKEN_SECRET VERCEL_ENV; do
  grep -q "^$k=." "$D/env" || { echo "env lacks $k"; exit 1; }
done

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
prod_lock "$D" || { echo "STOP: another deploy or restart is still running; nothing was changed"; exit 1; }

# Keep a container's logs before it is removed: `docker rm` deletes its json log, and with it the only
# record of what the app printed ([perf] lines, request_error, client-error). 2026-10-23: the logs of both
# incident windows were destroyed by the next deploys' swaps. Root-only, gzip, newest 20 kept.
keep_logs() {
  docker inspect "$1" >/dev/null 2>&1 || return 0
  ( umask 077; mkdir -p "$D/logs"
    docker logs --timestamps "$1" 2>&1 | gzip -c > "$D/logs/$1-$(date -u +%Y%m%dT%H%M%SZ)-$2.log.gz" ) || true
  ls -1t "$D/logs"/*.log.gz 2>/dev/null | tail -n +21 | while read -r f; do rm -f "$f"; done
}

NET=lm-agentai-internal
docker network inspect "$NET" >/dev/null 2>&1 || docker network create --internal "$NET" >/dev/null

say() { echo "$*" 2>/dev/null || true; }   # the terminal or connection may be gone; the swap goes on

# nginx already serves labourmarket-prod-next. $1 = its port, $2 = the old port, $3 = its release.
finish_swap() {
  # Agentai's private path follows the switch. During the drain below both containers carry the
  # alias; the old one still answers until it stops. A failure here never stops the public deploy:
  # Agentai then sees the app as unreachable, which it reports, rather than an empty answer.
  docker network connect --alias labourmarket-app "$NET" labourmarket-prod-next 2>/dev/null \
    || docker network inspect --format '{{range .Containers}}{{.Name}} {{end}}' "$NET" 2>/dev/null | grep -q 'labourmarket-prod-next ' \
    || say "warning: labourmarket-prod-next not on $NET; Agentai's private path is down"
  echo "$1" > "$D/active-port"
  [ -z "$3" ] || ln -sfn "releases/$3" "$D/current"

  # let in-flight requests on the old container finish (MCP / AI / SSE may run up to the vhost's
  # 120 s proxy timeout): wait until no connection to the old port is open, at most 125 s
  sleep 2
  w=0
  while [ $w -lt 125 ] && [ "$(ss -Htn state established "( dport = :$2 )" 2>/dev/null | wc -l)" -gt 0 ]; do
    sleep 1; w=$((w+1))
  done
  say "old port $2 drained after ${w}s"
  docker stop -t 10 labourmarket-prod >/dev/null 2>&1 || true
  keep_logs labourmarket-prod "retired-port$2"
  docker rm -f labourmarket-prod >/dev/null 2>&1 || true
  docker rename labourmarket-prod-next labourmarket-prod
}

# The port nginx serves: its upstream file; active-port is written a moment after it.
CUR_PORT=$(sed -n 's/^proxy_pass http:\/\/127\.0\.0\.1:\([0-9]*\);$/\1/p' "$INC" 2>/dev/null | head -n1)
[ -n "$CUR_PORT" ] || CUR_PORT=$(cat "$D/active-port" 2>/dev/null || echo 3200)
case "$CUR_PORT" in 3200) NEW_PORT=3201;; 3201) NEW_PORT=3200;; *) CUR_PORT=3200; NEW_PORT=3201;; esac

# An interrupted swap: labourmarket-prod-next is the LIVE container. Finish that swap, never delete it.
port_of() { docker inspect --format '{{(index (index .HostConfig.PortBindings "3000/tcp") 0).HostPort}}' "$1" 2>/dev/null || true; }
answers() { # $1 = a local port; three tries
  for t in 1 2 3; do
    [ "$(curl -s -o /dev/null -m 5 -w '%{http_code}' -H 'Host: labourmarket.ai' -H 'X-Forwarded-Proto: https' "http://127.0.0.1:$1/api/health" || true)" = "200" ] && return 0
    sleep 2
  done
  return 1
}
if [ "$(port_of labourmarket-prod-next)" = "$CUR_PORT" ] && [ "$(port_of labourmarket-prod)" = "$NEW_PORT" ] \
  && ! answers "$CUR_PORT" && answers "$NEW_PORT"; then
  # It was cut off and the new one died, but the old one still answers: point nginx back at the old one.
  say "undoing an interrupted swap: labourmarket-prod still serves $NEW_PORT"
  trap '' HUP INT PIPE
  printf 'proxy_pass http://127.0.0.1:%s;\n' "$NEW_PORT" > "$INC.new" && mv "$INC.new" "$INC"
  if ! nginx -t >/dev/null 2>&1 || ! nginx -s reload; then say "nginx reload failed; nothing was removed"; exit 1; fi
  echo "$NEW_PORT" > "$D/active-port"
  # "current" may already name the dead release; the next restart must start the one that serves.
  LIVE=$(docker inspect --format '{{range .Mounts}}{{.Source}}{{end}}' labourmarket-prod | sed 's#.*/##')
  [ -z "$LIVE" ] || ln -sfn "releases/$LIVE" "$D/current"
  trap - HUP INT PIPE
  t=$CUR_PORT; CUR_PORT=$NEW_PORT; NEW_PORT=$t
elif [ "$(port_of labourmarket-prod-next)" = "$CUR_PORT" ]; then
  say "finishing an interrupted swap: labourmarket-prod-next serves $CUR_PORT"
  LIVE=$(docker inspect --format '{{range .Mounts}}{{.Source}}{{end}}' labourmarket-prod-next | sed 's#.*/##')
  trap '' HUP INT PIPE
  if ! nginx -t >/dev/null 2>&1 || ! nginx -s reload; then say "nginx reload failed; nothing was removed"; exit 1; fi
  finish_swap "$CUR_PORT" "$NEW_PORT" "$LIVE"
  trap - HUP INT PIPE
elif [ "$(port_of labourmarket-prod)" = "$NEW_PORT" ]; then
  # Nothing holds the port nginx serves (the site is down): start on that free port, not on the taken one.
  t=$CUR_PORT; CUR_PORT=$NEW_PORT; NEW_PORT=$t
fi

keep_logs labourmarket-prod-next leftover
docker rm -f labourmarket-prod-next >/dev/null 2>&1 || true
# CPU (owner decision A, 2026-11-01): the host has ONE vCPU, shared with Agentai OS. A hard
# --cpus=0.5 held this app at half a core even on an idle host, and the host's bursts (Agentai
# redeploys and its four daily cycles) then starved user requests. The app may now use the whole
# core and wins contention by weight: --cpu-shares=1024 here against 256 on the Agentai
# containers (their compose file), 4:1 when both want CPU. Rollback: --cpus=0.5 and no shares.
docker run -d --name labourmarket-prod-next \
  --memory=768m --memory-swap=768m --cpus=1 --cpu-shares=1024 --pids-limit=256 \
  --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges \
  -p "127.0.0.1:$NEW_PORT:3000" \
  --restart=unless-stopped \
  --log-opt max-size=10m --log-opt max-file=3 \
  --env-file "$D/env" \
  -e VERCEL_GIT_COMMIT_SHA="$SHA" \
  -e NODE_OPTIONS=--max-old-space-size=512 \
  -v "$REL:/app" -w /app \
  --health-cmd 'node -e "fetch(\"http://127.0.0.1:3000/api/health\").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"' \
  --health-interval=30s --health-timeout=10s --health-retries=3 --health-start-period=60s \
  node:22-bookworm-slim node apps/web/server.js >/dev/null

# wait until the new release answers (up to 3 minutes); the old one keeps serving meanwhile
i=0; ok=0
while [ $i -lt 36 ]; do
  [ "$(docker inspect --format '{{.State.Status}}' labourmarket-prod-next 2>/dev/null)" = "running" ] || break
  code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' -H 'Host: labourmarket.ai' -H 'X-Forwarded-Proto: https' "http://127.0.0.1:$NEW_PORT/api/health" || true)
  [ "$code" = "200" ] && { ok=1; break; }
  i=$((i+1)); sleep 5
done
if [ "$ok" != 1 ]; then
  echo "new release $SHA did not become healthy on $NEW_PORT; the current one keeps serving"
  keep_logs labourmarket-prod-next unhealthy
  docker rm -f labourmarket-prod-next >/dev/null 2>&1 || true
  exit 1
fi

# switch nginx (graceful) — restore the previous upstream if the config does not validate
trap '' HUP INT PIPE   # from here to the end nothing but a kill stops the swap
[ -f "$INC" ] || printf 'proxy_pass http://127.0.0.1:%s;\n' "$CUR_PORT" > "$INC"
cp "$INC" "$INC.prev" 2>/dev/null || true
printf 'proxy_pass http://127.0.0.1:%s;\n' "$NEW_PORT" > "$INC.new" && mv "$INC.new" "$INC"
if ! nginx -t >/dev/null 2>&1 || ! nginx -s reload; then
  [ -f "$INC.prev" ] && mv "$INC.prev" "$INC"
  docker rm -f labourmarket-prod-next >/dev/null 2>&1 || true
  say "nginx switch failed; the current one keeps serving"; exit 1
fi
finish_swap "$NEW_PORT" "$CUR_PORT" "$SHA"
say "started labourmarket-prod @ $SHA on 127.0.0.1:$NEW_PORT (previous port $CUR_PORT retired)"
