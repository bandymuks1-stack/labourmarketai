-- 20261129130000_unconfirmed_company_public_needs_v1
--
-- @human-gate-approved (acknowledgement only: RED — a new anon-reachable SECURITY DEFINER
--   reader, a SECURITY DEFINER body replace of the worker board, three new SECURITY DEFINER
--   doors, a new RLS table and GRANT/REVOKE. Owner decision V-1, 2026-11-12. NOT applied.
--   Production apply is a separate owner approval via Supabase MCP apply_migration only —
--   never `supabase db push`.)
--
-- ── OWNER DECISION V-1 (2026-11-12) ──────────────────────────────────────
-- Until now a worker saw a company's need only when the company was VERIFIED.
-- Owner principle (variant C, approved 2026-11-12): a need of an UNCONFIRMED company may be
-- shown — to workers and to signed-out visitors — only when ALL hold:
--   (1) the company itself explicitly chose "Publish publicly" for THAT need (default off);
--   (2) the required data is filled; (3) the automated quality and security checks pass;
--   (4) a suspicious posting is held for an operator; (5) it is labelled "Company not
--   confirmed" and never carries a verification badge (SEP-3); (6) no private company or user
--   data is exposed; (7) the EXISTING visibility of verified companies' needs is unchanged:
--   still the worker board only, never the signed-out reader.
-- Nothing becomes public retroactively: no publication row exists for any existing need.
--
-- ── ONE RULE, ONE PLACE ──────────────────────────────────────────────────
-- `need_public_state_v1(request_id)` is the ONLY place that decides whether a need may be
-- shown and how. Every read path calls it:
--   list_open_demand_for_workers()          worker board, web chat find-work, MCP work_find
--   list_public_company_needs_v1(...)       public /jobs section, MCP jobs_search (anon too)
--   get_my_need_public_states_v1(ids)       the company's own "waiting for review" readback
--   list_need_public_review_queue_v1()      the operator queue
--   decide_need_public_review_v1(...)       the operator decision (binds to the content)
-- States (closed set):
--   not_listed          not a submitted demand-kind need, or no company — never shown
--   verified            the company is verified — worker board exactly as before (badge
--                       unchanged); NOT on the signed-out reader
--   not_published       unconfirmed company, the company has not chosen "Publish publicly"
--                       (the default) or withdrew it — not shown, not in the operator queue
--   unconfirmed_public  unconfirmed company, published, every check passed (or an operator
--                       approved this exact content) — shown, labelled "Company not confirmed"
--   held_incomplete     a required field is missing — not shown, waits for the company/operator
--   held_review         an antispam / security check tripped — not shown, waits for an operator
--   rejected            an operator rejected this exact content — not shown
-- A verified company's needs are NOT re-screened: nothing visible today becomes invisible.
--
-- ── THE CHECKS (deterministic, no AI, no network) ────────────────────────
-- Required: role (>= 2 chars), country (ISO-2), a place, the company's name, the company's
--   country, and a company that is past 'draft' (activated by its owner).
-- On the text that is SHOWN (role, place, company name): a link or bare domain, an e-mail
--   address, a phone number, a messenger contact channel, or an advertising pitch. The link and
--   pitch lists are the ones the public intake already uses (lib/staffing/intake-advertising.ts).
-- On the text that is NOT shown (title, summary, notes): an advertising pitch only — a company
--   may legitimately write its own phone in its private notes.
-- Rate and duplicate: decided on the server time of each need's first PUBLICATION (never on a
--   column the company can write), and only among published needs.
-- Disposable e-mail: the poster's sign-in address is on a disposable-mail domain.
--
-- ── OPERATOR DECISIONS ───────────────────────────────────────────────────
-- `customer_request_public_reviews` (append-only; RLS on, no policy, no client grant) holds
-- each decision with the md5 of the content it judged. A later edit of what is shown changes
-- the hash, so an approval never carries over to new text — the need is screened again.
-- WHY A NEW TABLE (doctrine §2 canonical check): `customer_requests` is writable by its owner
-- under RLS (0028 customer_requests_update), so an approval stored on that row could be set by
-- the company itself; `customer_requests.status` is the company's own lifecycle (draft ->
-- submitted -> closed, transition-guarded). The decision is the operator's act and evidence of
-- who allowed what, when — so it is its own append-only row, readable only through the doors
-- below. No translation columns, no denormalized names.
--
-- ── THE COMPANY'S CHOICE (customer_request_publications) ─────────────────
-- Append-only publish / withdraw events per need. The latest event decides; no event = not
-- published. Set only through set_need_public_publication_v1 by the need's author or an
-- active owner / administrator / manager of its organization. RLS on, no policy, no
-- client grant: a company cannot write the row directly, and nobody else can read it.
--
-- ── WHAT A SIGNED-OUT VISITOR RECEIVES (list_public_company_needs_v1) ────
-- id, role_text, country, location_label, team_size, start_period, created_at, company_name,
-- company_confirmed (always false: only unconfirmed, published, admitted needs are returned).
-- Never: contact e-mail/phone, the poster, title, summary, notes, payload, pay, registration
-- code, website, address. Max 50 rows, bounded inputs. Synthetic QA fixtures never returned.
--
-- ── BOUNDED COST (R2 re-review of e35a196) ───────────────────────────────
-- Target: 5,000 published needs among 50,000, signed-out call under 1 s (PG16 proof:
-- scripts/db-proof/unconfirmed-company-public-needs-v1.sh, worst of 10 calls per plan mode).
--   * duplicate check: an index probe on an immutable summary key (customer_requests_need_
--     summary_key_idx), never a comparison against every publication;
--   * rate check: one organization's own publish events (organization key set from the need
--     by trigger; index on organization, need, time), stopped at the 6th;
--   * signed-out reader: evaluates the rule lazily for at most 500 candidates, taken
--     round-robin by organization (one organization's flood cannot empty the page), and stops
--     at 50 admitted; returns them newest first;
--   * worker board: the same lazy walk newest first over a candidate superset, stopping at its
--     100 rows, examining at most 100 candidates of one organization and 2,000 in all; the
--     projection is built for 100 rows only.
--
-- Rollback: supabase/rollbacks/20261129130000_unconfirmed_company_public_needs_v1.down.sql

begin;

set local lock_timeout = '5s';

-- ── 1. Operator decisions (append-only) ──────────────────────────────────
create table if not exists public.customer_request_public_reviews (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid not null references public.customer_requests(id) on delete cascade,
  decision     text not null check (decision in ('approved', 'rejected')),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{32}$'),
  reason       text check (reason is null or char_length(reason) <= 500),
  decided_by   uuid references public.profiles(id) on delete set null,
  decided_at   timestamptz not null default now()
);

comment on table public.customer_request_public_reviews is
  'Operator decisions on whether a need of an unconfirmed company may be shown publicly (owner decision V-1, 2026-11-12). Append-only; each row binds to the md5 of the content it judged. Read and written only by need_public_state_v1 and the review doors.';

-- @plan-cache-proof: n/a — the decision lookup index serves one equality probe per need (request_id + content_hash) on a table that starts empty and grows by operator clicks; no RPC term or search plan depends on it.
create index if not exists customer_request_public_reviews_request_idx
  on public.customer_request_public_reviews (request_id, decided_at desc);

alter table public.customer_request_public_reviews enable row level security;
revoke all on public.customer_request_public_reviews from public, anon, authenticated, service_role;

-- GDPR erasure v3 registry: the operator is an ACTOR on a decision about a NEED (never its
-- subject); the reference is nullable and severed by NULL with the account.
do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is null then
    return;
  end if;
  insert into public.privacy_erasure_registry_v3
    (schema_name, table_name, column_name, parent, fk_rule_expected, treatment, decided_by, legal_review, legal_basis, note) values
  ('public', 'customer_request_public_reviews', 'decided_by', 'profiles', 'set null', 'set_null', 'engineering', false,
   'nullable reference; severed by NULL',
   'FK already SET NULL; the operator is an actor on a need decision, never its subject')
  on conflict (schema_name, table_name, column_name) do nothing;
end $$;

-- ── 1b. The company's explicit per-need choice (append-only) ─────────────
create table if not exists public.customer_request_publications (
  id         uuid primary key default gen_random_uuid(),
  -- Commit-order-safe ordering: one global sequence, assigned at insert (R2 P3-5).
  seq        bigint generated always as identity,
  request_id uuid not null references public.customer_requests(id) on delete cascade,
  action     text not null check (action in ('publish', 'withdraw')),
  actor_id   uuid references public.profiles(id) on delete set null,
  -- Wall clock of the insert (not the transaction start), server-set.
  created_at timestamptz not null default clock_timestamp(),
  -- The need's organization at the moment of the event, set by the insert trigger below from
  -- the need itself (never by the caller). Keys the rate check to one organization's own
  -- publications (R2 P2: bounded cost). An organization, not a person; no FK on purpose — it
  -- is a snapshot, and the row is removed with its need.
  organization_id uuid
);

-- Re-apply over a table kept by the rollback (evidence) adds the key if it is missing.
alter table public.customer_request_publications add column if not exists organization_id uuid;

comment on table public.customer_request_publications is
  'The company''s explicit "Publish publicly" choice per need of an unconfirmed company (owner principle C, 2026-11-12). Append-only publish/withdraw events; the latest decides; none = not published. Written only by set_need_public_publication_v1, read only by need_public_state_v1.';

-- @plan-cache-proof: n/a — one latest-event probe per need on a table that grows by explicit company clicks; no search plan depends on it.
create index if not exists customer_request_publications_request_idx
  on public.customer_request_publications (request_id, seq desc);
-- @plan-cache-proof: n/a — serves the 24 h rate window of ONE organization inside need_public_state_v1 (bounded by that organization's own publications, see the PG16 timing proof); no search plan.
create index if not exists customer_request_publications_org_request_idx
  on public.customer_request_publications (organization_id, request_id, created_at) where action = 'publish';

alter table public.customer_request_publications enable row level security;
revoke all on public.customer_request_publications from public, anon, authenticated, service_role;

do $$
begin
  if to_regclass('public.privacy_erasure_registry_v3') is null then
    return;
  end if;
  insert into public.privacy_erasure_registry_v3
    (schema_name, table_name, column_name, parent, fk_rule_expected, treatment, decided_by, legal_review, legal_basis, note) values
  ('public', 'customer_request_publications', 'actor_id', 'profiles', 'set null', 'set_null', 'engineering', false,
   'nullable reference; severed by NULL',
   'FK already SET NULL; the person is an actor on a need publication choice, never its subject')
  on conflict (schema_name, table_name, column_name) do nothing;
end $$;

-- ── 1c. Both histories are append-only (R2 P3-7) ─────────────────────────
-- No UPDATE except the erasure executor blanking the person reference (actor_id / decided_by
-- -> NULL with every other column unchanged). No DELETE while the need still exists: the only
-- delete is the FK cascade when the need itself is deleted (erasure / operator delete).
create or replace function public.need_public_history_append_only_v1()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if tg_op = 'UPDATE' then
    -- The person reference column differs per table; it is named by tg_table_name and read
    -- through jsonb only, so a row of one table never touches the other's column (R2 re-review:
    -- plpgsql does not short-circuit AND, and new.actor_id on a decision row raised).
    declare
      v_col text := case tg_table_name
                      when 'customer_request_publications' then 'actor_id'
                      when 'customer_request_public_reviews' then 'decided_by'
                    end;
    begin
      if v_col is not null
         and (to_jsonb(new) ->> v_col) is null
         and (to_jsonb(old) ->> v_col) is not null
         and (to_jsonb(new) - v_col) = (to_jsonb(old) - v_col) then
        return new;  -- erasure: the person reference blanked, nothing else changed
      end if;
    end;
    raise exception 'append_only' using errcode = '42501';
  end if;
  -- DELETE: allowed only as the cascade of the need's own deletion.
  if exists (select 1 from public.customer_requests r where r.id = old.request_id) then
    raise exception 'append_only' using errcode = '42501';
  end if;
  return old;
end
$function$;

revoke all on function public.need_public_history_append_only_v1() from public, anon, authenticated, service_role;

-- The organization key of an event comes from the need itself, whatever the caller sent.
create or replace function public.need_publication_set_organization_v1()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  new.organization_id := (select r.organization_id from public.customer_requests r where r.id = new.request_id);
  return new;
end
$function$;

revoke all on function public.need_publication_set_organization_v1() from public, anon, authenticated, service_role;

drop trigger if exists customer_request_publications_set_organization on public.customer_request_publications;
create trigger customer_request_publications_set_organization
  before insert on public.customer_request_publications
  for each row execute function public.need_publication_set_organization_v1();

drop trigger if exists customer_request_publications_append_only on public.customer_request_publications;
create trigger customer_request_publications_append_only
  before update or delete on public.customer_request_publications
  for each row execute function public.need_public_history_append_only_v1();

drop trigger if exists customer_request_public_reviews_append_only on public.customer_request_public_reviews;
create trigger customer_request_public_reviews_append_only
  before update or delete on public.customer_request_public_reviews
  for each row execute function public.need_public_history_append_only_v1();

-- ── 2. Deterministic text checks ─────────────────────────────────────────
-- Returns the closed flags the text trips: link | email | phone | contact_channel | pitch.
create or replace function public.need_public_text_flags_v1(p_text text)
returns text[]
language sql
immutable
parallel safe
set search_path to ''
as $function$
  select pg_catalog.array_remove(array[
    case when coalesce(p_text, '') ~* '(https?://|\mwww\.|\m[a-z0-9-]+\.(com|org|net|io|ai|co|app|biz|info|shop|site|online|world|top|xyz)\M)'
         then 'link' end,
    case when coalesce(p_text, '') ~* '[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}'
         then 'email' end,
    case when coalesce(p_text, '') ~ '(\+[0-9][0-9 ().-]{6,}[0-9])|(\m[0-9]{3}[ .-]?[0-9]{3}[ .-]?[0-9]{3,4}\M)'
         then 'phone' end,
    case when coalesce(p_text, '') ~* '\m(whats ?app|telegram|viber|signal me|wechat)\M'
         then 'contact_channel' end,
    case when coalesce(p_text, '') ~* '(freeb2bdata|companyscout|\mb2b data\M|\mlead finder\M|[0-9][0-9.,]*\s*(million|mln)\s+(companies|people|contacts|emails|leads)|\mverified e-?mails?\M|\munlimited (csv )?exports?\M|\mexport (it|them) to csv\M|\mlifetime (access|seat|deal)\M|\mclaim your (lifetime )?seat\M|\mearn [0-9]+% commission|\munsubscribe\M|\mrank (on|in) google\M|\mguest posts?\M|\mdatabase of ([0-9.,]+\s*(million|mln)?\s*)?(companies|businesses|contacts|leads)\M|\m(lead|e-?mail|contact) lists?\M|\mopt[- ]out\M)'
         then 'pitch' end
  ], null::text)
$function$;

-- A small closed list of disposable-mail domains (exact domain or a subdomain of one).
create or replace function public.is_disposable_email_domain_v1(p_email text)
returns boolean
language sql
immutable
parallel safe
set search_path to ''
as $function$
  select coalesce(
    (select bool_or(d = dom or d like '%.' || dom)
       from (select pg_catalog.lower(pg_catalog.split_part(coalesce(p_email, ''), '@', 2)) as d) x,
            pg_catalog.unnest(array[
              'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com',
              '10minutemail.com', 'temp-mail.org', 'tempmail.com', 'tempmail.net', 'tempail.com',
              'yopmail.com', 'trashmail.com', 'getnada.com', 'dispostable.com', 'maildrop.cc',
              'throwawaymail.com', 'fakeinbox.com', 'mintemail.com', 'emailondeck.com',
              'mohmal.com', 'burnermail.io', 'spamgourmet.com', 'mailnesia.com', 'mailcatch.com',
              'moakt.com', 'tempr.email', 'discard.email', 'mytemp.email', 'grr.la'
            ]) as dom
      where x.d <> ''),
    false)
$function$;

-- The duplicate-check key of a summary: md5 of the trimmed, lower-cased, whitespace-collapsed
-- text, or NULL when it is too short to compare (< 40 characters). Immutable, so it can key an
-- index: the duplicate check is an index probe, never a comparison against every need (R2 P2).
create or replace function public.need_summary_key_v1(p_summary text)
returns text
language sql
immutable
parallel safe
set search_path to ''
as $function$
  select case
           when pg_catalog.char_length(pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_summary, '')), '\s+', ' ', 'g'))) >= 40
           then pg_catalog.md5(pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_summary, '')), '\s+', ' ', 'g')))
         end
