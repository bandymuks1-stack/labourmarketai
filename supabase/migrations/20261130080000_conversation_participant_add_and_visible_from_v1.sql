-- ============================================================================
-- 20261130080000 — chat participants: adding people, and what a newly added
-- person may read (owner approval 2026-11-30).
--
-- RED TIER (needs-human-gate): SECURITY DEFINER functions, GRANT/REVOKE,
-- ALTER POLICY on conversation_messages, conversation_message_attachments and
-- storage.objects, a new trigger. Ships as a DRAFT PR with the
-- needs-human-gate label; applied to production ONLY by the owner channel via
-- Supabase MCP apply_migration after the owner approves this exact SQL.
-- Never `db push`.
--
-- @human-gate-approved
-- HUMAN GATE SCOPE: the owner approved the INTENT on 2026-11-30 (finish adding
-- and removing chat participants; a new participant must not see earlier
-- messages; a removed participant loses access, history is kept; every change
-- audited). This annotation only lets the file pass migration-safety so the
-- PR can be reviewed. It grants NO right to apply anything to production.
--
-- WHAT IT DOES (tightening only — no row loses data, nobody who reads today
-- loses anything they read today):
--   1. conversation_participants.visible_from — the moment from which this
--      person may read the thread. Every EXISTING row gets '-infinity' (the
--      column is added with that constant default, a metadata-only change —
--      no UPDATE of existing rows), so every current participant keeps the
--      whole history exactly as today. A BEFORE INSERT trigger then stamps
--      every new row, so no client can backdate its own visibility:
--        * a row inserted in the SAME transaction that created the thread
--          (the thread is new: conversations.created_at = now()) gets
--          '-infinity' — there is no earlier history, and the first message
--          an RPC writes in that transaction (work instructions) stays
--          readable to everyone it was addressed to;
--        * any other row gets clock_timestamp(): the wall-clock moment of
--          the grant itself, NOT the transaction start, so a message
--          committed while the add waited (e.g. on the thread lock) is never
--          exposed (Codex P2 on #3878).
--   2. can_read_conversation_message(conversation, created_at) — the live,
--      unrevoked participant check of is_conversation_participant() PLUS
--      created_at >= visible_from. SECURITY DEFINER for the same reason as
--      is_conversation_participant (no RLS recursion), bound to auth.uid(),
--      pinned search_path.
--   3. The read policies of messages, attachment rows and stored attachment
--      files use it. Admin read (moderation parity) is unchanged. The INSERT
--      policies are unchanged: a live participant still writes as before.
--   4. add_conversation_participant_v1(actor, conversation, profile) — the
--      ONE write path for adding a person to an EXISTING thread, and for
--      re-adding a removed one (clears revoked_at, visible_from =
--      clock_timestamp() taken after the thread lock, so
--      the gap while they were removed stays closed). Granted to service_role
--      ONLY: the app server calls it after the §8.1 contact gate held for
--      that person (ContactAuthority, lib/communication). It re-checks that
--      the actor is the thread's creator or a platform admin, the 21-person
--      cap (creator + 20, the creation cap), and writes the same audit_logs
--      row shape as revoke_conversation_participant. A direct (1:1) thread
--      that ever holds a third person (live or removed) becomes a team
--      thread, so no 1:1 lookup resolves a pair to a thread holding someone
--      else; re-adding the other person of a 1:1 thread keeps it direct.
--
--   5. A message's created_at is the wall clock of its insert, the same
--      clock as visible_from (Codex P2 on #3878). It was the transaction
--      start (now()): a send whose transaction began before an add committed
--      but inserted after it got created_at < visible_from, so the added
--      person never saw a message written after they joined. The server-time
--      trigger (20261020173000) now stamps clock_timestamp() for end-user
--      sessions, and the column default becomes clock_timestamp() for the
--      server's own inserts (work-instruction RPCs). An explicit created_at
--      (imports, backfills) is still kept as given.
-- Removal stays revoke_conversation_participant (20260612170000), unchanged.
-- Rollback: supabase/rollbacks/20261130080000_conversation_participant_add_and_visible_from_v1.down.sql
-- ============================================================================

begin;

-- 1. visible_from: existing rows -infinity (full history kept); new rows are
--    stamped by the trigger below.
alter table public.conversation_participants
  add column if not exists visible_from timestamptz not null default '-infinity';
alter table public.conversation_participants
  alter column visible_from set default clock_timestamp();

-- SECURITY DEFINER: the server inserts participants as service_role, which
-- holds no SELECT on conversations; the read below is a fixed existence check
-- on the row's own thread. Trigger-only: EXECUTE revoked from every role.
create or replace function public.conversation_participant_visible_from_v1()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- A thread created in this very transaction has no earlier history.
  if exists (
    select 1 from public.conversations c
     where c.id = new.conversation_id
       and c.created_at = now()
  ) then
    new.visible_from := '-infinity';
  else
    -- The grant's own wall-clock moment, never the transaction start.
    new.visible_from := clock_timestamp();
  end if;
  return new;
end;
$$;
revoke all on function public.conversation_participant_visible_from_v1() from public, anon, authenticated;

drop trigger if exists conversation_participants_0_visible_from_v1 on public.conversation_participants;
create trigger conversation_participants_0_visible_from_v1
  before insert on public.conversation_participants
  for each row execute function public.conversation_participant_visible_from_v1();

-- 1b. Message time = the wall clock of the insert, the clock visible_from uses.
create or replace function public.conversation_message_server_time_v1()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if current_user in ('authenticated', 'anon') then
    new.created_at := clock_timestamp();
  end if;
  return new;
end;
$function$;
revoke all on function public.conversation_message_server_time_v1() from public, anon, authenticated;

alter table public.conversation_messages
  alter column created_at set default clock_timestamp();

-- 2. The read checks.
create or replace function public.can_read_conversation_message(
  p_conversation_id uuid,
  p_created_at timestamptz
) returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.conversation_participants cp
     where cp.conversation_id = p_conversation_id
       and cp.profile_id = auth.uid()
       and cp.revoked_at is null
       and cp.visible_from <= p_created_at
  );
$$;
revoke all on function public.can_read_conversation_message(uuid, timestamptz) from public, anon;
grant execute on function public.can_read_conversation_message(uuid, timestamptz) to authenticated;

-- An attachment is as visible as the message it belongs to.
create or replace function public.can_read_conversation_message_id(p_message_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.conversation_messages m
      join public.conversation_participants cp on cp.conversation_id = m.conversation_id
     where m.id = p_message_id
       and cp.profile_id = auth.uid()
       and cp.revoked_at is null
       and cp.visible_from <= m.created_at
  );
$$;
revoke all on function public.can_read_conversation_message_id(uuid) from public, anon;
grant execute on function public.can_read_conversation_message_id(uuid) to authenticated;

-- A stored file: a live participant reads their OWN uploads (pre-send preview
-- and cancel), and anyone else's only through a registered attachment row of
-- a message they may read. Malformed path = no access, never an error.
create or replace function public.can_read_conversation_attachment_path(p_object_name text)
returns boolean
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_conversation uuid;
  v_uploader uuid;
begin
  begin
    v_conversation := ((storage.foldername(p_object_name))[1])::uuid;
    v_uploader := ((storage.foldername(p_object_name))[2])::uuid;
  exception when others then
    return false;
  end;
  if not public.is_conversation_participant(v_conversation) then
    return false;
  end if;
  if v_uploader = auth.uid() then
    return true;
  end if;
  return exists (
    select 1 from public.conversation_message_attachments a
     where a.storage_path = p_object_name
       and a.conversation_id = v_conversation
       and public.can_read_conversation_message_id(a.message_id)
  );
end;
$$;
revoke all on function public.can_read_conversation_attachment_path(text) from public, anon;
grant execute on function public.can_read_conversation_attachment_path(text) to authenticated;

-- 3. Read policies (admin branch kept; insert policies untouched).
alter policy conversation_messages_select on public.conversation_messages
  using (
    public.can_read_conversation_message(conversation_id, created_at)
    or public.is_admin()
  );

alter policy conversation_message_attachments_select on public.conversation_message_attachments
  using (
    public.can_read_conversation_message_id(message_id)
    or public.is_admin()
  );

alter policy "conversation-attachments participant select" on storage.objects
  using (
    bucket_id = 'conversation-attachments'
    and auth.uid() is not null
    and public.can_read_conversation_attachment_path(name)
  );

-- 4. Add / re-add — the server's one write path, after the contact gate.
create or replace function public.add_conversation_participant_v1(
  p_actor uuid,
  p_conversation_id uuid,
  p_profile_id uuid
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_creator uuid;
  v_kind text;
  v_is_admin boolean;
  v_revoked_at timestamptz;
  v_revoked_by uuid;
  v_prev_added_at timestamptz;
  v_prev_added_by uuid;
  v_prev_visible_from timestamptz;
  v_exists boolean := false;
  v_live int;
  v_to_team boolean := false;
begin
  if p_actor is null or p_conversation_id is null or p_profile_id is null then
    raise exception 'invalid_input';
  end if;
  -- Serialise concurrent adds to one thread so the cap holds.
  select created_by, kind into v_creator, v_kind
    from public.conversations where id = p_conversation_id
    for update;
  if v_creator is null then
    raise exception 'conversation_not_found';
  end if;
  -- The same dual admin signal as is_admin(), for the named actor.
  v_is_admin := exists (select 1 from public.profiles where id = p_actor and active_role = 'admin')
             or exists (select 1 from public.profile_roles where profile_id = p_actor and role = 'admin');
  if v_creator <> p_actor and not v_is_admin then
    raise exception 'not_authorized';
  end if;
  if p_profile_id = p_actor then
    raise exception 'invalid_input';
  end if;
  if not exists (select 1 from public.profiles where id = p_profile_id) then
    raise exception 'participant_not_found';
  end if;

  -- The earlier grant fields are kept for the re-add audit record: the update
  -- below overwrites them, and grants made before this migration were not
  -- audited (Codex P2 on #3878).
  select true, revoked_at, revoked_by, added_at, added_by, visible_from
    into v_exists, v_revoked_at, v_revoked_by, v_prev_added_at, v_prev_added_by, v_prev_visible_from
    from public.conversation_participants
   where conversation_id = p_conversation_id
     and profile_id = p_profile_id;
  if coalesce(v_exists, false) and v_revoked_at is null then
    return 'already_participant';
  end if;

  select count(*) into v_live
    from public.conversation_participants
   where conversation_id = p_conversation_id
     and revoked_at is null;
  if v_live >= 21 then
    raise exception 'participant_cap';
  end if;

  if coalesce(v_exists, false) then
    -- Re-add: the grant becomes live again, readable from NOW (the messages
    -- written while they were removed stay closed to them).
    update public.conversation_participants
       set revoked_at = null,
           revoked_by = null,
           visible_from = clock_timestamp(),
           added_by = p_actor,
           added_at = now()
     where conversation_id = p_conversation_id
       and profile_id = p_profile_id;
  else
    insert into public.conversation_participants (conversation_id, profile_id, added_by)
    values (p_conversation_id, p_profile_id, p_actor);
  end if;

  -- A 1:1 thread stays direct only while it has never held anyone but its
  -- original pair: re-adding the other person keeps it direct (the 1:1 dedupe
  -- still finds it), but ANY third person ever added, live or removed, makes
  -- it a team thread. The 1:1 lookups and the work-instruction RPCs match
  -- participant rows without excluding removed ones, so a direct thread that
  -- swapped B for C would otherwise still resolve A-B contact to the A-C
  -- thread (Codex P1 on #3878).
  if v_kind = 'direct'
     and (select count(*) from public.conversation_participants
           where conversation_id = p_conversation_id) > 2 then
    update public.conversations set kind = 'team' where id = p_conversation_id;
    v_to_team := true;
  end if;

  insert into public.audit_logs (actor_id, action, entity, entity_id, payload)
  values (
    p_actor,
    case when coalesce(v_exists, false) then 'conversation_participant_readded'
         else 'conversation_participant_added' end,
    'conversations',
    p_conversation_id,
    jsonb_strip_nulls(jsonb_build_object(
      'profile_id', p_profile_id,
      'previous_revoked_at', v_revoked_at,
      'previous_revoked_by', v_revoked_by,
      'previous_added_at', v_prev_added_at,
      'previous_added_by', v_prev_added_by,
      'previous_visible_from', v_prev_visible_from,
      'kind_changed_from', case when v_to_team then 'direct' end
    ))
  );

  return case when coalesce(v_exists, false) then 'readded' else 'added' end;
end;
$$;
revoke all on function public.add_conversation_participant_v1(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.add_conversation_participant_v1(uuid, uuid, uuid) to service_role;

commit;

-- ─────────────────────────────────────────────────────────────────────────
-- ROLLBACK: supabase/rollbacks/20261130080000_conversation_participant_add_and_visible_from_v1.down.sql
-- (restores the three read policies to is_conversation_participant, drops the
-- functions and the trigger; keeps the visible_from column — dropping it would
-- discard who-could-read-from-when evidence).
-- ─────────────────────────────────────────────────────────────────────────
