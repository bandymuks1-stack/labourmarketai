-- =====================================================================
-- Regression test for 20261210090000_end_org_membership_closes_governance_membership_v1.
--
-- Runs ONLY on a throwaway local database (the isolated CI job,
-- .github/workflows/signup-isolated.yml): `psql -v ON_ERROR_STOP=1 -f`.
-- Every row it writes is synthetic (fixed test ids, `@local.test` addresses)
-- and the whole run is one transaction that is ROLLED BACK at the end, so
-- nothing it writes survives. Never point this at production.
--
-- A manager removed from an organization must lose every organization grant,
-- whichever way the authority was granted (engagement + membership,
-- membership only, engagement only) and whichever door removed it
-- (end_org_membership_v1, end_engagement_lifecycle_v1, membership_revoke_v1,
-- membership_leave_v1, membership_change_role_v1). The person's own rows stay
-- readable to them (decision 0025).
--
-- Each case raises 'FAIL <case>: …' when the database behaves wrongly; the
-- first failure stops the run (ON_ERROR_STOP) and fails the CI step.
-- The concurrent cases need two sessions:
-- supabase/tests/20261210090000_end_org_membership_governance_race.sh (same CI job).
-- =====================================================================

begin;

-- ── Synthetic people ──────────────────────────────────────────────────
-- 0e owner (pointer of org A); 01..0d people under test; 0f worker of org A;
-- 1e owner (pointer of org B, the last-owner case); 1a its only owner member;
-- 10 / 11 an engagement ended before the fix whose membership came later / changed later;
-- 12 / 13 / 14 manager engagements grant_org_manager created; 15 a paused governance engagement.
-- 16 / 17 company creators (gap 3); 18 / 19 / 1b / 1c people of a brigade that disbands (gap 4);
-- 2c a candidate hired by org A and removed again (X);
-- 1d a member with two engagements (gap 2); 1f a worker removed from the roster (gaps 1 and 2).
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
select '00000000-0000-0000-0000-000000000000',
       ('d15c0000-0000-4000-8000-0000000000' || s)::uuid,
       'authenticated', 'authenticated', 'revoked-manager.' || s || '@local.test', '',
       now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_build_object('role', case when s in ('0f', '1f', '2c') then 'worker' else 'company' end, 'locale', 'en'),
       '', '', '', '', '', '', '', '', 0, false
  from unnest(array['0e','01','02','03','04','05','06','07','08','09','0a','0b','0c','0d','0f','1e','1a','10','11','12','13','14','15',
                     '16','17','18','19','1b','1c','1d','1f','2c']) as s;

-- The sign-up trigger creates the profile; make sure each one exists either way.
insert into public.profiles (id, email)
select u.id, u.email from auth.users u
 where u.email like 'revoked-manager.%@local.test'
on conflict (id) do nothing;

-- ── Two organizations; the owner pointer's engagement + membership ────
insert into public.organizations (id, organization_type, owner_profile_id, display_name)
values ('d15c0000-0000-4000-8000-00000000a000', 'company', 'd15c0000-0000-4000-8000-00000000000e', 'Revoked manager org A'),
       ('d15c0000-0000-4000-8000-00000000b000', 'company', 'd15c0000-0000-4000-8000-00000000001e', 'Revoked manager org B');
-- Production seeds both by trigger on insert; a scratch stand-in may not.
insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, status, hash_self)
select o.owner_profile_id, o.id, 'owner', 'active', md5(o.id::text || ':owner')
  from public.organizations o
 where o.id in ('d15c0000-0000-4000-8000-00000000a000', 'd15c0000-0000-4000-8000-00000000b000')
   and not exists (select 1 from public.engagement_contexts ec
                    where ec.organization_id = o.id and ec.profile_id = o.owner_profile_id
                      and ec.relationship_slug = 'owner' and ec.status = 'active');
insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
select o.id, o.owner_profile_id, 'owner', 'active', now(), 'test'
  from public.organizations o
 where o.id in ('d15c0000-0000-4000-8000-00000000a000', 'd15c0000-0000-4000-8000-00000000b000')
   and not exists (select 1 from public.company_memberships m
                    where m.organization_id = o.id and m.profile_id = o.owner_profile_id
                      and m.status in ('invited', 'active'));

-- A project of org A (projects_select reads manages_organization).
insert into public.projects (id, organization_id, title)
values ('d15c0000-0000-4000-8000-00000000a0a0', 'd15c0000-0000-4000-8000-00000000a000', 'Revoked manager project');

-- Company and agency context: org A is bound to company C (owns_company reads owner / admin
-- memberships of the bound organization); agency X has an ACTIVE client connection to C.
-- lm.claim_link skips the company -> organization mirror, so no extra organization appears.
select set_config('lm.claim_link', 'on', true);
insert into public.companies (id, profile_id, legal_name, display_name)
values ('d15c0000-0000-4000-8000-00000000c0c0', 'd15c0000-0000-4000-8000-00000000000e', 'Revoked manager client', 'Revoked manager client'),
       ('d15c0000-0000-4000-8000-00000000c0a0', 'd15c0000-0000-4000-8000-00000000001e', 'Revoked manager agency', 'Revoked manager agency');
select set_config('lm.claim_link', '', true);
update public.organizations set legacy_company_id = 'd15c0000-0000-4000-8000-00000000c0c0'
 where id = 'd15c0000-0000-4000-8000-00000000a000';
insert into public.agency_client_connections
  (id, agency_company_id, client_company_id, invited_email, status, invited_by, accepted_by, accepted_at)
values ('d15c0000-0000-4000-8000-00000000acc0', 'd15c0000-0000-4000-8000-00000000c0a0',
        'd15c0000-0000-4000-8000-00000000c0c0', 'revoked-manager.client@local.test', 'active',
        'd15c0000-0000-4000-8000-00000000001e', 'd15c0000-0000-4000-8000-00000000000e', now());

-- ── Grants under test ─────────────────────────────────────────────────
-- engagement rows: id d15c0000-0000-4000-8000-00000000e<person><n>
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, hash_self)
select ('d15c0000-0000-4000-8000-00000000e' || p || n)::uuid,
       ('d15c0000-0000-4000-8000-0000000000' || p)::uuid,
       ('d15c0000-0000-4000-8000-00000000' || o || '000')::uuid,
       slug, 'active', md5(p || n || slug)
  from (values
    ('01', '1', 'a', 'manager'),            -- A: engagement + membership
    ('03', '1', 'a', 'manager'),            -- C: engagement only
    ('04', '1', 'a', 'manager'),            -- D: engagement + ADMIN membership
    ('05', '1', 'a', 'manager'),            -- E: two governance engagements
    ('05', '2', 'a', 'owner'),            -- (no 'external_manager' relationship type exists)
    ('06', '1', 'a', 'manager'),            -- F: leaves by itself
    ('07', '1', 'a', 'manager'),            -- G: end_engagement_lifecycle_v1 door
    ('08', '1', 'a', 'manager'),            -- H: ended before the fix, membership left behind
    ('09', '1', 'a', 'manager'),            -- J1: membership_revoke_v1 door
    ('0a', '1', 'a', 'manager'),            -- J2: membership_leave_v1 door
    ('0b', '1', 'a', 'manager'),            -- J3: demoted to member
    ('0c', '1', 'a', 'manager'),            -- J4: demoted to external_manager
    ('0d', '1', 'a', 'manager'),            -- K: governance engagement + 'member' membership
    ('0f', '1', 'a', 'employee'),           -- the organization's worker
    ('10', '1', 'a', 'manager'),            -- O: ended before the fix, membership granted later
    ('11', '1', 'a', 'manager'),            -- Q: ended before the fix, membership changed later
    ('1a', '1', 'b', 'owner'),              -- I: the last owner MEMBERSHIP of org B
    ('15', '1', 'a', 'manager'),            -- S: the last ACTIVE governance engagement
    ('15', '2', 'a', 'owner')               -- S: a PAUSED governance engagement (set below)
  ) as g(p, n, o, slug);
update public.engagement_contexts set status = 'paused'
 where id = 'd15c0000-0000-4000-8000-00000000e152';

insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
select ('d15c0000-0000-4000-8000-00000000' || o || '000')::uuid,
       ('d15c0000-0000-4000-8000-0000000000' || p)::uuid, r, 'active', now(), 'test'
  from (values
    ('01', 'a', 'manager'), ('02', 'a', 'manager'),         -- B: membership only
    ('04', 'a', 'admin'),   ('05', 'a', 'manager'), ('06', 'a', 'manager'),
    ('07', 'a', 'manager'), ('08', 'a', 'manager'), ('09', 'a', 'manager'),
    ('0a', 'a', 'manager'), ('0b', 'a', 'manager'), ('0c', 'a', 'manager'),
    ('0d', 'a', 'member'),  ('1a', 'b', 'owner'),   ('15', 'a', 'manager'),
    ('12', 'a', 'external_manager')                 -- R1: manager engagement granted below
  ) as g(p, o, r);

-- R2 / N4: a manager engagement grant_org_manager created two hours ago (its 'granted'
-- audit row, the shape before this migration: no membership_id), on an external_manager
-- (13) / manager (14) membership accepted before it; ended an hour ago by a pre-fix removal.
insert into public.company_memberships
  (organization_id, profile_id, role, status, accepted_at, source, created_at, updated_at)
select 'd15c0000-0000-4000-8000-00000000a000', ('d15c0000-0000-4000-8000-0000000000' || p)::uuid, r, 'active',
       now() - interval '3 hours', 'test', now() - interval '3 hours', now() - interval '3 hours'
  from (values ('13', 'external_manager'), ('14', 'manager')) as g(p, r);
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, ended_at, hash_self)
select ('d15c0000-0000-4000-8000-00000000e' || p || '1')::uuid, ('d15c0000-0000-4000-8000-0000000000' || p)::uuid,
       'd15c0000-0000-4000-8000-00000000a000', 'manager', 'ended', current_date, md5(p || '1manager')
  from unnest(array['13', '14']) as p;
