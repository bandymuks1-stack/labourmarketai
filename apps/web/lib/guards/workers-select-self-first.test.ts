import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * workers_select reads the caller's own row first (RED draft, 2026-12-02,
 * re-dated 2026-12-08 to 20261208170000).
 * The new predicate is the old predicate with the function's own first
 * branch, owns_worker, written inline in front of it. It is the same
 * boolean on every row, and the caller's own row no longer runs the
 * relation function.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const NAME = "20261208170000_workers_select_self_first_v1";
const UP = readFileSync(join(ROOT, "supabase", "migrations", `${NAME}.sql`), "utf8");
const DOWN = readFileSync(join(ROOT, "supabase", "rollbacks", `${NAME}.down.sql`), "utf8");
const code = (s: string) => s.replace(/--[^\n]*/g, "");

describe("workers_select own row first", () => {
  it("alters exactly one policy, on one table, with the own-row branch first", () => {
    const body = code(UP);
    expect(body.match(/alter policy/gi) ?? []).toHaveLength(1);
    expect(body).toContain(
      "alter policy workers_select on public.workers\n  using (((profile_id = (select auth.uid())) OR caller_has_worker_relation_v1(id)));",
    );
    expect(body).not.toMatch(/\bwith check\b|\bto\s+(anon|public)\b|\bgrant\b|\brevoke\b|security definer/i);
  });

  it("refuses to run over any body but production's current one", () => {
    expect(UP).toMatch(/qual = 'caller_has_worker_relation_v1\(id\)'/);
    expect(UP).toMatch(/raise exception/);
    expect(UP).toMatch(/permissive = 'PERMISSIVE' and roles = '\{public\}'::name\[\]/);
    expect(UP).toMatch(/with_check is null/);
  });

  it("the rollback refuses any body but the forward one or production's", () => {
    const body = code(DOWN);
    expect(body).toMatch(/raise exception/);
    expect(body).toContain("'((profile_id = ( SELECT auth.uid() AS uid)) OR caller_has_worker_relation_v1(id))'");
    expect(body).toContain("'caller_has_worker_relation_v1(id)'");
    expect(body.match(/alter policy/gi) ?? []).toHaveLength(1);
  });

  it("ships a real isolated-DB equivalence proof over the verbatim files", () => {
    const proof = readFileSync(join(ROOT, "scripts", "db-proof", "workers-select-self-first.sh"), "utf8");
    expect(proof).toContain(`supabase/migrations/$NAME.sql`);
    expect(proof).toContain(`supabase/rollbacks/$NAME.down.sql`);
    expect(proof).toContain(`NAME=${NAME}`);
    for (const phase of ["AFTER", "ROLLBACK", "RE-APPLY"]) {
      expect(proof).toContain(`${phase}: identical visible rows for every role`);
    }
    expect(proof).toMatch(/refusing non-local host/);
  });

  it("rolls back to production's exact body", () => {
    expect(code(DOWN)).toContain(
      "alter policy workers_select on public.workers\n  using (caller_has_worker_relation_v1(id));",
    );
  });

  it("is marked for the human gate and names its rollback", () => {
    expect(UP).toMatch(/^-- @human-gate-approved$/m);
    expect(UP).toMatch(/^-- ROLLBACK: supabase\/rollbacks\/20261208170000_workers_select_self_first_v1\.down\.sql/m);
  });
});