$function$;

-- EXECUTE stays with the default grant ON PURPOSE: an index expression is evaluated as the
-- writing role on every insert / update of customer_requests, so revoking it would break every
-- need write. The function is pure (md5 of its own argument) and reads no table.

-- @plan-cache-proof: n/a — serves one equality probe per published need inside need_public_state_v1 (the duplicate check); no RPC search term reaches it. Timing: scripts/db-proof/unconfirmed-company-public-needs-v1.sh (50,000 needs / 5,000 published).
create index if not exists customer_requests_need_summary_key_idx
  on public.customer_requests (public.need_summary_key_v1(need_summary))
  where public.need_summary_key_v1(need_summary) is not null;

-- ── 3. THE ONE RULE ──────────────────────────────────────────────────────
create or replace function public.need_public_state_v1(p_request_id uuid)
returns table(state text, reasons text[], company_confirmed boolean, content_hash text)
language plpgsql
stable
set search_path to 'public'
as $function$
declare
  r           public.customer_requests%rowtype;
  c           public.companies%rowtype;
  v_loc       text;
  v_name      text;
  v_hash      text;
  v_reasons   text[] := '{}';
  v_missing   boolean;
  v_shown     text[];
  v_private   text[];
  v_decision  text;
  v_email     text;
  v_summary   text;
  v_published boolean;
  v_first_pub timestamptz;
  v_rate      bigint;
