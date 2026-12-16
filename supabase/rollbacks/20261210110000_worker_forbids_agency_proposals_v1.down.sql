-- ROLLBACK of 20261210110000_worker_forbids_agency_proposals_v1
-- Refuses while any worker's setting exists: dropping it would silently undo a
-- person's own "do not propose me". Restores the five functions verbatim
-- (add_offer_candidate_v1 and submit_agency_candidate_offer_v1 as 20261210091000 leaves them,
-- offer_team_to_demand_v1 as 20261209150000 leaves it).
begin;

do $$
begin
  -- Writers wait from before the check until the drop commits: a setting saved in between would be
  -- dropped unseen.
  if to_regclass('public.worker_agency_proposal_blocks') is not null then
    lock table public.worker_agency_proposal_blocks in access exclusive mode;
  end if;
  if to_regclass('public.worker_agency_proposal_blocks') is not null
     and exists (select 1 from public.worker_agency_proposal_blocks) then
    raise exception 'worker_agency_proposal_blocks holds workers'' own settings; rollback refused';
  end if;
  -- Later migrations first. The partner functions of 20261210121000 ask worker_forbids_agency_v1, which
  -- is dropped below: with them installed, every partner proposal and forward would fail at run time.
  if to_regclass('public.agency_partnerships') is not null
     or to_regclass('public.agency_placement_terms') is not null then
    raise exception 'ROLLBACK REFUSED: roll back 20261210121000 and 20261210120000 first';
  end if;
end $$;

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

drop function if exists public.set_my_agency_proposal_choice_v1(uuid, boolean);
drop function if exists public.list_my_agency_proposal_choices_v1();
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
  if o.unit_team_org_id is not distinct from p_unit_team_org_id then
    return jsonb_build_object('outcome', 'unchanged', 'confirmations_cleared', false);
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

drop function if exists public.my_known_agencies_v1();
drop function if exists public.worker_forbids_agency_v1(uuid, uuid);
drop function if exists public.crew_member_forbids_agency_v1(uuid, uuid);

do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is not null then
    delete from public.privacy_erasure_registry_v3
     where schema_name = 'public' and table_name = 'worker_agency_proposal_blocks';
  end if;
end $$;
drop table if exists public.worker_agency_proposal_blocks;

commit;