insert into public.audit_logs (actor_id, action, entity, entity_id, payload, occurred_at)
select 'd15c0000-0000-4000-8000-00000000000e', a, 'engagement_contexts', ('d15c0000-0000-4000-8000-00000000e' || p || '1')::uuid,
       case when a = 'grant_org_manager'
            then jsonb_build_object('organization_id', 'd15c0000-0000-4000-8000-00000000a000', 'relationship_slug', 'manager',
                                    'result', 'granted')
            else jsonb_build_object('organization_id', 'd15c0000-0000-4000-8000-00000000a000', 'from_role', 'manager',
                                    'to_role', 'ended', 'source', 'pre-fix') end,
       case when a = 'grant_org_manager' then now() - interval '2 hours' else now() - interval '1 hour' end
  from unnest(array['13', '14']) as p, unnest(array['grant_org_manager', 'end_org_membership']) as a;

-- An older paused sibling follows the original repair (08). An unchanged
-- sibling is also preserved when no membership qualifies for repair (11).
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, hash_self)
select ('d15c0000-0000-4000-8000-00000000e' || p || '2')::uuid,
       ('d15c0000-0000-4000-8000-0000000000' || p)::uuid,
       'd15c0000-0000-4000-8000-00000000a000', 'owner', 'paused', md5(p || '2owner')
  from unnest(array['08', '11']) as p;

-- H / O / Q: the state a removal made before this fix left behind: the engagement
-- ended (with the audit row the old end_org_membership_v1 wrote) and the membership
-- left alone. Later than the memberships above (created at now()).
update public.engagement_contexts set status = 'ended', ended_at = current_date
 where id in ('d15c0000-0000-4000-8000-00000000e081', 'd15c0000-0000-4000-8000-00000000e101',
              'd15c0000-0000-4000-8000-00000000e111');
insert into public.audit_logs (actor_id, action, entity, entity_id, payload, occurred_at)
select 'd15c0000-0000-4000-8000-00000000000e', 'end_org_membership', 'engagement_contexts', e,
       jsonb_build_object('organization_id', 'd15c0000-0000-4000-8000-00000000a000', 'from_role', 'manager',
                          'to_role', 'ended', 'source', 'pre-fix'),
       clock_timestamp()
  from unnest(array['d15c0000-0000-4000-8000-00000000e081', 'd15c0000-0000-4000-8000-00000000e101',
                    'd15c0000-0000-4000-8000-00000000e111']::uuid[]) as e;
-- O: a manager membership granted AFTER that end (a later re-grant).
insert into public.company_memberships
  (organization_id, profile_id, role, status, accepted_at, source, created_at, updated_at)
values ('d15c0000-0000-4000-8000-00000000a000', 'd15c0000-0000-4000-8000-000000000010', 'manager', 'active',
        clock_timestamp() + interval '1 minute', 'test',
        clock_timestamp() + interval '1 minute', clock_timestamp() + interval '1 minute');
-- Newer paused rows survive both a no-op replay (10) and a genuine repair (13).
insert into public.engagement_contexts
  (id, profile_id, organization_id, relationship_slug, status, hash_self, created_at, updated_at)
select ('d15c0000-0000-4000-8000-00000000e' || p || '2')::uuid,
       ('d15c0000-0000-4000-8000-0000000000' || p)::uuid,
       'd15c0000-0000-4000-8000-00000000a000', 'owner', 'paused', md5(p || '2owner'),
       clock_timestamp() + interval '2 minutes', clock_timestamp() + interval '2 minutes'
  from unnest(array['10', '13']) as p;
-- Q: an old membership whose role was changed (to admin) AFTER that end.
insert into public.company_memberships
  (organization_id, profile_id, role, status, accepted_at, source, created_at, updated_at)
values ('d15c0000-0000-4000-8000-00000000a000', 'd15c0000-0000-4000-8000-000000000011', 'admin', 'active',
        now() - interval '1 day', 'test', now() - interval '1 day', clock_timestamp() + interval '1 minute');
-- I: org B's pointer keeps its owner ENGAGEMENT but holds 'admin' as membership,
-- so 1a's membership is the organization's only owner membership.
update public.company_memberships set role = 'admin'
 where organization_id = 'd15c0000-0000-4000-8000-00000000b000'
   and profile_id = 'd15c0000-0000-4000-8000-00000000001e';

