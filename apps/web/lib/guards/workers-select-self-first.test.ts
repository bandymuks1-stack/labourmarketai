import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * workers_select reads the caller's own row first (RED draft, 2026-12-02).
 * The new predicate is the old predicate with the function's own first
 * branch, owns_worker, written inline in front of it. It is the same
 * boolean on every row, and the caller's own row no longer runs the
 * relation function.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const NAME = "20261202220000_workers_select_self_first_v1";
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
  });

  it("rolls back to production's exact body", () => {
    expect(code(DOWN)).toContain(
      "alter policy workers_select on public.workers\n  using (caller_has_worker_relation_v1(id));",
    );
  });

  it("is marked for the human gate and names its rollback", () => {
    expect(UP).toMatch(/^-- @human-gate-approved$/m);
    expect(UP).toMatch(/^-- ROLLBACK: supabase\/rollbacks\/20261202220000_workers_select_self_first_v1\.down\.sql/m);
  });
});
