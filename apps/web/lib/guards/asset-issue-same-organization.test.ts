import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { activeLocales } from "@/lib/i18n/config";

/**
 * FN-3.26 — an asset is issued only inside its own organization.
 *
 * THE GAP THIS PINS. `issue_asset_v1` and `transfer_asset_assignment_v1`
 * (20260914120000) decided authority with `caller_manages_asset(asset)` and
 * then inserted the given project id and worker id unchecked. The columns are
 * plain foreign keys, so a manager of organization A could issue or transfer
 * A's asset to ANY existing project or worker id, including another
 * organization's; that worker then read the asset (policy `assets_select`
 * admits the holder) and could acknowledge it.
 *
 * THE ONE RELATION THAT CROSSES. A team (brigade) is an organization of its
 * own, and its work happens on another organization's project through an
 * ACTIVE `team_assignments` row. The team's own tool may be issued to that
 * project. Nothing else crosses: a project of another organization with no
 * active assignment of the asset's organization is refused, whoever asks.
 *
 * WHAT THIS FILE IS. Static source pins, this repository's convention for
 * migration guards: the same-organization tests stand before the first write
 * in both functions, the worker rule is the EXISTING planning predicate and
 * not a second copy, everything the previous bodies did is still there, and
 * the reverse restores those bodies exactly. It is not runtime proof.
 */

const repoRoot = join(__dirname, "..", "..", "..", "..");
const webRoot = join(__dirname, "..", "..");
const NAME = "20261219125000_asset_issue_same_organization_v1";
const MIGRATION = `supabase/migrations/${NAME}.sql`;
const ROLLBACK = `supabase/rollbacks/${NAME}.down.sql`;
const PREVIOUS = "supabase/migrations/20260914120000_asset_single_open_assignment_v1.sql";

const migration = readFileSync(join(repoRoot, MIGRATION), "utf8").replace(/\r/g, "");
const rollback = readFileSync(join(repoRoot, ROLLBACK), "utf8").replace(/\r/g, "");
const previous = readFileSync(join(repoRoot, PREVIOUS), "utf8").replace(/\r/g, "");
const read = (rel: string) => readFileSync(join(webRoot, rel), "utf8");

const FUNCTIONS = ["issue_asset_v1", "transfer_asset_assignment_v1"] as const;
const PARAMS = {
  issue_asset_v1: { asset: "p_asset_id", project: "p_project_id", worker: "p_worker_id" },
  transfer_asset_assignment_v1: { asset: "v_asset", project: "p_new_project_id", worker: "p_new_worker_id" },
} as const;

