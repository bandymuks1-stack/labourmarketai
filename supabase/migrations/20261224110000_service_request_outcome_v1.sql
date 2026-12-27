-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (one SECURITY DEFINER function with its grant, new columns on a
-- two-party table, two rows of the erasure register). It is NOT the owner's
-- approval: needs-human-gate; the owner approves the exact head. Apply ONLY via
-- Supabase MCP `apply_migration` after that approval; never `db push`.
-- ════════════════════════════════════════════════════════════════════════
-- 20261224110000 — WHAT HAPPENS TO AN ACCEPTED SERVICE REQUEST (FN-6.23)
--
-- WHAT. After the provider accepted, each side can
--   cancel          the order: once, by one side, with an optional reason;
--   complete        mark the work as done: each side for itself;
--   report_problem  say in words what is wrong: each side once.
-- Whoever marked the work as done can no longer cancel. When one side marked
-- it and the other cancelled, both statements stay. After a cancellation
-- nobody marks the work as done. A problem can be reported at any point after
-- the acceptance: before, or after, the work was marked or the order cancelled.
-- Both sides read all of it; nobody's verdict closes a reported problem.
-- No money is involved.
--
-- `status` STAYS 'accepted'. The experience records (concluded_service_request)
-- and the conversation of an accepted request check exactly that value, and a
-- cancelled or disputed order needs both.
--
-- WHY COLUMNS HERE. The order IS this row: one request, two sides, one policy.
-- Each side's words have their own column, because the erasure register removes
-- text per person column: with one shared reason column the erasure of one side
-- would remove the other side's words or leave its own.
--
-- WHO SEES IT AND WHO ACTS. The select policy (buyer, provider, administrator)
-- and the select grant are unchanged and cover the new columns. Only the two
-- sides may call the function with effect; a stranger who guesses an id gets
-- the same answer as for an id that does not exist.
--
-- REFUSALS are answered as a word, not raised. The one raised code is 42501
-- (no signed-in person); PostgREST does not repeat it.
--
-- ERASURE. The new words go with their author, and so do the two older texts
-- of this row (message, response_note), which no rule removed until now. Two
-- rules of the table now leave the erased person out: "nobody is both sides"
-- and "one open request per buyer and offering". Erased people share one id
-- (privacy_erasure_sentinel_profile_id), so a second erasure met these rules
-- and stopped. Not changed here: erasing a provider deletes their offering and
-- with it every request on it.
--
-- NOT TOUCHED. No policy, no existing function, trigger or row.
--
-- @plan-cache-proof: n/a — the one lookup is by primary key
--
-- PROOF. scripts/db-proof/service-request-outcome-v1.sh (the whole migration
-- chain on a throwaway local PostgreSQL). DOWN:
-- supabase/rollbacks/20261224110000_service_request_outcome_v1.down.sql
-- (refuses while an outcome is recorded).
-- ════════════════════════════════════════════════════════════════════════

begin;

-- The erased person's id is written out: a rule of the table must not need a
-- function the caller may not run.
alter table public.service_offering_requests
  drop constraint service_offering_requests_not_self,
  add constraint service_offering_requests_not_self check (
    buyer_id <> provider_id or buyer_id = '00000000-0000-4000-a000-00000000e5a0'::uuid);
drop index public.service_offering_requests_one_open_idx;
create unique index service_offering_requests_one_open_idx
  on public.service_offering_requests (offering_id, buyer_id)
  where status = 'sent' and buyer_id <> '00000000-0000-4000-a000-00000000e5a0'::uuid;

