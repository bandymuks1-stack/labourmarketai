// Local PG16 only. Pipe stdout into psql -X -v ON_ERROR_STOP=1 against
// an empty loopback database named invitation_mailbox_proof_scratch.
// Reuse the verification prelude and the actual forward/rollback bodies.
import { readFileSync } from "node:fs";
const sql = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8").replace(/\r\n/g, "\n");
function section(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error("Missing SQL boundary " + start);
  return source.slice(a, b);
}
const prelude = sql("./email-verified-boundary-v1.prelude.sql");
const staff = sql("../../supabase/migrations/20261003151100_staff_invitation_email_binding_v1.sql");
const boundary = sql("../../supabase/migrations/20261003151000_email_verified_boundary_v1.sql");
const initial = sql("../../supabase/migrations/20261130210000_external_referral_link_and_reservation_v1.sql");
const migration = sql("../../supabase/migrations/20261204130000_invitation_registered_in_time_v1.sql");
const rollback = sql("../../supabase/rollbacks/20261204130000_invitation_registered_in_time_v1.down.sql");
const confirm = "create or replace function public.confirm_my_email_v1()";
const expected = migration.match(/'public\.confirm_my_email_v1\(\)', array\['([a-f0-9]{32})'\]/)?.[1];
if (!expected) throw new Error("Missing confirmation drift guard");
console.log(String.raw`\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'invitation_mailbox_proof_scratch'
     or inet_server_addr() is distinct from inet '127.0.0.1'
     or to_regclass('public.profiles') is not null then
    raise exception 'Only an empty loopback scratch database is supported';
  end if;
end $$;
`);
console.log(section(prelude, "create schema if not exists extensions", "create or replace function public.is_admin()"));
console.log("create table auth.sessions(id uuid primary key, user_id uuid not null);");
console.log("create table auth.mfa_amr_claims(session_id uuid, authentication_method text, updated_at timestamptz, unique(session_id, authentication_method));");
console.log("alter table auth.identities add column provider_id text, add column updated_at timestamptz, add column last_sign_in_at timestamptz;");
console.log("alter table public.profiles add column onboarded_at timestamptz;");
console.log("alter table public.invitations add column revoked_at timestamptz, add column declined_at timestamptz;");
console.log("alter table public.invitations add column invited_name text, add column campaign_label text;");
console.log("alter table public.invitation_acceptances add column context_review jsonb;");
console.log("create table public.customer_requests(id uuid, role_or_work_type text, country text, organization_id uuid);");
console.log(section(staff, "create or replace function public.invitation_session_email_matches_v1", "create or replace function public.accept_invitation_apply_v2"));
console.log(section(staff, "create or replace function public.get_invitation_preview_v1", "-- ACL: stated explicitly"));
const previewDrift = [];
for (const version of [1, 2]) {
  const sig = "public.get_invitation_preview_v" + version + "(text)";
  const check = migration.split("('" + sig + "', array['")[1]?.split("'")[0];
  if (!check || !/^[a-f0-9]{32}$/.test(check)) throw new Error("Preview guard missing");
  console.log("revoke all on function " + sig + " from public, anon; grant execute on function " + sig + " to authenticated;");
  previewDrift.push("do $$ begin if (select md5(prosrc) from pg_proc where oid='" + sig + "'::regprocedure) is distinct from '" +
    check + "' or not has_function_privilege('authenticated','" + sig + "','execute') or has_function_privilege('anon','" +
    sig + "','execute') then raise exception 'preview definition or grant drift'; end if; end $$;");
}
console.log(previewDrift.join("\n"));
console.log(section(boundary, "create table if not exists public.email_verifications_v1", "create or replace function public.profile_id_by_verified_email_v1"));
console.log(section(boundary, "create or replace function public.request_email_verification_v1", confirm));
console.log(section(initial, confirm, "commit;"));
const drift = "do $$ begin if (select md5(prosrc) from pg_proc where oid='public.confirm_my_email_v1()'::regprocedure) is distinct from '" +
  expected + "' then raise exception 'confirmation body drift'; end if; end $$;";
