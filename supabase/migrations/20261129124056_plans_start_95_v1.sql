-- @human-gate-approved — intentional one-row data UPDATE (owner decision 2026-11-29); RED, draft + needs-human-gate, manual apply.
-- plans_start_95_v1 — the first paid plan is sold as START at €95/month (owner decision 2026-11-29,
-- decision record docs/commercial/paid-tiers-proposal-2026-11-23.md, #3752).
--
-- Data only, one row: public.plans slug `business` (catalogue entry `company_pilot`).
--   price_eur_monthly 99 -> 95, name_en / name_lt 'Organization' / 'Organizacija' -> 'START'
--   (/pricing reads the card NAME from name_en / name_lt in en / lt, so the label lives here too).
-- No schema, policy, grant or function change. Stripe prices are immutable: the owner creates a new
-- €95/month price and sets STRIPE_PRICE_COMPANY_PILOT before this is applied. Existing subscribers keep
-- their Stripe price; nobody's terms change automatically.
--
-- Guard: refuses unless exactly the expected row (business, 99, Organization, Organizacija) exists, and
-- refuses unless the UPDATE changed exactly one row. RED: manual apply via MCP apply_migration only.

do $$
declare
  n integer;
begin
  select count(*) into n
    from public.plans
   where slug = 'business'
     and price_eur_monthly = 99
     and name_en = 'Organization'
     and name_lt = 'Organizacija';
  if n <> 1 then
    -- A database built from migrations alone (CI replay, local stack) still holds the 0002 seed
    -- row (price null): the €99 figure was data-applied in production only. Nothing to change there.
    if exists (select 1 from public.plans where slug = 'business' and price_eur_monthly is null) then
      raise notice 'plans_start_95_v1: unpriced seed row (fresh replay), nothing changed';
      return;
    end if;
    raise exception 'plans_start_95_v1: expected exactly one business row at 99 (found %)', n;
  end if;

  update public.plans
     set price_eur_monthly = 95,
         name_en = 'START',
         name_lt = 'START'
   where slug = 'business'
     and price_eur_monthly = 99
     and name_en = 'Organization'
     and name_lt = 'Organizacija';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'plans_start_95_v1: expected to update exactly one row (updated %)', n;
  end if;
end
$$;

-- ROLLBACK (supabase/rollbacks/<this name>.down.sql):
-- update public.plans set price_eur_monthly = 99, name_en = 'Organization', name_lt = 'Organizacija'
--  where slug = 'business' and price_eur_monthly = 95 and name_en = 'START' and name_lt = 'START';
