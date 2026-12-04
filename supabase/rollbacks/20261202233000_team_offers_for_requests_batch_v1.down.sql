-- Rollback for 20261202233000_team_offers_for_requests_batch_v1: the batch
-- door did not exist before; nothing depends on it (the app falls back to
-- the per-id list_team_offers_for_request_v2 when it is absent).

begin;

drop function if exists public.list_team_offers_for_requests_v1(uuid[]);

commit;
