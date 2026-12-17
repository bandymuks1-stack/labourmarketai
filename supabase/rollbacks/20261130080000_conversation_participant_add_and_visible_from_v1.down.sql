-- Rollback for 20261130080000_conversation_participant_add_and_visible_from_v1.sql
-- Restores the three read policies to the pre-migration predicate
-- (is_conversation_participant / is_conversation_participant_path), removes
-- the add RPC, the read helpers and the visible_from trigger.
--
-- KEPT on purpose: the visible_from column. Dropping it would discard the
-- record of who could read a thread from when; with the policies restored it
-- is inert. Not reverted: threads that turned from direct into team when a
-- third person was added, and re-added participants (their earlier revocation
-- is kept in audit_logs) — both are data, not schema.
--
-- WARNING: after this rollback a person added after 20261130080000 reads the
-- thread's earlier messages again. Roll back only if the slice itself must go.

begin;

alter policy conversation_messages_select on public.conversation_messages
  using (
    public.is_conversation_participant(conversation_id)
    or public.is_admin()
  );

alter policy conversation_message_attachments_select on public.conversation_message_attachments
  using (public.is_conversation_participant(conversation_id) or public.is_admin());

alter policy "conversation-attachments participant select" on storage.objects
  using (
    bucket_id = 'conversation-attachments'
    and auth.uid() is not null
    and public.is_conversation_participant_path(name)
  );

drop function if exists public.add_conversation_participant_v1(uuid, uuid, uuid);
drop function if exists public.can_read_conversation_attachment_path(text);
drop function if exists public.can_read_conversation_message_id(uuid);
drop function if exists public.can_read_conversation_message(uuid, timestamptz);

drop trigger if exists conversation_participants_0_visible_from_v1 on public.conversation_participants;
drop function if exists public.conversation_participant_visible_from_v1();

alter table public.conversation_participants
  alter column visible_from set default '-infinity';

-- Message time back to the transaction start (20261020173000 body, verbatim).
create or replace function public.conversation_message_server_time_v1()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if current_user in ('authenticated', 'anon') then
    new.created_at := now();
  end if;
  return new;
end;
$function$;
revoke all on function public.conversation_message_server_time_v1() from public, anon, authenticated;

alter table public.conversation_messages
  alter column created_at set default now();

commit;
