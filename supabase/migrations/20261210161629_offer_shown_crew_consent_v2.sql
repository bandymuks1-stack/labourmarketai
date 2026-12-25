-- @human-gate-approved — acknowledgement ONLY that this is an intentional RED
-- change (SECURITY DEFINER functions with grants). It is NOT the owner's
-- approval of a head: the PR stays needs-human-gate until that is given.
-- OI-195 / #4064. RED. Requires 20261209230000. Does not replace or
-- depend on a particular naming body: compatible before/after #4065.
-- Install before clients. Old company confirmations require a refresh.
-- ROLLBACK: supabase/rollbacks/20261210161629_offer_shown_crew_consent_v2.down.sql (unused only).
begin;

do $guard$
declare r record;
begin
  for r in select * from (values
      ('public.confirm_team_demand_offer_terms_v1(uuid,integer)', 'ffac4921ee838c756f533f85fddfe4cd'),
      ('public.team_demand_offer_progress_v1(uuid)', '31eed85f076cb9dc19430e755524f69d')
    ) v(sig, reviewed_source)
  loop
    if (select md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = r.sig::regprocedure)
         is distinct from r.reviewed_source then
      raise exception 'Offer consent: re-review changed function %', r.sig;
    end if;
    if not exists (
      select 1 from pg_catalog.pg_proc p
      join pg_catalog.pg_language l on l.oid = p.prolang
      where p.oid = r.sig::regprocedure
        and p.proowner = current_user::regrole and p.prokind = 'f'
        and l.lanname = 'plpgsql' and p.prosecdef and not p.proisstrict and not p.proleakproof
        and p.proconfig = array['search_path=public']
        and p.provolatile = case when p.proname = 'team_demand_offer_progress_v1' then 's'::"char" else 'v'::"char" end
        and p.proacl is not null and not has_function_privilege('anon', p.oid, 'EXECUTE')
        and exists (select 1 from pg_catalog.aclexplode(p.proacl) a
                     where a.grantee = 'authenticated'::regrole and a.privilege_type = 'EXECUTE')
        and not exists (
          select 1 from pg_catalog.aclexplode(p.proacl) a
           where a.grantor <> p.proowner or a.is_grantable
              or a.grantee not in (p.proowner, 'authenticated'::regrole, 'service_role'::regrole))
    ) then
      raise exception 'Offer consent: unexpected legacy function metadata for %', r.sig;
    end if;
  end loop;
end $guard$;

-- No backfill or table rewrite. An untouched initial assignment is included
-- in the digest, and every later transition receives a fresh random nonce.
alter table public.team_demand_offers add column crew_revision uuid;
alter table public.team_demand_offer_terms add column confirmed_crew_token text;

create function public.rotate_offer_crew_revision_v2()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.crew_revision := pg_catalog.gen_random_uuid();
  -- Naming RPC v1 (including the worker-choice revision) clears and reports
  -- confirmations itself. Only a clear, including FK SET NULL, bypasses it.
  -- Never amend the history of an offer already handed off.
  if new.unit_team_org_id is null and old.status in ('offered', 'accepted') then
    update public.team_demand_offer_terms t
       set supplier_confirmed_at = null, supplier_confirmed_by = null,
           receiver_confirmed_at = null, receiver_confirmed_by = null
     where t.id = (select x.id from public.team_demand_offer_terms x
                    where x.offer_id = old.id order by x.version desc limit 1)
       and (t.supplier_confirmed_at is not null or t.receiver_confirmed_at is not null);
  end if;
  return new;
end;
$$;
revoke all on function public.rotate_offer_crew_revision_v2() from public, anon, authenticated, service_role;
create trigger rotate_offer_crew_revision_v2
before update of unit_team_org_id on public.team_demand_offers
for each row when (old.unit_team_org_id is distinct from new.unit_team_org_id)
execute function public.rotate_offer_crew_revision_v2();

