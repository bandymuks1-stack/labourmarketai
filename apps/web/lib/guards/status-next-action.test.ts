import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { countOwnerResponsesSince } from "../booking/booking-state";
import { activeLocales } from "@/lib/i18n/config";

/**
 * Status → next-action guard (root-cause audit PR5).
 *
 * Pins the repaired status flows so no important status regresses to a
 * silent flag or a dead label:
 *   1. "contacted" opens a REAL thread first, then sets the status;
 *   2. the worker sees "contacted" as a link, never a bare chip;
 *   3. real unread = counterpart message newer than last_read (one shared
 *      source for badge, list and bell);
 *   4. booking responses surface via the seen model + the spine's
 *      booking-responses signal (W3 Package 4 deleted the second dashboard
 *      and its count-gated card; the signal is the surviving presentation);
 *   5. the bell renders only real derived signals, each linking the exact
 *      surface that clears it — no local "mark read" for signals;
 *   6. accepted marketplace rows keep their message next step (PR4).
 */

const root = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const LOCALES = activeLocales;
const catalog = (loc: string) =>
  JSON.parse(read(`messages/${loc}.json`)) as never;

describe("1. contacted → conversation, in that order", () => {
  const action = read("lib/communication/contact-interested-worker.ts");
  it("the action verifies ownership + the worker's own standing interest", () => {
    // ownership = the ONE active-workspace rule (creator, or a manage-demand
    // role in the need's organization while acting in it — review of #2606)
    expect(action).toMatch(/actingDemandForInterest\(supabase, user\.id, requestId\)/);
    expect(action).toMatch(/acting\.kind !== "ok"\) return \{ ok: false, reason: "not_owner" \}/);
    // the ONE pair reader + the ONE withdrawal rule (candidate-actionability)
    expect(action).toMatch(/readWorkerInterestOnNeed\(supabase, requestId, workerId\)/);
    expect(action).toMatch(/isInterestWithdrawn\(signal\.status\)/);
  });
  it("the thread opens BEFORE the status is written (never a false flag)", () => {
    const openIdx = action.indexOf("getOrCreateDirectConversation");
    const ackIdx = action.indexOf('acknowledgeInterest({ requestId, workerId, status: "contacted" })');
    expect(openIdx).toBeGreaterThan(0);
    expect(ackIdx).toBeGreaterThan(openIdx);
    expect(action).toMatch(/allowed_demand_interest/);
  });
  it("the scouting ack uses the thread-opening action for contact", () => {
    const ack = read("components/app/company-interest-ack.tsx");
    expect(ack).toMatch(/contactInterestedWorkerAction/);
    expect(ack).toMatch(/router\.push\(`\/\$\{locale\}\/dashboard\/communication\/\$\{r\.conversationId\}`\)/);
  });
});

describe("2. the worker sees contacted as a connected link", () => {
  it("the interest control links messages when status is contacted", () => {
    const btn = read("components/app/worker-interest-button.tsx");
    expect(btn).toMatch(/status === "contacted" \?/);
    expect(btn).toMatch(/data-testid="interest-contacted-link"/);
    expect(btn).toMatch(/"\/dashboard\/communication"/);
  });
  it("the link copy exists in every active locale", () => {
    for (const loc of LOCALES) {
      const d = catalog(loc) as {
        opportunities: { interest: Record<string, string> };
      };
      expect(d.opportunities.interest.contactedLink, loc).toBeTruthy();
    }
  });
});

describe("3. real unread semantics — one shared source", () => {
  const unread = read("lib/communication/unread.ts");
  it("unread compares counterpart messages to last_read_at (not just never-opened)", () => {
    expect(unread).toMatch(/getUnreadConversationIds/);
    expect(unread).toMatch(/readActiveConversationParticipants\(supabase, user\.id\)/);
    expect(unread).toMatch(/\.eq\("profile_id", profileId\)\s*\.is\("revoked_at", null\)/);
    expect(unread).toMatch(/neq\("author_id", user\.id\)/);
    expect(unread).toMatch(/\.order\("created_at", \{ ascending: false \}\)/);
    expect(unread).toMatch(/lastRead === null \|\| \(lastRead && Date\.parse\(message\.created_at\) > Date\.parse\(lastRead\)\)/);
  });
  it("badge count and list rows read the SAME helper", () => {
    expect(unread).toMatch(/getUnreadConversationCount[\s\S]{0,120}getUnreadConversationIds/);
    const list = read("app/[locale]/dashboard/communication/page.tsx");
    expect(list).toMatch(/getUnreadConversationIds/);
    expect(list).toMatch(/unreadIds\.has\(c\.id\)/);
  });
});

