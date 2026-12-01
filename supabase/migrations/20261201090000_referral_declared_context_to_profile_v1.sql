-- 20261201090000_referral_declared_context_to_profile_v1.sql
-- @human-gate-approved — acknowledgement only: SECURITY DEFINER read, a new
-- table with its grants and policy. RED: draft + needs-human-gate, owner applies.
--
-- NONSTOP REFERRAL P2 — what a partner declared reaches the profile, search
-- and matching, once the person confirms it.
--
-- Production, read only, 2026-12-01: of 291 profession entries declared in
-- the 85 workers' accepted Nonstop invitations, 24 were in their profiles
-- (20 by registry slug, 4 by the same words) — and none of them got there
-- through the review. Two causes, both fixed here or in the app layer:
--   1. the review (`review_referral_context_v1`) records the decision on
--      `invitation_acceptances.context_review` and nothing reads it back into
--      `worker_professions` / `worker_skills` / `worker_languages`
--      (129 professions confirmed, 0 written). The app layer now applies a
--      confirmed or corrected line through the EXISTING canonical writers, in
--      the person's own session, after the decision is recorded;
--   2. 172 of the 291 entries carry a partner code that is not a
--      `professions.slug` (`site_labourer`, `installer`, …, `other`), so even
--      a writer had nothing to link. PART A gives the registry the one thing
--      it lacked: an alias row from a partner's code to a registry profession
--      (or to an ESCO occupation with words, when the registry has none).
--
-- WHAT THIS IS NOT
--   * Not a second classifier. `profession_aliases` holds no taxonomy of its
--     own: every row points INTO `professions` (or `esco_occupations`). A code
--     with no fitting registry profession keeps its words (`label`), exactly
--     the form `worker_professions` already stores for a person's own words.
--   * Not a write. Nothing here inserts into a worker table, and no existing
--     row of any worker changes. The 93 accepted Nonstop invitations are left
--     as they are; the person sees the review at their next sign-in and
--     decides.
--   * No policy on an existing table changes. `anon` receives nothing.
--
-- PRIVILEGES
--   profession_aliases          authenticated: SELECT (signed-in only, like
--                               `professions`); anon/public: nothing; no
--                               write policy (rows come from migrations).
--   list_my_referral_context_v1 authenticated: EXECUTE; anon/public: nothing.
--                               SECURITY DEFINER, reads only the caller's own
--                               acceptance rows and the invitations addressed
--                               to their VERIFIED e-mail.
--
-- ROLLBACK: supabase/rollbacks/20261201090000_referral_declared_context_to_profile_v1.down.sql

begin;

-- ═════════════════════════════════════════════════════════════════════════
-- PART A — a partner's profession code → the registry
-- ═════════════════════════════════════════════════════════════════════════
create table if not exists public.profession_aliases (
  id                 uuid primary key default gen_random_uuid(),
  -- Whose code this is (`invitations.external_source_slug`).
  source_slug        text not null check (source_slug ~ '^[a-z0-9_-]{2,40}$'),
  alias              text not null check (alias ~ '^[a-z0-9_]{2,80}$'),
  -- The registry profession the code means, when the registry has one.
  profession_id      uuid references public.professions(id) on delete restrict,
  -- The ESCO occupation, when one fits more precisely than the registry.
  esco_occupation_id uuid references public.esco_occupations(id) on delete set null,
  -- Words for a code the registry does not carry (stored as the person's
  -- profession label, the same CHECK bounds as worker_professions.label).
  label              text check (label is null or char_length(btrim(label)) between 2 and 200),
  created_at         timestamptz not null default now(),
  constraint profession_aliases_names_something
    check (profession_id is not null or label is not null),
  constraint profession_aliases_source_alias_key unique (source_slug, alias)
);

alter table public.profession_aliases enable row level security;

drop policy if exists profession_aliases_select on public.profession_aliases;
create policy profession_aliases_select
  on public.profession_aliases for select to authenticated
  using (auth.uid() is not null);

