-- @human-gate-approved  (acknowledgement only: RED class — new tables, SECURITY DEFINER functions, REVOKE/GRANT, function-body DML; draft + needs-human-gate, OWNER APPLIES — NOT applied by the agent)
-- The marker above is the human-gate ACKNOWLEDGEMENT, not an approval. NO OWNER APPROVAL OF THIS SQL
-- EXISTS YET. Draft PR #3353 + needs-human-gate. NOT applied. Apply only via Supabase MCP apply_migration,
-- AFTER 20261210110000_worker_forbids_agency_proposals_v1 and 20261210120000_agency_placement_terms_v1 (this file replaces its respond_agency_candidate_offer_v2).
-- ============================================================================
-- 20261210121000_agency_partnerships_commissions_v1
--
-- SAFETY CLASS: RED (new tables, SECURITY DEFINER functions, grants, a commercial split recorded
-- between two agencies).
-- Rollback: supabase/rollbacks/20261210121000_agency_partnerships_commissions_v1.down.sql
--
-- REGISTER 4.30 (owner decision 2026-11-18): AGENCY COMMISSIONS AND AGENCY-TO-AGENCY COOPERATION.
-- General for every staffing agency; no agency, amount, share or text is named here.
--
-- THE CHAIN STAYS THE EXISTING ONE. A client shares its own need with ITS agency (the LEAD) over
-- agency_client_connections → agency_client_request_shares. The client reviews candidates on its own
-- scouting page and decides with respond_agency_candidate_offer_v2; the booking, the worker's accept
-- and the engagement are unchanged. This migration adds one step in the middle:
--
-- 1. agency_partnerships. The lead agency invites another agency by e-mail (the same pattern as a
--    client connection) and states the PARTNER'S SHARE of the lead's placement fee, in percent. The
--    invited agency's owner accepts it for one of the agencies they govern, or declines. Either side
--    may end it. The share is fixed on the row: a different share is a new partnership, never an
--    edit, so the share a placement was made under stays readable.
--
-- 2. agency_partner_request_shares. While a partnership is active, the lead may pass ONE of the
--    client needs shared with it to the partner. The partner reads only that need's role, country and
--    status — never its title (it may name the client) and never the client's identity. Revoking it,
--    ending the partnership, or the client unsharing / ending its connection stops it, and open
--    offers made through it are withdrawn.
--
-- 3. THE LEAD REVIEWS, THEN PRESENTS (owner decision 2026-11-20; decision 0033 variant A).
--    propose_partner_candidate_v1: the partner proposes a worker from ITS OWN active roster on a
--    need passed to it. The proposal (agency_partner_candidate_proposals) is read by the lead and the
--    partner only; the client cannot read it and no offer exists yet, so no client reader shows it.
--    forward_partner_candidate_v1: the LEAD reviews it and forwards it. Only then is an ordinary
--    agency_candidate_offers row written, on the CLIENT'S share and connection, with
--    agency_company_id = the lead, the lead's own note (the partner's note is never copied) and the
--    lead's user as creator, and partner_share_id naming the step it came through. The client sees,
--    decides and books it exactly like any candidate of its own agency. return_partner_candidate_v1:
--    the lead sends it back instead; withdraw_partner_candidate_v1: the partner takes it back before
--    the lead decides. The partner never sees the client's identity; the client never sees the
--    partner (partner_share_id and the actor columns are not readable by signed-in callers, §3b).
--    Each step is audited with its chain (decision 0033).
--
-- 4. respond_agency_candidate_offer_v2 (replaced). For an offer that came through a partner, the
--    term the client must accept is the LEAD's current placement term — the client's agreement is
--    with the agency it chose. A partner offer whose partnership or partner share is no longer active
--    cannot be accepted. Everything else is the 20261210120000 v2, unchanged.
--
-- 5. list_agency_commissions_v1. COMMISSION LOGIC, READ-ONLY. For each accepted offer carrying an
--    accepted placement term, the caller's agency sees its own role and part:
--      direct  — its own candidate on its own client: 100 % of its term;
--      lead    — a partner's candidate on its client: the rest of its term after the partner's part;
--      partner — its candidate on the lead's client: partner share % of the lead's term, rounded.
--    The amount is DUE only on an actual placement: the worker accepted the booking and an engagement
--    started (the chain list_agency_placements_v1 reads). Before that it is pending; after a declined
--    or withdrawn booking it is not due. Nothing is charged, invoiced or paid by this migration.
--
-- 6. Reads for each side: list_agency_partnerships_v1 (both sides and invitations addressed to the
--    caller), list_partner_shared_requests_v1 (the partner), list_partner_candidate_proposals_v1
--    (the lead reviews its partners' proposals; the partner follows its own; no client column on
--    either side). IDENTITY ONLY WITH THE WORKER'S CONSENT (owner decision 2026-12-08): the lead reads
--    a pseudonym, professional facts and the partner's note; the worker's name and id reach it only
--    once the worker accepts the booking the client's choice proposed, the same act that names the
--    worker to the client (20261209233000). A worker the partner proposes must have chosen to be
--    discoverable (roster membership is not consent to be shown to a stranger, 20261209233000), and
--    must not have forbidden the partner or the lead to propose them (OI-198, 20261210110000).
--
-- WHAT IS NOT DONE. No APPLIED table, policy, trigger or function body is altered or dropped, except
-- the lead's read of a partner's candidate (§3c: agency_candidate_offers_select,
-- list_agency_offer_progress_v1, list_agency_placements_v1) and its own offer of the same worker
-- (submit_agency_candidate_offer_v1). agency_candidate_offers gains two
-- nullable columns, and its signed-in read grant narrows to the columns any reader uses (§3b).
-- Replaced here are only this PR's own, unapplied objects from 20261210120000:
-- respond_agency_candidate_offer_v2, and agency_placement_terms_select (the partner may read the
-- lead's term its forwarded candidate was accepted under). Existing linked bookings are marked as agency-origin.
-- No money moves.
--
-- @plan-cache-proof: n/a — the indexes are uniqueness rules (one open partnership per pair, one active pass per need and partnership) and lookups by their own foreign keys; no existing RPC filters by them
-- ============================================================================

begin;

do $$
begin
  if to_regprocedure('public.worker_forbids_agency_v1(uuid, uuid)') is null then
    raise exception 'apply 20261210110000_worker_forbids_agency_proposals_v1 first';
  end if;
  if md5(pg_get_functiondef('public.respond_agency_candidate_offer_v1(uuid,text,text)'::regprocedure)) is distinct from 'ea11f3ef475618bb8d4b96732b61f800' then
    raise exception 'respond_agency_candidate_offer_v1 is not its reviewed revision: re-review before applying';
  end if;
  if md5(pg_get_functiondef('public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)'::regprocedure)) is distinct from 'cad5b31b35560001f062baf9b3e0be16'
     or md5(pg_get_functiondef('public.propose_booking_request(uuid,uuid,text,text,text,text,text)'::regprocedure)) is distinct from 'f1ed81207aa3d62531dc086cfb17f9ae' then
    raise exception 'the booking proposal functions are not their reviewed revisions: re-review before applying';
  end if;
  if md5(pg_get_functiondef('public.submit_agency_candidate_offer_v1(uuid,uuid,text)'::regprocedure)) is distinct from '759ff6f30299649b2ab5e4d07f69bde7' then
    raise exception 'apply 20261210110000_worker_forbids_agency_proposals_v1 first, or re-review: submit_agency_candidate_offer_v1 is not its reviewed revision';
  end if;
  -- Two reviewed inputs of the SAME code: the replay, and production's stored text
  -- (f3696f45..., read 2026-12-16), which lacks one trailing source comment.
  if md5(pg_get_functiondef('public.list_agency_offer_progress_v1()'::regprocedure))
       not in ('4923e6a93e3f5b1d37109d2312bdbd3a', 'f3696f455946a863dafa0de89e3315e9')
     or md5(pg_get_functiondef('public.list_agency_placements_v1()'::regprocedure)) is distinct from '71d25a4197846111b25bf428c94ec443' then
    raise exception 'list_agency_offer_progress_v1 or list_agency_placements_v1 is not its reviewed revision: re-review before applying';
  end if;
  -- v1: the replay and production's stored text (14997672..., read 2026-12-16) differ by one comment.
  if md5(pg_get_functiondef('public.list_agency_offered_candidates_for_request_v1(uuid)'::regprocedure))
       not in ('d4f5c0db30c0db233157015f5c662444', '14997672d3b30e31c62979eb99a1d478')
     or md5(pg_get_functiondef('public.list_agency_offered_candidates_for_request_v2(uuid)'::regprocedure)) is distinct from 'cd64f26d196eca7c4b3a24b80168bfa0' then
    raise exception 'list_agency_offered_candidates_for_request_v1 or _v2 is not its reviewed revision: re-review before applying';
  end if;
end $$;

-- ── 1. The partnership ─────────────────────────────────────────────────────
create table if not exists public.agency_partnerships (
  id                    uuid primary key default gen_random_uuid(),
  lead_company_id       uuid not null references public.companies(id) on delete cascade,
  partner_company_id    uuid references public.companies(id) on delete cascade,
  invited_email         text not null check (
                          char_length(invited_email) <= 254
                          and invited_email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
  partner_share_percent numeric(5, 2) not null check (partner_share_percent > 0 and partner_share_percent < 100),
  status                text not null default 'pending'
                          check (status in ('pending', 'active', 'declined', 'ended')),
  invited_by            uuid references public.profiles(id) on delete set null,
  decided_by            uuid references public.profiles(id) on delete set null,
  ended_by              uuid references public.profiles(id) on delete set null,
  created_at            timestamptz not null default now(),
  decided_at            timestamptz,
  ended_at              timestamptz,
  expires_at            timestamptz not null default (now() + interval '14 days'),
  check (partner_company_id is null or partner_company_id <> lead_company_id),
  -- A partner is named once accepted. Pending, declined and an invitation the
  -- lead withdrew before any answer (ended while pending) never had one.
  check (status in ('pending', 'declined', 'ended') or partner_company_id is not null)
);

comment on table public.agency_partnerships is
  'Agency-to-agency cooperation (register 4.30): the lead agency passes client needs to a partner agency, which offers its own roster workers; the partner''s share of the lead''s placement fee is fixed on the row. Written only through the *_agency_partnership_v1 functions.';

create unique index if not exists agency_partnerships_one_open_invite
  on public.agency_partnerships (lead_company_id, lower(invited_email)) where status = 'pending';
create unique index if not exists agency_partnerships_one_active_pair
  on public.agency_partnerships (lead_company_id, partner_company_id) where status = 'active';
create index if not exists agency_partnerships_partner on public.agency_partnerships (partner_company_id);

alter table public.agency_partnerships enable row level security;
alter table public.agency_partnerships force row level security;

drop policy if exists agency_partnerships_select on public.agency_partnerships;
create policy agency_partnerships_select on public.agency_partnerships
  for select to authenticated
  using (
    public.owns_company(lead_company_id)
    or (partner_company_id is not null and public.owns_company(partner_company_id))
    or public.is_admin()
  );

revoke all on public.agency_partnerships from public;
revoke all on public.agency_partnerships from anon;
revoke all on public.agency_partnerships from authenticated;
grant select on public.agency_partnerships to authenticated;

-- ── 2. A client need passed to the partner ─────────────────────────────────
create table if not exists public.agency_partner_request_shares (
  id               uuid primary key default gen_random_uuid(),
  partnership_id   uuid not null references public.agency_partnerships(id) on delete cascade,
  client_share_id  uuid not null references public.agency_client_request_shares(id) on delete cascade,
  status           text not null default 'active' check (status in ('active', 'revoked')),
  shared_by        uuid references public.profiles(id) on delete set null,
  revoked_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  revoked_at       timestamptz
);

comment on table public.agency_partner_request_shares is
  'A client need (an active agency_client_request_shares row of the lead) passed by the lead agency to an active partner (register 4.30). Written only through share/unshare_request_with_partner_v1.';

create unique index if not exists agency_partner_request_shares_one_active
  on public.agency_partner_request_shares (partnership_id, client_share_id) where status = 'active';
create index if not exists agency_partner_request_shares_client_share
  on public.agency_partner_request_shares (client_share_id);

alter table public.agency_partner_request_shares enable row level security;
alter table public.agency_partner_request_shares force row level security;

drop policy if exists agency_partner_request_shares_select on public.agency_partner_request_shares;
create policy agency_partner_request_shares_select on public.agency_partner_request_shares
  for select to authenticated
  using (
    exists (
      select 1 from public.agency_partnerships p
       where p.id = agency_partner_request_shares.partnership_id
         and (public.owns_company(p.lead_company_id)
              or (p.partner_company_id is not null and public.owns_company(p.partner_company_id)))
    )
    or public.is_admin()
  );

revoke all on public.agency_partner_request_shares from public;
revoke all on public.agency_partner_request_shares from anon;
revoke all on public.agency_partner_request_shares from authenticated;
grant select on public.agency_partner_request_shares to authenticated;

-- ── 2b. A partner's candidate, for the LEAD's review (owner decision 2026-11-20) ─
-- The partner proposes a worker from its own roster on a passed need. Until the lead reviews it and
-- forwards it to its client, it exists only here: the client cannot read this table, and no
-- agency_candidate_offers row exists, so no client reader can show it. The lead forwards it (and then
-- it becomes the LEAD's own offer, with the lead's own note) or returns it to the partner.
create table if not exists public.agency_partner_candidate_proposals (
  id               uuid primary key default gen_random_uuid(),
  partner_share_id uuid not null references public.agency_partner_request_shares(id) on delete cascade,
  worker_id        uuid not null references public.workers(id) on delete cascade,
  note             text check (note is null or char_length(note) <= 500),
  status           text not null default 'proposed'
                     check (status in ('proposed', 'forwarded', 'returned', 'withdrawn')),
  return_reason    text check (return_reason is null or char_length(return_reason) <= 500),
  offer_id         uuid references public.agency_candidate_offers(id) on delete set null,
  proposed_by      uuid references public.profiles(id) on delete set null,
  decided_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  decided_at       timestamptz,
  updated_at       timestamptz not null default now()
);

comment on table public.agency_partner_candidate_proposals is
  'A partner agency''s candidate on a need the lead passed to it, awaiting the lead''s review (owner decision 2026-11-20). Read by the lead and the partner only; never by the client. Written only through propose/forward/return/withdraw_partner_candidate_v1.';

create unique index if not exists agency_partner_candidate_proposals_one_open
  on public.agency_partner_candidate_proposals (partner_share_id, worker_id) where status = 'proposed';
create index if not exists agency_partner_candidate_proposals_offer
  on public.agency_partner_candidate_proposals (offer_id) where offer_id is not null;

alter table public.agency_partner_candidate_proposals enable row level security;
alter table public.agency_partner_candidate_proposals force row level security;

drop policy if exists agency_partner_candidate_proposals_select on public.agency_partner_candidate_proposals;
create policy agency_partner_candidate_proposals_select on public.agency_partner_candidate_proposals
  for select to authenticated
  using (
    exists (
      select 1 from public.agency_partner_request_shares ps
        join public.agency_partnerships p on p.id = ps.partnership_id
       where ps.id = agency_partner_candidate_proposals.partner_share_id
         and (public.owns_company(p.lead_company_id)
              or (p.partner_company_id is not null and public.owns_company(p.partner_company_id)))
    )
    or public.is_admin()
  );

revoke all on public.agency_partner_candidate_proposals from public;
revoke all on public.agency_partner_candidate_proposals from anon;
revoke all on public.agency_partner_candidate_proposals from authenticated;
-- Not readable directly: worker_id, note, return_reason, proposed_by and decided_by. The lead must not
-- learn who the worker is before the worker's consent; both sides read through
-- list_partner_candidate_proposals_v1.
grant select (id, partner_share_id, status, offer_id, created_at, decided_at, updated_at)
  on public.agency_partner_candidate_proposals to authenticated;

-- ── 3. The offer remembers the step it came through ────────────────────────
alter table public.agency_candidate_offers
  add column if not exists partner_share_id uuid
    references public.agency_partner_request_shares(id) on delete set null,
  -- That it CAME through a partner, and the share agreed then. Kept when the partner's company is
  -- deleted and partner_share_id becomes null: such an offer never turns into the lead's own.
  add column if not exists partner_share_percent numeric(5, 2)
    check (partner_share_percent is null or (partner_share_percent > 0 and partner_share_percent < 100));
alter table public.agency_candidate_offers
  drop constraint if exists agency_candidate_offers_partner_share_kept;
alter table public.agency_candidate_offers
  add constraint agency_candidate_offers_partner_share_kept
    check (partner_share_id is null or partner_share_percent is not null);

comment on column public.agency_candidate_offers.partner_share_id is
  'Set when the lead agency forwarded a partner agency''s candidate to its client (forward_partner_candidate_v1, owner decision 2026-11-20). agency_company_id is the LEAD, which reviewed the candidate, presented it and answers to the client; the client never sees the partner. The partner is agency_partnerships.partner_company_id of this share.';

create index if not exists agency_candidate_offers_partner_share
  on public.agency_candidate_offers (partner_share_id) where partner_share_id is not null;

-- One open offer per worker and need, now per SOURCE: the agency's own, and one for each pass it forwarded.
-- Shared, the key told who an anonymous candidate is: offering the agency's own worker, or choosing
-- them on an open need, was refused exactly when the hidden candidate was that worker. Each offer has
-- its own booking, the worker sees all of them and agrees to one.
drop index public.uq_offer_active;
create unique index uq_offer_active on public.agency_candidate_offers (agency_company_id, request_id, worker_id)
  where status = 'offered' and partner_share_percent is null;
create unique index uq_offer_active_partner on public.agency_candidate_offers (partner_share_id, worker_id)
  where status = 'offered' and partner_share_percent is not null;

-- ── 3b. The client sees only its own agency (owner principle 2026-11-19) ────
-- Signed-in callers read only the columns any reader uses. Not readable: created_by and withdrawn_by
-- (actor columns no reader uses), partner_share_id / partner_share_percent (that a candidate came
-- through a partner) and worker_id: the client reads this row before the worker consented to
-- anything. The client chooses BY THE OFFER (its id) from list_agency_offered_candidates_for_request_v2
-- below, which names the worker only once they accepted the booking; the agency asks
-- about its own workers through agency_offers_of_workers_v1 below. Nor booking_id: two old offers of one
-- worker share a booking, so the id would tell that they are one person; the list names it when certain. Definer functions and the
-- service role are unaffected.
revoke select on public.agency_candidate_offers from authenticated;
grant select (id, connection_id, request_share_id, agency_company_id, client_company_id, request_id,
              status, note, created_at, withdrawn_at, updated_at, decision_note,
              decided_by, decided_at, accepted_placement_term_id, placement_term_accepted_at)
  on public.agency_candidate_offers to authenticated;

-- The agency a candidate CAME FROM: the partner for a forwarded partner candidate, else
-- agency_company_id. Internal to the definer functions below; not callable by signed-in users.
create or replace function public.agency_offer_owner_v1(p_agency_company_id uuid, p_partner_share_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_partner_share_id is null then p_agency_company_id
              else (select p.partner_company_id
                      from public.agency_partner_request_shares ps
                      join public.agency_partnerships p on p.id = ps.partnership_id
                     where ps.id = p_partner_share_id) end;
$$;
revoke all on function public.agency_offer_owner_v1(uuid, uuid) from public, anon, authenticated;


-- ── 3c. The lead never reads WHO a partner's candidate is before the worker's yes ─
-- The forwarded offer is the lead's own row, so its worker_id was readable three ways: the row
-- itself, list_agency_offer_progress_v1 and list_agency_placements_v1. Until the worker accepted the
-- booking the row is not the lead's to read, and both lists answer without the worker. Every other
-- row, reader and column answers exactly as before; the client's arm is unchanged.
create or replace function public.offer_identity_withheld_v1(p_offer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- About the caller's own agency only: anyone else hears "no", so it tells a client nothing.
  select exists (
    select 1 from public.agency_candidate_offers o
     where o.id = p_offer_id
       and public.owns_company(o.agency_company_id)
       and o.partner_share_percent is not null
       and not exists (select 1 from public.booking_requests cb
                        where cb.id = o.booking_id and cb.status = 'accepted'));
$$;
revoke all on function public.offer_identity_withheld_v1(uuid) from public;
revoke all on function public.offer_identity_withheld_v1(uuid) from anon;
grant execute on function public.offer_identity_withheld_v1(uuid) to authenticated;

-- The server tells the proposer of the client's answer (emitCandidateOfferAnsweredNotification):
-- these columns, for the service role only. It had no read of this table at all.
grant select (id, created_by, decided_by, decided_at) on public.agency_candidate_offers to service_role;

-- Keep the origin with the booking: erasing an agency, connection or offer may
-- delete the source row while the booking still belongs to the employer and worker.
-- agency_offer_id is the ONE offer whose acceptance made the booking; null for a direct booking, for an
-- erased offer, and for an old booking that more than one decision reached (never guessed).
alter table public.booking_requests add column agency_origin boolean not null default false;
alter table public.booking_requests add column agency_offer_id uuid
  references public.agency_candidate_offers(id) on delete set null;
alter table public.booking_requests add constraint booking_requests_agency_offer_is_agency_origin
  check (agency_offer_id is null or agency_origin);

create function public.stamp_agency_booking_origin_v1() returns trigger
language plpgsql set search_path = ''
as $stamp$
begin
  update public.booking_requests set agency_origin = true
   where id = new.booking_id and not agency_origin;
  return new;
end;
$stamp$;
revoke all on function public.stamp_agency_booking_origin_v1() from public, anon, authenticated;
create trigger stamp_agency_booking_origin
  after insert or update of booking_id on public.agency_candidate_offers
  for each row when (new.booking_id is not null)
  execute function public.stamp_agency_booking_origin_v1();

-- An agency booking is born only over an accepted connection, and every acceptance is audited
-- (agency_client_connection_accepted). If such a connection, or an accepted offer's booking link, is
-- gone, a booking may have lost its origin before this column existed: it would be shown with the
-- worker's identity. Refuse until it is reconciled by hand, never guess (production 2026-12-16: none).
do $orphans$
begin
  if exists (select 1 from public.audit_logs a
              where a.action in ('agency_client_connection_accepted', 'agency_client_connection_from_open_need_v1')
                and not exists (select 1 from public.agency_client_connections c where c.id = a.entity_id))
     or exists (select 1 from public.agency_candidate_offers o
                 where o.status = 'accepted' and o.booking_id is null) then
    raise exception 'an earlier agency connection or booking link is gone: reconcile the bookings'' agency origin first';
  end if;
end;
$orphans$;

update public.booking_requests b set agency_origin = true
 where exists (select 1 from public.agency_candidate_offers o where o.booking_id = b.id);
-- Made by this offer's acceptance and by nothing else: one linked offer, decided in the transaction
-- that created the booking, and never proposed again (that may have been a direct proposal). Until now a second offer (or a direct proposal) reused the same row.
update public.booking_requests b set agency_offer_id = o.id
  from public.agency_candidate_offers o
 where o.booking_id = b.id and o.decided_at = b.created_at
   and o.request_id = b.request_id and o.worker_id = b.worker_id
   and (select count(*) from public.agency_candidate_offers x where x.booking_id = b.id) = 1
   and (select count(*) from public.booking_request_events e
         where e.booking_request_id = b.id and e.event_type = 'proposed') <= 1;
-- An old booking of unclear source may stay as closed history: it cannot be proposed again. A live
-- one would count for every agency linked to it, and a declined one may be the worker's "no" to the
-- employer's own proposal, which must keep standing (production 2026-12-16: none of either).
do $ambiguous$
begin
  if exists (select 1 from public.booking_requests b
              where b.agency_origin and b.agency_offer_id is null and b.status in ('proposed', 'accepted', 'declined')) then
    raise exception 'a live agency booking has no single source offer: reconcile it first';
  end if;
end;
$ambiguous$;
create index booking_requests_agency_unanswered on public.booking_requests (owner_id)
  where agency_origin and status <> 'accepted';

-- The worker and admin keep the original participant access. The existing
-- permissive policy still decides who may read direct and accepted bookings.
create policy booking_agency_identity_select on public.booking_requests as restrictive
  for select to authenticated using (
    not agency_origin or status = 'accepted' or (select public.is_admin())
    or exists (select 1 from public.workers w
                where w.id = booking_requests.worker_id and w.profile_id = (select auth.uid()))
  );

-- Only approved employer-side booking terms. Mirror the current employer
-- authority (20261121100200), including membership termination.
create function public.employer_booking_cards_v1(p_booking_id uuid)
returns table (id uuid, owner_id uuid, request_id uuid, status text, start_date date,
               expected_end_date date, location_country char(2), role_text text, created_at timestamptz,
               updated_at timestamptz, response_deadline_date date, organization_id uuid)
language sql stable security definer set search_path = ''
as $cards$
  select b.id, b.owner_id, b.request_id, b.status, b.start_date, b.expected_end_date,
         b.location_country, b.role_text, b.created_at, b.updated_at, b.response_deadline_date,
         b.organization_id
    from public.booking_requests b
   where b.agency_origin and b.status <> 'accepted'
     and (p_booking_id is null or b.id = p_booking_id)
     and ((b.owner_id = (select auth.uid()) and b.organization_id is null)
          or public.has_org_demand_access(b.organization_id));
$cards$;
revoke all on function public.employer_booking_cards_v1(uuid) from public;
revoke all on function public.employer_booking_cards_v1(uuid) from anon;
grant execute on function public.employer_booking_cards_v1(uuid) to authenticated;

-- One snapshot for the register and the proposal budget. Worker/admin raw
-- rows win, including when the same person also acts for the employer.
create view public.booking_register_v1 with (security_invoker = true) as
select b.id, b.owner_id, b.request_id, b.worker_id, b.status, b.start_date,
       b.expected_end_date, b.location_country, b.role_text, b.note, b.readiness_snapshot,
       b.created_at, b.updated_at, b.response_deadline_date, b.organization_id
  from public.booking_requests b
union all
select c.id, c.owner_id, c.request_id, null::uuid, c.status, c.start_date,
       c.expected_end_date, c.location_country, c.role_text, null::text, null::jsonb,
       c.created_at, c.updated_at, c.response_deadline_date, c.organization_id
  from public.employer_booking_cards_v1(null) c
 where not exists (select 1 from public.booking_requests b where b.id = c.id);
revoke all on public.booking_register_v1 from public, anon, authenticated;
grant select on public.booking_register_v1 to authenticated;

-- Confirmation state for all of the caller's proposals on this need. The
-- caller receives one digest regardless of the PostgREST result-row cap.
create function public.booking_need_fingerprint_v1(p_request_id uuid)
returns text language sql stable security invoker set search_path = ''
as $fingerprint$
  select encode(sha256(convert_to(coalesce(string_agg(
    b.id::text || '/' || b.status || '/' || extract(epoch from b.updated_at)::text,
    ',' order by b.id), ''), 'UTF8')), 'hex')
    from public.booking_register_v1 b
   where b.request_id = p_request_id and b.owner_id = (select auth.uid());
$fingerprint$;
revoke all on function public.booking_need_fingerprint_v1(uuid) from public, anon;
grant execute on function public.booking_need_fingerprint_v1(uuid) to authenticated;

-- The history records the event and whether the reader acted. Worker and
-- other actor identifiers are excluded from masked events on the wire.
create function public.masked_booking_events_v1(p_booking_ids uuid[])
returns table(booking_request_id uuid, event_type text, created_at timestamptz, reader_acted boolean)
language sql stable security definer set search_path = ''
as $events$
  select e.booking_request_id, e.event_type, e.created_at, e.actor_id = (select auth.uid())
    from public.booking_request_events e join public.booking_requests b on b.id = e.booking_request_id
   where b.id = any(p_booking_ids[1:200]) and b.agency_origin and b.status <> 'accepted'
     and b.owner_id = (select auth.uid())
     and (b.organization_id is null or public.has_org_demand_access(b.organization_id) or public.is_admin())
   order by e.created_at, e.booking_request_id;
$events$;
revoke all on function public.masked_booking_events_v1(uuid[]) from public, anon;
grant execute on function public.masked_booking_events_v1(uuid[]) to authenticated;

-- Resolve the masked worker for the notification service only, after the
-- authorized domain write. Return one recipient for the exact owner/event.
create function public.agency_booking_notification_recipient_v1(
  p_booking_id uuid, p_owner_id uuid, p_event text
) returns uuid language sql stable security definer set search_path = ''
as $recipient$
  select w.profile_id from public.booking_requests b
    join public.workers w on w.id = b.worker_id
   where b.id = p_booking_id and b.owner_id = p_owner_id and b.agency_origin
     and ((b.status = 'proposed' and p_event = 'booking_proposed')
       or (b.status = 'withdrawn' and p_event = 'booking_withdrawn'));
$recipient$;
revoke all on function public.agency_booking_notification_recipient_v1(uuid,uuid,text) from public;
revoke all on function public.agency_booking_notification_recipient_v1(uuid,uuid,text) from anon, authenticated;
grant execute on function public.agency_booking_notification_recipient_v1(uuid,uuid,text) to service_role;

-- One row per (need, worker) mixed every path to a person: a direct proposal or a second agency's
-- candidate returned, rewrote or was refused by the first row, and each of those answers named an
-- anonymous worker and moved one agency's terms and decision to another. Now the employer's own
-- proposal to a person is one row, and each accepted agency offer has its own. No path reads, writes
-- or is answered by another's row. The worker sees every proposal and may agree to one per need.
alter table public.booking_requests drop constraint booking_requests_owner_id_request_id_worker_id_key;
create unique index booking_requests_one_direct_per_pair on public.booking_requests (owner_id, request_id, worker_id)
  where not agency_origin;
create unique index booking_requests_one_per_agency_offer on public.booking_requests (agency_offer_id)
  where agency_offer_id is not null;

-- The worker's agreement is one per need, whoever brought it: a second would place (and bill) the
-- same person twice. Same lock as the dated accept, so two accepts cannot pass each other.
create function public.one_agreement_per_need_v1() returns trigger
language plpgsql security definer set search_path = ''
as $one$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.worker_id::text, 0));
  if exists (select 1 from public.booking_requests b
              where b.request_id = new.request_id and b.worker_id = new.worker_id
                and b.id <> new.id
                and (b.status = 'accepted'
                     -- Agreed to, then given new dates: it stands until the worker answers those. Their no
                     -- ends its hire, which the second agreement would have been resting on.
                     or (b.status = 'proposed' and exists (
                           select 1 from public.booking_request_events e
                            where e.booking_request_id = b.id and e.from_status = 'accepted' and e.to_status = 'proposed'
                              -- Withdrawn or expired since: a proposal made again is a new one.
                              and not exists (select 1 from public.booking_request_events l
                                               where l.booking_request_id = b.id and l.created_at >= e.created_at
                                                 and l.to_status in ('withdrawn', 'expired', 'declined')))))) then
    raise exception 'Booking already accepted' using errcode = 'P0001';
  end if;
  return new;
end;
$one$;
revoke all on function public.one_agreement_per_need_v1() from public, anon, authenticated;
create trigger booking_requests_one_agreement_per_need
  before update of status on public.booking_requests
  for each row when (new.status = 'accepted' and old.status is distinct from 'accepted')
  execute function public.one_agreement_per_need_v1();

-- Only an open proposal is withdrawn. Both withdraw functions read the status without a lock and then
-- write by id alone, so a withdrawal crossing the worker's answer erased it, and a "no" could be
-- proposed again. OLD here is the row as it stands once the other side has committed.
create function public.withdraw_only_open_booking_v1() returns trigger
language plpgsql set search_path = ''
as $open$
begin
  raise exception 'Booking is no longer open' using errcode = '22023';
end;
$open$;
revoke all on function public.withdraw_only_open_booking_v1() from public, anon, authenticated;
create trigger booking_requests_withdraw_only_open
  before update of status on public.booking_requests
  for each row when (new.status = 'withdrawn' and old.status <> 'proposed')
  execute function public.withdraw_only_open_booking_v1();

-- 20261210110000's writer: only the source is new (null = direct), with each source's own reach and row.
drop function public.propose_booking_request(uuid, uuid, text, text, text, text, text);
create function public.propose_booking_request(
  p_request_id uuid,
  p_worker_id uuid,
  p_start_date text,
  p_expected_end_date text,
  p_location_country text,
  p_role_text text,
  p_note text,
  p_agency_offer_id uuid
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  uid       uuid := auth.uid();
  v_start   date := nullif(p_start_date, '')::date;
  v_end     date := nullif(p_expected_end_date, '')::date;
  v_country char(2) := nullif(trim(coalesce(p_location_country, '')), '');
  v_snapshot jsonb;
  row_id    uuid;
  v_need_status text;
  v_existing    text;
  v_existing_id uuid;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select cr.status into v_need_status
    from public.customer_requests cr
   where cr.id = p_request_id and cr.profile_id = uid;
  if not found then
    raise exception 'Not your demand' using errcode = '42501';
  end if;
  -- The worker must be one this company may contact (see header).
  -- An agency's candidate is reached through its live share alone: whether the
  -- caller also reaches that person directly would say something about who it is.
  if not coalesce((case when p_agency_offer_id is null then public.can_view_worker(p_worker_id)
       else exists (
         select 1
           from public.agency_candidate_offers o
           join public.agency_client_request_shares s
             on s.id = o.request_share_id and s.status = 'active'
           join public.agency_client_connections c
             on c.id = o.connection_id and c.status = 'active'
          where o.id = p_agency_offer_id
            and (o.partner_share_percent is null or exists (
                  select 1 from public.agency_partner_request_shares ps
                    join public.agency_partnerships p on p.id = ps.partnership_id
                   where ps.id = o.partner_share_id and ps.status = 'active' and p.status = 'active'))
            and o.request_id = p_request_id
            and o.worker_id = p_worker_id
            and o.status in ('offered', 'accepted')
            and public.owns_company(o.client_company_id)) end), false) then
    raise exception 'worker_not_reachable' using errcode = '42501';
  end if;
  if not exists (select 1 from public.workers w where w.id = p_worker_id) then
    raise exception 'Unknown worker' using errcode = 'P0002';
  end if;
  -- OI-198: the caller is an agency this worker forbade to propose them: the
  -- need's organization, or any company the caller owns (a need with no
  -- organization, or one of a sibling company, is no way round). A client's
  -- choice of a candidate is the CLIENT's own call: not this path. Asking it there
  -- would also tell a client that owns an agency which worker forbade it.
  perform 1 from public.workers w where w.id = p_worker_id for key share;
  if p_agency_offer_id is null and exists (
       select 1
         from public.worker_agency_proposal_blocks b
         join public.companies c on c.id = b.agency_company_id
        where b.worker_id = p_worker_id
          and b.lifted_at is null
          and (c.profile_id = uid
               or public.owns_company(c.id)
               or exists (select 1
                            from public.organizations g
                           where g.legacy_company_id = c.id
                             and (g.owner_profile_id = uid
                                  or g.id = (select cr.organization_id
                                               from public.customer_requests cr
                                              where cr.id = p_request_id))))) then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;
  -- A proposal is made on an OPEN need.
  if v_need_status is not distinct from 'closed' then
    raise exception 'demand_closed' using errcode = 'P0001';
  end if;
  if v_end is not null and v_start is not null and v_end < v_start then
    raise exception 'End date before start date' using errcode = '22023';
  end if;

  select br.id, br.status into v_existing_id, v_existing
    from public.booking_requests br
   where br.owner_id = uid
     and br.request_id = p_request_id
     and br.worker_id = p_worker_id
     and case when p_agency_offer_id is null then not br.agency_origin
              else br.agency_offer_id = p_agency_offer_id end
     for update;
  -- An accepted proposal is an agreement: its terms are not rewritten here.
  if v_existing = 'accepted' then
    raise exception 'Booking already accepted' using errcode = 'P0001';
  end if;
  -- The worker's "no" stands: a declined proposal is not turned back into an
  -- open one without the worker's new consent. (A proposal the company
  -- withdrew itself may be made again — below — under the checks above.)
  if v_existing = 'declined' then
    raise exception 'booking_not_reopenable' using errcode = 'P0001';
  end if;
  -- The proposal budget (COMPANY_REQUEST_LIMITS: 10 open, 30 a day) is
  -- enforced HERE, where every caller passes: the app check alone could be
  -- skipped by calling this function directly, and a proposal made again
  -- after the company's own withdrawal reuses the old row, so the day is
  -- counted from PROPOSAL EVENTS, not row creation (each call writes one).
  if v_existing is distinct from 'proposed'
     and (select count(*) from public.booking_requests b
           where b.owner_id = uid and b.status = 'proposed') >= 10 then
    raise exception 'Booking proposal limit reached (open)' using errcode = 'P0001';
  end if;
  if (select count(*)
        from public.booking_request_events ev
        join public.booking_requests b on b.id = ev.booking_request_id
       where b.owner_id = uid
         and ev.event_type = 'proposed'
         and ev.created_at > now() - interval '24 hours') >= 30 then
    raise exception 'Booking proposal limit reached (day)' using errcode = 'P0001';
  end if;

  select jsonb_build_object(
           'captured_at', now(),
           'availability_status', w.availability_status,
           'available_from', w.available_from,
           'preferred_countries', w.preferred_countries,
           'verified_skill_count', (
             select count(*) from public.worker_skills ws
              where ws.worker_id = w.id and ws.verified),
           'document_count', (
             select count(*) from public.worker_documents wd
              where wd.worker_id = w.id)
         )
    into v_snapshot
    from public.workers w where w.id = p_worker_id;

  if v_existing_id is not null then
    update public.booking_requests br
       set status = case when br.status in ('expired', 'withdrawn') then 'proposed' else br.status end,
           -- The old answer-by date belonged to the proposal that ended.
           response_deadline_date = case when br.status in ('expired', 'withdrawn') then null else br.response_deadline_date end,
           start_date = v_start,
           expected_end_date = v_end,
           location_country = v_country,
           role_text = nullif(trim(coalesce(p_role_text,'')), ''),
           note = nullif(trim(coalesce(p_note,'')), ''),
           readiness_snapshot = coalesce(v_snapshot, '{}'::jsonb),
           updated_at = now()
     where br.id = v_existing_id
    returning br.id into row_id;
  else
    insert into public.booking_requests
        (owner_id, request_id, worker_id, status, start_date, expected_end_date,
         location_country, role_text, note, readiness_snapshot, agency_origin, agency_offer_id)
      values (uid, p_request_id, p_worker_id, 'proposed', v_start, v_end,
              v_country, nullif(trim(coalesce(p_role_text,'')), ''),
              nullif(trim(coalesce(p_note,'')), ''), coalesce(v_snapshot, '{}'::jsonb),
              p_agency_offer_id is not null, p_agency_offer_id)
    returning id into row_id;
  end if;

  insert into public.booking_request_events
      (booking_request_id, actor_id, event_type, from_status, to_status)
    values (row_id, uid, 'proposed', null, 'proposed');

  return row_id;
end;
$function$;
revoke all on function public.propose_booking_request(uuid, uuid, text, text, text, text, text, uuid) from public;
revoke all on function public.propose_booking_request(uuid, uuid, text, text, text, text, text, uuid) from anon, authenticated;

-- 20261210091000's proposal rules, for one source (null = direct).
CREATE FUNCTION public.propose_booking_for_pair_v1(p_request_id uuid, p_worker_id uuid, p_start_date text, p_expected_end_date text, p_location_country text, p_role_text text, p_note text, p_agency_offer_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid  uuid := auth.uid();
  v_open int;
  v_day  int;
  v_interest text;
  v_need_org uuid;
  v_booking_org uuid;
  v_org uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  -- One proposer's proposals are counted and written one after another: the
  -- budget below cannot be passed twice, and no pair gets two direct rows.
  perform pg_advisory_xact_lock(hashtextextended('booking_proposer:' || v_uid::text, 0));

  select b.organization_id into v_booking_org from public.booking_requests b
   where b.owner_id = v_uid and b.request_id = p_request_id and b.worker_id = p_worker_id
     and case when p_agency_offer_id is null then not b.agency_origin
              else b.agency_offer_id = p_agency_offer_id end for update;
  select r.organization_id into v_need_org from public.customer_requests r
   where r.id = p_request_id and r.profile_id = v_uid for share;
  if not found then raise exception 'Not your demand' using errcode = '42501'; end if;

  -- Check the organizations of the need and the booking this proposal can change.
  for v_org in select distinct org from unnest(array[v_booking_org, v_need_org]) as o(org)
                where org is not null order by org
  loop
    perform 1 from public.company_memberships m
     where m.organization_id = v_org and m.profile_id = v_uid and m.status = 'active' for share;
    if not found or public.has_org_demand_access(v_org) is not true then
      raise exception 'Not your demand' using errcode = '42501';
    end if;
  end loop;

  -- Accepted means named: the employer already reads whose agreement this is.
  if p_agency_offer_id is null and exists (select 1 from public.booking_requests b
              where b.owner_id = v_uid and b.request_id = p_request_id
                and b.worker_id = p_worker_id and b.agency_origin and b.status = 'accepted'
                and (b.organization_id is null or public.has_org_demand_access(b.organization_id))) then
    raise exception 'Booking already accepted' using errcode = 'P0001';
  end if;

  select count(*) into v_open from public.booking_requests
   where owner_id = v_uid and status = 'proposed';
  if v_open >= 10 then
    raise exception 'Too many open booking proposals' using errcode = 'P0004';
  end if;
  select count(*) into v_day from public.booking_requests
   where owner_id = v_uid and created_at > now() - interval '24 hours';
  if v_day >= 30 then
    raise exception 'Booking proposal daily limit reached' using errcode = 'P0004';
  end if;

  select lower(btrim(s.status)) into v_interest
    from public.customer_requests cr
    join public.demand_interest_signals s on s.request_id = cr.id
   where cr.id = p_request_id
     and cr.profile_id = v_uid
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  -- A refused row's own contents (its worker) travel in the database's error detail: say only that
  -- the terms do not fit.
  begin
    return public.propose_booking_request(
      p_request_id, p_worker_id, p_start_date, p_expected_end_date,
      p_location_country, p_role_text, p_note, p_agency_offer_id);
  exception when integrity_constraint_violation then
    raise exception 'invalid_terms' using errcode = '22023';
  end;
end;
$function$;
revoke all on function public.propose_booking_for_pair_v1(uuid, uuid, text, text, text, text, text, uuid) from public;
revoke all on function public.propose_booking_for_pair_v1(uuid, uuid, text, text, text, text, text, uuid) from anon, authenticated;

-- The signed-in caller's door: a proposal to a person it already reaches.
create or replace function public.propose_booking_request_v3(
  p_request_id uuid, p_worker_id uuid, p_start_date text, p_expected_end_date text,
  p_location_country text, p_role_text text, p_note text
) returns uuid language plpgsql security definer set search_path = ''
as $door$
begin
  if (select auth.uid()) is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  return public.propose_booking_for_pair_v1(p_request_id, p_worker_id, p_start_date,
    p_expected_end_date, p_location_country, p_role_text, p_note, null);
end;
$door$;
revoke all on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) from public;
revoke all on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) from anon;
grant execute on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) to authenticated;

