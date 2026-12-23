/**
 * The orders-bookings production walk proves an acknowledged booking clash
 * (#2795) against an EARLIER synthetic booking, which it only reads. Those
 * witnesses' dates pass, and nothing else creates new future ones, so a walk
 * that REQUIRED one would fail one day on correct software and skip every
 * later step. The walk must fall back to a free day (its booking then becomes
 * the next run's witness) and prove plain acceptance there.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(__dirname, "..", "..", "tests", "e2e", "prod-orders-bookings.spec.ts"), "utf8");

describe("the booking walk never depends on a previous run's future date", () => {
  it("a missing witness is not a failure", () => {
    expect(src).toContain("async function knownSyntheticOverlapDay(): Promise<string | null>");
    expect(src).toContain("if (!prior) return null;");
    expect(src).not.toContain("a prior synthetic Gama booking is required");
  });

  it("O-4 proposes a free day when no witness remains", () => {
    expect(src).toContain("acceptedBookingDay = (await knownSyntheticOverlapDay()) ?? (await firstFreeDay(21));");
  });

  it("O-5 proves plain acceptance then, and the acknowledged clash otherwise", () => {
    const o5 = src.slice(src.indexOf('test("O-5 (5.13).'), src.indexOf('test("O-6 (5.13).'));
    expect(o5).toMatch(/if \(!overlapBookingId\) \{[\s\S]*clash_acknowledged: false[\s\S]*\} else \{[\s\S]*booking-accept-anyway[\s\S]*clash_acknowledged: true/);
  });

  it("the witness is the latest one, read and never changed", () => {
    expect(src).toContain("order=start_date.desc");
    const lookup = src.slice(src.indexOf("async function knownSyntheticOverlapDay"), src.indexOf("async function submitNeed"));
    expect(lookup).not.toMatch(/method:\s*"(PATCH|POST|DELETE)"/);
  });
});