revoke all on public.profession_aliases from public, anon;
grant select on public.profession_aliases to authenticated;

-- The Nonstop codes not in `professions.slug` (production, 2026-12-01).
-- Idempotent: a re-run inserts nothing new; a missing registry or ESCO row
-- degrades to the words, never to a guess.
insert into public.profession_aliases (source_slug, alias, profession_id, esco_occupation_id, label)
select 'nonstop', v.alias, p.id, e.id, v.label
  from (values
    ('site_labourer',          'general_laborer',          'http://data.europa.eu/esco/occupation/fb7e2f4f-1545-42f1-972e-94082e49c6dc', null),
    ('groundworker',           'general_laborer',          'http://data.europa.eu/esco/occupation/47300afa-5496-484c-8f65-14247a98b2b8', null),
    ('excavator_operator',     'heavy_equipment_operator', 'http://data.europa.eu/esco/occupation/eedbf8b1-9432-4f42-ab7f-db5cd3eb2a05', null),
    ('formwork_carpenter',     'carpenter',                null, null),
    ('timber_frame_carpenter', 'carpenter',                null, null),
    ('reinforcement_worker',   'rebar_worker',             null, null),
    ('industrial_worker',      'production_worker',        null, null),
    ('scaffolder',             null,                       'http://data.europa.eu/esco/occupation/18fa8080-3156-429a-bbd7-b3ef559b6721', 'Scaffolder'),
    ('installer',              null,                       null, 'Installer'),
    ('finishing_worker',       null,                       null, 'Finishing worker')
  ) as v(alias, slug, esco_uri, label)
  left join public.professions p on p.slug = v.slug and p.is_active
  left join public.esco_occupations e on e.esco_uri = v.esco_uri and e.is_active
 where p.id is not null or v.label is not null
on conflict (source_slug, alias) do nothing;

-- ═════════════════════════════════════════════════════════════════════════
-- PART B — the person reads what was declared about them, without the link
-- ═════════════════════════════════════════════════════════════════════════
-- `get_invitation_preview_v2(token)` discloses the declared context only to
-- the person who accepted, and only to a holder of the token. A person who
-- signs in later has no token; this returns the SAME disclosure from their
-- own acceptance rows, plus (for onboarding) a still-pending partner
-- referral addressed to their VERIFIED e-mail — the person the declaration
-- is about. Nothing else: no inviter, no consent record, no address.
create or replace function public.list_my_referral_context_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid     uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_items jsonb;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(x.item order by x.ord desc), '[]'::jsonb) into v_items
    from (
      select a.created_at as ord,
             jsonb_build_object(
               'invitation_id', i.id,
               'external_source_slug', i.external_source_slug,
               'state', 'accepted',
               'declared_context', i.declared_context,
               'context_review', coalesce(a.context_review, '{}'::jsonb)
             ) as item
        from public.invitation_acceptances a
        join public.invitations i on i.id = a.invitation_id
       where a.profile_id = uid
         and a.decision = 'accepted'
         and i.external_source_slug is not null
         and i.declared_context is not null
      union all
      select i.created_at as ord,
             jsonb_build_object(
               'invitation_id', i.id,
               'external_source_slug', i.external_source_slug,
               'state', 'pending',
               'declared_context', i.declared_context,
               'context_review', null
             ) as item
        from public.invitations i
       where v_email <> ''
         and public.session_email_verified_v1()
         and lower(i.invited_email) = v_email
         and i.status = 'pending'
         and i.expires_at > now()
         and i.external_source_slug is not null
         and i.declared_context is not null
         and not exists (select 1 from public.invitation_acceptances a2
                          where a2.invitation_id = i.id and a2.profile_id = uid)
      order by 1 desc
      limit 20
    ) x;

  return jsonb_build_object('items', v_items);
end $$;

revoke all on function public.list_my_referral_context_v1() from public, anon;
grant execute on function public.list_my_referral_context_v1() to authenticated;

commit;
