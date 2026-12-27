import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { activeLocales } from "@/lib/i18n/config";

/**
 * GUARD — UX gaps 2026-11-18, E-1. Opened from the need just saved, candidate
 * search led with four explanatory cards; the need's own state sat about
 * 1,700 px down and offered no action. With a need shown, its state and its
 * people follow the picker; the general explanation comes after them. A need
 * with no structure and no hand raised yet offers the available workforce as
 * the action, directly under its status card.
 *
 * Design audit 2026-12-21: with NO need at all the page still opened with the
 * privacy card and the workforce list, above the one thing to do. The order is
 * now the same in both cases: the action, then the workforce and the
 * explanation.
 */
const page = readFileSync(join(__dirname, "../../app/[locale]/dashboard/company/scouting/page.tsx"), "utf8");
const at = (needle: string) => {
  const i = page.indexOf(needle);
  expect(i, needle).toBeGreaterThan(-1);
  return i;
};

describe("scouting: the chosen need comes first", () => {
  it("with no need yet, the one action comes before the workforce and the explanation", () => {
    const action = at('testId="scouting-no-demands-cta"');
    expect(page.slice(action, action + 300)).toContain('buttonLinkClassName("primary", "sm")');
    expect(page).toMatch(/\{selected \? null : \(\s*<>\s*\{supply\}\s*\{guidance\}/);
    expect(at("{selected ? null : (")).toBeGreaterThan(action);
    // Once with no need, once with a need shown: never both.
    expect(page.split("{guidance}").length - 1).toBe(2);
    expect(at("{/* Demand picker */}")).toBeLessThan(at('data-testid="scouting-not-structured"'));
  });

  it("the explanation follows the results", () => {
    // The results are the need's own section (ScoutingNeed), streamed in after
    // the picker; the explanation stands after that section.
    const tail = page.lastIndexOf("{guidance}");
    expect(tail).toBeGreaterThan(at("<ScoutingNeed\n"));
    const section = at("async function ScoutingNeed({");
    expect(section).toBeLessThan(at('data-testid="scouting-not-structured"'));
    expect(section).toBeLessThan(at('data-testid="scouting-hand-raisers-unassessed"'));
    // …inside the same boundary, so it never shows first and then moves down.
    expect(page.slice(at("<ScoutingNeed\n"), tail)).not.toContain("</Suspense>");
    expect(page).toMatch(/\{selected \? \(\s*<Suspense\s+key=\{selected\}/);
  });

  it("a needs list that could not be read is not shown as having no needs", () => {
    expect(page).toMatch(/const demandsUnread = demands\.length === 0 && \(await readCompanyDemandsResult\(\)\) === null;/);
    expect(page).toMatch(/\{demandsUnread \? \([\s\S]{0,250}\{t\("needsSetup"\)\}[\s\S]{0,40}\) : demands\.length === 0 \? \(/);
    for (const locale of activeLocales) {
      const copy = JSON.parse(readFileSync(join(__dirname, `../../messages/${locale}.json`), "utf8")).scouting.needsSetup;
      expect(copy, locale).not.toMatch(/Umgebung|environment|miljø/);
    }
  });

  it("a linked need that is not this organization's says so", () => {
    expect(page).toMatch(/result\?\.kind === "not-found" \? \([\s\S]{0,200}scouting-need-not-available[\s\S]{0,40}\{t\("needNotAvailable"\)\}/);
  });

  it("an unstructured need with no hand raised offers the available workforce right under its card", () => {
    // …and only when the raised hands were actually read (decision 0022).
    expect(page).toMatch(/const supplyIsTheAction =\s*result\?\.kind === "not-structured" &&\s*handRaisers\.length === 0 &&\s*needOpen &&\s*!\(result\.statesUnreadable \?\? \[\]\)\.includes\("interest"\);/);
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
