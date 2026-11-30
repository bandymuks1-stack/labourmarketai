-- 20261130210000_external_referral_link_and_reservation_v1
--
-- RED tier (needs-human-gate, same PR as the acceptance repair): one NEW
-- service_role-only read and one replaced service_role-only function (same
-- signature, same grants). No table, column, row, RLS policy or other function
-- changes. NOT applied — production apply needs the owner's approval naming
-- the PR.
--
-- WHY (task 2026-11-30, P4 + P6.3):
--   P4  The automatic delivery retry re-sends the SAME link (the token is
--       derived per partner lead in lib/invitations/referral-invite-token.ts).
--       To re-derive it, the retry needs the row's partner source, lead id and
--       current token hash; `invitation_delivery_retry_candidates_v1` returns
--       none of them, and service_role holds no SELECT on `invitations`.
--       -> `invitation_delivery_retry_candidates_v2()`: v1's rows, filters and
--          order unchanged, plus external_source_slug, external_reference and
--          token_hash. v1 stays as it is (the app falls back to it).
--   P6.3 Intake reserves a send (`reserve_external_referral_send_v1`) before
--       mailing. A synthetic QA address is never mailed by design, and its
--       reservation was never released: `mark_external_referral_delivery_v1`
--       knew only 'sent' / 'delivery_failed'.
--       -> it also takes 'not_sent': clears `delivery_reserved_at` and leaves
--          delivery_status and last_sent_at untouched. 'sent' and
--          'delivery_failed' behave exactly as before.
--
-- PRIVILEGES: both functions SECURITY DEFINER, search_path = public, pg_temp,
-- EXECUTE revoked from public, anon, authenticated and granted to service_role
-- only. No role gains or loses anything else.
--
-- ROLLBACK: supabase/rollbacks/20261130210000_external_referral_link_and_reservation_v1.down.sql
--   (drops v2, restores mark_external_referral_delivery_v1 verbatim).

begin;

create or replace function public.invitation_delivery_retry_candidates_v2()
returns table (
  id                     uuid,
  invited_email          text,
  locale                 text,
  delivery_attempts      integer,
  next_delivery_retry_at timestamptz,
  expires_at             timestamptz,
  external_source_slug   text,
  external_reference     text,
  token_hash             text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select i.id, i.invited_email, i.locale, i.delivery_attempts, i.next_delivery_retry_at, i.expires_at,
         i.external_source_slug, i.external_reference, i.token_hash
    from public.invitations i
   where i.external_source_slug is not null
     and i.status = 'pending'
     and i.delivery_status = 'delivery_failed'
     and i.delivery_failure_class = 'TEMPORARY'
     and i.delivery_dead_lettered_at is null
     and i.delivery_bounced_at is null
     and i.next_delivery_retry_at is not null
     and i.next_delivery_retry_at <= now()
     and i.delivery_reserved_at is null
     and i.first_opened_at is null
     and coalesce((i.consent_record ->> 'given')::boolean, false)
     and (i.expires_at is null or i.expires_at > now())
     and nullif(trim(i.invited_email), '') is not null
     and not exists (select 1 from auth.users u
                      where lower(u.email) = lower(trim(i.invited_email)))
     and not exists (select 1 from public.invitations o
                      where o.external_source_slug is not null
                        and o.id <> i.id
                        and lower(trim(o.invited_email)) = lower(trim(i.invited_email))
                        and (o.delivery_status = 'sent' or o.delivery_reserved_at is not null))
   order by i.next_delivery_retry_at;
$$;

revoke all on function public.invitation_delivery_retry_candidates_v2()
  from public, anon, authenticated;
grant execute on function public.invitation_delivery_retry_candidates_v2()
  to service_role;

create or replace function public.mark_external_referral_delivery_v1(
  p_invitation_id uuid,
  p_outcome       text
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_outcome not in ('sent','delivery_failed','not_sent') then
    return 'invalid_outcome';
  end if;
  if p_outcome = 'not_sent' then
    -- Nothing was sent (a synthetic QA address): release the reservation only.
    update public.invitations
       set delivery_reserved_at = null
     where id = p_invitation_id and external_source_slug is not null;
  else
    update public.invitations
       set delivery_status      = p_outcome,
           last_sent_at         = case when p_outcome = 'sent' then now() else last_sent_at end,
           delivery_reserved_at = null
     where id = p_invitation_id and external_source_slug is not null;
  end if;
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
