import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * When a company changes the dates of a booking the worker had ACCEPTED, the
 * booking reopens and the worker decides again. The web bookings page says
 * which dates they had agreed to (`bookings.termsChanged`, from
 * `BookingRow.changedFrom`); the phone's Offers screen reads the same
 * `booking.list` answer and must say it too, or a reopened booking looks like
 * a brand-new offer.
 */
const REPO = join(__dirname, "..", "..", "..", "..");
const read = (...p: string[]) => readFileSync(join(REPO, ...p), "utf8");
const offers = read("apps", "mobile", "src", "screens", "offers.tsx");
const shapes = read("apps", "mobile", "src", "capability-shapes.ts");
const messages = read("apps", "mobile", "src", "i18n", "messages.ts");
const bookingActions = read("apps", "web", "lib", "booking", "booking-actions.ts");
const MOBILE_LOCALES = ["en", "lt", "ru", "nl", "de", "pl", "sv", "da"] as const;

describe("the phone names changed booking terms", () => {
  it("the web's booking row still carries changedFrom with the same fields", () => {
    expect(bookingActions).toMatch(/changedFrom: \{ startDate: string \| null; expectedEndDate: string \| null \} \| null;/);
  });

  it("the phone's booking shape reads changedFrom, optional for an older server", () => {
    expect(shapes).toMatch(/readonly changedFrom\?: \{ readonly startDate: string \| null; readonly expectedEndDate: string \| null \} \| null;/);
  });

  it("the offer summary renders the previous dates", () => {
    const summary = offers.slice(offers.indexOf("function BookingSummary("));
    expect(summary).toContain("offer.changedFrom ?");
    expect(summary).toContain('testID="offers-terms-changed"');
    expect(summary).toContain('t("offers.termsChanged").replace("{previous}", previousDates(offer.changedFrom))');
  });

  it("every active locale on the phone matches the web sentence", () => {
    const occurrences = messages.match(/"offers\.termsChanged": /g) ?? [];
    expect(occurrences.length).toBe(MOBILE_LOCALES.length);
    for (const locale of MOBILE_LOCALES) {
      const web = (JSON.parse(read("apps", "web", "messages", `${locale}.json`)) as { bookings: { termsChanged: string } })
        .bookings.termsChanged;
      expect(messages, locale).toContain(`"offers.termsChanged": ${JSON.stringify(web)},`);
    }
  });
});
