-- 20261207120000_conversation_counterpart_professional_view_v1.sql
-- (prepared as 20261203150000; renumbered 2026-12-07 because applied
-- 20261204120000 now sorts after it — the #3906 precedent. Never applied.)
-- @human-gate-approved — acknowledgement only: ONE new SECURITY DEFINER read
-- function with its grant, ONE internal (no-grant) helper, and the body of
-- worker_skill_confirmations_standing_v1 moved onto that helper (same rule,
-- same gate, same grants). RED: draft + needs-human-gate, owner applies.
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
-- SKILL CONFIRMATIONS (owner decision 2026-12-07, P1): a skill reads as
-- confirmed only while the confirmation STANDS. The raw worker_skills.verified
-- flag is never set back (20261021095500), so a withdrawn or self-made
-- confirmation would read as "confirmed". Each skill therefore carries
-- 'confirmation': 'standing' | 'withdrawn' | 'self_confirmed' | null (never
-- confirmed), computed by the SAME rule as
-- worker_skill_confirmations_standing_v1, through ONE shared helper:
--   worker_skill_confirmation_states_internal_v1(uuid[])  SECURITY INVOKER,
--     no EXECUTE for public / anon / authenticated / service_role: callable
--     only from inside the owner's SECURITY DEFINER functions. It holds the
--     rule body of 20261021095500 unchanged, minus the per-worker
--     can_view_worker gate, which stays in the caller:
--   worker_skill_confirmations_standing_v1(uuid[])  same signature, grants,
--     comment and gate (can_view_worker per worker, = worker_skills_select
--     RLS); its body now calls the helper. can_view_worker is NOT widened.
--   this view  calls the helper for the ONE counterpart it already admits.
-- The raw flag is not returned any more. The app labels a skill "confirmed"
-- only for 'standing' (decision 0023: under-stating, never over-stating).
--
-- PRIVILEGES (this file)
--   worker_skill_confirmation_states_internal_v1(uuid[])  nobody but the owner
--   worker_skill_confirmations_standing_v1(uuid[])        unchanged (authenticated)
--
-- ROLLBACK: supabase/rollbacks/20261207120000_conversation_counterpart_professional_view_v1.down.sql
-- (drops the view and the helper, restores the 20261021095500 body of
-- worker_skill_confirmations_standing_v1 byte for byte).


begin;

-- ── The ONE skill-confirmation rule, shared ─────────────────────────────
-- Body of 20261021095500 from "flagged" on, unchanged; "req" lost only its
-- can_view_worker filter (the callers apply their own gate first).
create or replace function public.worker_skill_confirmation_states_internal_v1(p_worker_ids uuid[])
 returns table (worker_id uuid, skill_id uuid, state text)
 language sql
 stable
 security invoker
 set search_path to 'public'
as $$
  with req as (
    select w.id as wid, w.profile_id as subject
      from public.workers w
     where w.id = any (p_worker_ids)
  ),
  flagged as (
    select ws.worker_id as wid, ws.skill_id as sid, ws.verified_by, ws.verified_at, r.subject
      from public.worker_skills ws
      join req r on r.wid = ws.worker_id
     where ws.verified is true
       and ws.skill_id is not null
  ),
  live as (
    select e.id as eid, e.worker_id as wid, r.subject
      from public.journal_entries e
      join req r on r.wid = e.worker_id
     where e.deleted_at is null
       and e.superseded_by is null
       -- counted once: a corrected original is replaced by its live correction
       and not exists (
         select 1 from public.journal_entries c
          where c.correction_of = e.id
            and c.deleted_at is null
            and c.superseded_by is null)
  ),
  decisions as (
    -- recognised, employer-basis, independent decisions on live entries
    select c.entry_id, c.id as cid, c.created_at, c.confirmation_scope, l.wid,
           case
             when c.confirmation_scope ->> 'decision' in ('approved', 'rejected', 'changes_requested')
               then c.confirmation_scope ->> 'decision'
             when c.confirmation_scope ->> 'action' = 'confirm'         then 'approved'
             when c.confirmation_scope ->> 'action' = 'reject'          then 'rejected'
             when c.confirmation_scope ->> 'action' = 'request_changes' then 'changes_requested'
             else null
           end as decision
      from public.journal_entry_confirmations c
      join live l on l.eid = c.entry_id
     where coalesce(c.confirmation_scope #>> '{authority,basis}', '') <> 'counterparty'
       and (l.subject is null or c.confirmer_id is distinct from l.subject)
  ),
  latest as (
    select distinct on (d.entry_id) d.entry_id, d.wid, d.decision
      from decisions d
     where d.decision is not null
     order by d.entry_id, d.created_at desc, d.cid desc
  ),
  confirmed as (
    select l.entry_id, l.wid from latest l where l.decision = 'approved'
  ),
  standing as (
    -- (a) the confirmed entry is linked to the skill; dated by each
    --     independent approval of that entry
    select k.wid, jes.skill_id as sid, d.created_at as approved_at
      from confirmed k
      join public.journal_entry_skills jes on jes.journal_entry_id = k.entry_id
      join decisions d on d.entry_id = k.entry_id and d.decision = 'approved'
    union
    -- (b) an independent approving decision on the confirmed entry named it
    select k.wid, (s.v)::uuid as sid, d.created_at as approved_at
      from confirmed k
      join decisions d on d.entry_id = k.entry_id and d.decision = 'approved'
      cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(d.confirmation_scope -> 'skills_confirmed') = 'array'
             then d.confirmation_scope -> 'skills_confirmed'
             else '[]'::jsonb end) as s(v)
     where s.v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  select f.wid, f.sid,
         case
           when f.subject is not null and f.verified_by = f.subject then
             case
               when f.verified_at is not null
                and exists (select 1 from standing s
                             where s.wid = f.wid and s.sid = f.sid
                               and s.approved_at > f.verified_at)
                 then 'standing'
               else 'self_confirmed'
             end
           when exists (select 1 from standing s where s.wid = f.wid and s.sid = f.sid) then 'standing'
           else 'withdrawn'
         end::text
    from flagged f;
$$;

revoke all on function public.worker_skill_confirmation_states_internal_v1(uuid[]) from public, anon, authenticated, service_role;

comment on function public.worker_skill_confirmation_states_internal_v1(uuid[]) is
  'Internal, no grant: the skill-confirmation standing rule of 20261021095500 for the given workers, WITHOUT a visibility gate. Called only by SECURITY DEFINER readers that gate first (worker_skill_confirmations_standing_v1: can_view_worker; conversation_counterpart_professional_view_v1: request counterpart).';

-- ── The cross-party reader: same gate, same answer, rule from the helper ─
create or replace function public.worker_skill_confirmations_standing_v1(p_worker_ids uuid[])
 returns table (worker_id uuid, skill_id uuid, state text)
 language plpgsql
 stable
 security definer
 set search_path to 'public'
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_worker_ids is null or coalesce(cardinality(p_worker_ids), 0) = 0 then
    return;
  end if;
  if cardinality(p_worker_ids) > 500 then
    raise exception 'too_many_workers' using errcode = '22023';
  end if;

  return query
  select h.worker_id, h.skill_id, h.state
    from public.worker_skill_confirmation_states_internal_v1(array(
           -- only workers the caller can already see (= worker_skills_select RLS)
           select w.id
             from public.workers w
            where w.id = any (p_worker_ids)
              and public.can_view_worker(w.id))) h;
end $$;

-- Its privileges, restated so this file is self-contained: exactly the ACL of
-- 20261021095500 (the proof compares it before and after).
revoke all on function public.worker_skill_confirmations_standing_v1(uuid[]) from public, anon;
grant execute on function public.worker_skill_confirmations_standing_v1(uuid[]) to authenticated;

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
        -- confirmation: the STANDING state (the shared rule), never the raw flag
        'skills', coalesce((
          select jsonb_agg(jsonb_build_object('slug', sk.slug, 'confirmation', st.state, 'source', ws.source)
                           order by (st.state = 'standing') desc nulls last, sk.slug)
            from public.worker_skills ws
            join public.skills sk on sk.id = ws.skill_id
            left join public.worker_skill_confirmation_states_internal_v1(array[w.id]) st
              on st.skill_id = ws.skill_id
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
