-- OI-195 / #4064. Hold confirmation writes and revert dependent clients
-- before DOWN. Never discard an observed revision or a bound agreement.
-- If this guard refuses, preserve the data and use a reviewed forward fix.
begin;
lock table public.team_demand_offers, public.team_demand_offer_terms in access exclusive mode;
do $guard$
declare r record;
begin
  for r in select * from (values
      ('public.confirm_team_demand_offer_terms_v1(uuid,integer)', 'ef3905a8a0040b02c6c58c6e7b848313'),
      ('public.confirm_team_demand_offer_terms_v2(uuid,integer,text)', '2010e3adb8a718c3e7bc5a81b74d5dfd'),
      ('public.team_demand_offer_progress_v2(uuid)', 'e2a740a88db973351a4d8b600fea642b'),
      ('public.rotate_offer_crew_revision_v2()', 'bbf0f65bd42f2a834630037acb73e1c9'),
      ('public.team_demand_offer_progress_v1(uuid)', '31eed85f076cb9dc19430e755524f69d')
    ) v(sig, reviewed_source)
  loop
    if (select md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = r.sig::regprocedure)
         is distinct from r.reviewed_source then
      raise exception 'Offer consent: re-review changed function %', r.sig;
    end if;
  end loop;
end $guard$;

do $metadata$
declare trigger_oid oid; fingerprint text;
begin
  -- Pin actual per-installation ownership and ACLs, including optional
  -- platform default grants, without storing any identity in the comment.
  select t.oid, encode(sha256(convert_to(jsonb_build_array(
    pg_get_triggerdef(t.oid), t.tgenabled,
    (select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid), p.proowner, p.proacl)
                        order by p.proname)
       from pg_catalog.pg_proc p
      where p.oid in (
        'public.team_demand_offer_progress_v1(uuid)'::regprocedure,
        'public.confirm_team_demand_offer_terms_v1(uuid,integer)'::regprocedure,
        'public.team_demand_offer_progress_v2(uuid)'::regprocedure,
        'public.confirm_team_demand_offer_terms_v2(uuid,integer,text)'::regprocedure,
        'public.rotate_offer_crew_revision_v2()'::regprocedure))
    )::text, 'UTF8')), 'hex')
  into trigger_oid, fingerprint
  from pg_catalog.pg_trigger t
  where t.tgrelid = 'public.team_demand_offers'::regclass
    and t.tgname = 'rotate_offer_crew_revision_v2' and not t.tgisinternal;
  if trigger_oid is null or fingerprint is null then
    raise exception 'Missing offer revision guard';
  end if;
  if obj_description(trigger_oid, 'pg_trigger') is distinct from 'OI-195:' || fingerprint then
    raise exception 'Offer consent metadata changed - re-review before rollback';
  end if;
end $metadata$;

do $guard$
begin
  if exists (select 1 from public.team_demand_offers where crew_revision is not null)
     or exists (select 1 from public.team_demand_offer_terms where confirmed_crew_token is not null)
     or exists (select 1 from public.audit_logs where entity = 'team_demand_offers'
                 and action in ('team_demand_offer_terms_agreed_v1','team_demand_offer_terms_confirmed_v1')
                 and payload ->> 'crew_token' is not null) then
    raise exception 'Offer consent revisions in use - forward-fix';
  end if;
end $guard$;

-- Replacing the same signature preserves its original owner and ACL.
create or replace function public.confirm_team_demand_offer_terms_v1(
  p_offer_id         uuid,
  p_expected_version integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid     uuid := auth.uid();
  o       record;
  v_side  text;
  v_terms record;
  v_both  boolean;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  -- the offer first (the proposal RPC's lock order), then its terms
  select t.id, t.status into o
    from public.team_demand_offers t where t.id = p_offer_id for update;
  if not found then
    raise exception 'Not authorized to confirm these terms' using errcode = '42501';
  end if;
  v_side := public.team_offer_party_side_v1(o.id);
  if v_side is null then
    raise exception 'Not authorized to confirm these terms' using errcode = '42501';
  end if;
  -- Confirmation follows the client's preliminary yes; before it there is
  -- nothing to confirm, and after the hand-off the agreement is closed.
  if o.status <> 'accepted' then
    raise exception 'offer_not_accepted' using errcode = '22023';
  end if;

  select t.id, t.version, t.status, t.supplier_confirmed_at, t.receiver_confirmed_at into v_terms
    from public.team_demand_offer_terms t
   where t.offer_id = o.id
   order by t.version desc
   limit 1
   for update;
  if v_terms.id is null or v_terms.status not in ('proposed', 'accepted') then
    raise exception 'terms_missing' using errcode = '22023';
  end if;
  -- Only the version ON THE SCREEN: a newer one refuses.
  if v_terms.version is distinct from p_expected_version then
    raise exception 'terms_changed' using errcode = '22023';
  end if;

  if (v_side = 'supplier' and v_terms.supplier_confirmed_at is not null)
     or (v_side = 'receiver' and v_terms.receiver_confirmed_at is not null) then
    return jsonb_build_object('outcome', 'already_confirmed', 'version', v_terms.version);
  end if;

  if v_side = 'supplier' then
    update public.team_demand_offer_terms
       set supplier_confirmed_at = now(), supplier_confirmed_by = uid
     where id = v_terms.id;
  else
    update public.team_demand_offer_terms
       set receiver_confirmed_at = now(), receiver_confirmed_by = uid
     where id = v_terms.id;
  end if;

  select (t.supplier_confirmed_at is not null and t.receiver_confirmed_at is not null) into v_both
    from public.team_demand_offer_terms t where t.id = v_terms.id;
  if v_both then
    update public.team_demand_offer_terms
       set status = 'accepted',
           decided_by = coalesce(decided_by, uid),
           decided_at = coalesce(decided_at, now())
     where id = v_terms.id;
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (uid,
          case when v_both then 'team_demand_offer_terms_agreed_v1'
               else 'team_demand_offer_terms_confirmed_v1' end,
          'team_demand_offers', o.id,
          jsonb_build_object('version', v_terms.version, 'side', v_side));
  return jsonb_build_object('outcome', case when v_both then 'agreed' else 'confirmed' end,
                            'version', v_terms.version);
end;
$$;

drop function public.confirm_team_demand_offer_terms_v2(uuid,integer,text);
drop function public.team_demand_offer_progress_v2(uuid);
drop trigger rotate_offer_crew_revision_v2 on public.team_demand_offers;
drop function public.rotate_offer_crew_revision_v2();
alter table public.team_demand_offer_terms drop column confirmed_crew_token;
alter table public.team_demand_offers drop column crew_revision;
commit;
