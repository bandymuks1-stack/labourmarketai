-- DOWN for 20261225080000_listing_rentals_v1.sql
-- Refuses while any rental exists: a rollback never removes either side's record.
-- Purchases stay as they are.
begin;

do $$
begin
  lock table public.listing_purchases in access exclusive mode;
  if exists (select 1 from public.listing_purchases where starts_on is not null) then
    raise exception 'rollback refused: listing_purchases holds rentals';
  end if;
end $$;

-- The body of 20261223173000, word for word.
create or replace function public.transition_listing_purchase_v1(
  p_id uuid,
  p_action text,
  p_note text default null,
  p_carrier_note text default null
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.listing_purchases%rowtype;
  v_sells boolean;
  v_buys boolean;
  v_side text;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 2000), '');
  v_carrier text := nullif(left(btrim(coalesce(p_carrier_note, '')), 500), '');
  v_marked_at timestamptz;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;

  select * into v_row from public.listing_purchases where id = p_id for update;
  -- One side per person: who they are on the purchase first, then the
  -- organization they manage. Nobody marks the handover for both. A side that
  -- is an organization is answered only by who manages it now, also when the
  -- person is the one who published the listing or asked to buy.
  v_sells := v_row.seller_organization_id is not null and public.manages_organization(v_row.seller_organization_id);
  v_buys  := v_row.buyer_organization_id is not null and public.manages_organization(v_row.buyer_organization_id);
  v_side := case
    when v_row.id is null then null
    when v_row.seller_id = v_uid and (v_row.seller_organization_id is null or v_sells) then 'seller'
    when v_row.buyer_id = v_uid and (v_row.buyer_organization_id is null or v_buys) then 'buyer'
    when v_sells then 'seller'
    when v_buys then 'buyer'
  end;
  if v_side is null then return 'not_found'; end if;

  if p_action in ('accept', 'decline') then
    if v_side <> 'seller' then return 'not_seller'; end if;
    if v_row.status <> 'requested' then return 'invalid_transition'; end if;
    if p_action = 'accept' and v_row.buyer_organization_id is null
       and v_row.buyer_id = public.privacy_erasure_sentinel_profile_id() then
      return 'other_party_left';
    end if;
    update public.listing_purchases
       set status = case p_action when 'accept' then 'accepted' else 'declined' end,
           -- For an organization, whoever answers is the person on it from here on,
           -- and the one whose erasure removes seller_note.
           seller_id = case when v_row.seller_organization_id is null then seller_id else v_uid end,
           seller_note = v_note, carrier_note = v_carrier,
           carrier_note_by = case when v_carrier is not null then v_uid end,
           responded_at = now(), updated_at = now()
     where id = p_id;

  elsif p_action = 'handed_over' then
    v_marked_at := case v_side when 'seller' then v_row.seller_handed_over_at else v_row.buyer_handed_over_at end;
    -- A repeated press changes nothing.
    if v_marked_at is not null and v_row.status in ('accepted', 'fulfilled') then return 'ok'; end if;
    if v_row.status <> 'accepted' then return 'invalid_transition'; end if;
    update public.listing_purchases
       set seller_handed_over_at = case v_side when 'seller' then now() else seller_handed_over_at end,
           buyer_handed_over_at  = case v_side when 'buyer'  then now() else buyer_handed_over_at end,
           carrier_note = case when v_side = 'seller' and v_carrier is not null then v_carrier else carrier_note end,
           carrier_note_by = case when v_side = 'seller' and v_carrier is not null then v_uid else carrier_note_by end,
           status = case when (case v_side when 'seller' then buyer_handed_over_at else seller_handed_over_at end)
                              is not null then 'fulfilled' else status end,
           updated_at = now()
     where id = p_id;

  elsif p_action = 'cancel' then
    if not (v_row.status = 'accepted' or (v_row.status = 'requested' and v_side = 'buyer')) then
      return 'invalid_transition';
    end if;
    v_marked_at := case v_side when 'seller' then v_row.seller_handed_over_at else v_row.buyer_handed_over_at end;
    if v_marked_at is not null then return 'already_handed_over'; end if;
    update public.listing_purchases
       set status = 'cancelled', cancelled_by = v_side, cancelled_at = now(), updated_at = now()
     where id = p_id;

  else
    return 'bad_action';
  end if;
  return 'ok';
end;
$$;

delete from public.privacy_erasure_registry_v3 where schema_name = 'public' and table_name = 'listing_rental_people';
drop function if exists public.set_listing_rental_person_v1(uuid, uuid, date, date);
drop table if exists public.listing_rental_people;
drop function if exists public.request_listing_rental_v1(uuid, numeric, date, date, text, text, text, text, uuid, uuid);
drop function if exists public.listing_rental_peak_v1(uuid, date, date);

drop index if exists public.listing_purchases_rented_idx;
drop index if exists public.listing_purchases_project_idx;
alter table public.listing_purchases
  drop constraint if exists listing_purchases_method_or_rental,
  drop constraint if exists listing_purchases_rental_period,
  drop constraint if exists listing_purchases_rental_end;
alter table public.listing_purchases
  drop column if exists project_id,
  drop column if exists ended_by,
  drop column if exists ended_on,
  drop column if exists ends_on,
  drop column if exists starts_on;
alter table public.listing_purchases alter column fulfilment_method set not null;

comment on table public.listing_purchases is
  'Goods purchase request on a marketplace listing (FN-6.13, delivery fields FN-6.14). Read by its two sides; written only by request_listing_purchase_v1 and transition_listing_purchase_v1. No money moves through the platform.';

commit;
