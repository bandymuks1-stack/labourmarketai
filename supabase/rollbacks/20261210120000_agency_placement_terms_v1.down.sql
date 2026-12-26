-- Rollback for 20261210120000_agency_placement_terms_v1.
--
-- One transaction. It REFUSES while any agency term, suggestion row or
-- accepted-term record exists: dropping them would erase which commercial
-- term an employer accepted on a hire decision. Roster rows created by
-- join_suggested_agency_v1 are ordinary company_workers rows and are left
-- untouched (the worker withdraws through end_roster_link_v1 as before).
begin;

do $$
declare
  n_terms bigint;
  n_sugg  bigint;
  n_acc   bigint;
begin
  -- Writers wait from before the count until the drops commit: a term accepted or stated in between
  -- would be dropped unseen.
  lock table public.agency_candidate_offers, public.agency_placement_terms, public.platform_suggested_agencies
    in access exclusive mode;
  select count(*) into n_terms from public.agency_placement_terms;
  select count(*) into n_sugg from public.platform_suggested_agencies;
  select count(*) into n_acc from public.agency_candidate_offers where accepted_placement_term_id is not null;
  if n_terms > 0 or n_sugg > 0 or n_acc > 0 then
    raise exception
      'ROLLBACK REFUSED: % placement term(s), % suggestion row(s), % accepted-term record(s) exist.',
      n_terms, n_sugg, n_acc;
  end if;
end $$;

do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is not null then
    delete from public.privacy_erasure_registry_v3
     where table_name in ('agency_placement_terms', 'platform_suggested_agencies');
  end if;
end $$;

