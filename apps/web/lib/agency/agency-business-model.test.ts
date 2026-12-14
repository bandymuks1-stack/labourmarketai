import { describe, expect, it } from "vitest";

import {
  buildAgencyBusinessView,
  earningsOf,
  fitsForNeed,
  needNamesProfession,
  pipelineCounts,
  type BusinessRosterWorker,
} from "@/lib/agency/agency-business-model";
import type { AgencyConnectionsState, OfferProgressState, SharedRequestRow, SharedRequestsState } from "@/lib/agency/bridge-model";

const AGENCY = "00000000-0000-4000-8000-00000000a001";
const OTHER_AGENCY = "00000000-0000-4000-8000-00000000a002";
const NOW = new Date("2026-12-14T12:00:00Z");

const worker = (id: string, over: Partial<BusinessRosterWorker> = {}): BusinessRosterWorker => ({
  workerId: id,
  label: `Worker ${id}`,
  status: "active",
  availabilityStatus: null,
  locationCountry: null,
  professionNames: [],
  ...over,
});

const connections: AgencyConnectionsState = {
  kind: "ok",
  rows: [
    { id: "c1", agencyCompanyId: AGENCY, clientCompanyId: "k1", invitedEmail: "x@example.test", status: "active", createdAt: "2026-11-01" },
    { id: "c2", agencyCompanyId: OTHER_AGENCY, clientCompanyId: "k2", invitedEmail: "y@example.test", status: "active", createdAt: "2026-11-01" },
  ],
};
const share = (id: string, requestId: string, connectionId: string, title: string, over: Partial<SharedRequestRow> = {}): SharedRequestRow => ({
  shareId: id,
  connectionId,
  requestId,
  title,
  roleText: null,
  country: null,
  status: "submitted",
  sharedAt: "2026-12-01",
  ...over,
});

describe("who in the pool fits a need", () => {
  it("matches the need's words to a declared profession across inflection and accents", () => {
    expect(needNamesProfession("Reikia 3 suvirintojų Norvegijoje", ["Suvirintojas"])).toBe(true);
    expect(needNamesProfession("Welders for a shipyard", ["welder"])).toBe(true);
    expect(needNamesProfession("Cooks for a hotel", ["welder"])).toBe(false);
    expect(needNamesProfession("", ["welder"])).toBe(false);
  });

  it("ranks profession first, never suggests someone already proposed (declined included), caps at three", () => {
    const roster = [
      worker("a", { availabilityStatus: "available" }),
      worker("b", { professionNames: ["Welder"] }),
      worker("c", { professionNames: ["Welder"], availabilityStatus: "available", locationCountry: "NO" }),
      worker("d", { professionNames: ["Welder"], availabilityStatus: "available" }),
      worker("e", { professionNames: ["Welder"] }),
      worker("f"),
    ];
    const fits = fitsForNeed({ title: "Welders", roleText: null, country: "no" }, roster, new Set(["d"]));
    expect(fits.map((f) => f.workerId)).toEqual(["c", "b", "e"]);
    expect(fits[0]!.reasons).toEqual(["profession", "available", "country"]);
    // Availability alone ("a") or nothing ("f") never makes a fit.
    expect(fits.some((f) => f.workerId === "a" || f.workerId === "f")).toBe(false);
  });

  it("a fit REQUIRES the profession: available and in the need's country is not enough", () => {
    const roster = [worker("cook", { professionNames: ["Cook"], availabilityStatus: "available", locationCountry: "NO" })];
    expect(fitsForNeed({ title: "Welders", roleText: null, country: "NO" }, roster, new Set())).toEqual([]);
  });
});

