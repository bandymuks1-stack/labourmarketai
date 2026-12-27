-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (a new table with its grant, and three SECURITY DEFINER functions). It
-- is NOT the owner's approval: needs-human-gate; the owner approves the exact
-- head. Apply ONLY via Supabase MCP `apply_migration` after that approval;
-- never `db push`.
-- ════════════════════════════════════════════════════════════════════════
-- 20261223173000 — GOODS PURCHASE REQUESTS (FN-6.13, delivery fields FN-6.14)
--
-- WHAT. A buyer asks to buy goods from a live listing; the seller accepts or
-- declines; after the handover EACH side marks it, and the second mark closes
-- the purchase.
--   requested -> accepted -> fulfilled   (fulfilled = both sides marked it)
--   requested -> declined                (seller)
--   requested | accepted -> cancelled    (buyer; the seller only from accepted;
--                                         never by a side that marked the handover)
-- A closed purchase never moves again. When one side marked the handover and
-- the other cancelled, both statements stay in the row and on the page.
--
-- NO MONEY moves here: the two sides pay each other directly, outside the
-- platform. The table holds no payment column; a later checkout is a change of
-- its own (MKT-7, two owner acts).
--
-- WHY A NEW TABLE. marketplace_listings is the thing offered: one row, many
-- buyers. service_offering_requests has the same shape for services, but its
-- foreign key, rules and conversation source belong to service_offerings.
-- customer_requests is demand, and a purchase answers a published offer
-- (SEP-4). Proposals and contracts are written by one owner. Finance records
-- hold money facts. So this is one table beside the listing, with the same
-- two-party read and function-only writes as service_offering_requests, and
-- manages_organization, the rule the listing functions already use.
--
-- WHO SEES IT AND WHO ACTS. A side is a person, or an organization through the
-- people who manage it NOW. Whoever left an organization no longer acts for it,
-- and no longer sees what is asked of it: a buyer's address and note reach only
-- its present managers, even when the person who left published the listing. A
-- buyer keeps reading what they asked for themselves (P4), without a button.
-- Besides the two sides only the platform administrator reads. Nothing for
-- anon. A stranger who guesses an id gets the same answer as for an id that
-- does not exist.
--
-- An organization with purchases is not deleted (ON DELETE RESTRICT; the
-- product archives organizations). SET NULL would turn the organization's
-- purchase into a personal one of whoever published the listing.
--
-- WHAT IT RECORDS. Title, unit and price AS SHOWN when the buyer asked: the
-- listing may change or close later. listing_id is ON DELETE SET NULL, so a
-- deleted listing never erases somebody's purchase.
--
-- DELIVERY (FN-6.14) is pickup or delivery, a place in the buyer's own words,
-- a country, a wanted date and the seller's note about the handover. No
-- carrier integration.
--
-- REFUSALS. 42501 (not allowed), 22023 (bad input, or the same buyer's sixth
-- request on one listing within a day), P0002 (no such live listing), 23505
-- (already asked): none of them is repeated by PostgREST.
-- transition_listing_purchase_v1 answers with a word and does not raise.
--
-- NOT TOUCHED. No existing table, rule, function, trigger or row.
--
-- @plan-cache-proof: n/a — every lookup is by primary key, or by one person's or one organization's own few rows
--
-- PROOF. scripts/db-proof/listing-purchases-v1.sh (the whole migration chain on
-- a throwaway local PostgreSQL). DOWN:
-- supabase/rollbacks/20261223173000_listing_purchases_v1.down.sql (refuses
-- while a purchase exists).
-- ════════════════════════════════════════════════════════════════════════

begin;

