import { describe, expect, it } from "vitest";

import { CONFIRMED_HOURS_STEPS, confirmedHoursStanding } from "./confirmed-hours-steps";

describe("the steps of confirmed hours", () => {
  it("is the one list, ascending", () => {
    expect([...CONFIRMED_HOURS_STEPS]).toEqual([100, 500, 1000, 2000, 5000, 10000]);
  });

  it("below the first step there is no step, and the distance to it is a plain figure", () => {
    expect(confirmedHoursStanding(0)).toEqual({ step: null, nextStep: 100, hoursToNextStep: 100 });
    expect(confirmedHoursStanding(99.5)).toEqual({ step: null, nextStep: 100, hoursToNextStep: 0.5 });
  });

  it("a step is reached at its figure, not before", () => {
    expect(confirmedHoursStanding(100)).toEqual({ step: 100, nextStep: 500, hoursToNextStep: 400 });
    expect(confirmedHoursStanding(499.99)).toEqual({ step: 100, nextStep: 500, hoursToNextStep: 0.01 });
    expect(confirmedHoursStanding(500)).toEqual({ step: 500, nextStep: 1000, hoursToNextStep: 500 });
    expect(confirmedHoursStanding(4321.25)).toEqual({ step: 2000, nextStep: 5000, hoursToNextStep: 678.75 });
  });

  it("after the last step nothing is promised", () => {
    expect(confirmedHoursStanding(10000)).toEqual({ step: 10000, nextStep: null, hoursToNextStep: null });
    expect(confirmedHoursStanding(25000)).toEqual({ step: 10000, nextStep: null, hoursToNextStep: null });
  });

  it("an unknown figure has no standing: unknown is never zero", () => {
    expect(confirmedHoursStanding(null)).toBeNull();
    expect(confirmedHoursStanding(undefined)).toBeNull();
    expect(confirmedHoursStanding(Number.NaN)).toBeNull();
  });
});
