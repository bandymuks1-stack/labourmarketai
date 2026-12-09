import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Owner order 2026-12-05 (critical): a manager removed from an organization
 * kept access. Organization authority has two grant rows — an active
 * owner / manager / external_manager engagement, OR an active owner / admin /
 * manager / external_manager company membership (manages_organization since
 * 20260806180000). The membership commands closed both; the engagement door
 * `end_org_membership_v1` closed only the engagement.
 *
 * This guard pins the shape of the fix
 * (20261210090000_end_org_membership_closes_governance_membership_v1) and the
 * list of database functions that END an engagement, so a new door that ends a
 * governance engagement without closing the membership cannot land unnoticed.
 * Behaviour is proven by
 * supabase/tests/20261210090000_end_org_membership_closes_governance_membership_regression.sql
 * (signup-isolated CI job, full migration replay).
 */

const REPO = resolve(__dirname, "..", "..", "..", "..");
const MIGRATIONS = resolve(REPO, "supabase", "migrations");
const NAME = "20261210090000_end_org_membership_closes_governance_membership_v1";
const read = (rel: string) => readFileSync(resolve(REPO, rel), "utf8");
const codeOf = (sql: string) =>
  sql
    .toLowerCase()
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

const migration = read(`supabase/migrations/${NAME}.sql`);
const rollback = read(`supabase/rollbacks/${NAME}.down.sql`);
const code = codeOf(migration);

