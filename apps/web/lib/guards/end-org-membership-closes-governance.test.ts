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
 * (20261205090000_end_org_membership_closes_governance_membership_v1) and the
 * list of database functions that END an engagement, so a new door that ends a
 * governance engagement without closing the membership cannot land unnoticed.
 * Behaviour is proven by
 * supabase/tests/20261205090000_end_org_membership_closes_governance_membership_regression.sql
 * (signup-isolated CI job, full migration replay).
 */

const REPO = resolve(__dirname, "..", "..", "..", "..");
const MIGRATIONS = resolve(REPO, "supabase", "migrations");
const NAME = "20261205090000_end_org_membership_closes_governance_membership_v1";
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

/** One function's definition, from `create or replace function public.<name>` to `end $$;`. */
function bodyOf(sql: string, name = "end_org_membership_v1"): string {
  const c = codeOf(sql);
  const start = c.indexOf(`create or replace function public.${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  return c.slice(start, c.indexOf("end $$;", start) + "end $$;".length);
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
] as const;
const LOCK = "pg_advisory_xact_lock(hashtextextended('org_governance:' ||";

describe("20261205090000 — the engagement door closes the governance membership", () => {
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
    expect(end).toMatch(/for v_pass in 1\.\.2 loop\s+if v_pass = 2 then\s+perform pg_advisory_xact_lock/);
    expect(end.indexOf("if public.is_admin() then", end.indexOf(LOCK))).toBeGreaterThan(end.indexOf(LOCK));
  });

  it("membership_accept_v1 answers 'accepted' and audits only when its update changed the row", () => {
    const body = bodyOf(migration, "membership_accept_v1");
    expect(body).toMatch(/get diagnostics v_rows = row_count;\s+if v_rows = 0 then[\s\S]*?return 'not_invited';\s+end if;\s+insert into public\.audit_logs/);
  });

  it("a repeat on an ended engagement heals only the membership that engagement left behind", () => {
    const body = bodyOf(migration);
    expect(body).toMatch(/when 'owner'\s+then array\['owner'\]/);
    expect(body).toMatch(/when 'manager' then array\['manager', 'admin'\]/);
    expect(body).toMatch(/else\s+array\['external_manager'\]/);
    expect(body).toContain("and a.action = 'end_org_membership';");
    expect(body.match(/greatest\(m\.created_at, m\.updated_at, m\.accepted_at\) <= v_since/g) ?? []).toHaveLength(2);
    expect(body.match(/m\.role = any \(v_roles\)/g) ?? []).toHaveLength(2);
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
    // Only when no other live governance engagement remains.
    expect(body).toMatch(
      /v_close := not exists \([\s\S]*ec\.id <> p_engagement_id[\s\S]*ec\.status in \('active', 'paused'\)[\s\S]*ec\.relationship_slug in \('owner', 'manager', 'external_manager'\)\)/,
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
    expect(body).toMatch(/and m\.role = 'owner'\s+and m\.role = any \(v_roles\)[^;]*?<= v_since\)\s+and not exists \(/);
    expect(body).toContain("exception when check_violation then");
    expect(body).toContain("if sqlerrm = 'last_owner_membership' then");
  });

  it("the rollback restores every replaced function, guarded on the new md5s", () => {
    const original = read("supabase/migrations/20260802160000_org_membership_revocation_v1.sql");
    expect(bodyOf(rollback)).toBe(bodyOf(original));
    const rb = codeOf(rollback);
    expect(rb.match(/create or replace function/g) ?? []).toHaveLength(REPLACED.length);
    for (const name of REPLACED) {
      expect(rb).toContain(`create or replace function public.${name}(`);
      expect(rollback).toMatch(new RegExp(`<> '[0-9a-f]{32}' THEN\\s+RAISE EXCEPTION '${name} is not the 20261205090000 revision`));
    }
    // The restored bodies take no governance lock: they are the production revisions.
    expect(rb).not.toContain("org_governance:");
    expect(rb).not.toMatch(/\bdelete\s+from\b/);
  });

  it("the regression test and the concurrency test run in the isolated CI job", () => {
    const wf = read(".github/workflows/signup-isolated.yml");
    expect(wf).toContain(
      "supabase/tests/20261205090000_end_org_membership_closes_governance_membership_regression.sql",
    );
    expect(wf).toContain("bash supabase/tests/20261205090000_end_org_membership_governance_race.sh");
    const race = read("supabase/tests/20261205090000_end_org_membership_governance_race.sh");
    for (const c of ["G1", "G2", "G3", "G4", "A1", "A2", "L1", "L2", "L3", "L4", "C1", "C2", "C3"]) {
      expect(race).toContain(`race ${c} `);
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
  end_org_membership_v1: "governance-aware: closes the governance membership (20261205090000)",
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