/** Executable SQL only — a rule the file merely TALKS about is not a rule. */
function code(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

/** One `create or replace function public.<name>` — header and body, no comments. */
function bodyOf(sql: string, name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  expect(start, `${name} is not defined in this file`).toBeGreaterThanOrEqual(0);
  const from = sql.slice(start);
  const end = from.indexOf("end; $$;");
  expect(end, `${name} has no terminated body`).toBeGreaterThan(0);
  return code(from.slice(0, end));
}

const flat = (sql: string) => sql.replace(/\s+/g, " ").trim();

describe("both functions test the target before anything is written", () => {
  for (const fn of FUNCTIONS) {
    const p = PARAMS[fn];

    it(`${fn} reads the organization that owns the asset`, () => {
      expect(flat(bodyOf(migration, fn))).toContain(
        `select organization_id into v_org from public.assets where id = ${p.asset};`,
      );
    });

    it(`${fn} accepts a project only through the asset's organization`, () => {
      // The WHOLE predicate, so no fourth way in can be added quietly:
      //   1. the project is the organization's;
      //   2. a project row with no organization link yet, matched through the
      //      organization's legacy company;
      //   3. the organization is a team with an ACTIVE assignment on it.
      expect(flat(bodyOf(migration, fn))).toContain(
        `if ${p.project} is not null and not exists ( ` +
          `select 1 from public.projects p where p.id = ${p.project} ` +
          "and (p.organization_id = v_org " +
          "or (p.organization_id is null and exists ( " +
          "select 1 from public.organizations o where o.id = v_org and o.legacy_company_id = p.company_id)) " +
          "or exists ( " +
          "select 1 from public.team_assignments ta " +
          "where ta.project_id = p.id and ta.team_org_id = v_org and ta.ended_at is null)) " +
          ") then " +
          "raise exception 'invalid target: the project is outside the organization that owns this asset, and that organization is not a team assigned to it';",
      );
    });

    it(`${fn} refuses another organization's project that has no active team assignment`, () => {
      const body = flat(bodyOf(migration, fn));
      const from = body.indexOf(`if ${p.project} is not null and not exists (`);
      const predicate = body.slice(from, body.indexOf("raise exception 'invalid target: the project", from));
      expect(from).toBeGreaterThan(0);
      // The team arm is bound to THIS project, to the asset's organization as
      // the team, and to a row that has not ended. An ended assignment, a
      // team of another organization or an assignment on another project
      // opens nothing.
      const team = predicate.slice(predicate.indexOf("from public.team_assignments ta"));
      expect(team).toContain("ta.project_id = p.id");
      expect(team).toContain("ta.team_org_id = v_org");
      expect(team).toContain("ta.ended_at is null");
      // Every arm is keyed to the asset's organization…
      expect((predicate.match(/v_org/g) ?? []).length).toBe(3);
      expect((predicate.match(/\bor\b/g) ?? []).length).toBe(2);
      // …and none to the caller: managing the other organization, managing
      // the project or being assigned to it does not make the project a target.
      expect(predicate).not.toMatch(
        /auth\.uid|manages_organization|can_manage_project|is_assigned_to_project|owns_company|is_admin/,
      );
    });

    it(`${fn} refuses a worker who is not a person of the asset's organization`, () => {
      const body = flat(bodyOf(migration, fn));
      // Fail-closed: only a PROVEN true lets the worker through.
      expect(body).toContain(
        `if ${p.worker} is not null and not coalesce(public.work_plan_worker_in_scope_v1(v_org, ${p.worker}), false) then`,
      );
      expect(body).toContain(
        "raise exception 'invalid target: the worker is outside the organization that owns this asset';",
      );
    });

    it(`${fn} runs both tests under the asset lock and before the first write`, () => {
      const body = bodyOf(migration, fn);
      const lock = body.indexOf("for update");
      const org = body.indexOf("select organization_id into v_org");
      const project = body.indexOf("from public.projects p");
      const worker = body.indexOf("public.work_plan_worker_in_scope_v1(");
      const insert = body.indexOf("insert into public.asset_assignments");
      const firstUpdate = body.search(/\bupdate public\./);
      expect(lock).toBeGreaterThan(0);
      expect(org).toBeGreaterThan(lock);
      expect(project).toBeGreaterThan(org);
      expect(worker).toBeGreaterThan(project);
      expect(insert).toBeGreaterThan(worker);
      // Transfer closes the outgoing assignment with an UPDATE before it
      // inserts; that write, too, must come after the refusal.
      expect(firstUpdate).toBeGreaterThan(worker);
    });
  }

  it("the organization is the ASSET's, never one the caller names", () => {
    for (const fn of FUNCTIONS) {
      const body = bodyOf(migration, fn);
      expect(body).not.toMatch(/p_organization_id/);
      expect((body.match(/into v_org/g) ?? []).length).toBe(1);
    }
  });
});

describe("the worker rule is the existing predicate, not a second copy", () => {
  it("this migration does not define or grant the predicate", () => {
    const c = code(migration);
    expect(c).not.toMatch(/create (or replace )?function public\.work_plan_worker_in_scope_v1/i);
    expect(c).not.toMatch(/on function public\.work_plan_worker_in_scope_v1/i);
    // None of the relationship tables the predicate reads is re-read here.
    expect(c).not.toMatch(/company_worker_engagements|company_memberships|agency_workers|engagement_contexts/);
    expect(c).not.toMatch(/from public\.company_workers/);
  });

  it("the predicate's latest definition still names every way a person belongs to an organization", () => {
    const dir = join(repoRoot, "supabase", "migrations");
    const defining = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) =>
        code(readFileSync(join(dir, f), "utf8")).includes(
          "create or replace function public.work_plan_worker_in_scope_v1(",
        ),
      );
    const latest = defining[defining.length - 1];
    expect(latest, "the predicate must be defined before this migration").toBeTruthy();
    expect(latest < `${NAME}.sql`).toBe(true);
    const body = code(readFileSync(join(dir, latest), "utf8"));
    for (const table of [
      "company_worker_engagements",
      "company_memberships",
      "agency_workers",
      "company_workers",
      "engagement_contexts",
    ]) {
      expect(body, `${latest} must read public.${table}`).toContain(`public.${table}`);
    }
    expect(body).toMatch(/p_organization_id uuid,\s*p_worker_id uuid/);
  });

  it("the team relation read is the canonical one, with its own definition of active", () => {
    const team = code(
      readFileSync(join(repoRoot, "supabase/migrations/20261003150600_brigade_work_assignment_v1.sql"), "utf8"),
    );
    expect(team).toMatch(/create table if not exists public\.team_assignments/);
    expect(team).toMatch(/team_org_id\s+uuid not null references public\.organizations\(id\)/);
    expect(team).toMatch(/project_id\s+uuid not null references public\.projects\(id\)/);
    // "active" and "not ended" are one fact there, so `ended_at is null` is
    // the whole test.
    expect(team).toContain("check ((status = 'active') = (ended_at is null))");
    // This migration only READS the relation.
    const c = code(migration);
    expect(c).not.toMatch(/(insert into|update|delete from)\s+public\.team_assignments/i);
  });

  it("the apply refuses a database that lacks what the two functions read", () => {
    const c = flat(code(migration));
    expect(c).toContain("to_regprocedure('public.work_plan_worker_in_scope_v1(uuid, uuid)') is null");
    expect(c).toContain(
      "position('company_workers' in pg_get_functiondef('public.work_plan_worker_in_scope_v1(uuid, uuid)'::regprocedure)) = 0",
    );
    // …and one that has no team_assignments table with the columns read.
    expect(c).toContain(
      "if to_regclass('public.team_assignments') is null or (select count(*) from information_schema.columns c " +
        "where c.table_schema = 'public' and c.table_name = 'team_assignments' " +
        "and c.column_name in ('project_id', 'team_org_id', 'ended_at')) <> 3 then raise exception",
    );
    const assertion = c.indexOf("to_regprocedure(");
    expect(assertion).toBeGreaterThan(0);
    expect(assertion).toBeLessThan(c.indexOf("create or replace function"));
  });
});