create table public.listing_purchases (
  id                       uuid primary key default gen_random_uuid(),
  listing_id               uuid references public.marketplace_listings(id) on delete set null,
  seller_id                uuid not null references public.profiles(id) on delete cascade,
  seller_organization_id   uuid references public.organizations(id) on delete restrict,
  buyer_id                 uuid not null references public.profiles(id) on delete cascade,
  buyer_organization_id    uuid references public.organizations(id) on delete restrict,
  listing_title            text not null check (char_length(listing_title) between 1 and 160),
  unit                     text check (char_length(unit) <= 24),
  price_amount             numeric(14,2) check (price_amount >= 0),
  currency                 char(3) check (currency ~ '^[A-Z]{3}$'),
  price_text               text check (char_length(price_text) <= 80),
  quantity                 numeric(14,3) not null check (quantity > 0 and quantity < 100000000000),
  buyer_note               text check (char_length(buyer_note) <= 2000),
  fulfilment_method        text not null check (fulfilment_method in ('pickup', 'delivery')),
  -- request_listing_purchase_v1 asks for the place of a delivery. There is no
  -- table rule for it on purpose: an erased account's place is set to null.
  delivery_location_label  text check (char_length(delivery_location_label) <= 200),
  delivery_country         char(2) check (delivery_country ~ '^[A-Z]{2}$'),
  requested_date           date,
  status                   text not null default 'requested'
                             check (status in ('requested', 'accepted', 'fulfilled', 'declined', 'cancelled')),
  seller_note              text check (char_length(seller_note) <= 2000),
  carrier_note             text check (char_length(carrier_note) <= 500),
  -- Who wrote it: for an organization the handover may be marked by another
  -- manager than the one who accepted (seller_id wrote seller_note).
  carrier_note_by          uuid references public.profiles(id) on delete set null,
  responded_at             timestamptz,
  seller_handed_over_at    timestamptz,
  buyer_handed_over_at     timestamptz,
  cancelled_by             text check (cancelled_by in ('buyer', 'seller')),
  cancelled_at             timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  constraint listing_purchases_price_needs_currency check (price_amount is null or currency is not null),
  constraint listing_purchases_fulfilled_by_both check (
    (status = 'fulfilled') = (seller_handed_over_at is not null and buyer_handed_over_at is not null)),
  constraint listing_purchases_cancel_coherent check (
    (status = 'cancelled') = (cancelled_by is not null and cancelled_at is not null))
);

-- One open request per buyer and listing: a repeated press writes nothing.
-- The erased person is not one buyer: two buyers of one listing may both leave.
create unique index listing_purchases_one_open_idx
  on public.listing_purchases (listing_id, buyer_id)
  where status = 'requested' and buyer_id <> public.privacy_erasure_sentinel_profile_id();
create index listing_purchases_seller_idx on public.listing_purchases (seller_id);
create index listing_purchases_buyer_idx on public.listing_purchases (buyer_id);
create index listing_purchases_seller_org_idx
  on public.listing_purchases (seller_organization_id) where seller_organization_id is not null;
create index listing_purchases_buyer_org_idx
  on public.listing_purchases (buyer_organization_id) where buyer_organization_id is not null;
create index listing_purchases_carrier_note_by_idx
  on public.listing_purchases (carrier_note_by) where carrier_note_by is not null;

comment on table public.listing_purchases is
  'Goods purchase request on a marketplace listing (FN-6.13, delivery fields FN-6.14). Read by its two sides; written only by request_listing_purchase_v1 and transition_listing_purchase_v1. No money moves through the platform.';

alter table public.listing_purchases enable row level security;
alter table public.listing_purchases force row level security;

create policy listing_purchases_select on public.listing_purchases
  for select to authenticated
  using (
    buyer_id = (select auth.uid())
    or (seller_organization_id is null and seller_id = (select auth.uid()))
    or (seller_organization_id is not null and public.manages_organization(seller_organization_id))
    or (buyer_organization_id is not null and public.manages_organization(buyer_organization_id))
    or (select public.is_admin())
  );

revoke all on public.listing_purchases from public;
revoke all on public.listing_purchases from anon;
revoke all on public.listing_purchases from authenticated;
grant select on public.listing_purchases to authenticated;

