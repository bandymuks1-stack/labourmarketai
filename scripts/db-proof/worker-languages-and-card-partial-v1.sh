#!/usr/bin/env bash
# ============================================================================
# worker-languages-and-card-partial-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Replays the repository's WHOLE migration chain up to 20261223102200 (including
# 20261222160000, which production's save_worker_card comes from), then proves
# 20261223102200, 20261223102300 and both rollbacks. Only pg_cron (not installed
# here) may fail in the chain. SYNTHETIC ids only.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 58922 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=58922 bash scripts/db-proof/worker-languages-and-card-partial-v1.sh
#
# Optional: PGPROOF_POSTGREST=/path/to/postgrest also sends the refused save
# through a real PostgREST and proves that it answers once.
# Uses databases `wlcp_base` and `wlcp1` (dropped and rebuilt; PGPROOF_KEEP_BASE=1
# keeps the replayed base). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8 PGOPTIONS="--client-min-messages=warning"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
LANGS=20261223102200_worker_spoken_languages_iso639_v1
CARD=20261223102300_save_worker_card_partial_stamp_v1
M="$REPO/supabase/migrations"; R="$REPO/supabase/rollbacks"
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-58922}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
db() { psql -X -h "$HOST" -p "$PORT" -U "$1" -d "$2" -tA -q "${@:3}"; }
TMP="$(mktemp -d)"; API=""
trap '[ -n "$API" ] && kill "$API" 2>/dev/null; rm -rf "$TMP"' EXIT
db postgres postgres -c "select 1" >/dev/null 2>&1 || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-92s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-92s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
clean() { sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(SET|CONTEXT|LOCATION|$)' | head -1; }
su() { printf '%s\n' "$1" | db postgres wlcp1 -v ON_ERROR_STOP=1 -f - 2>&1 | clean; }
# An API request of a signed-in person ('' = nobody signed in, anon = the public role).
as() {
  local role=authenticated uid="$1"; [ "$1" = anon ] && { role=anon; uid=; }
  printf "\\set VERBOSITY verbose\nset role %s; select set_config('request.jwt.claim.sub','%s',false) \\gset x_\n%s\n" "$role" "$uid" "$2" \
    | db postgres wlcp1 -v ON_ERROR_STOP=1 -f - 2>&1 | clean
}
code() { [[ "$1" =~ ^([0-9A-Z]{5}):\  ]] && echo "${BASH_REMATCH[1]}" || echo "ACCEPTED: $1"; }
apply() { db postgres wlcp1 -v ON_ERROR_STOP=1 -f "$1" >/dev/null 2>"$TMP/e"; grep -m1 -oE 'ERROR:.*' "$TMP/e" | sed 's/ERROR: *//'; }

echo "== the real migration chain ===================================================="
if [ "${PGPROOF_KEEP_BASE:-}" != 1 ] || ! db postgres wlcp_base -c "select 1" >/dev/null 2>&1; then
  db postgres postgres -c "drop database if exists wlcp_base" -c "create database wlcp_base" || exit 1
  db postgres postgres -c "alter database wlcp_base set search_path = public, extensions" || exit 1
  db postgres wlcp_base -v ON_ERROR_STOP=1 -f "$HERE/team-roles-project-role-v1.prelude.sql" >/dev/null 2>"$TMP/e" || { cat "$TMP/e"; exit 1; }
  ran=0; bad=""
  for f in "$M"/*.sql; do
    [[ "$(basename "$f")" < "$LANGS" ]] || continue
    ran=$((ran+1))
    db postgres wlcp_base -1 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$TMP/e" || {
      grep -q 'extension "pg_cron" is not available' "$TMP/e" || { bad="$bad $(basename "$f")"; grep -m1 ERROR "$TMP/e"; }; }
  done
  check "every migration before these two applies ($ran files; pg_cron alone excused)" "" "$bad"
fi
fresh() {
  db postgres postgres -c "drop database if exists wlcp1" -c "create database wlcp1 template wlcp_base" || exit 1
  db postgres postgres -c "alter database wlcp1 set search_path = public, extensions" || exit 1
}
fresh
# What Supabase grants on every new function; a migration has to take it back.
su "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;"

P1=a0000000-0000-4000-8000-000000000001; P2=a0000000-0000-4000-8000-000000000002; NOW=a0000000-0000-4000-8000-000000000009
seed() {
  su "insert into auth.users (id, email, email_confirmed_at) select ('a0000000-0000-4000-8000-00000000000'||n)::uuid, 'person'||n||'@example.invalid', now() from unnest(array[1,2,9]) n;"
  su "insert into public.profiles (id) select id from auth.users on conflict do nothing;"
  su "insert into public.workers (profile_id, display_name) select id, 'Person' from public.profiles where id <> '$NOW' on conflict do nothing;"
  su "delete from public.workers where profile_id = '$NOW';"
}
check "the synthetic people are there" "" "$(seed)"

SIG6="public.save_worker_card(text,date,text,text[],int,int)"
SIG8="public.save_worker_card(text,date,text,text[],int,int,boolean,timestamptz)"
shape() { db postgres wlcp1 -c "select 'c', table_name::text, column_name::text, data_type::text, is_nullable::text from information_schema.columns where table_schema='public' and table_name in ('workers','worker_languages')
  union all select 'f', p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), p.proowner::regrole::text, coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a),'') from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind in ('f','p')
  union all select 'p', polrelid::regclass::text, polname, pg_get_expr(polqual,polrelid), coalesce(pg_get_expr(polwithcheck,polrelid),'') from pg_policy
  union all select 'r', c.relname, c.relkind::text, coalesce(array_to_string(c.relacl,','),''), '' from pg_class c where c.relnamespace='public'::regnamespace
  union all select 't', tgrelid::regclass::text, tgname, pg_get_triggerdef(oid), '' from pg_trigger where not tgisinternal
  union all select 'k', conrelid::regclass::text, conname, pg_get_constraintdef(oid), '' from pg_constraint where connamespace='public'::regnamespace order by 1,2,3,4,5"; }
changed() { diff "$1" "$2" | grep '^[<>]' | cut -d'|' -f1-3 | sed -E 's/^([<>]) /\1/; s/\|[0-9a-f]{32}$//' | sort -u | paste -sd' ' -; }
who() { su "select coalesce(string_agg(r, ',' order by r), 'none') from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r, '$1', 'execute')"; }
lang() { as "$1" "select case when public.save_worker_language_v1('$2','B1') is not null then 'saved' end"; }
langs() { su "select coalesce(string_agg(l.lang||':'||l.level, ',' order by l.lang), 'none') from public.worker_languages l join public.workers w on w.id = l.worker_id where w.profile_id = '$1'"; }

echo "== spoken languages: before ====================================================="
check "the twelve languages are saved" "saved" "$(lang $P1 lt)"
check "Turkish is refused today" "22023" "$(code "$(lang $P1 tr)")"
shape > "$TMP/0"

echo "== spoken languages: up ========================================================="
check "a live function that is not the expected one stops the migration" "save_worker_language_v1 is not the version this migration extends" "$(
  su "create or replace function public.save_worker_language_v1(p_lang text, p_level text) returns uuid language sql as 'select null::uuid'" >/dev/null
  apply "$M/$LANGS.sql" | sed 's/ (md5.*//')"
fresh; su "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;"; seed; lang $P1 lt >/dev/null
check "the migration applies" "" "$(apply "$M/$LANGS.sql")"
shape > "$TMP/1"
check "only the CHECK and the one writer change" "<f|save_worker_language_v1(text,text) <k|worker_languages|worker_languages_lang_check >f|save_worker_language_v1(text,text) >k|worker_languages|worker_languages_lang_check" "$(changed "$TMP/0" "$TMP/1")"
check "the writer's body differs from the live one in its list alone" "same" "$(
  norm() { python3 -c "import re,sys; print(re.sub(r\"p_lang not in\s*\([^)]*\)\", 'LIST', sys.stdin.read()))"; }
  a=$(db postgres wlcp_base -c "select prosrc from pg_proc where proname = 'save_worker_language_v1'" | norm)
  b=$(db postgres wlcp1 -c "select prosrc from pg_proc where proname = 'save_worker_language_v1'" | norm)
  [ "$a" = "$b" ] && grep -q LIST <<< "$a" && echo same || echo differs)"
