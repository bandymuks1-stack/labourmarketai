import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE JOURNAL'S READS OVERLAP (phone LCP 2026-12-02). On production the
 * journal's reads ran as about 25 sequential waves; its content painted
 * only when the last of them returned. Reads that need one result start the
 * moment that result lands. Reads that need nothing the page computes start
 * early. The same reads run with the same inputs, and each is awaited where
 * it was awaited before. Two order rules are pinned here:
 *  - the card reads never start before a heal that will write what they
 *    read;
 *  - an early read never runs on a screen that returned before it.
 */
const PAGE = readFileSync(
  join(__dirname, "..", "..", "app/[locale]/dashboard/journal/page.tsx"),
  "utf8",
);

describe("journal reads overlap", () => {
  it("the ended relationships start beside the first batch", () => {
    const ended = PAGE.indexOf("const endedEngagementsRead = (async () => {");
    const firstBatch = PAGE.indexOf("workspaceForDefault,\n  ] = await Promise.all([");
    expect(firstBatch).toBeGreaterThan(0);
    expect(ended).toBeGreaterThan(0);
    expect(ended).toBeLessThan(firstBatch);
    expect(PAGE).toContain("const named = await endedEngagementsRead;");
  });

  it("each follow-up read chains on its own input only", () => {
    expect(PAGE).toMatch(/const journalTemplatesRead = ownPathRead\.then\(\(path\) =>\s*listActiveJournalTemplates\(/);
    expect(PAGE).toMatch(/const workerSkillsRead = Promise\.resolve\(/);
    expect(PAGE).toMatch(
      /workerSkillsRead\.then\(\(\{ data \}\) =>\s*anyRecordedConfirmation\(data \?\? \[\]\) \? readOwnStandingConfirmedSkillIds\(worker\.id\) : null/,
    );
    expect(PAGE).toMatch(/!composeFull && !editingId && !wantsHistoricalReview\s*\? entriesListRead\.then/);
  });

  it("the card reads start early only when no heal will write and the card is reached", () => {
    expect(PAGE).toMatch(/healStale\.length === 0 && !composeFull && !editingId \? startManoReads\(\) : null/);
    expect(PAGE).toContain("const stale = healStale;");
    expect(PAGE).toContain("const manoReads = earlyManoReads ?? startManoReads();");
    // The thermometer is still read only for a card.
    expect(PAGE).toMatch(/card \? getOwnThermometer\(\)\.then\(toThermometerView\) : null/);
  });
});
