#!/usr/bin/env bash
# ============================================================================
# team-roles-project-role-v1 - REAL PostgreSQL proof (throwaway local PG16, no Docker, no Supabase).
# Replays the repository's WHOLE migration chain up to 20261223080000, so the
# RLS policies, can_manage_project, assign_worker_to_project and the rest are
# the real ones, then proves the migration and its rollback. Only pg_cron (not
# installed here) may fail in the chain. SYNTHETIC ids only.
#
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 54377 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=54377 bash scripts/db-proof/team-roles-project-role-v1.sh
#
# Uses databases `trpr_base` and `trpr1` (dropped and rebuilt; PGPROOF_KEEP_BASE=1
# keeps the replayed base). Refuses non-local hosts.
# ============================================================================
set -uo pipefail
export PGCLIENTENCODING=UTF8 PGOPTIONS="--client-min-messages=warning"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261223080000_team_roles_project_role_v1
UP="$REPO/supabase/migrations/$NAME.sql"; DOWN="$REPO/supabase/rollbacks/$NAME.down.sql"
HOST=${PGPROOF_HOST:-127.0.0.1}; PORT=${PGPROOF_PORT:-54377}
case "$HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host $HOST"; exit 2;; esac
db() { psql -X -h "$HOST" -p "$PORT" -U "$1" -d "$2" -tA -q "${@:3}"; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
db postgres postgres -c "select 1" >/dev/null 2>&1 || { echo "cannot reach postgres on $PORT"; exit 2; }

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then printf '  PASS  %-88s %s\n' "$1" "$3"; pass=$((pass+1));
          else printf '  FAIL  %-88s\n        expected=%s\n        actual  =%s\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
clean() { sed 's/^psql:<stdin>:[0-9]*: //; s/^ERROR: *//' | grep -vE '^(SET|CONTEXT|$)' | head -1; }
su() { printf '%s\n' "$1" | db postgres trpr1 -f - 2>&1 | clean; }
as() { local who="$1" pre="set role authenticated; set request.jwt.claim.sub = '$1';"   # an API request
       [ "$who" = anon ] && pre="set role anon;"
       printf '%s\n%s\n' "$pre" "$2" | db authenticator trpr1 -f - 2>&1 | clean; }
refused() { grep -qiE "$1" <<< "$2" && echo REFUSED || echo "ALLOWED: $2"; }

echo "== the real migration chain ===================================================="
if [ "${PGPROOF_KEEP_BASE:-}" != 1 ] || ! db postgres trpr_base -c "select 1" >/dev/null 2>&1; then
  db postgres postgres -c "drop database if exists trpr_base" -c "create database trpr_base" || exit 1
  db postgres postgres -c "alter database trpr_base set search_path = public, extensions" || exit 1
  db postgres trpr_base -v ON_ERROR_STOP=1 -f "$HERE/team-roles-project-role-v1.prelude.sql" >/dev/null 2>"$TMP/e" || { cat "$TMP/e"; exit 1; }
  ran=0; bad=""
  for f in "$REPO"/supabase/migrations/*.sql; do
    [[ "$(basename "$f")" < "$NAME" ]] || continue
    ran=$((ran+1))
    db postgres trpr_base -1 -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"$TMP/e" || {
      grep -q 'extension "pg_cron" is not available' "$TMP/e" || { bad="$bad $(basename "$f")"; grep -m1 ERROR "$TMP/e"; }; }
  done
  check "every migration before this one applies ($ran files; pg_cron alone excused)" "" "$bad"
fi
db postgres postgres -c "drop database if exists trpr1" -c "create database trpr1 template trpr_base" || exit 1
db postgres postgres -c "alter database trpr1 set search_path = public, extensions" || exit 1

OWN=a0000000-0000-4000-8000-000000000001   # owns the company, project P1 / P2 and the team
MGR=a0000000-0000-4000-8000-000000000002   # a manager of that company
W1=a0000000-0000-4000-8000-000000000003    # works on P1, member of the team
W2=a0000000-0000-4000-8000-000000000004    # works on P1, member of the team
OUT=a0000000-0000-4000-8000-000000000005   # a stranger: owns another company
P1=c0000000-0000-4000-8000-000000000001
P2=c0000000-0000-4000-8000-000000000002

seed() { printf '%s\n' "$1" | db postgres trpr1 -v ON_ERROR_STOP=1 -f - >/dev/null 2>"$TMP/e" || { echo "SEED FAILED"; cat "$TMP/e"; exit 1; }; }
seed "insert into auth.users (id, email, email_confirmed_at) select ('a0000000-0000-4000-8000-00000000000'||n)::uuid, 'person'||n||'@example.invalid', now() from generate_series(1,5) n;" 
seed "insert into public.profiles (id) select id from auth.users on conflict do nothing; update public.profiles set full_name = 'Person '||right(id::text,1), active_role = null where id::text like 'a0000000%';"
seed "insert into public.workers (profile_id, display_name) select id, full_name from public.profiles on conflict do nothing;"
seed "insert into public.companies (id, profile_id, legal_name) values ('d0000000-0000-4000-8000-000000000001','$OWN','Company One'),('d0000000-0000-4000-8000-000000000002','$OUT','Company Two');"
ORG=$(su "select id from public.organizations where legacy_company_id = 'd0000000-0000-4000-8000-000000000001'")
WID1=$(su "select id from public.workers where profile_id = '$W1'"); WID2=$(su "select id from public.workers where profile_id = '$W2'")
seed "insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, hash_self) values ('$MGR','$ORG','manager','h1');"
seed "insert into public.company_workers (company_id, worker_id, status) select 'd0000000-0000-4000-8000-000000000001', id, 'active' from public.workers where profile_id in ('$W1','$W2');"
seed "insert into public.projects (id, company_id, organization_id, title, status) values ('$P1','d0000000-0000-4000-8000-000000000001','$ORG','Project One','live'),('$P2','d0000000-0000-4000-8000-000000000001','$ORG','Project Two','live');"
check "the owner creates the team through create_team_v1" "created" "$(as $OWN "select public.create_team_v1('Team One')")"
TEAM=$(su "select id from public.organizations where organization_type = 'team'")
seed "insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, hash_self) values ('e0000000-0000-4000-8000-000000000001','$W1','$TEAM','employee','h2'),('e0000000-0000-4000-8000-000000000002','$W2','$TEAM','employee','h3');"
E1=e0000000-0000-4000-8000-000000000001; E2=e0000000-0000-4000-8000-000000000002
EMP=$(su "select id from public.engagement_contexts where profile_id = '$MGR' and organization_id = '$ORG'")
assign() { as "$1" "select public.assign_worker_to_project('$2','$3')"; }
A1=$(assign $OWN $P1 $W1); A2=$(assign $OWN $P1 $W2)

shape() { db postgres trpr1 -c "select 'c', table_name, column_name, data_type, is_nullable from information_schema.columns where table_schema='public' and table_name in ('engagement_contexts','project_worker_assignments')
  union all select 'f', p.proname, md5(p.prosrc), p.prosecdef::text, coalesce(array_to_string(p.proacl,','),'') from pg_proc p where p.pronamespace='public'::regnamespace
  union all select 'p', polrelid::regclass::text, polname, pg_get_expr(polqual,polrelid), coalesce(pg_get_expr(polwithcheck,polrelid),'') from pg_policy
  union all select 'r', c.relname, c.relkind::text, coalesce(array_to_string(c.relacl,','),''), '' from pg_class c where c.relnamespace='public'::regnamespace
  union all select 't', tgrelid::regclass::text, tgname, pg_get_triggerdef(oid), '' from pg_trigger where not tgisinternal
  union all select 'k', conrelid::regclass::text, conname, pg_get_constraintdef(oid), '' from pg_constraint where connamespace='public'::regnamespace order by 1,2,3,4,5"; }
rows() { su "select md5(string_agg(x, '|' order by x)) from (select to_jsonb(e)::text x from public.engagement_contexts e union all select to_jsonb(a)::text from public.project_worker_assignments a) s"; }
shape > "$TMP/before"; R0=$(rows)

echo "== up =========================================================================="
db postgres trpr1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "the migration applies" "" "$(grep -m1 ERROR "$TMP/e")"
db postgres trpr1 -v ON_ERROR_STOP=1 -f "$UP" >/dev/null 2>"$TMP/e"; check "and applies again without an error" "" "$(grep -m1 ERROR "$TMP/e")"
shape > "$TMP/after"
check "no policy, table grant, constraint or function that existed is changed" "" "$(grep -vxFf "$TMP/after" "$TMP/before" | head -1)"
check "no policy is added" "0" "$(comm -13 <(sort "$TMP/before") <(sort "$TMP/after") | grep -c '^p|')"
check "nobody has a role" "0|0" "$(su "select (select count(*) from public.engagement_contexts where team_role is not null)||'|'||(select count(*) from public.project_worker_assignments where project_role is not null)")"
check "only the two functions are callable, by signed-in people only" "set_project_person_role_v1,set_team_member_role_v1" \
  "$(su "select string_agg(proname, ',' order by proname) from pg_proc where proname in ('set_project_person_role_v1','set_team_member_role_v1','project_role_starts_empty_trg') and has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')")"

team() { as "$1" "select public.set_team_member_role_v1('$2', $3)"; }
proj() { as "$1" "select public.set_project_person_role_v1('$2', $3)"; }
troles() { su "select string_agg(coalesce(team_role,'-'), ',' order by id) from public.engagement_contexts where organization_id = '$TEAM' and relationship_slug = 'employee'"; }
prole() { su "select status||':'||coalesce(project_role,'-') from public.project_worker_assignments where id = '$1'"; }

echo "== a role in a team ============================================================"
check "the team's owner names a lead" "set" "$(team $OWN $E1 "'lead'")"
check "the same again changes nothing" "unchanged" "$(team $OWN $E1 "'lead'")"
check "a new lead takes the place of the first" "set lead: member,lead" "$(team $OWN $E2 "'lead'") lead: $(troles)"
check "a role outside the list is refused" "invalid_role" "$(team $OWN $E1 "'boss'")"
check "a role can be taken back to not set" "set member,-" "$(team $OWN $E2 "null") $(troles)"
team $OWN $E1 "'lead'" >/dev/null
for who in "$MGR:a manager of the company" "$W1:the lead" "$W2:a member" "$OUT:a stranger"; do
  check "${who#*:} cannot set a team role" "not_found lead,-" "$(team "${who%%:*}" $E2 "'member'") $(troles)"
done
check "an engagement of a company is not a team membership" "not_found" "$(team $OWN "$EMP" "'lead'")"
check "an id that does not exist gets the same answer" "not_found" "$(team $OWN 00000000-0000-4000-8000-0000000000ff "'lead'")"
check "without a person: refused" "REFUSED" "$(refused 'Not authenticated' "$(as '' "select public.set_team_member_role_v1('$E1','lead')")")"
check "without signing in: refused" "REFUSED" "$(refused 'permission denied' "$(as anon "select public.set_team_member_role_v1('$E1','lead')")")"
check "nobody writes the column directly, not even the owner" "REFUSED" "$(refused 'permission denied' "$(as $OWN "update public.engagement_contexts set team_role = 'lead'")")"
check "two leads at once end with one" "1" "$(
  (as $OWN "begin; select public.set_team_member_role_v1('$E2','lead'); select pg_sleep(1); commit;" >/dev/null) & sleep 0.4
  as $OWN "select public.set_team_member_role_v1('$E1','lead')" > "$TMP/race"; wait
  su "select count(*) from public.engagement_contexts where organization_id = '$TEAM' and team_role = 'lead'")"
check "and the second caller got an answer, not an error" "set lead,member" "$(cat "$TMP/race") $(troles)"

echo "== a role on a project ========================================================="
check "the owner says what a person does" "set active:Site foreman" "$(proj $OWN $A1 "E'  Site \n foreman '") $(prole $A1)"
check "a manager of the company does too" "set active:Welder" "$(proj $MGR $A2 "'Welder'") $(prole $A2)"
check "the same again changes nothing" "unchanged" "$(proj $OWN $A2 "' Welder '")"
check "80 characters fit" "set" "$(proj $OWN $A2 "repeat('ž',80)")"
check "81 do not" "invalid_role" "$(proj $OWN $A2 "repeat('ž',81)")"
check "empty words take the role away" "set active:-" "$(proj $OWN $A2 "'  '") $(prole $A2)"
proj $OWN $A2 "'Welder'" >/dev/null
for who in "$W1:the person" "$W2:a colleague" "$OUT:a stranger"; do
  check "${who#*:} cannot set it" "not_found active:Site foreman" "$(proj "${who%%:*}" $A1 "'Director'") $(prole $A1)"
done
check "without a person: refused" "REFUSED" "$(refused 'Not authenticated' "$(as '' "select public.set_project_person_role_v1('$A1','x')")")"
check "without signing in: refused" "REFUSED" "$(refused 'permission denied' "$(as anon "select public.set_project_person_role_v1('$A1','x')")")"
check "nobody writes the column directly" "REFUSED" "$(refused 'permission denied' "$(as $OWN "update public.project_worker_assignments set project_role = 'x'")")"

echo "== who reads the roles (the policies that were there) =========================="
pr() { as "$1" "select coalesce(string_agg(project_role, ',' order by project_role), 'none') from public.project_worker_assignments"; }
tr_() { as "$1" "select coalesce(string_agg(team_role, ',' order by team_role), 'none') from public.engagement_contexts"; }
check "the project's owner reads both roles" "Site foreman,Welder" "$(pr $OWN)"
check "a manager reads both" "Site foreman,Welder" "$(pr $MGR)"
check "the person reads their own only" "Site foreman" "$(pr $W1)"
check "a colleague reads their own only" "Welder" "$(pr $W2)"
check "a stranger reads none" "none" "$(pr $OUT)"
check "not signed in reads none" "REFUSED" "$(refused 'permission denied' "$(pr anon)")"
check "the team's owner reads the team's roles" "lead,member" "$(tr_ $OWN)"
check "a member reads their own" "lead" "$(tr_ $W1)"
check "a stranger reads none" "none" "$(tr_ $OUT)"

echo "== a role is a label and gives no rights ======================================="
check "the lead manages neither the team nor the project, and sees no colleague" "false|false|1" \
  "$(as $W1 "select public.manages_organization('$TEAM')||'|'||public.can_manage_project('$P1')||'|'||(select count(*) from public.project_worker_assignments)")"
check "no function but the writers and the trigger reads a role" "project_role_starts_empty_trg,set_project_person_role_v1,set_team_member_role_v1" \
  "$(su "select string_agg(proname, ',' order by proname) from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ '\m(team_role|project_role)\M'")"

echo "== a role ends with the assignment ============================================="
as $OWN "select public.end_worker_project_assignment('$P1','$W1')" >/dev/null
check "the ended row keeps the role as a record" "ended:Site foreman" "$(prole $A1)"
check "an ended assignment takes no new role" "not_found" "$(proj $OWN $A1 "'Other'")"
A3=$(assign $OWN $P2 $W1)
check "a move to another project starts without a role" "active:-" "$(prole "$A3")"
check "opening the assignment again is the same row, without the old role" "$A1 active:-" "$(assign $OWN $P1 $W1) $(prole $A1)"
check "assigning somebody who is already there keeps the role" "$A2 active:Welder" "$(assign $OWN $P1 $W2) $(prole $A2)"
check "a row pointed at another project loses it" "active:-" "$(su "begin; delete from public.project_worker_assignments where id = '$A3'; update public.project_worker_assignments set project_id = '$P2' where id = '$A2'; select status||':'||coalesce(project_role,'-') from public.project_worker_assignments where id = '$A2'; rollback;")"
check "a row pointed at another person loses it" "active:-" "$(su "begin; delete from public.project_worker_assignments where id = '$A1'; update public.project_worker_assignments set worker_id = '$WID1' where id = '$A2'; select status||':'||coalesce(project_role,'-') from public.project_worker_assignments where id = '$A2'; rollback;")"
as $OWN "select public.end_org_membership_v1('$E1', null)" >/dev/null
check "a lead who left the team is no longer a lead anywhere active" "0" "$(su "select count(*) from public.engagement_contexts where organization_id = '$TEAM' and team_role = 'lead' and status = 'active'")"
su "insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, hash_self) values ('e0000000-0000-4000-8000-000000000003','$W1','$TEAM','employee','h4');"
check "joining again is a new membership without a role, and it can be named" "- set" "$(su "select coalesce(team_role,'-') from public.engagement_contexts where id = 'e0000000-0000-4000-8000-000000000003'") $(team $OWN e0000000-0000-4000-8000-000000000003 "'lead'")"
check "every change is in the audit log, with the earlier value and the lead it replaced" "7|3" "$(su "select count(*) filter (where payload ? 'from' and payload ? 'to')||'|'||count(payload->>'lead_before_engagement_id') from public.audit_logs where action = 'set_team_member_role_v1'")"
as $OWN "select public.set_team_member_role_v1('$E2', null)" >/dev/null
check "a disbanded team takes no role" "disbanded not_found" "$(as $OWN "select public.disband_team_v1('$TEAM')") $(team $OWN $E2 "'lead'")"

echo "== rollback ===================================================================="
db postgres trpr1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$TMP/e"
check "it refuses while a role is stored" "REFUSED" "$(refused 'ROLLBACK REFUSED' "$(cat "$TMP/e")")"
check "and changed nothing" "active:Welder" "$(prole $A2)"
su "update public.project_worker_assignments set project_role = null; update public.engagement_contexts set team_role = null;"
db postgres trpr1 -v ON_ERROR_STOP=1 -f "$DOWN" >/dev/null 2>"$TMP/e"; check "with no role stored it runs" "" "$(grep -m1 ERROR "$TMP/e")"
shape > "$TMP/down"
check "the schema is exactly what it was" "" "$(diff "$TMP/before" "$TMP/down" | head -1)"
db postgres postgres -c "drop database trpr1" -c "create database trpr1 template trpr_base" || exit 1

echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" = 0 ]