check "who may call it is unchanged" "authenticated" "$(who 'public.save_worker_language_v1(text,text)')"
check "the languages already stored stay" "lt:B1" "$(langs $P1)"
check "the CHECK and the writer hold the same 183 codes, the twelve among them" "183|183|0|0" "$(su "
  with f as (select distinct m[1] c from pg_proc, regexp_matches(split_part(split_part(prosrc, 'p_lang not in (', 2), ')', 1), '''([a-z]{2})''', 'g') m where proname = 'save_worker_language_v1'),
       k as (select distinct m[1] c from pg_constraint, regexp_matches(pg_get_constraintdef(oid), '''([a-z]{2})''', 'g') m where conname = 'worker_languages_lang_check')
  select (select count(*) from f)||'|'||(select count(*) from k)||'|'||(select count(*) from (select * from f except select * from k) x)
         ||'|'||(select count(*) from unnest(array['en','lt','lv','et','nl','de','da','no','sv','pl','ru','uk']) u where u not in (select c from k))")"
check "Turkish, Romanian and Arabic are saved" "saved saved saved" "$(lang $P1 tr) $(lang $P1 ro) $(lang $P1 ar)"
check "saving one again changes its level, not the count" "ar:B1,lt:B1,ro:B1,tr:C1" "$(as $P1 "select public.save_worker_language_v1('tr','C1')" >/dev/null; langs $P1)"
check "a code outside ISO 639-1 is refused" "22023" "$(code "$(lang $P1 xx)")"
check "an unknown level is refused" "22023" "$(code "$(as $P1 "select public.save_worker_language_v1('tr','D1')")")"
check "a person without a worker profile is refused" "P0002" "$(code "$(lang $NOW tr)")"
check "nobody signed in is refused" "42501" "$(code "$(lang '' tr)")"
check "the public role cannot call it" "42501" "$(code "$(lang anon tr)")"
check "nobody writes the table directly" "42501" "$(code "$(as $P1 "insert into public.worker_languages (worker_id, lang, level) select id, 'fr', 'B1' from public.workers where profile_id = '$P1'")")"
check "another person's languages are untouched" "none" "$(langs $P2)"
check "applying it twice is refused" "save_worker_language_v1 is not the version this migration extends" "$(apply "$M/$LANGS.sql" | sed 's/ (md5.*//')"