-- The buyer asks. The seller, the selling organization and the recorded terms
-- come from the listing, never from the caller.
create function public.request_listing_purchase_v1(
  p_listing_id uuid,
  p_quantity numeric,
  p_fulfilment_method text,
  p_note text default null,
  p_delivery_location_label text default null,
  p_delivery_country text default null,
  p_requested_date date default null,
  p_buyer_organization_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_listing public.marketplace_listings%rowtype;
  v_domain text;
  v_quantity numeric := round(p_quantity, 3);
  v_place text := nullif(left(btrim(coalesce(p_delivery_location_label, '')), 200), '');
  v_country text := nullif(upper(btrim(coalesce(p_delivery_country, ''))), '');
  v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;

  -- Held until this request is written: a listing closed at the same moment is
  -- either still live here, or read as closed.
  select * into v_listing from public.marketplace_listings where id = p_listing_id for share;
  if v_listing.id is null
     or v_listing.status <> 'active'
     or (v_listing.expires_at is not null and v_listing.expires_at <= now()) then
    raise exception 'listing_not_active' using errcode = 'P0002';
  end if;

  -- Goods are bought: a sale of goods, or of a movable work resource. Not a
  -- rental, not a "looking for", not property.
  select r.domain into v_domain from public.market_subject_types r where r.subject = v_listing.category;
  if v_listing.listing_kind <> 'sale'
     or v_domain is null or v_domain not in ('goods', 'work_resource')
     or v_listing.category in ('accommodation', 'premises') then
    raise exception 'listing_not_purchasable' using errcode = '22023';
  end if;

  if v_listing.owner_id = v_uid
     or (v_listing.organization_id is not null and public.manages_organization(v_listing.organization_id)) then
    raise exception 'cannot_purchase_own_listing' using errcode = '42501';
  end if;
  if p_buyer_organization_id is not null and not public.manages_organization(p_buyer_organization_id) then
    raise exception 'not_authorized_for_organization' using errcode = '42501';
  end if;

  if v_quantity is null or v_quantity <= 0 or v_quantity >= 100000000000 then
    raise exception 'invalid_quantity' using errcode = '22023';
  end if;
  if v_listing.quantity is not null and v_quantity > v_listing.quantity then
    raise exception 'quantity_exceeds_listing' using errcode = '22023';
  end if;
  if p_fulfilment_method is null or p_fulfilment_method not in ('pickup', 'delivery') then
    raise exception 'invalid_fulfilment_method' using errcode = '22023';
  end if;
  if p_fulfilment_method = 'delivery' and v_place is null then
    raise exception 'delivery_place_required' using errcode = '22023';
  end if;
  if v_country is not null and not exists (select 1 from public.countries c where c.code = v_country) then
    raise exception 'invalid_country' using errcode = '22023';
  end if;
  -- One day of room: the buyer's own day may be behind the server's (UTC).
  -- The last day is the last one a date field can hold; 'infinity' is past it.
  if p_requested_date < current_date - 1 or p_requested_date > date '9999-12-31' then
    raise exception 'invalid_requested_date' using errcode = '22023';
  end if;
  -- Asking, taking it back and asking again has an end. Two calls at once do
  -- not pass this together: only one open request fits the index above.
  if (select count(*) from public.listing_purchases p
       where p.listing_id = v_listing.id and p.buyer_id = v_uid
         and p.created_at > now() - interval '1 day') >= 5 then
    raise exception 'too_many_requests' using errcode = '22023';
  end if;

  insert into public.listing_purchases (
    listing_id, seller_id, seller_organization_id, buyer_id, buyer_organization_id,
    listing_title, unit, price_amount, currency, price_text,
    quantity, buyer_note, fulfilment_method, delivery_location_label, delivery_country, requested_date)
  values (
    v_listing.id, v_listing.owner_id, v_listing.organization_id, v_uid, p_buyer_organization_id,
    v_listing.title, v_listing.unit, v_listing.price_amount, v_listing.currency, v_listing.price_text,
    v_quantity, nullif(left(btrim(coalesce(p_note, '')), 2000), ''), p_fulfilment_method,
    case when p_fulfilment_method = 'delivery' then v_place end,
    case when p_fulfilment_method = 'delivery' then v_country end,
    p_requested_date)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then raise exception 'already_requested' using errcode = '23505'; end if;
  return v_id;
end;
$$;

-- Every later step, by either side. The row is locked first, so of two
-- actions at once the second sees what the first one did. Answers 'ok' or the
-- reason. p_note and p_carrier_note are the seller's words; a buyer's are not
-- recorded (the two talk in their conversation).
create function public.transition_listing_purchase_v1(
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

-- Whom the caller talks to about a live or finished purchase: the other side's
-- person, or for an organization somebody who manages it NOW - the one on the
-- purchase while they still do, else an owner, else who came first. Null for
-- anybody who may not act for a side, and when nobody is there any more. The
-- two lists are the arms of manages_organization, which answers only for the
-- caller.
create function public.listing_purchase_counterpart_v1(p_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.listing_purchases%rowtype;
  v_sells boolean;
  v_buys boolean;
  v_other uuid;
  v_other_org uuid;
begin
  if v_uid is null then return null; end if;
  select * into v_row from public.listing_purchases
   where id = p_id and status in ('requested', 'accepted', 'fulfilled');
  if v_row.id is null then return null; end if;

  -- The caller's side, in the order of transition_listing_purchase_v1.
  v_sells := v_row.seller_organization_id is not null and public.manages_organization(v_row.seller_organization_id);
  v_buys  := v_row.buyer_organization_id is not null and public.manages_organization(v_row.buyer_organization_id);
  if v_row.seller_id = v_uid and (v_row.seller_organization_id is null or v_sells) then
    v_other := v_row.buyer_id; v_other_org := v_row.buyer_organization_id;
  elsif (v_row.buyer_id = v_uid and (v_row.buyer_organization_id is null or v_buys)) or (v_buys and not v_sells) then
    v_other := v_row.seller_id; v_other_org := v_row.seller_organization_id;
  elsif v_sells then
    v_other := v_row.buyer_id; v_other_org := v_row.buyer_organization_id;
  else
    return null;
  end if;

  if v_other_org is null then
    return case when v_other not in (v_uid, public.privacy_erasure_sentinel_profile_id()) then v_other end;
  end if;
  return (
    select m.profile_id
      from (
        select ec.profile_id, ec.relationship_slug as role, ec.created_at
          from public.engagement_contexts ec
         where ec.organization_id = v_other_org and ec.status = 'active'
           and ec.relationship_slug in ('manager', 'owner', 'external_manager')
        union all
        select cm.profile_id, cm.role, cm.created_at
          from public.company_memberships cm
         where cm.organization_id = v_other_org and cm.status = 'active'
           and cm.role in ('owner', 'admin', 'manager', 'external_manager')
      ) m
     where m.profile_id not in (v_uid, public.privacy_erasure_sentinel_profile_id())
     order by (m.profile_id = v_other) desc, (m.role = 'owner') desc, m.created_at, m.profile_id
     limit 1);
end;
$$;

revoke all on function public.request_listing_purchase_v1(uuid, numeric, text, text, text, text, date, uuid) from public;
revoke all on function public.request_listing_purchase_v1(uuid, numeric, text, text, text, text, date, uuid) from anon;
grant execute on function public.request_listing_purchase_v1(uuid, numeric, text, text, text, text, date, uuid) to authenticated;
revoke all on function public.transition_listing_purchase_v1(uuid, text, text, text) from public;
revoke all on function public.transition_listing_purchase_v1(uuid, text, text, text) from anon;
grant execute on function public.transition_listing_purchase_v1(uuid, text, text, text) to authenticated;
revoke all on function public.listing_purchase_counterpart_v1(uuid) from public;
revoke all on function public.listing_purchase_counterpart_v1(uuid) from anon;
grant execute on function public.listing_purchase_counterpart_v1(uuid) to authenticated;

-- Account erasure (a person column without a row here refuses the whole
-- erasure). The purchase is the other side's record too: the person is replaced
-- by the sentinel and their own words are removed. No retention period is named
-- yet, so the plan sends an account with a purchase to a human review, exactly
-- as service_offering_requests does today.
insert into public.privacy_erasure_registry_v3
  (schema_name, table_name, column_name, parent, fk_rule_expected, treatment, decided_by, legal_review, legal_basis, scrub_columns, note) values
('public', 'listing_purchases', 'buyer_id', 'profiles', 'cascade', 'sever_sentinel', 'engineering', true, 'Art. 17(3)(b)/(e): the other side''s record of a goods purchase the person took part in - LEGAL TO CONFIRM the retention period', array['buyer_note', 'delivery_location_label', 'delivery_country'], 'severed to the sentinel before the account is deleted, so the cascade finds nothing'),
('public', 'listing_purchases', 'seller_id', 'profiles', 'cascade', 'sever_sentinel', 'engineering', true, 'Art. 17(3)(b)/(e): the other side''s record of a goods purchase the person took part in - LEGAL TO CONFIRM the retention period', array['seller_note'], 'severed to the sentinel before the account is deleted, so the cascade finds nothing'),
('public', 'listing_purchases', 'carrier_note_by', 'profiles', 'set null', 'set_null', 'engineering', false, 'nullable reference; severed by NULL', array['carrier_note'], 'the author of the note, not always the person in seller_id; their words go with them');

commit;
