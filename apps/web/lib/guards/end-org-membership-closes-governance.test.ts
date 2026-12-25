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
  // The four removal gaps (owner order 2026-12-09).
  "creator_governance_ended_v1",
  "disband_team_v1",
  "end_roster_link_v1",
] as const;
/**
 * The remaining direct creator checks (owner order 2026-12-09), each replaced with the
 * creator-governance-ended rule added to its one creator predicate; none takes the lock.
 */
const CREATOR_SURFACES = ["save_company_location_v1", "remove_company_location_v1", "can_access_match"] as const;
/** The four LMC billing read policies narrowed the same way (ALTER POLICY, USING only). */
const LMC_POLICIES = [
  ["lmc_accounts", "lmc_accounts_select"],
  ["lmc_transactions", "lmc_transactions_select"],
  ["lmc_lots", "lmc_lots_select"],
  ["lmc_lot_consumptions", "lmc_lot_consumptions_select"],
] as const;
/** The replaced functions that change governance and take the organization's lock. */
const LOCKED = REPLACED.filter((n) => n !== "creator_governance_ended_v1");
/** The one internal function the migration creates (no client grant). */
const HELPER = "membership_close_removed_access_v1";
const LOCK = "pg_advisory_xact_lock(hashtextextended('org_governance:' ||";

