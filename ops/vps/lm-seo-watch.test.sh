#!/bin/sh
# Synthetic test of lm-seo-watch.sh: a stub curl answers from this file, so it never reaches the network
# and sends no mail. Run from anywhere: sh lm-seo-watch.test.sh
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
W="$HERE/lm-seo-watch.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT INT TERM
R="$T/root"; M="$T/mail"; mkdir -p "$R" "$T/bin"; : > "$M"
FAILS=0; N=0

# The stub: -D headers, -o body, the last argument is the URL. BREAK names the one thing to serve wrong.
cat > "$T/bin/curl" <<'STUB'
#!/bin/sh
while [ $# -gt 0 ]; do
  case "$1" in
    -D) H="$2"; shift 2;;
    -o) O="$2"; shift 2;;
    -A|-w|--max-time) shift 2;;
    -sS) shift;;
    *) U="$1"; shift;;
  esac
done
B=https://labourmarket.ai
code=200; loc=""
page() {
  locales="lt en ru nl de pl sv da x-default"
  [ "${BREAK:-}" = missingda ] && locales="lt en ru nl de pl sv sv x-default"
  hl=""; for l in $locales; do hl="$hl<link rel=\"alternate\" hrefLang=\"$l\" href=\"$U\"/>"; done
  case "$U" in "$B"/en/jobs/*) [ "${BREAK:-}" = jobhreflang ] || hl="";; esac
  [ "${BREAK:-}" = hreflang ] && hl=""
  c="$U"; [ "${BREAK:-}" = canonical ] && c="$B/"
  r="index, follow"; [ "${BREAK:-}" = noindex ] && r="noindex"
  ads="29,001"
  [ "${BREAK:-}" = sparse ] && ads=30
  [ "${BREAK:-}" = below ] && ads="29,000"
  [ "${BREAK:-}" = unknown ] && ads="?"
  printf '<html><head><meta name="robots" content="%s"/><link rel="canonical" href="%s"/>%s</head><body><span data-testid="landing-market-line">%s active job adverts from external sources, listing 64,000 different employer names.</span></body></html>' "$r" "$c" "$hl" "$ads"
}
case "$U" in
  "$B/robots.txt") body='Sitemap: a
Sitemap: b
Sitemap: c';;
  "$B/sitemap.xml") body="<urlset><url><loc>$B/lt</loc></url></urlset>"; [ "${BREAK:-}" = private ] && body="$body<loc>$B/en/dashboard</loc>";;
  # ONELINE=1 serves the index as production does (2026-11-10): every <sitemap> on one line, no newline at all.
  "$B/jobs-sitemap.xml") nl="
"; [ "${ONELINE:-}" = 1 ] && nl=""
    body='<?xml version="1.0" encoding="UTF-8"?><sitemapindex>'; end=40; [ "${BREAK:-}" = sparse ] && end=29
    for i in $(seq 0 "$end"); do body="$body<sitemap><loc>$B/jobs-sitemap/${PREFIX:-}$i.xml</loc></sitemap>$nl"; done
    body="$body</sitemapindex>"; [ "${BREAK:-}" = shards ] && body="<sitemapindex><sitemap><loc>$B/jobs-sitemap/0.xml</loc></sitemap></sitemapindex>";;
  "$B"/jobs-sitemap/*) body="<url><loc>$B/en/jobs/a1</loc></url>
<url><loc>$B/en/jobs/a2</loc></url>"; [ "${BREAK:-}" = shard500 ] && { code=503; body=""; };;
  "$B/") code=301; loc="$B/lt"; [ "${BREAK:-}" = root ] && code=307; body="";;
  "$B/en/dashboard") code=307; loc="$B/en/auth/login"; body=""; [ "${BREAK:-}" = dashboard ] && code=200;;
  "$B/en/oauth/consent") body='<meta name="robots" content="noindex, nofollow"/>'; [ "${BREAK:-}" = oauth ] && body='<meta name="robots" content="index"/>';;
  https://www.labourmarket.ai/*) code=308; loc="$B/en"; body="";;
  https://app.labourmarket.ai/*) code=402; body="";;
  *) body=$(page); [ "${BREAK:-}" = status ] && [ "$U" = "$B/en/about" ] && code=500;;
esac
{ printf 'HTTP/1.1 %s\r\n' "$code"; [ -z "$loc" ] || printf 'location: %s\r\n' "$loc"; printf '\r\n'; } > "$H"
printf '%s' "$body" > "$O"
printf '%s' "$code"
STUB
chmod +x "$T/bin/curl"

run() { PATH="$T/bin:$PATH" BREAK="${1:-}" sh "$W" --root "$R" --mail-file "$M" --skip-access-check >"$T/out" 2>&1; echo $?; }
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
expect "one-line job index (production layout): healthy" "$(ONELINE=1 run)" 0
expect "one-line job index: no mail" "$(mails)" 0
reset
expect "UUID shard index: healthy" "$(PREFIX=u64- ONELINE=1 run)" 0
expect "UUID shard index: no mail" "$(mails)" 0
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

for b in canonical noindex hreflang missingda jobhreflang private shards shard500 root dashboard oauth status; do
  reset
  expect "$b: a problem" "$(run "$b")" 1
  expect "$b: one alert" "$(mails)" 1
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
