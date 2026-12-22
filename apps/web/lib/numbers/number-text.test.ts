import { describe, expect, it } from "vitest";

import { normalizeNumberText, parseTypedInteger, parseTypedNumber, readNumberText } from "./number-text";

describe("a typed number is stored as typed, or refused", () => {
  it.each([
    ["20,4", 20.4],
    ["20.4", 20.4],
    ["15,0", 15],
    ["7,5", 7.5],
    ["1 250,50", 1250.5],
    ["1\u00a0250,50", 1250.5],
    ["1\u202f250", 1250],
    ["1.250,50", 1250.5],
    ["1,250.50", 1250.5],
    ["1.250.000,5", 1250000.5],
    [",5", 0.5],
    ["7,", 7],
    ["007,5", 7.5],
    ["-3,5", -3.5],
    [" 8 ", 8],
  ])("reads %j as %d", (raw, n) => {
    expect(parseTypedNumber(raw)).toBe(n);
  });

  it("never lets a comma multiply: one sign is the decimal one", () => {
    expect(parseTypedNumber("1,250")).toBe(1.25);
    // Money and hours keep two digits, so the doubtful text is refused there.
    expect(parseTypedNumber("1,250", 2)).toBeNull();
    expect(parseTypedNumber("1.250", 2)).toBeNull();
  });

  it.each(["", "  ", ",", ".", "-", "abc", "8h", "1e3", "12 50", "1,250,000", "1.2.3", "1,2.3,4", "7,5 8", "0x10"])(
    "refuses %j",
    (raw) => {
      expect(normalizeNumberText(raw)).toBeNull();
      expect(parseTypedNumber(raw)).toBeNull();
    },
  );

  it("a whole number refuses a decimal sign instead of cutting it off", () => {
    expect(parseTypedInteger("7")).toBe(7);
    expect(parseTypedInteger("1 250")).toBe(1250);
    for (const raw of ["7,5", "7.5", "15,0", "1.000", "1,000"]) expect(parseTypedInteger(raw), raw).toBeNull();
    expect(parseTypedInteger(null)).toBeNull();
    expect(parseTypedInteger(undefined)).toBeNull();
  });

  it("keeps the digits as text", () => {
    expect(readNumberText("7,50", 2)).toBe("7.50");
    expect(readNumberText("7,505", 2)).toBeNull();
    expect(readNumberText("0,125", "any")).toBe("0.125");
  });
});
