-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (columns on an existing table, one replaced and two new SECURITY
-- DEFINER functions). It is NOT the owner's approval: needs-human-gate; the
-- owner approves the exact head. Apply ONLY via Supabase MCP `apply_migration`
-- after that approval; never `db push`.
-- ════════════════════════════════════════════════════════════════════════
-- 20261225080000 — RENTAL REQUESTS: HOUSING, PREMISES, EQUIPMENT (FN-6.25)
--
-- WHAT. A person or a company asks to rent what a live RENTAL listing offers,
-- from a day to a day: places in a house, a workshop, a machine. The owner of
-- the listing accepts or declines, both sides mark the handover, and either
-- side may record that the rental ended earlier than agreed.
--
-- WHY NO NEW TABLE. A rental request is the same record as a purchase request
-- (20261223173000): one listing, two sides, the terms as shown, the same steps,
-- the same readers, conversation, bell and erasure. What it adds is a period.
-- So listing_purchases gains the period and an optional project; a row with a
-- period is a rental, a row without one is a purchase, as before.
--
-- HOW MANY. The accepted rentals of a listing never exceed the quantity it
-- states on any day. Checked when somebody asks and again, under a lock of the
-- listing, when the owner accepts. The last day is the day of leaving: a place
-- left on a day may be taken by the next person that same day. A listing that
-- states no quantity is not counted.
--
-- NO MONEY moves here, as for purchases: the two sides pay each other directly.
--
-- WHO SEES IT AND WHO ACTS. Unchanged: the table's one policy and the side rule
-- of transition_listing_purchase_v1. The project must belong to the
-- organization the request is made for.
--
-- NOT TOUCHED. No existing row, policy, grant or trigger. A purchase still
-- needs its handover method (constraint listing_purchases_method_or_rental).
--
-- @plan-cache-proof: n/a — lookups are by primary key, or by one listing's own rentals (partial index below)
--
-- PROOF. scripts/db-proof/listing-rentals-v1.sh (the whole migration chain on a
-- throwaway local PostgreSQL). DOWN:
-- supabase/rollbacks/20261225080000_listing_rentals_v1.down.sql (refuses while a rental
-- exists).
-- ════════════════════════════════════════════════════════════════════════

begin;

alter table public.listing_purchases
  add column starts_on   date,
  add column ends_on     date,
  add column ended_on    date,
  add column ended_by    text check (ended_by in ('buyer', 'seller')),
  add column project_id  uuid references public.projects(id) on delete set null;

alter table public.listing_purchases alter column fulfilment_method drop not null;

alter table public.listing_purchases
  add constraint listing_purchases_method_or_rental check (fulfilment_method is not null or starts_on is not null),
  add constraint listing_purchases_rental_period check (
    (starts_on is null) = (ends_on is null) and (starts_on is null or ends_on >= starts_on)),
  add constraint listing_purchases_rental_end check (
    (ended_on is null) = (ended_by is null)
    and (ended_on is null or (starts_on is not null and status = 'fulfilled' and ended_on between starts_on and ends_on)));

create index listing_purchases_rented_idx
  on public.listing_purchases (listing_id, starts_on)
  where starts_on is not null and status in ('accepted', 'fulfilled');
create index listing_purchases_project_idx
  on public.listing_purchases (project_id) where project_id is not null;

comment on table public.listing_purchases is
  'Request on a marketplace listing: a goods purchase (FN-6.13, delivery fields FN-6.14) or, with a period, a rental (FN-6.25). Read by its two sides; written only by request_listing_purchase_v1, request_listing_rental_v1 and transition_listing_purchase_v1. No money moves through the platform.';

