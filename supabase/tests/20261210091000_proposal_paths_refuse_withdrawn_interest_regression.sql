-- =====================================================================
-- Regression test for 20261210091000_proposal_paths_refuse_withdrawn_interest_v1.
--
-- Runs ONLY on a throwaway local database (the isolated CI job's stack,
-- after every migration is replayed): `psql -v ON_ERROR_STOP=1 -f`.
-- Every row it writes is synthetic (fixed test ids, `@local.test` addresses)
-- and the whole run is one transaction that is ROLLED BACK at the end, so
-- nothing it writes survives. Never point this at production.
--
-- Each case raises 'FAIL <case>: …' when the database behaves wrongly; the
-- first failure stops the run (ON_ERROR_STOP) and fails the step.
-- The caller is switched with transaction-local JWT claims, so auth.uid()
-- answers as that person inside the SECURITY DEFINER functions.
-- Cases: W1-W8 the asks (propose, reschedule, grants); W9-W12 the owner
-- decisions of 2026-12-07: a withdrawn hand blocks the respond-by date and
-- every ACCEPT of something made earlier (booking accept through v1, v2, v3
-- and v4; accepting a contact ask; the contact grant for the need), a
-- decline is never refused, and a hand raised again opens every door again.
-- W13: the agency offer (submit_agency_candidate_offer_v1) and the client's
-- accept of it (respond_agency_candidate_offer_v1 -> propose v3), and W14:
-- the contact-details ask (propose_contact_disclosure_request_v1), each
-- before the withdrawal, after it, and after the hand is raised again, on a
-- real agency connection, share and roster.
-- Journal/audit: every successful decision writes exactly ONE canonical
-- entry (booking_request_events / contact_disclosure_request_events +
-- audit_logs / privacy_consent_events) and every refused one writes none.
-- W8 is the ACL matrix of all ten doors, the respond-by date included.
-- W15: the counterparty reads (owner decision 2026-12-07, order 2026-12-09):
-- the need's creator and its organization's demand managers never read
-- 'withdrawn' -- the table hides the row and demand_interest_counterparty_states_v1
-- answers 'unavailable' -- while the worker keeps reading their own
-- 'withdrawn', a re-raised hand is visible again at once, strangers read
-- nothing, and an admin still reads the stored row.
-- =====================================================================

begin;

-- ── Synthetic people: two employers, an agency owner, three workers ──────────────────
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, created_at, updated_at,
   raw_app_meta_data, raw_user_meta_data,
   confirmation_token, recovery_token, email_change,
   email_change_token_new, email_change_token_current,
   phone_change, phone_change_token, reauthentication_token,
   email_change_confirm_status, is_sso_user)
select '00000000-0000-0000-0000-000000000000', u.id::uuid,
       'authenticated', 'authenticated', u.email, '',
       now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_build_object('role', u.role, 'locale', 'en'), '', '', '', '', '', '', '', '', 0, false
  from (values
    ('a1d4d000-0000-4000-8000-0000000000e1', 'withdrawn-interest.employer@local.test', 'company'),
    ('a1d4d000-0000-4000-8000-0000000000e2', 'withdrawn-interest.other@local.test', 'company'),
    ('a1d4d000-0000-4000-8000-0000000000e3', 'withdrawn-interest.agency@local.test', 'company'),
    ('a1d4d000-0000-4000-8000-0000000000a1', 'withdrawn-interest.withdrew@local.test', 'worker'),
    ('a1d4d000-0000-4000-8000-0000000000a2', 'withdrawn-interest.interested@local.test', 'worker'),
    ('a1d4d000-0000-4000-8000-0000000000a3', 'withdrawn-interest.nohand@local.test', 'worker')
  ) as u(id, email, role);

-- The sign-up trigger may already have created the worker rows.
insert into public.workers (profile_id, display_name)
values ('a1d4d000-0000-4000-8000-0000000000a1', 'Withdrawn-interest worker A'),
       ('a1d4d000-0000-4000-8000-0000000000a2', 'Withdrawn-interest worker B'),
       ('a1d4d000-0000-4000-8000-0000000000a3', 'Withdrawn-interest worker C')
on conflict (profile_id) do nothing;

-- One open need, owned by the first employer.
insert into public.customer_requests (id, profile_id, title, status)
values ('a1d4d000-0000-4000-8000-000000000101', 'a1d4d000-0000-4000-8000-0000000000e1',
        'Withdrawn-interest regression', 'submitted');

-- A withdrew their raised hand; B's hand stands; C never raised one.
insert into public.demand_interest_signals (request_id, worker_id, status)
select 'a1d4d000-0000-4000-8000-000000000101', w.id,
       case w.profile_id
         when 'a1d4d000-0000-4000-8000-0000000000a1' then 'withdrawn'
         else 'interested' end
  from public.workers w
 where w.profile_id in ('a1d4d000-0000-4000-8000-0000000000a1', 'a1d4d000-0000-4000-8000-0000000000a2');

create temporary table t_ids on commit drop as
select (select id from public.workers where profile_id = 'a1d4d000-0000-4000-8000-0000000000a1') as w_withdrew,
       (select id from public.workers where profile_id = 'a1d4d000-0000-4000-8000-0000000000a2') as w_interested,
       (select id from public.workers where profile_id = 'a1d4d000-0000-4000-8000-0000000000a3') as w_nohand;