create function public.team_demand_offer_progress_v2(p_offer_id uuid)
returns table (
  my_side text, offer_kind text, status text, unit_named boolean,
  unit_name text, unit_member_count integer, latest_version integer,
  latest_status text, supplier_confirmed boolean, receiver_confirmed boolean,
  agreed boolean, crew_token text
)
language sql
stable
security definer
set search_path = ''
as $$
  -- The sole source of public fields and party authorization is v1. One
  -- snapshot binds the assignment (including no crew) to what was shown.
  -- A one-sided confirmation of ANOTHER crew summary is not shown as given:
  -- confirm v2 would reset it, so its party must be able to confirm again.
  select p.my_side, p.offer_kind, p.status, p.unit_named, p.unit_name,
         p.unit_member_count, p.latest_version, p.latest_status,
         p.supplier_confirmed and not s.stale,
         p.receiver_confirmed and not s.stale,
         p.agreed, c.crew_token
    from public.team_demand_offer_progress_v1(p_offer_id) p
    join public.team_demand_offers o on o.id = p_offer_id
    cross join lateral (
      select encode(sha256(convert_to(jsonb_build_array(
               o.id, o.crew_revision, o.unit_team_org_id, p.unit_named,
               p.unit_name, p.unit_member_count, p.latest_version
             )::text, 'UTF8')), 'hex') as crew_token
    ) c
    cross join lateral (
      select p.offer_kind = 'organization'
             and p.supplier_confirmed <> p.receiver_confirmed
             and (select t.confirmed_crew_token from public.team_demand_offer_terms t
                   where t.offer_id = o.id and t.version = p.latest_version)
                 is distinct from c.crew_token as stale
    ) s;
$$;
revoke all on function public.team_demand_offer_progress_v2(uuid) from public, anon, service_role;
grant execute on function public.team_demand_offer_progress_v2(uuid) to authenticated;

create function public.confirm_team_demand_offer_terms_v2(
  p_offer_id         uuid,
  p_expected_version integer,
  p_expected_crew_token text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid     uuid := auth.uid();
  o       record;
  v_side  text;
  v_terms record;
  v_both  boolean;
  v_token text;
  v_reset boolean := false;
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  -- the offer first (the proposal RPC's lock order), then its terms
  select t.id, t.status, t.offer_kind into o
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

  select t.id, t.version, t.status, t.supplier_confirmed_at, t.receiver_confirmed_at, t.confirmed_crew_token into v_terms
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

  -- Project only after both locks. This single observation includes the
  -- current display name and active count; it is not a roster reservation.
  if o.offer_kind = 'organization' then
    select p.crew_token into v_token from public.team_demand_offer_progress_v2(o.id) p;
    if v_token is null or v_token is distinct from p_expected_crew_token then
      raise exception 'crew_changed' using errcode = '22023';
    end if;
    -- Preserve completed agreements and audit records. Never combine an
    -- older one-sided confirmation (including legacy unbound ones) with a
    -- new confirmation on a different summary.
    if v_terms.confirmed_crew_token is distinct from v_token and
       (v_terms.supplier_confirmed_at is not null) <> (v_terms.receiver_confirmed_at is not null) then
      v_reset := true;
      update public.team_demand_offer_terms
         set supplier_confirmed_at = null, supplier_confirmed_by = null,
             receiver_confirmed_at = null, receiver_confirmed_by = null
       where id = v_terms.id;
      v_terms.supplier_confirmed_at := null;
      v_terms.receiver_confirmed_at := null;
    end if;
  end if;

  if (v_side = 'supplier' and v_terms.supplier_confirmed_at is not null)
     or (v_side = 'receiver' and v_terms.receiver_confirmed_at is not null) then
    return jsonb_build_object('outcome', 'already_confirmed', 'version', v_terms.version);
  end if;

  if v_side = 'supplier' then
    update public.team_demand_offer_terms
       set supplier_confirmed_at = now(), supplier_confirmed_by = uid, confirmed_crew_token = v_token
     where id = v_terms.id;
  else
    update public.team_demand_offer_terms
       set receiver_confirmed_at = now(), receiver_confirmed_by = uid, confirmed_crew_token = v_token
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
          jsonb_build_object('version', v_terms.version, 'side', v_side,
            'crew_token', v_token, 'replaced_partial_confirmation', v_reset));
  return jsonb_build_object('outcome', case when v_both then 'agreed' else 'confirmed' end,
                            'version', v_terms.version);
end;
$$;
revoke all on function public.confirm_team_demand_offer_terms_v2(uuid,integer,text) from public, anon, service_role;
grant execute on function public.confirm_team_demand_offer_terms_v2(uuid,integer,text) to authenticated;

create or replace function public.confirm_team_demand_offer_terms_v1(
  p_offer_id uuid, p_expected_version integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Same owner, grants, mode and arguments. Simple teams have no separate
  -- assignment; an old company client has no binding and must refresh.
  return public.confirm_team_demand_offer_terms_v2(p_offer_id, p_expected_version, null::text);
end;
$$;

-- Defense in depth: the preflight already checked these grants are absent.
revoke all on function public.confirm_team_demand_offer_terms_v1(uuid,integer) from public, anon;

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
  execute format('comment on trigger rotate_offer_crew_revision_v2 on public.team_demand_offers is %L',
                 'OI-195:' || fingerprint);
end $metadata$;

commit;
