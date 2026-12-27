-- Rollback for 20261210121000_agency_partnerships_commissions_v1.
--
-- One transaction. It REFUSES while any partnership, any need passed to a partner, or any offer
-- made through a partner exists: dropping them would erase which agency placed a candidate and on
-- which agreed share. Otherwise it restores the two objects this migration replaced to their
-- 20261210120000 definitions (copied verbatim below), then drops what this migration added.
-- 20261210120000 itself is left in place; its own rollback undoes it.
begin;

do $$
declare
  n_part   bigint;
  n_pass   bigint;
  n_offers bigint;
  n_props  bigint;
begin
  -- Writers wait from before the count until the drops commit: a row written in between would be
  -- dropped unseen.
  lock table public.agency_partnerships, public.agency_partner_request_shares,
             public.agency_partner_candidate_proposals, public.agency_candidate_offers
    in access exclusive mode;
  select count(*) into n_props from public.agency_partner_candidate_proposals;
  select count(*) into n_part from public.agency_partnerships;
  select count(*) into n_pass from public.agency_partner_request_shares;
  select count(*) into n_offers from public.agency_candidate_offers where partner_share_id is not null or partner_share_percent is not null;
  if n_part > 0 or n_pass > 0 or n_offers > 0 or n_props > 0 then
    raise exception
      'ROLLBACK REFUSED: % partnership(s), % passed need(s), % partner offer(s), % proposal(s) exist.',
      n_part, n_pass, n_offers, n_props;
  end if;
end $$;

do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is not null then
    delete from public.privacy_erasure_registry_v3
     where table_name in ('agency_partnerships', 'agency_partner_request_shares', 'agency_partner_candidate_proposals');
  end if;
  if to_regclass('public.privacy_erasure_value_rules_v3') is not null then
    delete from public.privacy_erasure_value_rules_v3 where table_name = 'agency_partnerships';
  end if;
end $$;

-- Refuse to discard the only surviving record of agency origin.
lock table public.booking_requests in access exclusive mode;
do $origin$
begin
  if exists (select 1 from public.booking_requests b where b.agency_origin
             and not exists (select 1 from public.agency_candidate_offers o where o.booking_id = b.id)) then
    raise exception 'ROLLBACK REFUSED: a surviving booking has no source offer to reconstruct its agency origin';
  end if;
  -- Proposed again from its exact offer: without agency_offer_id nobody can tell that from a direct proposal.
  if exists (select 1 from public.booking_requests b where b.agency_offer_id is not null
             and (select count(*) from public.booking_request_events e
                   where e.booking_request_id = b.id and e.event_type = 'proposed') > 1) then
    raise exception 'ROLLBACK REFUSED: an agency booking was proposed again; its source would be lost';
  end if;
end;
$origin$;
-- One row per pair again. Two live proposals of one pair cannot be merged without losing one.
do $pairs$
begin
  if exists (select 1 from public.booking_requests group by owner_id, request_id, worker_id having count(*) > 1) then
    raise exception 'ROLLBACK REFUSED: a need holds more than one booking of one worker';
  end if;
end;
$pairs$;
drop trigger booking_requests_one_agreement_per_need on public.booking_requests;
drop function public.one_agreement_per_need_v1();
drop trigger booking_requests_withdraw_only_open on public.booking_requests;
drop function public.withdraw_only_open_booking_v1();
drop index public.booking_requests_one_direct_per_pair;
drop index public.booking_requests_one_per_agency_offer;
alter table public.booking_requests add constraint booking_requests_owner_id_request_id_worker_id_key
  unique (owner_id, request_id, worker_id);
