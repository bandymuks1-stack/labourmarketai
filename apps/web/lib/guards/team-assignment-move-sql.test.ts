import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Guard for move_team_assignment_v1 (PR #4149, RED): a team moves between
 * projects in ONE transaction, authorized by the two EXISTING WRK-6 rules
 * before any write, linked to its target and its request, idempotent by
 * request id, and reversible. Static SQL analysis: no database is touched.
 */

const REPO = resolve(__dirname, "..", "..", "..", "..");
const NAME = "20261220194912_team_assignment_move_between_projects";
const raw = readFileSync(resolve(REPO, `supabase/migrations/${NAME}.sql`), "utf8");
const down = readFileSync(resolve(REPO, `supabase/rollbacks/${NAME}.down.sql`), "utf8").toLowerCase();
const strip = (s: string) =>
  s
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
const code = strip(raw.toLowerCase());

const body = (() => {
  const at = code.indexOf("create or replace function public.move_team_assignment_v1(");
  expect(at).toBeGreaterThan(-1);
  const open = code.indexOf("as $$", at);
  const close = code.indexOf("$$;", open + 5);
  return code.slice(open + 5, close);
})();

const at = (needle: string | RegExp) => {
  const i = typeof needle === "string" ? body.indexOf(needle) : body.search(needle);
  expect(i, String(needle)).toBeGreaterThan(-1);
  return i;
};

describe("move_team_assignment_v1", () => {
  it("is one migration in one transaction with the RED acknowledgement", () => {
    expect(raw.startsWith("-- @human-gate-approved")).toBe(true);
    expect(code.trim().startsWith("begin;")).toBe(true);
    expect(code.trim().endsWith("commit;")).toBe(true);
    expect(code.match(/create or replace function/g)).toHaveLength(1);
  });

  it("is SECURITY DEFINER with a fixed search_path, like the WRK-6 functions", () => {
    expect(code).toMatch(/language plpgsql\s+security definer\s+set search_path = public/);
  });

  it("locks the source row before anything else", () => {
    const lock = at(/from public\.team_assignments ta\s+where ta\.id = p_source_assignment_id\s+for update;/);
    expect(lock).toBeLessThan(at("can_manage_project"));
  });

  it("checks the end rule on the source AND the assign rule on the target before any write", () => {
    const end = at(
      "public.can_manage_project(v_src.project_id)\n       or public.manages_organization(v_src.team_org_id)\n       or public.is_admin()), false)",
    );
    const assign = at(
      "(public.can_manage_project(p_target_project_id)\n          and (public.manages_organization(v_src.team_org_id) or public.is_admin()))\n       or public.is_admin()), false)",
    );
    const firstWrite = Math.min(at(/\binsert into\b/), at(/\bupdate public\.team_assignments\b/));
    expect(end).toBeLessThan(firstWrite);
    expect(assign).toBeLessThan(firstWrite);
    // Every refusal raises before the writes, except the target conflict,
    // which aborts the transaction before the second write.
    const raises = [...body.matchAll(/raise exception '([^']+)'/g)].map((m) => ({ word: m[1], i: m.index! }));
    for (const r of raises.filter((r) => r.word !== "already_on_target")) expect(r.i).toBeLessThan(firstWrite);
  });

  it("writes exactly two rows: the target insert, then the source end linked to it and the request", () => {
    expect(body.match(/\binsert into\b/g)).toHaveLength(1);
    expect(body.match(/\bupdate public\.team_assignments\b/g)).toHaveLength(1);
    expect(body.match(/\bfor update\b/g)).toHaveLength(1);
    expect(body).not.toMatch(/\bdelete\b|\bexecute\b|audit_logs/);
    const insert = at("insert into public.team_assignments (team_org_id, project_id, assigned_by)");
    const update = at("update public.team_assignments");
    expect(insert).toBeLessThan(update);
    expect(body.slice(update)).toMatch(
      /end_reason = 'moved', replaced_by_id = v_id,\s+move_request_id = p_request_id\s+where id = v_src\.id;/,
    );
    expect(body.slice(insert, update)).toMatch(/do nothing\s+returning id into v_id;\s+if v_id is null then\s+raise exception 'already_on_target'/);
  });

  it("a replay returns the recorded result with no write; another target or a reused id is refused", () => {
    const replay = at("if v_src.move_request_id is not distinct from p_request_id then");
    const replayEnd = body.indexOf("end if;\n\n", replay);
    const block = body.slice(replay, replayEnd);
    expect(block).toMatch(/'outcome', 'replayed'/);
    expect(block).toMatch(/raise exception 'request_reused'/);
    expect(block).not.toMatch(/\binsert\b|\bupdate\b/);
    expect(body).toMatch(/where ta\.move_request_id = p_request_id\s+\) then\s+raise exception 'request_reused'/);
    // An ended source is refused (never resurrected).
    expect(body).toMatch(/if v_src\.ended_at is not null then\s+raise exception 'source_not_active'/);
  });

  it("adds one nullable column with a unique index on the request id", () => {
    expect(code).toMatch(/alter table public\.team_assignments\s+add column if not exists move_request_id uuid;/);
    expect(code).toMatch(
      /create unique index if not exists team_assignments_move_request_v1\s+on public\.team_assignments \(move_request_id\)\s+where move_request_id is not null;/,
    );
  });

  it("changes no RLS policy and widens no grant", () => {
    expect(code).not.toMatch(/\bpolicy\b|row level security|\bto anon\b|\bto public\b/);
    const grants = [...code.matchAll(/\b(grant|revoke)\b[^;]*;/g)].map((m) => m[0].replace(/\s+/g, " "));
    expect(grants).toEqual([
      "revoke all on function public.move_team_assignment_v1(uuid, uuid, uuid) from public, anon;",
      "grant execute on function public.move_team_assignment_v1(uuid, uuid, uuid) to authenticated;",
    ]);
    expect(code).not.toMatch(/\bdrop\b|\btruncate\b|alter column|alter function/);
  });

  it("ships a rollback that refuses with moves recorded, then drops only what it added", () => {
    expect(raw).toMatch(/^-- ROLLBACK \(down\)/m);
    const refuse = strip(down).indexOf("if n > 0 then");
    expect(down).toMatch(/select count\(\*\) into n from public\.team_assignments where move_request_id is not null;/);
    expect(refuse).toBeGreaterThan(-1);
    const drops = [...strip(down).matchAll(/\bdrop\b[^;]*;/g)].map((m) => m[0]);
    expect(drops).toEqual([
      "drop function if exists public.move_team_assignment_v1(uuid, uuid, uuid);",
      "drop index if exists public.team_assignments_move_request_v1;",
      "drop column if exists move_request_id;",
    ]);
    expect(strip(down).indexOf("drop function")).toBeGreaterThan(refuse);
  });
});
