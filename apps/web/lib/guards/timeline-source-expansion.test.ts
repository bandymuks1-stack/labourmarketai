import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  buildAgenda,
  buildMonthGrid,
  buildWeekView,
  buildYearOverview,
  combineInvitationItems,
  invitationEventDay,
  itemsForDay,
  projectFinanceItem,
  projectIncomingInvitationItem,
  focusedIncomingInvitationId,
  incomingInvitationsReturnPath,
  projectSentInvitationItem,
  type FinancePlanningInput,
  type IncomingInvitationPlanningInput,
  type SentInvitationPlanningInput,
} from "@/lib/planning/planning-model";
import { getSafeReturnPath } from "@/lib/auth/redirect";
import { focusedInvitationGoneNoteShown } from "@/lib/invitations/model";

/**
 * Timeline Source Expansion v1 guard — finance_records + invitations join
 * the ONE canonical calendar as pure projections. Pins the owner-required
 * matrix: source integrity, deduplication, permissions (NO amounts on the
 * timeline), status/date semantics, and view coverage. The composition
 * contract (RLS-scoped services, read-only, no new tables) stays pinned by
 * planning.test.ts; this file owns the new-source semantics.
 */

const ROOT = join(__dirname, "..", "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const COMPOSE = read("lib/planning/planning.ts");
const PAGE = read("app/[locale]/dashboard/planning/page.tsx");

const TODAY = "2026-07-17";

function financeRecord(
  over: Partial<FinancePlanningInput> = {},
): FinancePlanningInput {
  return {
    id: "f1",
    title: "Invoice for stage 2",
    status: "issued",
    dueDate: "2026-07-20",
    paidAt: null,
    ...over,
  };
}

function sentInvitation(
  over: Partial<SentInvitationPlanningInput> = {},
): SentInvitationPlanningInput {
  return {
    id: "i1",
    status: "pending",
    invitedName: "Jonas",
    invitedEmail: "jonas@example.com",
    expiresAt: "2026-07-25T10:00:00Z",
    acceptedAt: null,
    declinedAt: null,
    revokedAt: null,
    ...over,
  };
}

const incomingInvitation: IncomingInvitationPlanningInput = {
  id: "i2",
  expiresAt: "2026-07-22T09:00:00Z",
  organizationName: "Statybos UAB",
  projectTitle: null,
  inviterName: null,
};

/* ------------------------------------------------------------------ */
/* Source integrity                                                    */
/* ------------------------------------------------------------------ */

describe("source integrity — real records, real links, honest degradation", () => {
  it("finance items project from the finance surface's own read service", () => {
    // Round 13: unscoped it is the same argument-less read; a scoped calendar
    // passes the finance page's own workspace scope.
    expect(COMPOSE).toMatch(/listMyFinanceRecords\(scopedOrganizationId \? \{ companyId: scopeCompanyId \} : undefined\)/);
    // needs-migration degrades to the honest per-source note, never fake rows
    expect(COMPOSE).toMatch(
      /result\.status === "needs-migration"[\s\S]{0,120}status: "unavailable"/,
    );
  });

  it("invitation items project from the existing invitation reads (both directions)", () => {
    expect(COMPOSE).toMatch(/listMySentInvitations\(\)/);
    expect(COMPOSE).toMatch(/listInvitationsForMe\(\)/);
  });

  it("every projected item deep-links its canonical source surface", () => {
    expect(projectFinanceItem(financeRecord(), TODAY)?.href).toBe(
      "/dashboard/finance",
    );
    expect(projectSentInvitationItem(sentInvitation()).href).toBe(
      "/dashboard/network",
    );
    expect(projectIncomingInvitationItem(incomingInvitation).href).toBe(
      `/dashboard/network?view=pending-invitations&invitation=${incomingInvitation.id}#incoming-invitation-${incomingInvitation.id}`,
    );
  });

  it("record creation time is never projected as an event", () => {
    // The mapper input carries no createdAt at all — compile-level absence —
    // and the composition never reads created_at for the new sources.
    expect(COMPOSE).not.toMatch(/createdAt: record\.createdAt/);
    const dateless = projectFinanceItem(
      financeRecord({ dueDate: null, paidAt: null }),
      TODAY,
    );
    expect(dateless).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Deduplication                                                       */
/* ------------------------------------------------------------------ */

describe("deduplication — one record, one item, stable IDs", () => {
  it("overlapping sent/incoming scopes collapse to ONE item (outgoing wins)", () => {
    const out = projectSentInvitationItem(sentInvitation({ id: "same" }));
    const inc = projectIncomingInvitationItem({
      ...incomingInvitation,
      id: "same",
    });
    const merged = combineInvitationItems([out], [inc]);
    expect(merged).toHaveLength(1);
    expect(merged[0].roleContext).toBe("outgoing");
  });

  it("IDs are stable and deterministic across repeated projection (retry-safe)", () => {
    const a = projectFinanceItem(financeRecord(), TODAY);
    const b = projectFinanceItem(financeRecord(), TODAY);
    expect(a).toEqual(b);
    expect(a?.id).toBe("finance:f1");
    expect(projectSentInvitationItem(sentInvitation()).id).toBe("invitation:i1");
  });

  it("one finance record yields at most ONE calendar item (no milestone fan-out in v1)", () => {
    const paidWithDue = projectFinanceItem(
      financeRecord({ status: "paid", paidAt: "2026-07-10T08:00:00Z" }),
      TODAY,
    );
    // a paid record with BOTH dates is one item at the paid day, never two
    expect(paidWithDue?.startDate).toBe("2026-07-10");
    expect(paidWithDue?.id).toBe("finance:f1");
  });

  it("source filtering never duplicates results", () => {
    const items = [
      projectFinanceItem(financeRecord(), TODAY)!,
      projectSentInvitationItem(sentInvitation()),
    ];
    const finance = items.filter((i) => i.sourceType === "finance");
    const invitation = items.filter((i) => i.sourceType === "invitation");
    expect(finance).toHaveLength(1);
    expect(invitation).toHaveLength(1);
    expect(finance[0].id).not.toBe(invitation[0].id);
  });
});

/* ------------------------------------------------------------------ */
/* Permissions & privacy                                               */
/* ------------------------------------------------------------------ */

describe("permissions — no amounts, no widened reads", () => {
  it("the finance projection input cannot carry money fields", () => {
    // Static pin: the planning layer never touches amount/currency/
    // counterparty — money detail stays on /dashboard/finance.
    for (const rel of ["lib/planning/planning.ts", "lib/planning/planning-model.ts"]) {
      const src = read(rel);
      expect(src, rel).not.toMatch(/amountCents|amount_cents|formatCentsAsEur/);
      expect(src, rel).not.toMatch(/counterparty/i);
      expect(src, rel).not.toMatch(/currency/i);
    }
  });

  it("a projected finance item exposes only safe operational fields", () => {
    const item = projectFinanceItem(financeRecord(), TODAY)!;
    const blob = JSON.stringify(item);
    expect(blob).not.toMatch(/\d+[.,]\d{2}/); // no money-looking value
    // The item carries the canonical PlanningItem shape — the base fields
    // plus the §7.1 context fields (owner visual acceptance). Nothing more:
    // an exact key set still forbids a money or third-party field sneaking in.
    expect(Object.keys(item).sort()).toEqual(
      [
        "detail",
        "endDate",
        "href",
        "id",
        "label",
        "roleContext",
        "sourceId",
        "sourceType",
        "startDate",
        "status",
        "statusKey",
        // §7.1 — present in the shape, ALL null for finance (asserted below).
        "startTime",
        "duration",
        "workspace",
        "project",
        "place",
        "counterpart",
        "organization",
      ].sort(),
    );
    // Finance stays operational-only: the calendar never learns a place, an
    // organization or another person's name from a money record.
    for (const key of [
      "startTime",
      "duration",
      "workspace",
      "project",
      "place",
      "counterpart",
      "organization",
    ] as const) {
      expect(item[key], `finance.${key} must be absent`).toBeNull();
    }
  });

  it("planning composes invitations ONLY through the existing scoped reads", () => {
    // no direct invitations table read and no new RPC appears in planning
    expect(COMPOSE).not.toMatch(/\.from\("invitations"\)/);
    expect(COMPOSE).not.toMatch(/\.rpc\(/);
  });
});

/* ------------------------------------------------------------------ */
/* Status & date semantics                                             */
/* ------------------------------------------------------------------ */

describe("finance status/date semantics", () => {
  it("future due unpaid record keeps its stored status at the due day", () => {
    const item = projectFinanceItem(financeRecord(), TODAY)!;
    expect(item.startDate).toBe("2026-07-20");
    expect(item.status).toBe("issued");
    expect(item.statusKey).toBe("finance.status.issued");
  });

  it("past-due unpaid record derives overdue (same rule as the finance page)", () => {
    const item = projectFinanceItem(
      financeRecord({ dueDate: "2026-07-01" }),
      TODAY,
    )!;
    expect(item.status).toBe("overdue");
    expect(item.statusKey).toBe("finance.summary.overdue");
  });

  it("paid record is a past FACT at its real paid day, never overdue", () => {
    const item = projectFinanceItem(
      financeRecord({
        status: "paid",
        dueDate: "2026-07-01",
        paidAt: "2026-07-15T14:00:00Z",
      }),
      TODAY,
    )!;
    expect(item.status).toBe("paid");
    expect(item.startDate).toBe("2026-07-15");
  });

  it("cancelled records never reach the calendar", () => {
    expect(
      projectFinanceItem(financeRecord({ status: "cancelled" }), TODAY),
    ).toBeNull();
  });

  it("invalid or missing dates degrade to null/skip — never NaN, never invented", () => {
    expect(
      projectFinanceItem(financeRecord({ dueDate: "not-a-date" }), TODAY),
    ).toBeNull();
    const paidNoTimestamp = projectFinanceItem(
      financeRecord({ status: "paid", paidAt: null, dueDate: "2026-07-05" }),
      TODAY,
    );
    expect(paidNoTimestamp?.startDate).toBe("2026-07-05"); // honest fallback to the only real date
  });

  it("timezone boundary: a UTC-evening timestamp buckets to its UTC day", () => {
    const item = projectFinanceItem(
      financeRecord({ status: "paid", paidAt: "2026-07-16T23:30:00Z" }),
      TODAY,
    )!;
    expect(item.startDate).toBe("2026-07-16");
  });
});

describe("invitation status/date semantics", () => {
  it("pending invitation is a deadline at its real expiry day", () => {
    const item = projectSentInvitationItem(sentInvitation());
    expect(item.status).toBe("pending");
    expect(item.startDate).toBe("2026-07-25");
    expect(item.statusKey).toBe("network.sent.status.pending");
  });

  it("accepted / declined / revoked land on their real decision days", () => {
    expect(
      projectSentInvitationItem(
        sentInvitation({ status: "accepted", acceptedAt: "2026-07-12T08:00:00Z" }),
      ).startDate,
    ).toBe("2026-07-12");
    expect(
      projectSentInvitationItem(
        sentInvitation({ status: "declined", declinedAt: "2026-07-13T08:00:00Z" }),
      ).startDate,
    ).toBe("2026-07-13");
    expect(
      projectSentInvitationItem(
        sentInvitation({ status: "revoked", revokedAt: "2026-07-14T08:00:00Z" }),
      ).startDate,
    ).toBe("2026-07-14");
  });

  it("expired invitation is a past fact at its expiry day", () => {
    const item = projectSentInvitationItem(
      sentInvitation({ status: "expired", expiresAt: "2026-07-01T10:00:00Z" }),
    );
    expect(item.status).toBe("expired");
    expect(item.startDate).toBe("2026-07-01");
  });

  it("a missing decision timestamp degrades to undated — no invented date", () => {
    const item = projectSentInvitationItem(
      sentInvitation({ status: "accepted", acceptedAt: null }),
    );
    expect(item.startDate).toBeNull();
    expect(invitationEventDay("unknown-status", sentInvitation())).toBeNull();
  });

  it("incoming pending invitation carries the incoming role context", () => {
    const item = projectIncomingInvitationItem(incomingInvitation);
    expect(item.roleContext).toBe("incoming");
    expect(item.label).toBe("Statybos UAB");
    expect(item.startDate).toBe("2026-07-22");
  });

  it("a revived referral's deadline is the database acceptUntil, not its lapsed expiry (review round 9)", () => {
    const revived = projectIncomingInvitationItem({
      ...incomingInvitation,
      expiresAt: "2026-07-01T09:00:00Z",
      acceptUntil: "2026-09-29T09:00:00Z",
    });
    expect(revived.startDate).toBe("2026-09-29");
    const noWindow = projectIncomingInvitationItem({
      ...incomingInvitation,
      acceptUntil: null,
    });
    expect(noWindow.startDate).toBe("2026-07-22");
  });

  it("a revived referral's calendar entry opens its own row on the incoming list (review round 20)", () => {
    const revived = projectIncomingInvitationItem({
      ...incomingInvitation,
      expiresAt: "2026-07-01T09:00:00Z",
      acceptUntil: "2026-09-29T09:00:00Z",
    });
    expect(revived.href).toBe(
      `/dashboard/network?view=pending-invitations&invitation=${incomingInvitation.id}#incoming-invitation-${incomingInvitation.id}`,
    );
    const list = readFileSync(
      join(ROOT, "components", "app", "invitation-list.tsx"),
      "utf8",
    );
    expect(list).toContain("id={`incoming-invitation-${row.id}`}");
  });

  it("an invitation the list no longer holds gets one short server-rendered note (review round 21)", () => {
    expect(focusedIncomingInvitationId("abc")).toBe("abc");
    expect(focusedIncomingInvitationId(undefined)).toBeNull();
    expect(focusedIncomingInvitationId("")).toBeNull();
    expect(focusedIncomingInvitationId(["a", "b"])).toBeNull();
    expect(focusedIncomingInvitationId("x".repeat(65))).toBeNull();
    const page = readFileSync(
      join(ROOT, "app", "[locale]", "dashboard", "network", "page.tsx"),
      "utf8",
    );
    // Decided by the one helper: a full (capped) list asks by id first
    // (review round 22; behaviour in deploy-order-safety.test.ts).
    expect(page).toMatch(/const focusedId = focusedIncomingInvitationId\(invitation\);/);
    expect(page).toMatch(
      /resolveFocusedIncomingInvitation\(\s+focusedId,\s+incoming\.items,\s+readIncomingInvitationById,\s+\)/,
    );
    expect(page).toMatch(/const focusedGone = focused\.gone;/);
    // The list renders the note (review round 27), from the server's answer.
    expect(page).toMatch(
      /<IncomingInvitationList\s+items=\{focused\.items\}\s+locale=\{locale\}\s+focusedId=\{focusedId\}\s+focusedGone=\{focusedGone\}\s+focusedUnread=\{focusedUnread\}\s+emptyLabel=\{emptyLabel\}\s+\/>/,
    );
    // An unanswered by-id read on a full list says so (review round 28).
    expect(page).toMatch(/const focusedUnread = focused\.unread;/);
    const list = readFileSync(join(ROOT, "components", "app", "invitation-list.tsx"), "utf8");
    // The existing localized "not found" notice of the same list: no new key.
    expect(list).toMatch(
      /\{goneNote && \([\s\S]{0,200}?data-testid="network-invitation-gone"[\s\S]{0,80}?\{t\("notices\.not_found"\)\}/,
    );
    // The existing localized "try again" notice: no new key (review round 28).
    expect(list).toMatch(
      /\{unreadNote && \([\s\S]{0,200}?data-testid="network-invitation-unread"[\s\S]{0,80}?\{t\("notices\.error"\)\}/,
    );
  });

  it("a row answered on the focused list keeps its notice, not 'not found' (review round 27)", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    // Gone and never answered here: the note.
    expect(focusedInvitationGoneNoteShown(true, id, new Set())).toBe(true);
    // Answered on this page a moment ago: its success notice says why.
    expect(focusedInvitationGoneNoteShown(true, id, new Set([id]))).toBe(false);
    // Another row answered: the focused one is still unexplained.
    expect(focusedInvitationGoneNoteShown(true, id, new Set(["other"]))).toBe(true);
    // Still listed, or no focus: no note.
    expect(focusedInvitationGoneNoteShown(false, id, new Set())).toBe(false);
    expect(focusedInvitationGoneNoteShown(true, null, new Set())).toBe(false);
    const list = readFileSync(join(ROOT, "components", "app", "invitation-list.tsx"), "utf8");
    // Every successful decision (accept AND decline) records the row.
    expect(list.match(/if \(r\.status === "ok"\) setAnsweredIds\(/g)?.length).toBe(2);
    // A verified empty label, like the default null, cannot replace a decision's notice.
    expect(list).toMatch(/if \(items\.length === 0 && !notice && !goneNote && !unreadNote\) \{\s*return emptyLabel \? <p [^>]+>\{emptyLabel\}<\/p> : null;/);
    const page = readFileSync(
      join(ROOT, "app", "[locale]", "dashboard", "network", "page.tsx"),
      "utf8",
    );
    // One place whatever the list holds: never swapped out for the "0" state.
    expect(page).not.toMatch(/focused\.items\.length > 0 && <IncomingInvitationList/);
  });

  it("the mailbox proof returns to the SAME focused invitation (review round 24)", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    expect(incomingInvitationsReturnPath(id)).toBe(
      `/dashboard/network?view=pending-invitations&invitation=${id}#incoming-invitation-${id}`,
    );
    expect(incomingInvitationsReturnPath(null)).toBe("/dashboard/network?view=pending-invitations");
    // The proof mail's return sanitiser keeps the id AND the anchor.
    expect(getSafeReturnPath(incomingInvitationsReturnPath(id), "lt")).toBe(
      `/lt/dashboard/network?view=pending-invitations&invitation=${id}#incoming-invitation-${id}`,
    );
    const page = readFileSync(
      join(ROOT, "app", "[locale]", "dashboard", "network", "page.tsx"),
      "utf8",
    );
    expect(page).toMatch(/<VerifyEmailPrompt[\s\S]{0,120}?next=\{incomingInvitationsReturnPath\(focusedId\)\}/);
    expect(page).not.toMatch(/next="\/dashboard\/network\?view=pending-invitations"/);
  });
});

/* ------------------------------------------------------------------ */
/* View coverage                                                       */
/* ------------------------------------------------------------------ */

describe("both new sources appear in every planning view", () => {
  const items = [
    projectFinanceItem(financeRecord({ dueDate: "2026-07-20" }), TODAY)!,
    projectSentInvitationItem(sentInvitation({ expiresAt: "2026-07-22T10:00:00Z" })),
  ];
  const ids = ["finance:f1", "invitation:i1"];

  it("agenda groups them on their real days", () => {
    const agenda = buildAgenda(items, new Date(`${TODAY}T00:00:00Z`));
    const listed = agenda.days.flatMap((d) => d.items.map((i) => i.id));
    expect(listed).toEqual(expect.arrayContaining(ids));
  });

  it("day view covers each item's exact day", () => {
    expect(itemsForDay(items, "2026-07-20").map((i) => i.id)).toEqual([
      "finance:f1",
    ]);
    expect(itemsForDay(items, "2026-07-22").map((i) => i.id)).toEqual([
      "invitation:i1",
    ]);
  });

  it("week view places both items inside their week", () => {
    const week = buildWeekView("2026-07-20", items, TODAY);
    const listed = week.flatMap((d) => d.items.map((i) => i.id));
    expect(listed).toEqual(expect.arrayContaining(ids));
  });

  it("month grid counts both items", () => {
    const grid = buildMonthGrid("2026-07-17", items, TODAY);
    const total = grid.weeks.flat().reduce(
      (sum, cell) => (cell.inMonth ? sum + cell.count : sum),
      0,
    );
    expect(total).toBe(2);
  });

  it("year overview counts both items in July", () => {
    const year = buildYearOverview(2026, items, TODAY);
    expect(year.find((m) => m.month === "2026-07")?.count).toBe(2);
  });

  it("the page renders filter chips and tones for every registered source", () => {
    // I2 (2026-09-02): the chips are filtered to the sources PRESENT in the
    // model before mapping — the registered set is still the source of truth.
    expect(PAGE).toMatch(/PLANNING_SOURCE_TYPES(?:\.filter\([\s\S]*?\))?\.map\(/);
    expect(PAGE).toMatch(/finance: "border-state-warning\/40 text-state-warning"/);
    expect(PAGE).toMatch(/invitation: "border-brand-purple\/40 text-brand-purple"/);
  });

  it("new-source failures surface as honest notes on the page", () => {
    // A FAILED read is stated; a source not switched on is silent (owner
    // walk 2026-09-28 — backlog is not calendar copy).
    for (const key of ["sourceNotes.financeError", "sourceNotes.invitationError"]) {
      expect(PAGE).toContain(key);
    }
  });
});