describe("20261210090000 — the engagement door closes the governance membership", () => {
  it("replaces exactly the governance functions, md5-guarded against the production bodies", () => {
    expect(code.match(/create or replace function/g) ?? []).toHaveLength(REPLACED.length + CREATOR_SURFACES.length);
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
    expect(migration).toContain("'04463cff226f446172167171b8236bad'"); // creator_governance_ended_v1
    expect(migration).toContain("'042a646305256ceaa59a2d3839cbe5fb'"); // disband_team_v1
    expect(migration).toContain("'ce926caf9955f16381236b929ec68e7f'"); // end_roster_link_v1
    // The internal step is new: created (not replaced), refused if it already exists.
    expect(code.match(/\bcreate function public\./g) ?? []).toHaveLength(1);
    expect(code).toContain(`create function public.${HELPER}(`);
    expect(migration).toContain(`IF to_regprocedure('public.${HELPER}(uuid,uuid,uuid,text,boolean)') IS NOT NULL THEN`);
    expect(code.match(/security definer/g) ?? []).toHaveLength(REPLACED.length + CREATOR_SURFACES.length + 1);
    expect(code).not.toMatch(/\bsecurity invoker\b/);
  });

  it("every replaced function takes the one organization governance lock before it decides", () => {
    for (const name of LOCKED) {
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
    const roster = bodyOf(migration, "end_roster_link_v1");
    expect(roster).toMatch(/for v_pass in 1\.\.2 loop\s+if v_pass = 2 then\s+if v_org is not null then/);
    const order = [
      LOCK, "from public.company_memberships m", "order by m.id for update;",
      "from public.organizations o where o.id = v_org for update;",
      "from public.company_workers cw", "from public.agency_workers aw",
      "v_org is distinct from v_bound_org or v_profile is distinct from v_subject",
      "if public.is_admin() then", "public.owns_company(", "public.owns_agency(",
      "elsif v_profile is not null and v_profile = uid then", "end loop;",
      "update public.company_workers", "update public.agency_workers",
      "update public.engagement_contexts", "perform public.membership_close_removed_access_v1(",
    ].map((marker) => roster.indexOf(marker));
    expect(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1]))).toBe(true);
    expect(roster.indexOf("for update")).toBeGreaterThan(roster.indexOf(LOCK));
    expect(roster).toMatch(/from public\.company_workers cw[^;]+for update;/);
    expect(roster).toMatch(/from public\.agency_workers aw[^;]+for update;/);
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
      "end_roster_link_v1",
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
    expect(rb.match(/create or replace function/g) ?? []).toHaveLength(REPLACED.length + CREATOR_SURFACES.length);
    // Each restored body is main's latest revision, byte for byte.
    expect(bodyOf(rollback, "creator_governance_ended_v1")).toBe(
      bodyOf(read("supabase/migrations/20261122140000_demoted_owner_loses_owner_authority_v1.sql"), "creator_governance_ended_v1"),
    );
    expect(bodyOf(rollback, "end_roster_link_v1")).toBe(
      bodyOf(read("supabase/migrations/20260919150000_end_roster_link_v1.sql"), "end_roster_link_v1"),
    );
    const disband = read("supabase/migrations/20261021120000_team_disband_closed_need_offers_v1.sql");
    const disbandBody = (sql: string) => {
      const c = codeOf(sql);
      const open = c.indexOf("as $function$", c.indexOf("function public.disband_team_v1("));
      return c.slice(open + "as $function$".length, c.indexOf("$function$", open + "as $function$".length)).trim();
    };
    expect(disbandBody(rollback)).toBe(disbandBody(disband));
    // The internal step goes last, after every caller is restored without it.
    expect(rb).toMatch(new RegExp(`drop function public\\.${HELPER}\\(uuid, uuid, uuid, text, boolean\\);\\s*$`));
    for (const name of REPLACED) {
      if (name === "disband_team_v1") continue; // pg_get_functiondef text, compared above
      expect(bodyOf(rollback, name), name).not.toContain(HELPER);
    }
    expect(disbandBody(rollback)).not.toContain(HELPER);
    for (const name of REPLACED) {
      expect(rb).toContain(`create or replace function public.${name}(`);
      expect(rollback).toMatch(new RegExp(`<> '[0-9a-f]{32}' THEN\\s+RAISE EXCEPTION '${name} is not the 20261210090000 revision`));
    }
    // The restored bodies take no governance lock: they are the production revisions.
    expect(rb).not.toContain("org_governance:");
    // The only deletes are erasure's and the restored location RPCs' own (byte-for-byte main).
    expect(
      rb
        .replace(bodyOf(rollback, "erase_user_account_v3"), "")
        .replace(bodyOf(rollback, "save_company_location_v1"), "")
        .replace(bodyOf(rollback, "remove_company_location_v1"), ""),
    ).not.toMatch(/\bdelete\s+from\b/);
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

/**
 * Owner order 2026-12-09: the four removal gaps closed in the same migration. Behaviour is
 * proven by the SQL regression cases T / K / K2 / W / U / V and the race cases D1 / D2.
 */
describe("20261210090000 — a removal ends every access the removed person no longer holds", () => {
  // `create function` (new), so bodyOf's `create or replace` anchor is rewritten for it.
  const helper = bodyOf(migration.replace(`create function public.${HELPER}(`, `create or replace function public.${HELPER}(`), HELPER);

  it("one internal step, no client grant, status only, never a delete", () => {
    for (const role of ["public", "anon", "authenticated"]) {
      expect(code).toContain(`revoke all on function public.${HELPER}(uuid, uuid, uuid, text, boolean) from ${role};`);
    }
    expect(code).not.toMatch(new RegExp(`grant [^;]*${HELPER}`));
    expect(helper).not.toMatch(/\bdelete\s+from\b/);
    const writes = [...helper.matchAll(/\b(insert\s+into|update|delete\s+from)\s+(?:public\.)?([a-z_]+)/g)].map(
      (m) => `${m[1].replace(/\s+/g, " ")} ${m[2]}`,
    );
    expect([...new Set(writes)].sort()).toEqual([
      "insert into audit_logs",
      "update company_memberships",
      "update conversation_participants",
    ]);
  });

  it("gap 1: conversations close only once nothing ties the person to the organization", () => {
    expect(helper).toMatch(/set revoked_at = now\(\),\s+revoked_by = p_actor/);
    expect(helper).toContain("'conversation_participant_revoked', 'conversations'");
    expect(helper).toContain("and c.created_by <> p_profile_id");
    expect(helper).toContain("c.source_type in ('scouting', 'demand_interest')");
    expect(helper).toContain("c.source_type = 'accepted_booking'");
    expect(helper).toContain("c.kind = 'team'");
    // Never the person's own thread as the worker or candidate, in any arm.
    expect(helper).toMatch(
      /and not \(\(c\.source_type in \('scouting', 'demand_interest'\)\) is true\s+and \(exists \([\s\S]*?w\.profile_id = p_profile_id\s+and s\.request_id = c\.source_id\)/,
    );
    expect(helper).toMatch(/w\.profile_id = c\.created_by\s+and s\.request_id = c\.source_id\)/);
    expect(helper).toContain("a.action = 'conversation_participant_added'");
    expect(helper).toMatch(
      /and not \(\(c\.source_type = 'accepted_booking'\) is true\s+and exists \([\s\S]*?w\.profile_id = p_profile_id\)\)\s+and \(/,
    );
    // Direct threads and received work instructions stay the person's own.
    expect(helper).not.toContain("c.kind = 'direct'");
    expect(helper).not.toContain("project_id");
    // Fully removed: no live membership, no live engagement, not the owner pointer.
    expect(helper).toMatch(
      /m\.status in \('invited', 'active'\)\)\s+and not exists \(\s+select 1 from public\.engagement_contexts ec[\s\S]*?ec\.status in \('active', 'paused'\)\)\s+and not exists \(\s+select 1 from public\.organizations o[\s\S]*?o\.owner_profile_id = p_profile_id\) then/,
    );
  });

  it("gap 2: a plain member membership ends with the last live engagement", () => {
    expect(helper).toMatch(
      /if coalesce\(p_close_member, false\) and not exists \(\s+select 1 from public\.engagement_contexts ec[\s\S]*?ec\.status in \('active', 'paused'\)\) then/,
    );
    expect(helper).toMatch(/set status = 'revoked', revoked_at = now\(\)\s+where id = v_m\.id\s+and role = 'member'/);
    expect(helper).toContain("'revoked_role',       'member'");
  });

  it("every removal door runs the step; the engagement door closes members only on a live removal", () => {
    expect(bodyOf(migration)).toMatch(
      /if v_status <> 'ended' or v_revoked > 0 then\s+v_closed := public\.membership_close_removed_access_v1\(\s+v_org, v_profile, uid, 'end_org_membership', v_status <> 'ended'\);/,
    );
    expect(bodyOf(migration)).toContain("'member_memberships_revoked', v_members");
    expect(bodyOf(migration)).toContain("'conversations_revoked', v_convs");
    expect(bodyOf(migration, "membership_revoke_v1")).toMatch(
      /perform public\.membership_close_removed_access_v1\(\s+m\.organization_id, m\.profile_id, uid, 'membership_revoke', false\);/,
    );
    expect(bodyOf(migration, "membership_leave_v1")).toMatch(
      /perform public\.membership_close_removed_access_v1\(\s+p_organization_id, uid, uid, 'membership_leave', false\);/,
    );
    expect(bodyOf(migration, "end_roster_link_v1")).toMatch(
      /if v_engagement is not null then\s+perform public\.membership_close_removed_access_v1\(\s+v_org, v_profile, uid, 'end_roster_link', true\);/,
    );
    expect(bodyOf(migration, "disband_team_v1")).toMatch(
      /v_closed := public\.membership_close_removed_access_v1\(\s+p_team_id, v_person, uid, 'disband_team_v1', false\);/,
    );
  });

  it("gap 3: the creator check ends with the owner engagement unless the creator is a current owner", () => {
    const ended = bodyOf(migration, "creator_governance_ended_v1");
    expect(ended).toMatch(/r\.status = 'revoked'\s+and r\.accepted_at is not null/);
    expect(ended).toContain("and d.role not in ('owner', 'admin'))");
    expect(ended).toMatch(/e\.relationship_slug = 'owner'\s+and e\.status = 'ended'\)/);
    expect(ended).toMatch(/a\.relationship_slug = 'owner'\s+and a\.status = 'active'\)/);
    expect(ended).toMatch(/n\.profile_id = auth\.uid\(\)\s+and n\.status = 'active'\)/);
    expect(ended).toMatch(/o\.owner_profile_id = auth\.uid\(\)\)\)/);
    expect(code).toContain("revoke all on function public.creator_governance_ended_v1(uuid) from public, anon;");
    expect(code).toContain("grant execute on function public.creator_governance_ended_v1(uuid) to authenticated;");
  });

  it("gap 4: a disbanded brigade ends every membership but the owner pointer's, never the last owner", () => {
    const disband = bodyOf(migration, "disband_team_v1");
    expect(disband.indexOf(LOCK)).toBeGreaterThan(disband.indexOf("return 'already_disbanded';"));
    expect(disband).toContain("and ec.status in ('active', 'paused')");
    expect(disband).toMatch(/m\.status = 'active'\s+and m\.profile_id is distinct from v_team\.owner_profile_id/);
    expect(disband).toMatch(/continue when v_m\.role = 'owner' and not exists \(/);
    expect(disband).toMatch(/public\.membership_close_governance_v1\(\s+p_team_id, v_m\.profile_id, uid, 'team_disbanded'\)/);
    expect(disband).toContain("'memberships_revoked', v_revoked,");
    expect(disband).not.toMatch(/\bdelete\s+from\b/);
    // The earlier steps stay: open work refused, offers withdrawn, invitations revoked, archived.
    for (const kept of [
      "return 'has_open_work';",
      "set status = 'withdrawn'",
      "update public.invitations",
      "and status = 'invited';",
      "archived_reason = 'team_disbanded'",
    ]) {
      expect(disband, kept).toContain(kept);
    }
  });

  it("the regression and race files carry the new cases", () => {
    const regression = read("supabase/tests/20261210090000_end_org_membership_closes_governance_membership_regression.sql");
    for (const c of ["FAIL T1", "FAIL T3 history", "FAIL X", "FAIL K2", "FAIL W", "FAIL U1", "FAIL U2", "FAIL U3", "FAIL V"]) {
      expect(regression, c).toContain(c);
    }
    const race = read("supabase/tests/20261210090000_end_org_membership_governance_race.sh");
    expect(race).toContain("race D1 ");
    expect(race).toContain("race D2 ");
    expect(race).toContain("race W1 ");
    expect(race).toContain("race W2 ");
    expect(race).toContain("expected fixed snapshot refusal from public.end_roster_link_v1");
  });
});