echo "== work card: before ============================================================"
card() { su "select concat_ws('|', coalesce(availability_status,'-'), coalesce(available_from::text,'-'), coalesce(current_location_country,'-'), coalesce(preferred_countries::text,'-'), coalesce(salary_min_eur::text,'-'), coalesce(salary_max_eur::text,'-'), coalesce(pay_rate_min::text,'-'), coalesce(pay_rate_max::text,'-'), coalesce(pay_rate_unit,'-')) from public.workers where profile_id = '$1'"; }
stamp() { su "select coalesce(work_card_confirmed_at::text,'-') from public.workers where profile_id = '$1'"; }
version() { su "select updated_at::text from public.workers where profile_id = '$1'"; }
save() { as "$1" "select case when public.save_worker_card($2) is not null then 'saved' end"; }
save2() { as "$1" "select case when public.save_worker_card_v2($2) is not null then 'saved' end"; }
# The calls the app makes today, before and after: one and the same result.
walk() {
  save $P2 "p_availability_status => 'available', p_available_from => '2027-01-31', p_location_country => ' LT ', p_preferred_countries => array['NL','DE'], p_salary_min => 2000, p_salary_max => 3000" >/dev/null; card $P2
  save2 $P2 "p_pay_unit => 'hour', p_pay_min => 20.40, p_pay_max => 50, p_pay_basis => 'net'" >/dev/null; card $P2
  save $P2 "p_preferred_countries => array['SE']" >/dev/null; card $P2
  save2 $P2 "p_availability_status => 'busy'" >/dev/null; card $P2
  save $P2 "p_salary_min => 2100" >/dev/null; card $P2
  save2 $P2 "p_pay_unit => 'day', p_pay_max => 200" >/dev/null; card $P2
  save $P2 "p_salary_max => 2900" >/dev/null; card $P2
  save $P2 "p_preferred_countries => array[]::text[]" >/dev/null; card $P2
  code "$(save $P2 "p_availability_status => 'maybe'")"; code "$(save $NOW "p_salary_min => 1")"; code "$(save '' "p_salary_min => 1")"; code "$(save anon "p_salary_min => 1")"; code "$(save2 $NOW "p_pay_unit => 'hour', p_pay_min => 9")"
  s=$(stamp $P2); save2 $P2 "p_location_country => 'LV'" >/dev/null; [ "$s" != "$(stamp $P2)" ] && echo "v2 stamps"
  s=$(stamp $P2); save $P2 "" >/dev/null; [ "$s" != "$(stamp $P2)" ] && echo "an empty save stamps"
}
walk > "$TMP/walk0"
check "the live function replaces an hourly rate with a monthly figure" "busy|2027-01-31|LT|{SE}|2100|-|-|-|-" "$(sed -n 5p "$TMP/walk0")"
check "who may call it" "authenticated" "$(who "$SIG6")"
shape > "$TMP/2"

