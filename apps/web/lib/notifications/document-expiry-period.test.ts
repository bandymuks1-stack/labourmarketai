import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { DOCUMENT_EXPIRING_WINDOW_DAYS } from "@/lib/config/documents";
import { notificationDedupeKey } from "./events";
import { expiryWindowOpens } from "./event-emitters";

/**
 * A RENEWED DOCUMENT IS REMINDED AGAIN (rows 2.18 / 3.29).
 *
 * A worker's document is renewed IN PLACE (`upsert_worker_document` updates
 * the same row), and so is an organization register entry. The expiry bell
 * was deduped per document, so after the first reminder a renewed document
 * that neared its NEW end date was never announced again. The key now names
 * the validity end; the old per-document key still stops a repeat for the
 * period it already announced.
 */
describe("document expiry dedupe key", () => {
  it("names the validity period", () => {
    expect(notificationDedupeKey("document_expiring", "d1", "2027-03-31")).toBe("document_expiring:d1:2027-03-31");
  });

  it("a new validity end is a new key; the same end is the same key", () => {
    const a = notificationDedupeKey("document_expiring", "d1", "2027-03-31");
    expect(notificationDedupeKey("document_expiring", "d1", "2028-03-31")).not.toBe(a);
    expect(notificationDedupeKey("document_expiring", "d1", "2027-03-31")).toBe(a);
  });

  it("without a period (or with anything that is not a calendar day) the key is unchanged", () => {
    expect(notificationDedupeKey("document_expiring", "d1")).toBe("document_expiring:d1");
    expect(notificationDedupeKey("document_expiring", "d1", "soon")).toBe("document_expiring:d1");
    expect(notificationDedupeKey("job_alert", "x")).toBe("job_alert:x");
  });

  it("the window opens the configured number of days before the end of the last valid day", () => {
    const opens = expiryWindowOpens("2027-03-31");
    expect(new Date(opens).toISOString()).toBe(
      new Date(Date.parse("2027-03-31T23:59:59Z") - DOCUMENT_EXPIRING_WINDOW_DAYS * 86_400_000).toISOString(),
    );
  });
});

describe("both expiry emitters use the period and respect the earlier key", () => {
  const src = readFileSync(resolve(__dirname, "event-emitters.ts"), "utf8");
  it("worker and organization documents pass their validity end as the period", () => {
    expect(src).toContain("dedupePeriod: doc.until,");
    expect(src).toContain("dedupePeriod: until,");
  });
  it("a reminder already sent for this period under the earlier key is not repeated", () => {
    expect(src).toContain("const announced = await announcedUnderEarlierKey(admin, recipient, expiring);");
    expect(src).toContain("(await announcedUnderEarlierKey(admin, recipient, [{ id: row.id, until }])).has(row.id)");
  });
});
