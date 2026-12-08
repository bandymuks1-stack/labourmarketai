import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { mapKind } from "@/lib/conversation/executor-contract";

/**
 * PHONE OFFERS: A DATE CLASH IS NAMED AND NEVER RE-SENT (row 3.35 on the phone).
 *
 * The web executor answers an accept whose dates overlap already-accepted
 * work with the code `conflict` (mapKind). The phone's Offers screen matched
 * only /clash|overlap/, so it showed a generic failure and kept both the
 * retry and the confirm button — each of which could only clash again. Now it
 * names the clash, drops both, and offers declining through its own preview.
 */

const REPO = resolve(__dirname, "../../../..");
const OFFERS = readFileSync(resolve(REPO, "apps/mobile/src/screens/offers.tsx"), "utf8");

describe("the phone reads the server's clash code", () => {
  it("the web executor's code for a clash is `conflict`", () => {
    expect(mapKind("conflict")).toBe("conflict");
  });

  it("the Offers screen recognises `conflict` as a clash", () => {
    const m = OFFERS.match(/const isBookingClash = \(code: string\): boolean => (\/.+\/)\.test\(code\);/);
    expect(m, "isBookingClash is defined").not.toBeNull();
    const body = m![1].slice(1, -1);
    const re = new RegExp(body);
    expect(re.test("conflict")).toBe(true);
    expect(re.test("booking_clash")).toBe(true);
    expect(re.test("stale_confirmation")).toBe(false);
    expect(re.test("not_found")).toBe(false);
  });

  it("the clash sentence uses that recogniser", () => {
    expect(OFFERS).toMatch(/isBookingClash\(code\)\s*\?\s*t\("offers\.clash"\)/);
  });
});

describe("a clashed accept is never re-sent", () => {
  it("no retry and no confirm while clashed", () => {
    expect(OFFERS).toMatch(/retry=\{\s*clashed\s*\?\s*undefined/);
    expect(OFFERS).toMatch(/\{!preparing && !clashed \? \(/);
  });

  it("declining is offered through its own preview", () => {
    expect(OFFERS).toContain('testID="offers-clash-decline"');
    expect(OFFERS).toContain('prepare({ kind: "booking", offer: clashAnswer.offer, decision: "declined" })');
  });

  it("only an ACCEPT of a BOOKING counts as clashed", () => {
    const fn = OFFERS.slice(OFFERS.indexOf("function clashedAccept("), OFFERS.indexOf("function datesOf("));
    expect(fn).toContain('flow.kind === "send_failed"');
    expect(fn).toContain('flow.answer.kind === "booking"');
    expect(fn).toContain('flow.answer.decision === "accepted"');
    expect(fn).toContain('flow.failure.kind === "capability_refused"');
  });
});
