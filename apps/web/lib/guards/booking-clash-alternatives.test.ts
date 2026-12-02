import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * ROW 3.35 — overlap -> warning -> ALTERNATIVES -> override -> audit.
 *
 * When an accept comes back as a clash, both accept doors (the bookings list
 * and the conversation card) show the warning and the deliberate override.
 * The alternatives sit beside the override: the calendar where the clashing
 * booking lives, and the ordinary decline step. None is chosen for the
 * person, and cancelling the decline returns to the clash, not to the plain
 * offer whose accept can only clash again.
 */

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf-8");

const BUTTONS = read("components/app/booking-respond-buttons.tsx");
const CARD = read("components/app/conversation/worker-booking-action.tsx");

function branch(src: string, head: string, nextHead: string): string {
  const at = src.indexOf(head);
  const end = src.indexOf(nextHead, at + head.length);
  expect(at, `missing ${head}`).toBeGreaterThan(-1);
  expect(end, `missing ${nextHead}`).toBeGreaterThan(at);
  return src.slice(at, end);
}

describe("bookings list: the clash offers its alternatives", () => {
  const conflict = branch(BUTTONS, 'if (state.kind === "conflict")', "\n  return (");

  it("keeps the warning and the deliberate override", () => {
    expect(conflict).toContain('data-testid="booking-conflict"');
    expect(conflict).toContain('data-testid="booking-accept-anyway"');
  });

  it("links the calendar with the existing label", () => {
    expect(conflict).toContain('href="/dashboard/planning"');
    expect(conflict).toContain('t("actions.planning")');
  });

  it("offers the ordinary decline step, opened only by the person", () => {
    expect(conflict).toContain('data-testid="booking-conflict-decline-open"');
    expect(conflict).toContain("onClick={() => setDeclineOpen(true)}");
    expect(conflict).toContain("declineForm()");
  });
});

describe("conversation card: the clash offers its alternatives", () => {
  const conflict = branch(CARD, 'if (phase.kind === "conflict")', 'if (phase.kind === "done")');

  it("keeps the override and adds the calendar and decline", () => {
    expect(conflict).toContain('testId="conversation-booking-accept-anyway"');
    expect(conflict).toContain('testId="conversation-booking-conflict-calendar"');
    expect(conflict).toContain('router.push("/dashboard/planning")');
    expect(conflict).toContain('testId="conversation-booking-conflict-decline"');
    expect(conflict).toContain('beginConfirm("declined")');
  });

  it("only one primary action: none of the alternatives is primary", () => {
    expect(conflict).not.toMatch(/tone="primary"/);
  });

  it("cancelling a later step returns to the clash, not the plain offer", () => {
    expect(CARD).toMatch(/setClashSeen\(true\);\s*setPhase\(\{ kind: "conflict" \}\)/);
    expect(CARD).toMatch(/clashSeen\s*\?\s*\{ kind: "conflict" \}/);
  });
});
