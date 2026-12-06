import { describe, expect, it } from "vitest";

import { MIN_PASSWORD, passwordRuleProblem } from "./password-rules";

describe("passwordRuleProblem — one rule for sign-up and reset", () => {
  it("refuses only a password shorter than the minimum", () => {
    expect(passwordRuleProblem("Ab1!")).toBe("short");
    expect(passwordRuleProblem("a".repeat(MIN_PASSWORD - 1))).toBe("short");
  });

  it("never asks for a character class the server may not require", () => {
    // The live server's character rule is not recorded in the repository; the
    // server names it in its weak_password answer (lib/auth-errors.ts).
    expect(passwordRuleProblem("abcdefgh")).toBeNull();
    expect(passwordRuleProblem("ABCDEFGH")).toBeNull();
    expect(passwordRuleProblem("Abcdefg1!")).toBeNull();
  });
});
