-- 20261223090000_external_profile_disclosure_v1
-- @human-gate-approved
-- RISK ACKNOWLEDGEMENT, NOT AN APPROVAL. RED (SECURITY DEFINER functions, grants, a consent-text
-- re-pin, a CHECK widening): draft PR + needs-human-gate. The owner approves the exact head; then it
-- is applied ONLY via Supabase MCP `apply_migration`, in the SAME step as the production deploy of
-- the app change: the grant function refuses any version but the pinned one. Never `db push`.
--
-- WHAT THE FEATURE IS (owner approvals 2026-11-30 and 2026-12-08, #2471; register rows 4.18, 2.10)
--   A worker's name, phone, e-mail and external profile links reach ONE organization, for ONE need,
--   only when the worker accepts that organization's request AND separately grants the disclosure
--   (grant_employer_data_disclosure, append-only consent ledger). A link needs two more acts of the
--   worker: marking it shareable (set_external_profile_visibility_v1) and including the links in the
--   grant (`external_profiles`, consent text v3). The grant covers the links as they were at that
--   moment: one marked shareable, or changed, later is not returned until the worker grants again.
--   The organization reads the granted values through the two read functions in 7 and 8. Each one
--   re-checks the ledger and the worker's raised hand on every read; nothing is copied to the
--   employer side, so a withdrawn grant, a withdrawn interest in the need, a link made private again
--   or a disconnect closes access at once.
--   What is delivered is recorded in personal_data_disclosures in the same transaction: category
--   names only, once per grant. No record, no data.
--
-- WHAT CHANGES
--   1. set_external_profile_visibility_v1: the worker's own per-link choice.
--   2., 3. grant_employer_data_disclosure and propose_contact_disclosure_request_v1: the bodies of
--      20261210091000 (a worker who withdrew from the need stays refused) with ONLY the field
--      whitelist (+ external_profiles) and the field count (7 -> 8) changed.
--   4. personal_data_disclosures: the category CHECK goes from 7 to 8 (widening only).
--   5. privacy_consent_purposes: employer_data_disclosure is pinned to text v3.
--   6. Two internal helpers, executable by no app role: the one gate and the one ledger write.
--   7. list_disclosed_external_profiles_v1, 8. get_disclosed_contact_details_v1: the employer reads.
--
-- WHAT DOES NOT CHANGE
--   - RLS of worker_external_profiles, profiles and workers: no policy, no table grant.
--   - Discovery never reads these values, and no plan has a branch here.
--
-- DRIFT: refuses unless both replaced functions are exactly the 20261210091000 revision (md5 of
-- pg_get_functiondef) and the consent pin is exactly v2, and refuses to keep any other result.
--
-- EXISTING GRANTS: a grant counts only at the current text version, so a live v2 grant would stop
-- counting here without the person acting. This file refuses to run while one exists.
--
-- Rollback: supabase/rollbacks/20261223090000_external_profile_disclosure_v1.down.sql

begin;
set local lock_timeout = '5s';

do $guard$
declare
  v_md5 text;
  v_live int;
begin
  v_md5 := md5(pg_get_functiondef('public.grant_employer_data_disclosure(text,text,text,text,uuid,text,uuid,jsonb)'::regprocedure));
  if v_md5 is distinct from '6572422eabd1f46ae6eff89a474cdd7a' then
    raise exception 'grant_employer_data_disclosure is not the 20261210091000 revision; re-review required (md5 %)', v_md5;
  end if;
  v_md5 := md5(pg_get_functiondef('public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure));
  if v_md5 is distinct from '162c13979375e4c2bde5a0128a141f97' then
    raise exception 'propose_contact_disclosure_request_v1 is not the 20261210091000 revision; re-review required (md5 %)', v_md5;
  end if;
  if not exists (
    select 1 from public.privacy_consent_purposes
     where purpose = 'employer_data_disclosure'
       and current_version = '2026-07-11.v2'
       and current_text_hash = '6f57d9167a6313220ba34ae46a1ca03357db0737d17f5985b3dd5f1e75b6fb81'
  ) then
    raise exception 'employer_data_disclosure is not pinned to consent text 2026-07-11.v2; re-review required';
  end if;
  select count(*) into v_live
    from (select distinct on (e.user_id, e.recipient_organization_id, e.context_type, e.context_id)
                 e.action, e.consent_text_version
            from public.privacy_consent_events e
           where e.purpose = 'employer_data_disclosure'
           order by e.user_id, e.recipient_organization_id, e.context_type, e.context_id,
                    e.created_at desc, e.seq desc) latest
   where latest.action = 'granted' and latest.consent_text_version = '2026-07-11.v2';
  if v_live > 0 then
    raise exception 'the new consent text would end % live grant(s); owner decision required', v_live;
  end if;
end
$guard$;

-- 1. The worker's per-link choice: may this link be offered in a disclosure?
create or replace function public.set_external_profile_visibility_v1(
  p_profile_id uuid,
  p_visibility text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  updated int;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_visibility is null or p_visibility not in ('private', 'employers') then
    raise exception 'Invalid visibility' using errcode = '22023';
  end if;

  update public.worker_external_profiles ep
     set visibility = p_visibility,
         updated_at = now()
    from public.workers w
   where ep.id = p_profile_id
     and ep.worker_id = w.id
     and w.profile_id = uid
     and ep.disconnected_at is null;
  get diagnostics updated = row_count;
  if updated = 0 then
    raise exception 'External profile not found' using errcode = 'P0002';
  end if;
  return true;
end;
$$;
revoke all on function public.set_external_profile_visibility_v1(uuid, text) from public;
revoke all on function public.set_external_profile_visibility_v1(uuid, text) from anon;
grant execute on function public.set_external_profile_visibility_v1(uuid, text) to authenticated;

-- 2. The worker's grant. 20261210091000 body; whitelist and field count only.
CREATE OR REPLACE FUNCTION public.grant_employer_data_disclosure(p_version text, p_hash text, p_locale text, p_source text, p_recipient_organization_id uuid, p_context_type text, p_context_id uuid, p_selected_fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_cur public.privacy_consent_purposes;
  v_field text;
  v_count int;
  v_id uuid;
  v_interest text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  if not exists (select 1 from public.workers where profile_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'not_a_worker');
  end if;
  select * into v_cur from public.privacy_consent_purposes
    where purpose = 'employer_data_disclosure';
  if v_cur is null
    or v_cur.current_version is distinct from p_version
    or v_cur.current_text_hash is distinct from p_hash
  then
    return jsonb_build_object('ok', false, 'error', 'stale_consent_version');
  end if;
  if p_locale not in ('lt', 'en', 'ru', 'nl', 'de', 'pl') then
    return jsonb_build_object('ok', false, 'error', 'unsupported_locale');
  end if;
  if coalesce(char_length(btrim(p_source)), 0) not between 1 and 60 then
    return jsonb_build_object('ok', false, 'error', 'invalid_source');
  end if;
  if p_recipient_organization_id is null
    or not exists (select 1 from public.organizations o where o.id = p_recipient_organization_id)
  then
    return jsonb_build_object('ok', false, 'error', 'unknown_recipient_organization');
  end if;
  if p_context_type not in ('company_need', 'booking', 'service_request')
    or p_context_id is null
  then
    return jsonb_build_object('ok', false, 'error', 'invalid_context');
  end if;
  if p_context_type = 'company_need'
    and not exists (select 1 from public.customer_requests r where r.id = p_context_id)
  then
    return jsonb_build_object('ok', false, 'error', 'unknown_context');
  end if;
  if p_context_type = 'booking'
    and not exists (select 1 from public.booking_requests b where b.id = p_context_id)
  then
    return jsonb_build_object('ok', false, 'error', 'unknown_context');
  end if;
  if p_context_type = 'service_request'
    and not exists (select 1 from public.service_offering_requests s where s.id = p_context_id)
  then
    return jsonb_build_object('ok', false, 'error', 'unknown_context');
  end if;
  -- A need's contact details are not granted while the worker's own
  -- raised hand on that need is withdrawn (20261207120000).
  if p_context_type = 'company_need' then
    select lower(btrim(s.status)) into v_interest
      from public.demand_interest_signals s
      join public.workers w on w.id = s.worker_id
     where s.request_id = p_context_id
       and w.profile_id = v_uid
       for share of s;
    if v_interest = 'withdrawn' then
      return jsonb_build_object('ok', false, 'error', 'worker_unavailable');
    end if;
  end if;

  if p_selected_fields is null or jsonb_typeof(p_selected_fields) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'invalid_selected_fields');
  end if;
  select count(*) into v_count from jsonb_array_elements_text(p_selected_fields);
  if v_count < 1 or v_count > 8
    or v_count <> (select count(distinct t) from jsonb_array_elements_text(p_selected_fields) t)
  then
    return jsonb_build_object('ok', false, 'error', 'invalid_selected_fields');
  end if;
  for v_field in select t from jsonb_array_elements_text(p_selected_fields) t loop
    if v_field not in ('full_name', 'phone', 'email', 'cv_document',
                       'preferred_locations', 'availability_details', 'salary_expectation',
                       'external_profiles')
    then
      return jsonb_build_object('ok', false, 'error', 'field_not_allowed', 'field', v_field);
    end if;
  end loop;
  insert into public.privacy_consent_events
    (user_id, purpose, action, consent_text_version, consent_text_hash, locale, source,
     recipient_organization_id, context_type, context_id, selected_fields)
  values
    (v_uid, 'employer_data_disclosure', 'granted', p_version, p_hash, p_locale, p_source,
     p_recipient_organization_id, p_context_type, p_context_id, p_selected_fields)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'status', 'granted', 'consent_event_id', v_id);
end;
$function$
;
revoke all on function public.grant_employer_data_disclosure(text, text, text, text, uuid, text, uuid, jsonb) from public;
revoke all on function public.grant_employer_data_disclosure(text, text, text, text, uuid, text, uuid, jsonb) from anon;
grant execute on function public.grant_employer_data_disclosure(text, text, text, text, uuid, text, uuid, jsonb) to authenticated;

-- 3. The employer's ask. 20261210091000 body; whitelist and field count only.
CREATE OR REPLACE FUNCTION public.propose_contact_disclosure_request_v1(p_request_id uuid, p_worker_id uuid, p_organization_id uuid, p_requested_fields jsonb, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid        uuid := auth.uid();
  v_field      text;
  v_count      int;
  v_open       int;
  v_day        int;
  v_live       public.contact_disclosure_requests%rowtype;
  v_id         uuid;
  v_interest   text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- Caller must OWN the demand this ask is scoped to.
  if not exists (select 1 from public.customer_requests cr
                  where cr.id = p_request_id and cr.profile_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'not_your_demand');
  end if;

  -- Caller must own or manage the recipient organization it asks AS.
  if p_organization_id is null or not exists (
    select 1 from public.organizations o
     where o.id = p_organization_id
       and (o.owner_profile_id = v_uid or public.manages_organization(o.id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_your_organization');
  end if;

  -- The worker must exist AND be currently visible to the caller (fail
  -- closed — a hidden worker can never be probed through this ask).
  if not exists (select 1 from public.workers w where w.id = p_worker_id)
     or not public.can_view_worker(p_worker_id) then
    return jsonb_build_object('ok', false, 'error', 'worker_not_visible');
  end if;

  select lower(btrim(s.status)) into v_interest
    from public.demand_interest_signals s
   where s.request_id = p_request_id
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    return jsonb_build_object('ok', false, 'error', 'worker_unavailable');
  end if;

  -- Closed field whitelist (exactly the applied disclosure whitelist);
  -- non-empty, deduplicated, capped at 8.
  if p_requested_fields is null or jsonb_typeof(p_requested_fields) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'invalid_requested_fields');
  end if;
  select count(*) into v_count from jsonb_array_elements_text(p_requested_fields);
  if v_count < 1 or v_count > 8
    or v_count <> (select count(distinct t) from jsonb_array_elements_text(p_requested_fields) t)
  then
    return jsonb_build_object('ok', false, 'error', 'invalid_requested_fields');
  end if;
  for v_field in select t from jsonb_array_elements_text(p_requested_fields) t loop
    if v_field not in ('full_name', 'phone', 'email', 'cv_document',
                       'preferred_locations', 'availability_details', 'salary_expectation',
                       'external_profiles')
    then
      return jsonb_build_object('ok', false, 'error', 'field_not_allowed', 'field', v_field);
    end if;
  end loop;

  -- Free-text message bounded (shared contract: <= 500 chars).
  if p_note is not null and char_length(p_note) > 500 then
    return jsonb_build_object('ok', false, 'error', 'note_too_long');
  end if;

  -- IDEMPOTENCY (shared contract): a live 'created' ask for this exact
  -- (requester, demand, worker) returns the EXISTING row — never a second.
  select * into v_live from public.contact_disclosure_requests
   where owner_id = v_uid and request_id = p_request_id
     and worker_id = p_worker_id and status = 'created'
   for update;
  if v_live.id is not null then
    if v_live.expires_at > now() then
      return jsonb_build_object('ok', true, 'status', 'created',
        'request_id', v_live.id, 'deduplicated', true);
    end if;
    -- Lazily expire the stale live row so a fresh ask can be created.
    update public.contact_disclosure_requests
       set status = 'expired', updated_at = now()
     where id = v_live.id;
    perform public.contact_disclosure_log_change(
      v_live.id, v_uid, 'expired', 'created', 'expired',
      'expire_contact_disclosure_request_lazy_v1');
  end if;

  -- A previously ACCEPTED ask stays the answer — no re-ask spam.
  if exists (select 1 from public.contact_disclosure_requests
              where owner_id = v_uid and request_id = p_request_id
                and worker_id = p_worker_id and status = 'accepted') then
    return jsonb_build_object('ok', false, 'error', 'already_accepted');
  end if;

  -- Abuse caps (shared contract; the app layer enforces the same numbers):
  -- 10 open 'created' asks, 30 created in the rolling last 24 hours.
  select count(*) into v_open from public.contact_disclosure_requests
   where owner_id = v_uid and status = 'created' and expires_at > now();
  if v_open >= 10 then
    return jsonb_build_object('ok', false, 'error', 'limit_reached');
  end if;
  select count(*) into v_day from public.contact_disclosure_requests
   where owner_id = v_uid and created_at > now() - interval '24 hours';
  if v_day >= 30 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  insert into public.contact_disclosure_requests
      (owner_id, organization_id, request_id, worker_id, requested_fields, note)
    values (v_uid, p_organization_id, p_request_id, p_worker_id,
            p_requested_fields, nullif(trim(coalesce(p_note, '')), ''))
    returning id into v_id;

  perform public.contact_disclosure_log_change(
    v_id, v_uid, 'created', null, 'created',
    'propose_contact_disclosure_request_v1');

  return jsonb_build_object('ok', true, 'status', 'created', 'request_id', v_id);
end;
$function$
;
revoke all on function public.propose_contact_disclosure_request_v1(uuid, uuid, uuid, jsonb, text) from public;
revoke all on function public.propose_contact_disclosure_request_v1(uuid, uuid, uuid, jsonb, text) from anon;
grant execute on function public.propose_contact_disclosure_request_v1(uuid, uuid, uuid, jsonb, text) to authenticated;

-- 4. The admin delivery ledger can record all eight categories.
alter table public.personal_data_disclosures
  drop constraint if exists personal_data_disclosures_data_categories_check;
alter table public.personal_data_disclosures
  add constraint personal_data_disclosures_data_categories_check
  check (cardinality(data_categories) >= 1 and cardinality(data_categories) <= 8);

-- 5. Consent text v3 names the links. Pins EXACTLY consentTextHash() of EMPLOYER_DATA_DISCLOSURE_V1
--    in apps/web/lib/privacy/consent-definitions.ts.
update public.privacy_consent_purposes
   set current_version   = '2026-10-18.v3',
       current_text_hash = '20a9156662998bd93797e9dfae811ac8acfbfeabb84eb68ecf135eb29130eefa',
       updated_at        = now()
 where purpose = 'employer_data_disclosure'
   and current_version = '2026-07-11.v2';

-- 6. Internal: the one gate and the one ledger write of both employer reads.
--    The live grant the caller may read under, or null. Locks: the raised hand FOR SHARE (as the
--    grant does), then the worker's profile row, which every new consent event of that worker also
--    needs. So a withdrawal is seen here, or waits and stamps the row written below
--    (withdraw_employer_data_disclosure sets revoked_access_at), and two first reads run in turn.
create or replace function public.need_disclosure_grant_for_caller_v1(
  p_worker_id uuid,
  p_organization_id uuid,
  p_request_id uuid
)
returns public.privacy_consent_events
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_profile uuid;
  v_interest text;
  v_latest public.privacy_consent_events;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  -- The caller must act for the recipient organization named in the grant.
  if not exists (
    select 1 from public.organizations o
     where o.id = p_organization_id
       and (o.owner_profile_id = uid or public.manages_organization(o.id))
  ) then
    return null;
  end if;
  -- The rule of grant_employer_data_disclosure: a withdrawn hand refuses, no hand does not.
  select lower(btrim(s.status)) into v_interest
    from public.demand_interest_signals s
   where s.request_id = p_request_id
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    return null;
  end if;
  select p.id into v_profile
    from public.workers w
    join public.profiles p on p.id = w.profile_id
   where w.id = p_worker_id
     for update of p;
  -- Latest-wins, exactly like has_employer_data_disclosure: a later withdrawal closes access.
  select e.* into v_latest
    from public.privacy_consent_events e
   where e.user_id = v_profile
     and e.purpose = 'employer_data_disclosure'
     and e.recipient_organization_id = p_organization_id
     and e.context_type = 'company_need'
     and e.context_id = p_request_id
   order by e.created_at desc, e.seq desc
   limit 1;
  if v_latest.id is null
     or v_latest.action <> 'granted'
     or v_latest.consent_text_version is distinct from
        (select p.current_version from public.privacy_consent_purposes p
          where p.purpose = 'employer_data_disclosure')
  then
    return null;
  end if;
  return v_latest;
end;
$$;
revoke all on function public.need_disclosure_grant_for_caller_v1(uuid, uuid, uuid) from public, anon, authenticated;

--    Records the categories this grant has not delivered here before; nothing new, no row.
create or replace function public.record_need_disclosure_delivery_v1(
  p_grant public.privacy_consent_events,
  p_delivered text[]
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.personal_data_disclosures
    (worker_user_id, recipient_organization_id, context_type, context_id,
     consent_event_id, data_categories, disclosed_by, delivery_method)
  select (p_grant).user_id, (p_grant).recipient_organization_id, (p_grant).context_type,
         (p_grant).context_id, (p_grant).id, fresh.categories, auth.uid(), 'company_need_page'
    from (select array_agg(c order by c) as categories
            from unnest(p_delivered) c
           where c is not null
             and not exists (
               select 1 from public.personal_data_disclosures d
                where d.consent_event_id = (p_grant).id
                  and d.delivery_method = 'company_need_page'
                  and c = any (d.data_categories))) fresh
   where fresh.categories is not null
$$;
revoke all on function public.record_need_disclosure_delivery_v1(public.privacy_consent_events, text[]) from public, anon, authenticated;

-- 7. The only employer read of external profile links.
create or replace function public.list_disclosed_external_profiles_v1(
  p_worker_id uuid,
  p_organization_id uuid,
  p_request_id uuid
)
returns table (id uuid, platform text, url text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grant public.privacy_consent_events :=
    public.need_disclosure_grant_for_caller_v1(p_worker_id, p_organization_id, p_request_id);
begin
  return query
    select ep.id, ep.platform, ep.url
      from public.worker_external_profiles ep
     where v_grant.selected_fields ? 'external_profiles'
       and ep.worker_id = p_worker_id
       and ep.visibility = 'employers'
       and ep.disconnected_at is null
       -- Every writer (save, visibility, disconnect) stamps updated_at, so a link marked shareable or
       -- changed after the grant waits for the worker's next grant.
       and ep.updated_at <= v_grant.created_at
     order by ep.connected_at, ep.id;
  if found then
    perform public.record_need_disclosure_delivery_v1(v_grant, array['external_profiles']);
  end if;
end;
$$;
revoke all on function public.list_disclosed_external_profiles_v1(uuid, uuid, uuid) from public;
revoke all on function public.list_disclosed_external_profiles_v1(uuid, uuid, uuid) from anon;
grant execute on function public.list_disclosed_external_profiles_v1(uuid, uuid, uuid) to authenticated;

-- 8. The only employer read of the granted name, phone and e-mail.
create or replace function public.get_disclosed_contact_details_v1(
  p_worker_id uuid,
  p_organization_id uuid,
  p_request_id uuid
)
returns table (full_name text, phone text, email text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grant public.privacy_consent_events :=
    public.need_disclosure_grant_for_caller_v1(p_worker_id, p_organization_id, p_request_id);
begin
  -- Only the fields the worker granted; a value they never entered stays null and is not recorded.
  select case when v_grant.selected_fields ? 'full_name' then nullif(btrim(p.full_name), '') end,
         case when v_grant.selected_fields ? 'phone' then nullif(btrim(p.phone), '') end,
         case when v_grant.selected_fields ? 'email' then nullif(btrim(p.email), '') end
    into full_name, phone, email
    from public.profiles p
   where p.id = v_grant.user_id;
  if num_nonnulls(full_name, phone, email) = 0 then
    return;
  end if;
  perform public.record_need_disclosure_delivery_v1(v_grant, array[
    case when full_name is not null then 'full_name' end,
    case when phone is not null then 'phone' end,
    case when email is not null then 'email' end]);
  return next;
end;
$$;
revoke all on function public.get_disclosed_contact_details_v1(uuid, uuid, uuid) from public;
revoke all on function public.get_disclosed_contact_details_v1(uuid, uuid, uuid) from anon;
grant execute on function public.get_disclosed_contact_details_v1(uuid, uuid, uuid) to authenticated;

do $guard$
declare
  v_md5 text;
  v_fn text;
begin
  v_md5 := md5(pg_get_functiondef('public.grant_employer_data_disclosure(text,text,text,text,uuid,text,uuid,jsonb)'::regprocedure));
  if v_md5 is distinct from '2a7fcafc0632db7b5be71eb561d3a847' then
    raise exception 'grant_employer_data_disclosure did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  end if;
  v_md5 := md5(pg_get_functiondef('public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure));
  if v_md5 is distinct from '5f881995acd090a75c16488c3731db04' then
    raise exception 'propose_contact_disclosure_request_v1 did not reach the reviewed result; nothing is kept (md5 %)', v_md5;
  end if;
  if not exists (
    select 1 from public.privacy_consent_purposes
     where purpose = 'employer_data_disclosure'
       and current_version = '2026-10-18.v3'
       and current_text_hash = '20a9156662998bd93797e9dfae811ac8acfbfeabb84eb68ecf135eb29130eefa'
  ) then
    raise exception 'consent text v3 is not pinned; nothing is kept';
  end if;
  foreach v_fn in array array[
    'public.set_external_profile_visibility_v1(uuid,text)',
    'public.grant_employer_data_disclosure(text,text,text,text,uuid,text,uuid,jsonb)',
    'public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)',
    'public.list_disclosed_external_profiles_v1(uuid,uuid,uuid)',
    'public.get_disclosed_contact_details_v1(uuid,uuid,uuid)'
  ] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE') then
      raise exception '% is executable by anon; nothing is kept', v_fn;
    end if;
  end loop;
  foreach v_fn in array array[
    'public.need_disclosure_grant_for_caller_v1(uuid,uuid,uuid)',
    'public.record_need_disclosure_delivery_v1(public.privacy_consent_events,text[])'
  ] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE')
       or has_function_privilege('authenticated', v_fn, 'EXECUTE') then
      raise exception '% is internal but executable by an app role; nothing is kept', v_fn;
    end if;
  end loop;
end
$guard$;

commit;
