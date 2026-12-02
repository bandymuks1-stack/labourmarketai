-- Rollback for 20261202200000_worker_avatar_paths_v1: the batch function is
-- new, nothing else changed. The app falls back to the single function when
-- this one is absent (lib/profile/avatar.ts).
drop function if exists public.worker_avatar_paths_v1(uuid[]);
