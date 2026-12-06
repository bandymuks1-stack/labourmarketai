import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A TRUNCATED READ IS NOT THE PERSON'S EXPERIENCE (Codex P2 on #3732).
 *
 * The employer's person page withholds the headline experience figure when
 * the journal read stopped at its ceiling. The work-intelligence block below
 * it renders the experience total from the relationships it is given, so the
 * same coverage guard must withhold those relationships too — otherwise an
 * organization reads a partial sum as the person's whole experience.
 */
const page = readFileSync(
  join(process.cwd(), "app/[locale]/dashboard/people/[workerId]/page.tsx"),
  "utf8",
);

describe("the person page's experience total respects read coverage", () => {
  it("the headline figure is withheld on a truncated read", () => {
    expect(page).toMatch(/orgWorkIntelligence && !orgWorkIntelligence\.coverage\.truncated\s*\?\s*experienceFiguresOf/);
  });

  it("the work-intelligence block gets no relationships on a truncated read", () => {
    expect(page).toMatch(/relationships=\{orgWorkIntelligence\.coverage\.truncated \? null : visibleRelationships\}/);
    expect(page).not.toMatch(/relationships=\{visibleRelationships\}/);
  });
});