begin
  select * into r from public.customer_requests x where x.id = p_request_id;
  if not found
     or r.status <> 'submitted'
     or not (r.kind is null or r.kind in ('company_request', 'buyer_request')) then
    return query select 'not_listed'::text, '{}'::text[], false, null::text;
    return;
  end if;

  select * into c from public.companies x
   where x.id = public.demand_company_id_v1(r.organization_id, r.profile_id);
  if not found then
    return query select 'not_listed'::text, '{}'::text[], false, null::text;
    return;
  end if;

  -- A verified company is shown exactly as before; it is not re-screened.
  if c.verification_status = 'verified' then
    return query select 'verified'::text, '{}'::text[], true, null::text;
    return;
  end if;

  -- THE COMPANY'S CHOICE FIRST (principle C; R2 P2-4): the latest publish / withdraw event,
  -- ordered by the server sequence. Not published -> nothing else is computed.
  v_published := coalesce(
    (select p.action = 'publish'
       from public.customer_request_publications p
      where p.request_id = r.id
      order by p.seq desc
      limit 1),
    false);
  if not v_published then
    return query select 'not_published'::text, '{}'::text[], false, null::text;
    return;
  end if;
  -- Server time of the need's FIRST publication — the ordering the checks trust (R2 P2-3);
  -- customer_requests.created_at is writable by its owner and is never used here.
  select min(p.created_at) into v_first_pub
    from public.customer_request_publications p
   where p.request_id = r.id and p.action = 'publish';

  v_loc := coalesce(
    (select nullif(trim(coalesce(cdl.city, cdl.location_label)), '')
       from public.company_demand_locations cdl
      where cdl.request_id = r.id and cdl.active
      order by cdl.updated_at desc
      limit 1),
    nullif(trim(r.location), ''));
  v_name := coalesce(nullif(trim(c.display_name), ''), nullif(trim(c.legal_name), ''));
  -- Every field a reader returns is inside the hash an approval binds to (R2 P1-2).
  v_hash := md5(concat_ws(chr(31), r.title, r.role_or_work_type, r.need_summary, r.notes,
                          v_loc, r.country, v_name, r.start_period, r.team_size::text));

  -- (1) required fields and an activated company
  if char_length(coalesce(trim(r.role_or_work_type), '')) < 2 then v_reasons := v_reasons || 'missing_role'::text; end if;
  if coalesce(r.country, '') !~ '^[A-Z]{2}$' then v_reasons := v_reasons || 'missing_country'::text; end if;
  if v_loc is null then v_reasons := v_reasons || 'missing_location'::text; end if;
  if v_name is null then v_reasons := v_reasons || 'missing_company_name'::text; end if;
  if nullif(trim(coalesce(c.country, '')), '') is null then v_reasons := v_reasons || 'missing_company_country'::text; end if;
  if c.verification_status = 'draft' then v_reasons := v_reasons || 'company_draft'::text; end if;
  v_missing := cardinality(v_reasons) > 0;
  -- A company whose own automated checks have NOT passed is never published automatically:
  -- the need is held for an operator (owner rule, as relayed for R2 P3-8).
  if c.verification_status = 'needs_checks' then v_reasons := v_reasons || 'company_checks_pending'::text; end if;

  -- (2) every free-text field a reader returns is screened (R2 P1-2: start_period too)
  v_shown := public.need_public_text_flags_v1(concat_ws(' ', r.role_or_work_type, v_loc, v_name, r.start_period));
  v_reasons := v_reasons || v_shown;
  -- the text that is not shown: an advertising pitch only
  v_private := public.need_public_text_flags_v1(concat_ws(' ', r.title, r.need_summary, r.notes));
  if 'pitch' = any(v_private) and not ('pitch' = any(v_shown)) then
    v_reasons := v_reasons || 'pitch'::text;
  end if;

  -- (3) rate: more than 5 needs of one organization first PUBLISHED within the 24 h up to this
  --     need's first publication — server times only (R2 P2-3).
  -- Driven from THIS organization's own publish events (index on organization, need, time,
  -- read in need order), grouped per need and stopped at the 6th in the window: bounded by one organization's own
  -- activity, never by the whole window or all needs (R2 P2, 5,000 published among 50,000).
  -- A need without an organization cannot be published by the door (it requires membership);
  -- its branch counts the poster's own needs and is kept only for completeness.
  if r.organization_id is not null then
    select count(*) into v_rate from (
      select p.request_id
        from public.customer_request_publications p
        join public.customer_requests o on o.id = p.request_id
       where p.organization_id = r.organization_id
         and p.action = 'publish'
         and p.created_at >  v_first_pub - interval '24 hours'
         and p.created_at <= v_first_pub
         and (o.kind is null or o.kind in ('company_request', 'buyer_request'))
       group by p.request_id
       limit 6) w;
  else
    select count(*) into v_rate from (
      select 1
        from public.customer_requests o
       where o.profile_id = r.profile_id
         and o.organization_id is null
         and (o.kind is null or o.kind in ('company_request', 'buyer_request'))
         and exists (select 1 from public.customer_request_publications p
                      where p.request_id = o.id
                        and p.action = 'publish'
                        and p.created_at >  v_first_pub - interval '24 hours'
                        and p.created_at <= v_first_pub)
       limit 6) w;
  end if;
  if v_rate > 5 then
    v_reasons := v_reasons || 'rate'::text;
  end if;

  -- (4) duplicate: the same summary first PUBLISHED EARLIER (server time) by another
  --     organization. Only published needs count (R2 P2-3/P2-4). An index probe on the summary
  --     key finds the needs with the same text; each is checked for an earlier publication.
  v_summary := public.need_summary_key_v1(r.need_summary);
  if v_summary is not null and exists (
       select 1
         from public.customer_requests o
         cross join lateral (
           select min(p.created_at) as first_pub
             from public.customer_request_publications p
            where p.request_id = o.id and p.action = 'publish') op
        where public.need_summary_key_v1(o.need_summary) = v_summary
          and o.id <> r.id
          and o.status = 'submitted'
          and coalesce(o.organization_id, o.profile_id) <> coalesce(r.organization_id, r.profile_id)
          and op.first_pub is not null
          and (op.first_pub < v_first_pub or (op.first_pub = v_first_pub and o.id < r.id))) then
    v_reasons := v_reasons || 'duplicate_text'::text;
  end if;

  -- (5) disposable sign-in e-mail of the poster
  select u.email into v_email from auth.users u where u.id = r.profile_id;
  if public.is_disposable_email_domain_v1(v_email) then
    v_reasons := v_reasons || 'disposable_email'::text;
  end if;

  -- An operator's decision on THIS content. It can lift a check, never a missing required
  -- field or a draft company (R2 P3-6), and never the company's choice (checked above).
  select d.decision into v_decision
    from public.customer_request_public_reviews d
   where d.request_id = r.id and d.content_hash = v_hash
   order by d.decided_at desc, d.id desc
   limit 1;

  return query select
    case
      when v_decision = 'rejected' then 'rejected'
      when v_missing then 'held_incomplete'
      when v_decision = 'approved' then 'unconfirmed_public'
      when cardinality(v_reasons) = 0 then 'unconfirmed_public'
      else 'held_review'
    end::text,
    v_reasons,
    false,
    v_hash;
