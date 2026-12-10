#!/usr/bin/env bash
# =====================================================================
# Concurrency test for 20261210090000_end_org_membership_closes_governance_membership_v1.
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
#   D  disband_team_v1 vs membership_revoke_v1 in a brigade: the disband takes the same
#      lock and decides on the memberships after the wait; every membership but the
#      owner pointer's ends either way.
#   W  end_roster_link_v1 vs end_org_membership_v1 on the two remaining engagements.
#   Z  account erasure (erase_user_account_v3, whose cascade deletes the person's
#      owner membership and fires the last-owner trigger) vs a revocation of that
#      membership: one lock order (organization lock, then rows) on both sides, so
#      neither deadlocks; Z1 interleaves them the way that deadlocked before.
#
# "Must wait" is measured: the second session takes at least HOLD-1 seconds,
# proving it blocked on the first one's lock instead of slipping past it.
# Synthetic rows only (@local.test). A fresh UUID namespace isolates each run.
# The job discards the entire local stack with supabase stop --no-backup.
# Deleting individual fixtures would cascade into append-only history.
# For a local replay, use a disposable cluster and discard it after the run.
# =====================================================================
set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-supabase_db_labourmarketai}"
HOLD=3
# PSQL_CMD overrides the connection (e.g. a scratch cluster); default is the stack's container.
psql_q() {
  if [ -n "${PSQL_CMD:-}" ]; then $PSQL_CMD -X -q -v ON_ERROR_STOP=1 -tA "$@";
  else docker exec -i "$DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1 -tA "$@"; fi
}

if [ "${GITHUB_ACTIONS:-}" != true ] || [ -n "${PSQL_CMD:-}" ] || [ "$DB_CONTAINER" != supabase_db_labourmarketai ]; then
  [ "${GOVERNANCE_RACE_DISPOSABLE:-}" = 1 ] || { echo "Requires a disposable test database"; exit 1; }
fi
RUN=$(psql_q -c 'select gen_random_uuid()')
X="${RUN:0:32}"  # append four hex digits for each synthetic id
P="${X}00e0"                            # owner pointer of every organization
R="${X}a000"                            # main organization
fail() { echo "::error::$*"; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf -- "$TMP"' EXIT

# ── Fixtures ────────────────────────────────────────────────────────────
psql_q >/dev/null <<SQL
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current, phone_change, phone_change_token,
   reauthentication_token, email_change_confirm_status, is_sso_user)
select '00000000-0000-0000-0000-000000000000', ('${X}' || s)::uuid, 'authenticated', 'authenticated',
       'governance-race.${RUN}.' || s || '@local.test', '', now(), now(), now(),
       '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_build_object('role', case when s like '00b%' then 'worker' else 'company' end, 'locale', 'en'),
       '', '', '', '', '', '', '', '', 0, false
  from unnest(array['00e0','0001','0002','0003','0004','00a1','00a2','00b1','00b2','00b3','00b4',
                    '0102','0103','0202','0203','0302','0303','0402','0403',
                    '0501','0502','0503','0601','0602','0801','0802','0901','0902']) as s;
insert into public.profiles (id, email)
select u.id, u.email from auth.users u where u.id::text like '${X}%'
on conflict (id) do nothing;

-- R: the main organization; L1..L4: an organization per last-owner race.
insert into public.organizations (id, organization_type, owner_profile_id, display_name)
select ('${X}' || o)::uuid, 'company', '${P}'::uuid, 'Governance race ' || o
  from unnest(array['a000','a100','a200','a300','a400','a600','a700']) as o;
-- D1 / D2: two brigades (organization_type 'team') that disband.
insert into public.organizations (id, organization_type, owner_profile_id, display_name)
select ('${X}' || o)::uuid, 'team', '${P}'::uuid, 'Governance race brigade ' || o
  from unnest(array['a800','a900']) as o;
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
-- Z: an owner member of a600 / a700 (beside the pointer), owner engagement too.
insert into public.company_memberships (id, organization_id, profile_id, role, status, accepted_at, source)
values ('${X}f601', '${X}a600', '${X}0601', 'owner', 'active', now(), 'test'),
       ('${X}f602', '${X}a700', '${X}0602', 'owner', 'active', now(), 'test');
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, hash_self)
select ('${X}' || i)::uuid, ('${X}' || p)::uuid, ('${X}' || o)::uuid, slug, 'active', md5('${X}' || i || slug)
  from (values ('e004','0004','a000','manager'), ('e0a1','00a1','a000','owner'),
               ('e0a2','00a2','a000','owner'),
               ('e0b1','00b1','a000','employee'), ('e0b2','00b2','a000','employee'),
               ('e302','0302','a300','owner'),    ('e402','0402','a400','owner'),
               ('e601','0601','a600','owner'),    ('e602','0602','a700','owner')) as v(i, p, o, slug);