-- The most that is rented out on any one day of the period. A sum only rises on
-- a day some rental starts, so those days and the first one are enough. For the
-- two functions below; nobody else may call it.
create function public.listing_rental_peak_v1(p_listing_id uuid, p_from date, p_to date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with rented as (
    select p.starts_on as from_day,
           greatest(coalesce(p.ended_on, p.ends_on), p.starts_on + 1) as free_day,
           p.quantity
      from public.listing_purchases p
     where p.listing_id = p_listing_id
       and p.starts_on is not null
       and p.status in ('accepted', 'fulfilled')
       and p.starts_on < greatest(p_to, p_from + 1)
       and greatest(coalesce(p.ended_on, p.ends_on), p.starts_on + 1) > p_from
  )
  select coalesce(max(day_sum), 0)
    from (select (select sum(r.quantity) from rented r where r.from_day <= d.day and r.free_day > d.day) as day_sum
            from (select greatest(from_day, p_from) as day from rented) d) s;
$$;
revoke all on function public.listing_rental_peak_v1(uuid, date, date) from public;
revoke all on function public.listing_rental_peak_v1(uuid, date, date) from anon;
revoke all on function public.listing_rental_peak_v1(uuid, date, date) from authenticated;

-- Somebody asks to rent. The owner, their organization and the recorded terms
-- come from the listing, never from the caller, as in request_listing_purchase_v1.
create function public.request_listing_rental_v1(
  p_listing_id uuid,
  p_quantity numeric,
  p_starts_on date,
  p_ends_on date,
  p_fulfilment_method text default null,
  p_note text default null,
  p_delivery_location_label text default null,
  p_delivery_country text default null,
  p_buyer_organization_id uuid default null,
  p_project_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_listing public.marketplace_listings%rowtype;
  v_domain text;
  v_property boolean;
  v_quantity numeric := round(p_quantity, 3);
  v_place text := nullif(left(btrim(coalesce(p_delivery_location_label, '')), 200), '');
  v_country text := nullif(upper(btrim(coalesce(p_delivery_country, ''))), '');
  v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;

  select * into v_listing from public.marketplace_listings where id = p_listing_id for share;
  if v_listing.id is null
     or v_listing.status <> 'active'
     or (v_listing.expires_at is not null and v_listing.expires_at <= now()) then
    raise exception 'listing_not_active' using errcode = 'P0002';
  end if;

  select r.domain into v_domain from public.market_subject_types r where r.subject = v_listing.category;
  if v_listing.listing_kind <> 'rental' or v_domain is null or v_domain not in ('goods', 'work_resource') then
    raise exception 'listing_not_rentable' using errcode = '22023';
  end if;
  v_property := v_listing.category in ('accommodation', 'premises');

  if v_listing.owner_id = v_uid
     or (v_listing.organization_id is not null and public.manages_organization(v_listing.organization_id)) then
    raise exception 'cannot_rent_own_listing' using errcode = '42501';
  end if;
  if p_buyer_organization_id is not null and not public.manages_organization(p_buyer_organization_id) then
    raise exception 'not_authorized_for_organization' using errcode = '42501';
  end if;
  if p_project_id is not null and not exists (
       select 1 from public.projects p
        where p.id = p_project_id and p.organization_id = p_buyer_organization_id) then
    raise exception 'project_not_of_organization' using errcode = '42501';
  end if;

  if v_quantity is null or v_quantity <= 0 or v_quantity >= 100000000000 then
    raise exception 'invalid_quantity' using errcode = '22023';
  end if;
  if v_listing.quantity is not null and v_quantity > v_listing.quantity then
    raise exception 'quantity_exceeds_listing' using errcode = '22023';
  end if;

  -- One day of room for the caller's own day, as for a purchase. Property is
  -- rented by the night, so the two days differ; a tool may go back the same day.
  if p_starts_on is null or p_ends_on is null
     or p_starts_on < current_date - 1 or p_ends_on > date '9999-12-31'
     or p_ends_on < p_starts_on or (v_property and p_ends_on = p_starts_on) then
    raise exception 'invalid_rental_period' using errcode = '22023';
  end if;

  -- Property is where it is; a movable thing is picked up or delivered.
  if not v_property then
    if p_fulfilment_method is null or p_fulfilment_method not in ('pickup', 'delivery') then
      raise exception 'invalid_fulfilment_method' using errcode = '22023';
    end if;
    if p_fulfilment_method = 'delivery' and v_place is null then
      raise exception 'delivery_place_required' using errcode = '22023';
    end if;
    if v_country is not null and not exists (select 1 from public.countries c where c.code = v_country) then
      raise exception 'invalid_country' using errcode = '22023';
    end if;
  end if;

  if (select count(*) from public.listing_purchases p
       where p.listing_id = v_listing.id and p.buyer_id = v_uid
         and p.created_at > now() - interval '1 day') >= 5 then
    raise exception 'too_many_requests' using errcode = '22023';
  end if;
  if v_listing.quantity is not null
     and public.listing_rental_peak_v1(v_listing.id, p_starts_on, p_ends_on) + v_quantity > v_listing.quantity then
    raise exception 'period_not_available' using errcode = '22023';
  end if;

  insert into public.listing_purchases (
    listing_id, seller_id, seller_organization_id, buyer_id, buyer_organization_id,
    listing_title, unit, price_amount, currency, price_text,
    quantity, buyer_note, fulfilment_method, delivery_location_label, delivery_country,
    starts_on, ends_on, project_id)
  values (
    v_listing.id, v_listing.owner_id, v_listing.organization_id, v_uid, p_buyer_organization_id,
    v_listing.title, v_listing.unit, v_listing.price_amount, v_listing.currency, v_listing.price_text,
    v_quantity, nullif(left(btrim(coalesce(p_note, '')), 2000), ''),
    case when not v_property then p_fulfilment_method end,
    case when not v_property and p_fulfilment_method = 'delivery' then v_place end,
    case when not v_property and p_fulfilment_method = 'delivery' then v_country end,
    p_starts_on, p_ends_on, p_project_id)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then raise exception 'already_requested' using errcode = '23505'; end if;
  return v_id;
end;
$$;
revoke all on function public.request_listing_rental_v1(uuid, numeric, date, date, text, text, text, text, uuid, uuid) from public;
revoke all on function public.request_listing_rental_v1(uuid, numeric, date, date, text, text, text, text, uuid, uuid) from anon;
grant execute on function public.request_listing_rental_v1(uuid, numeric, date, date, text, text, text, text, uuid, uuid) to authenticated;

-- The later steps, for both kinds. Against 20261223173000 this adds three
-- things and changes none: the lock of a rental's listing, 'period_not_available'
-- on accept, and the action 'end_rental'. The signature and grants stay.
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
  v_stock numeric;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;

  -- Two acceptances of one rental listing take turns on the listing, and the
  -- listing is locked before the request, in the order its deletion locks them.
  if p_action = 'accept' then
    select l.quantity into v_stock from public.marketplace_listings l
     where l.id = (select p.listing_id from public.listing_purchases p where p.id = p_id and p.starts_on is not null)
       for no key update;
  end if;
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
    -- A listing that states no quantity leaves the count to its owner.
    if p_action = 'accept' and v_row.starts_on is not null and v_stock is not null
       and public.listing_rental_peak_v1(v_row.listing_id, v_row.starts_on, v_row.ends_on) + v_row.quantity > v_stock then
      return 'period_not_available';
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

  -- A rental that ends before the agreed day: the agreed days stay in the row,
  -- the place is free again from the day it ended.
  elsif p_action = 'end_rental' then
    if v_row.starts_on is null or v_row.status <> 'fulfilled' or v_row.ended_on is not null
       or current_date >= v_row.ends_on then
      return 'invalid_transition';
    end if;
    update public.listing_purchases
       set ended_on = greatest(current_date, starts_on), ended_by = v_side, updated_at = now()
     where id = p_id;

  else
    return 'bad_action';
  end if;
  return 'ok';
end;
$$;
revoke all on function public.transition_listing_purchase_v1(uuid, text, text, text) from public;
revoke all on function public.transition_listing_purchase_v1(uuid, text, text, text) from anon;

commit;
