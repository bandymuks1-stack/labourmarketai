import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * #3604: 18 worker-lookup policies read auth.uid() once (RED, needs-human-gate).
 *
 * The migration may only wrap `auth.uid()` as `(select auth.uid())`. The proof is
 * supabase/tests/20261208160000_rls_worker_lookup_initplan_equivalence.sh, run by
 * the isolated workflow on every change of these files. This guard keeps that
 * proof wired and the two SQL files in step with each other.
 */
const REPO = join(process.cwd(), "..", "..");
const read = (p: string) => readFileSync(join(REPO, p), "utf8");
const N = "20261208160000_rls_worker_lookup_initplan";
const up = read(`supabase/migrations/${N}_v1.sql`);
const down = read(`supabase/rollbacks/${N}_v1.down.sql`);
const statements = (sql: string) =>
  [...sql.matchAll(/alter policy (\S+) on public\.(\S+?)\n[\s\S]*?;\n/g)].map((m) => m[0]);

describe("#3604 worker-lookup policies", () => {
  it("changes 18 policies and nothing but the auth.uid() wrapping", () => {
    const u = statements(up);
    const d = statements(down);
    expect(u).toHaveLength(18);
    expect(d).toHaveLength(18);
    expect(u.map((s) => s.replaceAll("(select auth.uid())", "auth.uid()"))).toEqual(d);
    expect(up).not.toMatch(/\b(drop|create|grant|revoke|security definer|insert|update|delete|execute)\b/i);
  });

  it("builds on #3575: booking_requests_select keeps its owner arm", () => {
    const booking = statements(up).find((s) => s.startsWith("alter policy booking_requests_select"));
    expect(booking).toContain(
      "(owner_id = (select auth.uid())) AND ((organization_id IS NULL) OR has_org_demand_access(organization_id))",
    );
  });

  it("refuses to run unless all 18 policies still carry production's 2026-12-08 text (drift guard)", () => {
    const names = statements(up).map((s) => s.split(" ")[2]);
    for (const [label, sql] of [
      ["migration", up],
      ["rollback", down],
    ] as const) {
      const guard = sql.slice(sql.indexOf("do $guard$"), sql.indexOf("$guard$;"));
      expect(guard, label).not.toBe("");
      expect(sql.indexOf("do $guard$"), label).toBeLessThan(sql.indexOf("alter policy"));
      // One expected (qual md5, with_check md5) pair per policy, all 18, and a hard refusal.
      const rows = [...guard.matchAll(/\('(\w+)', '(\w+)', '([0-9a-f]{32})', '([0-9a-f]{32})'\)/g)];
      expect(rows.map((r) => r[2]).sort(), label).toEqual([...names].sort());
      expect(guard, label).toContain("if expected <> 18 or matched <> 18 then");
      expect(guard, label).toMatch(/raise exception/);
    }
    // The migration compares the raw text; only the rollback may undo the wrapping before comparing.
    expect(up).not.toContain("'( SELECT auth.uid() AS uid)'");
    expect(down).toContain("replace(p.qual, '( SELECT auth.uid() AS uid)', 'auth.uid()')");
    // Both files carry the same expected production fingerprints.
    const fp = (sql: string) => [...sql.matchAll(/'([0-9a-f]{32})'/g)].map((m) => m[1]).join(",");
    expect(fp(up)).toBe(fp(down));
  });

  it("the isolated workflow runs the equivalence check on any change of these files", () => {
    const wf = read(".github/workflows/signup-isolated.yml");
    expect(wf).toContain(`bash supabase/tests/${N}_equivalence.sh`);
    // The `changes` filter runs the walk on any change under supabase/, which covers the
    // migration, its rollback and its tests (it replaced the per-file path list).
    expect(wf).toContain("grep -qE '^(apps/web/|supabase/|");
  });

  it("the check rolls everything back and compares every phase", () => {
    const sh = read(`supabase/tests/${N}_equivalence.sh`);
    expect(sh).toContain('echo "rollback;"');
    expect(sh).toMatch(/P0\.txt" "\$out\/P2\.txt"/);
    expect(sh).toMatch(/A0\.txt" "\$out\/A\$i\.txt"/);
  });
});
