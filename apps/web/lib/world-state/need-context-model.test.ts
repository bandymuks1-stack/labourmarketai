import { describe, expect, it } from "vitest";

import type { CustomerRequestRow } from "@/lib/buyer/customer-requests";
import { demandAdapter } from "@/lib/market-lifecycle/adapters";
import { entryStateKey } from "@/lib/market-lifecycle/contract";
import { deriveNeedContextView, needStatusWord, type NeedContextLabels } from "./need-context-model";

/**
 * The `need` entity's pure projection.
 *
 * Pinned: the status says what the needs readback says (the lifecycle chip's
 * word for draft / submitted / closed, the review label otherwise, a neutral
 * word for a status nobody named); the stated details follow the readback's
 * precedence; unreadable progress is kept apart from none and all-zero is
 * omitted; waiting hands show only when known and above zero; the buyer
 * branch carries no interest, progress or candidates chip.
 */

const ID = "c0ffee00-1111-4222-8333-444455556666";

const labels: NeedContextLabels = {
  fields: {
    description: "Description",
    role: "Role",
    opportunityType: "Opportunity type",
    location: "Location",
    skills: "Skills",
    urgency: "Urgency",
    notes: "Notes",
  },
  urgencyValues: { urgent: "Urgent" },
  opportunityTypeValues: { internship: "Internship" },
  syntheticTitle: { hiringWorkers: "Hiring workers", agencyPartnership: "Agency partnership" },
  statusLabel: "Status",
  lifecycleState: (key) => `state:${key}`,
  status: {
    draft: "review:draft",
    submitted: "review:submitted",
    in_review: "In review",
    needs_followup: "Needs follow-up",
    approved: "Approved",
    closed: "review:closed",
  },
  statusOther: "Other",
  teamLabel: "People",
  capacityNeeded: (n) => `${n} needed`,
  capacityInterested: (n) => `${n} interested`,
  progress: {
    label: "Progress",
    reviewing: (n) => `${n} reviewing`,
    awaiting: (n) => `${n} awaiting`,
    agreed: (n) => `${n} agreed`,
    declined: (n) => `${n} declined`,
    unreadable: "Progress could not be read",
  },
  created: "Created",
  scoutLink: "Matches",
  contactNote: "Contact happens through the platform.",
};

function row(over: Partial<CustomerRequestRow> = {}): CustomerRequestRow {
  return {
    id: ID,
    profileId: "p1",
    customerId: null,
    title: "Tilers for a school",
    needSummary: "Bathrooms on three floors",
    country: "LT",
    location: "Kaunas",
    roleOrWorkType: "tiler",
    teamSize: 4,
    startPeriod: null,
    duration: null,
    languageRequirement: null,
    notes: null,
    payload: { role: "Plytelių klojėjas", urgency: "urgent", structured_v2: { opportunity_type: "internship" } },
    status: "submitted",
    manualReviewNote: null,
    createdAt: "2026-12-02T10:00:00Z",
    updatedAt: "2026-12-02T10:00:00Z",
    direction: "demand",
    closedOutcome: null,
    ...over,
  };
}

describe("the status says what the readback says", () => {
  it("draft, submitted and closed use the lifecycle chip's own word", () => {
    for (const [status, closedOutcome] of [
      ["draft", null],
      ["submitted", null],
      ["closed", null],
      ["closed", "completed"],
      ["closed", "withdrawn"],
    ] as const) {
      const expected = `state:${entryStateKey(
        demandAdapter({ closedOutcomeStored: false }).facts({ status, closedOutcome }),
      )}`;
      expect(needStatusWord({ status, closedOutcome }, labels), `${status}/${closedOutcome}`).toBe(expected);
    }
  });

  it("the review pipeline keeps its own label, and an unnamed status a neutral word", () => {
    expect(needStatusWord({ status: "in_review", closedOutcome: null }, labels)).toBe("In review");
    expect(needStatusWord({ status: "approved", closedOutcome: null }, labels)).toBe("Approved");
    expect(
      needStatusWord({ status: "mystery" as CustomerRequestRow["status"], closedOutcome: null }, labels),
    ).toBe("Other");
  });
});

describe("an employer's own need", () => {
  it("states its details by the readback's precedence and offers its candidates", () => {
    const view = deriveNeedContextView({
      row: row(),
      branch: "employer",
      progress: { kind: "ok", progress: { reviewing: 2, awaiting: 0, agreed: 1, declined: 0 } },
      interested: 3,
      labels,
    });
    expect(view.ref).toEqual({ type: "need", id: ID });
    expect(view.title).toBe("Tilers for a school");
    expect(view.description).toBe("Bathrooms on three floors");
    expect(view.facts).toEqual([
      { label: "Status", value: "state:active" },
      // The payload's role wins over the legacy column, as on the readback.
      { label: "Role", value: "Plytelių klojėjas" },
      { label: "Opportunity type", value: "Internship" },
      { label: "Location", value: "Kaunas" },
      { label: "Urgency", value: "Urgent" },
      { label: "People", value: "4 needed · 3 interested" },
      { label: "Progress", value: "1 agreed · 2 reviewing" },
    ]);
    expect(view.history).toEqual([{ text: "Created", at: "2026-12-02" }]);
    expect(view.actions).toEqual([{ kind: "chip", chipId: `demand:${ID}`, label: "Matches" }]);
  });

  it("keeps unreadable progress apart from none, and omits all-zero", () => {
    const unreadable = deriveNeedContextView({
      row: row(),
      branch: "employer",
      progress: { kind: "unreadable" },
      interested: null,
      labels,
    });
    expect(unreadable.facts).toContainEqual({
      label: "Progress",
      value: "Progress could not be read",
      unknown: true,
    });
    const zero = deriveNeedContextView({
      row: row(),
      branch: "employer",
      progress: { kind: "ok", progress: { reviewing: 0, awaiting: 0, agreed: 0, declined: 0 } },
      interested: 0,
      labels,
    });
    expect(zero.facts.find((f) => f.label === "Progress")).toBeUndefined();
    // Zero interested is not printed: the read cannot tell it from unknown.
    expect(zero.facts).toContainEqual({ label: "People", value: "4 needed" });
  });

  it("a need that declares no size has no capacity fact", () => {
    const view = deriveNeedContextView({
      row: row({ teamSize: null }),
      branch: "employer",
      progress: null,
      interested: 5,
      labels,
    });
    expect(view.facts.find((f) => f.label === "People")).toBeUndefined();
  });
});

describe("a buyer's own request", () => {
  it("has no interest, no progress and no candidates chip — never zeros", () => {
    const view = deriveNeedContextView({
      row: row(),
      branch: "buyer",
      progress: { kind: "unreadable" },
      interested: 7,
      labels,
    });
    expect(view.actions).toEqual([]);
    expect(view.facts.find((f) => f.label === "Progress")).toBeUndefined();
    expect(view.facts).toContainEqual({ label: "People", value: "4 needed" });
  });
});
