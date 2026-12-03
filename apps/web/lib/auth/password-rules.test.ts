import { describe, expect, it } from "vitest";

import { MIN_PASSWORD, passwordRuleProblem } from "./password-rules";

describe("passwordRuleProblem — one rule for sign-up and reset", () => {
  it("names the first unmet rule", () => {
    expect(passwordRuleProblem("Ab1!")).toBe("short");
    expect(passwordRuleProblem("abcdefg1!")).toBe("uppercase");
    expect(passwordRuleProblem("Abcdefgh!")).toBe("number");
    expect(passwordRuleProblem("Abcdefg1")).toBe("special");
  });

  it("accepts a password that meets every rule", () => {
    expect(passwordRuleProblem("Abcdefg1!")).toBeNull();
    expect("Abcdefg1!".length).toBeGreaterThanOrEqual(MIN_PASSWORD);
  });
});