describe("20261210090000 — the remaining direct creator checks follow the same rule", () => {
  const RULE = "and not public.company_creator_governance_ended_v1(";
  const locations = read("supabase/migrations/20260713120000_company_locations_v1.sql");
  const initial = read("supabase/migrations/0001_initial_schema.sql");
  const ledger = read("supabase/migrations/20260720190000_lmc_ledger_foundation_v1.sql");

  it("accepts only a complete or absent legacy surface and preserves both exact match revisions", () => {
    const lf = ["f9839edc5414579e9cecfb3d1b52df21", "1eb09e5cd4f9a804b9103b649592c3b3"];
    const crlf = ["ff883888f161519a3a0562ddd213692a", "27ff1091451de0d5104a8f78db348ae1"];
    const catalog = "supabase/tests/20261210090000_end_org_membership_catalog_profiles.sh";
    expect(read(".github/workflows/signup-isolated.yml")).toContain(`bash ${catalog}`);
    expect(read(catalog)).toContain("assert_work_objects_catalog");
    expect(read(catalog)).toContain("for drift in partial extra");
    for (const [direction, sql] of [migration, rollback].entries()) {
      const flat = codeOf(sql).replace(/\s+/g, " ");
      expect(flat).toContain(
        "if num_nonnulls(to_regclass('public.company_locations')::oid, " +
          "to_regprocedure('public.save_company_location_v1(text,text,text,text,text,double precision,double precision)')::oid, " +
          "to_regprocedure('public.remove_company_location_v1(uuid)')::oid) not in (0, 3) then",
      );
      const legacy = flat.split("$legacy_locations$")[1];
      expect(legacy).toContain("begin if to_regclass('public.company_locations') is not null then");
      expect(legacy).toContain("create or replace function public.save_company_location_v1(");
      expect(legacy).toContain("create or replace function public.remove_company_location_v1(");
      expect(legacy).toContain("grant execute on function public.remove_company_location_v1(uuid) to authenticated; end if;");
      expect(flat).toContain(
        `md5(pg_get_functiondef('public.can_access_match(uuid)'::regprocedure)) not in ('${lf[direction]}', '${crlf[direction]}') then raise exception`,
      );
      const match = flat.split("$match_revision$")[1];
      expect(match).toContain("v_ddl constant text := $ddl$create or replace function public.can_access_match(m uuid)");
      expect(match).toContain("v_body constant text := split_part(v_ddl, '$$', 2);");
      expect(match).toContain(`if v_before = '${lf[direction]}' then execute v_ddl; v_expected := '${lf[1 - direction]}';`);
      expect(match).toContain(
        `elsif v_before = '${crlf[direction]}' then execute replace(v_ddl, v_body, replace(v_body, chr(10), chr(13) || chr(10))); v_expected := '${crlf[1 - direction]}';`,
      );
      expect(match).toContain("is distinct from v_expected then raise exception");
    }
  });

  it("each function is main's body with the rule added to its one creator predicate, md5-guarded", () => {
    expect(migration).toContain("'e822e8b90d9613f6359de60d2fd18226'"); // save_company_location_v1
    expect(migration).toContain("'22193a55c8b574adb8a70168de315f99'"); // remove_company_location_v1
    expect(migration).toContain("'f9839edc5414579e9cecfb3d1b52df21'"); // can_access_match
    expect(migration).toContain("'e103182a9d7591fb7ff874a43232d48f'"); // company_creator_governance_ended_v1
    expect(bodyOf(migration, "save_company_location_v1")).toBe(
      bodyOf(locations, "save_company_location_v1").replace(
        "where c.profile_id = auth.uid();",
        "where c.profile_id = auth.uid()\n    and not public.company_creator_governance_ended_v1(c.id);",
      ),
    );
    expect(bodyOf(migration, "remove_company_location_v1")).toBe(
      bodyOf(locations, "remove_company_location_v1").replace(
        "and c.profile_id = auth.uid();",
        "and c.profile_id = auth.uid()\n    and not public.company_creator_governance_ended_v1(c.id);",
      ),
    );
    expect(bodyOf(migration, "can_access_match")).toBe(
      bodyOf(initial, "can_access_match").replace(
        "(w.profile_id = auth.uid() or co.profile_id = auth.uid())",
        "(w.profile_id = auth.uid()\n           or (co.profile_id = auth.uid()\n               and not public.company_creator_governance_ended_v1(co.id)))",
      ),
    );
    for (const name of CREATOR_SURFACES) {
      const body = bodyOf(migration, name);
      expect(body.split(RULE), name).toHaveLength(2);
      expect(body, name).not.toContain("owns_company");
      expect(body, name).not.toContain("company_memberships");
      expect(body, name).not.toContain(LOCK);
    }
    // Grants as on main: authenticated only.
    expect(code).toContain(
      "grant execute on function public.save_company_location_v1(text, text, text, text, text, double precision, double precision) to authenticated;",
    );
    expect(code).toContain("grant execute on function public.remove_company_location_v1(uuid) to authenticated;");
    expect(code).toContain("grant  execute on function public.can_access_match(m uuid) to authenticated;");
  });

  it("each LMC read policy keeps command, role and PERMISSIVE and only narrows its creator arm", () => {
    // Guarded on the 20260720190000 text: SELECT, authenticated, PERMISSIVE, no WITH CHECK, the only policy.
    for (const sql of [migration, rollback]) {
      expect(codeOf(sql).replace(/\s+/g, " ")).toContain(
        "))) <> 4 or (select count(*) from pg_policies p where p.schemaname = 'public' " +
          "and p.tablename in ('lmc_accounts', 'lmc_transactions', 'lmc_lots', 'lmc_lot_consumptions')) <> 4 then",
      );
    }
    expect(migration).toContain("p.cmd = 'SELECT' AND p.permissive = 'PERMISSIVE'");
    expect(migration).toContain("p.roles = '{authenticated}'::name[] AND p.with_check IS NULL");
    expect(migration).toContain("'38fa96fca70e92b3d1b749afbec007b2'");
    expect(migration).toContain("'fec847acc50dae03f55a3077460fb49c'");
    expect(migration).toContain("'f472dd87056e1471bb3d89bd44a6c101'");
    expect(migration).toContain("'6f6dec75d3ed3ed3bd719695c9a89f96'");
    expect(code).not.toMatch(/\b(create|drop) policy\b/);
    expect(code.match(/\balter policy\b/g) ?? []).toHaveLength(LMC_POLICIES.length);
    expect(code).not.toMatch(/\balter policy[^;]*\b(to|with check|rename)\b/);
    const usingOf = (sql: string, table: string, policy: string, verb: "create" | "alter") => {
      const c = codeOf(sql);
      const start = c.indexOf(`${verb} policy ${policy} on public.${table}`);
      expect(start, `${verb} ${policy}`).toBeGreaterThanOrEqual(0);
      const body = c.slice(start, c.indexOf(";", start));
      return body.slice(body.indexOf("using (")).replace(/\s+/g, " ");
    };
    const narrowed = (s: string) =>
      s.replace(
        /c\.profile_id = auth\.uid\(\)\)/,
        "c.profile_id = auth.uid() and not public.company_creator_governance_ended_v1(c.id))",
      );
    for (const [table, policy] of LMC_POLICIES) {
      const before = usingOf(ledger, table, policy, "create");
      expect(usingOf(migration, table, policy, "alter"), policy).toBe(narrowed(before));
      // The rollback restores the 20260720190000 USING text exactly.
      expect(usingOf(rollback, table, policy, "alter"), policy).toBe(before);
    }
  });

  it("the rollback restores the three functions byte for byte with their grants", () => {
    expect(bodyOf(rollback, "save_company_location_v1")).toBe(bodyOf(locations, "save_company_location_v1"));
    expect(bodyOf(rollback, "remove_company_location_v1")).toBe(bodyOf(locations, "remove_company_location_v1"));
    expect(bodyOf(rollback, "can_access_match")).toBe(bodyOf(initial, "can_access_match"));
    // The match guard has two exact preimages, checked separately above.
    for (const name of ["save_company_location_v1", "remove_company_location_v1"]) {
      expect(rollback).toMatch(new RegExp(`<> '[0-9a-f]{32}' THEN\\s+RAISE EXCEPTION '${name} is not the 20261210090000 revision`));
    }
    expect(rollback).toContain("RAISE EXCEPTION 'LMC read policies are not the 20261210090000 revision; review required'");
    const rb = codeOf(rollback);
    expect(rb).not.toContain("company_creator_governance_ended_v1(");
    expect(rb).toContain("grant  execute on function public.can_access_match(m uuid) to authenticated;");
    expect(rb).toContain("grant execute on function public.remove_company_location_v1(uuid) to authenticated;");
  });
});
