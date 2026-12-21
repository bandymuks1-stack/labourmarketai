import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARD — UX gaps 2026-11-18, E-1. Opened from the need just saved, candidate
 * search led with four explanatory cards; the need's own state sat about
 * 1,700 px down and offered no action. With a need shown, its state and its
 * people follow the picker; the general explanation comes after them. A need
 * with no structure and no hand raised yet offers the available workforce as
 * the action, directly under its status card. Order only: no read, rule or
 * copy changed (structuring a need without an admin is an owner decision).
 */
const page = readFileSync(join(__dirname, "../../app/[locale]/dashboard/company/scouting/page.tsx"), "utf8");
const at = (needle: string) => {
  const i = page.indexOf(needle);
  expect(i, needle).toBeGreaterThan(-1);
  return i;
};

describe("scouting: the chosen need comes first", () => {
  it("with no need, the need door comes first and the explanation follows it", () => {
    expect(at("{/* Demand picker */}")).toBeLessThan(at('testId="scouting-no-demands-cta"'));
    expect(at('testId="scouting-no-demands-cta"')).toBeLessThan(at("{selected ? null : ("));
    expect(page).toMatch(/\{selected \? null : \(\s*<>\s*\{guidanceTop\}\s*\{supply\}\s*\{guidanceBottom\}/);
    expect(at("{/* Demand picker */}")).toBeLessThan(at('data-testid="scouting-not-structured"'));
  });

  it("with a need shown, the explanation follows the results", () => {
    // The results are the need's own section (ScoutingNeed), streamed in after
    // the picker; the explanation stands after that section.
    const tail = page.lastIndexOf("{guidanceTop}");
    expect(tail).toBeGreaterThan(at("<ScoutingNeed\n"));
    const section = at("async function ScoutingNeed({");
    expect(section).toBeLessThan(at('data-testid="scouting-not-structured"'));
    expect(section).toBeLessThan(at('data-testid="scouting-hand-raisers-unassessed"'));
    // …inside the same boundary, so it never shows first and then moves down.
    expect(page.slice(at("<ScoutingNeed\n"), tail)).not.toContain("</Suspense>");
    expect(page).toMatch(/\{selected \? \(\s*<Suspense\s+key=\{selected\}/);
  });

  it("an unstructured need with no hand raised offers the available workforce right under its card", () => {
    // …and only when the raised hands were actually read (decision 0022).
    expect(page).toMatch(/const supplyIsTheAction =\s*result\?\.kind === "not-structured" &&\s*handRaisers\.length === 0 &&\s*!\(result\.statesUnreadable \?\? \[\]\)\.includes\("interest"\);/);
    const card = at('data-testid="scouting-not-structured"');
    const action = at("{supplyIsTheAction ? supply : null}");
    expect(action).toBeGreaterThan(card);
    expect(action - card).toBeLessThan(200);
  });

  it("every explanatory card is still on the page", () => {
    for (const id of ["scouting-status-note", "scouting-privacy-note", "scouting-visibility-note", "scouting-how"]) {
      expect(page.split(`"${id}"`).length - 1, id).toBe(1);
    }
    expect(page.split("<AvailableSupplySection").length - 1).toBe(1);
  });
});