create or replace function pg_temp.act_as(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_uid::text, true),
         set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;

-- ── W1. Propose v3 to the worker who withdrew: refused ────────────────
do $$
declare v_worker uuid := (select w_withdrew from t_ids);
begin
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  begin
    perform public.propose_booking_request_v3('a1d4d000-0000-4000-8000-000000000101', v_worker,
                                              (current_date + 14)::text, '', '', 'Test role', '');
    raise exception 'FAIL W1: a proposal to a worker who withdrew was stored';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'worker_unavailable' then raise; end if;
  end;
  if exists (select 1 from public.booking_requests b
              where b.request_id = 'a1d4d000-0000-4000-8000-000000000101' and b.worker_id = v_worker) then
    raise exception 'FAIL W1: a booking row exists for the worker who withdrew';
  end if;
  raise notice 'PASS W1 propose v3: worker who withdrew refused (worker_unavailable), nothing written';
end $$;

-- ── W2/W3. A standing hand, or no hand at all, is not refused for that ─
do $$
declare v_worker uuid;
begin
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  foreach v_worker in array array[(select w_interested from t_ids), (select w_nohand from t_ids)] loop
    begin
      perform public.propose_booking_request_v3('a1d4d000-0000-4000-8000-000000000101', v_worker,
                                                (current_date + 14)::text, '', '', 'Test role', '');
    exception when others then
      -- Other gates (reachability, plan) may still refuse; this rule must not.
      if sqlerrm = 'worker_unavailable' then
        raise exception 'FAIL W2/W3: worker % refused as withdrawn without a withdrawn row', v_worker;
      end if;
    end;
  end loop;
  raise notice 'PASS W2/W3 propose v3: a standing hand and no hand are not refused as withdrawn';
end $$;

-- ── W4. A caller who does not own the need learns nothing new ──────────
do $$
begin
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e2');
  begin
    perform public.propose_booking_request_v3('a1d4d000-0000-4000-8000-000000000101', (select w_withdrew from t_ids),
                                              (current_date + 14)::text, '', '', 'Test role', '');
    raise exception 'FAIL W4: a non-owner proposal was stored';
  exception when others then
    if sqlerrm = 'worker_unavailable' then
      raise exception 'FAIL W4: a non-owner was told the worker withdrew';
    end if;
    if sqlerrm <> 'Not your demand' then raise; end if;
  end;
  raise notice 'PASS W4 propose v3: non-owner still gets Not your demand';
end $$;

-- ── W5. New dates for the worker who withdrew: refused, row unchanged ─
do $$
declare v_id uuid; v_start date;
begin
  -- A proposal that predates the withdrawal (written directly, as the
  -- functions would have written it before the hand was lowered).
  insert into public.booking_requests (owner_id, request_id, worker_id, status, start_date)
  values ('a1d4d000-0000-4000-8000-0000000000e1', 'a1d4d000-0000-4000-8000-000000000101',
          (select w_withdrew from t_ids), 'proposed', current_date + 10)
  returning id into v_id;
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  begin
    perform public.reschedule_booking_proposal_v1(v_id, current_date + 20, null, null);
    raise exception 'FAIL W5: new dates for a worker who withdrew were stored';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'worker_unavailable' then raise; end if;
  end;
  select start_date into v_start from public.booking_requests where id = v_id;
  if v_start is distinct from current_date + 10 then
    raise exception 'FAIL W5: the proposal dates changed to %', v_start;
  end if;
  raise notice 'PASS W5 reschedule: worker who withdrew refused, dates unchanged';
end $$;

-- ── W6. New dates for a standing hand still work ───────────────────────
do $$
declare v_id uuid; v_result text;
begin
  -- No ON CONFLICT: the unique key has the origin in it from 20261210121000 on.
  update public.booking_requests set status = 'proposed', start_date = current_date + 10
   where owner_id = 'a1d4d000-0000-4000-8000-0000000000e1'
     and request_id = 'a1d4d000-0000-4000-8000-000000000101'
     and worker_id = (select w_interested from t_ids)
  returning id into v_id;
  if v_id is null then
    insert into public.booking_requests (owner_id, request_id, worker_id, status, start_date)
    values ('a1d4d000-0000-4000-8000-0000000000e1', 'a1d4d000-0000-4000-8000-000000000101',
            (select w_interested from t_ids), 'proposed', current_date + 10)
    returning id into v_id;
  end if;
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  v_result := public.reschedule_booking_proposal_v1(v_id, current_date + 20, null, null);
  if v_result <> 'rescheduled' then
    raise exception 'FAIL W6: reschedule for a standing hand answered %', v_result;
  end if;
  raise notice 'PASS W6 reschedule: a standing hand gets the new dates';
end $$;

-- ── W9. Respond-by date and every booking accept: refused for the worker
--        who withdrew; a standing hand is not affected ─────────────────────
do $$
declare
  v_a uuid := (select id from public.booking_requests
                where request_id = 'a1d4d000-0000-4000-8000-000000000101'
                  and worker_id = (select w_withdrew from t_ids));
  v_b uuid := (select id from public.booking_requests
                where request_id = 'a1d4d000-0000-4000-8000-000000000101'
                  and worker_id = (select w_interested from t_ids));
  v_status text;
  v_deadline date;
  v_door text;