echo "== work card: up ================================================================"
check "a live function that is not the expected one stops the migration" "save_worker_card is not the version this migration extends" "$(
  db postgres postgres -c "drop database if exists wlcp2" -c "create database wlcp2 template wlcp1"
  { sed -n '/^create or replace function public.save_worker_card(/,/^\$\$;/p' "$M/20260608120000_worker_work_card.sql"; } | db postgres wlcp2 -v ON_ERROR_STOP=1 -f - >/dev/null
  db postgres wlcp2 -v ON_ERROR_STOP=1 -f "$M/$CARD.sql" 2>&1 | grep -oE 'save_worker_card is not[^(]*[^( ]'
  db postgres postgres -c "drop database wlcp2")"
# One open session: save_worker_card_v2 has its plan cached over the old signature.
check "an open session's cached save_worker_card_v2 goes on working through the change" "before after" "$(
  { printf "set role authenticated; select set_config('request.jwt.claim.sub','%s',false) \\\\gset x_\n" $P1
    for _ in 1 2 3 4 5 6; do echo "select public.save_worker_card_v2(p_location_country => 'EE') \\gset y_"; done
    echo "\\echo before"; echo "\\! psql -X -h $HOST -p $PORT -U postgres -d wlcp1 -q -v ON_ERROR_STOP=1 -f $M/$CARD.sql >$TMP/up 2>&1"
    echo "select public.save_worker_card_v2(p_location_country => 'FI') \\gset y_"; echo "\\echo after"; } \
  | db postgres wlcp1 -v ON_ERROR_STOP=1 -f - 2>&1 | paste -sd' ' -)"
check "the migration applied" "" "$(grep -m1 ERROR "$TMP/up")"
check "and that session's save was stored" "FI" "$(card $P1 | cut -d'|' -f3)"
shape > "$TMP/3"
check "one function changes its signature; nothing else changes" "<f|save_worker_card(text,date,text,text[],integer,integer) >f|save_worker_card(text,date,text,text[],integer,integer,boolean,timestamp with time zone)" "$(changed "$TMP/2" "$TMP/3")"
check "there is one save_worker_card, not two" "1" "$(su "select count(*) from pg_proc where proname = 'save_worker_card'")"
check "who may call it is unchanged (service_role and anon may not)" "authenticated" "$(who "$SIG8")"
walk > "$TMP/walk1"
check "every call the app makes today gives the same result as before" "" "$(diff "$TMP/walk0" "$TMP/walk1" | head -3)"

