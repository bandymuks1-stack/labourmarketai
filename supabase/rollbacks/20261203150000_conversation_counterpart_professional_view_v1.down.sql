-- Rollback for 20261203150000_conversation_counterpart_professional_view_v1.sql
-- Removes the one read function. It writes nothing, so no data is lost; the
-- conversation profile sheet then shows its honest "not available" state.

begin;

drop function if exists public.conversation_counterpart_professional_view_v1(uuid);

commit;
