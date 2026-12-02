import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildWorkContext } from "./work-context";
import type { WorkerPlayerCard } from "./player-card";

/**
 * SEP-7 / decision 0022 — the player card's evidence counts. A failed read of
 * the journal entries, the confirmations, the timeline or the skill links used
 * to become 0 / [] silently: "0 journal entries", "nobody marked anything",
 * and a provenance class derived from those zeros. Each now keeps its empty
 * shape AND is named in `card.unavailable`, which every surface reads first.
 */
const card = (unavailable: WorkerPlayerCard["unavailable"]): WorkerPlayerCard =>
  ({ evidenceEntries: 0, managerConfirmations: 0, workHistory: [], journalSupportedSkills: 0, verifiedSkills: [], unavailable }) as unknown as WorkerPlayerCard;

describe("player card: an unread count is unknown, never 0", () => {
  it("the work-context records and manager nodes say unknown", () => {
    const nodes = buildWorkContext(card(["evidenceEntries", "managerConfirmations"]));
    const byKey = new Map(nodes.map((n) => [n.key, n]));
    expect(byKey.get("records")).toMatchObject({ status: "unknown", count: null });
    expect(byKey.get("manager")).toMatchObject({ status: "unknown", count: null });
  });

  it("read counts still answer 0 as absent", () => {
    const nodes = buildWorkContext(card([]));
    const byKey = new Map(nodes.map((n) => [n.key, n]));
    expect(byKey.get("records")).toMatchObject({ status: "absent", count: 0 });
  });

  it("the provenance class, both charts, the prompt count and the latest date are never stated over an unread read", () => {
    const src = readFileSync(join(__dirname, "player-card.ts"), "utf8");
    for (const d of ["candidateSkills", "latestEvidence", "provenance"]) {
      expect(src).toContain(`unavailable.push("${d}")`);
    }
    const labels = readFileSync(join(__dirname, "labels.ts"), "utf8");
    expect(labels).toContain('(card.unavailable ?? []).includes("provenance")');
    expect(labels).toContain('(card.unavailable ?? []).includes("latestEvidence")');
    const view = readFileSync(join(__dirname, "..", "..", "components", "app", "worker-player-card.tsx"), "utf8");
    expect(view).toContain('card.unavailable.includes("evidenceTimeline") ?');
    expect(view).toContain('card.unavailable.includes("skillEvidence") ?');
    expect(view).toContain("edge={provenanceUnknown ? undefined : <ProvenanceEdge provenanceClass={card.provenance.class} />}");
    expect(view).toContain('value={candidateUnavailable ? "—" : String(card.candidateSkills)}');
  });

  it("the reader names every count it could not read", () => {
    const src = readFileSync(join(__dirname, "player-card.ts"), "utf8");
    for (const d of ["evidenceEntries", "managerConfirmations", "evidenceTimeline", "skillEvidence"]) {
      expect(src).toContain(`unavailable.push("${d}")`);
    }
    expect(src).not.toMatch(/if \(error \|\| typeof count !== "number"\) return 0;/);
  });
});