-- W1 / W2: one ordinary member per order. The roster ends the employee
-- engagement, and the other command ends a separate collaborator engagement.
select set_config('lm.claim_link', 'on', false);
insert into public.companies (id, profile_id, legal_name, display_name)
values ('${X}c0c0', '${P}', 'Roster race ${RUN}', 'Roster race');
select set_config('lm.claim_link', '', false);
update public.organizations set legacy_company_id = '${X}c0c0' where id = '${R}';
insert into public.workers (profile_id, display_name)
select ('${X}' || p)::uuid, 'Roster worker ' || p from unnest(array['00b3','00b4']) p
on conflict (profile_id) do nothing;
insert into public.company_workers (company_id, worker_id, status)
select '${X}c0c0', w.id, 'active' from public.workers w where w.profile_id in ('${X}00b3','${X}00b4');
insert into public.company_memberships (id, organization_id, profile_id, role, status, accepted_at, source)
select ('${X}f0b' || n)::uuid, '${R}', ('${X}00b' || n)::uuid, 'member', 'active', now(), 'test'
  from unnest(array['3','4']) n;
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, hash_self)
select ('${X}' || i)::uuid, ('${X}' || p)::uuid, '${R}', slug, 'active', md5('${X}' || i || slug)
  from (values ('e0b3','00b3','employee'), ('e1b3','00b3','collaborator'),
               ('e0b4','00b4','employee'), ('e1b4','00b4','collaborator')) as v(i, p, slug);
insert into public.conversations (id, kind, created_by, subject)
values ('${X}c0b3', 'team', '${P}', 'Roster race 1'), ('${X}c0b4', 'team', '${P}', 'Roster race 2');
insert into public.conversation_participants (conversation_id, profile_id, added_by)
select ('${X}c0b' || n)::uuid, ('${X}' || p)::uuid, '${P}'
  from (values ('3','00b3'), ('3','00e0'), ('4','00b4'), ('4','00e0')) as v(n, p);

-- Z: each erased person's confirmed, approved account-deletion request.
insert into public.customer_requests (id, profile_id, title, status, payload)
values ('${X}c601', '${X}0601', 'Account deletion', 'approved', '{"privacy_request_type":"account_deletion"}'),
       ('${X}c602', '${X}0602', 'Account deletion', 'approved', '{"privacy_request_type":"account_deletion"}');
insert into public.privacy_erasure_confirmations_v1 (request_id, profile_id, method, note)
values ('${X}c601', '${X}0601', 'owner_written_approval', 'governance race test'),
       ('${X}c602', '${X}0602', 'owner_written_approval', 'governance race test');

-- D1 / D2: a co-owner and an admin by membership only in each brigade.
insert into public.company_memberships (id, organization_id, profile_id, role, status, accepted_at, source)
values ('${X}f801', '${X}a800', '${X}0801', 'owner', 'active', now(), 'test'),
       ('${X}f802', '${X}a800', '${X}0802', 'admin', 'active', now(), 'test'),
       ('${X}f901', '${X}a900', '${X}0901', 'owner', 'active', now(), 'test'),
       ('${X}f902', '${X}a900', '${X}0902', 'admin', 'active', now(), 'test');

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

W3=$(psql_q -c "select id from public.workers where profile_id = '${X}00b3'")
W4=$(psql_q -c "select id from public.workers where profile_id = '${X}00b4'")
[ -n "$W3" ] && [ -n "$W4" ] || fail "W: missing workers"

# A fixed transaction snapshot cannot see a departure committed during a wait.
# The row trigger permits ordinary edits. Multi-row governance commands need fresh reads.
for isolation in "repeatable read" "serializable"; do
  psql_q >/dev/null <<SQL
begin isolation level $isolation;
do \$\$
begin
  update public.company_memberships set role = 'admin' where id = '${X}f001';
  if not found then raise exception 'missing non-owner fixture'; end if;
  update public.company_memberships set role = 'owner' where id = '${X}f0a1';
  if not found then raise exception 'missing owner fixture'; end if;
  begin
    update public.company_memberships set role = 'admin' where id = '${X}f0a1';
    raise exception 'owner demotion allowed at $isolation';
  exception when sqlstate '0A000' then
    if sqlerrm <> 'owner_departure_requires_read_committed' then raise; end if;
  end;
  begin
    delete from public.company_memberships where id = '${X}f0a1';
    raise exception 'owner deletion allowed at $isolation';
  exception when sqlstate '0A000' then
    if sqlerrm <> 'owner_departure_requires_read_committed' then raise; end if;
  end;