echo "== work card: a partial save ===================================================="
save $P1 "p_availability_status => 'available', p_location_country => 'LT', p_preferred_countries => array['NL']" >/dev/null
save2 $P1 "p_pay_unit => 'hour', p_pay_min => 20.4" >/dev/null
S=$(stamp $P1); V=$(version $P1)
check "one confirmed country is saved" "saved available|-|LT|{NL,DE}|-|-|20.40|-|hour" "$(save $P1 "p_preferred_countries => array['NL','DE'], p_stamp_confirmed => false, p_expected_updated_at => '$V'") $(card $P1)"
check "the card's confirmation date stays; the row's version moves" "same moved" "$([ "$S" = "$(stamp $P1)" ] && echo same) $([ "$V" != "$(version $P1)" ] && echo moved)"
B=$(card $P1); N=$(version $P1)
check "the version read before that save is refused" "PT409" "$(code "$(save $P1 "p_location_country => 'TR', p_stamp_confirmed => false, p_expected_updated_at => '$V'")")"
check "and nothing was written" "same same same" "$([ "$B" = "$(card $P1)" ] && echo same) $([ "$N" = "$(version $P1)" ] && echo same) $([ "$S" = "$(stamp $P1)" ] && echo same)"
check "the same version cut to milliseconds is refused (it must be passed back as read)" "PT409" "$(
  su "update public.workers set updated_at = now() where profile_id = '$P1'" >/dev/null
  as $P1 "select public.save_worker_card(p_expected_updated_at => (select date_trunc('milliseconds', updated_at) - case when updated_at = date_trunc('milliseconds', updated_at) then interval '1 microsecond' else interval '0' end from public.workers where profile_id = '$P1'))" | cut -c1-5)"
check "any other write to the row also refuses the older version" "PT409" "$(V=$(version $P1); as $P1 "select public.confirm_worker_card()" >/dev/null; code "$(save $P1 "p_location_country => 'TR', p_expected_updated_at => '$V'")")"
S=$(stamp $P1)
check "a checked full save with the current version is stored and stamps" "saved stamped" "$(save $P1 "p_location_country => 'LV', p_expected_updated_at => '$(version $P1)'") $([ "$S" != "$(stamp $P1)" ] && echo stamped)"
S=$(stamp $P1)
check "a null stamp flag means the default: it stamps" "saved stamped" "$(save $P1 "p_location_country => 'LV', p_stamp_confirmed => null") $([ "$S" != "$(stamp $P1)" ] && echo stamped)"
S=$(stamp $P1)
check "a partial save with a monthly figure still replaces the hourly rate" "saved available|-|LV|{NL,DE}|2100|-|-|-|- same" "$(save $P1 "p_salary_min => 2100, p_stamp_confirmed => false") $(card $P1) $([ "$S" = "$(stamp $P1)" ] && echo same)"
check "the new parameters open nothing: no profile, nobody, the public role" "P0002 42501 42501" "$(code "$(save $NOW "p_stamp_confirmed => false")") $(code "$(save '' "p_stamp_confirmed => false")") $(code "$(save anon "p_stamp_confirmed => false")")"
V=$(version $P1)
check "of two checked saves at once one is stored and one is refused" "saved PT409 {NL,SE}" "$(
  (as $P1 "begin; select public.save_worker_card(p_preferred_countries => array['NL','SE'], p_stamp_confirmed => false, p_expected_updated_at => '$V') \\gset y_
     select pg_sleep(1) \\gset z_
     commit; select 'saved';" > "$TMP/r1") & sleep 0.4
  second=$(code "$(save $P1 "p_preferred_countries => array['NL','FI'], p_stamp_confirmed => false, p_expected_updated_at => '$V'")"); wait
  echo "$(cat "$TMP/r1") $second $(card $P1 | cut -d'|' -f4)")"
