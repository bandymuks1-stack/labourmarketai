-- Rollback of plans_business_premium_v1: takes BUSINESS (org_business) and PREMIUM (org_premium)
-- off sale. DEACTIVATES and unprices the two rows; never deletes them, so any subscription or
-- history row that points at them keeps its reference. The rows then match the migration's
-- "inactive, unpriced placeholder" shape, so a later re-apply activates them again.
-- Guarded: changes exactly the two rows the migration set, or refuses.
do $$
declare
  n integer;
begin
  update public.plans
     set active = false,
         price_eur_monthly = null,
         updated_at = now()
   where (slug = 'org_business' and price_eur_monthly = 495 and active = true and name_en = 'BUSINESS' and name_lt = 'BUSINESS')
      or (slug = 'org_premium'  and price_eur_monthly = 995 and active = true and name_en = 'PREMIUM'  and name_lt = 'PREMIUM');
  get diagnostics n = row_count;
  if n <> 2 then
    raise exception 'plans_business_premium_v1 rollback: expected to update exactly two rows (updated %)', n;
  end if;
end
$$;
