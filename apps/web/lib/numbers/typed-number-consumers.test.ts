import { describe, expect, it } from "vitest";

import { COMPANY_FORMS } from "@/lib/conversation/company-forms";
import { WORKER_FORMS, wholeNumberField } from "@/lib/conversation/worker-forms";
import {
  DEMAND_NUMBER_FIELDS,
  EMPTY_ADVANCED_DEMAND_STATE,
  buildStructuredV2Input,
  firstWrongDemandNumber,
} from "@/lib/demand/structured-demand-form";
import { parseAmountToCents, sanitizeStructuredDemandV2 } from "@/lib/demand/structured-demand-v2";
import { packDecimals, type AreaQuantityInputs } from "@/lib/estimate/packs/area-quantity-v1";
import { parseVatPercentInput } from "@/lib/estimate/vat-display-v1";
import { parseMajorToMinor } from "@/lib/finance/invoice-currency";
import { parseAmountInputToCents } from "@/lib/finance/finance-model";
import { buildCompactSaveFields, deriveCompactRows, parseRowTime } from "@/lib/journal/compact-edit-model";
import { draftFactsKeyOfFields } from "@/lib/journal/journal-write-core";
import { parseTypedNumber } from "@/lib/numbers/number-text";
import { parseHours } from "@/lib/work-hours/allocations-model";
import { shiftPatternFromForm } from "@/lib/planning/shift-pattern";
import { parseMaxTripDays } from "@/lib/worker/availability-prefs-model";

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
    expect(parseVatPercentInput("9,975")).toBe(9.975);
    expect(parseMajorToMinor("12,345", "KWD")).toBe(12_345);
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

  it("the need form finds every number it would lose, in the state", () => {
    const state = (patch: object) => ({ ...EMPTY_ADVANCED_DEMAND_STATE, accommodationState: "offered", ...patch });
    expect(firstWrongDemandNumber(EMPTY_ADVANCED_DEMAND_STATE)).toBeNull();
    for (const [name, { section, rule }] of Object.entries(DEMAND_NUMBER_FIELDS)) {
      expect(firstWrongDemandNumber(state({ [name]: "1.250" })), name).toBe(section);
      expect(firstWrongDemandNumber(state({ [name]: "-5" })), name).toBe(section);
      expect(firstWrongDemandNumber(state({ [name]: String(rule.max! + 1) })), name).toBe(section);
      // What the check lets through, the schema keeps.
      for (const edge of [rule.min!, rule.max!]) {
        const s = state({ [name]: String(edge) });
        expect(firstWrongDemandNumber(s), `${name} ${edge}`).toBeNull();
        if (name === "guaranteedBase") continue; // compared with the minimum pay as well
        expect(sanitizeStructuredDemandV2(buildStructuredV2Input(s)), `${name} ${edge}`).not.toBeNull();
      }
    }
    const deductions = [{ kind: "transport" as const, amount: "1,250", period: "" as const }];
    expect(firstWrongDemandNumber(state({ deductions }))).toBe("compensation");
    expect(firstWrongDemandNumber(state({ compMin: "20,4", hoursPerWeek: "40" }))).toBeNull();
  });

  it("a figure left in a hidden accommodation field neither holds the need nor costs it its pay", () => {
    const s = { ...EMPTY_ADVANCED_DEMAND_STATE, compMin: "20,4", accommodationState: "not_offered", distanceKm: "999" };
    expect(firstWrongDemandNumber(s)).toBeNull();
    expect(sanitizeStructuredDemandV2(buildStructuredV2Input(s))?.compensation?.min_cents).toBe(2040);
  });

  it("whole numbers read the same in the browser and on the server", () => {
    expect(parseMaxTripDays("7,")).toEqual({ ok: true, value: 7 });
    expect(parseMaxTripDays("7,5")).toEqual({ ok: false });
    expect(parseMaxTripDays("1 000")).toEqual({ ok: true, value: 1000 });
    const cycle = (cycleOn: unknown) => shiftPatternFromForm({ repeat: "cycle", cycleOn, cycleOff: "2", cycleOffset: "" });
    expect(cycle("4,")).toEqual({ ok: true, pattern: { kind: "cycle", on: 4, off: 2, offset: 0 } });
    for (const no of ["4,5", "", "-4", "x"]) expect(cycle(no), no).toEqual({ ok: false });
    expect(shiftPatternFromForm({ repeat: "weekly", weekdays: ["1", 5] })).toEqual({
      ok: true,
      pattern: { kind: "weekly", days: [1, 5] },
    });
  });

  it("an untouched journal entry keeps a finer stored number", () => {
    const activity = { index: 1, rawPhrase: "x", activityLabel: "x", userLabel: null, time: { value: 1.125, unitSlug: "hours" }, source: "worker_input" };
    const { rows } = deriveCompactRows({ activities: [activity], skillSlugs: [], time: null } as never, []);
    expect(parseRowTime(rows[0]!)?.value).toBe(1.125);
    const base = { text: "x", workDate: "2026-12-01", engagementContextId: "", rows: [], removedSkillSlugs: [], looseTimeValue: "", looseTimeUnit: "hours" as const, quantityUnit: "kilograms", directionSlug: "", siteName: "", institutionName: "", topic: "", moduleFields: {} };
    const posted = buildCompactSaveFields({ ...base, quantityValue: "1.1250" }).quantity!;
    expect(draftFactsKeyOfFields({ quantity: posted, unit_slug: "kilograms" })).toContain("|1.125|");
    // Typed, the same digits are doubtful: nothing is posted.
    expect(buildCompactSaveFields({ ...base, quantityValue: "1,125" }).quantity).toBeUndefined();
  });

  it("an hour norm, a coverage and a length of the calculator keep three digits", () => {
    const read = (key: keyof AreaQuantityInputs, raw: string) => parseTypedNumber(raw, packDecimals(key));
    for (const key of ["labourHoursPerM2", "coveragePerPackageM2", "lengthM", "heightM"] as const) {
      expect(read(key, "0,125"), key).toBe(0.125);
      expect(read(key, "1,250"), key).toBe(1.25);
      expect(read(key, "1 250"), key).toBe(1250);
      expect(read(key, "0,1255"), key).toBeNull();
    }
    for (const key of ["netAreaM2", "openingsAreaM2", "pricePerPackage", "crewSize", "wastePercent"] as const) {
      expect(read(key, "1,250"), key).toBeNull();
    }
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
