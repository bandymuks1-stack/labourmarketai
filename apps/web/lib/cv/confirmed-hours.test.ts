import { describe, expect, it } from "vitest";

import { confirmedHoursRows } from "./confirmed-hours";

const line = (key: string, to: string) => ({ key, to }) as never;
const counted = (key: string, confirmed: number) => ({ key, byState: { confirmed } }) as never;

describe("the records behind the confirmed hours", () => {
  const read = {
    lines: [line("a", "2026-01-01"), line("b", "2026-02-01"), line("c", "2026-03-01")],
    ledger: { lines: [counted("a", 8), counted("b", 90), counted("c", 0)] } as never,
    hours: { total: 98 } as never,
  };

  it("lists what the ledger counts, newest first", () => {
    expect(confirmedHoursRows(read).map((r) => [r.line.key, r.hours])).toEqual([["b", 90], ["a", 8]]);
  });

  it("lists nothing when the total could not be read: the same hours may stand in two lines", () => {
    expect(confirmedHoursRows({ ...read, hours: null })).toEqual([]);
  });
});
