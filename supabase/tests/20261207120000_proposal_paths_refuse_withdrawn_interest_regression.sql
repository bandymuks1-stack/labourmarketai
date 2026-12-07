-- =====================================================================
-- Regression test for 20261207120000_proposal_paths_refuse_withdrawn_interest_v1.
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
-- Not covered here: submit_agency_candidate_offer_v1 (needs a full agency
-- connection, share and roster) and propose_contact_disclosure_request_v1
-- (needs an organization the caller manages and a visible worker); their
-- refusals are pinned by the unit guard
-- (apps/web/lib/guards/booking-propose-refuses-withdrawn.test.ts).
-- =====================================================================

begin;

-- ── Synthetic people: two employers, three workers ─────────────────────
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
    if sqlerrm <> 'worker_withdrew' then raise; end if;
  end;
  if exists (select 1 from public.booking_requests b
              where b.request_id = 'a1d4d000-0000-4000-8000-000000000101' and b.worker_id = v_worker) then
    raise exception 'FAIL W1: a booking row exists for the worker who withdrew';
  end if;
  raise notice 'PASS W1 propose v3: worker who withdrew refused (worker_withdrew), nothing written';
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
      if sqlerrm = 'worker_withdrew' then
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
    if sqlerrm = 'worker_withdrew' then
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
    if sqlerrm <> 'worker_withdrew' then raise; end if;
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
  insert into public.booking_requests (owner_id, request_id, worker_id, status, start_date)
  values ('a1d4d000-0000-4000-8000-0000000000e1', 'a1d4d000-0000-4000-8000-000000000101',
          (select w_interested from t_ids), 'proposed', current_date + 10)
  on conflict (owner_id, request_id, worker_id) do update set status = 'proposed', start_date = excluded.start_date
  returning id into v_id;
  perform pg_temp.act_as('a1d4d000-0000-4000-8000-0000000000e1');
  v_result := public.reschedule_booking_proposal_v1(v_id, current_date + 20, null, null);
  if v_result <> 'rescheduled' then
    raise exception 'FAIL W6: reschedule for a standing hand answered %', v_result;
  end if;
  raise notice 'PASS W6 reschedule: a standing hand gets the new dates';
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
    if sqlerrm = 'worker_withdrew' then
      raise exception 'FAIL W7: a raised-again hand is still refused as withdrawn';
    end if;
  end;
  raise notice 'PASS W7 propose v3: a raised-again hand is not refused as withdrawn';
end $$;

-- ── W8. The four doors keep their grants ──────────────────────────────
do $$
declare v_fn text;
begin
  foreach v_fn in array array[
    'public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)',
    'public.submit_agency_candidate_offer_v1(uuid,uuid,text)',
    'public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)',
    'public.reschedule_booking_proposal_v1(uuid,date,date,text)'] loop
    if not has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('anon', v_fn, 'execute') then
      raise exception 'FAIL W8: grants changed on %', v_fn;
    end if;
  end loop;
  raise notice 'PASS W8 grants: authenticated may execute, anon may not';
end $$;

rollback;
