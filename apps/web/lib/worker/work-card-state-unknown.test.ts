import { describe, expect, it } from "vitest";

import { deriveWorkCardState, type WorkCardSignals } from "./work-card-state";

/**
 * SEP-7 / decision 0022 — the home page's next action came from the player
 * card's evidence count, which used to read 0 when the journal read failed:
 * a person with a full journal was told to write their first work entry. An
 * unread count is null: neither clear nor missing, never the first step.
 */
const signals = (evidenceCount: number | null): WorkCardSignals => ({
  hasProfession: true,
  skillsCount: 2,
  availabilitySet: true,
  locationSet: false,
  paySet: false,
  evidenceCount,
  confirmedAtMs: null,
});

describe("work card: an unread evidence count is not 'write your first entry'", () => {
  it("null evidence is neither clear nor missing, and does not lead", () => {
    const d = deriveWorkCardState(signals(null), Date.now());
    expect(d.clear).not.toContain("evidence");
    expect(d.missing).not.toContain("evidence");
    expect(d.next.dim).not.toBe("evidence");
  });

  it("all four other dimensions set and evidence unread: never 'your card is complete'", () => {
    const d = deriveWorkCardState({ ...signals(null), locationSet: true, paySet: true }, Date.now());
    expect(d.next.whyKey).not.toBe("why.complete");
    const known = deriveWorkCardState({ ...signals(3), locationSet: true, paySet: true }, Date.now());
    expect(known.next.whyKey).toBe("why.complete");
  });

  it("a read zero still leads with the first entry, as before", () => {
    const d = deriveWorkCardState(signals(0), Date.now());
    expect(d.next.dim).toBe("evidence");
    expect(d.missing).toContain("evidence");
  });
});