begin
  -- The employer sets a respond-by date: refused for A, stored for B.
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  begin
    perform public.set_booking_response_deadline_v1(v_a, current_date + 5);
    raise exception 'FAIL W9: a respond-by date for a worker who withdrew was stored';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'worker_unavailable' then raise; end if;
  end;
  select response_deadline_date into v_deadline from public.booking_requests where id = v_a;
  if v_deadline is not null then
    raise exception 'FAIL W9: the respond-by date changed to %', v_deadline;
  end if;
  if exists (select 1 from public.booking_request_events e
              where e.booking_request_id = v_a and e.event_type = 'deadline_set') then
    raise exception 'FAIL W9: a refused respond-by date wrote an event row';
  end if;
  if public.set_booking_response_deadline_v1(v_b, current_date + 5) is distinct from current_date + 5 then
    raise exception 'FAIL W9: a respond-by date for a standing hand was not stored';
  end if;
  if (select count(*) from public.booking_request_events e
       where e.booking_request_id = v_b and e.event_type = 'deadline_set') <> 1 then
    raise exception 'FAIL W9: a stored respond-by date did not write exactly one event row';
  end if;

  -- The worker who withdrew accepts the earlier proposal: every door refuses.
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000a1');
  foreach v_door in array array['v1', 'v2', 'v3', 'v4'] loop
    begin
      case v_door
        when 'v1' then perform public.respond_booking_request(v_a, 'accepted');
        when 'v2' then perform public.respond_booking_request_v2(v_a, 'accepted', null, null);
        when 'v3' then perform public.respond_booking_request_v3(v_a, 'accepted', null, null);
        else perform public.respond_booking_request_v4(v_a, 'accepted', null, null, false);
      end case;
      raise exception 'FAIL W9: an accept through % by a worker who withdrew was stored', v_door;
    exception when sqlstate 'P0001' then
      if sqlerrm <> 'worker_unavailable' then raise; end if;
    end;
  end loop;
  select status into v_status from public.booking_requests where id = v_a;
  if v_status <> 'proposed' then
    raise exception 'FAIL W9: the proposal is % after a refused accept (must stay in history as proposed)', v_status;
  end if;
  if exists (select 1 from public.booking_request_events e
              where e.booking_request_id = v_a and e.to_status = 'accepted') then
    raise exception 'FAIL W9: a refused accept wrote an event row';
  end if;
  raise notice 'PASS W9 respond-by date and accepts v1-v4: worker who withdrew refused, proposal kept open';
end $$;

-- ── W10. A standing hand accepts; a withdrawn hand may still DECLINE ───
do $$
declare v_id uuid; v_result jsonb; v_status text;
begin
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000a2');
  v_result := public.respond_booking_request_v3(
    (select id from public.booking_requests
      where request_id = 'a1d4d000-0000-4000-8000-000000000101'
        and worker_id = (select w_interested from t_ids)),
    'accepted', null, null);
  if v_result ->> 'decision' <> 'accepted' then
    raise exception 'FAIL W10: a standing hand could not accept (%)', v_result;
  end if;
  if (select count(*) from public.booking_request_events e
       where e.booking_request_id = (select id from public.booking_requests
                                      where request_id = 'a1d4d000-0000-4000-8000-000000000101'
                                        and worker_id = (select w_interested from t_ids))
         and e.event_type = 'accepted') <> 1 then
    raise exception 'FAIL W10: an accept did not write exactly one accepted event row';
  end if;

  -- A second need where A also withdrew, with an earlier proposal.
  insert into public.customer_requests (id, profile_id, title, status)
  values ('a1d4d000-0000-4000-8000-000000000102', 'a1d4d000-0000-4000-8000-0000000000e1',
          'Withdrawn-interest regression (decline)', 'submitted');
  insert into public.demand_interest_signals (request_id, worker_id, status)
  values ('a1d4d000-0000-4000-8000-000000000102', (select w_withdrew from t_ids), 'withdrawn');
  insert into public.booking_requests (owner_id, request_id, worker_id, status, start_date)
  values ('a1d4d000-0000-4000-8000-0000000000e1', 'a1d4d000-0000-4000-8000-000000000102',
          (select w_withdrew from t_ids), 'proposed', current_date + 40)
  returning id into v_id;
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000a1');
  v_result := public.respond_booking_request_v3(v_id, 'declined', null, null);
  select status into v_status from public.booking_requests where id = v_id;
  if v_status <> 'declined' then
    raise exception 'FAIL W10: a worker who withdrew could not decline (status %)', v_status;
  end if;
  raise notice 'PASS W10 respond: a standing hand accepts; a withdrawn hand still declines';
end $$;

-- ── W11. Accepting a contact ask, and the contact grant for the need ───
create temporary table t_contact (org_id uuid, ask_id uuid) on commit drop;

do $$
declare
  v_org uuid;
  v_ask uuid;
  v_result jsonb;
  v_purpose record;
