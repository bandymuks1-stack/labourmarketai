import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * DECISION 0022 — a candidate's booking or conversation that could not be
 * read is UNKNOWN, not "not proposed" / "not contacted". The facts loader used
 * to drop the error and return empty facts; it now says `unreadable`, and the
 * scouting page shows one note. A table that is not installed still answers
 * "no rows" honestly.
 */
const answers: Record<string, { data: unknown; error: unknown }> = {};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u-1" } } }) },
    rpc: async () => ({ data: null, error: { code: "PGRST202" } }),
    from(table: string) {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in"]) chain[m] = () => chain;
      chain.then = (resolve: (v: unknown) => unknown) => resolve(answers[table] ?? { data: [], error: null });
      return chain;
    },
  }),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/visibility/discoverable-workers", () => ({ readWorkerProfileIdsOrNull: async () => new Map() }));

import { loadDemandPipelineFacts } from "./candidate-pipeline-facts";

beforeEach(() => {
  for (const k of Object.keys(answers)) delete answers[k];
});

describe("candidate pipeline facts: a failed read is unknown, not 'none'", () => {
  it("a failed booking read marks the facts unreadable", async () => {
    answers.booking_requests = { data: null, error: { code: "57014" } };
    const f = await loadDemandPipelineFacts("r-1", ["w-1"]);
    expect(f.unreadable).toBe(true);
  });

  it("a booking table that is not installed is honest 'no rows'", async () => {
    answers.booking_requests = { data: null, error: { code: "42P01" } };
    const f = await loadDemandPipelineFacts("r-1", ["w-1"]);
    expect(f.unreadable).toBe(false);
  });

  it("no contact is offered while raised hands are unknown, and the list stays", () => {
    const src = readFileSync(join(__dirname, "..", "scouting", "scouting.ts"), "utf8");
    expect(src).toContain('const interestUnknown = statesUnreadable.includes("interest");');
    expect(src).toContain("candidates: interestUnknown ? candidates.map((c) => ({ ...c, canContact: false })) : candidates,");
  });

  it("the share, bridge, location and shortlist-write reads name their failure", () => {
    const src = readFileSync(join(__dirname, "..", "scouting", "scouting.ts"), "utf8");
    // A failed share read never takes out the owner's own need: it only turns
    // "not found" into "could not be read".
    expect(src).toContain("const shareUnread = stateReadFailed(shareError);");
    expect(src).toContain('return shareUnread ? { kind: "error", message: "share_read_failed" } : { kind: "not-found" };');
    expect(src).toContain('if (bridgeError?.code !== "42703" && stateReadFailed(bridgeError)) needFactsUnreadable.push("skills");');
    expect(src).toContain('if (stateReadFailed(locError)) needFactsUnreadable.push("location");');
    expect(src).toContain('if (reqError) return { kind: "error", message: "need_read_failed" };');
    expect(src).toContain('if (stateReadFailed(noteError)) return { kind: "error", message: "note_read_failed" };');
  });

  it("scouting's interest and shortlist reads name their failure", () => {
    const src = readFileSync(join(__dirname, "..", "scouting", "scouting.ts"), "utf8");
    expect(src).toContain('if (stateReadFailed(ints.error)) statesUnreadable.push("interest");');
    expect(src).toContain('if (shortlistRead === null) statesUnreadable.push("shortlist");');
    expect(src).toContain("if (stateReadFailed(error)) return null;");
  });
});
