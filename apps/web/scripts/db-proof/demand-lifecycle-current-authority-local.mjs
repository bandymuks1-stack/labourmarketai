// Run from the repository root with Node and a local PostgreSQL 16 installation.
// PG16_BIN may name the local server's bin directory. All data is synthetic.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";

const bin = process.env.PG16_BIN ?? (process.platform === "win32" ? "C:/Program Files/PostgreSQL/16/bin" : "/usr/lib/postgresql/16/bin");
const db = "demand_lifecycle_proof";
const env = { ...process.env };
for (const key of Object.keys(env)) if (/^PG/i.test(key)) delete env[key];
const run = (name, args, input) => execFileSync(join(bin, name + (process.platform === "win32" ? ".exe" : "")), args, {
  env, input, encoding: "utf8", windowsHide: true,
  // On Windows a postmaster inherits pg_ctl's pipes, keeping execFileSync waiting after startup.
  stdio: name === "pg_ctl" ? "ignore" : [input ? "pipe" : "ignore", "pipe", "pipe"], timeout: 90000,
})?.trim();
const get = (path) => readFileSync(resolve(path), "utf8").replace(/\r\n/g, "\n");
const migration = (name) => get("supabase/migrations/" + name + ".sql");
const cut = (src, start, end) => {
  const pos = src.indexOf(start);
  const stop = src.indexOf(end, pos + start.length);
  assert(pos >= 0 && stop > pos, "Missing prerequisite SQL " + start);
  return src.slice(pos, stop);
};
const listener = createServer();
await new Promise((ok, fail) => listener.once("error", fail).listen(0, "127.0.0.1", ok));
const port = listener.address().port;
await new Promise((ok) => listener.close(ok));
const dir = mkdtempSync(join(tmpdir(), "lm-demand-proof-"));
const data = join(dir, "data");
const conn = ["-h", "127.0.0.1", "-p", String(port), "-U", "proof_owner"];
const psql = (source, database = db) => run("psql", ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1", ...conn, "-d", database], source);
try {
  assert.match(run("postgres", ["--version"]), /PostgreSQL\) 16\./);
  run("initdb", ["-D", data, "-U", "proof_owner", "-A", "trust", "-E", "UTF8", "--locale=C", "--no-sync"]);
  run("pg_ctl", ["start", "-D", data, "-l", join(dir, "server.log"), "-w", "-o",
    "-p " + port + " -c listen_addresses=127.0.0.1 -c shared_buffers=8MB -c max_connections=12 -c fsync=off"]);
  assert.equal(psql("select current_setting('data_directory')", "postgres").replaceAll("\\", "/").toLowerCase(), data.replaceAll("\\", "/").toLowerCase());
  psql("create database demand_lifecycle_proof", "postgres");
  const original = migration("20260919190000_demand_lifecycle_colleague_v1");
  const membership = migration("20260806200000_org_demand_spine_v2");
  const latestAdmin = migration("20261221120000_access_check_plan_cache_v1");
  const privacy = migration("20261109120000_privacy_cancel_account_deletion");
  const policies = migration("20261121100200_former_member_access_arms_v1");
  psql([
    "create role authenticated; create role anon; create role service_role; create role proof_stranger;",
    "create schema auth; grant usage on schema auth to authenticated;",
    "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;",
    "create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;",
    "create table public.customer_requests(id uuid primary key, profile_id uuid, organization_id uuid, status text, closed_outcome text, kind text, payload jsonb, updated_at timestamptz);",
    "create table public.company_memberships(organization_id uuid, profile_id uuid, role text, status text, primary key(organization_id, profile_id));",
    "create table public.audit_logs(actor_id uuid, action text, entity text, entity_id uuid, payload jsonb);",
    "create table public.profiles(id uuid primary key, active_role text); create table public.profile_roles(profile_id uuid, role text);",
    "alter table public.customer_requests enable row level security; grant select, update on public.customer_requests to authenticated;",
    cut(membership, "create or replace function public.has_org_demand_access", "-- ── 3."),
    cut(latestAdmin, "create or replace function public.is_admin()", "create or replace function public.is_employer()"),
    cut(policies, "drop policy if exists customer_requests_select", "-- ── B3."),
    migration("20260705150000_customer_requests_status_transition_guard"),
    cut(privacy, "create or replace function public.customer_requests_status_transition_guard()", "-- ─────────────────────────────────────────────────────────────────────────\n-- 3"),
    original,
    "create extension dblink;",
  ].join("\n"));
  const fingerprint = () => psql("select string_agg(pg_get_functiondef(oid) || proacl::text, ' ' order by oid) from pg_proc where oid in ('public.close_demand_v1(uuid)'::regprocedure,'public.reopen_demand_v1(uuid)'::regprocedure)");
  const before = fingerprint();
  const name = "20261227033000_demand_lifecycle_current_authority_v1";
  psql(migration(name));
  const after = fingerprint();
  assert.notEqual(after, before);
  const result = psql(get("scripts/db-proof/demand-lifecycle-current-authority.proof.sql"));
  console.log(result);
  psql(get("supabase/rollbacks/" + name + ".down.sql"));
  assert.equal(fingerprint(), before);
  assert.equal(psql("select to_regprocedure('public.guard_discarded_market_request_v1()') is null"), "t");
  psql(migration(name));
  assert.equal(fingerprint(), after);
  console.log("PASS exact R-15 rollback, ACL retention and reapply");
} finally {
  if (existsSync(join(data, "postmaster.pid"))) run("pg_ctl", ["stop", "-D", data, "-m", "fast", "-w"]);
  rmSync(dir, { recursive: true, force: true });
}