-- Project role: 01 is named a project manager (project_members confers no authority; the
-- row is the person's project history and is kept).
insert into public.project_members (project_id, profile_id, role)
values ('d15c0000-0000-4000-8000-00000000a0a0', 'd15c0000-0000-4000-8000-000000000001', 'manager');

-- Work history (decision 0025): the worker's journal entry in org A (j0f) and the manager's
-- own journal entry on the manager engagement (j01). Written with no session identity, as
-- the privileged writer; the chain trigger sets the hash.
insert into public.journal_entries
  (id, worker_id, engagement_context_id, entry_type_slug, original_text, original_language, hash_self)
select ('d15c0000-0000-4000-8000-0000000ab0' || p)::uuid,
       (select w.id from public.workers w where w.profile_id = ('d15c0000-0000-4000-8000-0000000000' || p)::uuid),
       ('d15c0000-0000-4000-8000-00000000e' || p || '1')::uuid,
       'freeform', 'Synthetic regression entry', 'en', 'set-by-trigger'
  from unnest(array['0f', '01']) as p;

-- ── Reading as a person ───────────────────────────────────────────────
create function pg_temp.rm_as(p text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', 'd15c0000-0000-4000-8000-0000000000' || p, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', 'd15c0000-0000-4000-8000-0000000000' || p, true);
end $$;

-- What a person can still reach in org A. The authority helpers are evaluated
-- for that person's session (some are internal, with no client EXECUTE grant);
-- the rows are read UNDER RLS as that person.
create function pg_temp.rm_reach(p text) returns jsonb language plpgsql as $$
declare
  v_org uuid := 'd15c0000-0000-4000-8000-00000000a000';
  h jsonb;
  r jsonb;
begin
  perform pg_temp.rm_as(p);
  select jsonb_build_object(
    'manages',        public.manages_organization(v_org),
    'profile_manages', public.profile_manages_organization_v1(('d15c0000-0000-4000-8000-0000000000' || p)::uuid, v_org),
    'demand',         public.has_org_demand_access(v_org),
    'owner_admin',    public.org_owner_admin_v1(v_org),
    'member',         public.is_active_org_member(v_org),
    'belongs',        public.belongs_to_organization(v_org),
    'co_manage_owner', public.profiles_co_manage_organization_v1(
                        ('d15c0000-0000-4000-8000-0000000000' || p)::uuid,
                        'd15c0000-0000-4000-8000-00000000000e'),
    -- Project context: project management follows organization authority.
    'manage_project', public.can_manage_project('d15c0000-0000-4000-8000-00000000a0a0'),
    -- Company / agency context: owner-equivalence over the bound company C.
    'owns_client_company', public.owns_company('d15c0000-0000-4000-8000-00000000c0c0'))
    into h;
  set local role authenticated;
  select h || jsonb_build_object(
    'worker_engagement_rows', (select count(*) from public.engagement_contexts
                                where id = 'd15c0000-0000-4000-8000-00000000e0f1'),
    'others_memberships', (select count(*) from public.company_memberships
                            where organization_id = v_org
                              and profile_id <> ('d15c0000-0000-4000-8000-0000000000' || p)::uuid),
    'org_rows',       (select count(*) from public.organizations where id = v_org),
    'project_rows',   (select count(*) from public.projects where id = 'd15c0000-0000-4000-8000-00000000a0a0'),
    'own_engagements', (select count(*) from public.engagement_contexts
                         where profile_id = ('d15c0000-0000-4000-8000-0000000000' || p)::uuid
                           and organization_id = v_org),
    'own_memberships', (select count(*) from public.company_memberships
                         where profile_id = ('d15c0000-0000-4000-8000-0000000000' || p)::uuid),
    'client_connection_rows', (select count(*) from public.agency_client_connections
                                where id = 'd15c0000-0000-4000-8000-00000000acc0'),
    'worker_journal_rows', (select count(*) from public.journal_entries
                             where id = 'd15c0000-0000-4000-8000-0000000ab00f'),
    'own_journal_rows', (select count(*) from public.journal_entries
                          where id = ('d15c0000-0000-4000-8000-0000000ab0' || p)::uuid))
    into r;
  reset role;
  return r;
end $$;

-- own_floor: how many of their own org A engagements the person must still see
-- (1 for everyone who held one; 0 for the membership-only person).
create function pg_temp.rm_assert_removed(c text, p text, own_floor int default 1) returns void language plpgsql as $$
declare r jsonb := pg_temp.rm_reach(p);
begin
  if (r->>'manages')::boolean or (r->>'profile_manages')::boolean or (r->>'demand')::boolean
     or (r->>'owner_admin')::boolean or (r->>'co_manage_owner')::boolean then
    raise exception 'FAIL %: removed person still governs org A: %', c, r;
  end if;
  if (r->>'manage_project')::boolean or (r->>'owns_client_company')::boolean then
    raise exception 'FAIL %: removed person still manages org A''s project or company: %', c, r;
  end if;
  if (r->>'worker_engagement_rows')::int <> 0 or (r->>'project_rows')::int <> 0
     or (r->>'worker_journal_rows')::int <> 0 or (r->>'client_connection_rows')::int <> 0 then
    raise exception 'FAIL %: removed person still reads org A''s people / projects / journal / clients: %', c, r;
  end if;
  if (r->>'own_engagements')::int < own_floor then
    raise exception 'FAIL %: removed person lost their own history: %', c, r;
  end if;
end $$;

create function pg_temp.rm_assert_governs(c text, p text) returns void language plpgsql as $$
declare r jsonb := pg_temp.rm_reach(p);
begin
  if not (r->>'manages')::boolean or (r->>'worker_engagement_rows')::int <> 1 or (r->>'project_rows')::int <> 1
     or not (r->>'manage_project')::boolean or (r->>'worker_journal_rows')::int <> 1 then
    raise exception 'FAIL %: person should still govern org A: %', c, r;
  end if;
end $$;

-- End an engagement as a person; returns the jsonb outcome.
create function pg_temp.rm_end(actor text, ec text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform pg_temp.rm_as(actor);
  set local role authenticated;
  r := public.end_org_membership_v1(('d15c0000-0000-4000-8000-00000000e' || ec)::uuid, 'regression');
  reset role;
  return r;
end $$;

create function pg_temp.rm_membership_status(p text, o text) returns text language sql as $$
  select coalesce(string_agg(m.role || ':' || m.status, ',' order by m.created_at, m.id), 'none')
    from public.company_memberships m
   where m.profile_id = ('d15c0000-0000-4000-8000-0000000000' || p)::uuid
     and m.organization_id = ('d15c0000-0000-4000-8000-00000000' || o || '000')::uuid
$$;

create function pg_temp.rm_engagement_status(ec text) returns text language sql as $$
  select status from public.engagement_contexts where id = ('d15c0000-0000-4000-8000-00000000e' || ec)::uuid
$$;

-- ── P. Before any removal every person under test governs (the bug's precondition) ──
do $$
begin
  perform pg_temp.rm_assert_governs('P01', '01');
  perform pg_temp.rm_assert_governs('P02', '02');
  perform pg_temp.rm_assert_governs('P03', '03');
  perform pg_temp.rm_assert_governs('P08', '08');   -- engagement ended, membership survived
  -- The admin (04) is owner-equivalent over company C and reads agency X's client connection.
  if not (pg_temp.rm_reach('04')->>'owns_client_company')::boolean
     or (pg_temp.rm_reach('04')->>'client_connection_rows')::int <> 1 then
    raise exception 'FAIL P04: the admin does not reach the company / agency context: %', pg_temp.rm_reach('04');
  end if;
  if (pg_temp.rm_reach('01')->>'own_journal_rows')::int <> 1 then
    raise exception 'FAIL P01: the manager does not read their own journal entry: %', pg_temp.rm_reach('01');
  end if;
  raise notice 'PASS P every grant path governs before removal (incl. the pre-fix leftover)';
end $$;

-- ── A. Engagement + membership, removed by the owner ──────────────────
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('0e', '011');
  if r->>'outcome' <> 'ended' or (r->>'governance_memberships_revoked')::int <> 1 then
    raise exception 'FAIL A: outcome %', r;
  end if;
  if pg_temp.rm_engagement_status('011') <> 'ended' or pg_temp.rm_membership_status('01', 'a') <> 'manager:revoked' then
    raise exception 'FAIL A: rows % / %', pg_temp.rm_engagement_status('011'), pg_temp.rm_membership_status('01', 'a');
  end if;
  perform pg_temp.rm_assert_removed('A', '01');
  if (pg_temp.rm_reach('01')->>'member')::boolean or (pg_temp.rm_reach('01')->>'belongs')::boolean
     or (pg_temp.rm_reach('01')->>'org_rows')::int <> 0 or (pg_temp.rm_reach('01')->>'others_memberships')::int <> 0
     or (pg_temp.rm_reach('01')->>'own_memberships')::int <> 1 then
    raise exception 'FAIL A: removed person still a member of org A: %', pg_temp.rm_reach('01');
  end if;
  if not exists (select 1 from public.audit_logs a
                  where a.action = 'membership_revoke' and a.entity = 'company_memberships'
                    and a.payload->>'source' = 'end_org_membership'
                    and a.payload->>'revoked_profile_id' = 'd15c0000-0000-4000-8000-000000000001') then
    raise exception 'FAIL A: no membership_revoke audit row';
  end if;
  -- Work history kept (decision 0025): the person's own journal entry stays, readable to
  -- them, on the ended engagement; the rows are end-dated, never deleted; the project role
  -- row stays as history without authority.
  if (pg_temp.rm_reach('01')->>'own_journal_rows')::int <> 1 then
    raise exception 'FAIL A history: the removed manager lost their own journal entry: %', pg_temp.rm_reach('01');
  end if;
  if not exists (select 1 from public.journal_entries j
                  where j.id = 'd15c0000-0000-4000-8000-0000000ab001'
                    and j.engagement_context_id = 'd15c0000-0000-4000-8000-00000000e011'
                    and j.deleted_at is null and j.superseded_by is null)
     or not exists (select 1 from public.engagement_contexts ec
                     where ec.id = 'd15c0000-0000-4000-8000-00000000e011' and ec.ended_at is not null)
     or not exists (select 1 from public.company_memberships m
                     where m.profile_id = 'd15c0000-0000-4000-8000-000000000001'
                       and m.status = 'revoked' and m.revoked_at is not null and m.accepted_at is not null)
     or not exists (select 1 from public.project_members pm
                     where pm.profile_id = 'd15c0000-0000-4000-8000-000000000001'
                       and pm.project_id = 'd15c0000-0000-4000-8000-00000000a0a0') then
    raise exception 'FAIL A history: a historical row was deleted or not end-dated';
  end if;
  -- A second call is idempotent and writes nothing more.
  r := pg_temp.rm_end('0e', '011');
  if r->>'outcome' <> 'already_ended' or (r->>'governance_memberships_revoked')::int <> 0 then
    raise exception 'FAIL A: repeat %', r;
  end if;
  -- Management cannot be granted again without a fresh, accepted governance membership.
  perform pg_temp.rm_as('0e');
  set local role authenticated;
  if public.grant_org_manager('d15c0000-0000-4000-8000-00000000a000', 'd15c0000-0000-4000-8000-000000000001')
     <> 'not_a_governance_member' then
    raise exception 'FAIL A: a removed manager was granted management again';
  end if;
  reset role;
  raise notice 'PASS A engagement + membership: both closed, no org reach, own history kept';
end $$;

-- ── B. Membership only, revoked through membership_revoke_v1 ──────────
do $$
declare v text;
begin
  perform pg_temp.rm_as('0e');
  set local role authenticated;
  v := public.membership_revoke_v1((select id from public.company_memberships
                                     where profile_id = 'd15c0000-0000-4000-8000-000000000002' and status = 'active'));
  reset role;
  if v <> 'revoked' then raise exception 'FAIL B: %', v; end if;
  perform pg_temp.rm_assert_removed('B', '02', 0);
  raise notice 'PASS B membership only: revoked, no org reach';
end $$;

-- ── C. Engagement only ────────────────────────────────────────────────
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('0e', '031');
  if r->>'outcome' <> 'ended' or (r->>'governance_memberships_revoked')::int <> 0 then
    raise exception 'FAIL C: %', r;
  end if;
  perform pg_temp.rm_assert_removed('C', '03');
  raise notice 'PASS C engagement only: ended, no org reach';
end $$;

-- ── D. Manager engagement + ADMIN membership ──────────────────────────
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('0e', '041');
  if r->>'outcome' <> 'ended' or pg_temp.rm_membership_status('04', 'a') <> 'admin:revoked' then
    raise exception 'FAIL D: % / %', r, pg_temp.rm_membership_status('04', 'a');
  end if;
  perform pg_temp.rm_assert_removed('D', '04');
  raise notice 'PASS D admin membership closed with the manager engagement (company and agency client context gone)';
end $$;

-- ── E. Two governance engagements: the membership ends with the LAST ──
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('0e', '051');
  if r->>'outcome' <> 'ended' or (r->>'governance_memberships_revoked')::int <> 0
     or pg_temp.rm_membership_status('05', 'a') <> 'manager:active' then
    raise exception 'FAIL E1: % / %', r, pg_temp.rm_membership_status('05', 'a');
  end if;
  perform pg_temp.rm_assert_governs('E1', '05');
  r := pg_temp.rm_end('0e', '052');
  if r->>'outcome' <> 'ended' or pg_temp.rm_membership_status('05', 'a') <> 'manager:revoked' then
    raise exception 'FAIL E2: % / %', r, pg_temp.rm_membership_status('05', 'a');
  end if;
  perform pg_temp.rm_assert_removed('E2', '05');
  raise notice 'PASS E membership kept while another governance engagement lives, closed with the last';
end $$;

-- ── F. A manager leaves by itself ─────────────────────────────────────
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('06', '061');
  if r->>'outcome' <> 'ended' or pg_temp.rm_membership_status('06', 'a') <> 'manager:revoked' then
    raise exception 'FAIL F: % / %', r, pg_temp.rm_membership_status('06', 'a');
  end if;
  perform pg_temp.rm_assert_removed('F', '06');
  raise notice 'PASS F self-leave closes the membership';
end $$;

-- ── G. end_engagement_lifecycle_v1 door ───────────────────────────────
do $$
declare v text;
begin
  perform pg_temp.rm_as('0e');
  set local role authenticated;
  v := public.end_engagement_lifecycle_v1('d15c0000-0000-4000-8000-00000000e071', 'termination', 'regression');
  reset role;
  if v <> 'ended' or pg_temp.rm_membership_status('07', 'a') <> 'manager:revoked' then
    raise exception 'FAIL G: % / %', v, pg_temp.rm_membership_status('07', 'a');
  end if;
  perform pg_temp.rm_assert_removed('G', '07');
  raise notice 'PASS G lifecycle end closes the membership';
end $$;

-- ── H. A removal made before the fix is healed by repeating it ────────
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('0e', '081');
  if r->>'outcome' <> 'already_ended' or (r->>'governance_memberships_revoked')::int <> 1 then
    raise exception 'FAIL H: %', r;
  end if;
  if pg_temp.rm_engagement_status('082') is distinct from 'ended' then
    raise exception 'FAIL H paused sibling: expected ended';
  end if;
  perform pg_temp.rm_assert_removed('H', '08');
  raise notice 'PASS H pre-fix leftover membership closed on repeat (already_ended)';
end $$;

-- ── I. The last owner MEMBERSHIP is refused and nothing is written ────
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('1e', '1a1');
  if r->>'outcome' <> 'last_owner' then raise exception 'FAIL I: %', r; end if;
  if pg_temp.rm_engagement_status('1a1') <> 'active' or pg_temp.rm_membership_status('1a', 'b') <> 'owner:active' then
    raise exception 'FAIL I: wrote % / %', pg_temp.rm_engagement_status('1a1'), pg_temp.rm_membership_status('1a', 'b');
  end if;
  raise notice 'PASS I last owner membership refused, nothing written';
end $$;

-- ── J. The membership doors end the governance engagement ─────────────
do $$
declare v text;
begin
  perform pg_temp.rm_as('0e');
  set local role authenticated;
  v := public.membership_revoke_v1((select id from public.company_memberships
                                     where profile_id = 'd15c0000-0000-4000-8000-000000000009' and status = 'active'));
  reset role;
  if v <> 'revoked' or pg_temp.rm_engagement_status('091') <> 'ended' then
    raise exception 'FAIL J1: % / %', v, pg_temp.rm_engagement_status('091');
  end if;
  perform pg_temp.rm_assert_removed('J1', '09');

  perform pg_temp.rm_as('0a');
  set local role authenticated;
  v := public.membership_leave_v1('d15c0000-0000-4000-8000-00000000a000');
  reset role;
  if v <> 'left' or pg_temp.rm_engagement_status('0a1') <> 'ended' then
    raise exception 'FAIL J2: % / %', v, pg_temp.rm_engagement_status('0a1');
  end if;
  perform pg_temp.rm_assert_removed('J2', '0a');

  perform pg_temp.rm_as('0e');
  set local role authenticated;
  v := public.membership_change_role_v1((select id from public.company_memberships
                                          where profile_id = 'd15c0000-0000-4000-8000-00000000000b' and status = 'active'), 'member');
  reset role;
  if v <> 'role_changed' or pg_temp.rm_engagement_status('0b1') <> 'ended'
     or pg_temp.rm_membership_status('0b', 'a') <> 'member:active' then
    raise exception 'FAIL J3: % / % / %', v, pg_temp.rm_engagement_status('0b1'), pg_temp.rm_membership_status('0b', 'a');
  end if;
  perform pg_temp.rm_assert_removed('J3', '0b');

  perform pg_temp.rm_as('0e');
  set local role authenticated;
  v := public.membership_change_role_v1((select id from public.company_memberships
                                          where profile_id = 'd15c0000-0000-4000-8000-00000000000c' and status = 'active'), 'external_manager');
  reset role;
  if v <> 'role_changed' or pg_temp.rm_engagement_status('0c1') <> 'ended'
     or pg_temp.rm_membership_status('0c', 'a') <> 'external_manager:active' then
    raise exception 'FAIL J4: % / % / %', v, pg_temp.rm_engagement_status('0c1'), pg_temp.rm_membership_status('0c', 'a');
  end if;
  -- Still an external manager by membership: governs, as the owner decided.
  perform pg_temp.rm_assert_governs('J4', '0c');
  raise notice 'PASS J revoke / leave / demote end the governance engagement';
end $$;

-- ── N. Repeating the end of a historical engagement never revokes a valid membership ──
do $$
declare r jsonb;
begin
  -- N1: 0c was demoted to external_manager (J4), which ended its manager engagement.
  r := pg_temp.rm_end('0e', '0c1');
  if r->>'outcome' <> 'already_ended' or (r->>'governance_memberships_revoked')::int <> 0
     or pg_temp.rm_membership_status('0c', 'a') <> 'external_manager:active' then
    raise exception 'FAIL N1: demoted external_manager revoked by a repeat: % / %', r, pg_temp.rm_membership_status('0c', 'a');
  end if;
  perform pg_temp.rm_assert_governs('N1', '0c');
  -- N2 (O): the membership was granted after the engagement ended.
  r := pg_temp.rm_end('0e', '101');
  if r->>'outcome' <> 'already_ended' or (r->>'governance_memberships_revoked')::int <> 0
     or pg_temp.rm_membership_status('10', 'a') <> 'manager:active' then
    raise exception 'FAIL N2: a later grant revoked by a repeat: % / %', r, pg_temp.rm_membership_status('10', 'a');
  end if;
  if pg_temp.rm_engagement_status('102') is distinct from 'paused' then
    raise exception 'FAIL N2 paused sibling: expected paused';
  end if;
  perform pg_temp.rm_assert_governs('N2', '10');
  -- N3 (Q): the membership's role changed after the engagement ended.
  r := pg_temp.rm_end('0e', '111');
  if r->>'outcome' <> 'already_ended' or (r->>'governance_memberships_revoked')::int <> 0
     or pg_temp.rm_membership_status('11', 'a') <> 'admin:active' then
    raise exception 'FAIL N3: a later role change revoked by a repeat: % / %', r, pg_temp.rm_membership_status('11', 'a');
  end if;
  if pg_temp.rm_engagement_status('112') is distinct from 'paused' then
    raise exception 'FAIL N3 paused sibling: expected paused';
  end if;
  perform pg_temp.rm_assert_governs('N3', '11');
  raise notice 'PASS N repeat heals only the membership the ended engagement left behind';
end $$;

-- ── R. A manager engagement grant_org_manager created rests on ANY governance membership ──
do $$
declare
  r   jsonb;
  v   text;
  v_e uuid;
  v_m uuid;
begin
  -- R1: granted now on an external_manager membership; the grant's audit row names it.
  perform pg_temp.rm_as('0e');
  set local role authenticated;
  v := public.grant_org_manager('d15c0000-0000-4000-8000-00000000a000', 'd15c0000-0000-4000-8000-000000000012');
  reset role;
  if v <> 'granted' then raise exception 'FAIL R1: grant %', v; end if;
  select ec.id into v_e from public.engagement_contexts ec
   where ec.profile_id = 'd15c0000-0000-4000-8000-000000000012' and ec.relationship_slug = 'manager';
  select m.id into v_m from public.company_memberships m
   where m.profile_id = 'd15c0000-0000-4000-8000-000000000012';
  if not exists (select 1 from public.audit_logs a
                  where a.action = 'grant_org_manager' and a.entity_id = v_e
                    and a.payload->>'membership_id' = v_m::text) then
    raise exception 'FAIL R1: the grant does not record the membership it rests on';
  end if;
  -- A removal made before the fix: the engagement ended, the membership left alone.
  update public.engagement_contexts set status = 'ended', ended_at = current_date where id = v_e;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload, occurred_at)
  values ('d15c0000-0000-4000-8000-00000000000e', 'end_org_membership', 'engagement_contexts', v_e,
          jsonb_build_object('from_role', 'manager', 'to_role', 'ended', 'source', 'pre-fix'), clock_timestamp());
  perform pg_temp.rm_assert_governs('R1 precondition', '12');
  perform pg_temp.rm_as('0e');
  set local role authenticated;
  r := public.end_org_membership_v1(v_e, 'regression');
  reset role;
  if r->>'outcome' <> 'already_ended' or (r->>'governance_memberships_revoked')::int <> 1
     or pg_temp.rm_membership_status('12', 'a') <> 'external_manager:revoked' then
    raise exception 'FAIL R1: external_manager membership the grant rested on kept: % / %', r, pg_temp.rm_membership_status('12', 'a');
  end if;
  perform pg_temp.rm_assert_removed('R1', '12');

  -- R2: a grant made before this migration (no membership_id), on an external_manager membership.
  perform pg_temp.rm_assert_governs('R2 precondition', '13');
  r := pg_temp.rm_end('0e', '131');
  if r->>'outcome' <> 'already_ended' or (r->>'governance_memberships_revoked')::int <> 1
     or pg_temp.rm_membership_status('13', 'a') <> 'external_manager:revoked' then
    raise exception 'FAIL R2: legacy grant''s external_manager membership kept: % / %', r, pg_temp.rm_membership_status('13', 'a');
  end if;
  if pg_temp.rm_engagement_status('132') is distinct from 'paused' then
    raise exception 'FAIL R2 paused sibling: expected paused';
  end if;
  perform pg_temp.rm_assert_removed('R2', '13');
  raise notice 'PASS R a repeat closes the external_manager membership a manager grant rested on';
end $$;

-- ── N4. ...but not one a demotion made AFTER the engagement ended ─────
do $$
declare r jsonb; v text;
begin
  perform pg_temp.rm_as('0e');
  set local role authenticated;
  v := public.membership_change_role_v1((select id from public.company_memberships
                                          where profile_id = 'd15c0000-0000-4000-8000-000000000014' and status = 'active'),
                                        'external_manager');
  reset role;
  if v <> 'role_changed' then raise exception 'FAIL N4: demotion %', v; end if;
  r := pg_temp.rm_end('0e', '141');
  if r->>'outcome' <> 'already_ended' or (r->>'governance_memberships_revoked')::int <> 0
     or pg_temp.rm_membership_status('14', 'a') <> 'external_manager:active' then
    raise exception 'FAIL N4: a demotion after the end revoked by a repeat: % / %', r, pg_temp.rm_membership_status('14', 'a');
  end if;
  perform pg_temp.rm_assert_governs('N4', '14');
  raise notice 'PASS N4 granted-on membership demoted after the end is kept';
end $$;

-- ── S. A paused governance engagement does not keep the access ───────
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('0e', '151');
  if r->>'outcome' <> 'ended' or (r->>'governance_memberships_revoked')::int <> 1
     or pg_temp.rm_membership_status('15', 'a') <> 'manager:revoked' then
    raise exception 'FAIL S: membership kept by a paused engagement: % / %', r, pg_temp.rm_membership_status('15', 'a');
  end if;
  if pg_temp.rm_engagement_status('152') <> 'ended' then
    raise exception 'FAIL S: the paused governance engagement survived (%)', pg_temp.rm_engagement_status('152');
  end if;
  perform pg_temp.rm_assert_removed('S', '15');
  raise notice 'PASS S paused is not access: membership revoked, paused engagement ended';
end $$;

-- ── Conversations of org A (gap 1), before K's removal ────────────────
-- c1 a 'team' thread the owner (0e) created with 0d and the worker 0f; c2 a thread the worker 0f
-- opened with 0d about one of org A's demands (0f raised a hand on it); c5 one stamped as about an org A booking (worker 0f);
-- c3 a DIRECT thread 0e opened with 0d; c4 a 'team' thread 0d created; c6 a 'team' thread
-- the owner created with 1f (roster case W).
insert into public.customer_requests (id, profile_id, title, status, organization_id)
values ('d15c0000-0000-4000-8000-00000000cd00', 'd15c0000-0000-4000-8000-00000000000e',
        'Revoked manager need', 'submitted', 'd15c0000-0000-4000-8000-00000000a000');
insert into public.booking_requests (id, owner_id, request_id, worker_id, status, organization_id)
values ('d15c0000-0000-4000-8000-00000000cb00', 'd15c0000-0000-4000-8000-00000000000e',
        'd15c0000-0000-4000-8000-00000000cd00',
        (select w.id from public.workers w where w.profile_id = 'd15c0000-0000-4000-8000-00000000000f'),
        'accepted', 'd15c0000-0000-4000-8000-00000000a000');
insert into public.demand_interest_signals (request_id, worker_id, status)
select 'd15c0000-0000-4000-8000-00000000cd00', w.id, 'interested'
  from public.workers w where w.profile_id = 'd15c0000-0000-4000-8000-00000000000f';
insert into public.conversations (id, kind, created_by, source_type, source_id, subject)
values ('d15c0000-0000-4000-8000-0000000c0001', 'team',   'd15c0000-0000-4000-8000-00000000000e', null, null, 'org A team'),
       ('d15c0000-0000-4000-8000-0000000c0002', 'direct', 'd15c0000-0000-4000-8000-00000000000f', 'demand_interest',
        'd15c0000-0000-4000-8000-00000000cd00', 'org A need'),
       ('d15c0000-0000-4000-8000-0000000c0003', 'direct', 'd15c0000-0000-4000-8000-00000000000e', null, null, 'personal'),
       ('d15c0000-0000-4000-8000-0000000c0004', 'team',   'd15c0000-0000-4000-8000-00000000000d', null, null, 'own thread'),
       ('d15c0000-0000-4000-8000-0000000c0005', 'direct', 'd15c0000-0000-4000-8000-00000000000e', 'accepted_booking',
        'd15c0000-0000-4000-8000-00000000cb00', 'org A booking'),
       ('d15c0000-0000-4000-8000-0000000c0006', 'team',   'd15c0000-0000-4000-8000-00000000000e', null, null, 'org A roster');
insert into public.conversation_participants (conversation_id, profile_id, added_by)
select ('d15c0000-0000-4000-8000-0000000c000' || c)::uuid, ('d15c0000-0000-4000-8000-0000000000' || p)::uuid,
       'd15c0000-0000-4000-8000-00000000000e'
  from (values ('1', '0e'), ('1', '0d'), ('1', '0f'), ('2', '0f'), ('2', '0d'), ('3', '0e'), ('3', '0d'),
               ('4', '0d'), ('4', '0e'), ('5', '0e'), ('5', '0d'), ('5', '0f'), ('6', '0e'), ('6', '1f')) as g(c, p);
insert into public.conversation_messages (conversation_id, author_id, body)
select ('d15c0000-0000-4000-8000-0000000c000' || c)::uuid, ('d15c0000-0000-4000-8000-0000000000' || p)::uuid, b
  from (values ('1', '0e', 'owner note'), ('1', '0d', 'manager own message'), ('2', '0f', 'need note'),
               ('3', '0d', 'personal note'), ('4', '0d', 'own thread note'), ('5', '0e', 'booking note'),
               ('6', '1f', 'roster note')) as g(c, p, b);

-- What a person reads of the six threads, under RLS: thread -> visible messages.
create function pg_temp.rm_conv_reads(p text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform pg_temp.rm_as(p);
  set local role authenticated;
  select coalesce(jsonb_object_agg(right(c.id::text, 1), (select count(*) from public.conversation_messages m
                                                          where m.conversation_id = c.id)), '{}'::jsonb)
    into r
    from public.conversations c
   where c.id::text like 'd15c0000-0000-4000-8000-0000000c000%';
  reset role;
  return r;
end $$;

do $$
begin
  if pg_temp.rm_conv_reads('0d') <> '{"1": 2, "2": 1, "3": 1, "4": 1, "5": 1}'::jsonb then
    raise exception 'FAIL T0: 0d does not read org A''s threads before removal: %', pg_temp.rm_conv_reads('0d');
  end if;
  raise notice 'PASS T0 the manager reads org A''s threads before removal';
end $$;

-- ── K. Governance engagement + 'member' membership: both end with the removal ─────
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('0e', '0d1');
  if r->>'outcome' <> 'ended' or (r->>'governance_memberships_revoked')::int <> 0
     or (r->>'member_memberships_revoked')::int <> 1
     or pg_temp.rm_membership_status('0d', 'a') <> 'member:revoked' then
    raise exception 'FAIL K: % / %', r, pg_temp.rm_membership_status('0d', 'a');
  end if;
  perform pg_temp.rm_assert_removed('K', '0d');
  if (pg_temp.rm_reach('0d')->>'member')::boolean or (pg_temp.rm_reach('0d')->>'belongs')::boolean then
    raise exception 'FAIL K: the removed person is still a member of org A: %', pg_temp.rm_reach('0d');
  end if;
  if not exists (select 1 from public.audit_logs a
                  where a.action = 'membership_revoke' and a.entity = 'company_memberships'
                    and a.payload->>'revoked_role' = 'member' and a.payload->>'source' = 'end_org_membership'
                    and a.payload->>'revoked_profile_id' = 'd15c0000-0000-4000-8000-00000000000d') then
    raise exception 'FAIL K: no membership_revoke audit row for the member membership';
  end if;
  raise notice 'PASS K member membership ends with the removal (gap 2), governance gone';

  -- T. Gap 1: the organization's threads close; the person's own thread and the direct one stay.
  if (r->>'conversations_revoked')::int <> 3 then
    raise exception 'FAIL T1: % org A threads closed, expected 3: %', r->>'conversations_revoked', r;
  end if;
  if pg_temp.rm_conv_reads('0d') <> '{"3": 1, "4": 1}'::jsonb then
    raise exception 'FAIL T1: the removed manager still reads org A''s threads: %', pg_temp.rm_conv_reads('0d');
  end if;
  if pg_temp.rm_conv_reads('0f') <> '{"1": 2, "2": 1, "5": 1}'::jsonb or pg_temp.rm_conv_reads('0e')->>'1' <> '2' then
    raise exception 'FAIL T2: the people who stay lost a thread: % / %', pg_temp.rm_conv_reads('0f'), pg_temp.rm_conv_reads('0e');
  end if;
  -- History kept: the participant rows are end-dated, the person's own message stays.
  if (select count(*) from public.conversation_participants cp
       where cp.profile_id = 'd15c0000-0000-4000-8000-00000000000d'
         and cp.revoked_at is not null and cp.revoked_by = 'd15c0000-0000-4000-8000-00000000000e') <> 3
     or (select count(*) from public.conversation_participants cp
          where cp.profile_id = 'd15c0000-0000-4000-8000-00000000000d') <> 5
     or not exists (select 1 from public.conversation_messages m
                     where m.author_id = 'd15c0000-0000-4000-8000-00000000000d' and m.body = 'manager own message')
     or (select count(*) from public.audit_logs a
          where a.action = 'conversation_participant_revoked'
            and a.payload->>'profile_id' = 'd15c0000-0000-4000-8000-00000000000d'
            and a.payload->>'source' = 'end_org_membership') <> 3 then
    raise exception 'FAIL T3 history: a participant row or the person''s own message was not kept';
  end if;
  -- A repeat writes nothing more.
  r := pg_temp.rm_end('0e', '0d1');
  if r->>'outcome' <> 'already_ended' or (r->>'conversations_revoked')::int <> 0 then
    raise exception 'FAIL T4: repeat %', r;
  end if;
  raise notice 'PASS T removed member loses org A''s threads; own thread, direct thread, messages and rows kept';
end $$;

-- ── K2. Gap 2: a member keeps the membership while another live engagement remains ──
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, hash_self)
values ('d15c0000-0000-4000-8000-00000000e1d1', 'd15c0000-0000-4000-8000-00000000001d',
        'd15c0000-0000-4000-8000-00000000a000', 'employee', 'active', md5('1d1employee')),
       ('d15c0000-0000-4000-8000-00000000e1d2', 'd15c0000-0000-4000-8000-00000000001d',
        'd15c0000-0000-4000-8000-00000000a000', 'collaborator', 'paused', md5('1d2collaborator'));
insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
values ('d15c0000-0000-4000-8000-00000000a000', 'd15c0000-0000-4000-8000-00000000001d', 'member', 'active', now(), 'test');
do $$
declare r jsonb;
begin
  r := pg_temp.rm_end('0e', '1d1');
  if r->>'outcome' <> 'ended' or (r->>'member_memberships_revoked')::int <> 0
     or pg_temp.rm_membership_status('1d', 'a') <> 'member:active' then
    raise exception 'FAIL K2: member revoked while a (paused) engagement remains: % / %', r, pg_temp.rm_membership_status('1d', 'a');
  end if;
  r := pg_temp.rm_end('0e', '1d2');
  if r->>'outcome' <> 'ended' or (r->>'member_memberships_revoked')::int <> 1
     or pg_temp.rm_membership_status('1d', 'a') <> 'member:revoked' then
    raise exception 'FAIL K2: member kept after the last engagement ended: % / %', r, pg_temp.rm_membership_status('1d', 'a');
  end if;
  if (select count(*) from public.engagement_contexts
       where profile_id = 'd15c0000-0000-4000-8000-00000000001d' and status = 'ended' and ended_at is not null) <> 2 then
    raise exception 'FAIL K2 history: the engagements were not end-dated';
  end if;
  raise notice 'PASS K2 member membership kept while another live engagement remains, ended with the last';
end $$;

-- ── W. Gaps 1 + 2 on the roster door: end_roster_link_v1 ─────────────
insert into public.company_workers (company_id, worker_id, status)
values ('d15c0000-0000-4000-8000-00000000c0c0',
        (select w.id from public.workers w where w.profile_id = 'd15c0000-0000-4000-8000-00000000001f'), 'active');
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, hash_self)
values ('d15c0000-0000-4000-8000-00000000e1f1', 'd15c0000-0000-4000-8000-00000000001f',
        'd15c0000-0000-4000-8000-00000000a000', 'employee', 'active', md5('1f1employee'));
insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
values ('d15c0000-0000-4000-8000-00000000a000', 'd15c0000-0000-4000-8000-00000000001f', 'member', 'active', now(), 'test');
do $$
declare r jsonb;
begin
  if pg_temp.rm_conv_reads('1f') <> '{"6": 1}'::jsonb then
    raise exception 'FAIL W0: the worker does not read the roster thread: %', pg_temp.rm_conv_reads('1f');
  end if;
  perform pg_temp.rm_as('0e');
  set local role authenticated;
  r := public.end_roster_link_v1('company', 'd15c0000-0000-4000-8000-00000000c0c0',
         (select w.id from public.workers w where w.profile_id = 'd15c0000-0000-4000-8000-00000000001f'), 'regression');
  reset role;
  if r->>'outcome' <> 'removed' or pg_temp.rm_engagement_status('1f1') <> 'ended'
     or pg_temp.rm_membership_status('1f', 'a') <> 'member:revoked' then
    raise exception 'FAIL W: % / % / %', r, pg_temp.rm_engagement_status('1f1'), pg_temp.rm_membership_status('1f', 'a');
  end if;
  if pg_temp.rm_conv_reads('1f') <> '{}'::jsonb
     or not exists (select 1 from public.conversation_messages m
                     where m.author_id = 'd15c0000-0000-4000-8000-00000000001f' and m.body = 'roster note')
     or not exists (select 1 from public.company_workers cw
                     where cw.company_id = 'd15c0000-0000-4000-8000-00000000c0c0' and cw.status = 'removed') then
    raise exception 'FAIL W: roster removal left the thread open or lost history: %', pg_temp.rm_conv_reads('1f');
  end if;
  raise notice 'PASS W roster removal ends the member membership and the organization''s thread; rows kept';
end $$;

-- ── X. Decision 0025: a candidate hired by org A keeps their OWN threads when they leave ──
-- 2c answered org A's need and was hired. c8 a scouting thread the owner opened with them;
-- c9 a demand_interest thread the owner opened after their hand was raised; ca a scouting
-- thread on another need (no hand, no booking) that a third person, 1f, later joined
-- (so it became a 'team' thread, and 1f was ADDED); cb a thread about their own booking.
insert into public.workers (profile_id, display_name)
values ('d15c0000-0000-4000-8000-00000000002c', 'Revoked manager candidate') on conflict (profile_id) do nothing;
insert into public.customer_requests (id, profile_id, title, status, organization_id)
values ('d15c0000-0000-4000-8000-00000000cd01', 'd15c0000-0000-4000-8000-00000000000e',
        'Revoked manager need 2', 'submitted', 'd15c0000-0000-4000-8000-00000000a000'),
       ('d15c0000-0000-4000-8000-00000000cd02', 'd15c0000-0000-4000-8000-00000000000e',
        'Revoked manager need 3', 'submitted', 'd15c0000-0000-4000-8000-00000000a000');
insert into public.demand_interest_signals (request_id, worker_id, status)
select 'd15c0000-0000-4000-8000-00000000cd01', w.id, 'interested'
  from public.workers w where w.profile_id = 'd15c0000-0000-4000-8000-00000000002c';
insert into public.booking_requests (id, owner_id, request_id, worker_id, status, organization_id)
values ('d15c0000-0000-4000-8000-00000000cb01', 'd15c0000-0000-4000-8000-00000000000e',
        'd15c0000-0000-4000-8000-00000000cd01',
        (select w.id from public.workers w where w.profile_id = 'd15c0000-0000-4000-8000-00000000002c'),
        'accepted', 'd15c0000-0000-4000-8000-00000000a000');
insert into public.conversations (id, kind, created_by, source_type, source_id, subject)
values ('d15c0000-0000-4000-8000-0000000c0008', 'direct', 'd15c0000-0000-4000-8000-00000000000e', 'scouting',
        'd15c0000-0000-4000-8000-00000000cd01', 'candidate scouting'),
       ('d15c0000-0000-4000-8000-0000000c0009', 'direct', 'd15c0000-0000-4000-8000-00000000000e', 'demand_interest',
        'd15c0000-0000-4000-8000-00000000cd01', 'candidate need'),
       ('d15c0000-0000-4000-8000-0000000c000a', 'direct', 'd15c0000-0000-4000-8000-00000000000e', 'scouting',
        'd15c0000-0000-4000-8000-00000000cd02', 'candidate scouting 2'),
       ('d15c0000-0000-4000-8000-0000000c000b', 'team', 'd15c0000-0000-4000-8000-00000000000e', 'accepted_booking',
        'd15c0000-0000-4000-8000-00000000cb01', 'candidate booking');
insert into public.conversation_participants (conversation_id, profile_id, added_by)
select ('d15c0000-0000-4000-8000-0000000c000' || c)::uuid, ('d15c0000-0000-4000-8000-0000000000' || p)::uuid,
       'd15c0000-0000-4000-8000-00000000000e'
  from unnest(array['8', '9', 'a', 'b']) as c, unnest(array['0e', '2c']) as p;
insert into public.conversation_messages (conversation_id, author_id, body)
select ('d15c0000-0000-4000-8000-0000000c000' || c)::uuid, 'd15c0000-0000-4000-8000-00000000000e', 'candidate note'
  from unnest(array['8', '9', 'a', 'b']) as c;
select public.add_conversation_participant_v1('d15c0000-0000-4000-8000-00000000000e',
  'd15c0000-0000-4000-8000-0000000c000a', 'd15c0000-0000-4000-8000-00000000001f');
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, hash_self)
values ('d15c0000-0000-4000-8000-00000000e2c1', 'd15c0000-0000-4000-8000-00000000002c',
        'd15c0000-0000-4000-8000-00000000a000', 'employee', 'active', md5('2c1employee'));
insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
values ('d15c0000-0000-4000-8000-00000000a000', 'd15c0000-0000-4000-8000-00000000002c', 'member', 'active', now(), 'test');
create temporary table t_candidate_rows on commit drop as
select cp.conversation_id, cp.visible_from, cp.added_at
  from public.conversation_participants cp where cp.profile_id = 'd15c0000-0000-4000-8000-00000000002c';

do $$
declare
  r jsonb;
  v_reads jsonb := '{"8": 1, "9": 1, "a": 1, "b": 1}'::jsonb;
begin
  if pg_temp.rm_conv_reads('2c') <> v_reads then
    raise exception 'FAIL X0: the candidate does not read their threads: %', pg_temp.rm_conv_reads('2c');
  end if;
  r := pg_temp.rm_end('0e', '2c1');
  if r->>'outcome' <> 'ended' or (r->>'member_memberships_revoked')::int <> 1
     or (r->>'conversations_revoked')::int <> 0 then
    raise exception 'FAIL X1: removal of the hired candidate: %', r;
  end if;
  if pg_temp.rm_conv_reads('2c') <> v_reads then
    raise exception 'FAIL X1: the removed worker lost their own thread: %', pg_temp.rm_conv_reads('2c');
  end if;
  -- Added again by the owner: nothing was revoked, so nothing is cut to "from now".
  if public.add_conversation_participant_v1('d15c0000-0000-4000-8000-00000000000e',
       'd15c0000-0000-4000-8000-0000000c0008', 'd15c0000-0000-4000-8000-00000000002c') <> 'already_participant'
     or exists (select 1 from public.conversation_participants cp
                  join t_candidate_rows t using (conversation_id)
                 where cp.profile_id = 'd15c0000-0000-4000-8000-00000000002c'
                   and (cp.revoked_at is not null or cp.visible_from is distinct from t.visible_from
                        or cp.added_at is distinct from t.added_at))
     or pg_temp.rm_conv_reads('2c') <> v_reads then
    raise exception 'FAIL X2: the worker''s earlier visibility changed: %', pg_temp.rm_conv_reads('2c');
  end if;
  -- The person who was only ADDED to the candidate's thread does lose it once removed
  -- (1f left org A in case W; the step is run directly, as the doors run it).
  r := public.membership_close_removed_access_v1('d15c0000-0000-4000-8000-00000000a000',
         'd15c0000-0000-4000-8000-00000000001f', 'd15c0000-0000-4000-8000-00000000000e', 'regression', true);
  if (r->>'conversations_revoked')::int <> 1 or pg_temp.rm_conv_reads('1f') <> '{}'::jsonb then
    raise exception 'FAIL X3: a person added to the candidate''s thread kept it: % / %', r, pg_temp.rm_conv_reads('1f');
  end if;
  raise notice 'PASS X a hired candidate keeps their own threads, full visibility included, when removed';
