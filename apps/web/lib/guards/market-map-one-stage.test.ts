import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The market map reads in one stage (phone LCP 2026-12-02). The map's own
 * reads need nothing the owner reads return, so they start before the owner
 * batch is awaited instead of after it.
 */
const PAGE = readFileSync(
  join(__dirname, "..", "..", "app/[locale]/dashboard/market-map/page.tsx"),
  "utf8",
);

describe("market map reads in one stage", () => {
  it("the map's reads start before the owner batch is awaited", () => {
    const map = PAGE.indexOf("const mapReads = Promise.all([");
    const owner = PAGE.indexOf("listOwnPreferredLocations(),");
    expect(map).toBeGreaterThan(PAGE.indexOf("if (!user) redirect("));
    expect(map).toBeLessThan(owner);
    expect(PAGE).toContain("const [initialWorld, vacancyVolume, spatial] = await mapReads;");
  });
});
