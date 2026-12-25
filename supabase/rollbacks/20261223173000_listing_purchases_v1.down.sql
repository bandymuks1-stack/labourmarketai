-- DOWN for 20261223173000_listing_purchases_v1.sql
-- Refuses while any purchase exists: a rollback never removes a buyer's or a
-- seller's record.
begin;

do $$
begin
  if to_regclass('public.listing_purchases') is not null then
    lock table public.listing_purchases in access exclusive mode;
    if exists (select 1 from public.listing_purchases) then
      raise exception 'rollback refused: listing_purchases holds rows';
    end if;
  end if;
end $$;

delete from public.privacy_erasure_registry_v3
 where schema_name = 'public' and table_name = 'listing_purchases'
   and column_name in ('buyer_id', 'seller_id', 'carrier_note_by');

drop function if exists public.listing_purchase_counterpart_v1(uuid);
drop function if exists public.transition_listing_purchase_v1(uuid, text, text, text);
drop function if exists public.request_listing_purchase_v1(uuid, numeric, text, text, text, text, date, uuid);
drop table if exists public.listing_purchases;

commit;