describe("4. booking responses are visible, never silent", () => {
  it("the pure counter counts ONLY the other party's responses after seen", () => {
    const rows = [
      { status: "accepted", isOwner: true, updatedAt: "2026-07-06T10:00:00Z" },
      { status: "declined", isOwner: true, updatedAt: "2026-07-06T10:00:00Z" },
      { status: "accepted", isOwner: false, updatedAt: "2026-07-06T10:00:00Z" }, // I responded — not new for me
      { status: "proposed", isOwner: true, updatedAt: "2026-07-06T10:00:00Z" }, // my own proposal
      { status: "accepted", isOwner: true, updatedAt: "2026-07-01T10:00:00Z" }, // before seen
    ] as const;
    expect(countOwnerResponsesSince(rows as never, "2026-07-05T00:00:00Z")).toBe(2);
    expect(countOwnerResponsesSince(rows as never, "not-a-date")).toBe(0);
  });
  // The count-gated dashboard card died with /dashboard/advanced (W3
  // Package 4). Visibility is carried by the spine's booking-responses
  // signal, pinned in section 5 below.
  it("opening the bookings page IS the read event", () => {
    const bookings = read("app/[locale]/dashboard/bookings/page.tsx");
    expect(bookings).toMatch(/<MarkBookingsSeen \/>/);
    const lib = read("lib/booking/booking-actions.ts");
    expect(lib).toMatch(/mark_booking_requests_seen/);
    expect(lib).toMatch(/booking_requests_seen/);
  });
  it("the seen migration is draft-gated like its marketplace twin", () => {
    const mig = readFileSync(
      join(root, "..", "..", "supabase", "migrations", "20260706120000_booking_requests_seen.sql"),
      "utf8",
    );
    expect(mig).toMatch(/DRAFT — needs-human-gate/);
    expect(mig).toMatch(/security definer/i);
    expect(mig).toMatch(/user_id = auth\.uid\(\)/);
  });
});

describe("5. the bell states only real derived signals", () => {
  it("the layout builds signals from the same real per-surface counts", () => {
    // The per-surface fetches moved into the notification spine (quality-
    // train PR B) and now STREAM (P0 perf): layout → <SpineStream> →
    // getSpineCounts() → the same real helpers.
    const layout = read("app/[locale]/dashboard/layout.tsx");
    expect(layout).not.toMatch(/notifications:\s*\[\]/);
    expect(layout).toMatch(/<SpineStream/);
    const stream = read("components/app/spine-stream.tsx");
    expect(stream).toMatch(/getSpineCounts\(\)/);
    expect(stream).toMatch(/buildSpineNotifications\(/);
    const spine = read("lib/notifications/spine.ts");
    for (const fn of [
      "getUnreadConversationCount",
      "getPendingIncomingRequestCount",
      "getServiceRequestsNewCounts",
      "getPendingIncomingBookingCount",
      "getBookingResponsesNewCount",
    ]) {
      expect(spine).toMatch(new RegExp(fn));
    }
    // Zero-count signals are dropped — never a fabricated row.
    const spineSignals = read("lib/notifications/spine-signals.ts");
    expect(spineSignals).toMatch(/if \(count <= 0\) return \[\];/);
  });
  it("every signal row navigates to the surface that clears it", () => {
    const panel = read("components/app/notification-panel.tsx");
    expect(panel).toMatch(/n\.href \?/);
    expect(panel).toMatch(/data-testid=\{`notification-signal-\$\{n\.id\}`\}/);
    // "Mark all read" never renders for derived signals.
    //
    // This used to pin the literal `notifications.some((n) => !n.href)`, which
    // certified an IMPLEMENTATION rather than the property in the comment
    // above it — and that implementation was wrong: it made "has no link" mean
    // "has a persisted read state", so every durable notification had to ship
    // without a destination to keep its mark-all-read control. The property is
    // unchanged (derived signals set no `durable` flag, so they still never
    // get the control); only the expression it is read from moved.
    //
    // Behaviourally pinned in lib/guards/notification-event-links.test.ts,
    // which also fails if the `!n.href` form comes back.
    expect(panel).toMatch(/notifications\.some\(\(n\) => n\.durable\)/);
  });
  it("signal type labels exist in every active locale", () => {
    for (const loc of LOCALES) {
      const d = catalog(loc) as {
        auth: { notifications: { types: Record<string, string> } };
      };
      for (const k of [
        "unread_messages",
        "incoming_service_requests",
        "service_request_responses",
        "pending_bookings",
        "booking_responses",
      ]) {
        expect(d.auth.notifications.types[k], `${loc}:${k}`).toBeTruthy();
      }
    }
  });
});

describe("6. accepted marketplace rows keep their next step (PR4 continuity)", () => {
  it("both accepted row variants still render the message CTA", () => {
    const loop = read("components/app/marketplace-loop-section.tsx");
    expect(loop).toMatch(/marketplace-outgoing-message-cta/);
    expect(loop).toMatch(/marketplace-incoming-message-cta/);
  });
});
