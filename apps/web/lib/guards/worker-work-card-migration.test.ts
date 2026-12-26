import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Migration guard for the worker work-card RPCs (slice work-card-state-aware-v1,
 * migration 20260608120000). Pins that the write path is additive, reversible,
 * owner-scoped, and never grants the user write access to system fields.
 */

// lib/guards → lib → apps/web → apps → repo root (4 levels up).
const repo = join(__dirname, "..", "..", "..", "..");
const sql = readFileSync(
  join(repo, "supabase", "migrations", "20260608120000_worker_work_card.sql"),
  "utf8",
);
const hardenSql = readFileSync(
  join(
    repo,
    "supabase",
    "migrations",
    "20260608140000_worker_work_card_execute_hardening.sql",
  ),
  "utf8",
);

// Mirror migration-safety.mjs: risk patterns are judged on EXECUTABLE SQL only,
// so a commented `-- drop ...` inside the ROLLBACK block is not a real drop.
const code = sql
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/--[^\n]*/g, " ");
const hardenCode = hardenSql.replace(/--[^\n]*/g, " ");

describe("work-card migration is additive + reversible", () => {
  it("adds the confirmation column with IF NOT EXISTS (additive)", () => {
    expect(sql).toMatch(
      /add column if not exists work_card_confirmed_at timestamptz/i,
    );
  });
  it("performs no destructive op in executable SQL (drops live only in the rollback comment)", () => {
    expect(code).not.toMatch(/drop\s+table/i);
    expect(code).not.toMatch(/drop\s+column/i);
    expect(code).not.toMatch(/truncate/i);
    expect(code).not.toMatch(/delete\s+from/i);
  });
  it("ships a documented rollback path", () => {
    expect(sql).toMatch(/ROLLBACK \(reversible\)/);
    expect(sql).toMatch(/drop function if exists public\.confirm_worker_card/i);
    expect(sql).toMatch(/drop function if exists public\.save_worker_card/i);
  });
});

describe("writes are owner-scoped + SECURITY DEFINER, never system fields", () => {
  it("both RPCs are SECURITY DEFINER with a fixed search_path", () => {
    // Count the actual SQL clauses (line-anchored), not the prose in the header.
    const definers = sql.match(/^\s*security definer\s*$/gim) ?? [];
    expect(definers.length).toBe(2);
    expect((sql.match(/^\s*set search_path = public\s*$/gim) ?? []).length).toBe(2);
  });
  it("every write is scoped WHERE profile_id = auth.uid()", () => {
    // No update may target another user's row.
    const updates = sql.match(/update public\.workers[\s\S]*?where[^;]*/gi) ?? [];
    expect(updates.length).toBeGreaterThanOrEqual(2);
    for (const u of updates) {
      expect(u).toMatch(/where\s+profile_id\s*=\s*uid/i);
    }
  });
  it("never writes the system trust / completeness fields (no fake score)", () => {
    expect(sql).not.toMatch(/trust_score\s*=/i);
    expect(sql).not.toMatch(/profile_completeness\s*=/i);
  });
  it("does not grant blanket UPDATE on public.workers (RPC-only writes)", () => {
    expect(sql).not.toMatch(/grant[^;]*update[^;]*on\s+public\.workers/i);
  });
  it("validates availability against the allowed set", () => {
    expect(sql).toMatch(/not in \('available','busy','unavailable'\)/i);
  });
  it("grants execute on both RPCs to authenticated", () => {
    expect(sql).toMatch(
      /grant execute on function public\.save_worker_card[\s\S]*to authenticated/i,
    );
    expect(sql).toMatch(
      /grant execute on function public\.confirm_worker_card\(\) to authenticated/i,
    );
  });
});

describe("execute-hardening migration is hardening-only + reversible", () => {
  it("revokes PUBLIC and anon EXECUTE on both RPCs", () => {
    for (const fn of ["save_worker_card", "confirm_worker_card"]) {
      expect(hardenCode).toMatch(
        new RegExp(`revoke execute on function public\\.${fn}[\\s\\S]*?from public`, "i"),
      );
      expect(hardenCode).toMatch(
        new RegExp(`revoke execute on function public\\.${fn}[\\s\\S]*?from anon`, "i"),
      );
    }
  });
  it("keeps the authenticated grant (re-affirmed)", () => {
    expect(hardenCode).toMatch(/grant execute[\s\S]*?save_worker_card[\s\S]*?to authenticated/i);
    expect(hardenCode).toMatch(/grant execute[\s\S]*?confirm_worker_card\(\) to authenticated/i);
  });
  it("changes no RPC body / schema / data (hardening-only) + is reversible", () => {
    expect(hardenCode).not.toMatch(/create or replace function|alter table|drop |update |delete |insert /i);
    expect(hardenSql).toMatch(/ROLLBACK \(reversible\)/);
  });
  it("grants only to authenticated, never anon/public", () => {
    expect(hardenCode).not.toMatch(/grant[\s\S]{0,120}?to\s+(anon|public)\b/i);
  });
});

describe("the latest save_worker_card keeps what its predecessors added", () => {
  const dir = join(repo, "supabase", "migrations");
  const DEFINES = /create or replace function public\.save_worker_card\(/;
  const latest = readdirSync(dir)
    .filter((f) => f.endsWith(".sql") && DEFINES.test(readFileSync(join(dir, f), "utf8")))
    .sort()
    .at(-1)!;
  const text = readFileSync(join(dir, latest), "utf8").replace(/--[^\n]*/g, " ");
  const body = text.slice(text.search(DEFINES)).match(/as \$\$([\s\S]*?)\$\$;/)![1];

  it("a monthly figure still replaces a stored hourly or daily rate (20261222160000)", () => {
    for (const column of ["pay_rate_min", "pay_rate_max", "pay_rate_unit"]) {
      expect(body, latest).toMatch(new RegExp(`${column}\\s+= case when monthly then null else ${column} end`));
    }
  });
  it("signed-in people only: the re-created function takes back every default grant", () => {
    expect(text).toMatch(/revoke all on function public\.save_worker_card\([^)]*\)\s+from public, anon, service_role;/);
    expect(text).toMatch(/grant execute on function public\.save_worker_card\([^)]*\)\s+to authenticated;/);
  });
  it("a changed row is refused with PT409, never 40001, which PostgREST before 16 repeats without end", () => {
    expect(body).toContain("raise exception 'Work card changed' using errcode = 'PT409'");
    expect(body).not.toContain("40001");
  });
  it("replaces only the body it was written against", () => {
    expect(text).toMatch(/v_md5 is distinct from '[0-9a-f]{32}'/);
  });
});
