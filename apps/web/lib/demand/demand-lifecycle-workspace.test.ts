import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { client, context, quota } = vi.hoisted(() => ({ client: vi.fn(), context: vi.fn(), quota: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: client }));
vi.mock("@/lib/company/employer-company-context", () => ({ resolveEmployerCompanyContext: context }));
vi.mock("@/lib/billing/open-needs-gate", () => ({ gateOpenNeeds: quota }));
vi.mock("@/lib/demand/demand-lifecycle-actions", () => ({
  closeDemandAction: vi.fn(), reopenDemandAction: vi.fn(), confirmRecognizedNeedAction: vi.fn(),
}));

import { DemandLifecycleControls } from "@/components/app/demand-lifecycle-controls";
import { closeDemand, reopenDemand } from "./demand-lifecycle";

const author = "author";
function session(organizationId: string | null, profileId: string, status: string, fields: Record<string, unknown> = {}) {
  const request = { id: "request", organization_id: organizationId, profile_id: profileId, status, closed_outcome: null, ...fields };
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: request, error: null }),
    update: vi.fn().mockReturnThis(),
  };
  const rpc = vi.fn(async (name: string) => ({
    data: { outcome: name === "close_demand_v1" ? "closed" : "submitted" }, error: null,
  }));
  const from = vi.fn(() => query);
  client.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: author } } }) }, from, rpc });
  return { from, rpc, update: query.update };
}

beforeEach(() => {
  vi.clearAllMocks();
  quota.mockResolvedValue({ allowed: true });
  context.mockResolvedValue({ kind: "ok", organizationId: "A" });
});

describe.each([
  { name: "close", action: closeDemand, status: "submitted", next: "closed" },
  { name: "reopen", action: reopenDemand, status: "closed", next: "submitted" },
])("$name checks the current workspace at submit time", ({ action, status, next }) => {
  it("denies the author who switched to another organization before any write", async () => {
    const db = session("A", author, status);
    context.mockResolvedValue({ kind: "ok", organizationId: "B" });
    expect(await action("request")).toEqual({ kind: "not-owner" });
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(quota).not.toHaveBeenCalled();
  });

  it("denies the author after losing employer membership before reading the need", async () => {
    const db = session("A", author, status);
    context.mockResolvedValue({ kind: "unavailable", reason: "company-not-owned" });
    expect(await action("request")).toEqual({ kind: "not-owner" });
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each([
    { org: "A", creator: author },
    { org: "A", creator: "colleague" },
    { org: null, creator: author },
  ])("preserves the authorized RPC for org=$org, creator=$creator", async ({ org, creator }) => {
    const db = session(org, creator, status);
    expect(await action("request")).toEqual({ kind: "ok", status: next });
    expect(db.rpc).toHaveBeenCalledOnce();
  });

  it.each([
    { kind: "unknown_request" },
    { payload: { help_type: "help" } },
    { payload: { privacy_request_type: "data_export" } },
    { payload: { source: "privacy_self_service" } },
  ])("leaves operator and unclassified records to their own workflows", async (fields) => {
    const db = session("A", author, status, fields);
    expect(await action("request")).toEqual({ kind: "not-owner" });
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("keeps the existing agency-offer lifecycle", async () => {
    session("A", author, status, { kind: "agency_offer" });
    expect(await action("request")).toEqual({ kind: "ok", status: next });
  });

  it("denies another person's unbound request", async () => {
    const db = session(null, "another-person", status);
    expect(await action("request")).toEqual({ kind: "not-owner" });
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe("scouting lifecycle controls", () => {
  const controls = (status: string, closedOutcome?: string | null) => renderToStaticMarkup(
    createElement(DemandLifecycleControls, {
      locale: "en", requestId: "request", status, closedOutcome, showConfirm: false,
      labels: {
        confirm: "Confirm", confirmed: "Confirmed", close: "Close", reopen: "Reopen", closedNote: "Closed",
        error: "Error", limitUpgrade: "Upgrade", limitIndividual: "Limit",
      },
    }),
  );

  it("offers close for the submitted need", () => {
    expect(controls("submitted")).toContain('data-testid="demand-close"');
  });
  it.each(["completed", "withdrawn", null])("allows reopening for stored closure %s", (outcome) => {
    expect(controls("closed", outcome)).toContain('data-testid="demand-reopen"');
  });
  it.each(["discarded", undefined])("shows the closed state without reopening on %s", (outcome) => {
    const html = controls("closed", outcome);
    expect(html).toContain("Closed");
    expect(html).not.toContain('data-testid="demand-reopen"');
  });
});
