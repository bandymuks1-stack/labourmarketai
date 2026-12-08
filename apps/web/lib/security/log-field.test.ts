import { describe, expect, it } from "vitest";

import { logField } from "./log-field";

describe("logField", () => {
  it("keeps an ordinary value as it is", () => {
    expect(logField("landing_company_modal")).toBe("landing_company_modal");
    expect(logField("3f2a-11")).toBe("3f2a-11");
  });

  it("cannot start a new log line", () => {
    const out = logField("a\r\n[invitations] forged line\u2028x\u0007");
    expect(out).not.toMatch(/[\r\n\u2028\u0007]/);
    expect(out).toBe("a??[invitations] forged line?x?");
  });

  it("turns null and undefined into an empty string and cuts long values", () => {
    expect(logField(null)).toBe("");
    expect(logField(undefined)).toBe("");
    expect(logField("x".repeat(10), 4)).toBe("xxxx…");
  });
});