begin
  insert into public.organizations (owner_profile_id, organization_type, display_name)
  values ('a1d4d000-0000-4000-8000-0000000000e1', 'company', 'Withdrawn-interest regression org')
  returning id into v_org;
  -- An ask made before the hand was lowered (written directly, as the
  -- propose function would have written it then).
  insert into public.contact_disclosure_requests
      (owner_id, organization_id, request_id, worker_id, requested_fields)
  values ('a1d4d000-0000-4000-8000-0000000000e1', v_org, 'a1d4d000-0000-4000-8000-000000000101',
          (select w_withdrew from t_ids), '["phone"]'::jsonb)
  returning id into v_ask;
  insert into t_contact (org_id, ask_id) values (v_org, v_ask);

  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000a1');
  v_result := public.respond_contact_disclosure_request_v1(v_ask, 'accepted');
  if (v_result ->> 'ok')::boolean or v_result ->> 'error' <> 'worker_unavailable' then
    raise exception 'FAIL W11: a contact ask was accepted by a worker who withdrew (%)', v_result;
  end if;
  if (select status from public.contact_disclosure_requests where id = v_ask) <> 'created' then
    raise exception 'FAIL W11: the contact ask changed status after a refused accept';
  end if;
  if exists (select 1 from public.contact_disclosure_request_events e
              where e.contact_disclosure_request_id = v_ask)
     or exists (select 1 from public.audit_logs l
                 where l.entity = 'contact_disclosure_requests' and l.entity_id = v_ask) then
    raise exception 'FAIL W11: a refused contact accept wrote a journal or audit row';
  end if;

  select current_version, current_text_hash into v_purpose
    from public.privacy_consent_purposes where purpose = 'employer_data_disclosure';
  v_result := public.grant_employer_data_disclosure(
    v_purpose.current_version, v_purpose.current_text_hash, 'en', 'regression_test',
    v_org, 'company_need', 'a1d4d000-0000-4000-8000-000000000101', '["phone"]'::jsonb);
  if (v_result ->> 'ok')::boolean or v_result ->> 'error' <> 'worker_unavailable' then
    raise exception 'FAIL W11: a contact grant for the need was stored for a worker who withdrew (%)', v_result;
  end if;
  if exists (select 1 from public.privacy_consent_events e
              where e.user_id = 'a1d4d000-0000-4000-8000-0000000000a1'
                and e.context_id = 'a1d4d000-0000-4000-8000-000000000101') then
    raise exception 'FAIL W11: a consent event was written for a worker who withdrew';
  end if;
  raise notice 'PASS W11 contact ask accept and contact grant: worker who withdrew refused, nothing written';
end $$;

-- ── W7. The worker raises the hand again: the doors open again ─────────
do $$
begin
  update public.demand_interest_signals set status = 'interested'
   where request_id = 'a1d4d000-0000-4000-8000-000000000101' and worker_id = (select w_withdrew from t_ids);
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  begin
    perform public.propose_booking_request_v3('a1d4d000-0000-4000-8000-000000000101', (select w_withdrew from t_ids),
                                              (current_date + 14)::text, '', '', 'Test role', '');
  exception when others then
    if sqlerrm = 'worker_unavailable' then
      raise exception 'FAIL W7: a raised-again hand is still refused as withdrawn';
    end if;
  end;
  raise notice 'PASS W7 propose v3: a raised-again hand is not refused as withdrawn';
end $$;

-- ── W12. The raised-again hand: new dates, respond-by date, the worker's
--         own accept, the contact accept and the grant all work again ──
do $$
declare
  v_a uuid := (select id from public.booking_requests
                where request_id = 'a1d4d000-0000-4000-8000-000000000101'
                  and worker_id = (select w_withdrew from t_ids));
  v_result jsonb;
  v_purpose record;
begin
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  if public.reschedule_booking_proposal_v1(v_a, current_date + 30, null, null) <> 'rescheduled' then
    raise exception 'FAIL W12: new dates for a raised-again hand were not stored';
  end if;
  if public.set_booking_response_deadline_v1(v_a, current_date + 6) is distinct from current_date + 6 then
    raise exception 'FAIL W12: a respond-by date for a raised-again hand was not stored';
  end if;

  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000a1');
  v_result := public.respond_booking_request_v3(v_a, 'accepted', null, null);
  if v_result ->> 'decision' <> 'accepted' then
    raise exception 'FAIL W12: a raised-again hand could not accept (%)', v_result;
  end if;
  if (select count(*) from public.booking_request_events e
       where e.booking_request_id = v_a and e.event_type = 'accepted') <> 1 then
    raise exception 'FAIL W12: the accept did not write exactly one accepted event row';
  end if;

  v_result := public.respond_contact_disclosure_request_v1((select ask_id from t_contact), 'accepted');
  if not (v_result ->> 'ok')::boolean then
    raise exception 'FAIL W12: a raised-again hand could not accept the contact ask (%)', v_result;
  end if;
  if (select count(*) from public.contact_disclosure_request_events e
       where e.contact_disclosure_request_id = (select ask_id from t_contact)) <> 1
     or (select count(*) from public.audit_logs l
          where l.entity = 'contact_disclosure_requests'
            and l.entity_id = (select ask_id from t_contact)) <> 1 then
    raise exception 'FAIL W12: the contact accept did not write exactly one journal and one audit row';
  end if;
  select current_version, current_text_hash into v_purpose
    from public.privacy_consent_purposes where purpose = 'employer_data_disclosure';
  v_result := public.grant_employer_data_disclosure(
    v_purpose.current_version, v_purpose.current_text_hash, 'en', 'regression_test',
    (select org_id from t_contact), 'company_need', 'a1d4d000-0000-4000-8000-000000000101', '["phone"]'::jsonb);
  if not (v_result ->> 'ok')::boolean then
    raise exception 'FAIL W12: a raised-again hand could not grant contact details (%)', v_result;
  end if;
  if (select count(*) from public.privacy_consent_events e
       where e.user_id = 'a1d4d000-0000-4000-8000-0000000000a1'
         and e.context_id = 'a1d4d000-0000-4000-8000-000000000101') <> 1 then
    raise exception 'FAIL W12: the grant did not write exactly one consent event';
  end if;
  raise notice 'PASS W12 raised-again hand: reschedule, respond-by date, accept, contact accept and grant all work';
