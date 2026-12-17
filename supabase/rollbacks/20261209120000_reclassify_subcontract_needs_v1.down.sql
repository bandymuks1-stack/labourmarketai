-- Rollback for 20261209120000_reclassify_subcontract_needs_v1.sql (OI-194)
-- Reverses ONLY rows carrying payload.reclassified_from.reason = 'OI-194':
--   kind           -> payload.reclassified_from.kind   (the stored original)
--   payload.intent -> payload.reclassified_from.intent (the stored original)
--   payload.reclassified_from is removed.
-- status, organization_id and every other column and payload key stay as they
-- are (a need the owner closed in the meantime stays closed), proved by the
-- same before/after fingerprint as the forward file. No row is created or
-- deleted. Rows without the marker are never touched.
-- Refuses (nothing changed) when more than 10 rows carry the marker, or when
-- a marked row does not hold the expected original values. With 0 marked rows
-- it raises a notice and changes nothing.
-- The forward file was applied to production on 2026-12-09 as ledger version
-- 20261209083254 (name reclassify_subcontract_needs_v1).

begin;
set local lock_timeout = '5s';

do $$
declare
  v_marked    integer;
  v_odd       integer;
  v_restored  integer;
  v_left      integer;
  v_unchanged integer;
begin
  select count(*)
    into v_marked
    from public.customer_requests cr
   where cr.payload->'reclassified_from'->>'reason' = 'OI-194';

  -- NOTHING TO REVERSE: a fresh database, or a database where the repair
  -- never ran (or was already reversed), holds 0 marked rows. Change nothing.
  if v_marked = 0 then
    raise notice 'OI-194 rollback: 0 rows carry the marker; nothing changed';
    return;
  end if;

  if v_marked > 10 then
    raise exception 'OI-194 rollback guard: % rows carry the marker (at most 10 expected); nothing changed', v_marked
      using errcode = 'P0001';
  end if;

  select count(*)
    into v_odd
    from public.customer_requests cr
   where cr.payload->'reclassified_from'->>'reason' = 'OI-194'
     and (cr.payload->'reclassified_from'->>'kind' is distinct from 'agency_offer'
          or cr.payload->'reclassified_from'->>'intent' is distinct from 'partner');
  if v_odd <> 0 then
    raise exception 'OI-194 rollback guard: % marked rows hold unexpected originals; nothing changed', v_odd
      using errcode = 'P0001';
  end if;

  -- FINGERPRINT BEFORE: everything except the two technical fields.
  create temporary table oi194_down_before on commit drop as
  select cr.id,
         md5(((to_jsonb(cr) - 'kind' - 'payload')
              || jsonb_build_object('payload_rest', cr.payload - 'intent' - 'reclassified_from'))::text) as fp
    from public.customer_requests cr
   where cr.payload->'reclassified_from'->>'reason' = 'OI-194';

  update public.customer_requests cr
     set kind    = cr.payload->'reclassified_from'->>'kind',
         payload = jsonb_set(
                     cr.payload - 'reclassified_from',
                     '{intent}',
                     to_jsonb(cr.payload->'reclassified_from'->>'intent')
                   )
   where cr.payload->'reclassified_from'->>'reason' = 'OI-194';
  get diagnostics v_restored = row_count;

  select count(*)
    into v_left
    from public.customer_requests cr
   where cr.payload->'reclassified_from'->>'reason' = 'OI-194';

  select count(*)
    into v_unchanged
    from oi194_down_before b
    join public.customer_requests cr on cr.id = b.id
   where md5(((to_jsonb(cr) - 'kind' - 'payload')
              || jsonb_build_object('payload_rest', cr.payload - 'intent' - 'reclassified_from'))::text) = b.fp;

  if v_restored <> v_marked or v_left <> 0 or v_unchanged <> v_marked then
    raise exception 'OI-194 rollback read-back failed: restored % of %, % still marked, % unchanged otherwise; rolled back',
      v_restored, v_marked, v_left, v_unchanged
      using errcode = 'P0001';
  end if;

  raise notice 'OI-194 rollback: % rows restored to their original kind and intent', v_restored;
end
$$;

commit;
