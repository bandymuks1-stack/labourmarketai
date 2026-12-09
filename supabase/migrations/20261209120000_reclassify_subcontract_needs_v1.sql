-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a trigger, an UPDATE inside a DO block / function body). It is NOT the
-- owner's approval: draft PR + needs-human-gate; the owner approves and applies.
-- ════════════════════════════════════════════════════════════════════════
-- 20261209120000 — OI-194: subcontracting NEEDS stored as supply, put back.
--
-- APPLY STATUS. APPLIED TO PRODUCTION on 2026-12-09, on the owner's order,
-- through Supabase MCP `apply_migration` (the DO block below, without the
-- outer begin/commit). Production ledger: version 20261209083254, name
-- reclassify_subcontract_needs_v1. Match on the name, never on the version;
-- never re-apply by this filename. The filename keeps its authored prefix
-- (PLATFORM_DOCTRINE §16; docs/audits/supabase-migration-version-drift-
-- decision-v1.md) and the apply is recorded in docs/APPLIED_LEDGER.md.
-- The 0-row branch (`v_matching = 0` → notice, nothing changed) was added
-- AFTER the apply so that a fresh database replaying every migration (local
-- stack, isolated CI) passes. Production behaviour is unchanged: the applied
-- body found exactly 10 rows and took the 10-row path, which this file keeps
-- byte-for-byte; every other count still raises.
--
-- WHAT HAPPENED. On 2026-12-09 an organization created B2B subcontracting
-- needs through the MCP capability path (demand.create_draft →
-- demand.create_confirm → submitDemandRequestCore). The client sent
-- `intent: "partner"`, reading it as "looking for a partner / subcontractor".
-- In this code `partner` means the OPPOSITE direction: an organization
-- OFFERING its own people (INTENT_KIND: partner → agency_offer). Each row was
-- therefore stored as supply:
--   kind = 'agency_offer', payload.source = 'dashboard_demand',
--   payload.intent = 'partner',
--   payload.structured_v2.opportunity_type = 'subcontract' (a field only a
--   NEED carries; no agency offer had ever stored one before these rows).
-- As supply the rows were missing from the organization's own needs section
-- and from the agency / subcontractor board (list_open_demand_for_agencies
-- admits kind null / company_request / buyer_request only), and were listed
-- to other organizations' managers as available workforce
-- (list_open_supply_for_employers, kind 'agency_offer').
--
-- The app fix in the same PR refuses `partner` + `opportunityType` before
-- any write (intent_direction_conflict). THIS FILE only repairs the rows
-- already written.
--
-- WHAT IT CHANGES — ONLY the rows matching ALL of:
--   kind = 'agency_offer'
--   payload->>'source' = 'dashboard_demand'
--   payload->>'intent' = 'partner'
--   payload->'structured_v2'->>'opportunity_type' = 'subcontract'
--   created_at in [2026-12-09 00:00 UTC, 2026-12-10 00:00 UTC)
-- and only if there are EXACTLY 10 of them (0 → a notice and nothing changes;
-- any other count raises and nothing changes). On each:
--   kind                -> 'company_request' (demand, what hire_workers writes)
--   payload.intent      -> 'hire_workers'
--   payload.reclassified_from = {kind, intent, at, reason: 'OI-194'}
--                          (the original values, kept on the row)
-- ONLY these two system-derived technical fields change (owner rule
-- 2026-12-09: what the person entered is never touched). Every value the
-- organization provided stays exactly as written: title, need_summary,
-- country, location, notes, dates, team size, structured_v2, status, and
-- every other column and payload key (created_at and updated_at included).
-- PROOF IN THE FILE: before the UPDATE each matched row's fingerprint is
-- taken over all columns except `kind` and over the payload minus `intent`
-- and `reclassified_from`; after it the same fingerprint must be identical
-- for all 10 rows, or the whole file rolls back. No row is created or
-- deleted. `status` is not touched, so the status
-- transition trigger does not fire; organization_id is not touched, so the
-- attribution guard passes; the rows are not privacy requests.
--
-- EFFECT once applied: the rows leave list_open_supply_for_employers and
-- appear where a submitted company_request appears today (the owner's needs
-- section, the agency / subcontractor board, and the worker board under that
-- board's own company-verification rule). No notification or auto-match runs
-- from this UPDATE (none is attached to customer_requests updates).
--
-- APPLY ORDER: the app fix can deploy first; this file then repairs the
-- existing rows. Applied once: a second run (or a fresh database) finds 0
-- matching rows, raises a NOTICE and changes nothing.
--
-- ROLLBACK: supabase/rollbacks/20261209120000_reclassify_subcontract_needs_v1.down.sql
-- -- reverses ONLY rows carrying payload.reclassified_from.reason = 'OI-194':
-- -- kind and payload.intent back to the stored originals, reclassified_from removed.

begin;
-- fail fast instead of queueing customer_requests writes behind this UPDATE
set local lock_timeout = '5s';

do $$
declare
  v_matching  integer;
  v_updated   integer;
  v_after     integer;
  v_left      integer;
  v_unchanged integer;
begin
  select count(*)
    into v_matching
    from public.customer_requests cr
   where cr.kind = 'agency_offer'
     and cr.payload->>'source' = 'dashboard_demand'
     and cr.payload->>'intent' = 'partner'
     and cr.payload->'structured_v2'->>'opportunity_type' = 'subcontract'
     and cr.created_at >= timestamptz '2026-12-09 00:00:00+00'
     and cr.created_at <  timestamptz '2026-12-10 00:00:00+00';

  -- NOTHING TO REPAIR: a fresh database (migration replay) or a re-run after
  -- the 2026-12-09 apply holds 0 rows of the traced shape. Change nothing.
  if v_matching = 0 then
    raise notice 'OI-194: 0 matching rows (fresh database, or already repaired); nothing changed';
    return;
  end if;

  -- GUARD: the coordinator traced exactly 10 such rows. Any other count means
  -- the data is not what was reviewed: change nothing.
  if v_matching <> 10 then
    raise exception 'OI-194 guard: expected exactly 10 matching rows, found %; nothing changed', v_matching
      using errcode = 'P0001';
  end if;

  -- FINGERPRINT BEFORE: everything except the two technical fields.
  create temporary table oi194_before on commit drop as
  select cr.id,
         md5(((to_jsonb(cr) - 'kind' - 'payload')
              || jsonb_build_object('payload_rest', cr.payload - 'intent' - 'reclassified_from'))::text) as fp
    from public.customer_requests cr
   where cr.kind = 'agency_offer'
     and cr.payload->>'source' = 'dashboard_demand'
     and cr.payload->>'intent' = 'partner'
     and cr.payload->'structured_v2'->>'opportunity_type' = 'subcontract'
     and cr.created_at >= timestamptz '2026-12-09 00:00:00+00'
     and cr.created_at <  timestamptz '2026-12-10 00:00:00+00';

  update public.customer_requests cr
     set kind    = 'company_request',
         payload = jsonb_set(cr.payload, '{intent}', to_jsonb('hire_workers'::text))
                   || jsonb_build_object(
                        'reclassified_from',
                        jsonb_build_object(
                          'kind',   cr.kind,
                          'intent', cr.payload->>'intent',
                          'at',     now(),
                          'reason', 'OI-194'
                        )
                      )
   where cr.kind = 'agency_offer'
     and cr.payload->>'source' = 'dashboard_demand'
     and cr.payload->>'intent' = 'partner'
     and cr.payload->'structured_v2'->>'opportunity_type' = 'subcontract'
     and cr.created_at >= timestamptz '2026-12-09 00:00:00+00'
     and cr.created_at <  timestamptz '2026-12-10 00:00:00+00';
  get diagnostics v_updated = row_count;

  -- READ-BACK: exactly the 10 rows now carry the marker as demand, and none
  -- of the matched shape is left as supply.
  select count(*)
    into v_after
    from public.customer_requests cr
   where cr.payload->'reclassified_from'->>'reason' = 'OI-194'
     and cr.kind = 'company_request'
     and cr.payload->>'intent' = 'hire_workers'
     and cr.payload->'reclassified_from'->>'kind' = 'agency_offer'
     and cr.payload->'reclassified_from'->>'intent' = 'partner';
  select count(*)
    into v_left
    from public.customer_requests cr
   where cr.kind = 'agency_offer'
     and cr.payload->>'source' = 'dashboard_demand'
     and cr.payload->>'intent' = 'partner'
     and cr.payload->'structured_v2'->>'opportunity_type' = 'subcontract'
     and cr.created_at >= timestamptz '2026-12-09 00:00:00+00'
     and cr.created_at <  timestamptz '2026-12-10 00:00:00+00';

  -- FINGERPRINT AFTER: the same rows, the same fingerprint — nothing the
  -- organization entered (and no other column) changed.
  select count(*)
    into v_unchanged
    from oi194_before b
    join public.customer_requests cr on cr.id = b.id
   where md5(((to_jsonb(cr) - 'kind' - 'payload')
              || jsonb_build_object('payload_rest', cr.payload - 'intent' - 'reclassified_from'))::text) = b.fp;
  if v_unchanged <> 10 then
    raise exception 'OI-194 content check failed: only % of 10 rows kept every other value; rolled back', v_unchanged
      using errcode = 'P0001';
  end if;

  if v_updated <> 10 or v_after <> 10 or v_left <> 0 then
    raise exception 'OI-194 read-back failed: updated %, reclassified %, still supply %; rolled back',
      v_updated, v_after, v_left
      using errcode = 'P0001';
  end if;

  raise notice 'OI-194: % rows reclassified agency_offer -> company_request (status unchanged)', v_updated;
end
$$;

commit;

-- READ-BACK (run after apply; counts only, no row content):
--   select kind, status, count(*)
--     from public.customer_requests
--    where payload->'reclassified_from'->>'reason' = 'OI-194'
--    group by kind, status;
--   -- expected: one or more lines, all kind = 'company_request', total 10,
--   -- statuses exactly as before the apply.
