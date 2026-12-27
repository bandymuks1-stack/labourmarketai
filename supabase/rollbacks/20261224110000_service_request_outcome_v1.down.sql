-- ROLLBACK for 20261224110000_service_request_outcome_v1.
-- Refuses while any cancellation, completion mark or problem is recorded: they
-- are the two sides' own statements and exist nowhere else. The table is locked
-- first, so nothing is recorded between the check and the drop.
-- KEPT on purpose: the erasure of `message` and `response_note` with their
-- author, and the two table rules that leave the erased person out. They only
-- serve erasure; undoing them could leave an erased person's words or stop an
-- erasure (and the older rules may no longer fit rows erased meanwhile).

begin;

lock table public.service_offering_requests in access exclusive mode;

do $$
begin
  if exists (
    select 1 from public.service_offering_requests
     where num_nonnulls(cancelled_at, buyer_completed_at, provider_completed_at, buyer_problem_at, provider_problem_at) > 0
  ) then
    raise exception 'rollback refused: service_offering_requests holds recorded outcomes';
  end if;
end $$;

update public.privacy_erasure_registry_v3
   set scrub_columns = case column_name when 'buyer_id' then array['message'] else array['response_note'] end,
       updated_at = now()
 where schema_name = 'public' and table_name = 'service_offering_requests'
   and column_name in ('buyer_id', 'provider_id');

drop function if exists public.record_service_request_outcome_v1(uuid, text, text);

alter table public.service_offering_requests
  drop constraint if exists service_offering_requests_outcome_needs_accepted,
  drop constraint if exists service_offering_requests_cancel_coherent,
  drop column if exists cancelled_at,
  drop column if exists cancelled_by,
  drop column if exists buyer_cancel_reason,
  drop column if exists provider_cancel_reason,
  drop column if exists buyer_completed_at,
  drop column if exists provider_completed_at,
  drop column if exists buyer_problem_at,
  drop column if exists buyer_problem,
  drop column if exists provider_problem_at,
  drop column if exists provider_problem;

commit;
