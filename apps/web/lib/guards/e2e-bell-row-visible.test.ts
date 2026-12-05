/**
 * Guard: an e2e selector for a bell row picks the VISIBLE copy.
 *
 * `NotificationPanel` renders the same `NotificationsBody` twice while open:
 * in the desktop popover (`hidden md:block`) and in the phone `MobileSheet`
 * (`md:hidden`). One stored notice is therefore two DOM rows with the same
 * id, only one of them visible. Production walk 46253602887 (orders-bookings
 * phone, build 964231f2) failed O-0a with a strict-mode violation: the
 * selector for the worker's one `engagement_ended` notice resolved to both
 * copies of notification 22a50a5d. The store itself is idempotent per
 * (recipient, event, entity) — `notification_events_dedupe` unique on
 * (recipient_profile_id, dedupe_key), key `${eventType}:${entityId}`.
 *
 * So every spec locator that selects a bell row by `notification-row` or
 * `data-notification-type` carries `:visible` (or is `.and(...)`-combined with
 * one that does). This never hides a real duplicate: a visible-only selector
 * still resolves to two rows if the person really sees two.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const E2E = resolve(__dirname, "..", "..", "tests", "e2e");
const specs = readdirSync(E2E).filter((f) => f.endsWith(".spec.ts"));

/** `.locator("…")` / `.locator(`…`)` whose selector names a bell row. */
const BELL_LOCATOR =
  /(\.and\(\s*\w+)?\s*\.locator\(\s*(["'`])((?:(?!\2).)*(?:notification-row|data-notification-type)(?:(?!\2).)*)\2/g;

describe("bell-row selectors in e2e specs pick the visible copy", () => {
  it("the panel still renders one body per width (the reason for this guard)", () => {
    const src = readFileSync(resolve(__dirname, "..", "..", "components", "app", "notification-panel.tsx"), "utf8");
    expect(src).toMatch(/className="hidden md:block"/);
    expect(src).toMatch(/<MobileSheet/);
    expect(src.match(/<NotificationsBody/g)?.length).toBe(2);
  });

  it("every bell-row locator is visibility-scoped", () => {
    const offenders: string[] = [];
    for (const f of specs) {
      const src = readFileSync(resolve(E2E, f), "utf8");
      for (const m of src.matchAll(BELL_LOCATOR)) {
        const combined = Boolean(m[1]);
        const selector = m[3]!;
        if (combined || selector.includes(":visible")) continue;
        const after = src.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 80);
        if (/^\s*\)\s*\.filter\(\{\s*visible:\s*true/.test(after)) continue;
        offenders.push(`${f}: ${selector}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