-- select_offer_candidate_v1 back to its 20261209233000 definition (verbatim).
create or replace function public.select_offer_candidate_v1(
  p_candidate_id uuid,
  p_note         text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid       uuid := auth.uid();
  c         record;
  o         record;
  r         record;
  v_agency  uuid;
  v_client  uuid;
  v_conn    uuid;
  v_share   uuid;
  v_aco     uuid;
  v_booking uuid;
  v_note    text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select k.id, k.offer_id, k.worker_id, k.status, k.candidate_offer_id, k.added_by into c
    from public.team_demand_offer_candidates k where k.id = p_candidate_id for update;
  if not found or public.team_offer_party_side_v1(c.offer_id) is distinct from 'receiver' then
    raise exception 'Not authorized to choose this candidate' using errcode = '42501';
  end if;
  -- The existing candidate-offer and booking paths answer to the need's own
  -- poster; refuse anyone else first — before any answer or any write.
  if not exists (select 1 from public.team_demand_offers t
                   join public.customer_requests cr on cr.id = t.request_id
                  where t.id = c.offer_id and cr.profile_id = uid) then
    raise exception 'not_need_owner' using errcode = '22023';
  end if;
  if c.status = 'selected' then
    return jsonb_build_object('outcome', 'already_selected', 'candidate_offer_id', c.candidate_offer_id,
      'booking_id', (select a.booking_id from public.agency_candidate_offers a where a.id = c.candidate_offer_id));
  end if;
  if c.status <> 'offered' then
    raise exception 'candidate_not_open' using errcode = '22023';
  end if;

  select t.id, t.team_org_id, t.request_id, t.offered_by, t.status into o
    from public.team_demand_offers t where t.id = c.offer_id for update;
  if o.status not in ('offered', 'accepted') then
    raise exception 'candidate_not_open' using errcode = '22023';
  end if;
  v_agency := public.offer_agency_company_v1(o.team_org_id);
  if v_agency is null then
    raise exception 'not_an_agency_offer' using errcode = '22023';
  end if;
  -- Still the agency's worker, still discoverable by their own choice.
  if not public.offer_candidate_available_v1(v_agency, c.worker_id) then
    raise exception 'candidate_not_available' using errcode = '22023';
  end if;
  select cr.id, cr.status, cr.organization_id, cr.profile_id into r
    from public.customer_requests cr where cr.id = o.request_id;
  if r.status <> 'submitted' then
    raise exception 'demand_closed' using errcode = '22023';
  end if;
  v_client := public.demand_company_id_v1(r.organization_id, r.profile_id);
  if v_client is null or v_client = v_agency then
    raise exception 'client_company_unknown' using errcode = '22023';
  end if;

  -- The client's own choice is its consent to a STANDING connection with
  -- this agency (the copy says so; it is ended on the Partners page): the
  -- existing active connection, or a new one it accepts now. The new row
  -- carries no person's e-mail — a non-routable marker (RFC 2606 .invalid)
  -- fills the NOT NULL invite field; no login address is ever copied.
  select ac.id into v_conn
    from public.agency_client_connections ac
   where ac.agency_company_id = v_agency and ac.client_company_id = v_client and ac.status = 'active'
   limit 1;
  if v_conn is null then
    begin
      insert into public.agency_client_connections
          (agency_company_id, client_company_id, invited_email, status, invited_by, accepted_by, accepted_at)
        values (v_agency, v_client,
                'open-need+' || replace(v_client::text, '-', '') || '@connection.invalid',
                'active', coalesce(o.offered_by, uid), uid, now())
      returning id into v_conn;
      insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
      values (uid, 'agency_client_connection_from_open_need_v1', 'agency_client_connections', v_conn,
        jsonb_build_object('offer_id', o.id, 'candidate_id', c.id, 'request_id', r.id));
    exception when unique_violation then
      -- A connection was made meanwhile (another choice, or an invite the
      -- client accepted): use it; never surface the raw 23505.
      select ac.id into v_conn
        from public.agency_client_connections ac
       where ac.agency_company_id = v_agency and ac.client_company_id = v_client and ac.status = 'active'
       limit 1;
      if v_conn is null then
        raise exception 'connection_conflict' using errcode = '22023';
      end if;
    end;
  end if;
  select s.id into v_share
    from public.agency_client_request_shares s
   where s.connection_id = v_conn and s.request_id = r.id and s.status = 'active';
  if v_share is null then
    insert into public.agency_client_request_shares (connection_id, request_id, status, shared_by)
      values (v_conn, r.id, 'active', uid)
    returning id into v_share;
  end if;

  -- The standard candidate offer, as the agency's own (decision 0033).
  insert into public.agency_candidate_offers
      (connection_id, request_share_id, agency_company_id, client_company_id, request_id, worker_id, status, note, created_by)
    values (v_conn, v_share, v_agency, v_client, r.id, c.worker_id, 'offered', null, coalesce(c.added_by, o.offered_by, uid))
  on conflict do nothing
  returning id into v_aco;
  if v_aco is null then
    select a.id into v_aco from public.agency_candidate_offers a
     where a.agency_company_id = v_agency and a.request_id = r.id and a.worker_id = c.worker_id and a.status = 'offered';
  end if;

  -- The EXISTING accept path: the booking is proposed to the worker, who
  -- decides; nothing here accepts anything on the worker's behalf.
  v_booking := public.respond_agency_candidate_offer_v1(v_aco, 'accepted', v_note);

  update public.team_demand_offer_candidates
     set status = 'selected', selected_at = now(), selected_by = uid, candidate_offer_id = v_aco
   where id = c.id;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid, 'offer_candidate_selected_v1', 'team_demand_offers', o.id,
    jsonb_build_object('candidate_id', c.id, 'candidate_offer_id', v_aco, 'booking_id', v_booking));
  return jsonb_build_object('outcome', 'selected', 'candidate_offer_id', v_aco, 'booking_id', v_booking);
end;
$$;
revoke all on function public.select_offer_candidate_v1(uuid, text) from public;
revoke all on function public.select_offer_candidate_v1(uuid, text) from anon;
grant execute on function public.select_offer_candidate_v1(uuid, text) to authenticated;
drop function if exists public.offer_placement_term_v1(uuid);
drop function if exists public.select_offer_candidate_v2(uuid, text, uuid);

drop function if exists public.join_suggested_agency_v1(uuid, text);
drop function if exists public.list_agency_suggestions_for_me_v1();
drop function if exists public.respond_agency_candidate_offer_v2(uuid, text, text, uuid);
-- v1 callable again, exactly as on main.
grant execute on function public.respond_agency_candidate_offer_v1(uuid, text, text) to authenticated;
drop function if exists public.retire_agency_placement_term_v1(uuid);
drop function if exists public.set_agency_placement_term_v1(uuid, numeric, text, text, text, text);

-- The terms policy reads the offers column: it goes first.
drop policy if exists agency_placement_terms_select on public.agency_placement_terms;
drop function if exists public.caller_is_agency_client_v1(uuid);

alter table public.agency_candidate_offers
  drop column if exists placement_term_accepted_at,
  drop column if exists accepted_placement_term_id;

drop policy if exists platform_suggested_agencies_admin on public.platform_suggested_agencies;
drop table if exists public.platform_suggested_agencies;

drop index if exists public.agency_placement_terms_one_current;
drop table if exists public.agency_placement_terms;

commit;