end $$;

-- ── U. Gap 3: a creator who never held a membership loses owner rights with the engagement ──
select set_config('lm.claim_link', 'on', true);
insert into public.companies (id, profile_id, legal_name, display_name)
values ('d15c0000-0000-4000-8000-00000000c0d0', 'd15c0000-0000-4000-8000-000000000016', 'Creator company D', 'Creator company D'),
       ('d15c0000-0000-4000-8000-00000000c0e0', 'd15c0000-0000-4000-8000-000000000017', 'Creator company E', 'Creator company E');
select set_config('lm.claim_link', '', true);
insert into public.organizations (id, organization_type, owner_profile_id, display_name, legacy_company_id)
values ('d15c0000-0000-4000-8000-00000000d000', 'company', 'd15c0000-0000-4000-8000-00000000000e', 'Creator org D',
        'd15c0000-0000-4000-8000-00000000c0d0'),
       ('d15c0000-0000-4000-8000-00000000e000', 'company', 'd15c0000-0000-4000-8000-00000000000e', 'Creator org E',
        'd15c0000-0000-4000-8000-00000000c0e0');
insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, status, hash_self)
select o.owner_profile_id, o.id, 'owner', 'active', md5(o.id::text || ':owner')
  from public.organizations o
 where o.id in ('d15c0000-0000-4000-8000-00000000d000', 'd15c0000-0000-4000-8000-00000000e000')
   and not exists (select 1 from public.engagement_contexts ec
                    where ec.organization_id = o.id and ec.profile_id = o.owner_profile_id
                      and ec.relationship_slug = 'owner' and ec.status = 'active');
