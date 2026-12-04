import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { bookingClashCalendarHref, firstClashDay } from "@/lib/booking/clash-calendar-href";
import { rememberedClash, searchWithClash, searchWithoutClash } from "@/lib/booking/clash-memory";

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
const PAGE = read("app/[locale]/dashboard/bookings/page.tsx");
const CHAT = read("components/app/conversation/chat/conversation-chat.tsx");
const DASH = read("app/[locale]/dashboard/page.tsx");
const ACTIONS = read("lib/booking/booking-actions.ts");
const EXECUTORS = read("lib/conversation/worker-executors.ts");

const DAY = "/dashboard/planning?view=day&date=";
const PLANNING = read("app/[locale]/dashboard/planning/page.tsx");

describe("the calendar door opens the DAY of the clash", () => {
  it("uses the calendar's own day view and date parameter for the offered start date", () => {
    expect(bookingClashCalendarHref("2026-12-17")).toBe(`${DAY}2026-12-17`);
  });
  it("the planning page reads those parameters: ?view=day shows the items of ?date", () => {
    expect(PLANNING).toContain("const anchor = parseIsoDay(rawDate) ?? today;");
    expect(PLANNING).toContain('const dayItems = view === "day" ? itemsForDay(visibleItems, anchor) : null;');
  });
  it("falls back to the calendar's default view without a usable date", () => {
    expect(bookingClashCalendarHref(null)).toBe("/dashboard/planning");
    expect(bookingClashCalendarHref("17.12.2026")).toBe("/dashboard/planning");
  });
  it("opens the first clashing day itself when it is known", () => {
    expect(bookingClashCalendarHref("2026-12-17", "2027-01-15")).toBe(`${DAY}2027-01-15`);
    expect(bookingClashCalendarHref("2026-12-17", null)).toBe(`${DAY}2026-12-17`);
    expect(bookingClashCalendarHref("2026-12-17", "bad")).toBe(`${DAY}2026-12-17`);
  });
});

describe("the first clashing day is where the overlap starts", () => {
  const offer = { startDate: "2026-12-17", endDate: "2027-01-20" };
  it("an offer from 17 Dec to 20 Jan clashing on 15 Jan starts the clash on 15 Jan", () => {
    expect(firstClashDay(offer, [{ startDate: "2027-01-15", endDate: "2027-01-30" }])).toBe("2027-01-15");
  });
  it("a booking that began before the offer clashes from the offer's start", () => {
    expect(firstClashDay(offer, [{ startDate: "2026-12-01", endDate: "2026-12-20" }])).toBe("2026-12-17");
  });
  it("takes the earliest overlap and ignores bookings that do not overlap", () => {
    expect(
      firstClashDay(offer, [
        { startDate: "2027-02-01", endDate: "2027-02-10" },
        { startDate: "2027-01-18", endDate: null },
        { startDate: "2027-01-05", endDate: "2027-01-06" },
        { startDate: "2026-11-01", endDate: "2026-12-16" },
      ]),
    ).toBe("2027-01-05");
  });
  it("an offer without an end occupies its start day only", () => {
    expect(firstClashDay({ startDate: "2026-12-17" }, [{ startDate: "2026-12-18" }])).toBeNull();
    expect(firstClashDay({ startDate: "2026-12-17" }, [{ startDate: "2026-12-10", endDate: "2026-12-17" }])).toBe("2026-12-17");
  });
  it("is null without a usable offer start", () => {
    expect(firstClashDay({ startDate: null }, [{ startDate: "2026-12-18" }])).toBeNull();
  });
});

describe("the clash carries its first day from the server", () => {
  it("the accept's conflict result is enriched with the first clashing day", () => {
    expect(ACTIONS).toMatch(/clashFrom\?: string;/);
    expect(ACTIONS).toContain("firstClashDay(");
    expect(ACTIONS).toMatch(/res\.kind !== "conflict" \|\| input\.decision !== "accepted"/);
  });
  it("reads only bookings that overlap the offer, so the cap applies to relevant rows", () => {
    expect(ACTIONS).toContain('.lte("start_date", offerEnd)');
    expect(ACTIONS).toContain(
      ".or(`expected_end_date.gte.${o.start_date},and(expected_end_date.is.null,start_date.gte.${o.start_date})`)",
    );
    expect(ACTIONS).toContain(".limit(CLASH_READ_CAP);");
  });
  it("at the cap it still uses the earliest returned overlap: rows come earliest start first", () => {
    expect(ACTIONS).not.toContain("if ((rows ?? []).length >= CLASH_READ_CAP) return null;");
    expect(ACTIONS).toMatch(/\.order\("start_date", \{ ascending: true \}\)\s*\.limit\(CLASH_READ_CAP\);/);
    // 200 overlapping rows: the earliest one read is still a real clash day.
    const offer = { startDate: "2027-01-01", endDate: "2027-12-31" };
    const capped = Array.from({ length: 200 }, (_, i) => ({
      startDate: `2027-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`,
      endDate: null,
    }));
    expect(firstClashDay(offer, capped)).toBe("2027-01-01");
  });
  it("the conversation executor passes it on", () => {
    expect(EXECUTORS).toContain("clashFrom: r.clashFrom");
  });
});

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

  it("links the calendar on the clash's day with the existing label", () => {
    expect(conflict).toContain("href={bookingClashCalendarHref(startDate, state.clashFrom)}");
    expect(BUTTONS).toContain('setState({ kind: "conflict", clashFrom: res.clashFrom })');
    expect(conflict).toContain('t("actions.planning")');
    expect(BUTTONS).toContain("startDate?: string | null;");
    expect(PAGE).toContain("startDate={row.startDate}");
  });

  it("a clash closes the accept confirmation, so a failed decline shows only the decline form", () => {
    expect(BUTTONS).toMatch(/setAcceptOpen\(false\);\s*setState\(\{ kind: "conflict", clashFrom: res\.clashFrom \}\)/);
  });

  it("offers the ordinary decline step, opened only by the person", () => {
    expect(conflict).toContain('data-testid="booking-conflict-decline-open"');
    expect(conflict).toContain("onClick={() => setDeclineOpen(true)}");
    expect(conflict).toContain("declineForm()");
  });

  it("a failed decline keeps the clash, its calendar link and override, and says it failed", () => {
    expect(BUTTONS).toMatch(/if \(prior\) setState\(\{ \.\.\.prior, failed \}\)/);
    expect(BUTTONS).toMatch(/needs-migration"\) \{\s*failWith\("unavailable"\)/);
    expect(BUTTONS).toMatch(/\} else \{\s*failWith\("error"\);/);
    expect(conflict).toContain("failedNotice(state.failed)");
  });
});

