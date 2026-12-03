-- 20261203150000_conversation_counterpart_professional_view_v1.sql
-- @human-gate-approved — acknowledgement only: ONE new SECURITY DEFINER read
-- function with its grant. RED: draft + needs-human-gate, owner applies.
--
-- OWNER REQUEST (2026-12-03): when a worker or a company sends a request about
-- work, a project or subcontracting, the RECIPIENT can see the initiator's
-- professional information from inside the conversation, without contact data.
--
-- WHY A NEW READ: no existing grant lets a request recipient read the
-- initiator's professional record. `can_view_worker` admits the worker
-- themselves, admins, consented discovery and ACTIVE work relationships; a
-- worker who expressed interest in a company's need, or who bought a service,
-- has none of these. `organizations` RLS admits members only. The thread
-- itself (`conversation_counterpart_identities`) returns a display name only.
--
-- WHAT IT RETURNS — one jsonb object, or NULL (= nothing to show):
--   basis         which request makes the counterpart the INITIATOR
--   person        professional fields of the initiating person (allowlist)
--   organization  professional fields of the initiating organization (allowlist)
--   crew          the offered team at TEAM level (name + size at offer); member
--                 identity is NEVER returned (team offers carry no member
--                 identity, 20261007150000; crew member CVs wait for an owner
--                 decision on member consent)
--
-- WHO GETS A ROW — every condition must hold, evaluated per call:
--   * the caller is an UNREVOKED participant of a DIRECT conversation with
--     exactly ONE other unrevoked participant (the counterpart);
--   * a request links the two of them, the counterpart is its INITIATOR and
--     the caller (or an organization the caller manages) its RECIPIENT:
--       demand_interest   worker's interest (not withdrawn) in the caller's need
--                         → person
--       scouting          the need owner contacted the caller: the caller's
--                         worker record is on the owner's shortlist for THAT
--                         need (demand_shortlist, not 'not_fit' — the same door
--                         request-worker-conversation.ts opens the thread
--                         through) → organization
--       accepted_service_request  the counterpart is the BUYER, the caller the
--                         provider, the request is sent or accepted → person
--       accepted_booking  the counterpart (or its organization) booked the
--                         caller, the booking is proposed or accepted → organization
--       team offer        a message in THIS thread carries an offer made by the
--                         counterpart's team to a need the caller manages, the
--                         offer is offered, accepted or assigned
--                         → organization + crew
--   An ENDED or REFUSED request opens nothing, at once (the precedent of
--   applicant_identity_v1, 20261001163000: withdrawing removes visibility):
--   interest withdrawn; service request declined / withdrawn; booking
--   declined / withdrawn / expired; team offer declined / withdrawn. The live
--   statuses are LISTED (closed CHECK sets in 20260627145318, 20260613100100,
--   20261007150000), so a status added later stays closed until named here.
--   Anything else → NULL. Decision 0033: only the direct counterparty; no other
--   chain participant, no client of the counterpart, no organization name in
--   the person's work history.
--
-- NO PROJECT COUNT: the organization's projects are not returned. The public
-- business profile (20260719120000) exposes no project data ("no lawful PUBLIC
-- visibility path exists for them yet"); this view follows the same rule.
--
-- CONTACT DATA IS NEVER SELECTED: no e-mail, phone, address, website,
-- registration/VAT code, profile id, file path, bio or free-text notes. The
-- projection below names every column it reads; the app guard
-- (counterpart-professional-view.test.ts) pins that list.
--
-- `full_profile_worker_id` is returned ONLY when the caller may already open
-- the person page under the existing `can_view_worker` rule — the app then
-- offers the full Living CV page; otherwise the id is never returned.
--
-- PRIVILEGES
--   conversation_counterpart_professional_view_v1(uuid)
--     authenticated: EXECUTE; anon/public: nothing.
--
-- ROLLBACK: supabase/rollbacks/20261203150000_conversation_counterpart_professional_view_v1.down.sql

begin;

create or replace function public.conversation_counterpart_professional_view_v1(p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller   uuid := auth.uid();
  v_kind     text;
  v_src_type text;
  v_src_id   uuid;
  v_others   uuid[];
  v_other    uuid;
  v_basis    text;
  v_person   boolean := false;
  v_org      uuid;
  v_offer    uuid;
  v_worker   uuid;
  v_person_j jsonb;
  v_org_j    jsonb;
  v_crew_j   jsonb;
begin
  if v_caller is null or p_conversation_id is null then
    return null;
  end if;

  select c.kind, c.source_type, c.source_id
    into v_kind, v_src_type, v_src_id
    from public.conversations c
   where c.id = p_conversation_id;
  if not found or v_kind is distinct from 'direct' then
    return null;
  end if;

  -- The caller must be an unrevoked participant.
  if not exists (
    select 1 from public.conversation_participants p
     where p.conversation_id = p_conversation_id
       and p.profile_id = v_caller
       and p.revoked_at is null
  ) then
    return null;
  end if;

  -- Exactly one other unrevoked participant: the counterpart.
  select array_agg(p.profile_id)
    into v_others
    from public.conversation_participants p
   where p.conversation_id = p_conversation_id
     and p.profile_id <> v_caller
     and p.revoked_at is null;
  if v_others is null or cardinality(v_others) <> 1 then
    return null;
  end if;
  v_other := v_others[1];

  -- ── Which request makes the counterpart the initiator ─────────────────
  if v_src_type = 'demand_interest' and v_src_id is not null then
    if exists (
      select 1
        from public.customer_requests cr
        join public.demand_interest_signals s on s.request_id = cr.id
        join public.workers w on w.id = s.worker_id
       where cr.id = v_src_id
         and s.status <> 'withdrawn'
         and w.profile_id = v_other
         and (cr.profile_id = v_caller
              or (cr.organization_id is not null and public.manages_organization(cr.organization_id)))
    ) then
      v_basis := 'demand_interest';
      v_person := true;
    end if;

  elsif v_src_type = 'scouting' and v_src_id is not null then
    select 'scouting', cr.organization_id
      into v_basis, v_org
      from public.customer_requests cr
      left join public.organizations o on o.id = cr.organization_id
     where cr.id = v_src_id
       and (cr.profile_id = v_other or o.owner_profile_id = v_other)
       -- the counterpart really contacted the caller: the caller's worker
       -- record is on the counterpart's shortlist for THIS need, not refused
       and exists (
         select 1
           from public.demand_shortlist ds
           join public.workers w on w.id = ds.worker_id
          where ds.request_id = cr.id
            and ds.owner_id = v_other
            and ds.status <> 'not_fit'
            and w.profile_id = v_caller
       );

  elsif v_src_type = 'accepted_service_request' and v_src_id is not null then
    if exists (
      select 1 from public.service_offering_requests sor
       where sor.id = v_src_id
         and sor.buyer_id = v_other
         and sor.provider_id = v_caller
         and sor.status in ('sent', 'accepted')
    ) then
      v_basis := 'service_request';
      v_person := true;
    end if;

  elsif v_src_type = 'accepted_booking' and v_src_id is not null then
    select 'booking', br.organization_id
      into v_basis, v_org
      from public.booking_requests br
      join public.workers w on w.id = br.worker_id
      left join public.organizations o on o.id = br.organization_id
     where br.id = v_src_id
       and w.profile_id = v_caller
       and (br.owner_id = v_other or o.owner_profile_id = v_other)
       and br.status in ('proposed', 'accepted');
  end if;

  -- Team / brigade offer named by a message in THIS thread (one thread per
  -- pair carries every offer between them). The newest qualifying offer wins.
  if v_basis is null then
    select o.id, o.team_org_id
      into v_offer, v_org
      from public.conversation_messages m
      join public.team_demand_offers o on o.id = m.team_offer_id
      join public.customer_requests cr on cr.id = o.request_id
      left join public.organizations t on t.id = o.team_org_id
     where m.conversation_id = p_conversation_id
       and m.team_offer_id is not null
       and o.status in ('offered', 'accepted', 'assigned')
       and (o.offered_by = v_other or t.owner_profile_id = v_other)
       and (cr.profile_id = v_caller
            or (cr.organization_id is not null and public.manages_organization(cr.organization_id)))
     order by o.offered_at desc
     limit 1;
    if v_offer is not null then
      v_basis := 'team_offer';
    end if;
  end if;

  if v_basis is null then
    return null;
  end if;

  -- ── Person: professional allowlist only ───────────────────────────────
  if v_person then
    select w.id into v_worker from public.workers w where w.profile_id = v_other limit 1;
    if v_worker is not null then
      select jsonb_build_object(
        'display_name', nullif(btrim(w.display_name), ''),
        'headline', nullif(btrim(w.headline), ''),
        'country', w.current_location_country,
        'availability_status', w.availability_status,
        'available_from', w.available_from,
        'full_profile_worker_id', case when public.can_view_worker(w.id) then w.id end,
        'professions', coalesce((
          select jsonb_agg(jsonb_build_object('label', wp.label, 'is_primary', wp.is_primary)
                           order by wp.is_primary desc, wp.created_at)
            from (select * from public.worker_professions x where x.worker_id = w.id
                   order by x.is_primary desc, x.created_at limit 10) wp), '[]'::jsonb),
        'skills', coalesce((
          select jsonb_agg(jsonb_build_object('slug', sk.slug, 'verified', ws.verified, 'source', ws.source)
                           order by ws.verified desc nulls last, sk.slug)
            from public.worker_skills ws
            join public.skills sk on sk.id = ws.skill_id
           where ws.worker_id = w.id), '[]'::jsonb),
        'languages', coalesce((
          select jsonb_agg(jsonb_build_object('lang', wl.lang, 'level', wl.level) order by wl.lang)
            from public.worker_languages wl where wl.worker_id = w.id), '[]'::jsonb),
        'education', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'type', e.education_type_slug, 'institution', e.institution_name,
                   'field', e.program_or_field, 'start_year', e.start_year,
                   'end_year', e.end_year, 'is_current', e.is_current)
                 order by e.start_year desc nulls last)
            from (select * from public.worker_education x where x.profile_id = v_other
                   order by x.start_year desc nulls last limit 20) e), '[]'::jsonb),
        'achievements', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'title', a.title, 'type', a.achievement_type_slug,
                   'achieved_at', a.achieved_at, 'confirmed', a.confirmed_by_manager)
                 order by a.achieved_at desc nulls last)
            from (select * from public.worker_achievements x where x.profile_id = v_other
                   order by x.achieved_at desc nulls last limit 20) a), '[]'::jsonb),
        'documents', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'type', d.document_type_slug, 'verification', d.verification,
                   'valid_until', d.valid_until)
                 order by d.document_type_slug)
            -- only documents the person HAS: a readiness row defaults to
            -- status 'missing', and a rejected one is not a document held
            from (select * from public.worker_documents x where x.worker_id = w.id
                     and x.status = 'ready'
                     and x.verification is distinct from 'rejected'
                   order by x.document_type_slug limit 30) d), '[]'::jsonb),
        'work_history', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'title', h.title, 'relationship', h.relationship_slug,
                   'started_at', h.started_at, 'ended_at', h.ended_at,
                   'is_current', (h.status = 'active' and h.started_at is not null and h.ended_at is null))
                 order by h.started_at desc nulls last)
            -- is_current: "now" only for an active context with a start and no
            -- end; an ended or paused one without ended_at is never "now"
            from (select * from public.engagement_contexts x where x.profile_id = v_other
                   order by x.started_at desc nulls last limit 20) h), '[]'::jsonb)
      )
        into v_person_j
        from public.workers w
       where w.id = v_worker;
    end if;
  end if;

  -- ── Organization: professional allowlist only ─────────────────────────
  if v_org is not null then
    select jsonb_build_object(
      'name', coalesce(nullif(btrim(o.display_name), ''), o.legal_name),
      'type', o.organization_type,
      'country', o.country,
      'tagline', nullif(btrim(o.public_tagline), ''),
      'description', nullif(btrim(o.description), ''),
      'activity_areas', coalesce((
        select jsonb_agg(r.role_slug order by r.role_slug)
          from public.organization_roles r where r.organization_id = o.id), '[]'::jsonb)
    )
      into v_org_j
      from public.organizations o
     where o.id = v_org;
  end if;

  -- ── Crew: team level only, never a member ─────────────────────────────
  if v_offer is not null then
    select jsonb_build_object(
      'team_name', coalesce(nullif(btrim(t.display_name), ''), t.legal_name),
      'member_count_at_offer', o.member_count_at_offer,
      'offer_status', o.status,
      'members_shared', false
    )
      into v_crew_j
      from public.team_demand_offers o
      left join public.organizations t on t.id = o.team_org_id
     where o.id = v_offer;
  end if;

  return jsonb_build_object(
    'basis', v_basis,
    'person', v_person_j,
    'organization', v_org_j,
    'crew', v_crew_j
  );
end $$;

revoke all on function public.conversation_counterpart_professional_view_v1(uuid) from public, anon;
grant execute on function public.conversation_counterpart_professional_view_v1(uuid) to authenticated;

commit;