end $$;

-- ── W13. The agency offer and the client's accept of it: before the
--         withdrawal, after it, and after the hand is raised again ────────
-- A third need, owned by the first employer, shared with a real agency
-- (connection + share) whose roster holds worker A; A's hand stands on it.
create temporary table t_agency (client_company uuid, share_id uuid, offer_id uuid) on commit drop;

do $$
declare
  v_worker uuid := (select w_withdrew from t_ids);
  v_agency uuid;
  v_client uuid;
  v_conn uuid;
  v_share uuid;
  v_offer uuid;
  v_again uuid;
begin
  insert into public.customer_requests (id, profile_id, title, status)
  values ('a1d4d000-0000-4000-8000-000000000103', 'a1d4d000-0000-4000-8000-0000000000e1',
          'Withdrawn-interest regression (agency and contact ask)', 'submitted');
  insert into public.demand_interest_signals (request_id, worker_id, status)
  values ('a1d4d000-0000-4000-8000-000000000103', v_worker, 'interested');

  insert into public.companies (profile_id, display_name, company_type)
  values ('a1d4d000-0000-4000-8000-0000000000e3', 'Withdrawn-interest regression agency', 'staffing_agency')
  returning id into v_agency;
  insert into public.companies (profile_id, display_name)
  values ('a1d4d000-0000-4000-8000-0000000000e1', 'Withdrawn-interest regression client')
  returning id into v_client;
  insert into public.company_workers (company_id, worker_id, status) values (v_agency, v_worker, 'active');
  insert into public.agency_client_connections
      (agency_company_id, client_company_id, invited_email, status, invited_by, accepted_by, accepted_at)
  values (v_agency, v_client, 'withdrawn-interest.employer@local.test', 'active',
          'a1d4d000-0000-4000-8000-0000000000e3', 'a1d4d000-0000-4000-8000-0000000000e1', now())
  returning id into v_conn;
  insert into public.agency_client_request_shares (connection_id, request_id, status, shared_by)
  values (v_conn, 'a1d4d000-0000-4000-8000-000000000103', 'active', 'a1d4d000-0000-4000-8000-0000000000e1')
  returning id into v_share;

  -- BEFORE: the hand stands, so the agency may put A forward.
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e3');
  v_offer := public.submit_agency_candidate_offer_v1(v_share, v_worker, 'Regression offer');
  if v_offer is null then
    raise exception 'FAIL W13: the agency could not offer a worker whose hand stands';
  end if;

  -- AFTER the withdrawal: a new offer is refused, the earlier one stays in
  -- history (still 'offered'), and the client cannot accept it.
  update public.demand_interest_signals set status = 'withdrawn'
   where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker;
  begin
    perform public.submit_agency_candidate_offer_v1(v_share, v_worker, null);
    raise exception 'FAIL W13: an agency offer of a worker who withdrew was stored';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'worker_unavailable' then raise; end if;
  end;
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  begin
    perform public.respond_agency_candidate_offer_v1(v_offer, 'accepted', null);
    raise exception 'FAIL W13: the client accepted an agency offer of a worker who withdrew';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'worker_unavailable' then raise; end if;
  end;
  if (select status from public.agency_candidate_offers where id = v_offer) <> 'offered'
     or (select count(*) from public.agency_candidate_offers
          where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker) <> 1 then
    raise exception 'FAIL W13: the earlier offer did not stay in history unchanged';
  end if;
  if exists (select 1 from public.booking_requests
              where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker) then
    raise exception 'FAIL W13: a refused accept wrote a booking';
  end if;

  -- AFTER the hand is raised again: the agency re-affirms the SAME offer (no
  -- second row), and the client's accept is not refused as withdrawn.
  update public.demand_interest_signals set status = 'interested'
   where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker;
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e3');
  v_again := public.submit_agency_candidate_offer_v1(v_share, v_worker, null);
  if v_again is distinct from v_offer then
    raise exception 'FAIL W13: a raised-again hand did not re-affirm the same offer (% vs %)', v_again, v_offer;
  end if;
  if (select count(*) from public.agency_candidate_offers
       where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker) <> 1 then
    raise exception 'FAIL W13: a second offer row was written';
  end if;
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  begin
    perform public.respond_agency_candidate_offer_v1(v_offer, 'accepted', null);
  exception when others then
    -- Other gates (plan, reachability) may still refuse; this rule must not.
    if sqlerrm = 'worker_unavailable' then
      raise exception 'FAIL W13: a raised-again hand is still refused on the client accept';
    end if;
  end;

  insert into t_agency (client_company, share_id, offer_id) values (v_client, v_share, v_offer);
  raise notice 'PASS W13 agency offer and client accept: allowed before, refused after the withdrawal (offer kept), open again after a re-raise';
end $$;

-- ── W14. The contact-details ask: before the withdrawal, after it, and
--         after the hand is raised again ─────────────────────────────────
do $$
declare
  v_worker uuid := (select w_withdrew from t_ids);
  v_org uuid := (select org_id from t_contact);
  v_result jsonb;
  v_ask uuid;
