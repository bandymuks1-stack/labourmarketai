-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a trigger, an UPDATE inside a DO block / function body). It is NOT the
-- owner's approval: draft PR + needs-human-gate; the owner approves and applies.
-- ════════════════════════════════════════════════════════════════════════
-- 20261209090000 — plans_business_premium_v1: BUSINESS €495 and PREMIUM €995 a month
-- (owner directive 2026-12-08 "every paid plan must work"; decision record
-- docs/commercial/paid-tiers-proposal-2026-11-23.md, approved #3752; work item OI-189).
--
-- Data only, two rows of public.plans:
--   org_business  BUSINESS / BUSINESS  price_eur_monthly 495  active  (catalogue company_business)
--   org_premium   PREMIUM  / PREMIUM   price_eur_monthly 995  active  (catalogue company_premium)
-- /pricing reads the card NAME from name_en / name_lt (en / lt), so the label lives here too.
-- No schema, policy, grant or function change. The existing rows (free, business = START €95,
-- agency and enterprise retired) are not touched.
--
-- A row alone sells nothing: a plan is orderable only when its Stripe price slot
-- (STRIPE_PRICE_COMPANY_BUSINESS / STRIPE_PRICE_COMPANY_PREMIUM) is ALSO set — deny by default
-- (apps/web/lib/billing/plan-change-core.ts isPlanOrderable). The owner creates the Stripe prices.
--
-- Idempotent and guarded, per slug:
--   absent                                  → INSERT (exactly one row, or refuse);
--   present with exactly the target values  → nothing (re-run is a no-op);
--   present, inactive, unpriced, same names → ACTIVATE at the figure (exactly one row, or refuse);
--   anything else (another price, another name, active at a different figure) → DRIFT: refuse.
-- RED: manual apply via MCP apply_migration only.

do $$
declare
  t record;
  n integer;
begin
  for t in
    select * from (values
      ('org_business'::text, 'BUSINESS'::text, 'BUSINESS'::text, 495),
      ('org_premium'::text,  'PREMIUM'::text,  'PREMIUM'::text,  995)
    ) as v(slug, name_en, name_lt, price)
  loop
    -- Drift check: an existing row must be either exactly the target or the
    -- inactive, unpriced placeholder of it. Anything else is not ours to overwrite.
    select count(*) into n
      from public.plans p
     where p.slug = t.slug
       and not (
         (p.price_eur_monthly = t.price and p.active = true and p.name_en = t.name_en and p.name_lt = t.name_lt)
         or (p.price_eur_monthly is null and p.active = false and p.name_en = t.name_en and p.name_lt = t.name_lt)
       );
    if n <> 0 then
      raise exception 'plans_business_premium_v1: drift on slug % (an existing row differs from the expected shape)', t.slug;
    end if;

    if exists (
      select 1 from public.plans p
       where p.slug = t.slug and p.price_eur_monthly = t.price and p.active = true
    ) then
      raise notice 'plans_business_premium_v1: % already at %, nothing changed', t.slug, t.price;
      continue;
    end if;

    if exists (select 1 from public.plans p where p.slug = t.slug) then
      update public.plans
         set price_eur_monthly = t.price,
             active = true,
             updated_at = now()
       where slug = t.slug
         and price_eur_monthly is null
         and active = false
         and name_en = t.name_en
         and name_lt = t.name_lt;
      get diagnostics n = row_count;
      if n <> 1 then
        raise exception 'plans_business_premium_v1: expected to activate exactly one % row (updated %)', t.slug, n;
      end if;
    else
      insert into public.plans (slug, name_lt, name_en, price_eur_monthly, features, active)
      values (t.slug, t.name_lt, t.name_en, t.price, '{}'::jsonb, true);
      get diagnostics n = row_count;
      if n <> 1 then
        raise exception 'plans_business_premium_v1: expected to insert exactly one % row (inserted %)', t.slug, n;
      end if;
    end if;
  end loop;

  -- Read-back inside the same transaction: both rows active at their figures.
  select count(*) into n
    from public.plans
   where (slug = 'org_business' and price_eur_monthly = 495 and active = true)
      or (slug = 'org_premium'  and price_eur_monthly = 995 and active = true);
  if n <> 2 then
    raise exception 'plans_business_premium_v1: read-back expected 2 active rows (found %)', n;
  end if;
end
$$;

-- ROLLBACK (supabase/rollbacks/<this name>.down.sql):
-- update public.plans set active = false, price_eur_monthly = null, updated_at = now()
--  where (slug = 'org_business' and price_eur_monthly = 495 and active = true)
--     or (slug = 'org_premium'  and price_eur_monthly = 995 and active = true);
-- (deactivate, never delete: billing_subscriptions / subscriptions keep their references)
