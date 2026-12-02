import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { readActiveProjectsByOrg } from "./project-attribution-read";

/**
 * DECISION 0022 — "which projects is this worker on" must never answer "none"
 * when the read failed. An empty map means "no project to ask about", so the
 * write core saved the hours against no project. A failed read is now null,
 * and the write core refuses the save visibly (`projects_unreadable`).
 */
type Answer = { data: unknown; error: unknown };
function client(assignments: Answer, teams: Answer = { data: [], error: null }) {
  return {
    from() {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order"]) chain[m] = () => chain;
      chain.then = (resolve: (v: unknown) => unknown) => resolve(assignments);
      chain.maybeSingle = async () => ({ data: null, error: null });
      return chain;
    },
    rpc: async () => teams,
  } as unknown as Parameters<typeof readActiveProjectsByOrg>[0];
}

describe("journal project attribution: a failed read is not 'no projects'", () => {
  it("a failed assignment read is null", async () => {
    expect(await readActiveProjectsByOrg(client({ data: null, error: { code: "57014" } }), "w-1")).toBeNull();
  });

  it("a failed team read is null too (a team-only project would vanish)", async () => {
    expect(
      await readActiveProjectsByOrg(client({ data: [], error: null }, { data: null, error: { code: "57014" } }), "w-1"),
    ).toBeNull();
  });

  it("both reads answered with nothing: an empty map, as before", async () => {
    const r = await readActiveProjectsByOrg(client({ data: [], error: null }), "w-1");
    expect(r).toBeInstanceOf(Map);
    expect(r?.size).toBe(0);
  });

  it("the refusal's words live where the write core's `t` reads them (journal.errors)", () => {
    for (const locale of ["en", "lt"]) {
      const cat = JSON.parse(readFileSync(join(__dirname, "..", "..", "messages", locale, "journal.json"), "utf8"));
      expect(cat.errors.projectsUnreadable, locale).toBeTruthy();
      expect(cat.errors.projectAmbiguous, locale).toBeTruthy();
    }
  });

  it("the write core refuses the save visibly when the projects could not be read", () => {
    const core = readFileSync(join(__dirname, "journal-write-core.ts"), "utf8");
    expect(core).toMatch(/if \(byOrg === null\) \{\s*return \{ ok: false, code: "projects_unreadable", message: t\("projectsUnreadable"\) \};/);
    expect(core).toMatch(/if \(ctxOrgError\) \{\s*return \{ ok: false, code: "projects_unreadable", message: t\("projectsUnreadable"\) \};/);
  });
});