describe("the pipeline counts each proposal once, in its furthest proven stage", () => {
  const progress: OfferProgressState = {
    kind: "ok",
    rows: [
      { offerId: "o1", requestId: "r1", workerId: "w1", offerStatus: "offered", reviewStage: "offered", createdAt: "2026-12-01" },
      { offerId: "o2", requestId: "r1", workerId: "w2", offerStatus: "declined", reviewStage: "rejected", createdAt: "2026-12-01" },
      { offerId: "o3", requestId: "r2", workerId: "w3", offerStatus: "accepted", reviewStage: "accepted", createdAt: "2026-12-01" },
      { offerId: "o4", requestId: "r3", workerId: "w4", offerStatus: "accepted", reviewStage: "accepted", createdAt: "2026-12-01" },
      { offerId: "o5", requestId: "r4", workerId: "w5", offerStatus: "accepted", reviewStage: "accepted", createdAt: "2026-12-01" },
      { offerId: "o6", requestId: "r5", workerId: "w6", offerStatus: "withdrawn", reviewStage: "offered", createdAt: "2026-12-01" },
    ],
  };
  it("proposed / accepted / assigned / declined / did not start", () => {
    const all = new Set(["o1", "o2", "o3", "o4", "o5", "o6"]);
    const counts = pipelineCounts(progress, {
      kind: "ok",
      rows: [
        { offerId: "o4", bookingStatus: "accepted", engagementStatus: "active", assignmentStatus: "active", assignmentEndedAt: null },
        { offerId: "o5", bookingStatus: "declined", engagementStatus: null, assignmentStatus: null, assignmentEndedAt: null },
      ],
    }, all);
    expect(counts).toEqual({ proposed: 1, accepted: 1, assigned: 1, declined: 1, didNotProceed: 1 });
  });
  it("counts only THIS agency's own offers (an owner of two agencies never sees them mixed)", () => {
    expect(pipelineCounts(progress, { kind: "ok", rows: [] }, new Set(["o1", "o2"]))).toEqual({
      proposed: 1, accepted: 0, assigned: 0, declined: 1, didNotProceed: 0,
    });
  });
  it("a failed progress or ownership read is unknown, never zero or mixed", () => {
    expect(pipelineCounts({ kind: "error" }, { kind: "ok", rows: [] }, new Set())).toBeNull();
    expect(pipelineCounts(progress, { kind: "ok", rows: [] }, null)).toBeNull();
  });
});

describe("earnings are only the agency's own recorded issued invoices", () => {
  it("paid = earned, issued = owed, partly paid = counted not summed; drafts, cancellations, costs and other companies never count", () => {
    const e = earningsOf(
      {
        kind: "ok",
        rows: [
          { recordType: "invoice_issued", status: "paid", amountCents: 150000, currency: "EUR", companyId: AGENCY },
          { recordType: "invoice_issued", status: "issued", amountCents: 50000, currency: "EUR", companyId: AGENCY },
          { recordType: "invoice_issued", status: "partially_paid", amountCents: 1000, currency: "EUR", companyId: AGENCY },
          { recordType: "invoice_issued", status: "draft", amountCents: 999999, currency: "EUR", companyId: AGENCY },
          { recordType: "invoice_issued", status: "cancelled", amountCents: 999999, currency: "EUR", companyId: AGENCY },
          { recordType: "expense", status: "paid", amountCents: 999999, currency: "EUR", companyId: AGENCY },
          { recordType: "invoice_issued", status: "paid", amountCents: 999999, currency: "EUR", companyId: null },
          { recordType: "invoice_issued", status: "paid", amountCents: 999999, currency: "EUR", companyId: OTHER_AGENCY },
          { recordType: "invoice_issued", status: "paid", amountCents: 20000, currency: "NOK", companyId: AGENCY },
        ],
      },
      AGENCY,
    );
    expect(e).toEqual({
      kind: "ok",
      totals: [
        // The partly paid invoice's remaining amount is not recorded: counted, not summed.
        { currency: "EUR", earnedCents: 150000, owedCents: 50000, partlyPaidCount: 1 },
        { currency: "NOK", earnedCents: 20000, owedCents: 0, partlyPaidCount: 0 },
      ],
    });
  });
  it("no invoice = no figure; a failed read = unknown", () => {
    expect(earningsOf({ kind: "ok", rows: [] }, AGENCY)).toEqual({ kind: "none" });
    expect(earningsOf({ kind: "error" }, AGENCY)).toEqual({ kind: "unknown" });
  });
});