console.log(drift);
console.log(section(migration, "-- Invitation proof reuses", "-- ANSWERED BY THE SAME PARTNER, FOR ONE ROW"));
console.log(String.raw`
do $proof$
declare
  person uuid := gen_random_uuid();
  identity_id uuid := gen_random_uuid();
  invitation uuid := gen_random_uuid();
  session uuid := gen_random_uuid();
  addr text := 'recipient@example.test';
  stamp timestamptz := date_trunc('second', now()) - interval '10 seconds';
  claims jsonb;
  first_proof timestamptz;
begin
  if has_function_privilege('authenticated','public.invitation_google_identity_v1(boolean)','execute')
    or has_function_privilege('anon','public.request_email_verification_v1(boolean)','execute')
    or has_function_privilege('anon','public.confirm_my_email_v1(boolean)','execute')
    or not has_function_privilege('authenticated','public.request_email_verification_v1(boolean)','execute') then
    raise exception 'Unexpected grants';
  end if;
  insert into auth.users(id,email,created_at) values(person,addr,stamp - interval '1 day');
  insert into public.profiles(id,email) values(person,addr);
  insert into auth.identities(id,user_id,provider,provider_id,identity_data,created_at,last_sign_in_at,updated_at)
  values(identity_id,person,'google','subject',jsonb_build_object('email',addr,'sub','subject','email_verified',true,
         'custom_claims',jsonb_build_object('hd','example.test')),stamp - interval '1 day',stamp,stamp);
  insert into public.invitations(id,invited_email,created_at,expires_at,invitation_type,external_source_slug)
  values(invitation,addr,stamp - interval '2 days',now() + interval '1 day','join_platform','fixture');
  update public.invitations set token_hash=encode(extensions.digest('fixture','sha256'),'hex') where id=invitation;
  claims := jsonb_build_object('sub',person,'email',addr,'session_id',session,'amr',
     jsonb_build_array(jsonb_build_object('method','oauth','timestamp',extract(epoch from stamp)::bigint)));
  perform set_config('request.jwt.claims',claims::text,true);
  if public.invitation_google_identity_v1(true) is distinct from identity_id then raise exception 'Workspace proof'; end if;
  perform public.confirm_my_email_v1(true);
  perform public.confirm_my_email_v1(true);
  if (select count(*) from public.audit_logs where action='invitation_google_verified') <> 1 then raise exception 'live receipt'; end if;
  update public.invitations set expires_at=now() - interval '1 day' where id=invitation;
  if public.invitation_registered_in_time_v1(invitation) then raise exception 'later proof cannot move backwards'; end if;
  update public.invitations set expires_at=stamp + interval '5 seconds' where id=invitation;
  if not public.invitation_registered_in_time_v1(invitation) then raise exception 'intact pre-expiry observation'; end if;
  update auth.identities set updated_at=now();
  if public.invitation_registered_in_time_v1(invitation) then raise exception 'no backdating from creation'; end if;
  update public.audit_logs set created_at=stamp where action='invitation_google_verified';
  if not public.invitation_registered_in_time_v1(invitation) then raise exception 'retained pre-expiry receipt'; end if;
  update auth.identities set identity_data=identity_data - 'custom_claims';
  if public.invitation_mailbox_current_v1() then raise exception 'unhosted requires verification'; end if;
  if public.get_invitation_preview_v1('fixture') is distinct from jsonb_build_object('outcome','email_unverified','invitation_id',invitation)
     or public.get_invitation_preview_v2('fixture') is distinct from jsonb_build_object('outcome','email_unverified','invitation_id',invitation)
     then raise exception 'addressed preview requires proof'; end if;
  if public.request_email_verification_v1(true) ->> 'outcome' <> 'requested' then raise exception 'provider challenge'; end if;
  if public.confirm_my_email_v1() ->> 'outcome' <> 'no_proof' then raise exception 'OTP required'; end if;
  insert into public.email_verifications_v1(profile_id,email,method,verified_at) values(person,addr,'legacy_confirmed',stamp - interval '7 days');
  update public.email_verification_requests_v1 set requested_at=stamp - interval '1 second';
  claims := jsonb_set(claims,'{amr,0,method}','"otp"'::jsonb);
  perform set_config('request.jwt.claims',claims::text,true);
  if public.confirm_my_email_v1() ->> 'outcome' <> 'verified' then raise exception 'existing OTP'; end if;
  select verified_at into strict first_proof from public.email_verifications_v1 where profile_id=person and method='mailbox_proof';
  if public.get_invitation_preview_v1('fixture') ->> 'outcome' is distinct from 'ok'
     or public.get_invitation_preview_v2('fixture') ->> 'outcome' is distinct from 'ok'
     then raise exception 'verified preview'; end if;
  if first_proof < stamp or not public.invitation_mailbox_current_v1() then raise exception 'real proof time'; end if;
  if not public.invitation_registered_in_time_v1(invitation) then raise exception 'historical and current proof'; end if;
  claims := jsonb_set(claims,'{session_id}',to_jsonb(gen_random_uuid()));
  perform set_config('request.jwt.claims',claims::text,true);
  if public.invitation_mailbox_current_v1() then raise exception 'session binding'; end if;
  perform public.request_email_verification_v1(true);
  update public.email_verification_requests_v1 set requested_at=stamp - interval '1 second';
  perform public.confirm_my_email_v1();
  if (select verified_at from public.email_verifications_v1 where profile_id=person) is distinct from first_proof
    then raise exception 'original proof retained'; end if;
  addr := 'test-recipient@gmail.com';
  update auth.users set email=addr where id=person;
  update auth.identities set identity_data=jsonb_set(identity_data,'{email}',to_jsonb(addr));
  if public.invitation_mailbox_current_v1() then raise exception 'session address mismatch'; end if;
  claims := jsonb_set(jsonb_set(claims,'{email}',to_jsonb(addr)),'{amr,0,method}','"oauth"'::jsonb);
  perform set_config('request.jwt.claims',claims::text,true);
  if public.invitation_google_identity_v1(true) is distinct from identity_id then raise exception 'Gmail proof'; end if;
  update auth.identities set identity_data=jsonb_set(identity_data,'{email_verified}','false'::jsonb);
  if public.invitation_mailbox_current_v1() then raise exception 'unverified Google'; end if;
  update auth.identities set identity_data=jsonb_set(identity_data,'{email_verified}','true'::jsonb), provider_id='different';
  if public.invitation_mailbox_current_v1() then raise exception 'subject mismatch'; end if;
  update public.invitations set invited_email=addr where id=invitation;
  if public.get_invitation_preview_v2('fixture') ->> 'outcome' is distinct from 'email_unverified'
     then raise exception 'prompt also covers generally unverified Google addresses'; end if;
  delete from auth.identities where user_id=person;
  if public.get_invitation_preview_v2('fixture') ->> 'outcome' is distinct from 'ok'
     then raise exception 'ordinary token contract'; end if;
  update public.invitations set invited_email=null where id=invitation;
  if public.get_invitation_preview_v1('fixture') ->> 'outcome' is distinct from 'ok'
     then raise exception 'unaddressed token contract'; end if;
  raise notice 'Invitation mailbox checks passed';
end;
$proof$;
-- Supabase signs AMR timestamps in whole seconds. The private session
-- record retains the observation time within that second.
do $precision$
declare
  person uuid := gen_random_uuid();
  session uuid := gen_random_uuid();
  addr text := 'precision@example.test';
  stamp timestamptz := date_trunc('second', now()) - interval '10 seconds';
  requested timestamptz := stamp + interval '500 milliseconds';
  claims jsonb;
  first_proof timestamptz;
  outcome text;
begin
  insert into auth.users(id,email) values(person,addr);
  insert into public.profiles(id,email) values(person,addr);
  insert into auth.sessions(id,user_id) values(session,person);
  insert into public.email_verification_requests_v1(profile_id,email,requested_at) values(person,addr,requested);
  claims := jsonb_build_object('sub',person,'email',addr,'session_id',session,'amr',
    jsonb_build_array(jsonb_build_object('method','otp','timestamp',extract(epoch from stamp)::bigint)));
  perform set_config('request.jwt.claims',claims::text,true);
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'ambiguous second'; end if;
  insert into auth.mfa_amr_claims(session_id,authentication_method,updated_at) values(session,'otp',stamp + interval '250 milliseconds');
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'earlier in this second'; end if;
  update auth.mfa_amr_claims set updated_at=stamp + interval '750 milliseconds' where session_id=session;
  update auth.sessions set user_id=gen_random_uuid() where id=session;
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'different owner'; end if;
  update auth.sessions set user_id=person where id=session;
  update auth.mfa_amr_claims set updated_at=stamp + interval '1 second' where session_id=session;
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'different claim second'; end if;
  update auth.mfa_amr_claims set updated_at=now() + interval '1 hour' where session_id=session;
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'future observation'; end if;
  update auth.mfa_amr_claims set updated_at=stamp + interval '750 milliseconds' where session_id=session;
  perform set_config('request.jwt.claims',jsonb_set(claims,'{session_id}',to_jsonb(gen_random_uuid()))::text,true);
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'different session'; end if;
  perform set_config('request.jwt.claims',jsonb_set(claims,'{amr,0,method}','"magiclink"'::jsonb)::text,true);
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'different method'; end if;
  perform set_config('request.jwt.claims',jsonb_set(claims,'{amr,0,timestamp}',to_jsonb(extract(epoch from stamp)::bigint-1))::text,true);
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'previous second'; end if;
  perform set_config('request.jwt.claims',jsonb_set(claims,'{amr,0,timestamp}',to_jsonb(extract(epoch from now())::bigint+3600))::text,true);
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'future proof'; end if;
  perform set_config('request.jwt.claims',claims::text,true);
  outcome := public.confirm_my_email_v1() ->> 'outcome';
  if outcome is distinct from 'verified' then raise exception 'fresh proof in request second returned %', outcome; end if;
  select verified_at into strict first_proof from public.email_verifications_v1 where profile_id=person;
  if first_proof < now() or exists(select 1 from public.email_verification_requests_v1 where profile_id=person)
    then raise exception 'observed time or consumption'; end if;
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'already_verified' then raise exception 'consumed request'; end if;
  insert into public.email_verification_requests_v1(profile_id,email,requested_at) values(person,addr,stamp + interval '900 milliseconds');
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'no_proof' then raise exception 'replay for later request'; end if;
  perform set_config('request.jwt.claims',jsonb_set(claims,'{amr,0,timestamp}',to_jsonb(extract(epoch from stamp)::bigint+1))::text,true);
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'verified' then raise exception 'following second'; end if;
  insert into public.email_verification_requests_v1(profile_id,email,requested_at) values(person,addr,stamp + interval '1500 milliseconds');
  update auth.mfa_amr_claims set authentication_method='magiclink', updated_at=stamp + interval '1750 milliseconds' where session_id=session;
  claims := jsonb_set(jsonb_set(claims,'{amr,0,method}','"magiclink"'::jsonb),'{amr,0,timestamp}',to_jsonb(extract(epoch from stamp)::bigint+1));
  perform set_config('request.jwt.claims',claims::text,true);
  if public.confirm_my_email_v1() ->> 'outcome' is distinct from 'verified' then raise exception 'same-second magic link'; end if;
  if (select verified_at from public.email_verifications_v1 where profile_id=person) is distinct from first_proof
    then raise exception 'first proof shifted'; end if;
  raise notice 'Invitation request precision checks passed';
end;
$precision$;
drop function public.invitation_registered_in_time_v1(uuid);
drop function public.invitation_registered_in_time_core_v1(uuid, boolean);
`);
console.log(section(rollback, "-- Restore both token previews", "drop index if exists public.audit_logs_invitation_link_retired_idx;"));
console.log(section(rollback, "-- Remove only invitation-specific session metadata.", "commit;"));
console.log(previewDrift.join("\n"));
console.log(drift);
console.log(String.raw`
do $$ begin
  if (select count(*) from public.email_verifications_v1 where method='mailbox_proof') <> 2 then
    raise exception 'rollback discarded real proof';
  end if;
end $$;
rollback;
`);