-- 16: the creator of D, an owner by engagement only (no membership). 17: the creator of E,
-- whose earlier owner engagement ended and who holds a current one again.
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, ended_at, hash_self)
values ('d15c0000-0000-4000-8000-00000000e161', 'd15c0000-0000-4000-8000-000000000016',
        'd15c0000-0000-4000-8000-00000000d000', 'owner', 'active', null, md5('161owner')),
       ('d15c0000-0000-4000-8000-00000000e171', 'd15c0000-0000-4000-8000-000000000017',
        'd15c0000-0000-4000-8000-00000000e000', 'owner', 'ended', current_date - 30, md5('171owner')),
       ('d15c0000-0000-4000-8000-00000000e172', 'd15c0000-0000-4000-8000-000000000017',
        'd15c0000-0000-4000-8000-00000000e000', 'owner', 'active', null, md5('172owner'));

-- The other direct creator surfaces of D and E (section 12-13): a location, a match on a
-- project of the company (worker 0f), and an LMC company account with a purchase, a lot,
-- a spend and its lot consumption.
insert into public.company_locations (id, company_id, kind, country)
values ('d15c0000-0000-4000-8000-0000000010d0', 'd15c0000-0000-4000-8000-00000000c0d0', 'operating', 'LT'),
       ('d15c0000-0000-4000-8000-0000000010e0', 'd15c0000-0000-4000-8000-00000000c0e0', 'operating', 'LT');
