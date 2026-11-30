-- Rollback for 20261130210000_external_referral_link_and_reservation_v1
-- Drops the new read (nothing depends on it; the app falls back to v1) and
-- restores mark_external_referral_delivery_v1 verbatim as it is in production
-- before this migration (body read 2026-11-30). Same grants.
-- Apply via Supabase MCP apply_migration.

begin;

drop function if exists public.invitation_delivery_retry_candidates_v2();

create or replace function public.mark_external_referral_delivery_v1(
  p_invitation_id uuid,
  p_outcome       text
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_outcome not in ('sent','delivery_failed') then
    return 'invalid_outcome';
  end if;
  update public.invitations
     set delivery_status      = p_outcome,
         last_sent_at         = case when p_outcome = 'sent' then now() else last_sent_at end,
         delivery_reserved_at = null
   where id = p_invitation_id and external_source_slug is not null;
  if not found then
    return 'not_found';
  end if;
  return 'ok';
end $$;

revoke all on function public.mark_external_referral_delivery_v1(uuid, text)
  from public, anon, authenticated;
grant execute on function public.mark_external_referral_delivery_v1(uuid, text)
  to service_role;

commit;