begin
  -- The employer can see A: A is on the roster of the employer's own company
  -- (the visibility gate this ask checks before the hand).
  insert into public.company_workers (company_id, worker_id, status)
  values ((select client_company from t_agency), v_worker, 'active');

  -- BEFORE: the hand stands (W13 raised it again), so the ask is created.
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  v_result := public.propose_contact_disclosure_request_v1(
    'a1d4d000-0000-4000-8000-000000000103', v_worker, v_org, '["phone"]'::jsonb, null);
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    raise exception 'FAIL W14: a contact ask for a worker whose hand stands was refused (%)', v_result;
  end if;
  v_ask := (v_result ->> 'request_id')::uuid;
  if (select count(*) from public.contact_disclosure_request_events e
       where e.contact_disclosure_request_id = v_ask) <> 1 then
    raise exception 'FAIL W14: the ask did not write exactly one journal row';
  end if;

  -- AFTER the withdrawal: refused, and the earlier ask stays open in history.
  update public.demand_interest_signals set status = 'withdrawn'
   where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker;
  v_result := public.propose_contact_disclosure_request_v1(
    'a1d4d000-0000-4000-8000-000000000103', v_worker, v_org, '["phone"]'::jsonb, null);
  if coalesce((v_result ->> 'ok')::boolean, true) or v_result ->> 'error' <> 'worker_unavailable' then
    raise exception 'FAIL W14: a contact ask for a worker who withdrew was not refused (%)', v_result;
  end if;
  if (select status from public.contact_disclosure_requests where id = v_ask) <> 'created'
     or (select count(*) from public.contact_disclosure_requests
          where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker) <> 1
     or (select count(*) from public.contact_disclosure_request_events e
          where e.contact_disclosure_request_id = v_ask) <> 1 then
    raise exception 'FAIL W14: the refused ask changed or added a row';
  end if;

  -- AFTER the hand is raised again: the ask works again (the open one is
  -- returned, no second row).
  update public.demand_interest_signals set status = 'interested'
   where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker;
  v_result := public.propose_contact_disclosure_request_v1(
    'a1d4d000-0000-4000-8000-000000000103', v_worker, v_org, '["phone"]'::jsonb, null);
  if not coalesce((v_result ->> 'ok')::boolean, false)
     or (v_result ->> 'request_id')::uuid is distinct from v_ask then
    raise exception 'FAIL W14: a raised-again hand did not get the contact ask back (%)', v_result;
  end if;
  if (select count(*) from public.contact_disclosure_requests
       where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker) <> 1 then
    raise exception 'FAIL W14: a second ask row was written';
  end if;
  raise notice 'PASS W14 contact ask: created before, refused after the withdrawal (ask kept), open again after a re-raise';
end $$;

-- ── W15. The counterparty reads: a withdrawn hand never reads 'withdrawn' ─
-- A fourth need (no organization) owned by the first employer, and a fifth
-- owned by a NEW organization of the first employer in which the second
-- employer is an active manager. On both, A lowered the hand and B's stands.
-- The need's side reads through its own session (role authenticated, RLS
-- on): the table hides A's row, the counterparty function answers
-- 'unavailable' for A, and neither ever answers 'withdrawn'. The worker
-- still reads their own 'withdrawn'. A hand raised again reads 'interested'
-- on both, at once. Nobody else reads anything.
grant select on t_ids to authenticated;

do $$
declare v_org uuid;
begin
  insert into public.organizations (owner_profile_id, organization_type, display_name)
  values ('a1d4d000-0000-4000-8000-0000000000e1', 'company', 'Withdrawn-interest counterparty org')
  returning id into v_org;
  insert into public.company_memberships (organization_id, profile_id, role, status, accepted_at)
  values (v_org, 'a1d4d000-0000-4000-8000-0000000000e2', 'manager', 'active', now());
  insert into public.customer_requests (id, profile_id, organization_id, title, status)
  values ('a1d4d000-0000-4000-8000-000000000104', 'a1d4d000-0000-4000-8000-0000000000e1', null,
          'Withdrawn-interest counterparty read', 'submitted'),
         ('a1d4d000-0000-4000-8000-000000000105', 'a1d4d000-0000-4000-8000-0000000000e1', v_org,
          'Withdrawn-interest counterparty read (organization)', 'submitted');
  insert into public.demand_interest_signals (request_id, worker_id, status)
  select n.id, w.id,
         case w.profile_id when 'a1d4d000-0000-4000-8000-0000000000a1' then 'withdrawn' else 'interested' end
    from (values ('a1d4d000-0000-4000-8000-000000000104'::uuid),
                 ('a1d4d000-0000-4000-8000-000000000105'::uuid)) n(id)
    cross join public.workers w
   where w.profile_id in ('a1d4d000-0000-4000-8000-0000000000a1', 'a1d4d000-0000-4000-8000-0000000000a2');
end $$;

-- One check of both reads, as p_caller, through role authenticated (RLS on).
-- p_expect_a / p_expect_b: what the counterparty function must answer for A
-- and B (null = no row). The table must show the same, except that a hand the
-- function calls 'unavailable' must not be readable in the table at all.
create or replace function pg_temp.cp_check(p_case text, p_caller uuid, p_need uuid,
                                            p_expect_a text, p_expect_b text)
