import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { SupplyWorkerRow } from "./matching-workbench";
import { UNKNOWN_BUCKET } from "./market-analysis";
import { filterSupply } from "./supply-filter";

const read = (rel: string) => readFileSync(join(__dirname, "../..", rel), "utf8");
const worker = (id: string, locationCountry: string | null, preferredCountries: string[] = []) =>
  ({ id, locationCountry, preferredCountries, availabilityStatus: "available" }) as unknown as SupplyWorkerRow;

const SUPPLY = [worker("here", "LT"), worker("lower", " lt "), worker("wants", "DE", ["LT"]), worker("silent", null, ["LT"])];
const ids = (country: string, locatedOnly?: boolean) =>
  filterSupply(SUPPLY, { country, availability: null, locatedOnly }).map((w) => w.id);

/** A league number opens as many people as it says (owner order 2026-12-22). */
describe("admin league rows open the matching board", () => {
  it("located people are counted as the league counts them, stated country only", () => {
    expect(ids("LT", true)).toEqual(["here", "lower"]);
    expect(ids(UNKNOWN_BUCKET, true)).toEqual(["silent"]);
  });

  it("the board's own country filter still includes people who would work there", () => {
    expect(ids("LT")).toEqual(["here", "wants", "silent"]);
  });

  it("the row and its non-zero counts carry the same filters", () => {
    const page = read("app/[locale]/dashboard/admin/league/page.tsx");
    expect(page).toMatch(/country: cell\.country,\s*located: "1",\s*profession: cell\.professionSlug/);
    expect(page).toContain('cell.availableNow > 0 ? people({ availability: "available" }) : null');
    expect(page).toContain('cell.confirmedSkillWorkers > 0 ? people({ confirmed: "1" }) : null');
    const board = read("app/[locale]/dashboard/admin/matching/page.tsx");
    expect(board).toContain('t("supply.count", { count: visibleSupply.length })');
    expect(board).toContain('id="supply"');
  });
});
