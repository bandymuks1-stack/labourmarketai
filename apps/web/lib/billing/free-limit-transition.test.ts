import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { organizationAgeFrom, salesOpenedAt } from "./existing-organization";
import { decideOpenNeedsGate } from "./open-needs-gate";
import { openNeedsUsageView } from "./open-needs-usage";

/**
 * THE FREE LIMIT (1 concurrent active need): whom it binds, and what it never
 * touches.
 *
 * Owner decision 2026-12-09 ("Esamiems naudotojams savavališkai neįvesti naujų
 * apribojimų") SUPERSEDES the 2026-11-13 transition for EXISTING
 * organizations: one created before public sales opened (`salesOpenedAt`) is
 * never refused, so it needs no notice and no transition period.
 *   R0  an existing organization (or one whose date is unreadable) is never
 *       refused by the FREE limit.
 *
 * The 2026-11-13 rules stay for organizations created from the cutoff on:
 *   R1  existing needs are kept — never deleted, closed or paused by billing;
 *   R2  a NEW need above the limit is refused;
 *   R3  the surplus needs stay active however long they remain open;
 *   R4  a new need is allowed again only when a slot frees up (the count drops
 *       below the limit) or a paid plan lifts the ceiling;
 *   R5  conversations, offers, projects and every other process are never
 *       interrupted: the limit is consulted ONLY when a need is created or
 *       reopened.
 *
 * R0's behaviour through the gate is in open-needs-gate.parity.test.ts. The
 * creation date is the ONLY date involved: for a new organization the gate has
 * no notion of time.
 */
const WEB = join(__dirname, "..", "..");
const FREE = { enforced: true, planKey: "free_organization", limit: 1 } as const;

describe("R0 — existing organizations are outside the FREE limit", () => {
  it("no date is guessed: until public sales open the cutoff is unset and every organization is existing", () => {
    expect(salesOpenedAt()).toBeNull();
    for (const at of ["2026-09-01T00:00:00Z", "2026-12-11T00:00:00Z", "2031-01-01T00:00:00Z"]) {
      expect(organizationAgeFrom(at)).toBe("existing");
    }
  });
  it("the local acceptance stack (never production) meets the limit, so its walk can prove it", () => {
    vi.stubEnv("LM_ACCEPTANCE_MODE", "1");
    expect(organizationAgeFrom("2026-12-11T00:00:00Z")).toBe("new");
    vi.unstubAllEnvs();
    expect(organizationAgeFrom("2026-12-11T00:00:00Z")).toBe("existing");
  });
  it("an unreadable launch date limits nobody", () => {
    expect(organizationAgeFrom("2031-01-01T00:00:00Z", "soon")).toBe("unknown");
  });
  const OPENED = "2026-12-11T00:00:00.000Z";
  it("before the cutoff = existing, from it on = new, unreadable = unknown", () => {
    expect(organizationAgeFrom("2026-12-10T23:59:59.999Z", OPENED)).toBe("existing");
    expect(organizationAgeFrom("2026-12-11T00:00:00.000Z", OPENED)).toBe("new");
    for (const bad of [null, undefined, "", "n/a", 0]) expect(organizationAgeFrom(bad, OPENED)).toBe("unknown");
  });
  it("only a PROVEN new organization meets the limit (an unknown date never refuses)", () => {
    const src = readFileSync(join(WEB, "lib/billing/open-needs-gate.ts"), "utf8");
    expect(src).toContain('(await readOrganizationAge(organizationId)) !== "new"');
  });
});