alter table public.service_offering_requests
  add column cancelled_at           timestamptz,
  add column cancelled_by           text check (cancelled_by in ('buyer', 'provider')),
  add column buyer_cancel_reason    text check (char_length(buyer_cancel_reason) <= 2000),
  add column provider_cancel_reason text check (char_length(provider_cancel_reason) <= 2000),
  add column buyer_completed_at     timestamptz,
  add column provider_completed_at  timestamptz,
  add column buyer_problem_at       timestamptz,
  add column buyer_problem          text check (char_length(buyer_problem) <= 2000),
  add column provider_problem_at    timestamptz,
  add column provider_problem       text check (char_length(provider_problem) <= 2000),
  add constraint service_offering_requests_cancel_coherent check (
    (cancelled_at is null) = (cancelled_by is null)),
  add constraint service_offering_requests_outcome_needs_accepted check (
    status = 'accepted'
    or num_nonnulls(cancelled_at, buyer_completed_at, provider_completed_at, buyer_problem_at, provider_problem_at) = 0);

-- Either side of an accepted request. The row is locked first, so of two
-- actions at once the second sees what the first one did. Answers 'ok' or the
-- reason. p_reason is kept for 'cancel' and 'report_problem' only.
create function public.record_service_request_outcome_v1(
  p_id uuid,
  p_action text,
  p_reason text default null
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.service_offering_requests%rowtype;
  v_side text;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 2000), '');
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;

  select * into v_row from public.service_offering_requests where id = p_id for update;
  -- The table keeps the two apart: nobody who can sign in is both sides.
  v_side := case v_uid when v_row.buyer_id then 'buyer' when v_row.provider_id then 'provider' end;
  if v_side is null then return 'not_found'; end if;
  if v_row.status <> 'accepted' then return 'not_accepted'; end if;

  if p_action = 'cancel' then
    if v_row.cancelled_at is not null then return 'already_cancelled'; end if;
    if (case v_side when 'buyer' then v_row.buyer_completed_at else v_row.provider_completed_at end) is not null then
      return 'already_completed';
    end if;
    update public.service_offering_requests
       set cancelled_at = now(), cancelled_by = v_side,
           buyer_cancel_reason    = case v_side when 'buyer' then v_reason end,
           provider_cancel_reason = case v_side when 'provider' then v_reason end,
           updated_at = now()
     where id = p_id;

  elsif p_action = 'complete' then
    if v_row.cancelled_at is not null then return 'already_cancelled'; end if;
    -- A repeated press changes nothing.
    if (case v_side when 'buyer' then v_row.buyer_completed_at else v_row.provider_completed_at end) is not null then
      return 'ok';
    end if;
    update public.service_offering_requests
       set buyer_completed_at    = case v_side when 'buyer' then now() else buyer_completed_at end,
           provider_completed_at = case v_side when 'provider' then now() else provider_completed_at end,
           updated_at = now()
     where id = p_id;

  elsif p_action = 'report_problem' then
    if v_reason is null then return 'reason_required'; end if;
    if (case v_side when 'buyer' then v_row.buyer_problem_at else v_row.provider_problem_at end) is not null then
      return 'already_reported';
    end if;
    update public.service_offering_requests
       set buyer_problem_at    = case v_side when 'buyer' then now() else buyer_problem_at end,
           buyer_problem       = case v_side when 'buyer' then v_reason else buyer_problem end,
           provider_problem_at = case v_side when 'provider' then now() else provider_problem_at end,
           provider_problem    = case v_side when 'provider' then v_reason else provider_problem end,
           updated_at = now()
     where id = p_id;

  else
    return 'bad_action';
  end if;
  return 'ok';
end;
$$;

revoke all on function public.record_service_request_outcome_v1(uuid, text, text) from public;
revoke all on function public.record_service_request_outcome_v1(uuid, text, text) from anon;
grant execute on function public.record_service_request_outcome_v1(uuid, text, text) to authenticated;

-- Account erasure: the treatment stays sever_sentinel; the words go with the
-- person who wrote them.
update public.privacy_erasure_registry_v3
   set scrub_columns = case column_name
         when 'buyer_id' then array['message', 'buyer_cancel_reason', 'buyer_problem']
         else array['response_note', 'provider_cancel_reason', 'provider_problem'] end,
       updated_at = now()
 where schema_name = 'public' and table_name = 'service_offering_requests'
   and column_name in ('buyer_id', 'provider_id');

commit;
