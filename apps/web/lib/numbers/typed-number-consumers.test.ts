import { describe, expect, it } from "vitest";

import { COMPANY_FORMS } from "@/lib/conversation/company-forms";
import { WORKER_FORMS, wholeNumberField } from "@/lib/conversation/worker-forms";
import { EMPTY_ADVANCED_DEMAND_STATE, buildStructuredV2Input } from "@/lib/demand/structured-demand-form";
import { parseAmountToCents } from "@/lib/demand/structured-demand-v2";
import { parseVatPercentInput } from "@/lib/estimate/vat-display-v1";
import { parseMajorToMinor } from "@/lib/finance/invoice-currency";
import { parseAmountInputToCents } from "@/lib/finance/finance-model";
import { parseRowTime } from "@/lib/journal/compact-edit-model";
import { draftFactsKeyOfFields } from "@/lib/journal/journal-write-core";
import { parseHours } from "@/lib/work-hours/allocations-model";

/** Every place that stores a typed figure reads the comma as the decimal sign. */
describe("a typed figure reaches storage unchanged, or is refused", () => {
  it("money", () => {
    for (const parse of [parseAmountToCents, parseAmountInputToCents, (s: string) => parseMajorToMinor(s, "EUR")]) {
      expect(parse("20,4")).toBe(2040);
      expect(parse("20.4")).toBe(2040);
      expect(parse("1 250,50")).toBe(125_050);
      expect(parse("1.250,50")).toBe(125_050);
      expect(parse("1,250")).toBeNull();
      expect(parse("12 50")).toBeNull();
    }
    expect(parseVatPercentInput("5,5")).toBe(5.5);
  });

  it("hours", () => {
    expect(parseHours("7,5")).toEqual({ ok: true, hours: 7.5 });
    expect(parseHours("7 5")).toEqual({ ok: false, problem: "not-a-number" });
    expect(parseRowTime({ timeValue: "7,5", timeUnit: "hours" })?.value).toBe(7.5);
    expect(parseRowTime({ timeValue: "7,5,5", timeUnit: "hours" })).toBeNull();
    const key = (quantity: string) => draftFactsKeyOfFields({ quantity, unit_slug: "hours" });
    expect(key("7,5")).toBe(key("7.5"));
    expect(key("7,5")).not.toBe(key("75"));
  });

  it("a structured need", () => {
    const wire = buildStructuredV2Input({
      ...EMPTY_ADVANCED_DEMAND_STATE,
      compMin: "20,4",
      hoursPerWeek: "37,5",
      minGuaranteedHours: "32",
      accommodationState: "provided_free",
      distanceKm: "2,5",
    }) as { time: Record<string, unknown>; compensation: Record<string, unknown>; accommodation: Record<string, unknown> };
    expect(wire.compensation.min_cents).toBe(2040);
    expect(wire.accommodation.distance_km).toBe(2.5);
    // Whole hours only: never 375 and never 37.
    expect(wire.time).toEqual({ min_guaranteed_hours: 32 });
  });

  it("a conversation form hands an unreadable whole number to the schema as typed", () => {
    expect(wholeNumberField("")).toBeNull();
    expect(wholeNumberField("1 250")).toBe(1250);
    expect(wholeNumberField("7,5")).toBe("7,5");
    const build = (id: string) => [...WORKER_FORMS, ...COMPANY_FORMS].find((f) => f.actionId === id)!.build;
    expect(build("company.create-demand")({ description: "x", teamSize: "7,5" }).teamSize).toBe("7,5");
    expect(build("worker.add-achievement")({ title: "x", achievedYear: "2020,5" }).achievedYear).toBe("2020,5");
  });
});
