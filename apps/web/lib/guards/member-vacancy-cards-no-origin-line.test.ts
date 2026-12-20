import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Owner rule 2026-12-20: no repeated labels. Every signed-in vacancy card
 * carried the same origin row — a "LabourMarket.ai" or publisher badge and an
 * "Apply on this platform" / "Apply on an external website" line — once per
 * card. The card's own action already says where the application goes (the
 * interest button on the platform, "open the original" behind its confirm),
 * and the publisher's credit stays where it is required (the attribution line
 * and `/jobs/[id]`). So no member surface repeats the origin row, and the
 * label table that fed it is gone.
 */
const WEB = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");

const SURFACES = [
  "app/[locale]/dashboard/opportunities/page.tsx",
  "components/app/external-vacancies-section.tsx",
  "components/app/opportunities/personal-opportunities.tsx",
  "components/app/workspace/opportunities-result.tsx",
];

describe("member vacancy cards repeat no origin row", () => {
  it.each(SURFACES)("%s renders no per-card origin badge or route line", (rel) => {
    const src = read(rel);
    expect(src).not.toContain('data-testid="job-origin"');
    expect(src).not.toContain("vacancyOriginLabels");
  });

  it("the origin label table is gone", () => {
    const facts = read("components/marketing/public-vacancy-card-facts.ts");
    expect(facts).not.toMatch(/ORIGIN_LABELS|vacancyOriginLabels/);
  });

  it("the external card keeps the publisher's attribution line", () => {
    expect(read("components/app/external-vacancies-section.tsx")).toContain(
      'data-testid="external-vacancy-attribution"',
    );
  });
});
