import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * CLOSING A CATEGORY RETURNS TO ITS OPENER (production walk M-6, 2026-12-04).
 *
 * `goal-panel-close` is a `NavigationBack`: once React owns it, a tap steps
 * back through history, so a category opened from the phone menu returns to
 * `?category=menu`. Before hydration it is a plain link to its fallback
 * (`/dashboard`). Playwright's Chromium has no back/forward cache, so
 * `goBack({ waitUntil: "commit" })` shows the server HTML before hydration; the
 * walk tapped Close in that window and landed on `/lt/dashboard`. A history
 * step can also reload the full home, whose `load` event `toHaveURL` waits for.
 * The walk now taps Close only once React owns it and checks the committed URL.
 */
const APP_ROOT = resolve(__dirname, "..", "..");
const walk = readFileSync(join(APP_ROOT, "tests/e2e/prod-mobile-surfaces.spec.ts"), "utf8");
const back = readFileSync(join(APP_ROOT, "components/navigation/navigation-back.tsx"), "utf8");

describe("goal panel Close in the mobile-surfaces walk", () => {
  it("Close steps back through history once hydrated, and falls back to its link", () => {
    expect(back).toMatch(/!hasLocalPreviousPage\(\)\) return;\s*event\.preventDefault\(\);\s*returnToOpener\(\);/);
    expect(back).toContain("window.history.back();");
  });

  it("every Close tap waits until React owns the link", () => {
    const taps = walk.split('page.getByTestId("goal-panel-close").click();').slice(0, -1);
    expect(taps.length).toBeGreaterThan(1);
    for (const before of taps) {
      expect(before).toMatch(/await expectHydrated\(page, "goal-panel-close"\);\s*await\s*$/);
    }
  });

  it("a return through history is checked on the committed URL, not on load", () => {
    expect(walk).toContain('waitForURL(where, { waitUntil: "commit"');
    expect(walk).not.toMatch(/goal-panel-close"\)\.click\(\);\s*await expect\(page\)\.toHaveURL/);
    expect(walk).not.toMatch(/press\("Escape"\);\s*await expect\(page\)\.toHaveURL/);
    expect(walk).toMatch(/goal-panel-close"\)\.click\(\);\s*await expectReturnedTo\(page, url => url\.searchParams\.get\("category"\) === "menu"\);/);
  });
});