insert into public.projects (id, company_id, title)
values ('d15c0000-0000-4000-8000-0000000020d0', 'd15c0000-0000-4000-8000-00000000c0d0', 'Creator project D'),
       ('d15c0000-0000-4000-8000-0000000020e0', 'd15c0000-0000-4000-8000-00000000c0e0', 'Creator project E');
insert into public.job_demands (id, project_id, role_title)
values ('d15c0000-0000-4000-8000-0000000030d0', 'd15c0000-0000-4000-8000-0000000020d0', 'Creator demand D'),
       ('d15c0000-0000-4000-8000-0000000030e0', 'd15c0000-0000-4000-8000-0000000020e0', 'Creator demand E');
insert into public.matches (id, worker_id, job_demand_id)
select ('d15c0000-0000-4000-8000-0000000040' || x)::uuid,
       (select w.id from public.workers w where w.profile_id = 'd15c0000-0000-4000-8000-00000000000f'),
       ('d15c0000-0000-4000-8000-0000000030' || x)::uuid
  from unnest(array['d0', 'e0']) as x;
insert into public.lmc_accounts (id, subject_type, company_id)
values ('d15c0000-0000-4000-8000-0000000050d0', 'company', 'd15c0000-0000-4000-8000-00000000c0d0'),
       ('d15c0000-0000-4000-8000-0000000050e0', 'company', 'd15c0000-0000-4000-8000-00000000c0e0');
insert into public.lmc_transactions (id, account_id, kind, amount_cents, idempotency_key, reason)
select ('d15c0000-0000-4000-8000-00000000' || k || x)::uuid, ('d15c0000-0000-4000-8000-0000000050' || x)::uuid,
       case k when '60' then 'purchased' else 'spend' end, 100, 'rm-creator-' || k || x, 'regression'
  from unnest(array['d0', 'e0']) as x, unnest(array['60', '61']) as k;
insert into public.lmc_lots (id, account_id, transaction_id, source_kind, amount_cents)
select ('d15c0000-0000-4000-8000-0000000070' || x)::uuid, ('d15c0000-0000-4000-8000-0000000050' || x)::uuid,
       ('d15c0000-0000-4000-8000-0000000060' || x)::uuid, 'purchased', 100
  from unnest(array['d0', 'e0']) as x;
insert into public.lmc_lot_consumptions (account_id, lot_id, transaction_id, consumption_kind, amount_cents)
select ('d15c0000-0000-4000-8000-0000000050' || x)::uuid, ('d15c0000-0000-4000-8000-0000000070' || x)::uuid,
       ('d15c0000-0000-4000-8000-0000000061' || x)::uuid, 'spend', 40
  from unnest(array['d0', 'e0']) as x;

-- What person p reaches on company x ('d0' / 'e0') through the other creator surfaces:
-- save_company_location_v1 (then remove_company_location_v1 of the saved row) or, when the
-- save is refused, remove_company_location_v1 of the fixture row; can_access_match; and
-- the LMC rows of the company account read under RLS.
create function pg_temp.rm_surfaces(p text, x text) returns jsonb language plpgsql as $$
declare
  v_save text := 'ok';
  v_id uuid;
  v_removed boolean;
  v_match boolean;
  v_lmc jsonb;
  v_acc uuid := ('d15c0000-0000-4000-8000-0000000050' || x)::uuid;
begin
  perform pg_temp.rm_as(p);
  begin
    v_id := public.save_company_location_v1('operating', 'LV');
  exception when others then
    v_save := sqlstate;
  end;
  v_removed := public.remove_company_location_v1(
                 coalesce(v_id, ('d15c0000-0000-4000-8000-0000000010' || x)::uuid));
  v_match := public.can_access_match(('d15c0000-0000-4000-8000-0000000040' || x)::uuid);
  set local role authenticated;
  v_lmc := jsonb_build_array(
    (select count(*) from public.lmc_accounts where id = v_acc),
    (select count(*) from public.lmc_transactions where account_id = v_acc),
    (select count(*) from public.lmc_lots where account_id = v_acc),
    (select count(*) from public.lmc_lot_consumptions where account_id = v_acc));
  reset role;
  return jsonb_build_object('save', v_save, 'remove', v_removed, 'match', v_match, 'lmc', v_lmc);
end $$;

create function pg_temp.rm_owns(p text, company text) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform pg_temp.rm_as(p);
  v := public.owns_company(('d15c0000-0000-4000-8000-00000000' || company)::uuid);
  return v;
end $$;

do $$
declare r jsonb;
begin
  if not pg_temp.rm_owns('16', 'c0d0') or not pg_temp.rm_owns('17', 'c0e0') then
    raise exception 'FAIL U0: the creators do not own their companies before removal';
  end if;
  if pg_temp.rm_surfaces('16', 'd0') <> '{"save": "ok", "remove": true, "match": true, "lmc": [1, 2, 1, 1]}'::jsonb
     or pg_temp.rm_surfaces('17', 'e0') <> '{"save": "ok", "remove": true, "match": true, "lmc": [1, 2, 1, 1]}'::jsonb then
    raise exception 'FAIL U0 surfaces: % %', pg_temp.rm_surfaces('16', 'd0'), pg_temp.rm_surfaces('17', 'e0');
  end if;
  if exists (select 1 from public.company_memberships where profile_id = 'd15c0000-0000-4000-8000-000000000016') then
    raise exception 'FAIL U0: the creator of D holds a membership (precondition)';
  end if;
  r := pg_temp.rm_end('0e', '161');
  if r->>'outcome' <> 'ended' then raise exception 'FAIL U1: %', r; end if;
  if pg_temp.rm_owns('16', 'c0d0') then
    raise exception 'FAIL U1: the removed creator still owns the company through the creator check';
  end if;
  -- ... nor through the location RPCs, the match check or the LMC read policies.
  if pg_temp.rm_surfaces('16', 'd0') <> '{"save": "42501", "remove": false, "match": false, "lmc": [0, 0, 0, 0]}'::jsonb then
    raise exception 'FAIL U1 surfaces: the removed creator still reaches %', pg_temp.rm_surfaces('16', 'd0');
  end if;
  if not exists (select 1 from public.company_locations where id = 'd15c0000-0000-4000-8000-0000000010d0') then
    raise exception 'FAIL U1 surfaces: the removed creator deleted a company location';
  end if;
  -- The worker on the match keeps the worker arm.
  perform pg_temp.rm_as('0f');
  if not public.can_access_match('d15c0000-0000-4000-8000-0000000040d0') then
    raise exception 'FAIL U1 surfaces: the worker lost access to the match';
  end if;
  perform pg_temp.rm_as('16');
  if public.manages_organization('d15c0000-0000-4000-8000-00000000d000') then
    raise exception 'FAIL U1: the removed creator still manages org D';
  end if;
  -- The organization keeps its owner.
  if not pg_temp.rm_owns('0e', 'c0d0') then
    raise exception 'FAIL U1: org D lost its owner';
  end if;
  -- A genuinely current owner keeps the creator arm: an active owner engagement (17) ...
  if not pg_temp.rm_owns('17', 'c0e0') then
    raise exception 'FAIL U2: a creator with a current owner engagement lost owner rights';
  end if;
  if pg_temp.rm_surfaces('17', 'e0') <> '{"save": "ok", "remove": true, "match": true, "lmc": [1, 2, 1, 1]}'::jsonb then
    raise exception 'FAIL U2 surfaces: the current owner lost %', pg_temp.rm_surfaces('17', 'e0');
  end if;
  -- ... or the owner pointer (a lawful transfer back to 16).
  update public.organizations set owner_profile_id = 'd15c0000-0000-4000-8000-000000000016'
   where id = 'd15c0000-0000-4000-8000-00000000d000';
  if not pg_temp.rm_owns('16', 'c0d0') then
    raise exception 'FAIL U3: the creator who holds the owner pointer lost owner rights';
  end if;
  if pg_temp.rm_surfaces('16', 'd0') <> '{"save": "ok", "remove": true, "match": true, "lmc": [1, 2, 1, 1]}'::jsonb then
    raise exception 'FAIL U3 surfaces: the pointer holder lost %', pg_temp.rm_surfaces('16', 'd0');
  end if;
  update public.organizations set owner_profile_id = 'd15c0000-0000-4000-8000-00000000000e'
   where id = 'd15c0000-0000-4000-8000-00000000d000';
  -- Once that current engagement ends too, the creator arm ends.
  r := pg_temp.rm_end('0e', '172');
  if r->>'outcome' <> 'ended' then raise exception 'FAIL U4: %', r; end if;
  if pg_temp.rm_owns('17', 'c0e0') then
    raise exception 'FAIL U4: the creator kept owner rights after the current engagement ended';
  end if;
  if pg_temp.rm_surfaces('17', 'e0') <> '{"save": "42501", "remove": false, "match": false, "lmc": [0, 0, 0, 0]}'::jsonb then
    raise exception 'FAIL U4 surfaces: the ended creator still reaches %', pg_temp.rm_surfaces('17', 'e0');
  end if;
  if (select ec.status from public.engagement_contexts ec where ec.id = 'd15c0000-0000-4000-8000-00000000e161') <> 'ended'
     or (select ec.ended_at from public.engagement_contexts ec where ec.id = 'd15c0000-0000-4000-8000-00000000e161') is null then
    raise exception 'FAIL U history: the creator''s engagement was not end-dated';
  end if;
  raise notice 'PASS U creator owner rights follow the current relationship; current owner and pointer keep them';
  raise notice 'PASS U surfaces locations, can_access_match and the four LMC read policies follow the same rule';
