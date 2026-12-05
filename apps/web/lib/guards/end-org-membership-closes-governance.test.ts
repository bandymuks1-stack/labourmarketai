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

/** The function body between the first `as $$` and `end $$;`. */
function bodyOf(sql: string): string {
  const c = codeOf(sql);
  const start = c.indexOf("create or replace function public.end_org_membership_v1");
  expect(start).toBeGreaterThanOrEqual(0);
  return c.slice(start, c.indexOf("end $$;", start) + "end $$;".length);
}

describe("20261205090000 — the engagement door closes the governance membership", () => {
  it("replaces exactly end_org_membership_v1, md5-guarded against the production body", () => {
    expect(code.match(/create or replace function/g) ?? []).toHaveLength(1);
    expect(code).toContain("create or replace function public.end_org_membership_v1(");
    expect(migration).toContain(
      "md5(pg_get_functiondef('public.end_org_membership_v1(uuid,text)'::regprocedure)) <> 'b2610f7d932b9c6d2d8fb5dab4aa0243'",
    );
    expect(migration).toContain("'fdb727908aa594d027d27d138d69f234'"); // manages_organization
    expect(migration).toContain("'cbcd3d89e6e8cc50b955b14ab49872dd'"); // protect_last_owner
    expect(code.match(/security definer/g) ?? []).toHaveLength(1);
    expect(code).toContain("set search_path = public");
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

  it("locks in the membership commands' order: membership, organization, engagements", () => {
    const body = bodyOf(migration);
    const m = body.indexOf("from public.company_memberships m\n      where m.organization_id = v_org\n        and m.profile_id = v_profile\n        and m.status in ('invited', 'active')\n        for update");
    const o = body.indexOf("from public.organizations o where o.id = v_org\n       for update");
    const e = body.indexOf("order by ec.id\n        for update");
    expect(m).toBeGreaterThan(0);
    expect(o).toBeGreaterThan(m);
    expect(e).toBeGreaterThan(o);
  });

  it("refuses the last owner membership before writing and inside the subtransaction", () => {
    const body = bodyOf(migration);
    expect(body).toMatch(/m\.role = 'owner'\)\s+and not exists \(/);
    expect(body).toContain("exception when check_violation then");
    expect(body).toContain("if sqlerrm = 'last_owner_membership' then");
  });

  it("the rollback restores the exact 20260802160000 body, guarded on the new md5", () => {
    const original = read("supabase/migrations/20260802160000_org_membership_revocation_v1.sql");
    expect(bodyOf(rollback)).toBe(bodyOf(original));
    expect(rollback).toMatch(/<> '[0-9a-f]{32}' THEN\s+RAISE EXCEPTION 'end_org_membership_v1 is not the 20261205090000 revision/);
  });

  it("the regression test runs in the isolated CI job", () => {
    const wf = read(".github/workflows/signup-isolated.yml");
    expect(wf).toContain(
      "supabase/tests/20261205090000_end_org_membership_closes_governance_membership_regression.sql",
    );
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
        if (/update\s+(?:public\.)?engagement_contexts\b[^;]*?\bstatus\s*=\s*'ended'/is.test(body)) {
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
