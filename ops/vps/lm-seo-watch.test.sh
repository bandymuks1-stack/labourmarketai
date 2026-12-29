#!/bin/sh
# Synthetic test of lm-seo-watch.sh: a stub curl answers from this file, so it never reaches the network
# and sends no mail. Run from anywhere: sh lm-seo-watch.test.sh
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
W="$HERE/lm-seo-watch.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT INT TERM
R="$T/root"; M="$T/mail"; mkdir -p "$R" "$T/bin"; : > "$M"
FAILS=0; N=0
TRACE="$T/requests"; export TRACE
REAL_DATE=$(command -v date); export REAL_DATE
cat > "$T/bin/date" <<'STUB'
#!/bin/sh
if [ "$*" = "-u +%s" ]; then echo "${TEST_EPOCH:-172800}"; else exec "$REAL_DATE" "$@"; fi
STUB
chmod +x "$T/bin/date"
# Git Bash can have the Windows python3 Store alias ahead of a real Python 3.
case "$(uname -s)" in MINGW*|MSYS*) printf '#!/bin/sh\nexec python "$@"\n' > "$T/bin/python3"; chmod +x "$T/bin/python3";; esac

# The stub: -D headers, -o body, the last argument is the URL. BREAK names the one thing to serve wrong.
cat > "$T/bin/curl" <<'STUB'
#!/bin/sh
while [ $# -gt 0 ]; do
  case "$1" in
    -D) H="$2"; shift 2;;
    -o) O="$2"; shift 2;;
    -A|-w|--max-time|--max-filesize) shift 2;;
    -sS) shift;;
    *) U="$1"; shift;;
  esac
done
B=https://labourmarket.ai
NS='xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'
printf '%s\n' "$U" >> "$TRACE"
code=200; loc=""
page() {
  locales="lt en ru nl de pl sv da x-default"
  [ "${BREAK:-}" = missingda ] && locales="lt en ru nl de pl sv sv x-default"
  hl=""; for l in $locales; do hl="$hl<link rel=\"alternate\" hrefLang=\"$l\" href=\"$U\"/>"; done
  case "$U" in "$B"/en/jobs/*) [ "${BREAK:-}" = jobhreflang ] || hl="";; esac
  [ "${BREAK:-}" = hreflang ] && hl=""
  c="$U"; [ "${BREAK:-}" = canonical ] && c="$B/"
  extra=""; [ "${BREAK:-}" = duplicatecanonical ] && extra="<link rel=\"canonical\" href=\"$U\"/>"
  r="index, follow"; [ "${BREAK:-}" = noindex ] && r="noindex"
  ads="29,001"
  [ "${BREAK:-}" = sparse ] && ads=30
  [ "${BREAK:-}" = below ] && ads="29,000"
  [ "${BREAK:-}" = unknown ] && ads="?"
  printf '<html><head><meta name="robots" content="%s"/><link rel="canonical" href="%s"/>%s</head><body><span data-testid="landing-market-line">%s active job adverts from external sources, listing 64,000 different employer names.</span></body></html>' "$r" "$c" "$extra$hl" "$ads"
}
case "$U" in
  "$B/robots.txt") body='Sitemap: a
Sitemap: b
Sitemap: c';;
  "$B/sitemap.xml") items="<url><loc>$B/lt</loc></url>"
    [ "${BREAK:-}" = private ] && items="$items<url><loc>$B/en/dashboard</loc></url>"
    body="<urlset $NS>$items</urlset>"; [ "${BREAK:-}" = mainxml ] && body="<urlset $NS>$items";;
  "$B/questions-sitemap.xml") question="$B/nl/questions/hoe-blijft-dit-privé"
    case "${BREAK:-}" in
      questionsroute) question="$B/en/dashboard";;
      questionslocale) question="$B/fr/questions/un-exemple";;
      questionsreserved) question="$B/en/questions/category";;
    esac
    body="<urlset $NS><url><loc>$question</loc></url></urlset>"
    [ "${EMPTY_QUESTIONS:-}" = 1 ] && body="<urlset $NS/>"
    [ "${BREAK:-}" = questionsxml ] && body="<sitemapindex $NS/>"
    [ "${BREAK:-}" = questionsstatus ] && code=503;;
  # ONELINE=1 serves the index as production does (2026-11-10): every <sitemap> on one line, no newline at all.
  "$B/jobs-sitemap.xml") nl="
"; [ "${ONELINE:-}" = 1 ] && nl=""
    body="<sitemapindex $NS>"; end=40; [ "${BREAK:-}" = sparse ] && end=29
    for i in $(seq 0 "$end"); do body="$body<sitemap><loc>$B/jobs-sitemap/${PREFIX:-}$i.xml</loc></sitemap>$nl"; done
    body="$body</sitemapindex>"; [ "${BREAK:-}" = shards ] && body="<sitemapindex $NS><sitemap><loc>$B/jobs-sitemap/0.xml</loc></sitemap></sitemapindex>";;
  "$B"/jobs-sitemap/*)
    body="<urlset $NS>"
    for suffix in 1 2 3 4 5; do
      body="$body<url><loc>$B/en/jobs/10000000-0000-0000-0000-00000000000$suffix</loc></url>"
    done
    body="$body</urlset>"
    case "${BREAK:-}:$U" in
      shard500:*|deepstatus:*/21.xml|firststatus:*/0.xml) code=503; body="";;
      deepempty:*/21.xml) body="<urlset $NS/>";;
      rotatexml:*/u64-2.xml) body="<urlset $NS><url></urlset>";;
      foreignjob:*/u64-2.xml) body="<urlset $NS><url><loc>https://other.invalid/en/jobs/private</loc></url></urlset>";;
      entity:*) body="<!DOCTYPE urlset [<!ENTITY x 'private'>]>$body";;
    esac;;
  "$B/") code=301; loc="$B/lt"; [ "${BREAK:-}" = root ] && code=307; body="";;
  "$B/en/dashboard") code=307; loc="$B/en/auth/login"; body=""; [ "${BREAK:-}" = dashboard ] && code=200;;
  "$B/en/oauth/consent") body='<meta name="robots" content="noindex, nofollow"/>'; [ "${BREAK:-}" = oauth ] && body='<meta name="robots" content="index"/>';;
  https://www.labourmarket.ai/*) code=308; loc="$B/en"; body="";;
  https://app.labourmarket.ai/*) code=402; body="";;
  *) body=$(page); [ "${BREAK:-}" = status ] && [ "$U" = "$B/en/about" ] && code=500;;