describe("the agency's business view", () => {
  const shared: SharedRequestsState = {
    kind: "ok",
    rows: [
      share("s1", "r1", "c1", "Welders for a shipyard", { country: "NO" }),
      share("s2", "r2", "c1", "Cleaners"),
      share("s3", "r3", "c2", "Other agency's need"),
      share("s4", "r4", "c1", "Closed need", { status: "closed" }),
    ],
  };
  const progress: OfferProgressState = {
    kind: "ok",
    rows: [
      { offerId: "o1", requestId: "r2", workerId: "w9", offerStatus: "offered", reviewStage: "offered", createdAt: "2026-12-01T00:00:00Z" },
      { offerId: "o2", requestId: "r1", workerId: "w2", offerStatus: "declined", reviewStage: "rejected", createdAt: "2026-12-01T00:00:00Z" },
    ],
  };
  const roster = {
    kind: "ok" as const,
    rows: [
      worker("w1", { professionNames: ["Welder"], availabilityStatus: "available" }),
      worker("w2", { professionNames: ["Welder"], availabilityStatus: "available" }),
      worker("w3", { status: "ended", professionNames: ["Welder"] }),
    ],
  };

  const view = buildAgencyBusinessView({
    agencyCompanyId: AGENCY,
    connections,
    shared,
    progress,
    placements: { kind: "ok", rows: [] },
    roster,
    finance: { kind: "ok", rows: [] },
    ownOfferIds: new Set(["o1", "o2"]),
    now: NOW,
  });

  it("lists only THIS agency's open needs with nobody on the way, and who fits", () => {
    expect(view.needs?.map((n) => n.requestId)).toEqual(["r1"]);
    // w2 was declined by the client on r1: never suggested again; w3 left the roster.
    expect(view.needs?.[0]?.fits.map((f) => f.workerId)).toEqual(["w1"]);
  });

  it("offers at most three one-click steps: propose the best fit, follow up an unanswered proposal", () => {
    expect(view.nextActions[0]).toEqual({
      kind: "propose",
      shareId: "s1",
      workerId: "w1",
      workerLabel: "Worker w1",
      needTitle: "Welders for a shipyard",
    });
    expect(view.nextActions[1]).toMatchObject({ kind: "follow-up", connectionId: "c1", needTitle: "Cleaners", days: 13 });
    expect(view.nextActions.length).toBeLessThanOrEqual(3);
  });

  it("never offers the one-click propose step for a worker of another profession", () => {
    const v = buildAgencyBusinessView({
      agencyCompanyId: AGENCY,
      connections,
      shared,
      progress,
      placements: { kind: "ok", rows: [] },
      roster: { kind: "ok", rows: [worker("cook", { professionNames: ["Cook"], availabilityStatus: "available", locationCountry: "NO" })] },
      finance: { kind: "ok", rows: [] },
      ownOfferIds: new Set(["o1", "o2"]),
      now: NOW,
    });
    expect(v.needs?.[0]?.fits).toEqual([]);
    expect(v.needs?.[0]?.proposable).toBe(1);
    expect(v.nextActions.some((a) => a.kind === "propose")).toBe(false);
  });

  it("an agency with no client is guided to invite one; with no people, to add them", () => {
    const empty = buildAgencyBusinessView({
      agencyCompanyId: AGENCY,
      connections: { kind: "ok", rows: [] },
      shared: { kind: "ok", rows: [] },
      progress: { kind: "ok", rows: [] },
      placements: { kind: "ok", rows: [] },
      roster: { kind: "ok", rows: [] },
      finance: { kind: "ok", rows: [] },
      ownOfferIds: new Set(),
      now: NOW,
    });
    expect(empty.needs).toEqual([]);
    expect(empty.activeClients).toBe(0);
    expect(empty.nextActions.map((a) => a.kind)).toEqual(["add-workers", "invite-client"]);
    expect(empty.pipeline).toEqual({ proposed: 0, accepted: 0, assigned: 0, declined: 0, didNotProceed: 0 });
    expect(empty.earnings).toEqual({ kind: "none" });
  });

  it("failed reads are unknown, never an empty business", () => {
    const failed = buildAgencyBusinessView({
      agencyCompanyId: AGENCY,
      connections: { kind: "error" },
      shared: { kind: "error" },
      progress: { kind: "error" },
      placements: { kind: "error" },
      roster: { kind: "error" },
      finance: { kind: "error" },
      ownOfferIds: null,
      now: NOW,
    });
    expect(failed.needs).toBeNull();
    expect(failed.pipeline).toBeNull();
    expect(failed.earnings).toEqual({ kind: "unknown" });
    expect(failed.activeClients).toBeNull();
    expect(failed.nextActions).toEqual([]);
  });
});