describe("everything the previous bodies did is still there", () => {
  for (const fn of FUNCTIONS) {
    it(`${fn} is the 20260914120000 body plus one contiguous block and one variable`, () => {
      const before = flat(bodyOf(previous, fn));
      const after = flat(bodyOf(migration, fn)).replace(" v_org uuid;", "");
      expect(after.length).toBeGreaterThan(before.length);
      let head = 0;
      while (head < before.length && before[head] === after[head]) head++;
      let tail = 0;
      while (
        tail < before.length - head &&
        before[before.length - 1 - tail] === after[after.length - 1 - tail]
      ) {
        tail++;
      }
      // Every character of the previous body survives, in order, around ONE
      // inserted block: nothing was reworded, reordered or removed.
      expect(head + tail).toBe(before.length);
      const inserted = after.slice(head, after.length - tail);
      expect(inserted).toContain("select organization_id into v_org");
      expect(inserted).toContain("public.work_plan_worker_in_scope_v1(");
      expect(inserted).not.toMatch(/\b(insert|update|delete)\b/i);
    });

    it(`${fn} keeps its signature, return type and security posture`, () => {
      const head = (sql: string) => {
        const body = bodyOf(sql, fn);
        return flat(body.slice(0, body.indexOf("declare")));
      };
      expect(head(migration)).toBe(head(previous));
      expect(head(migration)).toMatch(/returns uuid language plpgsql security definer set search_path = public as \$\$/);
    });
  }

  it("authority is unchanged: both still gate on caller_manages_asset, first", () => {
    for (const fn of FUNCTIONS) {
      const body = bodyOf(migration, fn);
      const gate = body.indexOf("public.caller_manages_asset(");
      expect(gate).toBeGreaterThan(0);
      expect(gate).toBeLessThan(body.indexOf("for update"));
    }
  });

  it("the signatures pinned in secdef-revoke-scope are the ones replaced", () => {
    const scope = read("lib/security/secdef-revoke-scope.ts");
    for (const sig of [
      "issue_asset_v1(p_asset_id uuid, p_project_id uuid, p_worker_id uuid, p_condition_at_issue text, p_note text)",
      "transfer_asset_assignment_v1(p_assignment_id uuid, p_new_project_id uuid, p_new_worker_id uuid, p_note text)",
    ]) {
      expect(scope, `secdef scope must still carry ${sig}`).toContain(sig);
      const name = sig.slice(0, sig.indexOf("("));
      const declared = bodyOf(migration, name);
      for (const arg of sig.slice(sig.indexOf("(") + 1, -1).split(", ")) {
        const [param, type] = arg.split(" ");
        expect(declared, `${name} must still declare ${param} ${type}`).toMatch(
          new RegExp(`${param}\\s+${type}`, "i"),
        );
      }
    }
  });
});

