#!/bin/sh
# LabourMarket.ai - daily check of what a search engine is served (owner order 2026-11-04, register IDX-16).
# Daily from lm-seo-watch.timer, as the unprivileged user lmseo, which has no access to the backups: this script
# parses content from the internet. Independent of GitHub. Signed out and read-only: about 20 public requests
# a day, no database access of its own and no paid service.
#
# It proves stage 1 only (technically ready). What Google discovered, indexed, showed or sent is read
# from Search Console; this script says nothing about it.
#
# A failed check is one incident: one alert when it starts, one message when it clears.
# Mail: an alerts-only credential and address like the backup watchdog's, in its own folder (LM_SMTP_* in
# <root>/env, ALERT_TO in <root>/backup-watchdog.conf). Without them nothing is sent and the run exits 2.
#
#   sh lm-seo-watch.sh --root /var/lib/lm-seo
#   ... [--mail-file <file>] [--skip-access-check]   (tests only)
#
# One status line goes to stdout. Exit 0 healthy, 1 problem, 2 mail failed.
set -eu
umask 077
ROOT=/var/lib/lm-seo; MAIL_FILE=""; ACCESS_CHECK=1; BASE="https://labourmarket.ai"; NOW=$(date -u +%FT%TZ)
UA="Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
MIN_JOB_SHARDS=30
# One legacy page holds 1,000 ads. Nonempty UUID ranges alone no longer
# prove the minimum live supply, so also check the existing public count.
MIN_JOB_ADS=$(((MIN_JOB_SHARDS - 1) * 1000 + 1))
UUID_INDEX=0
while [ $# -gt 0 ]; do
  case "$1" in
    --root) ROOT="$2"; shift 2;;
    --mail-file) MAIL_FILE="$2"; shift 2;;
    --skip-access-check) ACCESS_CHECK=0; shift;;
    *) echo "unknown argument"; exit 64;;
  esac
done
STATE="$ROOT/seo-watch.state"; CONF="$ROOT/backup-watchdog.conf"
T=$(mktemp -d "$ROOT/.seo-watch.XXXXXX"); trap 'rm -rf "$T"' EXIT INT TERM
PROBLEMS=""; HTTP=""
problem() { PROBLEMS="$PROBLEMS $1"; }

# Access this account must not have: it reads the internet, so it must hold nothing worth taking.
if [ "$ACCESS_CHECK" = 1 ]; then
  [ "$(id -u)" != "0" ] || problem runs_as_root
  case " $(id -nG 2>/dev/null) " in *" lmwatch "*|*" docker "*|*" sudo "*|*" adm "*) problem access_too_wide;; esac
  for p in /root/lm-prod/env /root/lm-prod/backup.age.key /root/lm-prod/backups /var/lib/lm-watch /etc/shadow /var/lib/docker/containers; do
    [ ! -r "$p" ] || problem access_too_wide
  done
fi

# Fetches without following redirects: sets CODE and LOCATION, leaves the body in $T/b.
fetch() {
  result=$(curl -sS --max-time 30 --max-filesize 52428800 -A "$UA" -D "$T/h" -o "$T/b" -w '%{http_code} %{time_total}' "$1" 2>/dev/null) || result="000 ${result#* }"
  CODE=${result%% *}
  if [ -n "${2:-}" ]; then HTTP="$HTTP $2=$CODE/${result#* }s"; fi
  LOCATION=$(sed -n 's/^[Ll]ocation: *//p' "$T/h" 2>/dev/null | tr -d '\r' | head -n 1)
}

