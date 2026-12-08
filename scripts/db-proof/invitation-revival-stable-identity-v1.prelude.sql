-- invitation-revival-stable-identity-v1 prelude (scratch PG16 only, synthetic data).
-- Adds to the invitation-lifecycle-v1 stand-ins the auth.users columns the
-- 20261208180000 clause reads, with GoTrue's types and defaults.
alter table auth.users
  add column if not exists email_change varchar(255) default '',
  add column if not exists email_change_token_new varchar(255) default '',
  add column if not exists email_change_token_current varchar(255) default '';
