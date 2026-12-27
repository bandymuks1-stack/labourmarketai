-- @human-gate-approved
-- RISK ACKNOWLEDGEMENT, NOT AN APPROVAL. RED (billing): draft PR +
-- needs-human-gate; the owner approves the exact head, then it is applied ONLY
-- via Supabase MCP apply_migration. Never `db push`.
-- ============================================================================
-- 20261221231000_organization_invoice_plan_v1
--
-- A company may pay by invoice instead of by card. The admin grant
-- (lib/admin/billing-actions.ts) wrote a row for a PERSON in TEST mode, so it
-- never reached the company. This function writes the plan for the ORGANIZATION,
-- in LIVE mode, with an end date, into the SAME billing_subscriptions row shape
-- (manual_<uuid>) the entitlement lookup already reads. No new table.
--
-- WHY A FUNCTION: service_role has no INSERT on audit_logs (append-only, written
-- by the database). The plan and its audit row (who, which invoice, until when)
-- are therefore one transaction: no plan without its record.
--
-- set_organization_invoice_plan_v1(organization, plan, until, invoice, admin)
--   p_until in the future : grant or extend. Returns 'granted'.
--   p_until NULL          : end the grant now. Returns 'ended' or 'nothing_to_end'.
--   * One invoice plan per organization: another plan's grant ends when a new
--     one is given.
--   * Refuses while the organization has a card subscription that is not over
--     (organization_has_subscription): that plan wins in the lookup, and the
--     company would pay twice. 'none' counts too: a paid checkout whose
--     subscription event has not arrived yet.
--   * Refuses while a LIVE card checkout of the organization is unresolved
--     (organization_has_open_checkout): its page can still be paid, or was paid
--     and Stripe's event is on the way. 'open' ends by Stripe's completed /
--     expired answer; 'superseded' is an operation replaced without that answer.
--     Without one, both stop counting three days after the window closed
--     (Stripe's retry period).
--   * The plan slot (organization, plan, provider) may be held by an ended card
--     subscription, a TEST row or the retired pilot pass. That row stays as
--     history under the key the app already uses (retiredPlanKey in
--     subscription-store.ts); nothing is deleted.
--
-- SECURITY DEFINER with an empty search_path (it writes audit_logs). EXECUTE for
-- service_role only; the server action proves the platform admin from the
-- session, and the function checks the recorded admin again.
-- No RLS or table change.
--
-- ROLLBACK: supabase/rollbacks/20261221231000_organization_invoice_plan_v1.down.sql
-- ============================================================================

begin;
set local lock_timeout = '5s';

create or replace function public.set_organization_invoice_plan_v1(
  p_organization_id uuid,
  p_plan_key text,
  p_until timestamptz,
  p_invoice_reference text,
  p_actor_profile_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_invoice text := btrim(coalesce(p_invoice_reference, ''));
  v_owner uuid;
  v_slot public.billing_subscriptions%rowtype;
  v_ended integer;
begin
  if p_actor_profile_id is null or not (
    exists (select 1 from public.profiles p
             where p.id = p_actor_profile_id and p.active_role = 'admin')
    or exists (select 1 from public.profile_roles r
                where r.profile_id = p_actor_profile_id and r.role = 'admin')
  ) then
    raise exception 'actor_not_admin' using errcode = '42501';
  end if;
  if p_plan_key is null
     or p_plan_key not in ('company_pilot', 'company_business', 'company_premium') then
    raise exception 'invalid_plan' using errcode = '22023';
  end if;

  -- One decision at a time per organization.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('billing_invoice_plan:' || p_organization_id::text, 0));

  if p_until is null then
    update public.billing_subscriptions s
       set status = 'cancelled', updated_at = now()
     where s.organization_id = p_organization_id
       and s.plan_key = p_plan_key
       and s.test_mode = false
       and s.provider_subscription_id like 'manual\_%'
       and s.status = 'active';
    get diagnostics v_ended = row_count;
    if v_ended = 0 then
      return 'nothing_to_end';
    end if;
    insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
    values (p_actor_profile_id, 'organization_invoice_plan_ended', 'organization', p_organization_id,
            jsonb_build_object('plan_key', p_plan_key,
                               'invoice_reference', nullif(v_invoice, ''),
                               'actor_profile_id', p_actor_profile_id));
    return 'ended';
  end if;

  if p_until <= now() or p_until > now() + interval '3 years' then
    raise exception 'invalid_until' using errcode = '22023';
  end if;
  if char_length(v_invoice) not between 1 and 64 then
    raise exception 'invoice_reference_required' using errcode = '22023';
  end if;

  select coalesce(o.owner_profile_id,
                  (select m.profile_id from public.company_memberships m
                    where m.organization_id = o.id and m.role = 'owner' and m.status = 'active'
                    order by m.created_at, m.profile_id limit 1))
    into v_owner
    from public.organizations o
   where o.id = p_organization_id and o.archived_at is null;
  if not found then
    raise exception 'organization_not_found' using errcode = 'P0002';
  end if;
  if v_owner is null then
    raise exception 'organization_has_no_owner' using errcode = '22023';
  end if;

  -- No card checkout may start between this check and the commit. A checkout
  -- waiting here is recorded after the plan, and the route then reads the plan
  -- before it asks Stripe for a payment page. Read BEFORE the subscriptions: the
  -- webhook writes the subscription first and completes the operation second, so
  -- a checkout that is no longer unresolved here has its subscription below.
  lock table public.billing_checkout_operations in share mode;
  if exists (select 1 from public.billing_checkout_operations c
              where c.scope_key = 'organization:' || p_organization_id::text
                and c.test_mode = false
                and c.status in ('open', 'superseded')
                and c.expires_at > now() - interval '3 days') then
    raise exception 'organization_has_open_checkout' using errcode = '22023';
  end if;

  if exists (select 1 from public.billing_subscriptions s
              where s.organization_id = p_organization_id
                and s.test_mode = false
                and s.provider_subscription_id like 'sub\_%'
                and s.status not in ('cancelled', 'expired')) then
    raise exception 'organization_has_subscription' using errcode = '22023';
  end if;

  update public.billing_subscriptions s
     set status = 'cancelled', updated_at = now()
   where s.organization_id = p_organization_id
     and s.plan_key <> p_plan_key
     and s.test_mode = false
     and s.provider_subscription_id like 'manual\_%'
     and s.status = 'active';

  select * into v_slot
    from public.billing_subscriptions s
   where s.organization_id = p_organization_id
     and s.plan_key = p_plan_key
     and s.provider = 'stripe'
   for update;

  if found and v_slot.provider_subscription_id like 'manual\_%' then
    update public.billing_subscriptions s
       set owner_id = v_owner,
           status = 'active',
           test_mode = false,
           current_period_start = case when v_slot.status = 'active' and not v_slot.test_mode
                                       then coalesce(v_slot.current_period_start, now())
                                       else now() end,
           current_period_end = p_until,
           cancel_at_period_end = true,
           updated_at = now()
     where s.id = v_slot.id;
  else
    if found then
      update public.billing_subscriptions s
         set plan_key = 'retired:' || left(p_plan_key, 19) || ':' || v_slot.id::text,
             status = case when v_slot.status in ('cancelled', 'expired')
                           then v_slot.status else 'expired' end
       where s.id = v_slot.id;
    end if;
    insert into public.billing_subscriptions
      (owner_id, organization_id, plan_key, provider, provider_subscription_id, status,
       current_period_start, current_period_end, cancel_at_period_end, test_mode)
    values
      (v_owner, p_organization_id, p_plan_key, 'stripe', 'manual_' || gen_random_uuid()::text,
       'active', now(), p_until, true, false);
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (p_actor_profile_id, 'organization_invoice_plan_granted', 'organization', p_organization_id,
          jsonb_build_object('plan_key', p_plan_key,
                             'valid_until', p_until,
                             'invoice_reference', v_invoice,
                             'actor_profile_id', p_actor_profile_id));
  return 'granted';
end;
$$;

revoke all on function public.set_organization_invoice_plan_v1(uuid, text, timestamptz, text, uuid)
  from public, anon, authenticated;
grant execute on function public.set_organization_invoice_plan_v1(uuid, text, timestamptz, text, uuid)
  to service_role;

comment on function public.set_organization_invoice_plan_v1(uuid, text, timestamptz, text, uuid) is
  'Plan for an organization that pays by invoice: grant until a date, or end (p_until NULL). Audited; service_role only.';

commit;