end \$\$;

-- Exercise the ordinary owner RPC path with the same authenticated role as the app.
select set_config('request.jwt.claims', json_build_object('sub', '${P}', 'role', 'authenticated')::text, true) is null;
select set_config('request.jwt.claim.sub', '${P}', true) is null;
set local role authenticated;
do \$\$
begin
  begin
    perform public.end_org_membership_v1('${X}e004', null);
    raise exception 'expected fixed snapshot refusal from public.end_org_membership_v1';
  exception when sqlstate '0A000' then
    if sqlerrm <> 'governance_requires_read_committed' then raise; end if;
  end;
  begin
    perform public.end_roster_link_v1('company', '${X}c0c0', '$W3', null);
    raise exception 'expected fixed snapshot refusal from public.end_roster_link_v1';
  exception when sqlstate '0A000' then
    if sqlerrm <> 'governance_requires_read_committed' then raise; end if;
  end;
  begin
    perform public.grant_org_manager('${R}', '${X}0001', null);
    raise exception 'expected fixed snapshot refusal from public.grant_org_manager';
  exception when sqlstate '0A000' then
    if sqlerrm <> 'governance_requires_read_committed' then raise; end if;
  end;
  begin
    perform public.membership_revoke_v1('${X}f001');
    raise exception 'expected fixed snapshot refusal from public.membership_revoke_v1';
  exception when sqlstate '0A000' then
    if sqlerrm <> 'governance_requires_read_committed' then raise; end if;
  end;
  begin
    perform public.membership_leave_v1('${R}');
    raise exception 'expected fixed snapshot refusal from public.membership_leave_v1';
  exception when sqlstate '0A000' then
    if sqlerrm <> 'governance_requires_read_committed' then raise; end if;
  end;
  begin
    perform public.membership_change_role_v1('${X}f001', 'member');
    raise exception 'expected fixed snapshot refusal from public.membership_change_role_v1';
  exception when sqlstate '0A000' then
    if sqlerrm <> 'governance_requires_read_committed' then raise; end if;
  end;
end \$\$;
rollback;
SQL
  echo "PASS isolation $isolation owner trigger, ordinary edits and six governance commands"
done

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

