import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Guard for move_team_assignment_v1 (PR #4149, RED): a team moves between
 * projects in ONE transaction, authorized by the two EXISTING WRK-6 rules
 * before any lock or write, locks in one documented order (projects FOR SHARE
 * by id, the source row FOR UPDATE, the team row FOR UPDATE, the team's
 * engagements FOR SHARE by id), moves only the previewed member
 * set, writes the two existing WRK-6 audit rows, is linked to its target and
 * its request, idempotent by request id, and reversible. Static SQL analysis: no database is touched.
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
    expect(code).toMatch(
      /public\.move_team_assignment_v1\(\s+p_source_assignment_id uuid,\s+p_target_project_id\s+uuid,\s+p_request_id\s+uuid,\s+p_expected_member_ids\s+uuid\[\]\s+\) returns jsonb/,
    );
  });

  it("is SECURITY DEFINER with a fixed search_path, like the WRK-6 functions", () => {
    expect(code).toMatch(/language plpgsql\s+security definer\s+set search_path = public/);
  });

  it("checks the end rule on the source AND the assign rule on the target before any lock or write", () => {
    const end = at(
      "public.can_manage_project(v_src.project_id)\n       or public.manages_organization(v_src.team_org_id)\n       or public.is_admin()), false)",
    );
    const assign = at(
      "(public.can_manage_project(p_target_project_id)\n          and (public.manages_organization(v_src.team_org_id) or public.is_admin()))\n       or public.is_admin()), false)",
    );
    const firstLock = at(/\bfor share\b/);
    const firstWrite = at(/\binsert into\b/);
    expect(end).toBeLessThan(firstLock);
    expect(assign).toBeLessThan(firstLock);
    // Every refusal raises before the first write, except the target
    // conflict, which aborts the transaction right after the insert.
    const raises = [...body.matchAll(/raise exception '([^']+)'/g)].map((m) => ({ word: m[1], i: m.index! }));
    for (const r of raises.filter((r) => r.word !== "already_on_target")) expect(r.i).toBeLessThan(firstWrite);
  });

  it("locks in one order: both projects FOR SHARE by id, then the source row FOR UPDATE", () => {
    expect(body).toMatch(
      /from public\.projects p\s+where p\.id in \(v_src\.project_id, p_target_project_id\)\s+order by p\.id\s+for share/,
    );
    expect(body.match(/\bfor share\b/g)).toHaveLength(2);
    expect(body.match(/\bfor update\b/g)).toHaveLength(2);
    const projects = at(/\bfor share\b/);
    const source = at(/from public\.team_assignments ta\s+where ta\.id = p_source_assignment_id\s+for update;/);
    expect(projects).toBeLessThan(source);
    // The target status is the one read by the locking statement, after any wait.
    expect(body).toMatch(/if v_lock\.id = p_target_project_id then\s+v_target_found := true;\s+v_target_status := v_lock\.status;/);
    const completed = at(/if v_target_status = 'completed' then\s+raise exception 'project_completed'/);
    expect(source).toBeLessThan(completed);
    expect(completed).toBeLessThan(at(/\binsert into\b/));
    // The lock order is documented in the header.
    expect(raw).toMatch(/LOCK ORDER/);
    expect(body).not.toMatch(/from public\.projects p where p\.id = p_target_project_id/);
  });

  it("locks the team row FOR UPDATE and the team's engagements FOR SHARE by id, after the source and before the instant", () => {
    const source = at(/from public\.team_assignments ta\s+where ta\.id = p_source_assignment_id\s+for update;/);
    const team = at(/from public\.organizations o\s+where o\.id = v_src\.team_org_id\s+for update;/);
    const members = at(
      /perform 1\s+from public\.engagement_contexts ec\s+where ec\.organization_id = v_src\.team_org_id\s+order by ec\.id\s+for share;/,
    );
    const instant = at("v_effective_at := clock_timestamp();");
    expect(source).toBeLessThan(team);
    expect(team).toBeLessThan(members);
    expect(members).toBeLessThan(instant);
    // The fresh reads come after the membership locks: the authority re-check,
    // the active-member check and the member set.
    const endRule =
      "public.can_manage_project(v_src.project_id)\n       or public.manages_organization(v_src.team_org_id)\n       or public.is_admin()), false)";
    expect(members).toBeLessThan(body.lastIndexOf(endRule));
    expect(members).toBeLessThan(at(/raise exception 'team_has_no_members'/));
    expect(members).toBeLessThan(at(/\) into v_current/));
    // The team type is checked on the locked row, not on a second read.
    expect(body.slice(team, members)).toMatch(/organization_type is distinct from 'team' then\s+raise exception 'not_a_team'/);
    expect(body.match(/from public\.organizations o\b/g)).toHaveLength(1);
    // Row locks only: no table lock, no advisory lock.
    expect(body).not.toMatch(/\block table\b/);
    expect(body).not.toMatch(/pg_advisory/);
    // The full order is in the header.
    for (const l of ["L1", "L2", "L3", "L4"]) expect(raw).toContain(`--        ${l} `);
  });

  it("every line of the header before the first statement is an SQL comment", () => {
    for (const src of [raw, readFileSync(resolve(REPO, `supabase/rollbacks/${NAME}.down.sql`), "utf8")]) {
      const lines = src.split(/\r?\n/);
      const first = lines.findIndex((l) => /^\s*(begin|create|alter|set|lock|do|drop)\b/i.test(l));
      expect(first).toBeGreaterThan(0);
      for (const l of lines.slice(0, first)) if (l.trim() !== "") expect(l, l).toMatch(/^--/);
    }
    // No stray prose line anywhere outside the function body.
    const outside = raw.slice(0, raw.indexOf("as $$")) + raw.slice(raw.indexOf("$$;"));
    for (const l of outside.split(/\r?\n/)) {
      if (l.trim() === "" || l.startsWith("--")) continue;
      expect(l, l).toMatch(/^\s*(begin;|commit;|alter |add |create |on |where |revoke |grant |\)|returns|language|security|set |as |\$\$;|p_|  p_)/);
    }
  });

  it("moves only the previewed people: the members now equal the expected set, before any write", () => {
    expect(body).toMatch(/select coalesce\(array_agg\(distinct e order by e\), '\{\}'::uuid\[\]\) into v_expected\s+from unnest\(p_expected_member_ids\) as e/);
    expect(body).toMatch(
      /select coalesce\(array_agg\(distinct ec\.profile_id order by ec\.profile_id\), '\{\}'::uuid\[\]\) into v_current\s+from public\.engagement_contexts ec\s+where ec\.organization_id = v_src\.team_org_id\s+and ec\.relationship_slug = 'employee'\s+and public\.team_member_at_v1\(v_src\.team_org_id, ec\.profile_id, v_effective_at\);/,
    );
    const changed = at(/if v_expected is distinct from v_current then\s+raise exception 'member_set_changed'/);
    expect(changed).toBeLessThan(at(/\binsert into\b/));
    // A missing or empty set is not a preview; neither is one with a NULL.
    expect(body).toMatch(/p_expected_member_ids is null or cardinality\(p_expected_member_ids\) = 0/);
    expect(body).toMatch(/or array_position\(p_expected_member_ids, null\) is not null then\s+raise exception 'move_input_required'/);
    // Nobody a member at the move's instant: no team to move, before any write.
    const empty = at(/if cardinality\(v_current\) = 0 then\s+raise exception 'team_has_no_members'/);
    expect(at(/\) into v_current/)).toBeLessThan(empty);
    expect(empty).toBeLessThan(changed);
  });

  it("one instant after all locks: clock_timestamp() for the members, assigned_at and ended_at", () => {
    const source = at(/from public\.team_assignments ta\s+where ta\.id = p_source_assignment_id\s+for update;/);
    const instant = at("v_effective_at := clock_timestamp();");
    expect(source).toBeLessThan(instant);
    expect(body.match(/v_effective_at :=/g)).toHaveLength(1);
    expect(instant).toBeLessThan(at(/\) into v_current/));
    // now() is the transaction start: it is never used in the body.
    expect(body).not.toMatch(/\bnow\(\)/);
    expect(body).toContain(
      "insert into public.team_assignments (team_org_id, project_id, assigned_by, assigned_at)\n    values (v_src.team_org_id, p_target_project_id, uid, v_effective_at)",
    );
    expect(body).toMatch(/set status = 'ended', ended_at = v_effective_at, ended_by = uid,/);
  });

  it("re-checks both authority rules after the locks, before the replay and before any write", () => {
    const endRule =
      "public.can_manage_project(v_src.project_id)\n       or public.manages_organization(v_src.team_org_id)\n       or public.is_admin()), false)";
    const assignRule =
      "(public.can_manage_project(p_target_project_id)\n          and (public.manages_organization(v_src.team_org_id) or public.is_admin()))\n       or public.is_admin()), false)";
    expect(body.split(endRule)).toHaveLength(3);
    expect(body.split(assignRule)).toHaveLength(3);
    const source = at(/from public\.team_assignments ta\s+where ta\.id = p_source_assignment_id\s+for update;/);
    const endAgain = body.lastIndexOf(endRule);
    const assignAgain = body.lastIndexOf(assignRule);
    const replay = at("if v_src.move_request_id is not distinct from p_request_id then");
    expect(source).toBeLessThan(endAgain);
    expect(source).toBeLessThan(assignAgain);
    expect(endAgain).toBeLessThan(replay);
    expect(assignAgain).toBeLessThan(replay);
    expect(assignAgain).toBeLessThan(at(/\binsert into\b/));
    // Both refusals of the re-check are 42501, like the first check.
    for (const i of [endAgain, assignAgain]) {
      expect(body.slice(i, i + 400)).toMatch(/raise exception 'not authorized to move this team assignment' using errcode = '42501'/);
    }
  });

  it("writes the target row, its audit row, the source end linked to it and the request, its audit row", () => {
    expect(body.match(/\binsert into public\.team_assignments\b/g)).toHaveLength(1);
    expect(body.match(/\binsert into public\.audit_logs\b/g)).toHaveLength(2);
    expect(body.match(/\bupdate public\.team_assignments\b/g)).toHaveLength(1);
    expect(body).not.toMatch(/\bdelete\b|\bexecute\b/);
    const insert = at("insert into public.team_assignments (team_org_id, project_id, assigned_by, assigned_at)");
    const assigned = at("'team_assigned_v1'");
    const update = at("update public.team_assignments");
    const ended = at("'team_assignment_ended_v1'");
    expect(insert).toBeLessThan(assigned);
    expect(assigned).toBeLessThan(update);
    expect(update).toBeLessThan(ended);
    expect(body.slice(update)).toMatch(
      /end_reason = 'moved', replaced_by_id = v_id,\s+move_request_id = p_request_id\s+where id = v_src\.id;/,
    );
    expect(body.slice(insert, update)).toMatch(/do nothing\s+returning id into v_id;\s+if v_id is null then\s+raise exception 'already_on_target'/);
  });

  it("its audit rows carry the same action, entity and payload fields as assign/end (20261003150600)", () => {
    const wrk6 = strip(
      readFileSync(resolve(REPO, "supabase/migrations/20261003150600_brigade_work_assignment_v1.sql"), "utf8").toLowerCase(),
    );
    // The existing writes these mirror.
    expect(wrk6).toContain("values (uid, 'team_assigned_v1', 'team_assignments', v_id,");
    expect(wrk6).toMatch(/jsonb_build_object\('team_org_id', p_team_org_id, 'project_id', p_project_id,\s+'work_object_id', p_work_object_id, 'task_id', p_task_id\)\);/);
    expect(wrk6).toContain("values (uid, 'team_assignment_ended_v1', 'team_assignments', a.id,");
    expect(wrk6).toMatch(/jsonb_build_object\('project_id', a\.project_id, 'team_org_id', a\.team_org_id\)\);/);
    // The move's two.
    expect(body).toMatch(
      /insert into public\.audit_logs \(actor_id, action, entity, entity_id, payload\)\s+values \(uid, 'team_assigned_v1', 'team_assignments', v_id,\s+jsonb_build_object\('team_org_id', v_src\.team_org_id, 'project_id', p_target_project_id,\s+'work_object_id', null::uuid, 'task_id', null::uuid\)\);/,
    );
    expect(body).toMatch(
      /insert into public\.audit_logs \(actor_id, action, entity, entity_id, payload\)\s+values \(uid, 'team_assignment_ended_v1', 'team_assignments', v_src\.id,\s+jsonb_build_object\('project_id', v_src\.project_id, 'team_org_id', v_src\.team_org_id\)\);/,
    );
  });

  it("a replay returns the recorded result with no write; another target or a reused id is refused", () => {
    const replay = at("if v_src.move_request_id is not distinct from p_request_id then");
    const replayEnd = body.indexOf("end if;\n\n", replay);
    const block = body.slice(replay, replayEnd);
    expect(block).toMatch(/'outcome', 'replayed'/);
    expect(block).toMatch(/raise exception 'request_reused'/);
    expect(block).not.toMatch(/\binsert\b|\bupdate\b|audit_logs/);
    // The replay answers before the member check and before every write.
    expect(replay).toBeLessThan(at("member_set_changed"));
    expect(replay).toBeLessThan(at(/\binsert into\b/));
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
      "revoke all on function public.move_team_assignment_v1(uuid, uuid, uuid, uuid[]) from public, anon;",
      "grant execute on function public.move_team_assignment_v1(uuid, uuid, uuid, uuid[]) to authenticated;",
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
      "drop function if exists public.move_team_assignment_v1(uuid, uuid, uuid, uuid[]);",
      "drop index if exists public.team_assignments_move_request_v1;",
      "drop column if exists move_request_id;",
    ]);
    expect(strip(down).indexOf("drop function")).toBeGreaterThan(refuse);
  });
});