# Parse untrusted responses without resolving entities or building a tree. Only
# complete, correctly namespaced sitemaps produce output. Never follow a loc
# outside the product's canonical origin or the expected job route.
xml_locations() {
  python3 -I - "$T/b" "$1" > "$2" 2>/dev/null <<'PY'
import re
import sys
from xml.parsers import expat

sys.stdout.reconfigure(encoding="utf-8", newline="\n")
kind = sys.argv[2]
ns = "http://www.sitemaps.org/schemas/sitemap/0.9|"
root, item = ("sitemapindex", "sitemap") if kind == "index" else ("urlset", "url")
origin = "https://labourmarket.ai"
job = re.compile(re.escape(origin) + r"/en/jobs/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
shard = re.compile(re.escape(origin) + r"/jobs-sitemap/(?:[0-9]{1,4}|u64-(?:[0-9]|[1-5][0-9]|6[0-3]))\.xml")
# Localized answer slugs in the canonical sitemap use Unicode kebab-case.
question = re.compile(re.escape(origin) + r"/(?:lt|en|ru|nl|de|pl|sv|da)/questions/(?!category$|sitemap$)[^\W_]+(?:-[^\W_]+)*")
stack, locations = [], []
loc = None
seen_loc = False

def reject(*unused):
    raise ValueError("invalid sitemap")

def start(tag, attrs):
    global loc, seen_loc
    stack.append(tag)
    if len(stack) == 1 and tag != ns + root:
        reject()
    if len(stack) == 2:
        if tag != ns + item or len(locations) >= 50000:
            reject()
        seen_loc = False
    if len(stack) == 3 and tag == ns + "loc":
        if seen_loc:
            reject()
        loc = ""
    elif loc is not None:
        reject()

def chars(text):
    global loc
    if loc is not None:
        loc += text
        if len(loc) > 2048:
            reject()

def end(tag):
    global loc, seen_loc
    if len(stack) == 3 and tag == ns + "loc":
        if (not loc or not loc.startswith(origin + "/") or any(c.isspace() for c in loc)
                or (kind == "questions" and not question.fullmatch(loc))
                or (kind == "jobs" and not job.fullmatch(loc))
                or (kind == "index" and not shard.fullmatch(loc))):
            reject()
        locations.append(loc)
        loc, seen_loc = None, True
    if len(stack) == 2 and not seen_loc:
        reject()
    stack.pop()

p = expat.ParserCreate(namespace_separator="|")
p.StartDoctypeDeclHandler = reject
p.StartElementHandler, p.CharacterDataHandler, p.EndElementHandler = start, chars, end
with open(sys.argv[1], "rb") as stream:
    p.ParseFile(stream)
if kind == "index" and len(set(locations)) != len(locations):
    reject()
for address in locations:
    print(address)
PY
}

# One response per sampled shard. The log names its public route class only.
check_shard() {
  : > "$3"
  fetch "$1" "$2"
  if [ "$CODE" != 200 ]; then problem "$2:$CODE"
  elif ! xml_locations jobs "$3"; then problem "$2:xml"
  elif [ ! -s "$3" ]; then problem "${2}_empty"
  fi
}

# A public page: 200, in the index, its own canonical in <head>, the full hreflang set.
# A job page ("job"): one canonical, the address its sitemap lists, and no hreflang (IDX-21).
check_page() {
  name="$2"
  fetch "$1" "$name"
  [ "$CODE" = "200" ] || { problem "status:$name:$CODE"; return 0; }
  if [ "$name" = /en ] && [ "$UUID_INDEX" = 1 ]; then
    # Match the English live-ad figure only, never the number of employers.
    ads=$(tr '<' '\n' < "$T/b" | sed -nE 's#^span [^>]*data-testid="landing-market-line"[^>]*>([1-9][0-9]{0,2}(,[0-9]{3}){0,2}|0) active job adverts .*#\1#p' | tr -d ',')
    case "$ads" in
      ''|*[!0-9]*) problem "jobs_volume:unknown";;
      *) AD_COUNT=$ads; [ "$ads" -ge "$MIN_JOB_ADS" ] || problem "jobs_volume:low";;
    esac
  fi
  sed -n '1,/<\/head>/p' "$T/b" | sed 's#</head>.*##' > "$T/head"
  grep -qi 'name="robots"[^>]*noindex' "$T/head" && problem "noindex:$name"
  canon=$(grep -o '<link[^>]*rel="canonical"[^>]*>' "$T/head" | sed -n 's/.*href="\([^"]*\)".*/\1/p')
  [ "$canon" = "$1" ] || problem "canonical:$name"
  if [ "${3:-}" = job ]; then
    if grep -qi 'hreflang="' "$T/head" || grep -qi '^link:.*hreflang' "$T/h"; then
      problem "hreflang:$name:extra"
    fi
    return 0
  fi
  alternates=$(grep -oi 'hreflang="[^"]*"' "$T/head" | cut -d '"' -f 2 | tr '[:upper:]' '[:lower:]' | LC_ALL=C sort | paste -sd ' ' -)
  [ "$alternates" = "da de en lt nl pl ru sv x-default" ] || problem "hreflang:$name"
  grep -qi 'hreflang="x-default"' "$T/head" || problem "xdefault:$name"
}

