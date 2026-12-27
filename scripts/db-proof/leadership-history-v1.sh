#!/usr/bin/env bash
# ============================================================================
# leadership-history-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Replays the repository's WHOLE migration chain up to 20261225100000, so the
# membership commands, their audit rows and the RLS policies are the real ones,
# then proves the read and its rollback. Only pg_cron (not installed here) may
# fail in the chain. SYNTHETIC ids only.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 54378 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=54378 bash scripts/db-proof/leadership-history-v1.sh
#
# Uses databases `lh_base` and `lh1` (dropped and rebuilt; PGPROOF_KEEP_BASE=1
# keeps the replayed base). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8 PGOPTIONS="--client-min-messages=warning"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261225100000_leadership_history_v1
UP="$REPO/supabase/migrations/$NAME.sql"; DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-54378}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
db() { psql -X -h "$HOST" -p "$PORT" -U "$1" -d "$2" -tA -q "${@:3}"; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
db postgres postgres -c "select 1" >/dev/null 2>&1 || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-92s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-92s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
clean() { sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(SET|CONTEXT|$)' | paste -sd' ' -; }
su() { printf '%s\n' "$1" | db postgres lh1 -f - 2>&1 | clean; }
as() { local pre="set role authenticated; set request.jwt.claim.sub = '$1';"
       [ "$1" = anon ] && pre="set role anon;"
       printf '%s\n%s\n' "$pre" "$2" | db authenticator lh1 -f - 2>&1 | clean; }
refused() { grep -qiE "$1" <<< "$2" && echo REFUSED || echo "ALLOWED: $2"; }

echo "== the real migration chain ===================================================="
if [ "${PGPROOF_KEEP_BASE:-}" != 1 ] || ! db postgres lh_base -c "select 1" >/dev/null 2>&1; then
  db postgres postgres -c "drop database if exists lh_base" -c "create database lh_base" || exit 1
  db postgres postgres -c "alter database lh_base set search_path = public, extensions" || exit 1
  db postgres lh_base -v ON_ERROR_STOP=1 -f "$HERE/team-roles-project-role-v1.prelude.sql" >/dev/null 2>"$TMP/e" || { cat "$TMP/e"; exit 1; }
  ran=0; bad=""
  for f in "$REPO"/supabase/migrations/*.sql; do
    [[ "$(basename "$f")" < "$NAME" ]] || continue
    ran=$((ran+1))
    db postgres lh_base -1 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$TMP/e" || {
      grep -q 'extension "pg_cron" is not available' "$TMP/e" || { bad="$bad $(basename "$f")"; grep -m1 ERROR "$TMP/e"; }; }
  done
  check "every migration before this one applies ($ran files; pg_cron alone excused)" "" "$bad"
fi
db postgres postgres -c "drop database if exists lh1" -c "create database lh1 template lh_base" || exit 1
db postgres postgres -c "alter database lh1 set search_path = public, extensions" || exit 1

p() { echo "a0000000-0000-4000-8000-00000000000$1"; }
OWN=$(p 1); MGR=$(p 2); OUT=$(p 3); ADM=$(p 4); NEW=$(p 5)
seed() { printf '%s\n' "$1" | db postgres lh1 -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$TMP/e" || { echo "SEED FAILED"; cat "$TMP/e"; exit 1; }; }
seed "insert into auth.users (id, email, email_confirmed_at) select ('a0000000-0000-4000-8000-00000000000'||n)::uuid, 'person'||n||'@example.invalid', now() from generate_series(1,5) n;"
seed "insert into public.profiles (id) select id from auth.users on conflict do nothing; update public.profiles set full_name = 'Person '||right(id::text,1), email = 'person'||right(id::text,1)||'@example.invalid', active_role = null where id::text like 'a0000000%';"
seed "insert into auth.identities (user_id, provider, identity_data) select id, 'google', jsonb_build_object('email', email, 'email_verified', true) from auth.users where id::text like 'a0000000%';"
seed "insert into public.companies (id, profile_id, legal_name) values ('d0000000-0000-4000-8000-000000000001','$OWN','Company One');"
ORG=$(su "select id from public.organizations where legacy_company_id = 'd0000000-0000-4000-8000-000000000001'")
seed "insert into public.organization_history_periods (organization_id, period_label, legal_entity_relation, basis, continuity, period_start, period_end, statement, created_by)
      values ('$ORG', 'Earlier name', 'not_asserted', 'owner_statement', 'continuous_business_history', '2015-01-01', '2019-12-31', 'internal note', '$OWN');"

shape() { db postgres lh1 -c "select p.oid::regprocedure, md5(pg_get_functiondef(p.oid)), coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x),'') from pg_proc p where pronamespace='public'::regnamespace and prokind='f' order by 1" \
                             -c "select indexdef from pg_indexes where schemaname='public' order by 1" \
                             -c "select tablename, policyname, qual, with_check from pg_policies where schemaname='public' order by 1,2"; }
shape > "$TMP/before"
db postgres lh1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "the migration applies" "" "$(grep -m1 ERROR "$TMP/e")"

# The real commands; then the clock of what they recorded is moved back (audit
# rows refuse a change, so only this throwaway database's triggers are bypassed).
mem() { su "select id from public.company_memberships where profile_id = '$1' and organization_id = '$ORG' order by created_at desc limit 1"; }
ask() { as "$OWN" "select public.membership_invite_v1('$ORG', 'person${1: -1}@example.invalid', '$2')"; }
invite() { ask "$1" "$2"; as "$1" "select public.membership_accept_v1('$(mem "$1")')"; }
back() { su "update public.company_memberships set accepted_at = accepted_at - interval '$2 days' where id = '$1'" >/dev/null; }
hist() { as "$1" "select relationship||':'||coalesce((current_date - started_on)::text,'?')||'-'||coalesce((current_date - ended_on)::text,'now') from public.my_leadership_history_v1()"; }

echo "== what the person reads ======================================================="
check "an owner by registration: the role, its start not claimed" "owner:?-now" "$(hist "$OWN")"
check "invited and accepted by the real commands" "invited accepted" "$(invite "$MGR" manager | paste -sd' ' -)"; M=$(mem "$MGR"); back "$M" 300
check "a manager by invitation: since the day it was accepted" "manager:300-now" "$(hist "$MGR")"
check "the change is made by the real command" "role_changed" "$(as "$OWN" "select public.membership_change_role_v1('$M', 'member')")"
su "set session_replication_role = replica; update public.audit_logs set occurred_at = occurred_at - interval '200 days' where entity_id = '$M' and action = 'membership_change_role'" >/dev/null
check "no longer a manager: the period stays" "manager:300-200" "$(hist "$MGR")"
as "$OWN" "select public.membership_change_role_v1('$M', 'manager')" >/dev/null
su "set session_replication_role = replica; update public.audit_logs set occurred_at = occurred_at - interval '100 days' where id = (select id from public.audit_logs where entity_id = '$M' and action = 'membership_change_role' order by occurred_at desc limit 1)" >/dev/null
check "a manager again: two periods, the member time between is no leadership" "manager:100-now manager:300-200" "$(hist "$MGR")"
check "the access ends by the real command" "revoked" "$(as "$OWN" "select public.membership_revoke_v1('$M')")"
su "update public.company_memberships set revoked_at = revoked_at - interval '10 days' where id = '$M'" >/dev/null
check "after the access ended the history is whole" "manager:100-10 manager:300-200" "$(hist "$MGR")"
check "and it names the organization, which the person can no longer open" "Company One 0" \
  "$(as "$MGR" "select distinct coalesce(display_name, legal_name) from public.my_leadership_history_v1()") $(as "$MGR" "select count(*) from public.organizations where id = '$ORG'")"
check "its stated earlier period too, without the internal note" "Earlier name" "$(as "$MGR" "select period_label from public.my_worked_organization_periods_v1(array['$ORG']::uuid[])")"
check "an administrator joins" "invited accepted" "$(invite "$ADM" admin | paste -sd' ' -)"; back "$(mem "$ADM")" 50
check "an administrator's access is not leadership" "" "$(hist "$ADM")"
check "a manager joins today" "invited accepted" "$(invite "$NEW" manager | paste -sd' ' -)"
N=$(mem "$NEW")
first_id=$(as "$NEW" "select episode_id from public.my_leadership_history_v1()")
check "an open accepted role is eligible for the organization's stated period" "1" \
  "$(as "$NEW" "select count(*) from public.my_worked_organization_periods_v1(array['$ORG']::uuid[])")"
check "the first role ends by a real same-day change" "role_changed" "$(as "$OWN" "select public.membership_change_role_v1('$N', 'member')")"
check "the finished episode keeps its cursor" "$first_id" "$(as "$NEW" "select episode_id from public.my_leadership_history_v1()")"
check "the manager role resumes by real command" "role_changed" "$(as "$OWN" "select public.membership_change_role_v1('$N', 'manager')")"
second_id=$(as "$NEW" "select episode_id from public.my_leadership_history_v1() where ended_on is null")
check "the resumed role ends today" "revoked" "$(as "$OWN" "select public.membership_revoke_v1('$N')")"
check "both same-day roles remain in the person's history" "manager:0-0 manager:0-0" "$(hist "$NEW")"
check "both episode cursors survive closure and are distinct lowercase hexadecimal text" "2" \
  "$(as "$NEW" "select count(distinct episode_id) from public.my_leadership_history_v1() where episode_id in ('$first_id','$second_id') and episode_id ~ '^[0-9a-f]{64}$'")"
check "ended same-day roles grant neither the organization's stated period nor management" "0 f" \
  "$(as "$NEW" "select count(*) from public.my_worked_organization_periods_v1(array['$ORG']::uuid[])") $(as "$NEW" "select public.manages_organization('$ORG')")"
check "a stranger is invited" "invited" "$(ask "$OUT" manager)"
check "an invitation nobody accepted is no history" "" "$(hist "$OUT")"
check "and declines" "declined" "$(as "$OUT" "select public.membership_decline_v1('$(mem "$OUT")')")"
check "nor a declined one" "" "$(hist "$OUT")"

echo "== who reads ==================================================================="
check "a stranger reads nothing of the organization's leaders or periods" " 0" "$(hist "$OUT") $(as "$OUT" "select count(*) from public.my_worked_organization_periods_v1(array['$ORG']::uuid[])")"
check "the owner reads only their own" "owner" "$(as "$OWN" "select string_agg(relationship, ',') from public.my_leadership_history_v1()")"
check "not signed in" "REFUSED REFUSED" "$(refused 'permission denied' "$(as anon "select * from public.my_leadership_history_v1()")") $(refused 'permission denied' "$(as anon "select * from public.my_worked_organization_periods_v1(array['$ORG']::uuid[])")")"
check "read-only: both are stable" "s s" "$(su "select string_agg(provolatile::text, ' ') from pg_proc where proname in ('my_leadership_history_v1','my_worked_organization_periods_v1')")"
check "the person still has no access to the organization" "f" "$(as "$MGR" "select public.manages_organization('$ORG')")"

check "only the wrappers may execute the internal episode read" "f f f" \
  "$(su "select has_function_privilege('authenticated','public._my_leadership_episodes_v1()','execute')::text || ' ' || has_function_privilege('anon','public._my_leadership_episodes_v1()','execute')::text || ' ' || has_function_privilege('service_role','public._my_leadership_episodes_v1()','execute')::text" | sed 's/false/f/g')"

echo "== complete personal history and separate organization eligibility ============="
OLDER_ORG=d0000000-0000-4000-8000-000000000002
seed "insert into public.organizations (owner_profile_id, id, organization_type, legal_name) values ('$OWN','$OLDER_ORG','company','Earlier organization');
      insert into public.organization_history_periods (organization_id, period_label, basis, created_by)
      values ('$OLDER_ORG','Old label','owner_statement','$OWN');
      insert into public.company_memberships (organization_id,profile_id,role,status,accepted_at,revoked_at,source)
      values ('$OLDER_ORG','$NEW','manager','revoked',current_date-4000,current_date-3997,'invite');"
check "the older multi-day role originally qualifies for its organization's earlier period" "1" \
  "$(as "$NEW" "select count(*) from public.my_worked_organization_periods_v1(array['$OLDER_ORG']::uuid[])")"
seed "insert into public.company_memberships (organization_id,profile_id,role,status,accepted_at,revoked_at,source)
      select '$ORG','$NEW','manager','revoked',current_date-(g*3+1),current_date-(g*3),'invite'
      from generate_series(1,1001) g;"
check "stable cursor pages traverse all episodes across the PostgREST default row limit" "1000|4|1004" \
  "$(as "$NEW" "with first_page as (select episode_id from public.my_leadership_history_v1() order by episode_id limit 1000),
      next_page as (select episode_id from public.my_leadership_history_v1()
                    where episode_id > (select max(episode_id) from first_page) order by episode_id limit 1000)
      select (select count(*) from first_page), (select count(*) from next_page),
             (select count(*) from (select episode_id from first_page union select episode_id from next_page) u)")"
check "the person's oldest role remains visible and the former organization eligibility cutoff holds" "1 0 1" \
  "$(as "$NEW" "select count(*) from public.my_leadership_history_v1() where organization_id = '$OLDER_ORG'") $(as "$NEW" "select count(*) from public.my_worked_organization_periods_v1(array['$OLDER_ORG']::uuid[])") $(as "$NEW" "select count(*) from public.my_worked_organization_periods_v1(array['$ORG']::uuid[])")"

# An exact tie for the last eligible slot must identify one stable organization.
TIE_ORG=d0000000-0000-4000-8000-000000000003
seed "insert into public.organizations (owner_profile_id, id, organization_type, legal_name) values ('$OWN','$TIE_ORG','company','Other tied organization');
      insert into public.organization_history_periods (organization_id, period_label, basis, created_by)
      values ('$TIE_ORG','Other label','owner_statement','$OWN');
      insert into public.company_memberships (organization_id,profile_id,role,status,accepted_at,revoked_at,source)
      select '$ORG','$ADM','manager','revoked',current_date-(g*3+1),current_date-(g*3),'invite'
      from generate_series(1,199) g;
      insert into public.company_memberships (id,organization_id,profile_id,role,status,accepted_at,revoked_at,source)
      values ('b0000000-0000-4000-8000-000000000002','$TIE_ORG','$ADM','manager','revoked',current_date-1001,current_date-1000,'invite'),
             ('b0000000-0000-4000-8000-000000000001','$OLDER_ORG','$ADM','manager','revoked',current_date-1001,current_date-1000,'invite');"
check "both tied roles are personal history, only the deterministic 200th slot grants organization periods" "2 Old label 0" \
  "$(as "$ADM" "select count(*) from public.my_leadership_history_v1() where organization_id in ('$OLDER_ORG','$TIE_ORG')") $(as "$ADM" "select period_label from public.my_worked_organization_periods_v1(array['$TIE_ORG','$OLDER_ORG']::uuid[])") $(as "$ADM" "select count(*) from public.my_worked_organization_periods_v1(array['$TIE_ORG']::uuid[])")"

echo "== a full audit log, both plan modes ==========================================="
seed "insert into public.audit_logs (action, entity, entity_id, payload) select case when g % 100 = 0 then 'membership_change_role' else 'other' end, 'company_memberships', gen_random_uuid(), '{\"result\":\"role_changed\",\"from_role\":\"manager\"}'::jsonb from generate_series(1, 300000) g; analyze public.audit_logs;"
CALL="select count(l.relationship) from (select set_config('request.jwt.claim.sub', %L, true) offset 0) s left join lateral (select * from public.my_leadership_history_v1()) l on true"
probe() { PGOPTIONS="--client-min-messages=notice" db postgres lh1 -v ON_ERROR_STOP=1 -v call="$CALL" -v terms="{$OWN,$MGR,$OUT}" -f "$HERE/plan-cache-probe.sql" 2>&1 | grep -o 'PROOF.*'; }
worst() { sed 's/.*worst_ms=//' | sort -g | tail -1; }
probe > "$TMP/p"; cat "$TMP/p"; W=$(worst < "$TMP/p")
check "ten calls each for an owner, a former manager and a stranger, every call under 50 ms (worst $W)" "6 t" "$(wc -l < "$TMP/p" | tr -d ' ') $(su "select $W < 50")"
su "drop index public.audit_logs_membership_role_change_idx" >/dev/null
echo "  without the index the worst call is $(probe | worst) ms"
su "create index audit_logs_membership_role_change_idx on public.audit_logs (entity_id, occurred_at) where action = 'membership_change_role'" >/dev/null

echo "== rollback ===================================================================="
db postgres lh1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$TMP/e"; check "the rollback runs" "" "$(grep -m1 ERROR "$TMP/e")"
shape > "$TMP/down"; check "the schema is exactly what it was" "" "$(diff "$TMP/before" "$TMP/down" | head -3)"
db postgres lh1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "and the migration applies again" "" "$(grep -m1 ERROR "$TMP/e")"

echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" = 0 ]