check "another person's card is untouched by all of it" "$(su "select md5(to_jsonb(w)::text) from public.workers w where profile_id = '$P2'")" "$(save $P1 "p_location_country => 'LT', p_stamp_confirmed => false" >/dev/null; su "select md5(to_jsonb(w)::text) from public.workers w where profile_id = '$P2'")"
check "applying it twice is refused" "save_worker_card is not the version this migration extends" "$(apply "$M/$CARD.sql" | sed 's/ (md5.*//')"

if [ -n "${PGPROOF_POSTGREST:-}" ]; then
  echo "== through a real PostgREST ($("$PGPROOF_POSTGREST" --version)) ================"
  printf 'db-uri = "postgres://postgres@%s:%s/wlcp1"\ndb-schemas = "public"\ndb-anon-role = "authenticated"\nserver-host = "127.0.0.1"\nserver-port = 58923\n' "$HOST" "$PORT" > "$TMP/api.conf"
  # The signed-in person, as a setting of the API's own test connection.
  db postgres postgres -c "alter database wlcp1 set request.jwt.claim.sub = '$P1'"
  "$PGPROOF_POSTGREST" "$TMP/api.conf" > "$TMP/api.log" 2>&1 & API=$!
  for _ in $(seq 60); do grep -q 'Schema cache loaded in' "$TMP/api.log" && break; sleep 0.5; done
  call() { curl -s --noproxy '*' -m 5 -o "$TMP/body" -w '%{http_code}' "http://127.0.0.1:58923/rpc/$1" -H 'content-type: application/json' -d "$2"; }
  check "a save with the six old names" "200" "$(call save_worker_card '{"p_availability_status":null,"p_available_from":null,"p_location_country":"LT","p_preferred_countries":null,"p_salary_min":null,"p_salary_max":null}')"
  check "a save with an hourly rate" "200" "$(call save_worker_card_v2 '{"p_pay_unit":"hour","p_pay_min":21.5}')"
  check "a partial save with the version as the API gave it" "200" "$(
    V=$(curl -s --noproxy '*' "http://127.0.0.1:58923/workers?select=updated_at&profile_id=eq.$P1" | sed 's/.*"updated_at":"\([^"]*\)".*/\1/')
    call save_worker_card "{\"p_location_country\":\"LV\",\"p_stamp_confirmed\":false,\"p_expected_updated_at\":\"$V\"}")"
  check "a stale one is answered at once with 409, not repeated" "409 PT409" "$(call save_worker_card '{"p_location_country":"TR","p_stamp_confirmed":false,"p_expected_updated_at":"2020-01-01T00:00:00Z"}') $(grep -o 'PT409' "$TMP/body")"
  kill "$API"; wait "$API" 2>/dev/null; API=""
  db postgres postgres -c "alter database wlcp1 reset request.jwt.claim.sub"
fi

echo "== rollbacks ===================================================================="
check "the card's rollback runs with the changed cards stored" "" "$(apply "$R/$CARD.down.sql")"
shape > "$TMP/4"
check "the schema, the body and the grants are exactly what they were" "" "$(changed "$TMP/2" "$TMP/4")"
walk > "$TMP/walk2"
check "and every call gives the result it gave before" "" "$(diff "$TMP/walk0" "$TMP/walk2" | head -3)"
check "a second run is refused" "save_worker_card is not the version this rollback undoes" "$(apply "$R/$CARD.down.sql" | sed 's/ (md5.*//')"
check "the migration applies again after its rollback" "" "$(apply "$M/$CARD.sql"; apply "$R/$CARD.down.sql")"
check "the languages' rollback refuses while Turkish is stored" "rollback refused: 3 worker language row(s) outside the 12 codes" "$(apply "$R/$LANGS.down.sql")"
check "and deleted nothing" "ar:B1,lt:B1,ro:B1,tr:C1" "$(langs $P1)"
for l in tr ro ar; do as $P1 "select public.remove_worker_language_v1('$l')" >/dev/null; done
check "without such a row it runs" "" "$(apply "$R/$LANGS.down.sql")"
shape > "$TMP/5"
check "the schema is exactly what it was at the start" "" "$(changed "$TMP/0" "$TMP/5")"
db postgres postgres -c "drop database wlcp1"

echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" = 0 ]
