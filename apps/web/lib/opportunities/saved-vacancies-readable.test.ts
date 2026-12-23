import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(__dirname, "..", "..", p), "utf8");

/** Decision 0022: a failed read of the saved public ads is never "no saved ads". */
describe("saved public ads: a failed read stays visible", () => {
  it("the loader marks an unanswered ids or previews read as unreadable", () => {
    const src = read("lib/opportunities/load-worker-opportunities.ts");
    expect(src).toMatch(/!saved\.available\s*\?\s*\(\{ status: "unreadable" \} as const\)/);
    expect(src).toMatch(
      /savedVacanciesReadable =\s*savedVacancyPreviews === null \|\| savedVacancyPreviews\.status === "ok"/,
    );
  });

  it("the board view and the page carry it", () => {
    expect(read("lib/marketplace/worker-opportunities.ts")).toContain(
      "savedVacanciesReadable: board.savedVacanciesReadable",
    );
    const page = read("app/[locale]/dashboard/opportunities/page.tsx");
    expect(page).toContain("!result.savedVacanciesReadable) ? (");
    expect(page).toContain('data-testid="opportunities-saved-vacancies-unreadable"');
    expect(page).toContain('t("saved.unreadable")');
  });
});