/** One function's definition, from `create or replace function public.<name>` to its closing `$$;`. */
function bodyOf(sql: string, name = "end_org_membership_v1"): string {
  const c = codeOf(sql);
  const start = c.indexOf(`create or replace function public.${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = c.slice(start);
  const as = /\bas\s+(\$[a-z_]*\$)/.exec(rest);
  expect(as).not.toBeNull();
  const tag = (as as RegExpExecArray)[1];
  const close = rest.indexOf(`${tag};`, (as as RegExpExecArray).index + (as as RegExpExecArray)[0].length);
  return rest.slice(0, close + tag.length + 1);
}

/** The functions the migration replaces, each guarded by md5 and restored by the rollback. */
const REPLACED = [
  "end_org_membership_v1",
  "grant_org_manager",
  "membership_accept_v1",
  "membership_revoke_v1",
  "membership_leave_v1",
  "membership_change_role_v1",
  "company_memberships_protect_last_owner",
  "erase_user_account_v3",
] as const;
const LOCK = "pg_advisory_xact_lock(hashtextextended('org_governance:' ||";

describe("20261210090000 — the engagement door closes the governance membership", () => {
  it("replaces exactly the governance functions, md5-guarded against the production bodies", () => {
    expect(code.match(/create or replace function/g) ?? []).toHaveLength(REPLACED.length);
    for (const name of REPLACED) {
      expect(code).toContain(`create or replace function public.${name}(`);
      expect(migration).toMatch(new RegExp(`md5\\(pg_get_functiondef\\('public\\.${name}\\(`));
    }
    expect(migration).toContain(
      "md5(pg_get_functiondef('public.end_org_membership_v1(uuid,text)'::regprocedure)) <> 'b2610f7d932b9c6d2d8fb5dab4aa0243'",
    );
    expect(migration).toContain("'b3111237d4aa9efced30d986e17bd4b4'"); // grant_org_manager
    expect(migration).toContain("'55a44ff9a52aaca2edddd0a81f14b64a'"); // membership_accept_v1
    expect(migration).toContain("'ba8e240435683d2638491b4e0e16b2dd'"); // membership_revoke_v1 (production)
    expect(migration).toContain("'7ccb66ca6cffe112067a03e2daf79923'"); // membership_leave_v1 (production)
    expect(migration).toContain("'f6bf6a78ac5e4bae5ac328c09864cc7d'"); // membership_change_role_v1
    expect(migration).toContain("'cbcd3d89e6e8cc50b955b14ab49872dd'"); // protect_last_owner
    expect(migration).toContain("'fdb727908aa594d027d27d138d69f234'"); // manages_organization
    expect(migration).toContain("'36f409cc774e68f3563e5f82f1178958'"); // membership_close_governance_v1
    expect(migration).toContain("'4ed5f32659405877ccde5dea175688ae'"); // membership_demote_governance_v1
    expect(migration).toContain("'c83ad90600e14a89ce13da1609fb988c'"); // membership_actor_role_v1
    expect(migration).toContain("'e8ddba9621a9142def58c59ed00fbe65'"); // erase_user_account_v3
    expect(code.match(/security definer/g) ?? []).toHaveLength(REPLACED.length);
    expect(code).not.toMatch(/\bsecurity invoker\b/);
  });

  it("every replaced function takes the one organization governance lock before it decides", () => {
    for (const name of REPLACED) {
      const body = bodyOf(migration, name);
      expect(body, name).toContain(LOCK);
    }
    // The caller's authority is read again after the lock.
    const reread = (name: string, marker: string) => {
      const body = bodyOf(migration, name);
      const lock = body.indexOf(LOCK);
      expect(body.indexOf(marker, lock), name).toBeGreaterThan(lock);
    };
    reread("membership_revoke_v1", "actor_role := public.membership_actor_role_v1(uid, m.organization_id);");
    reread("membership_change_role_v1", "actor_role := public.membership_actor_role_v1(uid, m.organization_id);");
    reread("membership_revoke_v1", "for update;");
    reread("membership_change_role_v1", "for update;");
    reread("membership_leave_v1", "for update;");
    reread("grant_org_manager", "if not (public.is_admin() or (v_owner is not null and v_owner = uid)) then return 'not_owner'; end if;");
    reread("grant_org_manager", "return 'not_a_governance_member';");
    reread("company_memberships_protect_last_owner", "raise exception 'last_owner_membership'");
    // end_org_membership_v1 runs its authority ladder twice: before the lock and under it.
    const end = bodyOf(migration);
    expect(end).toMatch(/for v_pass in 1\.\.2 loop\s+if v_pass = 2 then\s+if current_setting/);
    expect(end.indexOf("if public.is_admin() then", end.indexOf(LOCK))).toBeGreaterThan(end.indexOf(LOCK));
  });

  it("requires a fresh statement snapshot for cross-row decisions before taking the lock", () => {
    for (const name of [
      "end_org_membership_v1",
      "grant_org_manager",
      "membership_revoke_v1",
      "membership_leave_v1",
      "membership_change_role_v1",
    ]) {
      const body = bodyOf(migration, name);
      const lock = body.indexOf(LOCK);
      const isolation = body.indexOf("if current_setting('transaction_isolation')");
      expect(isolation, name).toBeGreaterThan(body.indexOf("if uid is null"));
      expect(isolation, name).toBeLessThan(lock);
      expect(body.slice(isolation, lock), name).toMatch(
        /^if current_setting\('transaction_isolation'\) in \('repeatable read', 'serializable'\) then\s+raise exception 'governance_requires_read_committed' using errcode = '0a000';\s+end if;\s+perform\s+$/,
      );
    }
    expect(bodyOf(migration, "membership_accept_v1")).not.toContain("governance_requires_read_committed");
  });

  it("membership_accept_v1 answers 'accepted' and audits only when its update changed the row", () => {
    const body = bodyOf(migration, "membership_accept_v1");
    expect(body).toMatch(/get diagnostics v_rows = row_count;\s+if v_rows = 0 then[\s\S]*?return 'not_invited';\s+end if;\s+insert into public\.audit_logs/);
  });

  it("a repeat on an ended engagement heals only the membership that engagement was granted on", () => {
    const body = bodyOf(migration);
    expect(body).toMatch(/when 'owner'\s+then array\['owner'\]/);
    expect(body).toMatch(/when 'manager' then array\['manager', 'admin'\]/);
    expect(body).toMatch(/else\s+array\['external_manager'\]/);
    expect(body).toContain("and a.action = 'end_org_membership';");
    // A manager engagement grant_org_manager created rests on any governance membership:
    // the one its 'granted' audit row names, else one accepted no later than the grant.
    expect(body).toContain("and a.action = 'grant_org_manager'");
    expect(body).toMatch(/if v_granted_at is not null then\s+v_roles := array\['owner', 'admin', 'manager', 'external_manager'\];/);
    expect(body.match(/greatest\(m\.created_at, m\.updated_at, m\.accepted_at\) <= v_since/g) ?? []).toHaveLength(2);
    expect(body.match(/m\.role = any \(v_roles\)/g) ?? []).toHaveLength(2);
    expect(body.match(/\(v_granted_at is null or coalesce\(m\.accepted_at, m\.created_at\) <= v_granted_at\)/g) ?? []).toHaveLength(2);
    expect(body.match(/\(v_granted_from is null or m\.id = v_granted_from\)/g) ?? []).toHaveLength(2);
    // grant_org_manager records the membership the grant rests on.
    const grant = bodyOf(migration, "grant_org_manager");
    expect(grant).toContain("'membership_id', v_membership, 'result', 'granted'");
  });

  it("keeps the grants: authenticated only, never anon or public", () => {
    expect(code).toContain("revoke all on function public.end_org_membership_v1(uuid, text) from public");
    expect(code).toContain("revoke all on function public.end_org_membership_v1(uuid, text) from anon");
    expect(code).toContain("grant execute on function public.end_org_membership_v1(uuid, text) to authenticated");
    expect(code).not.toMatch(/\bto +(anon|public)\b/);
  });

  it("revokes the live governance membership by status, never deletes, and audits it", () => {
    const body = bodyOf(migration);
    expect(body).not.toMatch(/\bdelete\s+from\b/);
    expect(body).toMatch(
      /update public\.company_memberships\s+set status = 'revoked', revoked_at = now\(\)/,
    );
    expect(body).toContain("m.role in ('owner', 'admin', 'manager', 'external_manager')");
    expect(body).toContain("m.status in ('invited', 'active')");
    expect(body).toContain("'membership_revoke', 'company_memberships'");
    expect(body).toContain("'source',             'end_org_membership'");
    // Only when no other ACTIVE governance engagement remains: pausing is not access.
    const close = body.slice(body.indexOf("v_close := not exists ("), body.indexOf("if v_close"));
    expect(close).toMatch(
      /ec\.id <> p_engagement_id[\s\S]*ec\.status = 'active'[\s\S]*ec\.relationship_slug in \('owner', 'manager', 'external_manager'\)\)/,
    );
    expect(close).not.toContain("paused");
    // A replay can only bulk-close a wholly historical set after a real repair.
    expect(body).toMatch(
      /v_revoked := v_revoked \+ 1;\s+end loop;\s+if v_status <> 'ended' or \(v_revoked > 0 and not exists \([^;]*ec\.status = 'paused'[^;]*greatest\(ec\.created_at, ec\.updated_at\) > v_since\s+\)\) then\s+if coalesce\(public\.membership_close_governance_v1\(\s+v_org, v_profile, uid,/,
    );
    // The person's own engagement is ended by status only (decision 0025).
    expect(body).toMatch(/update public\.engagement_contexts\s+set status\s+= 'ended'/);
  });

  it("locks in the membership commands' order: governance lock, membership, organization, engagements", () => {
    const body = bodyOf(migration);
    const l = body.indexOf(LOCK);
    const m = body.search(/from public\.company_memberships m\s+where m\.organization_id = v_org\s+and m\.profile_id = v_profile\s+and m\.status in \('invited', 'active'\)\s+for update/);
    const o = body.search(/from public\.organizations o where o\.id = v_org\s+for update/);
    const e = body.search(/order by ec\.id\s+for update/);
    expect(l).toBeGreaterThan(0);
    expect(m).toBeGreaterThan(l);
    expect(o).toBeGreaterThan(m);
    expect(e).toBeGreaterThan(o);
  });

  it("refuses the last owner membership before writing and inside the subtransaction", () => {
    const body = bodyOf(migration);
    expect(body).toMatch(/and m\.role = 'owner'\s+and m\.role = any \(v_roles\)[^;]*?<= v_since[^;]*?m\.id = v_granted_from\)\)\s+and not exists \(/);
    expect(body).toContain("exception when check_violation then");
    expect(body).toContain("if sqlerrm = 'last_owner_membership' then");
  });

  it("refuses a fixed snapshot only when an active owner departs", () => {
    const body = bodyOf(migration, "company_memberships_protect_last_owner");
    expect(body).toMatch(
      /if losing_owner then\s+if current_setting\('transaction_isolation'\) in \('repeatable read', 'serializable'\) then\s+raise exception 'owner_departure_requires_read_committed' using errcode = '0a000';\s+end if;\s+perform pg_advisory_xact_lock/,
    );
  });

  it("the rollback restores every replaced function, guarded on the new md5s", () => {
    const original = read("supabase/migrations/20260802160000_org_membership_revocation_v1.sql");
    expect(bodyOf(rollback)).toBe(bodyOf(original));
    const erasure = read("supabase/migrations/20261109120000_privacy_cancel_account_deletion.sql");
    expect(bodyOf(rollback, "erase_user_account_v3")).toBe(bodyOf(erasure, "erase_user_account_v3"));
    const rb = codeOf(rollback);
    expect(rb.match(/create or replace function/g) ?? []).toHaveLength(REPLACED.length);
    for (const name of REPLACED) {
      expect(rb).toContain(`create or replace function public.${name}(`);
      expect(rollback).toMatch(new RegExp(`<> '[0-9a-f]{32}' THEN\\s+RAISE EXCEPTION '${name} is not the 20261210090000 revision`));
    }
    // The restored bodies take no governance lock: they are the production revisions.
    expect(rb).not.toContain("org_governance:");
    expect(rb.replace(bodyOf(rollback, "erase_user_account_v3"), "")).not.toMatch(/\bdelete\s+from\b/);
  });

  it("account erasure takes every governance lock it can need, sorted, before any row", () => {
    const body = bodyOf(migration, "erase_user_account_v3");
    const lock = body.indexOf(LOCK);
    expect(lock).toBeGreaterThan(body.indexOf("for update;")); // after the request row (9.0)
    for (const later of [
      "update public.privacy_erasure_authorizations_v3 a",
      "v_plan := public.privacy_erasure_plan_v3(",
      "delete from auth.users where id = v_user;",
    ]) {
      expect(body.indexOf(later), later).toBeGreaterThan(lock);
    }
    expect(body).toMatch(/for v_lock_org in[\s\S]*from public\.company_memberships m[\s\S]*from public\.engagement_contexts ec[\s\S]*from public\.organizations o[\s\S]*order by s\.org\s+loop/);
    const token = body.slice(body.indexOf("select a.id into v_auth_id"), body.indexOf("returning a.* into v_auth;"));
    expect(body.indexOf("select a.id into v_auth_id")).toBeGreaterThan(lock);
    expect(token).toMatch(
      /where a\.token_digest = encode\(sha256\(convert_to\(p_token, 'utf8'\)\), 'hex'\)\s+and a\.request_id = p_request_id\s+and a\.consumed_at is null\s+for update;\s+update public\.privacy_erasure_authorizations_v3 a/,
    );
    expect(token).toMatch(
      /set consumed_at = now\(\)\s+where a\.id = v_auth_id\s+and a\.consumed_at is null\s+and a\.expires_at > clock_timestamp\(\)/,
    );
    // The journal guard recognizes the executor through the transaction timestamp.
    const evidence = read("supabase/migrations/20261023132610_journal_evidence_integrity_v1.sql");
    expect(bodyOf(evidence, "journal_evidence_erasure_executing_v1")).toContain("a.consumed_at = now()");
    // Only the lock acquisition and token consumption differ from the prior body.
    const previous = bodyOf(read("supabase/migrations/20261109120000_privacy_cancel_account_deletion.sql"), "erase_user_account_v3");
    const without = body
      .replace(/\n  v_lock_org uuid;\n  v_auth_id uuid;/, "")
      .replace(/for v_lock_org in[\s\S]*?end loop;/, "")
      .replace(token, previous.slice(previous.indexOf("update public.privacy_erasure_authorizations_v3 a"), previous.indexOf("returning a.* into v_auth;")));
    expect(without.replace(/\n\s*\n/g, "\n")).toBe(previous.replace(/\n\s*\n/g, "\n"));
  });

  it("the regression test and the concurrency test run in the isolated CI job", () => {
    const wf = read(".github/workflows/signup-isolated.yml");
    expect(wf).toContain(
      "supabase/tests/20261210090000_end_org_membership_closes_governance_membership_regression.sql",
    );
    expect(wf).toContain("bash supabase/tests/20261210090000_end_org_membership_governance_race.sh");
    // The real rollback and the real migration again, one rolled-back transaction.
    const roundtrip = wf.slice(wf.indexOf("rollback round trip"));
    const order = [
      "supabase/tests/20261210090000_end_org_membership_rollback_roundtrip_before.sql",
      `supabase/rollbacks/${NAME}.down.sql`,
      "supabase/tests/20261210090000_end_org_membership_rollback_roundtrip_between.sql",
      `supabase/migrations/${NAME}.sql`,
      "supabase/tests/20261210090000_end_org_membership_rollback_roundtrip_after.sql",
    ].map((p) => roundtrip.indexOf(p));
    expect(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1]))).toBe(true);
    expect(read("supabase/tests/20261210090000_end_org_membership_rollback_roundtrip_before.sql")).toMatch(/^begin;$/m);
    expect(read("supabase/tests/20261210090000_end_org_membership_rollback_roundtrip_after.sql")).toMatch(/^rollback;$/m);
    const race = read("supabase/tests/20261210090000_end_org_membership_governance_race.sh");
    for (const c of ["G1", "G2", "G3", "G4", "A1", "A2", "L1", "L2", "L3", "L4", "C1", "C2", "C3"]) {
      expect(race).toContain(`race ${c} `);
    }
    for (const c of ["PASS isolation", "PASS Z0", "PASS Z1", "PASS Z2", "erase_user_account_v3", "locked_revoke"]) {
      expect(race).toContain(c);
    }
    // The disposable stack owns all synthetic rows, including append-only history.
    expect(race).toContain("GOVERNANCE_RACE_DISPOSABLE");
    expect(race).toContain("select gen_random_uuid()");
    expect(race).toContain('X="${RUN:0:32}"');
    expect(race).toContain("revocation audit was lost or its subject was not pseudonymised");
    expect(race).not.toMatch(/disable trigger|delete from public\.engagement_contexts/i);
    expect(wf).toContain("supabase stop --no-backup");
    const regression = read("supabase/tests/20261210090000_end_org_membership_closes_governance_membership_regression.sql");
    for (const c of ["FAIL R1", "FAIL R2", "FAIL N4", "FAIL S", "FAIL H paused", "FAIL N2 paused", "FAIL N3 paused", "FAIL R2 paused"]) {
      expect(regression).toContain(c);
    }
  });
});

