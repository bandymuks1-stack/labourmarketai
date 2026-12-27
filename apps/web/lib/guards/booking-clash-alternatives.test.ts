import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  bookingClashCalendarHref,
  firstClash,
  firstClashDay,
  planningFocusItemId,
  planningFocusNote,
} from "@/lib/booking/clash-calendar-href";
import { settledAfterFailedDecline } from "@/lib/booking/decline-failure";

/**
 * ROW 3.35 ā€” overlap -> warning -> ALTERNATIVES -> override -> audit.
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
  it("without a known clash day, opens the PLAIN calendar at the offer's start — never a day view", () => {
    expect(bookingClashCalendarHref("2026-12-17")).toBe("/dashboard/planning?date=2026-12-17");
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
    expect(bookingClashCalendarHref("2026-12-17", null)).toBe("/dashboard/planning?date=2026-12-17");
    expect(bookingClashCalendarHref("2026-12-17", "bad")).toBe("/dashboard/planning?date=2026-12-17");
  });
});

describe("a failed blocker lookup claims no clash day (review P3)", () => {
  const BLOCKER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  it("no clash day: no day view, no focus, the plain calendar at the offer start", () => {
    const href = bookingClashCalendarHref("2026-12-17", undefined, BLOCKER);
    expect(href).toBe("/dashboard/planning?date=2026-12-17");
    expect(href).not.toContain("view=day");
    expect(href).not.toContain("focus=");
  });
  it("a lookup read error returns no clash, so the conflict carries neither day nor blocker", () => {
    expect(ACTIONS).toContain("if (offerError) return null;");
    expect(ACTIONS).toContain("if (rowsError) return null;");
    expect(ACTIONS).toMatch(/const clash = await clashFromFor\(supabase, input\.bookingId\);\s*if \(!clash\) return res;/);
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
    expect(ACTIONS).toContain("firstClash(");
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
    expect(conflict).toContain("href={bookingClashCalendarHref(startDate, state.clashFrom, state.clashBookingId)}");
    expect(BUTTONS).toContain('setState({ kind: "conflict", clashFrom: res.clashFrom, clashBookingId: res.clashBookingId })');
    expect(conflict).toContain('t("actions.planning")');
    expect(BUTTONS).toContain("startDate?: string | null;");
    expect(PAGE).toContain("startDate={row.startDate}");
  });

  it("a clash closes the accept confirmation, so a failed decline shows only the decline form", () => {
    expect(BUTTONS).toMatch(/setAcceptOpen\(false\);\s*setState\(\{ kind: "conflict", clashFrom: res\.clashFrom, clashBookingId: res\.clashBookingId \}\)/);
  });

  it("offers the ordinary decline step, opened only by the person", () => {
    expect(conflict).toContain('data-testid="booking-conflict-decline-open"');
    expect(conflict).toContain("onClick={() => setDeclineOpen(true)}");
    expect(conflict).toContain("declineForm()");
  });

  it("a failed decline keeps the clash, its calendar link and override, and says it failed", () => {
    expect(BUTTONS).toMatch(/if \(prior\) setState\(\{ \.\.\.prior, failed \}\)/);
    expect(BUTTONS).toMatch(/needs-migration"\) \{\s*await failDecline\("unavailable"\)/);
    expect(BUTTONS).toMatch(/\} else \{\s*await failDecline\("error"\);/);
    // An accept failure never re-reads: it keeps the state it came from.
    expect(BUTTONS).toContain('if (decision !== "declined") return failWith(failed);');
    expect(conflict).toContain("failedNotice(state.failed)");
  });
});

describe("conversation card: the clash offers its alternatives", () => {
  const conflict = branch(CARD, 'if (phase.kind === "conflict")', 'if (phase.kind === "done")');

  it("keeps the override and adds the calendar and decline", () => {
    expect(conflict).toContain('testId="conversation-booking-accept-anyway"');
    expect(conflict).toContain('data-testid="conversation-booking-conflict-calendar"');
    expect(conflict).toContain("href={bookingClashCalendarHref(startDate, clashFrom, clashBookingId)}");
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

describe("the calendar opens in a new tab, so the clash stays on screen", () => {
  const LOCALES = ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"];
  const list = branch(BUTTONS, 'if (state.kind === "conflict")', "\n  return (");
  const card = branch(CARD, 'if (phase.kind === "conflict")', 'if (phase.kind === "done")');

  it("both doors open the calendar in a new tab and say so", () => {
    for (const src of [list, card]) {
      expect(src).toContain('target="_blank"');
      expect(src).toContain('rel="noopener noreferrer"');
      expect(src).toMatch(/<ExternalLink aria-hidden/);
    }
    expect(list).toContain('<span className="sr-only">{t("clash.opensInNewTab")}</span>');
    expect(card).toContain('<span className="sr-only">{tClash("opensInNewTab")}</span>');
    for (const loc of LOCALES) {
      const label = JSON.parse(read(`messages/${loc}.json`)).bookings?.clash?.opensInNewTab;
      expect(typeof label === "string" && label.trim() !== "", loc).toBe(true);
    }
  });

  it("the clash is not kept in the URL: no booking id or date is written to the address bar", () => {
    for (const src of [BUTTONS, CARD]) {
      expect(src).not.toContain("clash-memory");
      expect(src).not.toContain("history.replaceState");
      expect(src).not.toContain("router.push(bookingClashCalendarHref");
    }
  });
});

describe("the calendar marks the booking that blocked the offer (?focus=)", () => {
  const BLOCKER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  const OTHER = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";

  it("the first clash names the accepted booking it collides with", () => {
    const offer = { startDate: "2026-12-17", endDate: "2027-01-20" };
    expect(
      firstClash(offer, [
        { id: OTHER, startDate: "2027-01-18", endDate: null },
        { id: BLOCKER, startDate: "2027-01-05", endDate: "2027-01-06" },
      ]),
    ).toEqual({ day: "2027-01-05", bookingId: BLOCKER });
    expect(firstClash(offer, [{ id: "not-an-id", startDate: "2027-01-05" }])).toEqual({
      day: "2027-01-05",
      bookingId: null,
    });
  });

  it("the href carries focus on the clash's own day", () => {
    expect(bookingClashCalendarHref("2026-12-17", "2027-01-15", BLOCKER)).toBe(
      `${DAY}2027-01-15&focus=${BLOCKER}`,
    );
  });

  it("no focus without a clash day or with a malformed id", () => {
    expect(bookingClashCalendarHref("2026-12-17", null, BLOCKER)).toBe("/dashboard/planning?date=2026-12-17");
    expect(bookingClashCalendarHref("2026-12-17", "2027-01-15", "x' or 1=1")).toBe(`${DAY}2027-01-15`);
    expect(bookingClashCalendarHref(null, null, BLOCKER)).toBe("/dashboard/planning");
  });

  const rendered = [
    { id: `booking:${BLOCKER}`, sourceType: "booking", sourceId: BLOCKER, status: "accepted" },
    { id: `task:${OTHER}`, sourceType: "task", sourceId: OTHER, status: "open" },
  ];

  it("the page marks only a rendered booking row", () => {
    expect(planningFocusItemId(BLOCKER, rendered)).toBe(`booking:${BLOCKER}`);
  });

  it("an unknown, foreign or non-booking id marks nothing", () => {
    expect(planningFocusItemId("11111111-2222-4333-8444-555555555555", rendered)).toBeNull();
    expect(planningFocusItemId(OTHER, rendered)).toBeNull();
    expect(planningFocusItemId("booking:" + BLOCKER, rendered)).toBeNull();
    expect(planningFocusItemId(undefined, rendered)).toBeNull();
    expect(planningFocusItemId([BLOCKER], rendered)).toBeNull();
  });

  it("the day view derives the focus from its own rendered rows and reads nothing for it", () => {
    expect(PLANNING).toContain("const focusedId = dayItems ? planningFocusItemId(query.focus, dayItems) : null;");
    expect(PLANNING).toContain("focused={item.id === focusedId}");
    expect(PLANNING).toContain('aria-current={focused ? "true" : undefined}');
    expect(PLANNING).toContain("{focusedId ? <RevealOnMount targetId={PLANNING_FOCUS_ANCHOR} /> : null}");
    // Nothing is fetched for `focus`: it only ever selects among dayItems.
    expect(PLANNING.match(/query\.focus/g)?.length).toBe(2);
  });

  it("the server returns the clashing booking id and both doors pass it on", () => {
    expect(ACTIONS).toContain('.select("id, request_id, start_date, expected_end_date")');
    expect(ACTIONS).toContain("clashBookingId: clash.bookingId");
    expect(EXECUTORS).toContain("clashBookingId: r.clashBookingId");
    expect(BUTTONS).toContain("bookingClashCalendarHref(startDate, state.clashFrom, state.clashBookingId)");
    expect(CARD).toContain("bookingClashCalendarHref(startDate, clashFrom, clashBookingId)");
  });
});

describe("a failed decline shows the offer's current state when it is no longer pending", () => {
  const ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  const read = (status: string) => ({ kind: "ok", incoming: [{ id: ID, status }], outgoing: [] });

  it("withdrawn / expired / answered: the current state replaces the clash", () => {
    expect(settledAfterFailedDecline(read("withdrawn"), ID)).toBe("withdrawn");
    expect(settledAfterFailedDecline(read("expired"), ID)).toBe("expired");
    expect(settledAfterFailedDecline(read("declined"), ID)).toBe("declined");
    expect(settledAfterFailedDecline(read("accepted"), ID)).toBe("accepted");
  });

  it("still proposed, not found or unreadable: the clash stays with the failure", () => {
    expect(settledAfterFailedDecline(read("proposed"), ID)).toBeNull();
    expect(settledAfterFailedDecline(read("withdrawn"), "11111111-2222-4333-8444-555555555555")).toBeNull();
    expect(settledAfterFailedDecline({ kind: "read-failed" }, ID)).toBeNull();
    expect(settledAfterFailedDecline(null, ID)).toBeNull();
  });

  it("both doors refresh, re-read the offer and use the helper on a failed decline only", () => {
    expect(BUTTONS).toMatch(/if \(decision !== "declined"\) return failWith\(failed\);\s*router\.refresh\(\);/);
    expect(BUTTONS).toContain("settledAfterFailedDecline(await listMyBookings(bookingId), bookingId)");
    expect(BUTTONS).toContain('setState({ kind: "settled", status: settled })');
    expect(BUTTONS).toContain("t(`status.${state.status}`)");
    expect(CARD).toMatch(/async function settleDeclineFailure\(message: string\) \{\s*router\.refresh\(\);/);
    expect(CARD).toContain("settledAfterFailedDecline(await listMyBookings(bookingId), bookingId)");
    expect(CARD).toContain('if (decision === "declined") await settleDeclineFailure(message);');
    expect(CARD).toContain("tBookingStatus(phase.status)");
  });
});

describe("the calendar marks only a booking that still blocks (review P2)", () => {
  const BLOCKER = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  const row = (status: string) => [
    { id: `booking:${BLOCKER}`, sourceType: "booking", sourceId: BLOCKER, status },
  ];

  it("an accepted booking row is marked", () => {
    expect(planningFocusItemId(BLOCKER, row("accepted"))).toBe(`booking:${BLOCKER}`);
  });

  it("the same id back at proposed (or withdrawn, ended) is not", () => {
    for (const status of ["proposed", "withdrawn", "declined", "expired"]) {
      expect(planningFocusItemId(BLOCKER, row(status)), status).toBeNull();
    }
  });
});

describe("an unmarked target is said, not silent (review P3)", () => {
  const LOCALES = ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"];
  const ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

  it("after a successful bookings read, a ?focus= with no accepted row reads as missing", () => {
    expect(planningFocusNote(ID, null, "ok")).toBe("missing");
    expect(planningFocusNote("not-an-id", null, "ok")).toBe("missing");
    expect(planningFocusNote(ID, "booking:x", "ok")).toBeNull();
    expect(planningFocusNote(undefined, null, "ok")).toBeNull();
    expect(planningFocusNote("", null, "ok")).toBeNull();
  });

  it("a failed or unavailable bookings read is never told as 'no longer blocks'", () => {
    expect(planningFocusNote(ID, null, "error")).toBe("unread");
    expect(planningFocusNote(ID, null, "unavailable")).toBe("unread");
    expect(planningFocusNote(undefined, null, "error")).toBeNull();
  });

  it("an ok read that hit the server row cap may be cut: unread, never 'no longer blocks' (review P2)", () => {
    expect(planningFocusNote(ID, null, "ok", true)).toBe("unread");
    expect(planningFocusNote(ID, null, "ok", false)).toBe("missing");
    expect(planningFocusNote(ID, `booking:${ID}`, "ok", true)).toBeNull();
  });

  it("the bookings read flags a full server-cap answer and the planning source carries it", () => {
    const PLANNING_READ = read("lib/planning/planning.ts");
    expect(ACTIONS).toContain("const BOOKING_LIST_SERVER_CAP = 1000;");
    expect(ACTIONS).toContain("const atReadCap = (data ?? []).length >= BOOKING_LIST_SERVER_CAP;");
    expect(PLANNING_READ).toContain('? { status: "ok", count: items.length, mayBeCut: true }');
    expect(read("../../supabase/config.toml")).toMatch(/^max_rows = 1000$/m);
  });

  it("the day view says which: missing after a complete read, unread when the read failed or may be cut", () => {
    expect(PLANNING).toMatch(
      /planningFocusNote\(\s*query\.focus,\s*focusedId,\s*result\.sources\.booking\.status,\s*result\.sources\.booking\.mayBeCut === true,\s*\)/,
    );
    expect(PLANNING).toMatch(
      /focusNote === "missing" \? \([\s\S]*data-testid="planning-focus-missing"[\s\S]*t\("day\.focusMissing"\)/,
    );
    expect(PLANNING).toMatch(
      /focusNote === "unread" \? \([\s\S]*data-testid="planning-focus-unread"[\s\S]*t\("day\.focusUnread"\)/,
    );
  });

  it("both notes have a text in every catalog that has the planning namespace", () => {
    for (const loc of LOCALES) {
      const day = JSON.parse(read(`messages/${loc}.json`)).planning?.day;
      for (const key of ["focusMissing", "focusUnread"]) {
        const label = day?.[key];
        expect(typeof label === "string" && label.trim() !== "", `${loc}.${key}`).toBe(true);
      }
    }
  });
});
