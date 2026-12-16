-- @human-gate-approved (acknowledgement only: RED, NOT applied; owner approval of this exact SQL required)
-- ============================================================================
-- 20261210110000_worker_forbids_agency_proposals_v1 (OI-198)
--
-- WHY (owner decision 2026-12-09, confirmed 2026-12-10): a worker can forbid
-- repeated proposals of their candidacy WITHOUT waiting until the agency
-- proposes them again. Until now the only "do not propose me" is the
-- worker's withdrawal of a proposal already made, and it holds for that one
-- need (team_demand_offer_candidates.withdrawn_by_worker).
--
-- WHAT
--   1. worker_agency_proposal_blocks: the worker's OWN setting per agency.
--      One open row per worker and agency; lifting it stamps lifted_at and
--      the row stays (the history of the person's own decision). RLS forced,
--      no policy, no grant: the two functions below are the only doors.
--   2. worker_forbids_agency_v1(agency, worker): the ONE internal question
--      every proposing path asks. No grant.
--   3. set_my_agency_proposal_choice_v1(agency, forbidden): the worker. To
--      forbid, the agency must have this worker on its active roster, have
--      proposed them before, or belong to the owner of a brigade the worker
--      is an active member of (a brigade is offered whole, without a roster
--      place or a candidacy of each member); lifting is always possible.
--      list_my_agency_proposal_choices_v1(): the worker's agencies with the
--      setting (also the privacy export's read of the table).
--   4. Re-based on their last definitions, each with ONE added refusal and
--      nothing else changed. The refusal is 'worker_unavailable' (P0001), the
--      same code and words as 20261210091000: nobody but the worker learns
--      that the worker forbade them anything.
--        add_offer_candidate_v1            (20261210091000)
--        submit_agency_candidate_offer_v1  (20261210091000)
--        propose_booking_request           (20261021095200): the caller owns
--          the forbidden agency, whatever organization the need carries (or
--          none), or a need of that agency's own organization.
--        offer_team_to_demand_v1           (20261209150000): a brigade with a
--          member who forbade an agency of the brigade's owner.
--        name_team_demand_offer_unit_v1    (20261209230000): a crew with a
--          member who forbade the offering company, or another agency of the
--          same owner.
--   5. The question locks the worker's row (key share); setting a ban locks it
--      for update. A proposal that started before a ban is finished before the
--      ban is answered; one that starts after it is refused.
--
-- NOT CHANGED: nothing already made is touched. Open proposals, candidate
-- offers and bookings stay; the worker withdraws or declines each of them by
-- the existing means. The withdrawal rule for one need stays as it is.
--
-- ROLLBACK: supabase/rollbacks/20261210110000_worker_forbids_agency_proposals_v1.down.sql
-- (refuses while any worker's setting exists).
-- ============================================================================

begin;

-- APPLY AFTER 20261209150000 and 20261210091000: the two functions below are its bodies plus one (the other three
-- are the revisions named above)
-- refusal. Any other body aborts here (its own result hashes), so nothing that
-- migration added can be lost. propose_booking_request has two reviewed inputs
-- of the SAME code: the replay of 20261021095200 and production's stored text
-- (823acc90..., read 2026-12-16), which is that text without its comments and
-- blank lines.
do $guard$
declare
  r record;
begin
  for r in select * from (values
      ('public.add_offer_candidate_v1(uuid,uuid)', array['7f9f84251633200381e0f4b7b04102c8']),
      ('public.submit_agency_candidate_offer_v1(uuid,uuid,text)', array['9bb927594e991e10cb91a04fc594060a']),
      ('public.propose_booking_request(uuid,uuid,text,text,text,text,text)', array['cfcf1dcdc51d4d38d7544a5a5ff5c729', '823acc903d854871e5c933a546cbcf8f']),
      ('public.offer_team_to_demand_v1(uuid,uuid,text)', array['39a2d127d9f27b8f3aa3637f2347a979']),
      ('public.name_team_demand_offer_unit_v1(uuid,uuid)', array['5118816b0047082487db32f23ddf7ea4'])
    ) v(sig, reviewed)
  loop
    if not (md5(pg_get_functiondef(r.sig::regprocedure)) = any (r.reviewed)) then
      raise exception 'apply 20261209150000 and 20261210091000 first, or re-review: % is not its reviewed revision', r.sig;
    end if;
  end loop;
end $guard$;

create table if not exists public.worker_agency_proposal_blocks (
  id                uuid primary key default gen_random_uuid(),
  worker_id         uuid not null references public.workers(id) on delete cascade,
  agency_company_id uuid not null references public.companies(id) on delete cascade,
  created_at        timestamptz not null default now(),
  lifted_at         timestamptz
);
-- @plan-cache-proof: n/a — uniqueness and the one lookup (worker, agency) on a table of at most a few rows per worker
create unique index if not exists worker_agency_proposal_blocks_one_open_v1
  on public.worker_agency_proposal_blocks (worker_id, agency_company_id) where lifted_at is null;

alter table public.worker_agency_proposal_blocks enable row level security;
alter table public.worker_agency_proposal_blocks force row level security;
revoke all on public.worker_agency_proposal_blocks from public, anon, authenticated;

do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is null then
    return;
  end if;
  insert into public.privacy_erasure_registry_v3
    (schema_name, table_name, column_name, parent, fk_rule_expected, treatment, decided_by, legal_review, legal_basis, note) values
  ('public', 'worker_agency_proposal_blocks', 'worker_id', 'workers', 'cascade', 'allow_cascade', 'engineering', false, 'Art. 17(1): the worker''s own setting goes with the worker', 'the worker''s do-not-propose-me per agency; nothing else depends on it')
  on conflict (schema_name, table_name, column_name) do nothing;
end $$;

-- The one question. Internal (no grant). Volatile on purpose: after waiting
-- for the worker's row it reads what is committed now, not the snapshot the
-- calling statement began with.
create or replace function public.worker_forbids_agency_v1(p_agency_company_id uuid, p_worker_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform 1 from public.workers w where w.id = p_worker_id for key share;
  return exists (
    select 1 from public.worker_agency_proposal_blocks b
     where b.worker_id = p_worker_id
       and b.agency_company_id = p_agency_company_id
       and b.lifted_at is null);
end;
$$;
revoke all on function public.worker_forbids_agency_v1(uuid, uuid) from public;
revoke all on function public.worker_forbids_agency_v1(uuid, uuid) from anon;
revoke all on function public.worker_forbids_agency_v1(uuid, uuid) from authenticated;

-- The same question for a crew: an active member of the unit forbade the
-- offering organization's company, or a company of the owner of either.
create or replace function public.crew_member_forbids_agency_v1(p_offering_org_id uuid, p_unit_org_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform 1
     from public.workers w
    where w.profile_id in (
            select ec.profile_id from public.engagement_contexts ec
             where ec.organization_id = p_unit_org_id
               and ec.relationship_slug = 'employee'
               and ec.status = 'active')
    order by w.id
      for key share of w;
  return exists (
    select 1
      from public.engagement_contexts ec
      join public.workers w on w.profile_id = ec.profile_id
      join public.worker_agency_proposal_blocks b on b.worker_id = w.id and b.lifted_at is null
      join public.companies c on c.id = b.agency_company_id
     where ec.organization_id = p_unit_org_id
       and ec.relationship_slug = 'employee'
       and ec.status = 'active'
       and exists (
         select 1 from public.organizations g
          where g.id in (p_offering_org_id, p_unit_org_id)
            and (g.legacy_company_id = c.id
                 or g.owner_profile_id = c.profile_id
                 or exists (select 1 from public.organizations a
                             where a.legacy_company_id = c.id
                               and a.owner_profile_id = g.owner_profile_id))));
end;
$$;
revoke all on function public.crew_member_forbids_agency_v1(uuid, uuid) from public;
revoke all on function public.crew_member_forbids_agency_v1(uuid, uuid) from anon;
revoke all on function public.crew_member_forbids_agency_v1(uuid, uuid) from authenticated;

-- ── the agencies that are mine to decide about ───────────────────────────
-- Every agency that has me on its roster, proposed me, can put my brigade forward, or that I already
-- answered. WHOLE, and so is the list below: an agency beyond any page must be reachable on the
-- screen, in the data export and by the setter alike. Internal: not callable by signed-in users.
create or replace function public.my_known_agencies_v1()
returns table (agency_company_id uuid, on_roster boolean)
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select w.id as wid from public.workers w where w.profile_id = auth.uid()
  ), roster as (
    select cw.company_id as cid
      from public.company_workers cw
      join me on me.wid = cw.worker_id
     where cw.status = 'active' and public.company_acts_as_agency(cw.company_id)
  ), known as (
    select r.cid from roster r
    union
    select a.agency_company_id from public.agency_candidate_offers a join me on me.wid = a.worker_id
    union
    select g.legacy_company_id
      from public.team_demand_offer_candidates k
      join me on me.wid = k.worker_id
      join public.team_demand_offers t on t.id = k.offer_id
      join public.organizations g on g.id = t.team_org_id
     where g.legacy_company_id is not null
    union
    -- The agencies of the owner of a brigade I am an active member of: the
    -- same rows crew_member_forbids_agency_v1 refuses. Only its owner's
    -- companies can put a brigade forward, so this names nobody else's.
    select c.id
      from public.engagement_contexts ec
      join public.organizations g
        on g.id = ec.organization_id and g.organization_type = 'team'
       and g.archived_at is null and g.owner_profile_id is not null
      join public.companies c
        on c.profile_id = g.owner_profile_id
        or exists (select 1 from public.organizations a
                    where a.legacy_company_id = c.id
                      and a.owner_profile_id = g.owner_profile_id)
     where ec.profile_id = auth.uid()
       and ec.relationship_slug = 'employee'
       and ec.status = 'active'
       and public.company_acts_as_agency(c.id)
    union
    select b.agency_company_id from public.worker_agency_proposal_blocks b join me on me.wid = b.worker_id
  )
  select kn.cid, exists (select 1 from roster r where r.cid = kn.cid)
    from known kn
   where kn.cid is not null;
$$;
revoke all on function public.my_known_agencies_v1() from public, anon, authenticated;

-- ── the worker: my agencies and my setting for each ─────────────────────
create or replace function public.list_my_agency_proposal_choices_v1()
returns table (
  agency_company_id uuid,
  agency_name       text,
  on_roster         boolean,
  forbidden         boolean,
  forbidden_since   timestamptz,
  lifted_at         timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  return query
  with me as (
    select w.id as wid from public.workers w where w.profile_id = auth.uid()
  )
  select co.id,
         coalesce(nullif(btrim(co.display_name), ''), nullif(btrim(co.legal_name), ''), '-'),
         kn.on_roster,
         (lb.bid is not null and lb.lifted is null),
         lb.since,
         lb.lifted
    from public.my_known_agencies_v1() kn
    join public.companies co on co.id = kn.agency_company_id
    left join lateral (
      select b.id as bid, b.created_at as since, b.lifted_at as lifted
        from public.worker_agency_proposal_blocks b
        join me on me.wid = b.worker_id
       where b.agency_company_id = co.id
       order by (b.lifted_at is null) desc, b.created_at desc
       limit 1) lb on true
   order by 2, 1;
end;
$$;

-- ── the worker: forbid, or allow again ──────────────────────────────────
-- Returns 'forbidden' | 'allowed'. Idempotent. Refusal (22023):
-- agency_not_yours (forbidding a company that neither has nor ever proposed
-- this worker as their agency).
create or replace function public.set_my_agency_proposal_choice_v1(
  p_agency_company_id uuid,
  p_forbidden         boolean
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid      uuid := auth.uid();
  v_worker uuid;
  v_id     uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  -- The worker's own row only; locked, so two taps write one row.
  select w.id into v_worker from public.workers w where w.profile_id = uid for update;
  if v_worker is null or p_agency_company_id is null or p_forbidden is null then
    raise exception 'agency_not_yours' using errcode = '22023';
  end if;

  if not p_forbidden then
    update public.worker_agency_proposal_blocks b
       set lifted_at = now()
     where b.worker_id = v_worker and b.agency_company_id = p_agency_company_id and b.lifted_at is null
    returning b.id into v_id;
    if v_id is not null then
      insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
      values (uid, 'worker_agency_proposals_allowed_v1', 'worker_agency_proposal_blocks', v_id,
        jsonb_build_object('agency_company_id', p_agency_company_id));
    end if;
    return 'allowed';
  end if;

  if public.worker_forbids_agency_v1(p_agency_company_id, v_worker) then
    return 'forbidden';
  end if;
  -- The whole set, never a page of it.
  if not exists (select 1 from public.my_known_agencies_v1() k
                  where k.agency_company_id = p_agency_company_id) then
    raise exception 'agency_not_yours' using errcode = '22023';
  end if;
  insert into public.worker_agency_proposal_blocks (worker_id, agency_company_id)
    values (v_worker, p_agency_company_id)
  returning id into v_id;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'worker_agency_proposals_forbidden_v1', 'worker_agency_proposal_blocks', v_id,
    jsonb_build_object('agency_company_id', p_agency_company_id));
  return 'forbidden';
end;
$$;

revoke all on function public.list_my_agency_proposal_choices_v1() from public;
revoke all on function public.list_my_agency_proposal_choices_v1() from anon;
grant execute on function public.list_my_agency_proposal_choices_v1() to authenticated;
revoke all on function public.set_my_agency_proposal_choice_v1(uuid, boolean) from public;
revoke all on function public.set_my_agency_proposal_choice_v1(uuid, boolean) from anon;
grant execute on function public.set_my_agency_proposal_choice_v1(uuid, boolean) to authenticated;

-- ── the proposing paths (last definitions + one refusal each) ───────────
create or replace function public.add_offer_candidate_v1(p_offer_id uuid, p_worker_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid      uuid := auth.uid();
  o        record;
  v_agency uuid;
  v_id     uuid;
  v_interest text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select t.id, t.status, t.offer_kind, t.team_org_id, t.request_id into o
    from public.team_demand_offers t where t.id = p_offer_id for update;
  if not found then
    raise exception 'Not authorized to propose candidates on this offer' using errcode = '42501';
  end if;
  v_agency := public.offer_agency_company_v1(o.team_org_id);
  if v_agency is null then
    -- Not an agency's offer: its own supplier is told so; anyone else learns nothing.
    if public.team_offer_party_side_v1(o.id) is distinct from 'supplier' then
      raise exception 'Not authorized to propose candidates on this offer' using errcode = '42501';
    end if;
    raise exception 'not_an_agency_offer' using errcode = '22023';
  end if;
  -- The same authority as submit_agency_candidate_offer_v1: the agency's owner.
  if not public.owns_company(v_agency) then
    raise exception 'Not authorized to propose candidates on this offer' using errcode = '42501';
  end if;
  if o.offer_kind <> 'organization' then
    raise exception 'not_an_agency_offer' using errcode = '22023';
  end if;
  if o.status not in ('offered', 'accepted') then
    raise exception 'offer_not_open' using errcode = '22023';
  end if;
  -- Only the agency's OWN active roster: a person it represents.
  if p_worker_id is null or not exists (
       select 1 from public.company_workers cw
        where cw.company_id = v_agency and cw.worker_id = p_worker_id and cw.status = 'active') then
    raise exception 'worker_not_on_roster' using errcode = '22023';
  end if;
  -- 20261210091000: the worker withdrew their own interest in this need.
  select lower(btrim(s.status)) into v_interest
    from public.demand_interest_signals s
   where s.request_id = o.request_id
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  -- Roster membership is not consent to be shown to a stranger: the worker's
  -- own discoverability choice is.
  if not public.offer_candidate_available_v1(v_agency, p_worker_id) then
    raise exception 'worker_not_discoverable' using errcode = '22023';
  end if;

  -- OI-198: the worker forbade THIS agency to propose them, in advance and
  -- for every need, until the worker lifts it.
  if public.worker_forbids_agency_v1(v_agency, p_worker_id) then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  -- The worker said "do not propose me" to this agency for this need: never
  -- again on it — not on this offer, nor on a later re-offer on the same need.
  if exists (select 1 from public.team_demand_offer_candidates c
               join public.team_demand_offers t2 on t2.id = c.offer_id
              where c.worker_id = p_worker_id and c.withdrawn_by_worker
                and t2.request_id = o.request_id
                and public.offer_agency_company_v1(t2.team_org_id) = v_agency) then
    raise exception 'worker_declined' using errcode = '22023';
  end if;
  select c.id into v_id from public.team_demand_offer_candidates c
   where c.offer_id = o.id and c.worker_id = p_worker_id and c.status <> 'withdrawn';
  if v_id is not null then
    return jsonb_build_object('outcome', 'already_added', 'candidate_id', v_id);
  end if;
  if (select count(*) from public.team_demand_offer_candidates c
       where c.offer_id = o.id and c.status = 'offered') >= 10 then
    raise exception 'candidate_limit_reached' using errcode = '22023';
  end if;

  insert into public.team_demand_offer_candidates (offer_id, worker_id, added_by)
    values (o.id, p_worker_id, uid)
  returning id into v_id;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'offer_candidate_added_v1', 'team_demand_offers', o.id,
    jsonb_build_object('candidate_id', v_id, 'agency_company_id', v_agency));
  return jsonb_build_object('outcome', 'added', 'candidate_id', v_id);
end;
$function$;

create or replace function public.submit_agency_candidate_offer_v1(p_request_share_id uuid, p_worker_id uuid, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid       uuid := auth.uid();
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_conn      uuid;
  v_agency    uuid;
  v_client    uuid;
  v_request   uuid;
  v_id        uuid;
  v_interest  text;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'invalid_note' using errcode = '22023';
  end if;

  -- Resolve the connection + request from the SHARE (client cannot forge these).
  -- Everything must be live at submit time.
  select c.id, c.agency_company_id, c.client_company_id, s.request_id
    into v_conn, v_agency, v_client, v_request
    from public.agency_client_request_shares s
    join public.agency_client_connections c on c.id = s.connection_id
   where s.id = p_request_share_id
     and s.status = 'active'
     and c.status = 'active';
  if v_conn is null then raise exception 'share_not_active' using errcode = '42501'; end if;

  -- The caller must OWN the agency company, and it must act as an agency.
  if not public.owns_company(v_agency) then raise exception 'not_owner' using errcode = '42501'; end if;
  if not public.company_acts_as_agency(v_agency) then
    raise exception 'not_agency' using errcode = '42501';
  end if;

  -- The worker must be an ACTIVE roster member of THAT agency company.
  if not exists (
    select 1 from public.company_workers cw
    where cw.company_id = v_agency and cw.worker_id = p_worker_id and cw.status = 'active'
  ) then
    raise exception 'worker_not_on_roster' using errcode = '42501';
  end if;

  select lower(btrim(s.status)) into v_interest
    from public.demand_interest_signals s
   where s.request_id = v_request
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  -- OI-198: the worker forbade THIS agency to propose them (add_offer_candidate_v1
  -- asks the same question). An offer already made is left as it is.
  if public.worker_forbids_agency_v1(v_agency, p_worker_id) then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  -- Idempotent: re-affirm an existing active offer, never duplicate.
  insert into public.agency_candidate_offers
    (connection_id, request_share_id, agency_company_id, client_company_id,
     request_id, worker_id, status, note, created_by)
  values
    (v_conn, p_request_share_id, v_agency, v_client, v_request, p_worker_id, 'offered', v_note, v_uid)
  -- A re-offer re-binds to the CURRENT active share/connection (a stale row
  -- from a previously revoked connection must never keep the old provenance).
  on conflict (agency_company_id, request_id, worker_id) where (status = 'offered')
  do update set connection_id     = excluded.connection_id,
                request_share_id  = excluded.request_share_id,
                client_company_id = excluded.client_company_id,
                note              = coalesce(excluded.note, public.agency_candidate_offers.note),
                updated_at        = now()
  returning id into v_id;
  return v_id;
end;
$function$;

create or replace function public.propose_booking_request(
  p_request_id uuid,
  p_worker_id uuid,
  p_start_date text,
  p_expected_end_date text,
  p_location_country text,
  p_role_text text,
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  uid       uuid := auth.uid();
  v_start   date := nullif(p_start_date, '')::date;
  v_end     date := nullif(p_expected_end_date, '')::date;
  v_country char(2) := nullif(trim(coalesce(p_location_country, '')), '');
  v_snapshot jsonb;
  row_id    uuid;
  v_need_status text;
  v_existing    text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select cr.status into v_need_status
    from public.customer_requests cr
   where cr.id = p_request_id and cr.profile_id = uid;
  if not found then
    raise exception 'Not your demand' using errcode = '42501';
  end if;
  -- The worker must be one this company may contact (see header).
  if not coalesce((
       public.can_view_worker(p_worker_id)
       or exists (
         select 1
           from public.agency_candidate_offers o
           join public.agency_client_request_shares s
             on s.id = o.request_share_id and s.status = 'active'
          where o.request_id = p_request_id
            and o.worker_id = p_worker_id
            and o.status in ('offered', 'accepted')
            and public.owns_company(o.client_company_id))
     ), false) then
    raise exception 'worker_not_reachable' using errcode = '42501';
  end if;
  if not exists (select 1 from public.workers w where w.id = p_worker_id) then
    raise exception 'Unknown worker' using errcode = 'P0002';
  end if;
  -- OI-198: the caller is an agency this worker forbade to propose them: the
  -- need's organization, or any company the caller owns (a need with no
  -- organization, or one of a sibling company, is no way round). A client's
  -- choice of a candidate is the CLIENT's own call: not this path.
  perform 1 from public.workers w where w.id = p_worker_id for key share;
  if exists (
       select 1
         from public.worker_agency_proposal_blocks b
         join public.companies c on c.id = b.agency_company_id
        where b.worker_id = p_worker_id
          and b.lifted_at is null
          and (c.profile_id = uid
               or public.owns_company(c.id)
               or exists (select 1
                            from public.organizations g
                           where g.legacy_company_id = c.id
                             and (g.owner_profile_id = uid
                                  or g.id = (select cr.organization_id
                                               from public.customer_requests cr
                                              where cr.id = p_request_id))))) then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;
  -- A proposal is made on an OPEN need.
  if v_need_status is not distinct from 'closed' then
    raise exception 'demand_closed' using errcode = 'P0001';
  end if;
  if v_end is not null and v_start is not null and v_end < v_start then
    raise exception 'End date before start date' using errcode = '22023';
  end if;

  select br.status into v_existing
    from public.booking_requests br
   where br.owner_id = uid
     and br.request_id = p_request_id
     and br.worker_id = p_worker_id
     for update;
  -- An accepted proposal is an agreement: its terms are not rewritten here.
  if v_existing = 'accepted' then
    raise exception 'Booking already accepted' using errcode = 'P0001';
  end if;
  -- The worker's "no" stands: a declined proposal is not turned back into an
  -- open one without the worker's new consent. (A proposal the company
  -- withdrew itself may be made again — below — under the checks above.)
  if v_existing = 'declined' then
    raise exception 'booking_not_reopenable' using errcode = 'P0001';
  end if;
  -- The proposal budget (COMPANY_REQUEST_LIMITS: 10 open, 30 a day) is
  -- enforced HERE, where every caller passes: the app check alone could be
  -- skipped by calling this function directly, and a proposal made again
  -- after the company's own withdrawal reuses the old row, so the day is
  -- counted from PROPOSAL EVENTS, not row creation (each call writes one).
  if v_existing is distinct from 'proposed'
     and (select count(*) from public.booking_requests b
           where b.owner_id = uid and b.status = 'proposed') >= 10 then
    raise exception 'Booking proposal limit reached (open)' using errcode = 'P0001';
  end if;
  if (select count(*)
        from public.booking_request_events ev
        join public.booking_requests b on b.id = ev.booking_request_id
       where b.owner_id = uid
         and ev.event_type = 'proposed'
         and ev.created_at > now() - interval '24 hours') >= 30 then
    raise exception 'Booking proposal limit reached (day)' using errcode = 'P0001';
  end if;

  select jsonb_build_object(
           'captured_at', now(),
           'availability_status', w.availability_status,
           'available_from', w.available_from,
           'preferred_countries', w.preferred_countries,
           'verified_skill_count', (
             select count(*) from public.worker_skills ws
              where ws.worker_id = w.id and ws.verified),
           'document_count', (
             select count(*) from public.worker_documents wd
              where wd.worker_id = w.id)
         )
    into v_snapshot
    from public.workers w where w.id = p_worker_id;

  insert into public.booking_requests
      (owner_id, request_id, worker_id, status, start_date, expected_end_date,
       location_country, role_text, note, readiness_snapshot)
    values (uid, p_request_id, p_worker_id, 'proposed', v_start, v_end,
            v_country, nullif(trim(coalesce(p_role_text,'')), ''),
            nullif(trim(coalesce(p_note,'')), ''), coalesce(v_snapshot, '{}'::jsonb))
  on conflict (owner_id, request_id, worker_id)
  do update set
       status = case when public.booking_requests.status in ('expired', 'withdrawn')
                     then 'proposed' else public.booking_requests.status end,
       start_date = excluded.start_date,
       expected_end_date = excluded.expected_end_date,
       location_country = excluded.location_country,
       role_text = excluded.role_text,
       note = excluded.note,
       readiness_snapshot = excluded.readiness_snapshot,
       updated_at = now()
  returning id into row_id;

  insert into public.booking_request_events
      (booking_request_id, actor_id, event_type, from_status, to_status)
    values (row_id, uid, 'proposed', null, 'proposed');

  return row_id;
end;
$function$;

revoke all on function public.add_offer_candidate_v1(uuid, uuid) from public;
revoke all on function public.add_offer_candidate_v1(uuid, uuid) from anon;
grant execute on function public.add_offer_candidate_v1(uuid, uuid) to authenticated;
revoke all on function public.submit_agency_candidate_offer_v1(uuid, uuid, text) from public, anon;
grant execute on function public.submit_agency_candidate_offer_v1(uuid, uuid, text) to authenticated;
-- The bypassed first door stays closed (20261123060000): only the definer
-- propose_booking_request_v3 calls it.
revoke all on function public.propose_booking_request(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.offer_team_to_demand_v1(p_team_org_id uuid, p_request_id uuid, p_note text DEFAULT NULL::text)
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
  -- OI-198: a brigade is its members. One of them forbade this owner's agency
  -- to propose them: the brigade is not offered, and nobody is named.
  if v_kind = 'team' and public.crew_member_forbids_agency_v1(p_team_org_id, p_team_org_id) then
    raise exception 'worker_unavailable' using errcode = 'P0001';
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

create or replace function public.name_team_demand_offer_unit_v1(
  p_offer_id         uuid,
  p_unit_team_org_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid       uuid := auth.uid();
  o         record;
  v_owner   uuid;
  v_cleared integer := 0;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select t.id, t.status, t.offer_kind, t.team_org_id, t.unit_team_org_id into o
    from public.team_demand_offers t where t.id = p_offer_id for update;
  if not found or public.team_offer_party_side_v1(o.id) is distinct from 'supplier' then
    raise exception 'Not authorized to name the crew' using errcode = '42501';
  end if;
  if o.offer_kind <> 'organization' then
    raise exception 'not_an_organization_offer' using errcode = '22023';
  end if;
  if o.status not in ('offered', 'accepted') then
    raise exception 'offer_not_open' using errcode = '22023';
  end if;
  select g.owner_profile_id into v_owner from public.organizations g where g.id = o.team_org_id;
  -- The crew is one of the offering organization's OWN brigades.
  if p_unit_team_org_id is null or not exists (
       select 1 from public.organizations u
        where u.id = p_unit_team_org_id
          and u.organization_type = 'team'
          and u.archived_at is null
          and u.owner_profile_id is not distinct from v_owner
          and v_owner is not null) then
    raise exception 'unit_not_yours' using errcode = '22023';
  end if;
  if not exists (
       select 1 from public.engagement_contexts ec
        where ec.organization_id = p_unit_team_org_id
          and ec.relationship_slug = 'employee'
          and ec.status = 'active') then
    raise exception 'unit_has_no_members' using errcode = '22023';
  end if;
  -- The crew belongs to the offering COMPANY, not only to its owner.
  if not public.offer_crew_eligible_v1(o.team_org_id, p_unit_team_org_id) then
    raise exception 'unit_not_of_company' using errcode = '22023';
  end if;
  -- OI-198: a crew member forbade this agency to propose them. A crew named
  -- before that stays as it is.
  if o.unit_team_org_id is not distinct from p_unit_team_org_id then
    return jsonb_build_object('outcome', 'unchanged', 'confirmations_cleared', false);
  end if;
  if public.crew_member_forbids_agency_v1(o.team_org_id, p_unit_team_org_id) then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  update public.team_demand_offers set unit_team_org_id = p_unit_team_org_id where id = o.id;
  -- A different crew is a different agreement: what either side confirmed
  -- before is no longer what will happen, so both confirm again.
  update public.team_demand_offer_terms
     set supplier_confirmed_at = null, supplier_confirmed_by = null,
         receiver_confirmed_at = null, receiver_confirmed_by = null
   where offer_id = o.id
     and (supplier_confirmed_at is not null or receiver_confirmed_at is not null);
  get diagnostics v_cleared = row_count;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'team_demand_offer_unit_named_v1', 'team_demand_offers', o.id,
    jsonb_build_object('unit_team_org_id', p_unit_team_org_id, 'previous', o.unit_team_org_id,
      'confirmations_cleared', v_cleared > 0));
  return jsonb_build_object('outcome', 'named', 'confirmations_cleared', v_cleared > 0);
end;
$$;

revoke all on function public.offer_team_to_demand_v1(uuid, uuid, text) from public, anon;
grant execute on function public.offer_team_to_demand_v1(uuid, uuid, text) to authenticated;
revoke all on function public.name_team_demand_offer_unit_v1(uuid, uuid) from public;
revoke all on function public.name_team_demand_offer_unit_v1(uuid, uuid) from anon;
grant execute on function public.name_team_demand_offer_unit_v1(uuid, uuid) to authenticated;

commit;