/** The latest definition of a function across every migration (sorted by version). */
function latestBodyOf(name: string): { file: string; body: string } {
  const files = readdirSync(MIGRATIONS)
    .filter((n) => n.endsWith(".sql"))
    .sort()
    .filter((f) =>
      new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\(`, "i").test(
        readFileSync(resolve(MIGRATIONS, f), "utf8"),
      ),
    );
  const file = files.at(-1);
  expect(file, name).toBeDefined();
  return { file: file as string, body: bodyOf(readFileSync(resolve(MIGRATIONS, file as string), "utf8"), name) };
}

/**
 * Owner requirement 2026-12-09: a removed manager loses governance in EVERY related
 * organization and project context, and lawful work history stays. The database
 * paths are proven by the SQL regression test (cases A-S, contexts P04 / L5, history
 * A / L4); these pins keep each context derived from the two grant rows the fix closes.
 */
describe("20261210090000 — every related context follows the two closed grant rows", () => {
  it("project context: project management derives only from organization authority", () => {
    const { body } = latestBodyOf("can_manage_project");
    expect(body).toContain("public.owns_company(p.company_id)");
    expect(body).toContain("public.manages_organization(p.organization_id)");
    expect(body).toContain("public.is_admin()");
    expect(body).not.toContain("project_members");
    // project_members (owner / manager / member / viewer) is the person's project role
    // history: no function, policy or view reads it to grant authority.
    const readers = readdirSync(MIGRATIONS)
      .filter((n) => n.endsWith(".sql"))
      .filter((f) => /\bproject_members\b/i.test(codeOf(readFileSync(resolve(MIGRATIONS, f), "utf8"))));
    expect(readers.sort()).toEqual([
      "20260601091000_project_object_client_context.sql",
      "20261019140000_privacy_erasure_executor_v3.sql",
    ]);
  });

  it("company and agency context: owner-equivalence ends with the revoked membership", () => {
    const owns = latestBodyOf("owns_company").body;
    expect(owns).toContain("and not public.company_creator_governance_ended_v1(c)");
    expect(owns).toMatch(/m\.status = 'active'\s+and m\.role in \('owner', 'admin'\)/);
    expect(latestBodyOf("owns_agency").body).toContain("not public.agency_creator_governance_ended_v1(a)");
    // The creator arm ends once an accepted membership is revoked (what the fix writes).
    const ended = latestBodyOf("creator_governance_ended_v1").body;
    expect(ended).toMatch(/r\.status = 'revoked'\s+and r\.accepted_at is not null/);
    // Agency <-> client rows reach a person only through owns_company / owns_agency.
    const policies = readFileSync(resolve(MIGRATIONS, "20261003151000_email_verified_boundary_v1.sql"), "utf8");
    const acc = policies.slice(policies.indexOf("alter policy agency_client_connections_select"));
    expect(acc.slice(0, acc.indexOf(");"))).toMatch(/owns_company\(agency_company_id\)[\s\S]*owns_company\(client_company_id\)/);
  });

  it("organization archive: a disbanded team ends each member through the governance-aware door", () => {
    const { body } = latestBodyOf("disband_team_v1");
    expect(body).toContain("public.end_engagement_lifecycle_v1(v_ec.id::text, 'other', 'team_disbanded')");
    expect(latestBodyOf("end_engagement_lifecycle_v1").body).toContain("public.end_org_membership_v1(v_ec_id,");
  });

  it("account erasure: memberships go with the account, work records stay under the sentinel", () => {
    const registry = readFileSync(resolve(MIGRATIONS, "20261019140000_privacy_erasure_executor_v3.sql"), "utf8");
    expect(registry).toMatch(/\('public', 'company_memberships', 'profile_id', 'profiles', 'cascade', 'allow_cascade'/);
    expect(registry).toMatch(/\('public', 'engagement_contexts', 'profile_id', 'profiles', 'cascade', 'sever_sentinel'/);
    expect(registry).toMatch(/\('public', 'journal_entries', 'worker_id', 'workers', 'cascade', 'sever_sentinel'/);
  });

  it("history (decision 0025): the engagement door writes only status, revocation and audit rows", () => {
    const body = bodyOf(migration);
    const writes = [...body.matchAll(/\b(insert\s+into|update|delete\s+from)\s+(?:public\.)?([a-z_]+)/g)].map(
      (m) => `${m[1].replace(/\s+/g, " ")} ${m[2]}`,
    );
    expect([...new Set(writes)].sort()).toEqual([
      "insert into audit_logs",
      "update company_memberships",
      "update engagement_contexts",
    ]);
    // Journal, confirmations, evidence and project rows are never named by the door.
    for (const table of ["journal_entries", "journal_entry_confirmations", "journal_entry_reviews", "project_members", "experience_records"]) {
      expect(body, table).not.toContain(table);
    }
    const regression = read("supabase/tests/20261210090000_end_org_membership_closes_governance_membership_regression.sql");
    for (const c of ["FAIL P04", "FAIL P01", "FAIL A history", "FAIL L4", "FAIL L5", "'manage_project'", "'owns_client_company'", "'client_connection_rows'", "'worker_journal_rows'"]) {
      expect(regression, c).toContain(c);
    }
  });
});

/**
 * Every database function that moves an engagement to 'ended'. A governance
 * (owner / manager / external_manager) end must also close the governance
 * membership; anything else must only ever end non-governance slugs. A new name
 * here fails until it is classified.
 */
const ENGAGEMENT_ENDERS: Record<string, string> = {
  end_org_membership_v1: "governance-aware: closes the governance membership (20261210090000)",
  membership_close_governance_v1: "membership command: the membership is revoked by its caller",
  membership_demote_governance_v1: "membership command: the membership is demoted by its caller",
  end_roster_link_v1: "employee engagement only",
  end_worker_project_assignment: "placement collaboration engagement only",
  booking_hire_close_relationship_v1: "hire engagement only",
};

describe("every function that ends an engagement is classified", () => {
  it("matches the known list", () => {
    const found = new Set<string>();
    for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql"))) {
      const sql = readFileSync(resolve(MIGRATIONS, f), "utf8");
      const fn = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z0-9_]+)"?\s*\(/gi;
      let m: RegExpExecArray | null;
      while ((m = fn.exec(sql))) {
        const tag = /\$([A-Za-z_]*)\$/.exec(sql.slice(fn.lastIndex));
        if (!tag) continue;
        const open = fn.lastIndex + tag.index + tag[0].length;
        const close = sql.indexOf(tag[0], open);
        if (close < 0) continue;
        const body = sql.slice(open, close);
        if (/update\s+(?:public\.)?engagement_contexts\b[^;]*?\bstatus\s*=\s*'ended'/i.test(body)) {
          found.add(m[1].toLowerCase());
        }
      }
    }
    expect([...found].sort()).toEqual(Object.keys(ENGAGEMENT_ENDERS).sort());
  });

  it("the non-governance enders never select a governance slug", () => {
    for (const name of ["end_roster_link_v1"]) {
      const files = readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql"));
      const last = files
        .filter((f) => new RegExp(`function\\s+public\\.${name}\\s*\\(`, "i").test(readFileSync(resolve(MIGRATIONS, f), "utf8")))
        .sort()
        .pop();
      expect(last).toBeDefined();
      const sql = readFileSync(resolve(MIGRATIONS, last as string), "utf8");
      expect(sql).toContain("relationship_slug = 'employee'");
    }
  });
});
