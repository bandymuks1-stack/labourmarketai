import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The reads of the goods purchases (registry 6.13) over a stubbed database:
 * the tab and the bell name the same purchases, an unreadable table is
 * "unavailable" on the tab and 0 in the bell, and unknown memberships are
 * never read as "you left".
 */

const ME = "p-me";
type Row = Record<string, unknown>;
let rows: Row[] = [];
let failure: { code: string } | null = null;
let workspace: Record<string, unknown> = {};

vi.mock("server-only", () => ({}));
vi.mock("@/lib/company/active-organization", () => ({ getWorkspaceContext: async () => workspace }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: ME } } }) },
    from: () => {
      let statuses: string[] = [];
      let max = 0;
      const and: ((r: Row) => boolean)[] = [];
      const query = {
        select: () => query,
        or: () => query,
        in: (_: string, values: string[]) => ((statuses = values), query),
        order: () => query,
        gt: (c: string, v: string) => (and.push((r) => r[c] != null && String(r[c]) > v), query),
        is: (c: string, v: unknown) => (and.push((r) => (r[c] ?? null) === v), query),
        limit: (n: number) => ((max = n), query),
        then: (done: (r: unknown) => unknown) =>
          done(
            failure
              ? { data: null, error: failure }
              : { data: rows.filter((r) => statuses.includes(String(r.status)) && and.every((f) => f(r))).slice(0, max), error: null },
          ),
      };
      return query;
    },
  }),
}));

import { getListingPurchaseAttention, listMyListingPurchases } from "./listing-purchases-read";

const org = (id: string, relationship: string) => ({ id, name: `Org ${id}`, kind: "organization", relationship });
const row = (id: string, over: Row): Row => ({
  id,
  buyer_id: "p-buyer",
  seller_id: ME,
  buyer_organization_id: null,
  seller_organization_id: null,
  listing_title: "Chair",
  quantity: 1,
  fulfilment_method: "pickup",
  status: "requested",
  created_at: "2026-12-01T00:00:00Z",
  ...over,
});

beforeEach(() => {
  rows = [];
  failure = null;
  workspace = { workspaces: [], activeWorkspaceId: "personal", membershipsComplete: true };
});

