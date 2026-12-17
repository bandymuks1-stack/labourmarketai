-- Rollback of plans_start_95_v1: restores the business row to €99 and the ORGANIZATION name.
-- Guarded: changes exactly the one row the migration set, or refuses.
do $$
declare
  n integer;
begin
  update public.plans
     set price_eur_monthly = 99,
         name_en = 'Organization',
         name_lt = 'Organizacija'
   where slug = 'business'
     and price_eur_monthly = 95
     and name_en = 'START'
     and name_lt = 'START';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'plans_start_95_v1 rollback: expected to update exactly one row (updated %)', n;
  end if;
end
$$;