describe("conversation card: the clash offers its alternatives", () => {
  const conflict = branch(CARD, 'if (phase.kind === "conflict")', 'if (phase.kind === "done")');

  it("keeps the override and adds the calendar and decline", () => {
    expect(conflict).toContain('testId="conversation-booking-accept-anyway"');
    expect(conflict).toContain('testId="conversation-booking-conflict-calendar"');
    expect(conflict).toContain("router.push(bookingClashCalendarHref(startDate, clashFrom))");
    expect(CARD).toContain("setClashFrom(res.clashFrom ?? null)");
    expect(CHAT).toContain("startDate={o.startDate}");
    expect(DASH).toContain("startDate: b.startDate ?? null,");
    expect(conflict).toContain('testId="conversation-booking-conflict-decline"');
    expect(conflict).toContain('beginConfirm("declined")');
  });

  it("only one primary action: none of the alternatives is primary", () => {
    expect(conflict).not.toMatch(/tone="primary"/);
  });

  it("cancelling a later step returns to the clash, not the plain offer", () => {
    expect(CARD).toMatch(/setClashSeen\(true\);\s*setPhase\(\{ kind: "conflict" \}\)/);
    expect(CARD).toMatch(/else if \(clashSeen\) setPhase\(\{ kind: "conflict"/);
    expect(CARD).toContain("onClick={() => settle()}");
  });

  it("a failed decline (or a failed confirmation step) returns to the clash with the failure said", () => {
    expect(CARD).toContain("settle(labels.errorGeneric);");
    expect(CARD).toContain("settle(message);");
    expect(conflict).toContain("phase.error ?");
    expect(CARD).not.toMatch(/setPhase\(\{ kind: "error", message: labels\.errorGeneric \}\)/);
  });
});

describe("the clash survives the calendar and a reload (URL memory)", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";

  it("remembers the offer and its first clashing day, and reads them back", () => {
    const s = searchWithClash("?view=incoming-pending", A, "2027-01-15");
    expect(s).toBe(`?view=incoming-pending&clash=${A}%7E2027-01-15`);
    expect(rememberedClash(s, A)).toEqual({ clashFrom: "2027-01-15" });
    expect(rememberedClash(s, B)).toBeNull();
  });
  it("without a known day it remembers the clash alone; a bad day is dropped", () => {
    expect(rememberedClash(searchWithClash("", A, null), A)).toEqual({ clashFrom: null });
    expect(rememberedClash(`?clash=${A}~bad`, A)).toEqual({ clashFrom: null });
  });
  it("keeps other offers' clashes and replaces this offer's older one", () => {
    const both = searchWithClash(searchWithClash("", A, "2027-01-15"), B, null);
    const again = searchWithClash(both, A, "2027-02-01");
    expect(rememberedClash(again, A)).toEqual({ clashFrom: "2027-02-01" });
    expect(rememberedClash(again, B)).toEqual({ clashFrom: null });
    expect(new URLSearchParams(again).getAll("clash")).toHaveLength(2);
  });
  it("accepting or declining forgets only that offer", () => {
    const both = searchWithClash(searchWithClash("?x=1", A, "2027-01-15"), B, null);
    const left = searchWithoutClash(both, A);
    expect(rememberedClash(left, A)).toBeNull();
    expect(rememberedClash(left, B)).toEqual({ clashFrom: null });
    expect(searchWithoutClash(searchWithClash("", A, null), A)).toBe("");
  });
  it("both doors remember the clash, restore it on load and forget it on an answer", () => {
    for (const src of [BUTTONS, CARD]) {
      expect(src).toContain("readClashFromUrl(bookingId)");
      expect(src).toContain("rememberClashInUrl(bookingId, res.clashFrom");
      expect(src).toContain("forgetClashInUrl(bookingId);");
    }
    expect(BUTTONS).toMatch(/s\.kind === "idle" \? \{ kind: "conflict", clashFrom: kept\.clashFrom/);
    expect(CARD).toMatch(/setClashSeen\(true\);\s*setClashFrom\(kept\.clashFrom\);/);
  });
});