end $$;

-- ── V. Gap 4: a disbanded brigade ends memberships that had no engagement ──
insert into public.organizations (id, organization_type, owner_profile_id, display_name)
values ('d15c0000-0000-4000-8000-00000000f000', 'team', 'd15c0000-0000-4000-8000-00000000000e', 'Revoked manager brigade');
insert into public.engagement_contexts (profile_id, organization_id, relationship_slug, status, hash_self)
select o.owner_profile_id, o.id, 'owner', 'active', md5(o.id::text || ':owner')
  from public.organizations o
 where o.id = 'd15c0000-0000-4000-8000-00000000f000'
   and not exists (select 1 from public.engagement_contexts ec
                    where ec.organization_id = o.id and ec.profile_id = o.owner_profile_id
                      and ec.relationship_slug = 'owner' and ec.status = 'active');
insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
select 'd15c0000-0000-4000-8000-00000000f000', o.owner_profile_id, 'owner', 'active', now(), 'test'
  from public.organizations o
 where o.id = 'd15c0000-0000-4000-8000-00000000f000'
   and not exists (select 1 from public.company_memberships m
                    where m.organization_id = o.id and m.profile_id = o.owner_profile_id
                      and m.status in ('invited', 'active'));
insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at, source)
select 'd15c0000-0000-4000-8000-00000000f000', ('d15c0000-0000-4000-8000-0000000000' || p)::uuid, r, 'active', now(), 'test'
  from (values ('18', 'admin'), ('19', 'member'), ('1b', 'manager'), ('1c', 'member')) as g(p, r);
insert into public.engagement_contexts (id, profile_id, organization_id, relationship_slug, status, hash_self)
values ('d15c0000-0000-4000-8000-00000000e1b1', 'd15c0000-0000-4000-8000-00000000001b',
        'd15c0000-0000-4000-8000-00000000f000', 'manager', 'paused', md5('1b1manager')),
       ('d15c0000-0000-4000-8000-00000000e1c1', 'd15c0000-0000-4000-8000-00000000001c',
        'd15c0000-0000-4000-8000-00000000f000', 'employee', 'active', md5('1c1employee'));
insert into public.conversations (id, kind, created_by, subject)
values ('d15c0000-0000-4000-8000-0000000c0007', 'team', 'd15c0000-0000-4000-8000-00000000000e', 'brigade');
insert into public.conversation_participants (conversation_id, profile_id, added_by)
select 'd15c0000-0000-4000-8000-0000000c0007', ('d15c0000-0000-4000-8000-0000000000' || p)::uuid,
       'd15c0000-0000-4000-8000-00000000000e'
  from unnest(array['0e', '18', '19', '1c']) as p;
insert into public.conversation_messages (conversation_id, author_id, body)
values ('d15c0000-0000-4000-8000-0000000c0007', 'd15c0000-0000-4000-8000-000000000018', 'brigade note');

create function pg_temp.rm_brigade_manages(p text) returns boolean language plpgsql as $$
begin
  perform pg_temp.rm_as(p);
  return public.manages_organization('d15c0000-0000-4000-8000-00000000f000')
      or public.is_active_org_member('d15c0000-0000-4000-8000-00000000f000');
end $$;

do $$
declare v text;
begin
  if not pg_temp.rm_brigade_manages('18') or not pg_temp.rm_brigade_manages('1b') or not pg_temp.rm_brigade_manages('19') then
    raise exception 'FAIL V0: the brigade people do not reach it before disbanding';
  end if;
  perform pg_temp.rm_as('0e');
  set local role authenticated;
  v := public.disband_team_v1('d15c0000-0000-4000-8000-00000000f000');
  reset role;
  if v <> 'disbanded' then raise exception 'FAIL V: %', v; end if;
  if pg_temp.rm_membership_status('18', 'f') <> 'admin:revoked' or pg_temp.rm_membership_status('19', 'f') <> 'member:revoked'
     or pg_temp.rm_membership_status('1b', 'f') <> 'manager:revoked' or pg_temp.rm_membership_status('1c', 'f') <> 'member:revoked'
     or pg_temp.rm_membership_status('0e', 'f') <> 'owner:active' then
    raise exception 'FAIL V: memberships % / % / % / % / %', pg_temp.rm_membership_status('18', 'f'),
      pg_temp.rm_membership_status('19', 'f'), pg_temp.rm_membership_status('1b', 'f'),
      pg_temp.rm_membership_status('1c', 'f'), pg_temp.rm_membership_status('0e', 'f');
  end if;
  if pg_temp.rm_engagement_status('1b1') <> 'ended' or pg_temp.rm_engagement_status('1c1') <> 'ended' then
    raise exception 'FAIL V: engagements % / %', pg_temp.rm_engagement_status('1b1'), pg_temp.rm_engagement_status('1c1');
  end if;
  if pg_temp.rm_brigade_manages('18') or pg_temp.rm_brigade_manages('1b') or pg_temp.rm_brigade_manages('19')
     or pg_temp.rm_brigade_manages('1c') then
    raise exception 'FAIL V: a disbanded brigade''s person still reaches it';
  end if;
  if (select count(*) from public.conversation_participants
       where conversation_id = 'd15c0000-0000-4000-8000-0000000c0007' and revoked_at is not null) <> 3
     or exists (select 1 from public.conversation_participants
                 where conversation_id = 'd15c0000-0000-4000-8000-0000000c0007'
                   and profile_id = 'd15c0000-0000-4000-8000-00000000000e' and revoked_at is not null)
     or not exists (select 1 from public.conversation_messages where body = 'brigade note') then
    raise exception 'FAIL V: the brigade thread was not closed for the people who left, or history was lost';
  end if;
  if not exists (select 1 from public.audit_logs a
                  where a.action = 'disband_team_v1' and a.entity_id = 'd15c0000-0000-4000-8000-00000000f000'
                    and (a.payload->>'memberships_revoked')::int = 2
                    and (a.payload->>'conversations_revoked')::int = 2) then
    raise exception 'FAIL V: disband audit row % ', (select a.payload from public.audit_logs a
      where a.action = 'disband_team_v1' and a.entity_id = 'd15c0000-0000-4000-8000-00000000f000');
  end if;
  raise notice 'PASS V disbanding ends memberships without an engagement and paused engagements; rows kept';
end $$;

-- ── L. The owner and the worker are untouched; a removed manager cannot act ──
do $$
declare r jsonb;
begin
  perform pg_temp.rm_assert_governs('L1', '0e');
  if pg_temp.rm_engagement_status('0f1') <> 'active' then raise exception 'FAIL L2: worker engagement changed'; end if;
  r := pg_temp.rm_end('01', '0f1');
  if r->>'outcome' not in ('not_found', 'not_authorized') or pg_temp.rm_engagement_status('0f1') <> 'active' then
    raise exception 'FAIL L3: a removed manager ended the worker: %', r;
  end if;
  if (pg_temp.rm_reach('0f')->>'own_journal_rows')::int <> 1 then
    raise exception 'FAIL L4: the worker lost their own journal entry: %', pg_temp.rm_reach('0f');
  end if;
  if (pg_temp.rm_reach('0e')->>'client_connection_rows')::int <> 1 or not (pg_temp.rm_reach('0e')->>'owns_client_company')::boolean then
    raise exception 'FAIL L5: the owner lost the company / agency context: %', pg_temp.rm_reach('0e');
  end if;
  raise notice 'PASS L owner keeps governing; removed manager cannot end the worker; worker keeps own history';
end $$;

-- ── M. Grants unchanged ───────────────────────────────────────────────
do $$
begin
  if has_function_privilege('anon', 'public.end_org_membership_v1(uuid,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.end_org_membership_v1(uuid,text)', 'execute') then
    raise exception 'FAIL M: end_org_membership_v1 grants changed';
  end if;
  raise notice 'PASS M grants unchanged';
end $$;

rollback;
