-- ============================================================================
-- 20261205130000 — competence registry: technology and business directions v1.
--
-- OWNER DECISION 2026-12-05: extend the EXISTING competence registry
-- (`public.skills`), never a parallel system. The registry stays open: this
-- list is a minimum, not a closed vocabulary. A competence is assigned to a
-- person only from their own recorded activity and its evidence, and only
-- after the person confirms it (doctrine §7, decision 0023). Nothing here
-- assigns anything to anyone: these are catalogue rows only.
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- The IT family held four slugs (programming, qa-testing, it-support,
-- web-design) and the business family held negotiation,
-- partnership-development and project-coordination. Software architecture,
-- code review, AI-agent work, B2B sales, estimates and strategy had no slug,
-- so work of those kinds could be recorded but never linked to a
-- confirmable catalogue skill.
--
-- ── REUSE FIRST ────────────────────────────────────────────────────────────
-- Directions an existing slug already covers get SYNONYMS in the recogniser,
-- not a second slug:
--   software development    → programming    (existing)
--   software testing, QA    → qa-testing     (existing)
--   commercial negotiations → negotiation    (existing)
--   systems design          → software-architecture (one capability, new)
-- Only the genuinely missing directions get a row below (17).
--
-- `esco_uri` is set only where the ESCO skill table holds a confident match
-- (read-only lookup in public.esco_skills / esco_labels, 2026-12-05); every
-- other row stays NULL rather than carry a guessed mapping.
--
-- ── SAFETY CLASS ───────────────────────────────────────────────────────────
-- INSERT only, idempotent (`on conflict (slug) do nothing`). No table is
-- created, no column altered, no policy, no grant, no SECURITY DEFINER, and no
-- existing row is updated or deleted. Same shape as 20260827060000 (the
-- transversal capability seed), the precedent for this file.
--
-- ── PROVENANCE MARK (for the rollback) ─────────────────────────────────────
-- Every row THIS migration inserts carries `created_at` =
-- '2026-12-05 13:00:00+00' (this migration's version time), a value no row
-- created at run time by `default now()` carries. A slug that already
-- existed (e.g. `b2b-sales` from another seed) is skipped by `on conflict`
-- and keeps its own `created_at`, so the rollback, which deletes only rows
-- with this mark, never removes a row this migration did not create.
--
-- `b2b-sales` is also proposed by the unmerged draft #1577 with the same slug;
-- whichever applies first wins and the other is a no-op.
--
-- Every slug is mirrored in messages/{locale}/skill-names.json for all 12
-- locales in this same PR (guard: journal-no-raw-slug).
--
-- ROLLBACK: supabase/rollbacks/20261205130000_competence_registry_directions_v1.down.sql
-- ============================================================================

insert into public.skills (slug, category, esco_uri, created_at) values
  -- technology
  ('software-architecture',         'it.software',
     'http://data.europa.eu/esco/skill/f7e2eb04-3e50-4561-bce1-7e51a1fec308', '2026-12-05 13:00:00+00'), -- define software architecture
  ('database-design',               'it.software',
     'http://data.europa.eu/esco/skill/6c08403c-a5bb-4868-b8c2-b7d039c0e511', '2026-12-05 13:00:00+00'), -- design database scheme
  ('code-review',                   'it.software',
     'http://data.europa.eu/esco/skill/9d1b08b3-ba1e-41f6-a466-1ac1e62eb5f0', '2026-12-05 13:00:00+00'), -- conduct ICT code review
  ('ai-agent-programming',          'it.ai',                 null, '2026-12-05 13:00:00+00'),
  ('ai-agent-orchestration',        'it.ai',                 null, '2026-12-05 13:00:00+00'),
  ('ai-systems-integration',        'it.ai',                 null, '2026-12-05 13:00:00+00'),
  ('information-security',          'it.security',
     'http://data.europa.eu/esco/skill/6833e58b-eceb-4599-9375-1b7e6ec64087', '2026-12-05 13:00:00+00'), -- ensure information security
  ('technology-project-management', 'it.management',
     'http://data.europa.eu/esco/skill/3c76296d-4bbd-44ba-8eaa-95bf275f79b7', '2026-12-05 13:00:00+00'), -- manage ICT project
  ('digital-product-development',   'it.product',            null, '2026-12-05 13:00:00+00'),
  ('business-process-automation',   'it.automation',         null, '2026-12-05 13:00:00+00'),
  -- cross-sector technical
  ('technical-specification',       'transversal.technical',
     'http://data.europa.eu/esco/skill/d9e5349e-8791-49c2-8ba4-839fdd1606c2', '2026-12-05 13:00:00+00'), -- define technical requirements
  -- business
  ('strategic-management',          'transversal.management',
     'http://data.europa.eu/esco/skill/953445c0-4770-4be0-91cf-270a64c0e297', '2026-12-05 13:00:00+00'), -- implement strategic management
  ('business-development',          'transversal.business',  null, '2026-12-05 13:00:00+00'),
  ('b2b-sales',                     'sales.b2b',             null, '2026-12-05 13:00:00+00'),
  ('international-business',        'transversal.business',
     'http://data.europa.eu/esco/skill/77931759-69af-4637-8b26-c8376f9240e2', '2026-12-05 13:00:00+00'), -- international business
  ('cost-estimation',               'transversal.business',  null, '2026-12-05 13:00:00+00'),
  ('commercial-risk-management',    'transversal.business',
     'http://data.europa.eu/esco/skill/80ae18bf-f3a4-4f83-b372-7c5c9d686865', '2026-12-05 13:00:00+00')  -- manage commercial risks
on conflict (slug) do nothing;

-- POST-APPLY VERIFICATION:
--   select slug, category, esco_uri is not null as esco, is_active
--     from public.skills
--    where slug in ('software-architecture','database-design','code-review',
--      'ai-agent-programming','ai-agent-orchestration','ai-systems-integration',
--      'information-security','technology-project-management',
--      'digital-product-development','business-process-automation',
--      'technical-specification','strategic-management','business-development',
--      'b2b-sales','international-business','cost-estimation',
--      'commercial-risk-management')
--    order by slug;                     -- expect 17 rows, active
--   select count(*) from public.skills
--    where created_at = timestamptz '2026-12-05 13:00:00+00';
--                                       -- rows this migration inserted