# ── D. a disbanding brigade and a revocation: one lock, every membership ends ──
brigade_live() { q "select count(*) from public.company_memberships where organization_id = '${X}$1'
                     and status = 'active' and profile_id <> '${P}'"; }
race D1 "$P" "public.disband_team_v1('${X}a800')" "$P" "public.membership_revoke_v1('${X}f802')"
[ "$FIRST" = disbanded ] && [ "$SECOND" = not_active ] || fail "D1: $FIRST / $SECOND"
[ "$(brigade_live a800)" = 0 ] && [ "$(owners a800)" = 1 ] || fail "D1: live $(brigade_live a800), owners $(owners a800)"
echo "PASS D1 disband first: the revoke waited and found the membership already ended"

race D2 "$P" "public.membership_revoke_v1('${X}f902')" "$P" "public.disband_team_v1('${X}a900')"
[ "$FIRST" = revoked ] && [ "$SECOND" = disbanded ] || fail "D2: $FIRST / $SECOND"
[ "$(brigade_live a900)" = 0 ] && [ "$(owners a900)" = 1 ] && [ "$(mstatus f901)" = owner:revoked ] \
  || fail "D2: live $(brigade_live a900), owners $(owners a900), co-owner $(mstatus f901)"
echo "PASS D2 revoke first: the disband waited, then ended the remaining memberships"

# ── W. Both orders serialize on the same organization ───────────────────
roster_closed() {
  [ "$(estatus e0b$1)" = ended ] && [ "$(estatus e1b$1)" = ended ] &&
  [ "$(mstatus f0b$1)" = member:revoked ] &&
  [ "$(q "select count(*) from public.company_workers cw join public.workers w on w.id = cw.worker_id
           where cw.company_id = '${X}c0c0' and w.profile_id = '${X}00b$1' and cw.status = 'removed'")" = 1 ] &&
  [ "$(q "select count(*) from public.conversation_participants cp where cp.conversation_id = '${X}c0b$1'
           and ((cp.profile_id = '${X}00b$1' and cp.revoked_at is not null and cp.revoked_by = '${P}')
             or (cp.profile_id = '${P}' and cp.revoked_at is null))")" = 2 ]
}
race W1 "$P" "public.end_roster_link_v1('company', '${X}c0c0', '$W3', 'race')" "$P" "public.end_org_membership_v1('${X}e1b3', 'race')"
[ "$FIRST" = removed ] && [ "$SECOND" = ended ] && roster_closed 3 || fail "W1: $FIRST / $SECOND or final state"
echo "PASS W1 roster first, last engagement closed member access and kept both participants"

race W2 "$P" "public.end_org_membership_v1('${X}e1b4', 'race')" "$P" "public.end_roster_link_v1('company', '${X}c0c0', '$W4', 'race')"
[ "$FIRST" = ended ] && [ "$SECOND" = removed ] && roster_closed 4 || fail "W2: $FIRST / $SECOND or final state"
echo "PASS W2 roster last, member access closed and both participants kept"

# ── Z. account erasure vs revocation: one lock order, never a deadlock ───
# The erasure runs as the database owner (the service runner's path); the token
# comes from the real authorization step.
authorize() {  # authorize <request suffix> -> prints the one-time token
  local out; out=$(psql_q -c "select public.privacy_erasure_authorize_v3('${X}$1', null,
                              '{\"notice\":\"sent\"}'::jsonb, interval '1 hour')")
  local token; token=$(printf '%s' "$out" | sed -n 's/.*"token": "\([0-9a-f]\{64\}\)".*/\1/p')
  [ -n "$token" ] || fail "Z: erasure not authorized for $1: $out"
  printf '%s' "$token"
}
erase_expr() {  # erase_expr <request suffix> <token>: erased|reason|sqlstate
  printf "%s" "(select coalesce(v ->> 'erased', '?') || '|' || coalesce(v -> 'refusals' -> 0 ->> 'reason', '')
                  || '|' || coalesce(v -> 'refusals' -> 0 ->> 'sqlstate', '')
                from (select public.erase_user_account_v3('${X}$1', '$2', null) as v) e)"
}
run_pg() {  # run_pg <expression> <hold>: as the database owner, then hold for <hold> s
  psql_q <<SQL
begin;
select 'OUT ' || $1;
select pg_sleep($2) is null;
commit;
SQL
}
# The governance command's own order, stretched: the organization lock first,
# HOLD seconds later the membership row (membership_revoke_v1 re-takes the lock).
locked_revoke() {  # locked_revoke <profile> <organization> <membership>
  psql_q <<SQL
select set_config('request.jwt.claims', json_build_object('sub', '$1', 'role', 'authenticated')::text, false) is null;
select set_config('request.jwt.claim.sub', '$1', false) is null;
set role authenticated;
begin;
select pg_advisory_xact_lock(hashtextextended('org_governance:' || '$2', 0)) is null;
select pg_sleep($HOLD) is null;
select 'OUT ' || public.membership_revoke_v1('$3');
commit;
SQL
}
memberships_of() { q "select count(*) from public.company_memberships where profile_id = '${X}$1'"; }
erased() { q "select count(*) from auth.users where id = '${X}$1'"; }

# Z0: start with a valid token, then wait past expiry at either lock.
for blocked_on in governance authorization; do
  T0=$(authorize c601)
  match="request_id = '${X}c601' and token_digest = encode(sha256(convert_to('$T0', 'UTF8')), 'hex')"
  q "update public.privacy_erasure_authorizations_v3 set expires_at = clock_timestamp() + interval '2 seconds' where $match"
  if [ "$blocked_on" = governance ]; then
    lock="select pg_advisory_xact_lock(hashtextextended('org_governance:${X}a600', 0))"
  else
    lock="select id from public.privacy_erasure_authorizations_v3 where $match for update"
  fi
  q "begin; $lock; select pg_sleep($HOLD); commit" > "$TMP/1" 2>&1 & pid=$!
  sleep 1
  psql_q > "$TMP/2" <<SQL
begin;
select 'VALID ' || count(*) from public.privacy_erasure_authorizations_v3
 where $match and consumed_at is null and expires_at > now();
