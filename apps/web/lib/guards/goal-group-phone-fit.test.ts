import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { GOAL_CARD_GROUP_SIZE } from "@/lib/navigation/goal-card-groups";

/**
 * A SIGNED-IN CATEGORY GROUP FITS A SMALL PHONE (production walk M-6,
 * 2026-12-03). At 375 × 667 the Work category carries a two-row header, Back,
 * the title, the functions/professions switch and the group links above its
 * cards. With 64–82 px cards (40 px icon tile, 12 px padding, the 56 px tap
 * floor of `min-h-14`) the fourth row ended ~17 px below the screen, so the
 * eighth card was not fully visible. A grouped phone card keeps the 44 px
 * touch target and a 24 px icon tile, which brings a group of eight back
 * inside the screen with room for a wrapped label.
 */
const APP_ROOT = resolve(__dirname, "..", "..");
const rail = readFileSync(join(APP_ROOT, "components/navigation/card-rail.tsx"), "utf8");

describe("grouped phone function cards", () => {
  it("a group is four rows of two cards", () => {
    expect(GOAL_CARD_GROUP_SIZE).toBe(8);
    expect(rail).toMatch(/"grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6"/);
  });

  it("grouped cards keep a 44 px target without the 56 px floor or the 40 px tile", () => {
    expect(rail).toContain('groupHref ? "min-h-11 max-sm:gap-1.5 max-sm:py-1.5" : "min-h-14"');
    expect(rail).toContain('groupHref && "max-sm:size-6"');
    expect(rail).toContain('groupHref && "max-sm:gap-1.5"');
  });
});
