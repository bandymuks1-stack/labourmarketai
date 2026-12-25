-- Rollback of 20261221230000_live_payments_owner_switch_v1.
-- Restores lmc_settings_update_guard exactly as 20260720190000 wrote it and drops
-- the switch. Refuses while live payments are on: switch them off first
-- (select public.live_payments_owner_switch_v1(false, <admin profile id>, <reason>)).
-- Audit rows stay.
begin;
set local lock_timeout = '5s';

do $$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5
    from pg_proc p
   where p.oid = to_regprocedure('public.lmc_settings_update_guard()');
  if v_md5 is distinct from 'e6335befaef680138c27f0e3862e711b' then
    raise exception 'lmc_settings_update_guard is not the version this rollback replaces (md5 %)', coalesce(v_md5, 'missing');
  end if;
  if exists (select 1 from public.lmc_settings
              where key = 'live_payments_enabled' and enabled) then
    raise exception 'ROLLBACK REFUSED: live payments are on; switch them off first';
  end if;
end $$;

drop function if exists public.live_payments_owner_switch_v1(boolean, uuid, text);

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
    -- refuses it, so disabling would require the future owner mechanism or
    -- a reviewed migration.)
    if public.lmc_flag_policy_v1(new.key) = 'owner_only' and new.enabled then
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

commit;