select 'OUT ' || $(erase_expr c601 "$T0");
commit;
SQL
  wait "$pid" || fail "Z0: $blocked_on holder failed"
  grep -qx 'VALID 1' "$TMP/2" || fail "Z0: token already expired before $blocked_on wait"
  [ "$(out_of "$TMP/2")" = "false|authorization invalid, expired or already used|" ] \
    || fail "Z0: expiry during $blocked_on wait was not refused"
  [ "$(q "select count(*) from public.privacy_erasure_authorizations_v3 where $match and consumed_at is null and expires_at <= clock_timestamp()")" = 1 ] \
    && [ "$(erased 0601)" = 1 ] || fail "Z0: $blocked_on wait spent token or erased person"
  echo "PASS Z0 expiry during $blocked_on wait leaves token unspent and account intact"
done

# Z1: the revocation holds the lock and then wants the row; the erasure starts
# meanwhile. Before 20261210090000 the erasure's cascade locked that row and then
# waited for the lock in the last-owner trigger: a deadlock. Now the erasure takes
# the lock before any row, waits, and decides on the state after the revocation.
T601=$(authorize c601)
locked_revoke "$P" "${X}a600" "${X}f601" > "$TMP/1" 2>&1 & pid=$!
sleep 1
start=$(date +%s)
run_pg "$(erase_expr c601 "$T601")" 0 > "$TMP/2" 2>&1 || { cat "$TMP/2"; fail "Z1: erasure session failed"; }
WAITED=$(( $(date +%s) - start ))
wait "$pid" || { cat "$TMP/1"; fail "Z1: revocation session failed"; }
FIRST=$(out_of "$TMP/1"); SECOND=$(out_of "$TMP/2")
echo "Z1: revoke=$FIRST erase=$SECOND waited=${WAITED}s"
[ "$FIRST" = revoked ] || { cat "$TMP/1"; fail "Z1: revocation answered '$FIRST'"; }
case "$SECOND" in
  "true|"*) ;;
  "false|the plan changed since authorization"*) ;;   # the revocation changed the person's rows: re-authorize
  *) fail "Z1: erasure answered '$SECOND' (a deadlock or failure, not an erasure or a clean refusal)" ;;
esac
[ "$WAITED" -ge $((HOLD - 2)) ] || fail "Z1: the erasure did not wait for the organization lock (${WAITED}s)"
if [ "$(erased 0601)" != 0 ]; then
  SECOND=$(run_pg "$(erase_expr c601 "$(authorize c601)")" 0 | sed -n 's/^OUT //p')
  case "$SECOND" in "true|"*) ;; *) fail "Z1: erasure after the revocation answered '$SECOND'" ;; esac
fi
[ "$(erased 0601)" = 0 ] && [ "$(memberships_of 0601)" = 0 ] && [ "$(owners a600)" = 1 ] \
  || fail "Z1: erased $(erased 0601), memberships $(memberships_of 0601), owners $(owners a600)"
# The executor must preserve the audit receipt and pseudonymise its subject.
[ "$(q "select count(*) from public.audit_logs where entity_id = '${X}f601'
          and action = 'membership_revoke' and payload->>'revoked_profile_id' <> '${X}0601'")" = 1 ] \
  || fail "Z1: revocation audit was lost or its subject was not pseudonymised"
echo "PASS Z1 revocation holds the lock, erasure waits: no deadlock, person erased, one owner stays"

# Z2: the erasure holds every lock it needs; the revocation waits, then finds nothing.
T602=$(authorize c602)
run_pg "$(erase_expr c602 "$T602")" "$HOLD" > "$TMP/1" 2>&1 & pid=$!
sleep 1
start=$(date +%s)
call_as "$P" "public.membership_revoke_v1('${X}f602')" 0 > "$TMP/2" 2>&1 || { cat "$TMP/2"; fail "Z2: revocation session failed"; }
WAITED=$(( $(date +%s) - start ))
wait "$pid" || { cat "$TMP/1"; fail "Z2: erasure session failed"; }
FIRST=$(out_of "$TMP/1"); SECOND=$(out_of "$TMP/2")
echo "Z2: erase=$FIRST revoke=$SECOND waited=${WAITED}s"
case "$FIRST" in "true|"*) ;; *) fail "Z2: erasure answered '$FIRST'" ;; esac
[ "$SECOND" = not_found ] || fail "Z2: revocation answered '$SECOND'"
[ "$WAITED" -ge $((HOLD - 1)) ] || fail "Z2: the revocation did not wait for the erasure (${WAITED}s)"
[ "$(erased 0602)" = 0 ] && [ "$(owners a700)" = 1 ] || fail "Z2: erased $(erased 0602), owners $(owners a700)"
echo "PASS Z2 erasure holds the lock, revocation waits: no deadlock, answered not_found"

echo "PASS governance races"