returns void language plpgsql as $$
declare
  v_a uuid := (select w_withdrew from t_ids);
  v_b uuid := (select w_interested from t_ids);
  v_tab_a text; v_tab_b text; v_fn_a text; v_fn_b text; v_one text; v_n int; v_leak boolean;
begin
  perform pg_temp.act_as(p_caller);
  set local role authenticated;
  select status into v_tab_a from public.demand_interest_signals where request_id = p_need and worker_id = v_a;
  select status into v_tab_b from public.demand_interest_signals where request_id = p_need and worker_id = v_b;
  select s.status into v_fn_a from public.demand_interest_counterparty_states_v1(p_need) s where s.worker_id = v_a;
  select s.status into v_fn_b from public.demand_interest_counterparty_states_v1(p_need) s where s.worker_id = v_b;
  select s.status into v_one from public.demand_interest_counterparty_states_v1(p_need, v_a) s;
  select count(*) into v_n from public.demand_interest_counterparty_states_v1(p_need, v_a);
  v_leak := exists (select 1 from public.demand_interest_signals
                     where request_id = p_need and lower(btrim(status)) = 'withdrawn')
         or exists (select 1 from public.demand_interest_counterparty_states_v1(p_need) s
                     where lower(btrim(s.status)) = 'withdrawn');
  reset role;
  if v_leak then
    raise exception 'FAIL %: the need''s side read ''withdrawn''', p_case;
  end if;
  if v_tab_a is distinct from (case when p_expect_a = 'unavailable' then null else p_expect_a end)
     or v_tab_b is distinct from p_expect_b then
    raise exception 'FAIL %: table read A=% B=% (expected A=% B=%)', p_case, v_tab_a, v_tab_b,
      case when p_expect_a = 'unavailable' then null else p_expect_a end, p_expect_b;
  end if;
  if v_fn_a is distinct from p_expect_a or v_fn_b is distinct from p_expect_b
     or v_one is distinct from p_expect_a
     or v_n <> (case when p_expect_a is null then 0 else 1 end) then
    raise exception 'FAIL %: counterparty read A=% (one: %, rows %) B=% (expected A=% B=%)',
      p_case, v_fn_a, v_one, v_n, v_fn_b, p_expect_a, p_expect_b;
  end if;
end $$;

do $$
begin
  -- W15a. The need's creator, on a need with no organization.
  perform pg_temp.cp_check('W15a creator', 'a1d4d000-0000-4000-8000-0000000000e1',
                           'a1d4d000-0000-4000-8000-000000000104', 'unavailable', 'interested');
  -- W15b. The creator and a demand manager, on the organization's need.
  perform pg_temp.cp_check('W15b org creator', 'a1d4d000-0000-4000-8000-0000000000e1',
                           'a1d4d000-0000-4000-8000-000000000105', 'unavailable', 'interested');
  perform pg_temp.cp_check('W15b org manager', 'a1d4d000-0000-4000-8000-0000000000e2',
                           'a1d4d000-0000-4000-8000-000000000105', 'unavailable', 'interested');
  -- W15c. Someone with no part in the need: nothing at all, from either read.
  perform pg_temp.cp_check('W15c stranger', 'a1d4d000-0000-4000-8000-0000000000e2',
                           'a1d4d000-0000-4000-8000-000000000104', null, null);
  perform pg_temp.cp_check('W15c agency', 'a1d4d000-0000-4000-8000-0000000000e3',
                           'a1d4d000-0000-4000-8000-000000000105', null, null);
  raise notice 'PASS W15a-c counterparty reads: the need''s side sees B as stored and A only as unavailable (the table hides the row); strangers read nothing';
end $$;

-- W15d. The worker keeps their own sentence: they read their own 'withdrawn'.
do $$
declare v_own text; v_n int; v_a uuid := (select w_withdrew from t_ids);
begin
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000a1');
  set local role authenticated;
  select status into v_own from public.demand_interest_signals
   where request_id = 'a1d4d000-0000-4000-8000-000000000104' and worker_id = v_a;
  select count(*) into v_n from public.demand_interest_counterparty_states_v1('a1d4d000-0000-4000-8000-000000000104');
  reset role;
  if v_own is distinct from 'withdrawn' then
    raise exception 'FAIL W15d: the worker read their own hand as %', v_own;
  end if;
  if v_n <> 0 then
    raise exception 'FAIL W15d: the worker read the need''s side of the interest (% rows)', v_n;
  end if;
  raise notice 'PASS W15d worker: reads their own ''withdrawn''; the counterparty read answers them nothing';
end $$;

-- W15e. The hand is raised again (written directly, as in W7; the worker's
-- own write path has its own gates and tests): visible again, as
-- 'interested', on both needs and for both parties of the organization.
do $$
declare v_a uuid := (select w_withdrew from t_ids);
begin
  update public.demand_interest_signals set status = 'interested', updated_at = now()
   where worker_id = v_a
     and request_id in ('a1d4d000-0000-4000-8000-000000000104', 'a1d4d000-0000-4000-8000-000000000105');
  perform pg_temp.cp_check('W15e creator', 'a1d4d000-0000-4000-8000-0000000000e1',
                           'a1d4d000-0000-4000-8000-000000000104', 'interested', 'interested');
  perform pg_temp.cp_check('W15e org manager', 'a1d4d000-0000-4000-8000-0000000000e2',
                           'a1d4d000-0000-4000-8000-000000000105', 'interested', 'interested');
  -- Lowered once more: hidden again at once.
  update public.demand_interest_signals set status = 'withdrawn', updated_at = now()
   where worker_id = v_a and request_id = 'a1d4d000-0000-4000-8000-000000000104';
  perform pg_temp.cp_check('W15e lowered again', 'a1d4d000-0000-4000-8000-0000000000e1',
                           'a1d4d000-0000-4000-8000-000000000104', 'unavailable', 'interested');
  raise notice 'PASS W15e re-interest: visible again as interested at once; lowered again, hidden again';