fetch "$BASE/robots.txt"
if [ "$CODE" != "200" ]; then
  problem "robots:$CODE"
else
  n=$(grep -ci '^sitemap:' "$T/b" || true)
  [ "$n" -ge 3 ] || problem "robots_sitemaps:$n"
fi

fetch "$BASE/sitemap.xml" main_sitemap
if [ "$CODE" != "200" ]; then
  problem "sitemap:$CODE"
elif ! xml_locations main "$T/main"; then
  problem "sitemap:xml"
else
  grep -Fxq "$BASE/lt" "$T/main" || problem "sitemap_no_home"
  grep -Eq "^$BASE/[a-z]{2}/(dashboard|onboarding|auth|cv|invite|oauth)" "$T/main" && problem "sitemap_private"
fi

JOB1=""; JOB2=""; AD_COUNT=""
: > "$T/sample-jobs"
fetch "$BASE/questions-sitemap.xml" questions
if [ "$CODE" != 200 ]; then problem "questions:$CODE"
elif ! xml_locations questions "$T/questions"; then problem "questions:xml"
fi

fetch "$BASE/jobs-sitemap.xml" jobs_index
if [ "$CODE" != "200" ]; then
  problem "jobs_index:$CODE"
elif ! xml_locations index "$T/shards"; then
  problem "jobs_index:xml"
else
  if grep -q '/jobs-sitemap/u64-' "$T/shards"; then UUID_INDEX=1; fi
  n=$(wc -l < "$T/shards" | tr -d ' ')
  [ "$n" -ge "$MIN_JOB_SHARDS" ] || problem "jobs_shards:$n"
  last=$(tail -n 1 "$T/shards")
  if [ -n "$last" ]; then
    check_shard "$last" jobs_shard "$T/last-jobs"
    JOB1=$(head -n 1 "$T/last-jobs"); JOB2=$(tail -n 1 "$T/last-jobs")
    # Advance through the advertised ranges once per UTC day. Empty ranges
    # are not advertised, so do not assume there are exactly 64 entries.
    day=$(( $(date -u +%s) / 86400 ))
    pick=$(sed -n "$((day % n + 1))p" "$T/shards")
    if [ "$pick" = "$last" ]; then cp "$T/last-jobs" "$T/sample-jobs"
    else check_shard "$pick" "jobs_rotation_${pick##*/}" "$T/sample-jobs"; fi
  fi
fi
if [ "${pick:-}" != "$BASE/jobs-sitemap/0.xml" ] && [ "${last:-}" != "$BASE/jobs-sitemap/0.xml" ]; then
  check_shard "$BASE/jobs-sitemap/0.xml" legacy_first "$T/first-jobs"
fi

# /en/labour-market, not a country page: country pages are noindex until they carry
# text of their own (IDX-20, country-evidence.ts INDEXABLE_COUNTRY_PAGES).
for p in /lt /en /en/jobs /en/about /en/labour-market; do check_page "$BASE$p" "$p"; done
# A UUID range count says nothing about numeric page depth. The already-read
# home supply estimates a page three quarters through the list, below its
# changing tail. Require actual nonempty XML there. A numeric index already
# advertised its deep page, checked above.
if [ "$UUID_INDEX" = 1 ] && [ -n "$AD_COUNT" ] && [ "$AD_COUNT" -gt 1000 ]; then
  deep=$(( (AD_COUNT - 1) / 1000 * 3 / 4 ))
  [ "$deep" -gt 0 ] || deep=1
  [ "$deep" -le 9999 ] || deep=9999
  check_shard "$BASE/jobs-sitemap/$deep.xml" "legacy_deep_$deep" "$T/deep-jobs"
fi
[ -z "$JOB1" ] || check_page "$JOB1" job_first job
[ -z "$JOB2" ] || [ "$JOB2" = "$JOB1" ] || check_page "$JOB2" job_last job
# Also visit up to two randomly sampled canonical jobs from the rotated shard.
awk -v first="$JOB1" -v last="$JOB2" '$0 != first && $0 != last' "$T/sample-jobs" | shuf -n 2 > "$T/random"
sample=0
while IFS= read -r job; do
  sample=$((sample + 1))
  check_page "$job" "job_sample_$sample" job