describe("goods purchases, read", () => {
  it("a rental that still runs is listed once, behind any number of newer closed ones", async () => {
    const stay = { starts_on: "2020-01-01", ends_on: "9999-01-01", fulfilment_method: null, status: "fulfilled" };
    rows = [
      row("fresh", stay),
      ...Array.from({ length: 300 }, (_, i) => row(`closed-${i}`, { status: "cancelled", cancelled_by: "buyer" })),
      row("running", stay),
      row("over", { ...stay, ends_on: "2020-02-01" }),
    ];
    const list = await listMyListingPurchases();
    if (list.kind !== "ok") throw new Error(list.kind);
    const ids = list.selling.map((r) => r.id);
    expect(ids.filter((id) => id === "running" || id === "fresh").sort()).toEqual(["fresh", "running"]);
    expect(ids).not.toContain("over");
  });

  it("the tab lists first what the bell counts, behind any number of closed ones", async () => {
    rows = [
      ...Array.from({ length: 300 }, (_, i) => row(`closed-${i}`, { status: "cancelled", cancelled_by: "buyer" })),
      row("mark", { status: "accepted", seller_id: "p-s", buyer_id: ME }),
      row("ask", {}),
    ];
    const list = await listMyListingPurchases();
    if (list.kind !== "ok") throw new Error(list.kind);
    expect(list.selling[0].id).toBe("ask");
    expect(list.buying[0].id).toBe("mark");
    expect(await getListingPurchaseAttention()).toMatchObject({ toAnswer: 1, toMark: 1 });
  });

  it("a rental carries its days and runs until its last one; housing has no handover method", async () => {
    const stay = { status: "fulfilled", fulfilment_method: null, starts_on: "2020-01-01", ends_on: "9000-01-01" };
    rows = [
      row("stay", { ...stay, project: { title: "Site" } }),
      row("left", { ...stay, ended_on: "2020-02-01", ended_by: "buyer" }),
      row("over", { ...stay, ends_on: "2020-03-01" }),
      row("broken", { fulfilment_method: null }),
    ];
    const list = await listMyListingPurchases();
    if (list.kind !== "ok") throw new Error(list.kind);
    const byId = new Map(list.selling.map((r) => [r.id, r.rental]));
    expect([...byId.keys()].sort()).toEqual(["left", "over", "stay"]);
    expect(byId.get("stay")).toMatchObject({ running: true, projectTitle: "Site" });
    expect(byId.get("left")).toMatchObject({ running: false, endedOn: "2020-02-01", endedBy: "buyer" });
    expect(byId.get("over")?.running).toBe(false);
    expect(list.selling[0].id).toBe("stay");
  });

  it("an organization's purchase is named by it, and shown and counted in its workspace alone", async () => {
    rows = [row("a", { seller_id: "p-other", seller_organization_id: "A" })];
    workspace = { workspaces: [org("A", "manager"), org("B", "owner")], activeWorkspaceId: "A", membershipsComplete: true };
    const inA = await listMyListingPurchases();
    expect(inA.kind === "ok" && inA.selling.map((r) => r.organizationName)).toEqual(["Org A"]);
    expect((await getListingPurchaseAttention()).toAnswer).toBe(1);
    workspace = { ...workspace, activeWorkspaceId: "B" };
    expect(await listMyListingPurchases()).toEqual({ kind: "ok", buying: [], selling: [] });
    expect((await getListingPurchaseAttention()).toAnswer).toBe(0);
  });

  it("the count names the organization only when a row of it waits", async () => {
    workspace = { workspaces: [org("A", "manager")], activeWorkspaceId: "A", membershipsComplete: true };
    rows = [
      row("mine", {}),
      row("sale", { seller_id: "p-other", seller_organization_id: "A", status: "accepted", buyer_handed_over_at: "2026-12-02T00:00:00Z" }),
    ];
    const list = await listMyListingPurchases();
    if (list.kind !== "ok") throw new Error(list.kind);
    expect(list.selling.find((item) => item.id === "sale")?.actingOrganizationId).toBe("A");
    expect(list.selling.find((item) => item.id === "mine")?.actingOrganizationId).toBeNull();
    expect(await getListingPurchaseAttention()).toEqual({
      toAnswer: 1,
      toMark: 1,
      toAnswerOrganizationId: null,
      toMarkOrganizationId: "A",
    });
  });

  it("an employee of the organization gets no side in it", async () => {
    rows = [row("a", { seller_id: "p-other", seller_organization_id: "A" })];
    workspace = { workspaces: [org("A", "employee")], activeWorkspaceId: "A", membershipsComplete: true };
    expect(await listMyListingPurchases()).toEqual({ kind: "ok", buying: [], selling: [] });
  });

  it("a plain member who manages the organization by an engagement has its side", async () => {
    rows = [
      row("sale", { seller_id: "p-other", seller_organization_id: "A" }),
      row("bought", { buyer_id: ME, seller_id: "p-s", buyer_organization_id: "A", status: "accepted" }),
    ];
    workspace = {
      workspaces: [{ ...org("A", "other"), governanceRole: "member", engagementManages: true }],
      activeWorkspaceId: "A",
      membershipsComplete: true,
    };
    const list = await listMyListingPurchases();
    if (list.kind !== "ok") throw new Error(list.kind);
    expect(list.selling.map((r) => [r.mayAct, r.organizationName])).toEqual([[true, "Org A"]]);
    expect(list.buying.map((r) => [r.mayAct, r.organizationName])).toEqual([[true, "Org A"]]);
    expect(await getListingPurchaseAttention()).toMatchObject({ toAnswer: 1, toMark: 1 });
  });

  it("a buyer who left the company reads the purchase and nothing waits on them", async () => {
    rows = [row("a", { buyer_id: ME, seller_id: "p-s", buyer_organization_id: "A", status: "accepted" })];
    const list = await listMyListingPurchases();
    expect(list.kind === "ok" && list.buying.map((r) => [r.mayAct, r.organizationName])).toEqual([[false, null]]);
    expect(await getListingPurchaseAttention()).toMatchObject({ toAnswer: 0, toMark: 0 });
  });

  it("a failed read is unavailable on the tab and 0 in the bell; so are unknown memberships", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    failure = { code: "PGRST205" };
    expect(await listMyListingPurchases()).toEqual({ kind: "unavailable" });
    expect(quiet).toHaveBeenCalledTimes(1);
    expect(await getListingPurchaseAttention()).toMatchObject({ toAnswer: 0, toMark: 0 });
    expect(quiet).toHaveBeenCalledTimes(1);
    failure = null;
    workspace = { ...workspace, membershipsComplete: false };
    expect(await listMyListingPurchases()).toEqual({ kind: "unavailable" });
    quiet.mockRestore();
  });
});