end
$function$;

-- Internal: called only from inside the SECURITY DEFINER doors below (as their owner).
revoke all on function public.need_public_text_flags_v1(text) from public, anon, authenticated, service_role;
revoke all on function public.is_disposable_email_domain_v1(text) from public, anon, authenticated, service_role;
revoke all on function public.need_public_state_v1(uuid) from public, anon, authenticated, service_role;

-- ── 4. Worker board — the verified-only join becomes the one rule ────────
-- Same signature, same columns, same caller gate, filters, projection, LIMIT and grants as
-- 20261029190000 (production md5 recorded there). Three changes only:
--   * the company join no longer requires verification; the WHERE admits
--     need_public_state_v1 in ('verified', 'unconfirmed_public');
--   * route_status says which: 'approved_direct_partner' (verified, as before) or
--     'unconfirmed_company' (labelled, never badged);
--   * bounded cost (R2 P2, R3 P2): a newest-first walk over a superset of candidates applies
--     the rule and the fixture filter lazily and stops at 100 rows; it examines at most the
--     100 newest candidates of any one organization and 2,000 candidates in all, so no
--     account can make a call walk without end. The original statement then runs for those
--     ids only, same order — and the projection (skills, locations, structured) is built for
--     100 rows instead of every candidate.
-- The return type is unchanged, so CREATE OR REPLACE keeps the one dependant policy
-- (demand_interest_signals_worker_insert) untouched.
CREATE OR REPLACE FUNCTION public.list_open_demand_for_workers()
 RETURNS TABLE(id uuid, role_text text, country text, team_size integer, start_period text, accommodation text, created_at timestamp with time zone, company_name text, route_status text, location_label text, transport text, required_tools text[], structured jsonb, need_skill_slugs text[], need_skill_source text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid      uuid := auth.uid();
  v_worker uuid;
  v_sees_fixtures boolean;
  -- V-1 BOUNDED COST (R2 P2): the rule is evaluated lazily, newest first, only until the
  -- board's 100 rows are found (same filters, same order, same LIMIT); the projection below
  -- runs for those rows only.
  -- R3 P2 (the walk had no upper bound: one account's 20,000 held needs cost 11.9 s per
  -- call). Two bounds, both on the candidates and never on the admitted rows: at most
  -- v_per_org newest candidates of any one organization (the board never shows more than
  -- 100 rows, so one organization can never need more), and at most v_examine candidates
  -- in all. One account therefore costs at most v_per_org rule evaluations, and a call at
  -- most v_examine. A need the walk does not reach is not shown on this call — the board
  -- under-reports, it never admits a need the rule refused.
  v_per_org  constant int := 100;
  v_examine  constant int := 2000;
  v_seen   int := 0;
  v_ids    uuid[] := '{}';
  v_state  text;
  rec      record;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select w.id into v_worker from public.workers w where w.profile_id = uid;
  if v_worker is null then
    return; -- not a worker -> empty, never an error surface
  end if;
  -- A synthetic QA identity keeps seeing fixtures; nobody else (20261028123000).
  v_sees_fixtures := public.is_synthetic_viewer_v1();

  -- Candidates: a SUPERSET of what the rule can admit — needs a company chose to publish, and
  -- needs of a verified company (demand_company_id_v1 is the need's organization's company,
  -- 20261020015000). The rule itself decides each one below.
  for rec in
    select c.id, c.organization_id, c.profile_id
      from (
        select cr.id, cr.organization_id, cr.profile_id, cr.created_at,
               row_number() over (partition by coalesce(cr.organization_id, cr.profile_id)
                                  order by cr.created_at desc, cr.id) as org_rank
          from public.customer_requests cr
         where cr.status = 'submitted'
           and (cr.kind is null or cr.kind in ('company_request', 'buyer_request'))
           and (exists (select 1 from public.customer_request_publications p where p.request_id = cr.id)
                or cr.organization_id in (
                     select o.id
                       from public.organizations o
                       join public.companies vc on vc.id = o.legacy_company_id
                      where vc.verification_status = 'verified'))
      ) c
     where c.org_rank <= v_per_org
     order by c.created_at desc, c.id
  loop
    exit when cardinality(v_ids) >= 100 or v_seen >= v_examine;
    v_seen := v_seen + 1;
    -- NULL-safe: an unknown answer skips the need, never admits it.
    continue when not coalesce((v_sees_fixtures
                                or not public.demand_is_synthetic_fixture_v1(rec.organization_id, rec.profile_id)
                                or rec.profile_id = uid
                                or coalesce(public.has_org_demand_access(rec.organization_id), false)), false);
    select st.state into v_state from public.need_public_state_v1(rec.id) st;
    continue when v_state is null or v_state not in ('verified', 'unconfirmed_public');
    v_ids := v_ids || rec.id;
  end loop;

  return query
  select cr.id,
         cr.role_or_work_type,
         cr.country,
         cr.team_size,
         cr.start_period,
         case
           when cr.payload ->> 'accommodation' in (
             'provided_free', 'provided_paid', 'provided_deducted',
             'not_provided', 'yes', 'no', 'unknown'
           ) then cr.payload ->> 'accommodation'
           else null
         end as accommodation,
         cr.created_at,
         coalesce(
           nullif(trim(c.display_name), ''),
           nullif(trim(c.legal_name), '')
         ) as company_name,
         -- V-1 (20261129130000): verified keeps its route; an unconfirmed company is named so.
         case when st.state = 'verified' then 'approved_direct_partner'
              else 'unconfirmed_company' end::text as route_status,
         coalesce(
           (select nullif(trim(coalesce(cdl.city, cdl.location_label)), '')
              from public.company_demand_locations cdl
             where cdl.request_id = cr.id
               and cdl.active
             order by cdl.updated_at desc
             limit 1),
           nullif(trim(cr.location), '')
         ) as location_label,
         case
           when cr.payload ->> 'transport' in (
             'provided', 'compensated', 'not_provided', 'unknown'
           ) then cr.payload ->> 'transport'
           else null
         end as transport,
         case
           when jsonb_typeof(cr.payload -> 'required_tools') = 'array' then
             (select array_agg(v order by v)
                from jsonb_array_elements_text(cr.payload -> 'required_tools') as v
               where v in (
                 'bulldozer-operator', 'compactor-operator', 'crane-operator',
                 'equipment-operation', 'excavator-operator',
                 'forklift-operator', 'grader-operator', 'hand-tools',
                 'loader-operator', 'scaffolding'
               ))
           else null
         end as required_tools,
         -- Worker-safe structured_v2 projection - SQL-side whitelist, never
         -- the raw payload (see demand_structured_v2_public).
         public.demand_structured_v2_public(cr.payload -> 'structured_v2')
           as structured,
         -- THE NEED'S REQUIRED SKILLS (20261029190000): catalogue slugs only,
         -- each an ACTIVE public.skills.slug — never free text.
         ns.slugs as need_skill_slugs,
         ns.source as need_skill_source
    from public.customer_requests cr
    -- THE NEED'S OWN COMPANY — the one rule (20261020010000).
    join public.companies c
      on c.id = public.demand_company_id_v1(cr.organization_id, cr.profile_id)
    -- WHO MAY SEE IT — the one rule (20261129130000, principle C), re-checked here for the
    -- (at most 100) rows the bounded walk above admitted.
    cross join lateral public.need_public_state_v1(cr.id) st
    -- 1. the company's confirmed set; 2. the set derived at intake.
    left join lateral (
      select hs.slugs as human_slugs,
             ds.slugs as derived_slugs,
             case
               when cr.payload -> 'need_skills' ->> 'source' in (
                 'esco_mapped', 'recognized_from_text', 'profession_expanded'
               ) then cr.payload -> 'need_skills' ->> 'source'
               else null
             end as derived_source
        from (select array_agg(distinct v order by v) as slugs
                from jsonb_array_elements_text(
                       case
                         when jsonb_typeof(cr.payload -> 'structured_need' -> 'skill_slugs') = 'array'
                           then cr.payload -> 'structured_need' -> 'skill_slugs'
                         else '[]'::jsonb
                       end) as v
               where exists (select 1 from public.skills s
                              where s.slug = v and s.is_active is not false)) hs,
             (select array_agg(distinct v order by v) as slugs
                from jsonb_array_elements_text(
                       case
                         when jsonb_typeof(cr.payload -> 'need_skills' -> 'slugs') = 'array'
                           then cr.payload -> 'need_skills' -> 'slugs'
                         else '[]'::jsonb
                       end) as v
               where exists (select 1 from public.skills s
                              where s.slug = v and s.is_active is not false)) ds
    ) nsr on true
    cross join lateral (
      select case
               when nsr.human_slugs is not null then nsr.human_slugs
               when nsr.derived_source is not null then nsr.derived_slugs
               else null
             end as slugs,
             case
               when nsr.human_slugs is not null then 'human_structured'
               when nsr.derived_source is not null and nsr.derived_slugs is not null
                 then nsr.derived_source
               else null
             end as source
    ) ns
   where cr.id = any(v_ids)
     and cr.status = 'submitted'
     and st.state in ('verified', 'unconfirmed_public')
     -- DIRECTION OF THE MARKET (owner window 7 section 4). A worker board
     -- shows DEMAND. agency_offer is an agency offering the people it HAS -
     -- supply - and rendering it here presents an offer as a vacancy.
     -- Closed allow-list: a future supply kind is invisible by default.
     -- The null branch keeps the pre-kind buyer-spine rows (0028).
     and (cr.kind is null or cr.kind in ('company_request', 'buyer_request'))
     -- SYNTHETIC QA FIXTURES (20261028123000): another organization's fixture
     -- need is not market reality. Kept for the need's own people and for a
     -- synthetic viewer (lib/qa/synthetic-fixture.ts).
     and (v_sees_fixtures
          or not public.demand_is_synthetic_fixture_v1(cr.organization_id, cr.profile_id)
          or cr.profile_id = uid
          or coalesce(public.has_org_demand_access(cr.organization_id), false))
   order by cr.created_at desc
   limit 100;
end
$function$;

revoke all on function public.list_open_demand_for_workers() from public, anon;
grant execute on function public.list_open_demand_for_workers() to authenticated;
revoke all on function public.list_open_demand_for_workers() from service_role;

-- ── 5. Public reader — signed-out visitors, public /jobs, MCP jobs_search ─
create or replace function public.list_public_company_needs_v1(p_query text default null, p_country text default null)
returns table(id uuid, role_text text, country text, location_label text, team_size integer,
              start_period text, created_at timestamptz, company_name text, company_confirmed boolean)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_q        text := nullif(regexp_replace(lower(left(coalesce(p_query, ''), 80)), '[^[:alnum:] -]+', '', 'g'), '');
  v_country  text := case when p_country ~ '^[A-Z]{2}$' then p_country else null end;
  -- BOUNDED COST (R2 P2: 5,000 published among 50,000 needs, signed-out call < 1 s).
  -- The one rule is evaluated lazily, candidate by candidate, until 50 needs are admitted,
  -- and for at most 500 candidates. Candidates are taken ROUND-ROBIN by organization (every
  -- organization's newest published need, then every organization's second newest, ...), so
  -- one organization flooding publications cannot push everyone else off this page. The
  -- admitted needs are returned newest first. This page never shows more than the rule
  -- admits; a need it does not reach stays on the signed-in worker board (same rule).
  v_limit    constant int := 50;
  v_examine  constant int := 500;
  v_seen     int := 0;
  v_ids      uuid[] := '{}';
  v_state    text;
  rec        record;
begin
  for rec in
    select cr.id, cr.organization_id, cr.profile_id
      -- Driven from the publication events: only needs a company ever chose to publish are
      -- looked up, by primary key — the read never scans all needs.
      from (select distinct p.request_id from public.customer_request_publications p) pub
      join public.customer_requests cr on cr.id = pub.request_id
     where cr.status = 'submitted'
       and (cr.kind is null or cr.kind in ('company_request', 'buyer_request'))
       and (v_country is null or cr.country = v_country)
       and (v_q is null
            or strpos(lower(coalesce(cr.role_or_work_type, '')), v_q) > 0
            or strpos(lower(replace(coalesce(cr.role_or_work_type, ''), '-', ' ')), v_q) > 0)
     order by row_number() over (partition by coalesce(cr.organization_id, cr.profile_id)
                                 order by cr.created_at desc, cr.id),
              cr.created_at desc, cr.id
  loop
    exit when cardinality(v_ids) >= v_limit or v_seen >= v_examine;
    v_seen := v_seen + 1;
    -- THE ONE RULE: the company's current choice, verification, required fields, checks and
    -- operator decisions. Only 'unconfirmed_public' is listed here.
    select st.state into v_state from public.need_public_state_v1(rec.id) st;
    continue when v_state is distinct from 'unconfirmed_public';
    -- A synthetic QA fixture is never market reality here (checked before it takes a slot).
    continue when coalesce(public.demand_is_synthetic_fixture_v1(rec.organization_id, rec.profile_id), true);
    v_ids := v_ids || rec.id;
  end loop;

  return query
  select cr.id,
         cr.role_or_work_type,
         cr.country,
         coalesce(
           (select nullif(trim(coalesce(cdl.city, cdl.location_label)), '')
              from public.company_demand_locations cdl
             where cdl.request_id = cr.id and cdl.active
             order by cdl.updated_at desc
             limit 1),
           nullif(trim(cr.location), '')) as location_label,
         cr.team_size,
         -- Closed value set only: free text never reaches a signed-out caller (R2 P1-2).
         case when cr.start_period in ('flexible', 'this_week', 'urgent') then cr.start_period end,
         cr.created_at,
         coalesce(nullif(trim(c.display_name), ''), nullif(trim(c.legal_name), '')) as company_name,
         false as company_confirmed
    from public.customer_requests cr
    join public.companies c
      on c.id = public.demand_company_id_v1(cr.organization_id, cr.profile_id)
   where cr.id = any(v_ids)
     -- Principle C (7): verified companies' needs keep their existing visibility — the
     -- worker board only (the rule already says 'verified' for them; kept explicit).
     and c.verification_status is distinct from 'verified'
     and not public.demand_is_synthetic_fixture_v1(cr.organization_id, cr.profile_id)
   order by cr.created_at desc, cr.id;
end
$function$;

revoke all on function public.list_public_company_needs_v1(text, text) from public, service_role;
grant execute on function public.list_public_company_needs_v1(p_query text, p_country text) to anon, authenticated;

-- ── 6. The company's own readback: is my need shown, held or rejected? ───
create or replace function public.get_my_need_public_states_v1(p_request_ids uuid[])
returns table(request_id uuid, state text, reasons text[])
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_request_ids is null or cardinality(p_request_ids) = 0 then
    return;
  end if;
  if cardinality(p_request_ids) > 200 then
    raise exception 'too many ids' using errcode = '22023';
  end if;

  return query
  select cr.id, st.state, st.reasons
    from public.customer_requests cr
    cross join lateral public.need_public_state_v1(cr.id) st
   where cr.id = any(p_request_ids)
     and (cr.profile_id = uid
          or coalesce(public.has_org_demand_access(cr.organization_id), false)
          or public.is_admin());
end
$function$;

revoke all on function public.get_my_need_public_states_v1(uuid[]) from public, anon, service_role;
grant execute on function public.get_my_need_public_states_v1(uuid[]) to authenticated;

-- ── 7. Operator queue (admin only) ───────────────────────────────────────
create or replace function public.list_need_public_review_queue_v1()
returns table(request_id uuid, role_text text, title text, country text, location_label text,
              company_id uuid, company_name text, created_at timestamptz, state text, reasons text[])
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  return query
  select cr.id,
         cr.role_or_work_type,
         cr.title,
         cr.country,
         coalesce(
           (select nullif(trim(coalesce(cdl.city, cdl.location_label)), '')
              from public.company_demand_locations cdl
             where cdl.request_id = cr.id and cdl.active
             order by cdl.updated_at desc
             limit 1),
           nullif(trim(cr.location), '')) as location_label,
         c.id,
         coalesce(nullif(trim(c.display_name), ''), nullif(trim(c.legal_name), '')),
         cr.created_at,
         st.state,
         st.reasons
    from public.customer_requests cr
    join public.companies c
      on c.id = public.demand_company_id_v1(cr.organization_id, cr.profile_id)
    cross join lateral public.need_public_state_v1(cr.id) st
   where cr.status = 'submitted'
     and (cr.kind is null or cr.kind in ('company_request', 'buyer_request'))
     and c.verification_status is distinct from 'verified'
     and exists (select 1 from public.customer_request_publications p where p.request_id = cr.id)
     and st.state in ('held_incomplete', 'held_review', 'rejected')
   order by cr.created_at desc
   limit 200;
end
$function$;

revoke all on function public.list_need_public_review_queue_v1() from public, anon, service_role;
grant execute on function public.list_need_public_review_queue_v1() to authenticated;

-- ── 8. Operator decision (admin only) — binds to the current content ─────
create or replace function public.decide_need_public_review_v1(p_request_id uuid, p_decision text, p_reason text default null)
returns text
language plpgsql
volatile
security definer
set search_path to 'public'
as $function$
declare
  uid     uuid := auth.uid();
  v_state text;
  v_hash  text;
begin
  if uid is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  if p_reason is not null and char_length(p_reason) > 500 then
    raise exception 'reason_too_long' using errcode = '22023';
  end if;

  -- Serialise decisions on one need.
  perform 1 from public.customer_requests cr where cr.id = p_request_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select st.state, st.content_hash into v_state, v_hash
    from public.need_public_state_v1(p_request_id) st;
  if v_state in ('not_listed', 'verified', 'not_published') or v_hash is null then
    raise exception 'not_reviewable' using errcode = '22023';
  end if;
  -- A missing required field or a draft company is the company's to fix (R2 P3-6).
  if v_state = 'held_incomplete' and p_decision = 'approved' then
    raise exception 'incomplete' using errcode = '22023';
  end if;

  insert into public.customer_request_public_reviews (request_id, decision, content_hash, reason, decided_by)
  values (p_request_id, p_decision, v_hash, nullif(trim(p_reason), ''), uid);

  select st.state into v_state from public.need_public_state_v1(p_request_id) st;
  return v_state;
end
$function$;

revoke all on function public.decide_need_public_review_v1(uuid, text, text) from public, anon, service_role;
grant execute on function public.decide_need_public_review_v1(uuid, text, text) to authenticated;

-- ── 9. The company's choice: publish / withdraw one need ────────────────
create or replace function public.set_need_public_publication_v1(p_request_id uuid, p_publish boolean)
returns text
language plpgsql
volatile
security definer
set search_path to 'public'
as $function$
declare
  uid      uuid := auth.uid();
  r        public.customer_requests%rowtype;
  v_now    boolean;
  v_state  text;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_publish is null then
    raise exception 'invalid_choice' using errcode = '22023';
  end if;
  select * into r from public.customer_requests x where x.id = p_request_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  -- Who may choose (owner condition): the need's author WHILE an active member of the need's
  -- organization, or an ACTIVE owner, administrator or manager of it. Not an external manager,
  -- not an agency, not an operator, not a former member.
  -- The author leg needs the membership too (R2 P1-1): customer_requests.profile_id is
  -- writable by an operator under the table's existing UPDATE policy, so the column alone
  -- never proves authority. organization_id is immutable once set (20260806200000).
  -- Null-safe: a missing organization or row denies.
  if not coalesce((
       exists (select 1 from public.company_memberships m
                where m.profile_id = uid
                  and m.organization_id = r.organization_id
                  and m.status = 'active'
                  and (m.role in ('owner', 'admin', 'manager') or r.profile_id = uid))
     ), false) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not (r.kind is null or r.kind in ('company_request', 'buyer_request')) then
    raise exception 'not_a_need' using errcode = '22023';
  end if;
  -- A verified company's need keeps its existing visibility; no dormant choice is recorded
  -- for it (R2 P3-9).
  if exists (select 1 from public.companies c
              where c.id = public.demand_company_id_v1(r.organization_id, r.profile_id)
                and c.verification_status = 'verified') then
    raise exception 'verified_company' using errcode = '22023';
  end if;
  v_now := coalesce(
    (select p.action = 'publish' from public.customer_request_publications p
      where p.request_id = r.id order by p.seq desc limit 1),
    false);
  -- Only a real change is recorded.
  if v_now is distinct from p_publish then
    insert into public.customer_request_publications (request_id, action, actor_id)
    values (r.id, case when p_publish then 'publish' else 'withdraw' end, uid);
  end if;
  select st.state into v_state from public.need_public_state_v1(r.id) st;
  return v_state;
end
$function$;

revoke all on function public.set_need_public_publication_v1(uuid, boolean) from public, anon, service_role;
grant execute on function public.set_need_public_publication_v1(uuid, boolean) to authenticated;

commit;

-- ROLLBACK
-- see supabase/rollbacks/20261129130000_unconfirmed_company_public_needs_v1.down.sql