drop function public.repropose_agency_booking_v1(uuid, text, text, text, text, text);
drop function public.propose_booking_for_pair_v1(uuid, uuid, text, text, text, text, text, uuid);
drop function public.propose_booking_request(uuid, uuid, text, text, text, text, text, uuid);
-- 20261210110000's writer, 20261210091000's door and 20261008090000's answer, verbatim.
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
revoke all on function public.propose_booking_request(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;
CREATE OR REPLACE FUNCTION public.propose_booking_request_v3(p_request_id uuid, p_worker_id uuid, p_start_date text, p_expected_end_date text, p_location_country text, p_role_text text, p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid  uuid := auth.uid();
  v_open int;
  v_day  int;
  v_interest text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select count(*) into v_open from public.booking_requests
   where owner_id = v_uid and status = 'proposed';
  if v_open >= 10 then
    raise exception 'Too many open booking proposals' using errcode = 'P0004';
  end if;
  select count(*) into v_day from public.booking_requests
   where owner_id = v_uid and created_at > now() - interval '24 hours';
  if v_day >= 30 then
    raise exception 'Booking proposal daily limit reached' using errcode = 'P0004';
  end if;

  select lower(btrim(s.status)) into v_interest
    from public.customer_requests cr
    join public.demand_interest_signals s on s.request_id = cr.id
   where cr.id = p_request_id
     and cr.profile_id = v_uid
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  return public.propose_booking_request(
    p_request_id, p_worker_id, p_start_date, p_expected_end_date,
    p_location_country, p_role_text, p_note);
end;
$function$;
revoke all on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) from public;
revoke all on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) from anon;
grant execute on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) to authenticated;
create or replace function public.respond_agency_candidate_offer_v1(p_offer_id uuid, p_decision text, p_note text default null::text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid     uuid := auth.uid();
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_offer   public.agency_candidate_offers%rowtype;
  v_booking uuid;
  v_role    text;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if p_decision not in ('accepted', 'declined') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'invalid_note' using errcode = '22023';
  end if;

  select * into v_offer from public.agency_candidate_offers where id = p_offer_id for update;
  if v_offer.id is null then raise exception 'offer_not_found' using errcode = '42501'; end if;

  if not public.owns_company(v_offer.client_company_id) then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  if v_offer.status <> 'offered' then
    raise exception 'offer_not_open' using errcode = 'P0004';
  end if;
  -- Defence in depth: the offer's authority is the request share. A withdrawn
  -- share means the offer is not actionable, whatever the row says.
  if not exists (select 1 from public.agency_client_request_shares s
                  where s.id = v_offer.request_share_id and s.status = 'active') then
    raise exception 'offer_not_open' using errcode = 'P0004';
  end if;

  if p_decision = 'accepted' then
    select left(coalesce(nullif(btrim(r.payload->>'role'), ''),
                         nullif(btrim(r.role_or_work_type), ''),
                         nullif(btrim(r.title), '')), 200)
      into v_role
      from public.customer_requests r where r.id = v_offer.request_id;
    v_booking := public.propose_booking_request_v3(
      v_offer.request_id, v_offer.worker_id,
      null, null, null, v_role,
      v_note
    );
  end if;

  update public.agency_candidate_offers
     set status        = p_decision,
         decided_at    = now(),
         decided_by    = v_uid,
         decision_note = v_note,
         booking_id    = v_booking,
         updated_at    = now()
   where id = p_offer_id;

  return coalesce(v_booking, p_offer_id);
end;
$function$;
revoke all on function public.respond_agency_candidate_offer_v1(uuid, text, text) from public, anon, authenticated;

drop function public.booking_need_fingerprint_v1(uuid);
drop view public.booking_register_v1;
drop policy booking_agency_identity_select on public.booking_requests;
drop function public.employer_booking_cards_v1(uuid);
drop function public.masked_booking_events_v1(uuid[]);
drop function public.agency_booking_notification_recipient_v1(uuid,uuid,text);
drop trigger stamp_agency_booking_origin on public.agency_candidate_offers;
drop function public.stamp_agency_booking_origin_v1();
alter table public.booking_requests drop column agency_offer_id;
alter table public.booking_requests drop column agency_origin;

-- Restore 20261210120000's respond_agency_candidate_offer_v2 (verbatim).
create or replace function public.respond_agency_candidate_offer_v2(
  p_offer_id         uuid,
  p_decision         text,
  p_note             text default null,
  p_accepted_term_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_offer  public.agency_candidate_offers%rowtype;
  v_term   uuid;
  v_result uuid;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;

  select * into v_offer from public.agency_candidate_offers where id = p_offer_id for update;
  if v_offer.id is null then raise exception 'offer_not_found' using errcode = '42501'; end if;
  if not public.owns_company(v_offer.client_company_id) then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  if p_decision = 'accepted' then
    select t.id into v_term
      from public.agency_placement_terms t
     where t.company_id = v_offer.agency_company_id and t.retired_at is null;
    -- The employer must accept the term they were shown, and only that one:
    -- a term changed since the page was read is refused, never assumed. So is
    -- one withdrawn without a replacement: no current term answers null only.
    if p_accepted_term_id is distinct from v_term then
      raise exception 'placement_term_not_accepted' using errcode = 'P0004';
    end if;
  end if;

  -- The decision and the booking are v1's, unchanged.
  v_result := public.respond_agency_candidate_offer_v1(p_offer_id, p_decision, p_note);

  if p_decision = 'accepted' and v_term is not null then
    update public.agency_candidate_offers
       set accepted_placement_term_id = v_term,
           placement_term_accepted_at = now()
     where id = p_offer_id;
    insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
    values (v_uid, 'agency_placement_term_accepted', 'agency_candidate_offers', p_offer_id,
      jsonb_build_object('term_id', v_term,
                         'agency_company_id', v_offer.agency_company_id,
                         'client_company_id', v_offer.client_company_id));
  end if;

  return v_result;
end;
$$;

-- Restore 20261210120000's agency_placement_terms_select (verbatim).
drop policy if exists agency_placement_terms_select on public.agency_placement_terms;
create policy agency_placement_terms_select on public.agency_placement_terms
  for select to authenticated
  using (
    (retired_at is null and public.caller_is_agency_client_v1(company_id))
    or public.owns_company(company_id)
    or exists (
      select 1 from public.agency_candidate_offers o
       where o.accepted_placement_term_id = agency_placement_terms.id
         and public.owns_company(o.client_company_id)
    )
    or public.is_admin()
  );

-- The client's two candidate lists, verbatim as main has them.
create or replace function public.list_agency_offered_candidates_for_request_v1(p_request_id uuid)
returns table (
  offer_id     uuid,
  worker_id    uuid,
  agency_name  text,
  note         text,
  created_at   timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.worker_id, coalesce(ac.display_name, ac.legal_name), o.note, o.created_at
    from public.agency_candidate_offers o
    join public.companies ac on ac.id = o.agency_company_id
    join public.agency_client_request_shares s on s.id = o.request_share_id
    join public.agency_client_connections c on c.id = o.connection_id
   where o.request_id = p_request_id
     and o.status = 'offered'
     and c.status = 'active'
     and s.status = 'active'
     and exists (select 1 from public.customer_requests r
                  where r.id = o.request_id and r.profile_id = auth.uid())  -- caller owns the demand
   order by o.created_at desc
   limit 100;
$$;

create or replace function public.list_agency_offered_candidates_for_request_v2(p_request_id uuid)
returns table (
  offer_id     uuid,
  worker_id    uuid,
  agency_name  text,
  note         text,
  offer_status text,
  booking_id   uuid,
  decided_at   timestamptz,
  created_at   timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.worker_id, coalesce(ac.display_name, ac.legal_name), o.note,
         o.status, o.booking_id, o.decided_at, o.created_at
    from public.agency_candidate_offers o
    join public.companies ac on ac.id = o.agency_company_id
    join public.agency_client_request_shares s on s.id = o.request_share_id
    join public.agency_client_connections c on c.id = o.connection_id
   where o.request_id = p_request_id
     and o.status <> 'withdrawn'
     and c.status = 'active'
     and s.status = 'active'
     and exists (select 1 from public.customer_requests r
                  where r.id = o.request_id and r.profile_id = auth.uid())  -- caller owns the demand
   order by (o.status = 'offered') desc, o.created_at desc
   limit 100;
$$;
revoke all on function public.list_agency_offered_candidates_for_request_v1(uuid) from public;
revoke all on function public.list_agency_offered_candidates_for_request_v1(uuid) from anon;
grant execute on function public.list_agency_offered_candidates_for_request_v1(uuid) to authenticated;
revoke all on function public.list_agency_offered_candidates_for_request_v2(uuid) from public;
revoke all on function public.list_agency_offered_candidates_for_request_v2(uuid) from anon;
grant execute on function public.list_agency_offered_candidates_for_request_v2(uuid) to authenticated;
revoke select (id, created_by, decided_by, decided_at) on public.agency_candidate_offers from service_role;

drop function if exists public.placement_term_accepted_for_caller_v1(uuid);
drop function if exists public.agency_offers_of_workers_v1(uuid[]);
drop function if exists public.list_my_agency_offers_v1();
drop function if exists public.lock_partner_chain_v1(uuid, uuid, uuid);
drop function if exists public.agency_commission_ledger_v1(uuid);
drop function if exists public.list_agency_commissions_v1();
drop function if exists public.agency_commission_rows_v1(uuid);
drop function if exists public.list_partner_candidate_proposals_v1();
drop function if exists public.list_my_partner_proposals_v1();
drop function if exists public.withdraw_partner_candidate_v1(uuid);
drop function if exists public.return_partner_candidate_v1(uuid, text);
drop function if exists public.forward_partner_candidate_v1(uuid, text);
drop function if exists public.propose_partner_candidate_v1(uuid, uuid, text);
drop function if exists public.list_partner_shared_requests_v1();
drop function if exists public.list_agency_partnerships_v1();
drop function if exists public.unshare_request_with_partner_v1(uuid);
drop function if exists public.share_request_with_partner_v1(uuid, uuid);
drop function if exists public.end_agency_partnership_v1(uuid);
drop function if exists public.decline_agency_partnership_v1(uuid);
drop function if exists public.accept_agency_partnership_v1(uuid, uuid);
drop function if exists public.invite_agency_partner_v1(uuid, text, numeric);

-- §3c: the offer read policy and the two agency lists, verbatim as before this migration.
drop policy if exists agency_candidate_offers_select on public.agency_candidate_offers;
create policy agency_candidate_offers_select on public.agency_candidate_offers for select
  using (
    public.owns_company(agency_company_id)
    or (public.owns_company(client_company_id)
        and exists (select 1 from public.agency_client_connections c
                     where c.id = connection_id and c.status = 'active'))
    or public.is_admin()
  );

create or replace function public.list_agency_offer_progress_v1()
returns table (
  offer_id     uuid,
  request_id   uuid,
  worker_id    uuid,
  offer_status text,
  review_stage text,
  created_at   timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.request_id, o.worker_id, o.status,
    case
      when exists (select 1 from public.booking_requests b
                    where b.request_id = o.request_id and b.worker_id = o.worker_id
                      and b.status = 'accepted') then 'accepted'
      when exists (select 1 from public.booking_requests b
                    where b.request_id = o.request_id and b.worker_id = o.worker_id
                      and b.status = 'proposed') then 'booking_started'
      when exists (select 1 from public.demand_shortlist d
                    where d.request_id = o.request_id and d.worker_id = o.worker_id
                      and d.owner_id = (select r.profile_id from public.customer_requests r where r.id = o.request_id)
                      and d.status = 'not_fit') then 'rejected'
      when exists (select 1 from public.conversations cv
                    join public.workers w on w.id = o.worker_id
                    join public.conversation_participants cp
                      on cp.conversation_id = cv.id and cp.profile_id = w.profile_id
                    where cv.source_type = 'scouting' and cv.source_id = o.request_id) then 'contacted'
      when exists (select 1 from public.demand_shortlist d
                    where d.request_id = o.request_id and d.worker_id = o.worker_id
                      and d.owner_id = (select r.profile_id from public.customer_requests r where r.id = o.request_id)) then 'reviewed'
      else 'offered'
    end as review_stage,
    o.created_at
    from public.agency_candidate_offers o
    join public.agency_client_request_shares s on s.id = o.request_share_id
    join public.agency_client_connections c on c.id = o.connection_id
   where public.owns_company(o.agency_company_id)  -- caller = agency owner
     and c.status = 'active'
     and s.status = 'active'
   order by o.created_at desc
   limit 200;
$$;

create or replace function public.list_agency_placements_v1()
returns table(
  offer_id uuid,
  request_id uuid,
  worker_id uuid,
  offered_at timestamptz,
  client_decided_at timestamptz,
  booking_status text,
  start_date date,
  expected_end_date date,
  worker_decided_at timestamptz,
  engagement_status text,
  engagement_started_at timestamptz,
  engagement_ended_at timestamptz,
  assignment_status text,
  assigned_at timestamptz,
  assignment_ended_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select o.id, o.request_id, o.worker_id, o.created_at, o.decided_at,
         b.status, b.start_date, b.expected_end_date,
         (select max(e.created_at) from public.booking_request_events e
           where e.booking_request_id = b.id and e.event_type in ('accepted', 'declined')),
         g.status, g.started_at, g.ended_at,
         a.status, a.assigned_at, a.ended_at
    from public.agency_candidate_offers o
    left join public.booking_requests b on b.id = o.booking_id
    left join lateral (
      select ce.status, ce.started_at, ce.ended_at
        from public.company_worker_engagements ce
       where ce.source_booking_id = b.id
       order by ce.created_at desc limit 1) g on true
    left join lateral (
      select pa.status, pa.assigned_at, pa.ended_at
        from public.project_worker_assignments pa
        join public.projects p on p.id = pa.project_id
        left join public.organizations org on org.id = p.organization_id
       where pa.worker_id = o.worker_id
         and (org.legacy_company_id = o.client_company_id
              or (p.organization_id is null and p.company_id = o.client_company_id))
         and pa.assigned_at >= coalesce(o.decided_at, o.created_at)
       order by pa.assigned_at desc limit 1) a on true
   where public.owns_company(o.agency_company_id)
     and o.status = 'accepted'
   order by o.decided_at desc nulls last
   limit 100;
$function$;

revoke all on function public.list_agency_offer_progress_v1() from public;
revoke all on function public.list_agency_offer_progress_v1() from anon;
grant execute on function public.list_agency_offer_progress_v1() to authenticated;
revoke all on function public.list_agency_placements_v1() from public;
revoke all on function public.list_agency_placements_v1() from anon;
grant execute on function public.list_agency_placements_v1() to authenticated;

drop function if exists public.offer_identity_withheld_v1(uuid);

-- submit_agency_candidate_offer_v1, verbatim as 20261210110000 left it.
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
revoke all on function public.submit_agency_candidate_offer_v1(uuid, uuid, text) from public, anon;
grant execute on function public.submit_agency_candidate_offer_v1(uuid, uuid, text) to authenticated;


-- Owner principle 2026-11-19 (§3b): the full read grant back, the internal helper dropped.
drop function if exists public.agency_offer_owner_v1(uuid, uuid);
grant select on public.agency_candidate_offers to authenticated;

drop index if exists public.agency_candidate_offers_partner_share;
drop index public.uq_offer_active_partner;
drop index public.uq_offer_active;
create unique index uq_offer_active on public.agency_candidate_offers (agency_company_id, request_id, worker_id)
  where status = 'offered';
alter table public.agency_candidate_offers
  drop constraint if exists agency_candidate_offers_partner_share_kept,
  drop column if exists partner_share_percent,
  drop column if exists partner_share_id;
drop table if exists public.agency_partner_candidate_proposals;
drop table if exists public.agency_partner_request_shares;
drop table if exists public.agency_partnerships;

commit;
