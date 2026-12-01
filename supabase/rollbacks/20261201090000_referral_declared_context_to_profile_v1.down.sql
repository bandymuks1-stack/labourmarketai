-- Rollback for 20261201090000_referral_declared_context_to_profile_v1.sql
-- Removes the person's own referral read. No data is involved: the function
-- only reads. Profile rows a person confirmed while it was live stay theirs.

begin;

drop function if exists public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer);

commit;