-- "Propose again" on an agency booking the employer withdrew itself: by the booking, without learning
-- whose it is. Every rule of the proposal (open need, the worker's own no, budget, reach) still applies.
create function public.repropose_agency_booking_v1(
  p_booking_id uuid, p_start_date text, p_expected_end_date text,
  p_location_country text, p_role_text text, p_note text
) returns uuid language plpgsql security definer set search_path = ''
as $again$
declare
  v_uid uuid := (select auth.uid());
  v_b   public.booking_requests%rowtype;
  v_share uuid;
  v_partnership uuid;
  v_partner_share uuid;
  v_need_org uuid;
  v_org uuid;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  -- The relationship first, in its one lock order: ending it waits for this proposal, or is seen by it.
  select o.request_share_id, ps.partnership_id, o.partner_share_id into v_share, v_partnership, v_partner_share
    from public.booking_requests b
    join public.agency_candidate_offers o on o.id = b.agency_offer_id
    left join public.agency_partner_request_shares ps on ps.id = o.partner_share_id
   where b.id = p_booking_id and b.owner_id = v_uid;
  if found then perform public.lock_partner_chain_v1(v_share, v_partnership, v_partner_share); end if;
  select * into v_b from public.booking_requests
   where id = p_booking_id and owner_id = v_uid and agency_origin for update;
  if v_b.id is null then raise exception 'Not your demand' using errcode = '42501'; end if;
  select r.organization_id into v_need_org from public.customer_requests r
   where r.id = v_b.request_id and r.profile_id = v_uid for share;
  if not found then raise exception 'Not your demand' using errcode = '42501'; end if;
  -- Historical attribution also permits a personal booking on a now-attributed
  -- need. Both records must still be actionable by this proposer. Lock the
  -- active memberships first so termination and a successful reopen serialize.
  for v_org in select distinct org from unnest(array[v_b.organization_id, v_need_org]) as o(org)
                where org is not null order by org
  loop
    perform 1 from public.company_memberships m
     where m.organization_id = v_org and m.profile_id = v_uid and m.status = 'active' for share;
    if not found or not public.has_org_demand_access(v_org) then
      raise exception 'Not your demand' using errcode = '42501';
    end if;
  end loop;
  -- Only through the very offer that made it. An erased or never certain source is not replaced by
  -- another live offer of the same worker.
  if v_b.status not in ('withdrawn', 'expired') or v_b.agency_offer_id is null then
    raise exception 'booking_not_reopenable' using errcode = 'P0001';
  end if;
  return public.propose_booking_for_pair_v1(v_b.request_id, v_b.worker_id, p_start_date,
    p_expected_end_date, p_location_country, p_role_text, p_note, v_b.agency_offer_id);
end;
$again$;
revoke all on function public.repropose_agency_booking_v1(uuid, text, text, text, text, text) from public;
revoke all on function public.repropose_agency_booking_v1(uuid, text, text, text, text, text) from anon;
grant execute on function public.repropose_agency_booking_v1(uuid, text, text, text, text, text) to authenticated;

-- 20261008090000's body; the proposal it makes is this offer's own, and no decision is a refusal, not an
-- error whose detail shows the offer's worker.
create or replace function public.respond_agency_candidate_offer_v1(p_offer_id uuid, p_decision text, p_note text default null::text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid     uuid := auth.uid();
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_offer   public.agency_candidate_offers%rowtype;
  v_booking uuid;
  v_role    text;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if p_decision is null or p_decision not in ('accepted', 'declined') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'invalid_note' using errcode = '22023';
  end if;

  select * into v_offer from public.agency_candidate_offers where id = p_offer_id for update;
  if v_offer.id is null then raise exception 'offer_not_found' using errcode = '42501'; end if;

  if not public.owns_company(v_offer.client_company_id) then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  if v_offer.status <> 'offered' then
    raise exception 'offer_not_open' using errcode = 'P0004';
  end if;
  -- Defence in depth: the offer's authority is the request share. A withdrawn
  -- share means the offer is not actionable, whatever the row says.
  if not exists (select 1 from public.agency_client_request_shares s
                  where s.id = v_offer.request_share_id and s.status = 'active') then
    raise exception 'offer_not_open' using errcode = 'P0004';
  end if;

  if p_decision = 'accepted' then
    select left(coalesce(nullif(btrim(r.payload->>'role'), ''),
                         nullif(btrim(r.role_or_work_type), ''),
                         nullif(btrim(r.title), '')), 200)
      into v_role
      from public.customer_requests r where r.id = v_offer.request_id;
    v_booking := public.propose_booking_for_pair_v1(
      v_offer.request_id, v_offer.worker_id,
      null, null, null, v_role,
      v_note, v_offer.id
    );
  end if;

  update public.agency_candidate_offers
     set status        = p_decision,
         decided_at    = now(),
         decided_by    = v_uid,
         decision_note = v_note,
         booking_id    = v_booking,
         updated_at    = now()
   where id = p_offer_id;

  return coalesce(v_booking, p_offer_id);
end;
$function$;
revoke all on function public.respond_agency_candidate_offer_v1(uuid, text, text) from public, anon, authenticated;

-- The client's candidate lists, as main has them (20260901052300, 20261003100000) with ONE column
-- changed: worker_id is filled only once the worker ACCEPTED the booking (v1 lists open offers only,
-- so never). The choice is made by offer_id, which respond_agency_candidate_offer_v2 takes.
create or replace function public.list_agency_offered_candidates_for_request_v1(p_request_id uuid)
returns table (
  offer_id     uuid,
  worker_id    uuid,
  agency_name  text,
  note         text,
  created_at   timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, null::uuid, coalesce(ac.display_name, ac.legal_name), o.note, o.created_at
    from public.agency_candidate_offers o
    join public.companies ac on ac.id = o.agency_company_id
    join public.agency_client_request_shares s on s.id = o.request_share_id
    join public.agency_client_connections c on c.id = o.connection_id
   where o.request_id = p_request_id
     and o.status = 'offered'
     and c.status = 'active'
     and s.status = 'active'
     and exists (select 1 from public.customer_requests r
                  where r.id = o.request_id and r.profile_id = auth.uid()
                    and (r.organization_id is null or public.has_org_demand_access(r.organization_id)))
     and (o.booking_id is null or exists (
          select 1 from public.booking_requests owned
           where owned.id = o.booking_id
             and (owned.organization_id is null or public.has_org_demand_access(owned.organization_id))))
   order by o.created_at desc
   limit 100;
$$;

create or replace function public.list_agency_offered_candidates_for_request_v2(p_request_id uuid)
returns table (
  offer_id     uuid,
  worker_id    uuid,
  agency_name  text,
  note         text,
  offer_status text,
  booking_id   uuid,
  decided_at   timestamptz,
  created_at   timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id,
         case when exists (select 1 from public.booking_requests cb
                            where cb.id = o.booking_id and cb.status = 'accepted') then o.worker_id end,
         coalesce(ac.display_name, ac.legal_name), o.note,
         o.status, case when exists (select 1 from public.booking_requests src
                                     where src.id = o.booking_id and src.agency_offer_id = o.id)
                        then o.booking_id end, o.decided_at, o.created_at
    from public.agency_candidate_offers o
    join public.companies ac on ac.id = o.agency_company_id
    join public.agency_client_request_shares s on s.id = o.request_share_id
    join public.agency_client_connections c on c.id = o.connection_id
   where o.request_id = p_request_id
     and o.status <> 'withdrawn'
     and c.status = 'active'
     and s.status = 'active'
     and exists (select 1 from public.customer_requests r
                  where r.id = o.request_id and r.profile_id = auth.uid()
                    and (r.organization_id is null or public.has_org_demand_access(r.organization_id)))
     and (o.booking_id is null or exists (
          select 1 from public.booking_requests owned
           where owned.id = o.booking_id
             and (owned.organization_id is null or public.has_org_demand_access(owned.organization_id))))
   order by (o.status = 'offered') desc, o.created_at desc
   limit 100;
$$;
revoke all on function public.list_agency_offered_candidates_for_request_v1(uuid) from public;
revoke all on function public.list_agency_offered_candidates_for_request_v1(uuid) from anon;
grant execute on function public.list_agency_offered_candidates_for_request_v1(uuid) to authenticated;
revoke all on function public.list_agency_offered_candidates_for_request_v2(uuid) from public;
revoke all on function public.list_agency_offered_candidates_for_request_v2(uuid) from anon;
grant execute on function public.list_agency_offered_candidates_for_request_v2(uuid) to authenticated;

-- "Which of these workers did MY agency offer, and where": what the agency read off the row before
-- worker_id was closed there. The caller names the workers; only offers of the caller's own agency
-- answer, and never one whose worker is still withheld from it. An admin reads every agency's.
create or replace function public.agency_offers_of_workers_v1(p_worker_ids uuid[])
returns table (offer_id uuid, worker_id uuid, request_share_id uuid, offer_status text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.worker_id, o.request_share_id, o.status, o.created_at
    from public.agency_candidate_offers o
   where o.worker_id = any (p_worker_ids)
     and (public.is_admin()
          or (public.owns_company(o.agency_company_id) and not public.offer_identity_withheld_v1(o.id)))
   order by o.created_at desc, o.id;
$$;
revoke all on function public.agency_offers_of_workers_v1(uuid[]) from public;
revoke all on function public.agency_offers_of_workers_v1(uuid[]) from anon;
grant execute on function public.agency_offers_of_workers_v1(uuid[]) to authenticated;

-- The person's own: each time an agency offered them to its client. The person takes no argument
-- (auth.uid()); the agency named is the one whose roster they are on, never the other agency or the
-- client. For the personal data export, which read nothing here: the table never admitted them.
create or replace function public.list_my_agency_offers_v1()
returns table (offer_id uuid, agency_name text, role text, status text, created_at timestamptz,
               decided_at timestamptz, withdrawn_at timestamptz, booking_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id,
         (select coalesce(nullif(btrim(c.display_name), ''), nullif(btrim(c.legal_name), ''))
            from public.companies c
           where c.id = case when o.partner_share_percent is null then o.agency_company_id
                             else public.agency_offer_owner_v1(o.agency_company_id, o.partner_share_id) end
             -- A partner whose company is gone: no name, never the lead's.
             and (o.partner_share_percent is null or o.partner_share_id is not null)),
         r.role_or_work_type, o.status, o.created_at, o.decided_at, o.withdrawn_at, o.booking_id
    from public.workers w
    join public.agency_candidate_offers o on o.worker_id = w.id
    join public.customer_requests r on r.id = o.request_id
   where w.profile_id = (select auth.uid())
   order by o.created_at desc, o.id;
$$;
revoke all on function public.list_my_agency_offers_v1() from public;
revoke all on function public.list_my_agency_offers_v1() from anon;
grant execute on function public.list_my_agency_offers_v1() to authenticated;

drop policy if exists agency_candidate_offers_select on public.agency_candidate_offers;
create policy agency_candidate_offers_select on public.agency_candidate_offers for select
  using (
    (public.owns_company(agency_company_id) and not public.offer_identity_withheld_v1(id))
    or (public.owns_company(client_company_id)
        and exists (select 1 from public.agency_client_connections c
                     where c.id = connection_id and c.status = 'active'))
    or public.is_admin()
  );

create or replace function public.list_agency_offer_progress_v1()
returns table (
  offer_id     uuid,
  request_id   uuid,
  worker_id    uuid,
  offer_status text,
  review_stage text,
  created_at   timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.request_id,
         case when o.partner_share_percent is null
              or exists (select 1 from public.booking_requests cb
                          where cb.id = o.booking_id and cb.status = 'accepted')
              then o.worker_id end,
         o.status,
    case
      when exists (select 1 from public.booking_requests b
                    where b.id = o.booking_id
                      and b.status = 'accepted') then 'accepted'
      when exists (select 1 from public.booking_requests b
                    where b.id = o.booking_id
                      and b.status = 'proposed') then 'booking_started'
      when exists (select 1 from public.demand_shortlist d
                    where d.request_id = o.request_id and d.worker_id = o.worker_id
                      and d.owner_id = (select r.profile_id from public.customer_requests r where r.id = o.request_id)
                      and d.status = 'not_fit') then 'rejected'
      when exists (select 1 from public.conversations cv
                    join public.workers w on w.id = o.worker_id
                    join public.conversation_participants cp
                      on cp.conversation_id = cv.id and cp.profile_id = w.profile_id
                    where cv.source_type = 'scouting' and cv.source_id = o.request_id) then 'contacted'
      when exists (select 1 from public.demand_shortlist d
                    where d.request_id = o.request_id and d.worker_id = o.worker_id
                      and d.owner_id = (select r.profile_id from public.customer_requests r where r.id = o.request_id)) then 'reviewed'
      else 'offered'
    end as review_stage,
    o.created_at
    from public.agency_candidate_offers o
    join public.agency_client_request_shares s on s.id = o.request_share_id
    join public.agency_client_connections c on c.id = o.connection_id
   where public.owns_company(o.agency_company_id)  -- caller = agency owner
     and c.status = 'active'
     and s.status = 'active'
   order by o.created_at desc
   limit 200;
$$;

create or replace function public.list_agency_placements_v1()
returns table(
  offer_id uuid,
  request_id uuid,
  worker_id uuid,
  offered_at timestamptz,
  client_decided_at timestamptz,
  booking_status text,
  start_date date,
  expected_end_date date,
  worker_decided_at timestamptz,
  engagement_status text,
  engagement_started_at timestamptz,
  engagement_ended_at timestamptz,
  assignment_status text,
  assigned_at timestamptz,
  assignment_ended_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select o.id, o.request_id,
         case when o.partner_share_percent is null
              or exists (select 1 from public.booking_requests cb
                          where cb.id = o.booking_id and cb.status = 'accepted')
              then o.worker_id end,
         o.created_at, o.decided_at,
         b.status, b.start_date, b.expected_end_date,
         (select max(e.created_at) from public.booking_request_events e
           where e.booking_request_id = b.id and e.event_type in ('accepted', 'declined')),
         g.status, g.started_at, g.ended_at,
         a.status, a.assigned_at, a.ended_at
    from public.agency_candidate_offers o
    left join public.booking_requests b on b.id = o.booking_id
    left join lateral (
      select ce.status, ce.started_at, ce.ended_at
        from public.company_worker_engagements ce
       where ce.source_booking_id = b.id
         and b.agency_offer_id = o.id
       order by ce.created_at desc limit 1) g on true
    left join lateral (
      select pa.status, pa.assigned_at, pa.ended_at
        from public.project_worker_assignments pa
        join public.projects p on p.id = pa.project_id
        left join public.organizations org on org.id = p.organization_id
       where pa.worker_id = o.worker_id
         and (org.legacy_company_id = o.client_company_id
              or (p.organization_id is null and p.company_id = o.client_company_id))
         and pa.assigned_at >= coalesce((select min(e.created_at) from public.booking_request_events e
                                           where e.booking_request_id = b.id and e.event_type = 'accepted'),
                                        g.started_at, o.decided_at, o.created_at)
         -- Only what followed the worker's yes to THIS offer's booking, not to another agency's.
         and (b.status = 'accepted' or g.started_at is not null)
         -- After this hire ended, only what ended with it: an assignment opened again keeps its first date,
         -- so a later one, through another agency, would look like this one's.
         and (g.ended_at is null or (pa.assigned_at <= g.ended_at and pa.ended_at <= g.ended_at))
       order by pa.assigned_at desc limit 1) a on true
   where public.owns_company(o.agency_company_id)
     and o.status = 'accepted'
   order by o.decided_at desc nulls last
   limit 100;
$function$;

revoke all on function public.list_agency_offer_progress_v1() from public;
revoke all on function public.list_agency_offer_progress_v1() from anon;
grant execute on function public.list_agency_offer_progress_v1() to authenticated;
revoke all on function public.list_agency_placements_v1() from public;
revoke all on function public.list_agency_placements_v1() from anon;
grant execute on function public.list_agency_placements_v1() to authenticated;

-- The lead offering its OWN roster worker, who is also a hidden partner's candidate on that need.
-- 20261210110000's function plus the neutral answer; nothing else changed.
create or replace function public.submit_agency_candidate_offer_v1(p_request_share_id uuid, p_worker_id uuid, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid       uuid := auth.uid();
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_conn      uuid;
  v_agency    uuid;
  v_client    uuid;
  v_request   uuid;
  v_id        uuid;
  v_interest  text;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'invalid_note' using errcode = '22023';
  end if;

  -- Resolve the connection + request from the SHARE (client cannot forge these).
  -- Everything must be live at submit time.
  select c.id, c.agency_company_id, c.client_company_id, s.request_id
    into v_conn, v_agency, v_client, v_request
    from public.agency_client_request_shares s
    join public.agency_client_connections c on c.id = s.connection_id
   where s.id = p_request_share_id
     and s.status = 'active'
     and c.status = 'active';
  if v_conn is null then raise exception 'share_not_active' using errcode = '42501'; end if;

  -- The caller must OWN the agency company, and it must act as an agency.
  if not public.owns_company(v_agency) then raise exception 'not_owner' using errcode = '42501'; end if;
  if not public.company_acts_as_agency(v_agency) then
    raise exception 'not_agency' using errcode = '42501';
  end if;
  -- Held until the offer exists: a share or connection taken back meanwhile closes the offer too, or
  -- this call is refused. Connection first, then share: the one lock order.
  perform public.lock_partner_chain_v1(p_request_share_id, null, null);
  if not exists (select 1 from public.agency_client_request_shares s
                   join public.agency_client_connections c on c.id = s.connection_id
                  where s.id = p_request_share_id and s.status = 'active' and c.status = 'active') then
    raise exception 'share_not_active' using errcode = '42501';
  end if;

  -- The worker must be an ACTIVE roster member of THAT agency company.
  if not exists (
    select 1 from public.company_workers cw
    where cw.company_id = v_agency and cw.worker_id = p_worker_id and cw.status = 'active'
  ) then
    raise exception 'worker_not_on_roster' using errcode = '42501';
  end if;

  select lower(btrim(s.status)) into v_interest
    from public.demand_interest_signals s
   where s.request_id = v_request
     and s.worker_id = p_worker_id
     for share of s;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  -- OI-198: the worker forbade THIS agency to propose them (add_offer_candidate_v1
  -- asks the same question). An offer already made is left as it is.
  if public.worker_forbids_agency_v1(v_agency, p_worker_id) then
    raise exception 'worker_unavailable' using errcode = 'P0001';
  end if;

  -- Idempotent: re-affirm an existing active offer, never duplicate.
  insert into public.agency_candidate_offers
    (connection_id, request_share_id, agency_company_id, client_company_id,
     request_id, worker_id, status, note, created_by)
  values
    (v_conn, p_request_share_id, v_agency, v_client, v_request, p_worker_id, 'offered', v_note, v_uid)
  -- A re-offer re-binds to the CURRENT active share/connection (a stale row
  -- from a previously revoked connection must never keep the old provenance).
  on conflict (agency_company_id, request_id, worker_id) where (status = 'offered' and partner_share_percent is null)
  do update set connection_id     = excluded.connection_id,
                request_share_id  = excluded.request_share_id,
                client_company_id = excluded.client_company_id,
                note              = coalesce(excluded.note, public.agency_candidate_offers.note),
                updated_at        = now()
  returning id into v_id;
  return v_id;
end;
$function$;
revoke all on function public.submit_agency_candidate_offer_v1(uuid, uuid, text) from public, anon;
grant execute on function public.submit_agency_candidate_offer_v1(uuid, uuid, text) to authenticated;

-- ── 4. Partnership: invite, accept, decline, end ───────────────────────────
create or replace function public.invite_agency_partner_v1(
  p_lead_company_id       uuid,
  p_invited_email         text,
  p_partner_share_percent numeric
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_email text := lower(btrim(coalesce(p_invited_email, '')));
  v_id    uuid;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if not public.owns_company(p_lead_company_id) then raise exception 'not_owner' using errcode = '42501'; end if;
  if not public.company_acts_as_agency(p_lead_company_id) then raise exception 'not_agency' using errcode = '42501'; end if;
  if v_email = '' or char_length(v_email) > 254
     or v_email !~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' then
    raise exception 'invalid_email' using errcode = '22023';
  end if;
  if p_partner_share_percent is null or p_partner_share_percent <= 0 or p_partner_share_percent >= 100
     or p_partner_share_percent <> round(p_partner_share_percent, 2) then
    raise exception 'invalid_share' using errcode = '22023';
  end if;
  if exists (select 1 from public.agency_partnerships p
              where p.lead_company_id = p_lead_company_id and lower(p.invited_email) = v_email
                and p.status = 'pending' and p.expires_at > now()) then
    raise exception 'already_invited' using errcode = '23505';
  end if;
  -- A lapsed invitation no longer blocks a new one.
  update public.agency_partnerships
     set status = 'declined', decided_at = now()
   where lead_company_id = p_lead_company_id and lower(invited_email) = v_email
     and status = 'pending' and expires_at <= now();

  insert into public.agency_partnerships (lead_company_id, invited_email, partner_share_percent, invited_by)
  values (p_lead_company_id, v_email, p_partner_share_percent, v_uid)
  returning id into v_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (v_uid, 'agency_partnership_invited', 'agency_partnerships', v_id,
          jsonb_build_object('lead_company_id', p_lead_company_id, 'partner_share_percent', p_partner_share_percent));
  return v_id;
end;
$$;

create or replace function public.accept_agency_partnership_v1(
  p_partnership_id     uuid,
  p_partner_company_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_email text := lower(coalesce((select auth.jwt()) ->> 'email', ''));
  v_row   public.agency_partnerships%rowtype;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  select * into v_row from public.agency_partnerships where id = p_partnership_id for update;
  -- Only the addressee of a live invitation; anyone else learns nothing.
  -- R2 P2-2: the address must be PROVEN (20261003151000_email_verified_boundary_v1),
  -- as on every other e-mail-addressed accept/decline/list.
  if v_row.id is null or v_row.status <> 'pending' or v_row.expires_at <= now()
     or v_email = '' or lower(v_row.invited_email) <> v_email
     or not public.session_email_verified_v1() then
    raise exception 'invitation_not_found' using errcode = '42501';
  end if;
  if not public.owns_company(p_partner_company_id) then raise exception 'not_owner' using errcode = '42501'; end if;
  if not public.company_acts_as_agency(p_partner_company_id) then raise exception 'not_agency' using errcode = '42501'; end if;
  if p_partner_company_id = v_row.lead_company_id then raise exception 'same_agency' using errcode = '22023'; end if;
  if exists (select 1 from public.agency_partnerships p
              where p.lead_company_id = v_row.lead_company_id and p.partner_company_id = p_partner_company_id
                and p.status = 'active') then
    raise exception 'already_partners' using errcode = '23505';
  end if;

  update public.agency_partnerships
     set status = 'active', partner_company_id = p_partner_company_id, decided_by = v_uid, decided_at = now()
   where id = p_partnership_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (v_uid, 'agency_partnership_accepted', 'agency_partnerships', p_partnership_id,
          jsonb_build_object('lead_company_id', v_row.lead_company_id, 'partner_company_id', p_partner_company_id,
                             'partner_share_percent', v_row.partner_share_percent));
  return p_partnership_id;
end;
$$;

create or replace function public.decline_agency_partnership_v1(p_partnership_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_email text := lower(coalesce((select auth.jwt()) ->> 'email', ''));
  v_row   public.agency_partnerships%rowtype;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  select * into v_row from public.agency_partnerships where id = p_partnership_id for update;
  if v_row.id is null or v_row.status <> 'pending'
     or v_email = '' or lower(v_row.invited_email) <> v_email
     or not public.session_email_verified_v1() then
    raise exception 'invitation_not_found' using errcode = '42501';
  end if;
  update public.agency_partnerships
     set status = 'declined', decided_by = v_uid, decided_at = now()
   where id = p_partnership_id;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (v_uid, 'agency_partnership_declined', 'agency_partnerships', p_partnership_id,
          jsonb_build_object('lead_company_id', v_row.lead_company_id));
  return p_partnership_id;
end;
$$;

-- Either side ends it (the lead may also withdraw a pending invitation). Ending revokes every need
-- passed through it and withdraws the open offers made on them; accepted offers and their
-- placements are history and stay.
create or replace function public.end_agency_partnership_v1(p_partnership_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row public.agency_partnerships%rowtype;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  select * into v_row from public.agency_partnerships where id = p_partnership_id for update;
  if v_row.id is null
     or not (public.owns_company(v_row.lead_company_id)
             or (v_row.partner_company_id is not null and public.owns_company(v_row.partner_company_id))) then
    raise exception 'partnership_not_found' using errcode = '42501';
  end if;
  if v_row.status not in ('pending', 'active') then raise exception 'partnership_not_open' using errcode = '22023'; end if;

  update public.agency_partnerships
     set status = 'ended', ended_by = v_uid, ended_at = now()
   where id = p_partnership_id;

  update public.agency_candidate_offers o
     set status = 'withdrawn', withdrawn_by = v_uid, withdrawn_at = now()
   where o.status = 'offered'
     and o.partner_share_id in (select s.id from public.agency_partner_request_shares s
                                 where s.partnership_id = p_partnership_id);
  update public.agency_partner_candidate_proposals pr
     set status = 'withdrawn', decided_by = v_uid, decided_at = now(), updated_at = now()
   where pr.status = 'proposed'
     and pr.partner_share_id in (select s.id from public.agency_partner_request_shares s
                                  where s.partnership_id = p_partnership_id);
  with revoked as (
    update public.agency_partner_request_shares
       set status = 'revoked', revoked_by = v_uid, revoked_at = now()
     where partnership_id = p_partnership_id and status = 'active'
    returning id)
  -- Decision 0033 traceability (R2 P3-b): the passes the end took back are named in its audit row.
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  select v_uid, 'agency_partnership_ended', 'agency_partnerships', p_partnership_id,
         jsonb_build_object('lead_company_id', v_row.lead_company_id, 'partner_company_id', v_row.partner_company_id,
                            'revoked_partner_share_ids', coalesce((select jsonb_agg(r.id) from revoked r), '[]'::jsonb));
  return p_partnership_id;
end;
$$;

-- ONE lock order for the whole chain: client connection, client share, partnership, partner share,
-- then the proposal, then the offer. Whoever ADDS something below (a pass, a proposal, an offer)
-- takes its parents in this order, shared, and reads their state only afterwards; whoever CLOSES a
-- parent updates it before its children. So nothing can be added below a parent that is being
-- closed: it waits, then finds the parent closed. The client's own revoke_agency_client_connection_v1
-- and unshare_request_v1 already go connection, share, offers. Internal: not callable by signed-in
-- users; the callers below check authority first.
create or replace function public.lock_partner_chain_v1(
  p_client_share_id  uuid,
  p_partnership_id   uuid,
  p_partner_share_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.agency_client_connections c
    where c.id = (select s.connection_id from public.agency_client_request_shares s where s.id = p_client_share_id)
    for share;
  perform 1 from public.agency_client_request_shares s where s.id = p_client_share_id for share;
  perform 1 from public.agency_partnerships p where p.id = p_partnership_id for share;
  if p_partner_share_id is not null then
    perform 1 from public.agency_partner_request_shares ps where ps.id = p_partner_share_id for share;
  end if;
end;
$$;
revoke all on function public.lock_partner_chain_v1(uuid, uuid, uuid) from public, anon, authenticated;

-- ── 5. The lead passes a client need to the partner, or takes it back ──────
create or replace function public.share_request_with_partner_v1(
  p_partnership_id  uuid,
  p_client_share_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_lead    uuid;
  v_partner uuid;
  v_client  uuid;
  v_request uuid;
  v_id      uuid;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  select p.lead_company_id, p.partner_company_id into v_lead, v_partner
    from public.agency_partnerships p
   where p.id = p_partnership_id and p.status = 'active';
  if v_lead is null or not public.owns_company(v_lead) then
    raise exception 'partnership_not_active' using errcode = '42501';
  end if;
  -- The parents are held from here on, and their state is read after that.
  perform public.lock_partner_chain_v1(p_client_share_id, p_partnership_id, null);
  if not exists (select 1 from public.agency_partnerships p where p.id = p_partnership_id and p.status = 'active') then
    raise exception 'partnership_not_active' using errcode = '42501';
  end if;
  -- The need must be shared with THIS lead, live, by its client.
  if not exists (
    select 1 from public.agency_client_request_shares s
      join public.agency_client_connections c on c.id = s.connection_id
     where s.id = p_client_share_id and s.status = 'active'
       and c.status = 'active' and c.agency_company_id = v_lead
  ) then
    raise exception 'share_not_active' using errcode = '42501';
  end if;

  insert into public.agency_partner_request_shares (partnership_id, client_share_id, shared_by)
  values (p_partnership_id, p_client_share_id, v_uid)
  on conflict (partnership_id, client_share_id) where (status = 'active') do nothing
  returning id into v_id;
  if v_id is not null then
    -- Decision 0033 traceability (R2 P3-b): passing a client's need along the chain is audited
    -- (admin-only read). A repeated pass of the same need returns the same row and logs nothing.
    select c.client_company_id, s.request_id into v_client, v_request
      from public.agency_client_request_shares s
      join public.agency_client_connections c on c.id = s.connection_id
     where s.id = p_client_share_id;
    insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
    values (v_uid, 'agency_partner_need_passed', 'agency_partner_request_shares', v_id,
      jsonb_build_object('rule', 'decision 0033',
                         'partnership_id', p_partnership_id,
                         'lead_company_id', v_lead,
                         'partner_company_id', v_partner,
                         'client_share_id', p_client_share_id,
                         'client_company_id', v_client,
                         'request_id', v_request));
  end if;
  if v_id is null then
    select s.id into v_id from public.agency_partner_request_shares s
     where s.partnership_id = p_partnership_id and s.client_share_id = p_client_share_id and s.status = 'active';
  end if;
  return v_id;
end;
$$;

create or replace function public.unshare_request_with_partner_v1(p_partner_share_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_lead      uuid;
  v_partner   uuid;
  v_pship     uuid;
  v_client_sh uuid;
  v_withdrawn int;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  select p.lead_company_id, p.partner_company_id, p.id, s.client_share_id
    into v_lead, v_partner, v_pship, v_client_sh
    from public.agency_partner_request_shares s
    join public.agency_partnerships p on p.id = s.partnership_id
   where s.id = p_partner_share_id and s.status = 'active';
  if v_lead is null or not public.owns_company(v_lead) then
    raise exception 'partner_share_not_found' using errcode = '42501';
  end if;
  -- The pass is closed BEFORE its children: a proposal or a forward in flight either finished first
  -- and is closed below, or waits here and then finds the pass revoked. Two unshares: one wins.
  perform 1 from public.agency_partnerships p where p.id = v_pship for share;
  update public.agency_partner_request_shares
     set status = 'revoked', revoked_by = v_uid, revoked_at = now()
   where id = p_partner_share_id and status = 'active';
  if not found then raise exception 'partner_share_not_found' using errcode = '42501'; end if;
  update public.agency_candidate_offers
     set status = 'withdrawn', withdrawn_by = v_uid, withdrawn_at = now()
   where partner_share_id = p_partner_share_id and status = 'offered';
  get diagnostics v_withdrawn = row_count;
  -- Open proposals on the pass close with it; the client never saw them.
  update public.agency_partner_candidate_proposals
     set status = 'withdrawn', decided_by = v_uid, decided_at = now(), updated_at = now()
   where partner_share_id = p_partner_share_id and status = 'proposed';
  -- Decision 0033 traceability (R2 P3-b): taking a need back is audited (admin-only read).
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (v_uid, 'agency_partner_need_revoked', 'agency_partner_request_shares', p_partner_share_id,
    jsonb_build_object('rule', 'decision 0033',
                       'partnership_id', v_pship,
                       'lead_company_id', v_lead,
                       'partner_company_id', v_partner,
                       'client_share_id', v_client_sh,
                       'withdrawn_offers', v_withdrawn));
  return p_partner_share_id;
end;
$$;

-- ── 6. The partner proposes; the lead reviews and forwards or returns ───────
create or replace function public.propose_partner_candidate_v1(
  p_partner_share_id uuid,
  p_worker_id        uuid,
  p_note             text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_partner uuid;
  v_lead    uuid;
  v_pship   uuid;
  v_cshare  uuid;
  v_request uuid;
  v_interest text;
  v_id      uuid;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if v_note is not null and char_length(v_note) > 500 then raise exception 'invalid_note' using errcode = '22023'; end if;

  -- The parents first, in the one lock order (lock_partner_chain_v1). Only for the partner itself:
  -- anyone else is refused below without holding anyone's rows.
  select p.partner_company_id, p.id, ps.client_share_id into v_partner, v_pship, v_cshare
    from public.agency_partner_request_shares ps
    join public.agency_partnerships p on p.id = ps.partnership_id
   where ps.id = p_partner_share_id;
  if public.owns_company(v_partner) then
    perform public.lock_partner_chain_v1(v_cshare, v_pship, p_partner_share_id);
  end if;
  -- Everything must be live: the pass, the partnership, the client's share and its connection.
  select p.partner_company_id, p.lead_company_id, p.id, s.request_id
    into v_partner, v_lead, v_pship, v_request
    from public.agency_partner_request_shares ps
    join public.agency_partnerships p on p.id = ps.partnership_id
    join public.agency_client_request_shares s on s.id = ps.client_share_id
    join public.agency_client_connections c on c.id = s.connection_id
   where ps.id = p_partner_share_id and ps.status = 'active'
     and p.status = 'active' and s.status = 'active' and c.status = 'active'
     and c.agency_company_id = p.lead_company_id;
  if v_partner is null then raise exception 'share_not_active' using errcode = '42501'; end if;
  if not public.owns_company(v_partner) then raise exception 'not_owner' using errcode = '42501'; end if;
  if not public.company_acts_as_agency(v_partner) then raise exception 'not_agency' using errcode = '42501'; end if;

  -- The worker must be an ACTIVE member of the PARTNER's own roster.
  if not exists (select 1 from public.company_workers cw
                  where cw.company_id = v_partner and cw.worker_id = p_worker_id and cw.status = 'active') then
    raise exception 'worker_not_on_roster' using errcode = '42501';
  end if;
  -- The worker withdrew their own interest in this need (the rule of 20261210091000; the agencies
  -- hear only the neutral "not available").
  select lower(btrim(i.status)) into v_interest
    from public.demand_interest_signals i
   where i.request_id = v_request and i.worker_id = p_worker_id for share of i;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = '22023';
  end if;
  -- Shown to an agency the worker does not know: the worker's own discoverability choice decides.
  if not public.offer_candidate_available_v1(v_partner, p_worker_id) then
    raise exception 'worker_not_discoverable' using errcode = '22023';
  end if;
  -- OI-198: the worker forbade either agency to propose them.
  if public.worker_forbids_agency_v1(v_partner, p_worker_id)
     or public.worker_forbids_agency_v1(v_lead, p_worker_id) then
    raise exception 'worker_unavailable' using errcode = '22023';
  end if;

  -- A proposal, for the lead only. Proposing the same worker again on the same pass re-affirms it.
  insert into public.agency_partner_candidate_proposals (partner_share_id, worker_id, note, proposed_by)
  values (p_partner_share_id, p_worker_id, v_note, v_uid)
  on conflict (partner_share_id, worker_id) where (status = 'proposed')
  do update set note = coalesce(excluded.note, public.agency_partner_candidate_proposals.note),
                updated_at = now()
  returning id into v_id;

  -- Decision 0033: the whole chain is kept for internal audit (admin-only read). The proposing
  -- person is this row's actor_id (erasure handles that column; no copy in the payload).
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (v_uid, 'agency_partner_candidate_proposed', 'agency_partner_candidate_proposals', v_id,
    jsonb_build_object('rule', 'decision 0033',
                       'chain', jsonb_build_array(
                         jsonb_build_object('role', 'source',    'company_id', v_partner),
                         jsonb_build_object('role', 'submitter', 'company_id', v_partner),
                         jsonb_build_object('role', 'reviewer',  'company_id', v_lead)),
                       'partnership_id', v_pship,
                       'partner_share_id', p_partner_share_id,
                       'worker_id', p_worker_id));
  return v_id;
end;
$$;

-- The LEAD forwards a proposal to its client. Only now does an agency_candidate_offers row exist: on
-- the client's own share and connection, with agency_company_id = the lead (the client's agency of
-- record, which reviewed the candidate and answers for it), the LEAD's note (the partner's note is
-- never copied; the lead may write its own, edited from it), created by the lead's own user.
create or replace function public.forward_partner_candidate_v1(p_proposal_id uuid, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_worker  uuid;
  v_pshare  uuid;
  v_lead    uuid;
  v_partner uuid;
  v_pship   uuid;
  v_share   uuid;
  v_conn    uuid;
  v_client  uuid;
  v_request uuid;
  v_interest text;
  v_pct     numeric;
  v_id      uuid;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if v_note is not null and char_length(v_note) > 500 then raise exception 'invalid_note' using errcode = '22023'; end if;

  -- The parents first, in the one lock order (lock_partner_chain_v1), for the lead only. Their state
  -- is read by the next statement, which starts after the locks are held.
  select p.lead_company_id, p.id, ps.id, ps.client_share_id into v_lead, v_pship, v_pshare, v_share
    from public.agency_partner_candidate_proposals pr
    join public.agency_partner_request_shares ps on ps.id = pr.partner_share_id
    join public.agency_partnerships p on p.id = ps.partnership_id
   where pr.id = p_proposal_id;
  if public.owns_company(v_lead) then
    perform public.lock_partner_chain_v1(v_share, v_pship, v_pshare);
  end if;
  select pr.worker_id, pr.partner_share_id, p.lead_company_id, p.partner_company_id, p.id, p.partner_share_percent,
         s.id, c.id, c.client_company_id, s.request_id
    into v_worker, v_pshare, v_lead, v_partner, v_pship, v_pct, v_share, v_conn, v_client, v_request
    from public.agency_partner_candidate_proposals pr
    join public.agency_partner_request_shares ps on ps.id = pr.partner_share_id
    join public.agency_partnerships p on p.id = ps.partnership_id
    join public.agency_client_request_shares s on s.id = ps.client_share_id
    join public.agency_client_connections c on c.id = s.connection_id
   where pr.id = p_proposal_id and pr.status = 'proposed'
     and ps.status = 'active' and p.status = 'active' and s.status = 'active' and c.status = 'active'
     and c.agency_company_id = p.lead_company_id
   for update of pr;
  if v_lead is null then raise exception 'proposal_not_open' using errcode = 'P0004'; end if;
  if not public.owns_company(v_lead) then raise exception 'not_owner' using errcode = '42501'; end if;
  if not exists (select 1 from public.company_workers cw
                  where cw.company_id = v_partner and cw.worker_id = v_worker and cw.status = 'active') then
    raise exception 'worker_not_on_roster' using errcode = '42501';
  end if;
  select lower(btrim(i.status)) into v_interest
    from public.demand_interest_signals i
   where i.request_id = v_request and i.worker_id = v_worker for share of i;
  if v_interest = 'withdrawn' then
    raise exception 'worker_unavailable' using errcode = '22023';
  end if;
  -- The worker's choices are re-checked now: discoverable, and neither agency forbidden (OI-198).
  if not public.offer_candidate_available_v1(v_partner, v_worker) then
    raise exception 'worker_not_discoverable' using errcode = '22023';
  end if;
  if public.worker_forbids_agency_v1(v_partner, v_worker)
     or public.worker_forbids_agency_v1(v_lead, v_worker) then
    raise exception 'worker_unavailable' using errcode = '22023';
  end if;

  -- One open candidate per worker and pass. The lead's own offer of the same person is another offer.
  insert into public.agency_candidate_offers
    (connection_id, request_share_id, agency_company_id, client_company_id,
     request_id, worker_id, status, note, created_by, partner_share_id, partner_share_percent)
  values
    (v_conn, v_share, v_lead, v_client, v_request, v_worker, 'offered', v_note, v_uid, v_pshare, v_pct)
  on conflict (partner_share_id, worker_id) where (status = 'offered' and partner_share_percent is not null) do nothing
  returning id into v_id;
  -- Neutral, never "already offered": that would say which of the lead's own candidates this is.
  if v_id is null then raise exception 'worker_unavailable' using errcode = '22023'; end if;

  update public.agency_partner_candidate_proposals
     set status = 'forwarded', offer_id = v_id, decided_by = v_uid, decided_at = now(), updated_at = now()
   where id = p_proposal_id;

  -- Decision 0033: presenter_to_client is now a real act of the lead, audited with the whole chain.
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (v_uid, 'agency_partner_candidate_forwarded', 'agency_candidate_offers', v_id,
    jsonb_build_object(
      'rule', 'decision 0033',
      'chain', jsonb_build_array(
        jsonb_build_object('role', 'source',              'company_id', v_partner),
        jsonb_build_object('role', 'submitter',           'company_id', v_partner),
        jsonb_build_object('role', 'reviewer',            'company_id', v_lead),
        jsonb_build_object('role', 'presenter_to_client', 'company_id', v_lead)),
      'intermediaries', jsonb_build_array(),
      'agency_verification', 'not_recorded',
      'lead_note_forwarded', v_note is not null,
      'proposal_id', p_proposal_id,
      'partnership_id', v_pship,
      'partner_share_id', v_pshare,
      'client_share_id', v_share,
      'client_company_id', v_client,
      'worker_id', v_worker));
  return v_id;
end;
$$;

-- The LEAD returns a proposal to the partner, optionally saying why. The client never saw it.
create or replace function public.return_partner_candidate_v1(p_proposal_id uuid, p_reason text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_lead   uuid;
  v_pship  uuid;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if v_reason is not null and char_length(v_reason) > 500 then raise exception 'invalid_note' using errcode = '22023'; end if;
  select p.lead_company_id, p.id into v_lead, v_pship
    from public.agency_partner_candidate_proposals pr
    join public.agency_partner_request_shares ps on ps.id = pr.partner_share_id
    join public.agency_partnerships p on p.id = ps.partnership_id
   where pr.id = p_proposal_id and pr.status = 'proposed'
   for update of pr;
  if v_lead is null then raise exception 'proposal_not_open' using errcode = 'P0004'; end if;
  if not public.owns_company(v_lead) then raise exception 'not_owner' using errcode = '42501'; end if;
  update public.agency_partner_candidate_proposals
     set status = 'returned', return_reason = v_reason, decided_by = v_uid, decided_at = now(), updated_at = now()
   where id = p_proposal_id;
  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (v_uid, 'agency_partner_candidate_returned', 'agency_partner_candidate_proposals', p_proposal_id,
    jsonb_build_object('rule', 'decision 0033', 'partnership_id', v_pship, 'lead_company_id', v_lead,
                       'reason_given', v_reason is not null));
  return p_proposal_id;
end;
$$;

-- The PARTNER withdraws its own proposal before the lead decides.
create or replace function public.withdraw_partner_candidate_v1(p_proposal_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_partner uuid;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  select p.partner_company_id into v_partner
    from public.agency_partner_candidate_proposals pr
    join public.agency_partner_request_shares ps on ps.id = pr.partner_share_id
    join public.agency_partnerships p on p.id = ps.partnership_id
   where pr.id = p_proposal_id and pr.status = 'proposed'
   for update of pr;
  if v_partner is null then raise exception 'proposal_not_open' using errcode = 'P0004'; end if;
  if not public.owns_company(v_partner) then raise exception 'not_owner' using errcode = '42501'; end if;
  update public.agency_partner_candidate_proposals
     set status = 'withdrawn', decided_by = v_uid, decided_at = now(), updated_at = now()
   where id = p_proposal_id;
  return p_proposal_id;
end;
$$;

-- ── 7. The employer's decision: a partner's candidate carries the LEAD's term ─
create or replace function public.respond_agency_candidate_offer_v2(
  p_offer_id         uuid,
  p_decision         text,
  p_note             text default null,
  p_accepted_term_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_offer     public.agency_candidate_offers%rowtype;
  v_term_from uuid;
  v_term      uuid;
  v_result    uuid;
begin
  if v_uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;

  select * into v_offer from public.agency_candidate_offers where id = p_offer_id for update;
  if v_offer.id is null then raise exception 'offer_not_found' using errcode = '42501'; end if;
  if not public.owns_company(v_offer.client_company_id) then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  -- Whose term: always agency_company_id's, the client's agency of record (for a partner's candidate
  -- that is the lead); a partner's candidate also needs its partnership and share live to be accepted.
  v_term_from := v_offer.agency_company_id;
  if v_offer.partner_share_percent is not null and (v_offer.partner_share_id is not null or p_decision = 'accepted') then
    select p.lead_company_id into v_term_from
      from public.agency_partner_request_shares ps
      join public.agency_partnerships p on p.id = ps.partnership_id
     where ps.id = v_offer.partner_share_id
       and (p_decision <> 'accepted' or (ps.status = 'active' and p.status = 'active'));
    -- The same words as for any offer no longer open: the client is not told that a partner stood behind it.
    if v_term_from is null then raise exception 'offer_not_open' using errcode = 'P0004'; end if;
  end if;

  if p_decision = 'accepted' then
    select t.id into v_term
      from public.agency_placement_terms t
     where t.company_id = v_term_from and t.retired_at is null;
    -- The employer must accept the term they were shown, and only that one:
    -- a term changed since the page was read is refused, never assumed. So is
    -- one withdrawn without a replacement: no current term answers null only.
    if p_accepted_term_id is distinct from v_term then
      raise exception 'placement_term_not_accepted' using errcode = 'P0004';
    end if;
  end if;

  -- The decision and the booking are v1's, unchanged.
  v_result := public.respond_agency_candidate_offer_v1(p_offer_id, p_decision, p_note);

  if p_decision = 'accepted' and v_term is not null then
    update public.agency_candidate_offers
       set accepted_placement_term_id = v_term,
           placement_term_accepted_at = now()
     where id = p_offer_id;
    insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
    values (v_uid, 'agency_placement_term_accepted', 'agency_candidate_offers', p_offer_id,
      jsonb_build_object('term_id', v_term,
                         'term_company_id', v_term_from,
                         'agency_company_id', v_offer.agency_company_id,
                         'client_company_id', v_offer.client_company_id,
                         'partner_share_id', v_offer.partner_share_id));
  end if;

  return v_result;
end;
$$;

-- The accepted term must stay readable to the partner whose candidate it was accepted on, and the
-- lead's current term must be readable on the client's page (it already is: its clients read it).
-- The offer lookup runs as the definer: the partner can no longer read its own partner-offer rows
-- directly (R2 P2-3 below), and must still read the term accepted on them. It answers one yes/no
-- for the CALLER's own companies only; it returns no offer data.
create or replace function public.placement_term_accepted_for_caller_v1(p_term_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.agency_candidate_offers o
     where o.accepted_placement_term_id = p_term_id
       and (public.owns_company(o.client_company_id)
            or public.owns_company(public.agency_offer_owner_v1(o.agency_company_id, o.partner_share_id)))
  );
$$;
revoke all on function public.placement_term_accepted_for_caller_v1(uuid) from public, anon;
grant execute on function public.placement_term_accepted_for_caller_v1(uuid) to authenticated;

drop policy if exists agency_placement_terms_select on public.agency_placement_terms;
create policy agency_placement_terms_select on public.agency_placement_terms
  for select to authenticated
  using (
    (retired_at is null and public.caller_is_agency_client_v1(company_id))
    or public.owns_company(company_id)
    or public.placement_term_accepted_for_caller_v1(id)
    or public.is_admin()
  );

-- ── 8. Reads ───────────────────────────────────────────────────────────────
-- Both sides of the caller's partnerships, and live invitations addressed to the caller's e-mail.
create or replace function public.list_agency_partnerships_v1()
returns table (
  partnership_id        uuid,
  side                  text,
  lead_company_id       uuid,
  lead_name             text,
  partner_company_id    uuid,
  partner_name          text,
  invited_email         text,
  partner_share_percent numeric,
  status                text,
  created_at            timestamptz,
  decided_at            timestamptz,
  ended_at              timestamptz,
  expires_at            timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id,
         case when public.owns_company(p.lead_company_id) then 'lead'
              when p.partner_company_id is not null and public.owns_company(p.partner_company_id) then 'partner'
              else 'invited' end,
         p.lead_company_id, coalesce(lc.display_name, lc.legal_name),
         p.partner_company_id, coalesce(pc.display_name, pc.legal_name),
         case when public.owns_company(p.lead_company_id) then p.invited_email end,
         p.partner_share_percent, p.status, p.created_at, p.decided_at, p.ended_at, p.expires_at
    from public.agency_partnerships p
    join public.companies lc on lc.id = p.lead_company_id
    left join public.companies pc on pc.id = p.partner_company_id
   where public.owns_company(p.lead_company_id)
      or (p.partner_company_id is not null and public.owns_company(p.partner_company_id))
      or (p.status = 'pending' and p.expires_at > now()
          and lower(p.invited_email) = lower(coalesce((select auth.jwt()) ->> 'email', ''))
          and public.session_email_verified_v1())
   order by p.created_at desc
   limit 200;
$$;

-- The partner's view of the needs passed to it: what the lead's own list reads, no client identity.
create or replace function public.list_partner_shared_requests_v1()
returns table (
  partner_share_id      uuid,
  partnership_id        uuid,
  lead_name             text,
  request_id            uuid,
  role_text             text,
  country               text,
  status                text,
  partner_share_percent numeric,
  shared_at             timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select ps.id, p.id, coalesce(lc.display_name, lc.legal_name), s.request_id,
         r.role_or_work_type, r.country, r.status, p.partner_share_percent, ps.created_at
    from public.agency_partner_request_shares ps
    join public.agency_partnerships p on p.id = ps.partnership_id
    join public.companies lc on lc.id = p.lead_company_id
    join public.agency_client_request_shares s on s.id = ps.client_share_id
    join public.agency_client_connections c on c.id = s.connection_id
    join public.customer_requests r on r.id = s.request_id
   where ps.status = 'active' and p.status = 'active' and s.status = 'active' and c.status = 'active'
     and c.agency_company_id = p.lead_company_id
     and public.owns_company(p.partner_company_id)
   order by ps.created_at desc
   limit 200;
$$;

-- Both sides' view of the partner candidates: the lead reviews them, the partner follows its own.
-- The LEAD reads a pseudonym, professional facts (the 20261209233000 set) and the partner's note;
-- worker_id and the name are filled for it only once the worker ACCEPTED the booking (the worker's
-- consent, owner decision 2026-12-08). No client column on either side;
-- offer_status is only how far the forwarded candidate got (offered / accepted / declined / withdrawn).
create or replace function public.list_partner_candidate_proposals_v1()
returns table (
  proposal_id      uuid,
  partner_share_id uuid,
  request_id       uuid,
  side             text,
  counterpart_name text,
  worker_id        uuid,
  worker_name      text,
  note             text,
  status           text,
  return_reason    text,
  offer_id         uuid,
  offer_status     text,
  created_at       timestamptz,
  decided_at       timestamptz,
  identity_shown   boolean,
  experience_years integer,
  work_country     text,
  availability     text,
  available_from   date,
  languages        jsonb,
  skills           jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select pr.id, pr.partner_share_id, s.request_id,
         case when public.owns_company(p.lead_company_id) then 'lead' else 'partner' end,
         case when public.owns_company(p.lead_company_id)
              then coalesce(pc.display_name, pc.legal_name)
              else coalesce(lc.display_name, lc.legal_name) end,
         case when k.shown then pr.worker_id end,
         case when k.shown then wp.full_name
              else 'Candidate ' || upper(left(replace(pr.id::text, '-', ''), 6)) end,
         pr.note, pr.status, pr.return_reason,
         pr.offer_id, o.status, pr.created_at, pr.decided_at,
         k.shown, w.experience_years, w.current_location_country, w.availability_status, w.available_from,
         coalesce((select jsonb_agg(jsonb_build_object('lang', l.lang, 'level', l.level) order by l.lang)
                     from public.worker_languages l where l.worker_id = w.id), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object('slug', sk.slug, 'confirmed', coalesce(ws.verified, false)) order by sk.slug)
                     from public.worker_skills ws join public.skills sk on sk.id = ws.skill_id
                    where ws.worker_id = w.id and sk.is_active is not false), '[]'::jsonb)
    from public.agency_partner_candidate_proposals pr
    join public.agency_partner_request_shares ps on ps.id = pr.partner_share_id
    join public.agency_partnerships p on p.id = ps.partnership_id
    join public.agency_client_request_shares s on s.id = ps.client_share_id
    join public.companies lc on lc.id = p.lead_company_id
    left join public.companies pc on pc.id = p.partner_company_id
    left join public.workers w on w.id = pr.worker_id
    left join public.profiles wp on wp.id = w.profile_id
    left join public.agency_candidate_offers o on o.id = pr.offer_id
    -- The partner names its own proposed worker; the lead only after the worker's own yes.
    cross join lateral (
      select (not public.owns_company(p.lead_company_id))
             or exists (select 1 from public.booking_requests b
                         where b.id = o.booking_id and b.status = 'accepted') as shown) k
   where public.owns_company(p.lead_company_id)
      or (p.partner_company_id is not null and public.owns_company(p.partner_company_id))
   order by (pr.status = 'proposed') desc, pr.created_at desc
   limit 300;
$$;

-- The WORKER's own notice: each time their agency proposed them to another agency. Never the client,
-- never the note between the agencies (internal), never a commission.
create or replace function public.list_my_partner_proposals_v1()
returns table (
  proposal_id uuid,
  agency_name text,
  status      text,
  created_at  timestamptz,
  decided_at  timestamptz,
  booking_id  uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select pr.id, coalesce(nullif(btrim(pc.display_name), ''), nullif(btrim(pc.legal_name), ''), '-'),
         pr.status, pr.created_at, pr.decided_at,
         -- The booking it led to: the worker is told BEFORE accepting that another agency leads it.
         (select o.booking_id from public.agency_candidate_offers o where o.id = pr.offer_id)
    from public.agency_partner_candidate_proposals pr
    join public.workers w on w.id = pr.worker_id and w.profile_id = (select auth.uid())
    join public.agency_partner_request_shares ps on ps.id = pr.partner_share_id
    join public.agency_partnerships p on p.id = ps.partnership_id
    left join public.companies pc on pc.id = p.partner_company_id
   order by pr.created_at desc
   limit 200;
$$;
revoke all on function public.list_my_partner_proposals_v1() from public;
revoke all on function public.list_my_partner_proposals_v1() from anon;
grant execute on function public.list_my_partner_proposals_v1() to authenticated;

-- COMMISSIONS. Every accepted offer with an accepted term that involves the caller's agency, with the
-- caller's role, its share of the term, and whether the placement that makes it due has happened.
create or replace function public.agency_commission_rows_v1(p_agency_company_id uuid)
returns table (
  offer_id          uuid,
  agency_company_id uuid,
  role              text,
  counterpart_name  text,
  request_id        uuid,
  term_id           uuid,
  fee_amount        numeric,
  currency          text,
  share_percent     numeric,
  amount            numeric,
  placement_status  text,
  accepted_at       timestamptz,
  placed_at         timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select o.id, o.agency_company_id as agency, p.partner_company_id as partner, o.partner_share_percent as pct,
           round(t.fee_amount * o.partner_share_percent / 100, 2) as partner_amount,
           o.request_id, o.booking_id, o.client_company_id, o.placement_term_accepted_at,
           t.id as term_id, t.fee_amount, t.currency
      from public.agency_candidate_offers o
      join public.agency_placement_terms t on t.id = o.accepted_placement_term_id
      left join public.agency_partner_request_shares ps on ps.id = o.partner_share_id
      left join public.agency_partnerships p on p.id = ps.partnership_id
     where o.status = 'accepted'
  ),
  roles as (
    -- direct: the agency's own candidate on its own client
    select b.*, b.agency as me, 'direct'::text as role, null::uuid as counterpart, 100::numeric as share, b.fee_amount as due
      from base b where b.pct is null
    union all
    -- lead: a partner's candidate on the lead's client, also after the partner's company is gone. The
    -- lead's part is the rest of the fee, so the two parts always add up to it exactly.
    select b.*, b.agency, 'lead', b.partner, 100 - b.pct, b.fee_amount - b.partner_amount from base b where b.pct is not null
    union all
    -- partner: its candidate on the lead's client
    select b.*, b.partner, 'partner', b.agency, b.pct, b.partner_amount from base b where b.pct is not null and b.partner is not null
  )
  select r.id, r.me, r.role,
         coalesce(cc.display_name, cc.legal_name),
         r.request_id, r.term_id, r.fee_amount, r.currency, r.share,
         case when g.started_at is not null then r.due end,
         case when g.started_at is not null then 'placed'
              when bk.id is not null and bk.agency_offer_id is distinct from r.id then 'unresolved'
              when bk.status in ('declined', 'withdrawn', 'expired') then 'not_placed'
              else 'pending' end,
         r.placement_term_accepted_at, g.started_at
    from roles r
    left join public.companies cc on cc.id = r.counterpart
    left join public.booking_requests bk on bk.id = r.booking_id
    left join lateral (
      select ce.started_at
        from public.company_worker_engagements ce
       where ce.source_booking_id = r.booking_id and ce.started_at is not null
         -- An old booking two agencies' offers point at is nobody's placement until it is reconciled.
         and bk.agency_offer_id = r.id
       order by ce.started_at limit 1) g on true
   where public.owns_company(r.me)
     and (p_agency_company_id is null or r.me = p_agency_company_id);
$$;
-- Only the definer RPCs below may consume the uncapped row set.
revoke all on function public.agency_commission_rows_v1(uuid) from public, anon, authenticated, service_role;

-- Preserve the existing cross-agency list of the newest 500 rows of EACH authorized agency.
create or replace function public.list_agency_commissions_v1()
returns table (
  offer_id          uuid,
  agency_company_id uuid,
  role              text,
  counterpart_name  text,
  request_id        uuid,
  term_id           uuid,
  fee_amount        numeric,
  currency          text,
  share_percent     numeric,
  amount            numeric,
  placement_status  text,
  accepted_at       timestamptz,
  placed_at         timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.offer_id, c.agency_company_id, c.role, c.counterpart_name, c.request_id, c.term_id,
         c.fee_amount, c.currency, c.share_percent, c.amount, c.placement_status, c.accepted_at, c.placed_at
    from (
      select r.*, row_number() over (partition by r.agency_company_id
                                    order by r.accepted_at desc nulls last, r.offer_id, r.role) as n
        from public.agency_commission_rows_v1(null) r
    ) c
   where c.n <= 500
   order by c.accepted_at desc nulls last, c.offer_id, c.role;
$$;

-- The selected agency's recent activity and complete amounts due use one snapshot.
create or replace function public.agency_commission_ledger_v1(p_agency_company_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with scoped as materialized (
    select c.* from public.agency_commission_rows_v1(p_agency_company_id) c
     where p_agency_company_id is not null and c.agency_company_id = p_agency_company_id
  ),
  recent as (
    select * from scoped order by accepted_at desc nulls last, offer_id, role limit 500
  ),
  due as (
    select currency, sum(amount) as amount from scoped where amount is not null group by currency
  )
  select jsonb_build_object(
    'commissions', coalesce((select jsonb_agg(to_jsonb(r) order by r.accepted_at desc nulls last, r.offer_id, r.role)
                                from recent r), '[]'::jsonb),
    'due', coalesce((select jsonb_object_agg(currency, amount) from due), '{}'::jsonb)
  );
$$;

-- ── 9. GDPR: who invited, decided, ended or passed ─────────────────────────
do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is null then
    return;
  end if;
  insert into public.privacy_erasure_registry_v3
    (schema_name, table_name, column_name, parent, fk_rule_expected, treatment, decided_by, legal_review, legal_basis, note) values
  ('public', 'agency_partnerships', 'invited_by', 'profiles', 'set null', 'set_null', 'engineering', false,
   'Art. 17(3)(e): the share two agencies agreed is part of both companies'' record; without the id it names nobody',
   'the lead agency owner who sent the invitation'),
  ('public', 'agency_partnerships', 'decided_by', 'profiles', 'set null', 'set_null', 'engineering', false,
   'Art. 17(3)(e): as above', 'the invited agency owner who accepted or declined'),
  ('public', 'agency_partnerships', 'ended_by', 'profiles', 'set null', 'set_null', 'engineering', false,
   'Art. 17(3)(e): as above', 'the agency owner who ended the partnership'),
  ('public', 'agency_partner_request_shares', 'shared_by', 'profiles', 'set null', 'set_null', 'engineering', false,
   'Art. 17(3)(e): which need was passed to whom is part of both companies'' record; without the id it names nobody',
   'the lead agency owner who passed the need'),
  ('public', 'agency_partner_request_shares', 'revoked_by', 'profiles', 'set null', 'set_null', 'engineering', false,
   'Art. 17(3)(e): as above', 'the agency owner who took the need back'),
  ('public', 'agency_partner_candidate_proposals', 'proposed_by', 'profiles', 'set null', 'set_null', 'engineering', false,
   'Art. 17(3)(e): which candidate a partner proposed to the lead is part of both companies'' record; without the id it names nobody',
   'the partner agency owner who proposed the candidate'),
  ('public', 'agency_partner_candidate_proposals', 'decided_by', 'profiles', 'set null', 'set_null', 'engineering', false,
   'Art. 17(3)(e): as above', 'the agency owner who forwarded, returned or withdrew the proposal'),
  ('public', 'agency_partner_candidate_proposals', 'worker_id', 'workers', 'cascade', 'allow_cascade', 'engineering', false,
   'Art. 17(1)(a)/(b): a proposal of the person between two agencies, never seen by a client; deleted with them. A forwarded proposal''s client offer keeps agency_candidate_offers'' own rule',
   'the person a partner agency proposed to the lead')
  on conflict (schema_name, table_name, column_name) do nothing;
  if to_regclass('public.privacy_erasure_value_rules_v3') is not null then
    -- The partnership invitation is addressed to a person: on their erasure the address is replaced
    -- by the sentinel, as for agency_client_connections.invited_email; the agencies keep the fact.
    insert into public.privacy_erasure_value_rules_v3
      (schema_name, table_name, column_name, match, treatment, decided_by, legal_review, scrub_columns, note) values
      ('public', 'agency_partnerships', 'invited_email', 'email_exact', 'pseudonymise_value', 'engineering', false, null,
       'B2B partnership invitation addressed to the person')
    on conflict do nothing;
  end if;
end $$;
-- ─────────────────────────────────────────────────────────────────────────

-- A SECURITY DEFINER function never inherits a default EXECUTE grant: state each.
revoke all on function public.invite_agency_partner_v1(uuid, text, numeric) from public;
revoke all on function public.invite_agency_partner_v1(uuid, text, numeric) from anon;
grant execute on function public.invite_agency_partner_v1(uuid, text, numeric) to authenticated;
revoke all on function public.accept_agency_partnership_v1(uuid, uuid) from public;
revoke all on function public.accept_agency_partnership_v1(uuid, uuid) from anon;
grant execute on function public.accept_agency_partnership_v1(uuid, uuid) to authenticated;
revoke all on function public.decline_agency_partnership_v1(uuid) from public;
revoke all on function public.decline_agency_partnership_v1(uuid) from anon;
grant execute on function public.decline_agency_partnership_v1(uuid) to authenticated;
revoke all on function public.end_agency_partnership_v1(uuid) from public;
revoke all on function public.end_agency_partnership_v1(uuid) from anon;
grant execute on function public.end_agency_partnership_v1(uuid) to authenticated;
revoke all on function public.share_request_with_partner_v1(uuid, uuid) from public;
revoke all on function public.share_request_with_partner_v1(uuid, uuid) from anon;
grant execute on function public.share_request_with_partner_v1(uuid, uuid) to authenticated;
revoke all on function public.unshare_request_with_partner_v1(uuid) from public;
revoke all on function public.unshare_request_with_partner_v1(uuid) from anon;
grant execute on function public.unshare_request_with_partner_v1(uuid) to authenticated;
revoke all on function public.propose_partner_candidate_v1(uuid, uuid, text) from public;
revoke all on function public.propose_partner_candidate_v1(uuid, uuid, text) from anon;
grant execute on function public.propose_partner_candidate_v1(uuid, uuid, text) to authenticated;
revoke all on function public.forward_partner_candidate_v1(uuid, text) from public;
revoke all on function public.forward_partner_candidate_v1(uuid, text) from anon;
grant execute on function public.forward_partner_candidate_v1(uuid, text) to authenticated;
revoke all on function public.return_partner_candidate_v1(uuid, text) from public;
revoke all on function public.return_partner_candidate_v1(uuid, text) from anon;
grant execute on function public.return_partner_candidate_v1(uuid, text) to authenticated;
revoke all on function public.withdraw_partner_candidate_v1(uuid) from public;
revoke all on function public.withdraw_partner_candidate_v1(uuid) from anon;
grant execute on function public.withdraw_partner_candidate_v1(uuid) to authenticated;
revoke all on function public.respond_agency_candidate_offer_v2(uuid, text, text, uuid) from public;
revoke all on function public.respond_agency_candidate_offer_v2(uuid, text, text, uuid) from anon;
grant execute on function public.respond_agency_candidate_offer_v2(uuid, text, text, uuid) to authenticated;
-- v1 is already closed to signed-in callers (20261210120000). ORDER: deploy the app, then apply
-- 20261210120000, then this file.
revoke all on function public.list_agency_partnerships_v1() from public;
revoke all on function public.list_agency_partnerships_v1() from anon;
grant execute on function public.list_agency_partnerships_v1() to authenticated;
revoke all on function public.list_partner_shared_requests_v1() from public;
revoke all on function public.list_partner_shared_requests_v1() from anon;
grant execute on function public.list_partner_shared_requests_v1() to authenticated;
revoke all on function public.list_partner_candidate_proposals_v1() from public;
revoke all on function public.list_partner_candidate_proposals_v1() from anon;
grant execute on function public.list_partner_candidate_proposals_v1() to authenticated;
revoke all on function public.list_agency_commissions_v1() from public;
revoke all on function public.list_agency_commissions_v1() from anon;
grant execute on function public.list_agency_commissions_v1() to authenticated;
revoke all on function public.agency_commission_ledger_v1(uuid) from public;
revoke all on function public.agency_commission_ledger_v1(uuid) from anon;
grant execute on function public.agency_commission_ledger_v1(uuid) to authenticated;

commit;