describe("R2/R3/R4 — the decision, for a NEW organization above the limit", () => {
  it("R2: with 3 active needs on FREE, a new need is refused and the refusal states the real count", () => {
    expect(decideOpenNeedsGate({ ...FREE, used: 3 })).toEqual({
      allowed: false, reason: "over_open_need_limit", limit: 1, used: 3, next: "upgrade", planKey: "free_organization",
    });
  });

  it("R3: the decision is the same on any later day — it reads only the count, never a date", () => {
    const src = readFileSync(join(WEB, "lib/billing/open-needs-gate.ts"), "utf8");
    const decide = src.slice(src.indexOf("export function decideOpenNeedsGate"), src.indexOf("function nextStep"));
    expect(decide).not.toMatch(/Date|now\(|created_at|expires|deadline/);
  });

  it("R4: closing needs frees a slot only once the count is BELOW the limit", () => {
    expect(decideOpenNeedsGate({ ...FREE, used: 2 }).allowed).toBe(false);
    expect(decideOpenNeedsGate({ ...FREE, used: 1 }).allowed).toBe(false);
    expect(decideOpenNeedsGate({ ...FREE, used: 0 })).toEqual({ allowed: true, enforced: true, limit: 1, used: 0 });
  });

  it("R4: a paid plan (no ceiling) allows a new need whatever the count", () => {
    expect(decideOpenNeedsGate({ enforced: true, planKey: "company_pilot", limit: null, used: 3 })).toEqual({
      allowed: true, enforced: true, limit: null, used: 3,
    });
  });

  it("an organization the limit does not apply to yet is never refused", () => {
    expect(decideOpenNeedsGate({ enforced: false, planKey: "free_organization", limit: 1, used: 3 }).allowed).toBe(true);
  });

  it("the usage line tells an over-limit organization where it stands (at the limit, with the upgrade step)", () => {
    const view = openNeedsUsageView(decideOpenNeedsGate({ ...FREE, used: 3 }));
    expect(view).toMatchObject({ visible: true, used: 3, limit: 1, remaining: 0, atLimit: true, next: "upgrade" });
  });
});

describe("R1/R5 — billing never touches existing needs or other processes", () => {
  const sources = (dir: string): string[] =>
    readdirSync(join(WEB, dir)).flatMap((name) => {
      const rel = `${dir}/${name}`;
      if (statSync(join(WEB, rel)).isDirectory()) return sources(rel);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [rel] : [];
    });

  it("R1: the only billing module that names customer_requests COUNTS them (head count, no write)", () => {
    const touching = [...sources("lib/billing"), ...sources("app/api/billing")].filter((f) =>
      readFileSync(join(WEB, f), "utf8").includes('"customer_requests"'),
    );
    expect(touching).toEqual(["lib/billing/open-needs-gate.ts"]);
    const gate = readFileSync(join(WEB, "lib/billing/open-needs-gate.ts"), "utf8");
    expect(gate).toMatch(/\.from\("customer_requests"\)\s*\.select\("id", \{ count: "exact", head: true \}\)/);
    expect(gate).not.toMatch(/\.(update|delete|insert|upsert|rpc)\(/);
  });

  it("R5: the gate is consulted only when a need is created or reopened (plus the read-only usage line)", () => {
    const callers = [...sources("lib"), ...sources("app"), ...sources("components")]
      .filter((f) => f !== "lib/billing/open-needs-gate.ts")
      .filter((f) => /\bgateOpenNeeds\(/.test(readFileSync(join(WEB, f), "utf8")))
      .sort();
    expect(callers).toEqual([
      "lib/billing/open-needs-usage-read.ts",
      "lib/demand/demand-lifecycle.ts",
      "lib/demand/demand-request.ts",
    ]);
  });

  it("R5: in the lifecycle the gate guards REOPEN only — closing a need is never refused by the limit", () => {
    const life = readFileSync(join(WEB, "lib/demand/demand-lifecycle.ts"), "utf8");
    const close = life.slice(life.indexOf("export async function closeDemand"), life.indexOf("gateOpenNeeds(supabase"));
    expect(life.indexOf("export async function closeDemand")).toBeGreaterThan(-1);
    expect(close).not.toContain("over_open_need_limit");
    expect((life.match(/gateOpenNeeds\(/g) ?? []).length).toBe(1);
  });
});