end $$;

-- W15f. A platform admin (operations, not a counterparty) still reads the
-- stored row.
do $$
declare v_st text; v_a uuid := (select w_withdrew from t_ids);
begin
  -- The grant is the owner's own script here (no signed-in caller).
  perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
  insert into public.profile_roles (profile_id, role)
  values ('a1d4d000-0000-4000-8000-0000000000e3', 'admin');
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e3');
  set local role authenticated;
  select status into v_st from public.demand_interest_signals
   where request_id = 'a1d4d000-0000-4000-8000-000000000104' and worker_id = v_a;
  reset role;
  if v_st is distinct from 'withdrawn' then
    raise exception 'FAIL W15f: the admin read %', v_st;
  end if;
  delete from public.profile_roles
   where profile_id = 'a1d4d000-0000-4000-8000-0000000000e3' and role = 'admin';
  raise notice 'PASS W15f admin: still reads the stored row';
end $$;

-- W15g. The counterparty read's grants: authenticated only.
do $$
begin
  if not has_function_privilege('authenticated', 'public.demand_interest_counterparty_states_v1(uuid,uuid)', 'execute')
     or has_function_privilege('anon', 'public.demand_interest_counterparty_states_v1(uuid,uuid)', 'execute')
     or has_function_privilege('public', 'public.demand_interest_counterparty_states_v1(uuid,uuid)', 'execute') then
    raise exception 'FAIL W15g: grants on demand_interest_counterparty_states_v1';
  end if;
  raise notice 'PASS W15g grants: authenticated may execute the counterparty read, anon and PUBLIC may not';
end $$;

-- ── W16. An agency attaches its worker to its offer on an OPEN need
--         (add_offer_candidate_v1, 20261209233000): refused after the
--         withdrawal, not refused for that after the hand is raised again ─
do $$
declare
  v_worker uuid := (select w_withdrew from t_ids);
  v_org uuid;
  v_offer uuid;
begin
  -- W13's agency; its organization is the company's own mirror.
  select o.id into v_org
    from public.organizations o
    join public.companies c on c.id = o.legacy_company_id
   where c.profile_id = 'a1d4d000-0000-4000-8000-0000000000e3'
     and c.display_name = 'Withdrawn-interest regression agency';
  if v_org is null then
    raise exception 'FAIL W16: the agency has no organization';
  end if;
  insert into public.team_demand_offers (team_org_id, request_id, offer_kind, member_count_at_offer, offered_by)
  values (v_org, 'a1d4d000-0000-4000-8000-000000000103', 'organization', 0, 'a1d4d000-0000-4000-8000-0000000000e3')
  returning id into v_offer;

  update public.demand_interest_signals set status = 'withdrawn'
   where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker;
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e3');
  begin
    perform public.add_offer_candidate_v1(v_offer, v_worker);
    raise exception 'FAIL W16: a worker who withdrew was attached to an open-need offer';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'worker_unavailable' then raise; end if;
  end;
  if exists (select 1 from public.team_demand_offer_candidates where offer_id = v_offer) then
    raise exception 'FAIL W16: a refused candidate was stored';
  end if;

  update public.demand_interest_signals set status = 'interested'
   where request_id = 'a1d4d000-0000-4000-8000-000000000103' and worker_id = v_worker;
  begin
    perform public.add_offer_candidate_v1(v_offer, v_worker);
  exception when others then
    -- The worker's own discoverability may still refuse; this rule must not.
    if sqlerrm = 'worker_unavailable' then
      raise exception 'FAIL W16: a raised-again hand is still refused';
    end if;
  end;
  raise notice 'PASS W16 open-need candidate: worker who withdrew refused, nothing stored; open again after a re-raise';
end $$;

-- ── W8. The ten doors keep their grants ──────────────────────────────
do $$
declare v_fn text;
begin
  foreach v_fn in array array[
    'public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)',
    'public.submit_agency_candidate_offer_v1(uuid,uuid,text)',
    'public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)',
    'public.reschedule_booking_proposal_v1(uuid,date,date,text)',
    'public.respond_booking_request_v3(uuid,text,text,text)',
    'public.respond_booking_request_v4(uuid,text,text,text,boolean)',
    'public.respond_contact_disclosure_request_v1(uuid,text)',
    'public.set_booking_response_deadline_v1(uuid,date)',
    'public.grant_employer_data_disclosure(text,text,text,text,uuid,text,uuid,jsonb)',
    'public.add_offer_candidate_v1(uuid,uuid)'] loop
    if not has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('public', v_fn, 'execute') then
      raise exception 'FAIL W8: grants changed on %', v_fn;
    end if;
  end loop;
  raise notice 'PASS W8 grants (all ten, the respond-by date included): authenticated may execute, anon and PUBLIC may not';
end $$;

rollback;