esac
{ printf 'HTTP/1.1 %s\r\n' "$code"; [ -z "$loc" ] || printf 'location: %s\r\n' "$loc"; printf '\r\n'; } > "$H"
printf '%s' "$body" > "$O"
printf '%s 0.125' "$code"
STUB
chmod +x "$T/bin/curl"

run() { : > "$TRACE"; PATH="$T/bin:$PATH" BREAK="${1:-}" sh "$W" --root "$R" --mail-file "$M" --skip-access-check >"$T/out" 2>&1; echo $?; }
mails() { grep -c '^Subject:' "$M"; }
expect() { # name, actual, wanted
  N=$((N + 1))
  if [ "$2" = "$3" ]; then echo "ok $N $1"; else echo "FAIL $N $1: got '$2', wanted '$3' ($(cat "$T/out"))"; FAILS=$((FAILS + 1)); fi
}
reset() { rm -f "$R/seo-watch.state"; : > "$M"; }

reset
expect "all good: healthy" "$(run)" 0
expect "all good: no mail" "$(mails)" 0
expect "the paused app host is told, not alerted" "$(grep -c 'app_host=402' "$T/out")" 1

reset
expect "one-line job index and empty questions sitemap: healthy" "$(ONELINE=1 EMPTY_QUESTIONS=1 run)" 0
expect "one-line job index: no mail" "$(mails)" 0
reset
expect "UUID shard index: healthy" "$(PREFIX=u64- ONELINE=1 run)" 0
expect "UUID shard index: no mail" "$(mails)" 0
expect "checks questions, first and sampled deep numeric pages" "$(grep -Ec '/(questions-sitemap|jobs-sitemap/(0|21))[.]xml$' "$TRACE")" 3
expect "rotates through advertised UUID ranges" "$(grep -c '/jobs-sitemap/u64-2.xml$' "$TRACE")" 1
expect "checks two additional public jobs" "$(grep -c '/en/jobs/' "$TRACE")" 4
expect "records HTTP status and duration by probe" "$(grep -c 'legacy_deep_21=200/0.125s' "$T/out")" 1
expect "does not log vacancy identifiers" "$(grep -c '10000000-0000' "$T/out")" 0
expect "next day is healthy" "$(TEST_EPOCH=259200 PREFIX=u64- run)" 0
expect "next day rotates to the next range" "$(grep -c '/jobs-sitemap/u64-3.xml$' "$TRACE")" 1
reset
for b in sparse below unknown; do
  expect "UUID index: $b volume" "$(PREFIX=u64- ONELINE=1 run "$b")" 1
  expect "UUID index: $b alerted on the ad count" "$(grep -c 'jobs_volume:' "$T/out")" 1
  expect "UUID index: $b raised an alert" "$(mails)" 1
  reset
done
expect "UUID shard failure is reported" "$(PREFIX=u64- ONELINE=1 run shard500)" 1
expect "the UUID shard was fetched" "$(grep -c jobs_shard:503 "$T/out")" 1
reset
expect "unknown shard version is not accepted" "$(PREFIX=u65- ONELINE=1 run)" 1
reset
expect "one-line job index with one shard: a problem" "$(ONELINE=1 run shards)" 1
expect "one-line job index with one shard: says jobs_shards:1" "$(grep -c 'jobs_shards:1' "$T/out")" 1

for b in canonical duplicatecanonical noindex hreflang missingda jobhreflang private shards shard500 root dashboard oauth status mainxml questionsxml questionsstatus; do
  reset
  expect "$b: a problem" "$(run "$b")" 1
  expect "$b: one alert" "$(mails)" 1
done

for pair in questionsroute:questions:xml questionslocale:questions:xml questionsreserved:questions:xml deepstatus:legacy_deep_21:503 firststatus:legacy_first:503 deepempty:legacy_deep_21_empty rotatexml:jobs_rotation_u64-2.xml:xml foreignjob:jobs_rotation_u64-2.xml:xml entity:jobs_shard:xml; do
  reset
  expect "${pair%%:*} is unhealthy" "$(PREFIX=u64- run "${pair%%:*}")" 1
  expect "${pair%%:*} identifies the failed probe" "$(grep -Fc "${pair#*:}" "$T/out")" 1
  expect "no foreign job was fetched" "$(grep -c 'other.invalid' "$TRACE")" 0
done

reset; run canonical >/dev/null
expect "same problem again: exit 1" "$(run canonical)" 1
expect "same problem again: still one alert" "$(mails)" 1
expect "cleared: healthy" "$(run)" 0
expect "cleared: one recovery message" "$(mails)" 2
expect "healthy again: no new mail" "$(run; mails)" "0
2"

echo "$N checks, $FAILS failed"
[ "$FAILS" = 0 ]
