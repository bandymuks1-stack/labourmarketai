import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(__dirname, "../..", rel), "utf8");

/** What the page says is missing, or next, opens where it is done (owner order 2026-12-22). */
describe("intelligence and buyer pages open what they name", () => {
  const page = read("app/[locale]/dashboard/intelligence/page.tsx");
  const reader = read("lib/intelligence/intelligence-read.ts");

  it("every missing fact the person can state has an editor; the market benchmark has none", () => {
    const map = page.slice(page.indexOf("const MISSING_FACT_HREF"), page.indexOf("const ROLES"));
    const codes = [...reader.matchAll(/"(intelligence\.missing\.\w+)"/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(3);
    for (const code of new Set(codes)) {
      if (code === "intelligence.missing.benchmark") expect(map).not.toContain(code);
      else expect(map).toContain(`"${code}"`);
    }
  });

  it("a suggested next step is a link to where it is done", () => {
    expect(read("components/intelligence/intelligence-card.tsx")).toContain(
      '"intelligence.nextAction.logJournalEvidence": "/dashboard/journal"',
    );
  });

  it("a request shows its whole description on a press", () => {
    const section = read("components/app/buyer-requests-section.tsx");
    expect(section).toContain("group-open:line-clamp-none");
  });

  it("the buyer's own card is one press into its editor", () => {
    expect(read("app/[locale]/dashboard/buyer/page.tsx")).toMatch(
      /href=\{"\/dashboard\/start\/buyer" as "\/dashboard"\}\s*className=\{`[^`]*\$\{CARD_LINK_CLASS\}`\}\s*data-testid="buyer-dashboard-edit-setup"/,
    );
  });
});
