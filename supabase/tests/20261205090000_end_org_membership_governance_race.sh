#!/usr/bin/env bash
# =====================================================================
# Concurrency test for 20261205090000_end_org_membership_closes_governance_membership_v1.
#
# Throwaway local database ONLY (the isolated CI job). Two real sessions race
# the organization's governance commands, each pair in both orders. All of them
# take one organization governance lock first and decide under it:
#
#   G  grant_org_manager vs membership_revoke_v1 / membership_change_role_v1 /
#      end_org_membership_v1: a manager is never granted after a removal.
#   A  end_org_membership_v1 vs revocation of the CALLER's authority: the
#      caller's authority is re-checked after the wait.
#   L  two owner removals (leave + leave, end + leave): never zero owner
#      memberships.
#   C  membership_accept_v1 vs revocation / cancellation: 'accepted' and its
#      audit row only when the accept changed the row.
#
# "Must wait" is measured: the second session takes at least HOLD-1 seconds,
# proving it blocked on the first one's lock instead of slipping past it.
# Synthetic rows only (fixed test ids, @local.test); deleted on exit. Never
# point this at production.
# =====================================================================
set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-supabase_db_labourmarketai}"
HOLD=3
# PSQL_CMD overrides the connection (e.g. a scratch cluster); default is the stack's container.
psql_q() {
  if [ -n "${PSQL_CMD:-}" ]; then $PSQL_CMD -X -q -v ON_ERROR_STOP=1 -tA "$@";
  else docker exec -i "$DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1 -tA "$@"; fi
}

X='d15c0000-0000-4000-8000-0000000c'   # + 4 hex: synthetic ids of this test
P="${X}00e0"                            # owner pointer of every organization
R="${X}a000"                            # main organization
fail() { echo "::error::$*"; exit 1; }

cleanup() {
  psql_q -c "delete from public.company_memberships where organization_id::text like '${X}%' or profile_id::text like '${X}%';
             delete from public.engagement_contexts where organization_id::text like '${X}%' or profile_id::text like '${X}%';
             delete from public.organizations where id::text like '${X}%';
             delete from auth.users where id::text like '${X}%';" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

# ── Fixtures ────────────────────────────────────────────────────────────
psql_q >/dev/null <<SQL
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current, phone_change, phone_change_token,
   reauthentication_token, email_change_confirm_status, is_sso_user)
select '00000000-0000-0000-0000-000000000000', ('${X}' || s)::uuid, 'authenticated', 'authenticated',
       'governance-race.' || s || '@local.test', '', now(), now(), now(),
       '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_build_object('role', case when s like '00b%' then 'worker' else 'company' end, 'locale', 'en'),
       '', '', '', '', '', '', '', '', 0, false
  from unnest(array['00e0','0001','0002','0003','0004','00a1','00a2','00b1','00b2',
                    '0102','0103','0202','0203','0302','0303','0402','0403',
                    '0501','0502','0503']) as s;
insert into public.profiles (id, email)
select u.id, u.email from auth.users u where u.id::text like '${X}%'
on conflict (id) do nothing;

-- R: the main organization; L1..L4: an organization per last-owner race.
insert into public.organizations (id, organization_type, owner_profile_id, display_name)
select ('${X}' || o)::uuid, 'company', '${P}'::uuid, 'Governance race ' || o
  from unnest(array['a000','a100','a200','a300','a400']) as o;
insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, status, hash_self)
select o.owner_profile_id, o.id, 'owner', 'active', md5(o.id::text || ':owner')
  from public.organizations o
 where o.id::text like '${X}%'
   and not exists (select 1 from public.engagement_contexts ec
                    where ec.organization_id = o.id and ec.profile_id = o.owner_profile_id
                      and ec.relationship_slug = 'owner' and ec.status = 'active');
insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
select o.id, o.owner_profile_id, 'owner', 'active', now(), 'test'
  from public.organizations o
 where o.id::text like '${X}%'
   and not exists (select 1 from public.company_memberships m
                    where m.organization_id = o.id and m.profile_id = o.owner_profile_id
                      and m.status in ('invited', 'active'));

-- R: managers by membership (M1..M4), a co-owner A (membership + engagement),
-- workers W1/W2, invited people X1..X3.
insert into public.company_memberships (id, organization_id, profile_id, role, status, accepted_at, source)
select ('${X}' || i)::uuid, '${R}', ('${X}' || p)::uuid, r, s,
       case when s = 'active' then now() end, 'test'
  from (values ('f001','0001','manager','active'), ('f002','0002','manager','active'),
               ('f003','0003','manager','active'), ('f004','0004','manager','active'),
               ('f0a1','00a1','owner','active'),   ('f0a2','00a2','owner','active'),
               ('f501','0501','manager','invited'),
               ('f502','0502','manager','invited'), ('f503','0503','manager','invited')) as v(i, p, r, s);
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, hash_self)
select ('${X}' || i)::uuid, ('${X}' || p)::uuid, ('${X}' || o)::uuid, slug, 'active', md5(i || slug)
  from (values ('e004','0004','a000','manager'), ('e0a1','00a1','a000','owner'),
               ('e0a2','00a2','a000','owner'),
               ('e0b1','00b1','a000','employee'), ('e0b2','00b2','a000','employee'),
               ('e302','0302','a300','owner'),    ('e402','0402','a400','owner')) as v(i, p, o, slug);

