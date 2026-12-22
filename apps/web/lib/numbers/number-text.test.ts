import { describe, expect, it } from "vitest";

import {
  afterKey,
  decimalsToHold,
  fitsNumberRule,
  normalizeNumberText,
  parseTypedInteger,
  parseTypedNumber,
  readNumberText,
  writeNumberText,
} from "./number-text";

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

  it("refuses one sign and three digits: 1.25 to one person, 1250 to another", () => {
    for (const raw of ["1,250", "1.250", "12,500", "125.000", "-1,250", " 1,250 "]) {
      expect(parseTypedNumber(raw), raw).toBeNull();
      expect(parseTypedNumber(raw, 2), raw).toBeNull();
    }
    // No thousands are written this way, so these are read.
    expect(parseTypedNumber("0,125")).toBe(0.125);
    expect(parseTypedNumber("1250,125")).toBe(1250.125);
    expect(parseTypedNumber("1 250,125")).toBe(1250.125);
    expect(parseTypedNumber("1,2505")).toBe(1.2505);
    // Three digits by nature: a dinar amount, a percent.
    expect(parseTypedNumber("12,500", 3)).toBe(12.5);
  });

  it("a stored number survives the way through a field or a form post", () => {
    for (const n of [0, 7, 7.5, 1.125, 12.375, -1.125, 0.125, 1250.125, 8.3333, 1000]) {
      expect(parseTypedNumber(writeNumberText(n)), String(n)).toBe(n);
    }
    expect(writeNumberText(1.125)).toBe("1.1250");
    expect(writeNumberText(7.5)).toBe("7.5");
    expect(writeNumberText(NaN)).toBe("");
    expect(decimalsToHold("", 2)).toBe(2);
    expect(decimalsToHold("7.5", 2)).toBe(2);
    expect(decimalsToHold("8.3333", 2)).toBe("any");
  });

  it("a rule is the reader and the limits together", () => {
    const hours = { decimals: 0, min: 1, max: 80 } as const;
    for (const ok of ["", " ", "1", "80"]) expect(fitsNumberRule(ok, hours), ok).toBe(true);
    for (const no of ["0", "81", "-5", "37,5", "8h"]) expect(fitsNumberRule(no, hours), no).toBe(false);
  });

  it("only the digit after a lone zero replaces it", () => {
    expect(afterKey("0", "05")).toBe("5");
    expect(afterKey("0", "00")).toBe("0");
    expect(afterKey("0", "0,")).toBe("0,");
    // "105": the first digit is deleted on the way to "205".
    expect(afterKey("105", "05")).toBe("05");
    expect(afterKey("05", "205")).toBe("205");
    expect(afterKey("1000", "000")).toBe("000");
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