done < "$T/random"

# Bare root with no language: permanent, or Google folds /lt into / again (IDX-19).
fetch "$BASE/"
[ "$CODE" = "301" ] && [ "$LOCATION" = "$BASE/lt" -o "$LOCATION" = "/lt" ] || problem "root:$CODE"

# Private pages stay out of reach.
fetch "$BASE/en/dashboard"
[ "$CODE" = "307" ] || [ "$CODE" = "302" ] || problem "dashboard:$CODE"
fetch "$BASE/en/oauth/consent"
grep -qi 'name="robots"[^>]*noindex' "$T/b" || problem "oauth_indexable"
fetch "https://www.labourmarket.ai/en"
case "$CODE" in 301|308) ;; *) problem "www:$CODE";; esac

# Told, not alerted: the old host answers 402 until the Cloudflare redirect exists (IDX-7).
fetch "https://app.labourmarket.ai/en"
APP="$CODE"

send_mail() {
  subject="$1"; body="$2"
  if [ -n "$MAIL_FILE" ]; then
    { printf 'Subject: %s\n%s\n--\n' "$subject" "$body"; } >> "$MAIL_FILE" 2>/dev/null || return 3
    return 0
  fi
  to=$(sed -n 's/^ALERT_TO=//p' "$CONF" 2>/dev/null | head -n 1 | tr -d '\r')
  case "$to" in ?*@?*.?*) ;; *) return 4;; esac
  case "$to" in *[!A-Za-z0-9.@_+-]*) return 4;; esac
  v() { sed -n "s/^$1=//p" "$ROOT/env" 2>/dev/null | head -n 1 | tr -d '\r'; }
  host=$(v LM_SMTP_HOST); port=$(v LM_SMTP_PORT); user=$(v LM_SMTP_USER); pass=$(v LM_SMTP_PASS); from=$(v LM_SMTP_FROM)
  [ -n "$host" ] && [ -n "$user" ] && [ -n "$pass" ] && [ -n "$from" ] && [ "${port:-465}" = "465" ] || return 5
  addr=$(printf '%s' "$from" | sed -n 's/.*<\([^>]*\)>.*/\1/p'); [ -n "$addr" ] || addr="$from"
  esc=$(printf '%s:%s' "$user" "$pass" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf 'user = "%s"\n' "$esc" > "$T/c"
  {
    printf 'From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n' \
      "$from" "$to" "$subject" "$(date -u -R)"
    printf '%s\r\n' "$body"
  } > "$T/m"
  curl -sS --ssl-reqd --max-time 60 --url "smtps://$host:465" --mail-from "$addr" --mail-rcpt "$to" \
    --upload-file "$T/m" -K "$T/c" >/dev/null 2>&1
}

PREV=$(cut -d' ' -f1 "$STATE" 2>/dev/null || true); [ -n "$PREV" ] || PREV=ok
ACTION=none; MAIL=none; RC=0
if [ -n "$PROBLEMS" ]; then
  RC=1
  if [ "$PREV" = "ok" ]; then
    ACTION=alert
    if send_mail "[LabourMarket] SEO problem" "Paieskos robotui atiduodami puslapiai neatitinka patikros:$PROBLEMS
Kitas pranesimas bus tik kai problema issispres.
Kur ziureti: docs/program/FUNCTION_REGISTER.md, IDX-16."; then
      MAIL=sent; printf 'alert %s\n' "$NOW" > "$STATE"
    else
      MAIL="failed:$?"; RC=2
    fi
  fi
else
  if [ "$PREV" = "alert" ]; then
    ACTION=recovery
    if send_mail "[LabourMarket] SEO recovered" "Visos paieskos robotu patikros vel praeina."; then
      MAIL=sent; echo ok > "$STATE"
    else
      MAIL="failed:$?"; RC=2
    fi
  elif [ ! -s "$STATE" ]; then
    echo ok > "$STATE"
  fi
fi
echo "$NOW status=${PROBLEMS:- ok} app_host=$APP was=$PREV action=$ACTION mail=$MAIL http(code/seconds):$HTTP"
exit "$RC"