-- L1..L4: two owner memberships each; the pointer holds 'admin', so those two
-- are the organization's only owner memberships.
insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
select ('${X}' || o)::uuid, ('${X}' || p)::uuid, 'owner', 'active', now(), 'test'
  from (values ('a100','0102'), ('a100','0103'), ('a200','0202'), ('a200','0203'),
               ('a300','0302'), ('a300','0303'), ('a400','0402'), ('a400','0403')) as v(o, p);
update public.company_memberships set role = 'admin'
 where organization_id in ('${X}a100', '${X}a200', '${X}a300', '${X}a400')
   and profile_id = '${P}' and status = 'active';
SQL

# Run <expression> as <profile> in its own transaction, then hold the locks for <hold> s.
call_as() {  # call_as <profile> <expression> <hold>
  psql_q <<SQL
select set_config('request.jwt.claims', json_build_object('sub', '$1', 'role', 'authenticated')::text, false) is null;
select set_config('request.jwt.claim.sub', '$1', false) is null;
set role authenticated;
begin;
select 'OUT ' || coalesce(x.v ->> 'outcome', x.v #>> '{}') from (select to_jsonb($2) as v offset 0) x;
select pg_sleep($3) is null;
commit;
SQL
}
out_of() { grep -h '^OUT ' "$1" | sed 's/^OUT //'; }
q() { psql_q -c "$1"; }
TMP=$(mktemp -d)

# race <name> <actor1> <expr1> <actor2> <expr2>: 1 starts and holds, 2 starts 1 s later.
race() {
  call_as "$2" "$3" "$HOLD" > "$TMP/1" 2>&1 & local pid=$!
  sleep 1
  local start; start=$(date +%s)
  call_as "$4" "$5" 0 > "$TMP/2" 2>&1 || { cat "$TMP/2"; fail "$1: second session failed"; }
  WAITED=$(( $(date +%s) - start ))
  wait "$pid" || { cat "$TMP/1"; fail "$1: first session failed"; }
  FIRST=$(out_of "$TMP/1"); SECOND=$(out_of "$TMP/2")
  echo "$1: first=$FIRST second=$SECOND waited=${WAITED}s"
  [ "$WAITED" -ge $((HOLD - 1)) ] || fail "$1: the second call did not wait for the first (${WAITED}s)"
}
mstatus() { q "select role || ':' || status from public.company_memberships where id = '${X}$1'"; }
live_managers() { q "select count(*) from public.engagement_contexts where profile_id = '${X}$1'
                       and organization_id = '${R}' and relationship_slug = 'manager' and status = 'active'"; }
owners() { q "select count(*) from public.company_memberships where organization_id = '${X}$1'
               and role = 'owner' and status = 'active'"; }
estatus() { q "select status from public.engagement_contexts where id = '${X}$1'"; }

# ── G. grant_org_manager never follows a removal ─────────────────────────
race G1 "$P" "public.membership_revoke_v1('${X}f001')" "$P" "public.grant_org_manager('${R}', '${X}0001')"
[ "$FIRST" = revoked ] && [ "$SECOND" = not_a_governance_member ] || fail "G1: $FIRST / $SECOND"
[ "$(live_managers 0001)" = 0 ] || fail "G1: a revoked member holds a manager engagement"
echo "PASS G1 revoke first: grant waited, refused"

race G2 "$P" "public.grant_org_manager('${R}', '${X}0002')" "$P" "public.membership_revoke_v1('${X}f002')"
[ "$FIRST" = granted ] && [ "$SECOND" = revoked ] || fail "G2: $FIRST / $SECOND"
[ "$(live_managers 0002)" = 0 ] && [ "$(mstatus f002)" = manager:revoked ] || fail "G2: grant survived the revoke"
echo "PASS G2 grant first: revoke waited, ended the new engagement"

race G3 "$P" "public.membership_change_role_v1('${X}f003', 'member')" "$P" "public.grant_org_manager('${R}', '${X}0003')"
[ "$FIRST" = role_changed ] && [ "$SECOND" = not_a_governance_member ] || fail "G3: $FIRST / $SECOND"
[ "$(live_managers 0003)" = 0 ] || fail "G3: a demoted member holds a manager engagement"
echo "PASS G3 demote first: grant waited, refused"

race G4 "$P" "public.end_org_membership_v1('${X}e004', 'race')" "$P" "public.grant_org_manager('${R}', '${X}0004')"
[ "$FIRST" = ended ] && [ "$SECOND" = not_a_governance_member ] || fail "G4: $FIRST / $SECOND"
[ "$(live_managers 0004)" = 0 ] && [ "$(mstatus f004)" = manager:revoked ] || fail "G4: management came back"
echo "PASS G4 engagement end first: grant waited, refused"

# ── A. the caller's authority is re-checked after the wait ───────────────
race A1 "$P" "public.membership_revoke_v1('${X}f0a1')" "${X}00a1" "public.end_org_membership_v1('${X}e0b1', 'race')"
[ "$FIRST" = revoked ] && [ "$SECOND" = not_found ] || fail "A1: $FIRST / $SECOND"
[ "$(estatus e0b1)" = active ] || fail "A1: a removed co-owner ended a worker"
echo "PASS A1 caller removed first: the end waited, refused, worker untouched"

race A2 "${X}00a2" "public.end_org_membership_v1('${X}e0b2', 'race')" "$P" "public.membership_revoke_v1('${X}f0a2')"
[ "$FIRST" = ended ] && [ "$SECOND" = revoked ] || fail "A2: $FIRST / $SECOND"
[ "$(estatus e0a2)" = ended ] || fail "A2: the co-owner's engagement survived"
echo "PASS A2 caller acts first: the revoke waited, then removed the caller"

# ── L. never zero owner memberships ──────────────────────────────────────
race L1 "${X}0102" "public.membership_leave_v1('${X}a100')" "${X}0103" "public.membership_leave_v1('${X}a100')"
[ "$FIRST" = left ] && [ "$SECOND" = last_owner ] || fail "L1: $FIRST / $SECOND"
[ "$(owners a100)" = 1 ] || fail "L1: $(owners a100) owner memberships left"
race L2 "${X}0203" "public.membership_leave_v1('${X}a200')" "${X}0202" "public.membership_leave_v1('${X}a200')"
[ "$FIRST" = left ] && [ "$SECOND" = last_owner ] || fail "L2: $FIRST / $SECOND"
[ "$(owners a200)" = 1 ] || fail "L2: $(owners a200) owner memberships left"
echo "PASS L1/L2 two owners leave at once, in either order: one stays"

race L3 "$P" "public.end_org_membership_v1('${X}e302', 'race')" "${X}0303" "public.membership_leave_v1('${X}a300')"
[ "$FIRST" = ended ] && [ "$SECOND" = last_owner ] || fail "L3: $FIRST / $SECOND"
[ "$(owners a300)" = 1 ] || fail "L3: $(owners a300) owner memberships left"
race L4 "${X}0403" "public.membership_leave_v1('${X}a400')" "$P" "public.end_org_membership_v1('${X}e402', 'race')"
[ "$FIRST" = left ] && [ "$SECOND" = last_owner ] || fail "L4: $FIRST / $SECOND"
[ "$(owners a400)" = 1 ] && [ "$(estatus e402)" = active ] || fail "L4: owners $(owners a400), engagement $(estatus e402)"
echo "PASS L3/L4 an engagement end and a leave at once, in either order: one owner stays"

# ── C. an accept that changed nothing is not 'accepted' ──────────────────
accepts() { q "select count(*) from public.audit_logs where action = 'membership_accept' and entity_id = '${X}$1'"; }
race C1 "$P" "public.membership_revoke_v1('${X}f501')" "${X}0501" "public.membership_accept_v1('${X}f501')"
[ "$FIRST" = revoked ] && [ "$SECOND" = not_invited ] || fail "C1: $FIRST / $SECOND"
[ "$(mstatus f501)" = manager:revoked ] && [ "$(accepts f501)" = 0 ] || fail "C1: accept audited or row changed"
echo "PASS C1 revoke first: accept waited, answered not_invited, no accept audit"

race C2 "${X}0502" "public.membership_accept_v1('${X}f502')" "$P" "public.membership_revoke_v1('${X}f502')"
[ "$FIRST" = accepted ] && [ "$SECOND" = revoked ] || fail "C2: $FIRST / $SECOND"
[ "$(mstatus f502)" = manager:revoked ] && [ "$(accepts f502)" = 1 ] || fail "C2: state"
echo "PASS C2 accept first: revoke waited, then revoked the accepted membership"

race C3 "$P" "public.membership_cancel_invite_v1('${X}f503')" "${X}0503" "public.membership_accept_v1('${X}f503')"
[ "$FIRST" = cancelled ] && [ "$SECOND" = not_invited ] || fail "C3: $FIRST / $SECOND"
[ "$(mstatus f503)" = manager:revoked ] && [ "$(accepts f503)" = 0 ] || fail "C3: accept audited or row changed"
echo "PASS C3 cancel first: accept waited on the row, answered not_invited, no accept audit"

rm -rf "$TMP"
echo "PASS governance races"
