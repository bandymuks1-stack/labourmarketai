-- @human-gate-approved
-- RISK ACKNOWLEDGEMENT, NOT AN APPROVAL. RED (billing): draft PR +
-- needs-human-gate; the owner approves the exact head, then it is applied ONLY
-- via Supabase MCP apply_migration. Never `db push`.
-- ============================================================================
-- 20261221230000_live_payments_owner_switch_v1
--
-- THE GAP: the live checkout opens only while lmc_settings.live_payments_enabled
-- is true (OI-63, PR #2441). 20260720190000 made that flag owner_only: the shared
-- setter lmc_set_flag_v1 refuses every caller and the update trigger raises on
-- enabling. It says itself that no owner mechanism exists yet. So the owner
-- could not switch live payments on at all.
--
-- WHAT CHANGES
--   1. live_payments_owner_switch_v1(on/off, admin profile id, reason) - NEW.
--      SECURITY INVOKER. EXECUTE for nobody but the function owner (the
--      database owner role): revoked from public, anon, authenticated and
--      service_role. So it runs from the Supabase SQL editor and never from the
--      app or its API. It records who and why in audit_logs
--      (live_payments_switched), next to the lmc_flag_changed row the existing
--      audit trigger writes. A call that changes nothing returns 'unchanged' and
--      records nothing.
--   2. lmc_settings_update_guard - the owner_only refusal gets ONE exception:
--      live_payments_enabled inside a transaction that function marked.
--
-- WHAT DOES NOT CHANGE: lmc_flag_policy_v1 (live_payments_enabled stays
-- owner_only), lmc_set_flag_v1 (refuses it exactly as before),
-- stripe_lmc_topups_enabled and every other flag, grants on lmc_settings, RLS.
-- THIS FILE DOES NOT SWITCH ANYTHING ON.
--
-- DRIFT: refuses unless the live lmc_settings_update_guard body is the one in
-- 20260720190000 (md5 of prosrc 32dff3c3da1741ed4c51f6f183b9df59).
--
-- ROLLBACK: supabase/rollbacks/20261221230000_live_payments_owner_switch_v1.down.sql (refuses while the
-- flag is on: switch it off first).
-- ============================================================================

begin;
set local lock_timeout = '5s';

do $$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5
    from pg_proc p
   where p.oid = to_regprocedure('public.lmc_settings_update_guard()');
  if v_md5 is distinct from '32dff3c3da1741ed4c51f6f183b9df59' then
    raise exception 'lmc_settings_update_guard differs from 20260720190000 (md5 %): review before replacing it', coalesce(v_md5, 'missing');
  end if;
  if public.lmc_flag_policy_v1('live_payments_enabled') is distinct from 'owner_only' then
    raise exception 'live_payments_enabled is not owner_only: review before applying';
  end if;
end $$;

create or replace function public.lmc_settings_update_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.enabled is distinct from old.enabled then
    -- Defense-in-depth policy belt (rev35, Codex P1): even a table-owner /
    -- superuser-context UPDATE cannot ENABLE an owner_only flag or change a
    -- system_locked flag — the policy holds on every write path, not only
    -- inside lmc_set_flag_v1. (A true→false emergency disable of an
    -- owner_only flag stays possible at this layer; the shared setter still
    -- refuses it.)
    -- THE ONE OWNER MECHANISM: live_payments_owner_switch_v1 marks its own
    -- transaction for its own UPDATE. No other key and no other path passes.
    if public.lmc_flag_policy_v1(new.key) = 'owner_only' and new.enabled
       and not (new.key = 'live_payments_enabled'
                and coalesce(current_setting('labourmarket.live_payments_owner_switch', true), '')
                    = pg_current_xact_id()::text) then
      raise exception 'lmc_owner_only_flag: % may only be activated by the owner mechanism — no shared write path can enable it',
        new.key using errcode = '42501';
    end if;
    if public.lmc_flag_policy_v1(new.key) = 'system_locked' then
      raise exception 'lmc_system_locked_flag: % is not changeable through any setter',
        new.key using errcode = '42501';
    end if;
    if new.updated_by is null then
      raise exception 'lmc_flag_actor_required: flag changes must record updated_by'
        using errcode = '22023';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create or replace function public.live_payments_owner_switch_v1(
  p_enabled boolean,
  p_actor_profile_id uuid,
  p_reason text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_was boolean;
begin
  -- Every API request arrives as "authenticator". The grants already refuse
  -- it; this also refuses a future SECURITY DEFINER function that would call
  -- this one on behalf of an API request.
  if session_user = 'authenticator' then
    raise exception 'live_payments_owner_only: run this as the database owner'
      using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'live_payments_invalid_value' using errcode = '22023';
  end if;
  if char_length(v_reason) not between 10 and 500 then
    raise exception 'live_payments_reason_required: 10 to 500 characters'
      using errcode = '22023';
  end if;
  -- The same dual-signal admin check as lmc_set_flag_v1: the recorded person
  -- must be a real platform admin.
  if p_actor_profile_id is null or not (
    exists (select 1 from public.profiles p
             where p.id = p_actor_profile_id and p.active_role = 'admin')
    or exists (select 1 from public.profile_roles r
                where r.profile_id = p_actor_profile_id and r.role = 'admin')
  ) then
    raise exception 'live_payments_actor_not_admin' using errcode = '42501';
  end if;

  select s.enabled into v_was
    from public.lmc_settings s
   where s.key = 'live_payments_enabled'
   for update;
  if not found then
    raise exception 'live_payments_flag_missing' using errcode = 'P0002';
  end if;
  if v_was = p_enabled then
    return 'unchanged';
  end if;

  perform pg_catalog.set_config('labourmarket.live_payments_owner_switch',
                                pg_catalog.pg_current_xact_id()::text, true);
  -- The existing audit trigger writes its lmc_flag_changed row here.
  update public.lmc_settings
     set enabled = p_enabled, updated_by = p_actor_profile_id
   where key = 'live_payments_enabled';
  perform pg_catalog.set_config('labourmarket.live_payments_owner_switch', '', true);

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (p_actor_profile_id, 'live_payments_switched', 'lmc_settings', null,
          jsonb_build_object('key', 'live_payments_enabled',
                             'from', v_was, 'to', p_enabled,
                             'reason', v_reason,
                             'actor_profile_id', p_actor_profile_id,
                             'database_role', session_user));
  return case when p_enabled then 'on' else 'off' end;
end;
$$;

revoke all on function public.live_payments_owner_switch_v1(boolean, uuid, text)
  from public, anon, authenticated, service_role;

comment on function public.live_payments_owner_switch_v1(boolean, uuid, text) is
  'OI-63: the owner switches live payments on or off. Database owner role only; records who and why in audit_logs.';

commit;