describe("the migration narrows two functions and changes nothing else", () => {
  it("replaces exactly issue and transfer", () => {
    const defined = [...code(migration).matchAll(/create or replace function public\.([a-z0-9_]+)\(/g)].map(
      (m) => m[1],
    );
    expect(defined).toEqual([...FUNCTIONS]);
  });

  it("no table, column, index, policy, trigger, grant or drop; no row changed at apply time", () => {
    const c = code(migration);
    expect(c).not.toMatch(/\bgrant\b/i);
    expect(c).not.toMatch(/\bpolicy\b/i);
    expect(c).not.toMatch(/\b(create|alter|drop)\s+(table|index|unique index|trigger|type|view)\b/i);
    expect(c).not.toMatch(/\bdrop\b/i);
    expect(c).not.toMatch(/\bto anon\b/i);
    // Outside the two function bodies there is no DML at all.
    const outside = FUNCTIONS.reduce((sql, fn) => sql.replace(bodyOf(migration, fn), " "), c);
    expect(outside).not.toMatch(/\b(insert into|update|delete from|truncate)\b/i);
  });

  it("the only privilege statements narrow anon and never touch authenticated", () => {
    const statements = code(migration)
      .split(";")
      .map((x) => flat(x).toLowerCase())
      .filter((x) => /\brevoke\b/.test(x));
    expect(statements).toEqual([
      "revoke execute on function public.issue_asset_v1(uuid, uuid, uuid, text, text) from anon, public",
      "revoke execute on function public.transfer_asset_assignment_v1(uuid, uuid, uuid, text) from anon, public",
    ]);
  });

  it("carries the human-gate acknowledgement it is classified under, and a rollback heading", () => {
    expect(migration).toMatch(/^-- @human-gate-approved/);
    expect(migration).toMatch(/\n-- ROLLBACK: see supabase\/rollbacks\//);
  });

  it("gives the owner a read-only pre-check that stays a comment", () => {
    expect(migration).toMatch(/-- OWNER PRE-CHECK \(read-only/);
    expect(migration).toMatch(/--\s+as open_project_outside_org,/);
    expect(migration).toMatch(/--\s+as open_worker_outside_org,/);
    expect(migration).toMatch(/--\s+from public\.asset_assignments aa/);
    // A row is "outside" only when it fails the rule as it now stands, team
    // arm included — in the total and in the open count alike.
    expect((migration.match(/--\s+or exists \(select 1 from public\.team_assignments ta/g) ?? []).length).toBe(2);
    expect((migration.match(/--\s+and ta\.team_org_id = a\.organization_id/g) ?? []).length).toBe(2);
    expect((migration.match(/--\s+and ta\.ended_at is null\)\) is not true\)/g) ?? []).length).toBe(2);
    // It is documentation: the executable SQL never runs it.
    expect(code(migration)).not.toMatch(/outside_org/);
    expect(migration).toMatch(/does NOT change them/);
  });
});

describe("the change is reversible, and the reverse is honest about what it does", () => {
  it("ships a paired rollback", () => {
    expect(existsSync(join(repoRoot, ROLLBACK))).toBe(true);
  });

  it("the rollback restores both previous bodies exactly and nothing else", () => {
    const defined = [...code(rollback).matchAll(/create or replace function public\.([a-z0-9_]+)\(/g)].map(
      (m) => m[1],
    );
    expect(defined).toEqual([...FUNCTIONS]);
    for (const fn of FUNCTIONS) {
      expect(flat(bodyOf(rollback, fn))).toBe(flat(bodyOf(previous, fn)));
    }
    const c = code(rollback);
    expect(c).not.toMatch(/v_org|work_plan_worker_in_scope_v1/);
    expect(c).not.toMatch(/\bdrop\b|\bgrant\b|\bpolicy\b/i);
  });

  it("the rollback says out loud that it re-opens the gap", () => {
    expect(rollback).toMatch(/RE-OPENS the gap/);
  });
});

describe("the product tells the truth about the refusal with the words it already has", () => {
  const actions = read("lib/assets/assets-actions.ts");
  const refusals = [...code(migration).matchAll(/raise exception '(invalid target: [^']+)'/g)].map((m) => m[1]);

  it("each function raises both refusals", () => {
    expect(refusals).toHaveLength(4);
    expect(new Set(refusals).size).toBe(2);
  });

  it("mapError reports them as `invalid`, not as an unknown failure", () => {
    const mapError = actions.slice(actions.indexOf("function mapError"), actions.indexOf("async function withUser"));
    expect(mapError).toMatch(/msg\.includes\("invalid"\)[\s\S]*?return \{ ok: false, code: "invalid" \}/);
    const invalidBranch = mapError.indexOf('msg.includes("invalid")');
    // Every substring an EARLIER branch tests for must be absent from the
    // refusal, or a manager would be told something else entirely.
    const earlier = [...mapError.slice(0, invalidBranch).matchAll(/msg\.includes\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(earlier).toEqual(expect.arrayContaining(["not authorized", "already issued", "not issuable", "not found"]));
    for (const refusal of refusals) {
      for (const needle of earlier) {
        expect(refusal.toLowerCase(), `"${refusal}" must not read as "${needle}"`).not.toContain(needle);
      }
      expect(refusal.toLowerCase()).toContain("invalid");
    }
  });

  for (const loc of activeLocales) {
    it(`${loc} already has the words`, () => {
      const outcome = JSON.parse(read(`messages/${loc}.json`)).assets?.outcome ?? {};
      expect(outcome.invalid, `${loc}.assets.outcome.invalid`).toBeTruthy();
    });
  }
});
