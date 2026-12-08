#!/usr/bin/env bash
# workers_select own row first (20261208170000): REAL PostgreSQL proof on a
# THROWAWAY local PG16 (no Docker, no Supabase). Each role reads public.workers
# under RLS BEFORE -> AFTER (forward migration verbatim) -> ROLLBACK (rollback
# verbatim) -> RE-APPLY; every phase must return the identical visible rows.
# Also: the forward drift guard refuses a drifted policy, the rollback guard
# refuses a body neither file wrote, and rollback restores production's exact
# pg_policies row.
#   initdb -D $DIR/data -U postgres --auth=trust -E UTF8
#   pg_ctl -D $DIR/data -o "-p 58437 -c listen_addresses=127.0.0.1" -l $DIR/pg.log start
#   PGPROOF_HOST=127.0.0.1 PGPROOF_PORT=58437 bash scripts/db-proof/workers-select-self-first.sh
# Uses database `wsf` (dropped and rebuilt). Refuses non-local hosts.
set -uo pipefail
export PGCLIENTENCODING=UTF8
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; REPO="$(cd "$HERE/../.." && pwd)"
NAME=20261208170000_workers_select_self_first_v1
LFD="$(mktemp -d)"
tr -d '\r' < "$REPO/supabase/migrations/$NAME.sql" > "$LFD/up.sql"
tr -d '\r' < "$REPO/supabase/rollbacks/$NAME.down.sql" > "$LFD/down.sql"
PGPROOF_HOST=${PGPROOF_HOST:-127.0.0.1}; PGPROOF_PORT=${PGPROOF_PORT:-58437}
case "$PGPROOF_HOST" in 127.0.0.1|localhost|/*) ;; *) echo "refusing non-local host"; exit 2;; esac
ADMINP="psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d postgres -tA -q"
PSQL="psql -h $PGPROOF_HOST -p $PGPROOF_PORT -U postgres -d wsf -tA -q"
$ADMINP -c "drop database if exists wsf" -c "create database wsf" >/dev/null 2>&1
$PSQL -v ON_ERROR_STOP=1 -f "$HERE/workers-select-self-first.prelude.sql" >/dev/null 2>"$LFD/err" || { echo "BASELINE FAILED"; cat "$LFD/err"; exit 1; }

OWN=a0000000-0000-0000-0000-000000000001   # worker reading their OWN row (W1, also on A's roster)
MEM=a0000000-0000-0000-0000-000000000002   # manager member of organization A
OTH=a0000000-0000-0000-0000-000000000003   # owner-role member of another organization B
CO=a0000000-0000-0000-0000-000000000004    # profile owner of company A
AG=a0000000-0000-0000-0000-000000000005    # agency owner
ADM=a0000000-0000-0000-0000-000000000006   # platform admin
BK=a0000000-0000-0000-0000-000000000007    # owner of an accepted booking of W5
STR=a0000000-0000-0000-0000-000000000008   # signed-in stranger
W2P=a0000000-0000-0000-0000-000000000009   # owner of W2
P7=a0000000-0000-0000-0000-0000000000a7    # W7's person, engagement context in A
w() { printf 'b0000000-0000-0000-0000-00000000000%s' "$1"; }
$PSQL -v ON_ERROR_STOP=1 >/dev/null <<SQL || { echo "seed FAILED"; exit 1; }
insert into profiles (id, role) values ('$OWN','user'),('$MEM','user'),('$OTH','user'),('$CO','user'),('$AG','user'),
  ('$ADM','admin'),('$BK','user'),('$STR','user'),('$W2P','user'),('$P7','user');
insert into workers values ('$(w 1)','$OWN'),('$(w 2)','$W2P'),('$(w 3)',null),('$(w 4)',null),('$(w 5)',null),
  ('$(w 6)',null),('$(w 7)','$P7'),('$(w 8)',null),('$(w 9)',null);
insert into companies values ('c0000000-0000-0000-0000-00000000000a','$CO'),('c0000000-0000-0000-0000-00000000000b',null);
insert into agencies values ('d0000000-0000-0000-0000-000000000001','$AG');
insert into organizations values ('e0000000-0000-0000-0000-00000000000a','c0000000-0000-0000-0000-00000000000a',null),
                                 ('e0000000-0000-0000-0000-00000000000b','c0000000-0000-0000-0000-00000000000b',null);
insert into organization_memberships values ('e0000000-0000-0000-0000-00000000000a','$MEM','manager','active'),
                                            ('e0000000-0000-0000-0000-00000000000b','$OTH','owner','active');
insert into company_workers values ('c0000000-0000-0000-0000-00000000000a','$(w 1)','active'),
  ('c0000000-0000-0000-0000-00000000000a','$(w 2)','active'), ('c0000000-0000-0000-0000-00000000000a','$(w 8)','ended'),
  ('c0000000-0000-0000-0000-00000000000b','$(w 3)','active');
insert into agency_workers values ('d0000000-0000-0000-0000-000000000001','$(w 4)','active');
insert into booking_requests values ('$(w 5)','accepted','$BK',null),('$(w 8)','pending','$BK',null);
insert into projects values ('f0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-00000000000a');
insert into project_worker_assignments values ('f0000000-0000-0000-0000-000000000001','$(w 6)','active',null);
insert into relationship_types values ('contractor', true);
insert into engagement_contexts values ('$P7','contractor','e0000000-0000-0000-0000-00000000000a','active');
SQL
pass=0; fail=0
check() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; pass=$((pass+1)); else echo "  FAIL  $1 (expected [$2], got [$3])"; fail=$((fail+1)); fi; }
q() { $PSQL -c "$1" 2>&1 | tr -d '\r' | tr '\n' ' ' | sed 's/ *$//'; }
rows() { local pre; case "$1" in anon) pre="set local role anon;";; nouid) pre="set local role authenticated;";;
    *) pre="set local role authenticated; set local request.jwt.claim.sub='$1';";; esac
  printf '%s\n' "begin; $pre select coalesce(string_agg(right(id::text,1), ',' order by id),'-') from public.workers; commit;" \
    | $PSQL -f - 2>&1 | tr -d '\r' | grep -vE '^(BEGIN|COMMIT|SET)?$' | head -1; }
snap() { local out="" a v; for a in OWN MEM OTH CO AG ADM BK STR W2P P7 anon nouid; do
    case "$a" in anon|nouid) v=$a;; *) v=${!a};; esac; out="$out $a=$(rows "$v")"; done; echo "${out# }"; }
pol() { q "select permissive||'|'||roles::text||'|'||cmd||'|'||qual||'|'||coalesce(with_check,'<null>') from pg_policies where tablename='workers' and policyname='workers_select';"; }
run() { $PSQL -v ON_ERROR_STOP=1 -f "$1" >/dev/null 2>"$LFD/err"; echo $?; }
PROD='PERMISSIVE|{public}|SELECT|caller_has_worker_relation_v1(id)|<null>'
NEW='PERMISSIVE|{public}|SELECT|((profile_id = ( SELECT auth.uid() AS uid)) OR caller_has_worker_relation_v1(id))|<null>'

BEFORE="$(snap)"; echo "BEFORE: $BEFORE"
check "baseline policy equals production's pg_policies row" "$PROD" "$(pol)"
check "owner: own row; member: org A roster/project/context; other org: B only; anon: none" \
  "OWN=1 MEM=1,2,6,7 OTH=3" "$(echo "$BEFORE" | grep -oE 'OWN=[^ ]+ MEM=[^ ]+ OTH=[^ ]+')"
check "anon and no-uid see no rows" "anon=- nouid=-" "$(echo "$BEFORE" | grep -oE 'anon=[^ ]+ nouid=[^ ]+')"
check "forward applies" "0" "$(run "$LFD/up.sql")"
check "forward policy text" "$NEW" "$(pol)"
check "AFTER: identical visible rows for every role" "$BEFORE" "$(snap)"
check "forward re-run refuses (body is no longer production's)" "3" "$(run "$LFD/up.sql")"
check "forward refusal names the guard" "1" "$(grep -c 'refusing to overwrite' "$LFD/err")"
check "refused forward left the policy unchanged" "$NEW" "$(pol)"
check "rollback applies" "0" "$(run "$LFD/down.sql")"
check "rollback restores production's exact pg_policies row" "$PROD" "$(pol)"
check "ROLLBACK: identical visible rows for every role" "$BEFORE" "$(snap)"
check "re-apply after rollback" "0" "$(run "$LFD/up.sql")"
check "RE-APPLY: identical visible rows for every role" "$BEFORE" "$(snap)"
run "$LFD/down.sql" >/dev/null
q "alter policy workers_select on public.workers using (public.is_admin());" >/dev/null
check "forward refuses a drifted body" "3" "$(run "$LFD/up.sql")"
check "rollback refuses a body neither file wrote" "3" "$(run "$LFD/down.sql")"
check "both refusals left the drifted body in place" "PERMISSIVE|{public}|SELECT|is_admin()|<null>" "$(pol)"
q "alter policy workers_select on public.workers to authenticated using (caller_has_worker_relation_v1(id));" >/dev/null
check "forward refuses drifted roles" "3" "$(run "$LFD/up.sql")"
echo "pass=$pass fail=$fail"
[ "$fail" = 0 ]
