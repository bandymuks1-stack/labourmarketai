-- Rollback for 20261201090000_referral_declared_context_to_profile_v1.sql
-- Removes the person's own referral read and the "applied" stamp. No data is
-- removed: profile rows a person confirmed while it was live stay theirs, and
-- an `applied_at` already stamped inside a context_review entry stays as an
-- inert key (the decision itself is unchanged).

begin;

drop function if exists public.mark_referral_context_applied_v1(uuid, text);
drop function if exists public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer);

commit;
