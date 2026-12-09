-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a new SECURITY DEFINER function with a grant, and a re-created
-- SECURITY DEFINER function). It is NOT the owner's approval: draft PR +
-- needs-human-gate; the owner approves and applies.
-- 20261209150000_needs_board_type_synthetic_offer_guard_v1
--
-- RED tier (needs-human-gate). NOT applied. Apply via Supabase MCP
-- apply_migration after the owner's approval naming the PR, never `db push`.
-- Work item OI-195 (commercial-flow audit 2026-12-09, items F4 and F8).
--
-- F4. WHY: the live open-needs board (list_open_needs_for_offer_v2) does not
-- say what kind of need a row is, so an organization offering itself cannot
-- tell a subcontract need from a hiring need.
-- WHAT: list_open_needs_for_offer_v3(uuid) - NEW, next to v2 (a RETURNS TABLE
-- cannot change in place). It is v2's production body (md5 checked below)
-- with 'other' in the caller rule (see below) and three more columns, each a CLOSED vocabulary of the need's
-- payload.structured_v2, anything else NULL:
--   opportunity_type  employment | temporary_assignment | project_work |
--                     subcontract | service_request | internship | apprenticeship
--   target_supply     individual | multiple_workers | team | company
--   engagement_form   direct_employment | agency_employment |
--                     temporary_employment | posted_worker |
--                     self_employed_contractor | company_subcontract
-- The lists are lib/demand/structured-demand-v2.ts (OPPORTUNITY_TYPES,
-- TARGET_SUPPLIES, ENGAGEMENT_FORMS), as in demand_structured_v2_public.
-- No title, summary, notes, free-text location, address or client identity.
-- v2 is NOT changed: a running app that reads v2 keeps working; the app reads
-- v3, then v2, then v1 while a version is missing (lib/company/team-offer.ts).
--
-- F8. WHY: a QA (synthetic) organization sees fixture needs AND real needs on
-- the board, and offer_team_to_demand_v1 had no fixture check, so a QA walk
-- that picked the wrong row could write an offer on a real need.
-- WHAT: offer_team_to_demand_v1 - same signature, production body (md5
-- checked below) plus 'other' in the caller rule (below) and one
-- condition: when the offerer is synthetic
-- (is_synthetic_viewer_v1(), or is_synthetic_fixture_label_v1 on the offering
-- organization's own names), the need must be synthetic too
-- (demand_is_synthetic_fixture_v1); otherwise the same single refusal word
-- 'demand_not_offerable'. A real organization is unchanged.
--
-- 'other' ORGANIZATIONS (owner decision 2026-12-09): subcontract needs must
-- reach every company able to provide the service, whether it is registered
-- as an agency, a construction company or another service provider. The
-- caller rule of v3 AND of offer_team_to_demand_v1 (which makes an
-- organization offer for every non-team type) admits organization_type
-- 'other' next to team / company / agency. Nothing else in the rule moves:
-- the caller must still manage or own the offering organization, and the need
-- must still be submitted, of a verified company and not the caller's own.
-- v2 keeps its old rule.
--
-- WHAT IS NOT DONE: no table, policy or row change; no grant widening (v3 is
-- for signed-in callers, like v2). The board's rows are unchanged: a
-- synthetic viewer still sees real needs, no more than any organization sees
-- (decided by the coordinator 2026-12-09); it can no longer offer on them.
--
-- ROLLBACK: supabase/rollbacks/20261209150000_needs_board_type_synthetic_offer_guard_v1.down.sql
-- (drops v3, restores offer_team_to_demand_v1 verbatim; touches no data).

begin;

-- PRE-APPLY CHECK: production must still hold the bodies this migration was
-- derived from (md5(prosrc) read from production 2026-12-09, identical to the
-- repo bodies of 20261122170000 and 20261020010000), and v3 must not exist.
do $check$
begin
  if (select md5(p.prosrc) from pg_catalog.pg_proc p
       where p.oid = 'public.list_open_needs_for_offer_v2(uuid)'::regprocedure)
     is distinct from 'ad4df9beb12eb4307761a453f07fc806' then
    raise exception 'list_open_needs_for_offer_v2 differs from the reviewed body; reconcile before applying';
  end if;
  if (select md5(p.prosrc) from pg_catalog.pg_proc p
       where p.oid = 'public.offer_team_to_demand_v1(uuid, uuid, text)'::regprocedure)
     is distinct from '05deea94896a7c98270de9a8df54ad05' then
    raise exception 'offer_team_to_demand_v1 differs from the reviewed body; reconcile before applying';
  end if;
  if to_regprocedure('public.list_open_needs_for_offer_v3(uuid)') is not null then
    raise exception 'list_open_needs_for_offer_v3 already exists; reconcile before applying';
  end if;
end;
$check$;

-- 1. The open-needs board, v3: v2's rows and filters, v2's caller rule plus
--    organization_type 'other', and three closed-vocabulary columns. v2 stays
--    as it is for running callers.
CREATE OR REPLACE FUNCTION public.list_open_needs_for_offer_v3(p_team_org_id uuid)
 RETURNS TABLE(request_id uuid, role_text text, country text, team_size integer, start_period text, duration text, language_requirement text, need_skill_slugs text[], required_tools text[], created_at timestamp with time zone, open_offer_id uuid, open_offer_status text, opportunity_type text, target_supply text, engagement_form text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  v_sees_fixtures boolean;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  -- The caller rule of list_open_demand_for_team_offer_v1 plus 'other'
  -- (owner decision 2026-12-09): a manager or the owner of the team /
  -- company / agency / other organization that would make the offer.
  if not coalesce((
       exists (select 1 from public.organizations o
                where o.id = p_team_org_id
                  and o.organization_type in ('team', 'company', 'agency', 'other'))
       and (public.manages_organization(p_team_org_id)
            or exists (select 1 from public.organizations o
                        where o.id = p_team_org_id and o.owner_profile_id = uid))
     ), false) then
    return;
  end if;
  v_sees_fixtures := public.is_synthetic_viewer_v1()
    or exists (select 1 from public.organizations o
                where o.id = p_team_org_id
                  and public.is_synthetic_fixture_label_v1(o.display_name, o.legal_name));

  -- WHAT THE NEED IS, NEVER WHOSE IT IS: profession, country, size, start,
  -- duration, language, required skills (active catalogue slugs) and tools
  -- (closed list). No company, no person, no free text (a summary or a note
  -- can name the client).
  -- v3 (20261209150000) = v2 + WHAT KIND OF NEED: opportunity_type,
  -- target_supply and engagement_form from the need's structured_v2, each
  -- restricted to its closed vocabulary (lib/demand/structured-demand-v2.ts,
  -- the same lists as demand_structured_v2_public). Any other value is NULL.
  return query
  select cr.id,
         nullif(btrim(cr.role_or_work_type), ''),
         cr.country,
         cr.team_size,
         cr.start_period,
         nullif(btrim(cr.duration), ''),
         nullif(btrim(cr.language_requirement), ''),
         (select array_agg(distinct v order by v)
            from jsonb_array_elements_text(
                   case
                     when jsonb_typeof(cr.payload -> 'structured_need' -> 'skill_slugs') = 'array'
                       then cr.payload -> 'structured_need' -> 'skill_slugs'
                     when jsonb_typeof(cr.payload -> 'need_skills' -> 'slugs') = 'array'
                       then cr.payload -> 'need_skills' -> 'slugs'
                     else '[]'::jsonb
                   end) as v
           where exists (select 1 from public.skills s
                          where s.slug = v and s.is_active is not false)),
         case
           when jsonb_typeof(cr.payload -> 'required_tools') = 'array' then
             (select array_agg(v order by v)
                from jsonb_array_elements_text(cr.payload -> 'required_tools') as v
               where v in (
                 'bulldozer-operator', 'compactor-operator', 'crane-operator',
                 'equipment-operation', 'excavator-operator',
                 'forklift-operator', 'grader-operator', 'hand-tools',
                 'loader-operator', 'scaffolding'
               ))
           else null
         end,
         cr.created_at,
         o.id,
         o.status,
         case when cr.payload -> 'structured_v2' ->> 'opportunity_type' in
                ('employment', 'temporary_assignment', 'project_work', 'subcontract',
                 'service_request', 'internship', 'apprenticeship')
              then cr.payload -> 'structured_v2' ->> 'opportunity_type'
         end,
         case when cr.payload -> 'structured_v2' ->> 'target_supply' in
                ('individual', 'multiple_workers', 'team', 'company')
              then cr.payload -> 'structured_v2' ->> 'target_supply'
         end,
         case when cr.payload -> 'structured_v2' ->> 'engagement_form' in
                ('direct_employment', 'agency_employment', 'temporary_employment',
                 'posted_worker', 'self_employed_contractor', 'company_subcontract')
              then cr.payload -> 'structured_v2' ->> 'engagement_form'
         end
    from public.customer_requests cr
    join public.companies c
      on c.id = public.demand_company_id_v1(cr.organization_id, cr.profile_id)
     and c.verification_status = 'verified'
    left join public.team_demand_offers o
      on o.request_id = cr.id and o.team_org_id = p_team_org_id
     and o.status in ('offered', 'accepted')
   where cr.status = 'submitted'
     and (cr.kind is null or cr.kind in ('company_request', 'buyer_request'))
     and cr.profile_id <> uid
     and not coalesce(public.has_org_demand_access(cr.organization_id), false)
     and cr.organization_id is distinct from p_team_org_id
     and (v_sees_fixtures
          or not public.demand_is_synthetic_fixture_v1(cr.organization_id, cr.profile_id)
          or cr.profile_id = uid
          or coalesce(public.has_org_demand_access(cr.organization_id), false))
   order by cr.created_at desc
   limit 100;
end;
$function$;

revoke all on function public.list_open_needs_for_offer_v3(uuid) from public;
revoke all on function public.list_open_needs_for_offer_v3(uuid) from anon;
grant execute on function public.list_open_needs_for_offer_v3(uuid) to authenticated;

-- 2. offer_team_to_demand_v1: the production body plus 'other' in the caller
--    rule (an 'other' organization offers as offer_kind 'organization') and
--    the synthetic-offerer refusal. Same signature, return type and grants.
CREATE OR REPLACE FUNCTION public.offer_team_to_demand_v1(p_team_org_id uuid, p_request_id uuid, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid       uuid := auth.uid();
  v_note    text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_members integer;
  v_id      uuid;
  v_existing uuid;
  v_kind    text;
  v_synthetic_offerer boolean;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_team_org_id is null or p_request_id is null then
    raise exception 'team_and_demand_required' using errcode = '22023';
  end if;

  if not coalesce((
       exists (select 1 from public.organizations o
                where o.id = p_team_org_id
                  and o.organization_type in ('team', 'company', 'agency', 'other'))
       and (public.manages_organization(p_team_org_id)
            or exists (select 1 from public.organizations o
                        where o.id = p_team_org_id and o.owner_profile_id = uid))
     ), false) then
    raise exception 'Not authorized to offer this team' using errcode = '42501';
  end if;

  -- QA WRITE SAFETY (20261209150000): a synthetic offerer - a QA identity,
  -- or an organization whose own name carries a fixture label - may offer
  -- only on a synthetic need (demand_is_synthetic_fixture_v1). It gets the
  -- same single refusal word as any other need it may not offer on. A real
  -- organization offering as a real person is unchanged.
  v_synthetic_offerer := public.is_synthetic_viewer_v1()
    or exists (select 1 from public.organizations o
                where o.id = p_team_org_id
                  and public.is_synthetic_fixture_label_v1(o.display_name, o.legal_name));

  if not exists (
    select 1
      from public.customer_requests cr
      join public.companies c
        on c.id = public.demand_company_id_v1(cr.organization_id, cr.profile_id)
       and c.verification_status = 'verified'
     where cr.id = p_request_id
       and cr.status = 'submitted'
       and (cr.kind is null or cr.kind in ('company_request', 'buyer_request'))
       and cr.profile_id <> uid
       and not coalesce(public.has_org_demand_access(cr.organization_id), false)
       and cr.organization_id is distinct from p_team_org_id
       and (not v_synthetic_offerer
            or public.demand_is_synthetic_fixture_v1(cr.organization_id, cr.profile_id))
  ) then
    raise exception 'demand_not_offerable' using errcode = '22023';
  end if;

  select count(*)::integer into v_members
    from public.engagement_contexts ec
   where ec.organization_id = p_team_org_id
     and ec.relationship_slug = 'employee'
     and ec.status = 'active';
  select case when o.organization_type = 'team' then 'team' else 'organization' end
    into v_kind
    from public.organizations o where o.id = p_team_org_id;
  if v_kind = 'team' and v_members < 2 then
    raise exception 'team_too_small' using errcode = '22023';
  end if;

  if exists (select 1 from public.team_demand_offers o
              where o.team_org_id = p_team_org_id
                and o.request_id = p_request_id
                and o.status = 'declined') then
    raise exception 'previously_declined' using errcode = '22023';
  end if;

  if (select count(*) from public.team_demand_offers o
       where o.team_org_id = p_team_org_id
         and o.status in ('offered', 'accepted')) >= 20 then
    raise exception 'offer_limit_reached' using errcode = '22023';
  end if;

  insert into public.team_demand_offers
      (team_org_id, request_id, note, member_count_at_offer, offered_by, offer_kind)
    values (p_team_org_id, p_request_id, v_note, v_members, uid, v_kind)
  on conflict (team_org_id, request_id) where status in ('offered', 'accepted')
  do nothing
  returning id into v_id;

  if v_id is null then
    select o.id into v_existing
      from public.team_demand_offers o
     where o.team_org_id = p_team_org_id and o.request_id = p_request_id
       and o.status in ('offered', 'accepted');
    return jsonb_build_object('outcome', 'already_offered', 'offer_id', v_existing);
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'team_demand_offered_v1', 'team_demand_offers', v_id,
    jsonb_build_object('team_org_id', p_team_org_id, 'request_id', p_request_id,
                       'member_count', v_members, 'offer_kind', v_kind));
  return jsonb_build_object('outcome', 'created', 'offer_id', v_id);
end;
$function$;

revoke all on function public.offer_team_to_demand_v1(uuid, uuid, text) from public, anon;
grant execute on function public.offer_team_to_demand_v1(uuid, uuid, text) to authenticated;

commit;
