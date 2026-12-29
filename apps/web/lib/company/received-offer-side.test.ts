import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const client = vi.hoisted(() => ({ auth: { getUser: vi.fn() }, from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => client }));

import { listReceivedOffers } from "./team-offer";

type Row = Record<string, string>;
const me = "this-session";
const membership = (organization_id: string, role: string, status = "active", profile_id = me) =>
  ({ organization_id, role, status, profile_id });

function arm(table: string, rows: Row[] | null) {
  let selected = rows;
  const query = {
    select: () => query,
    eq: (col: string, value: string) => {
      selected = selected?.filter((row) => row[col] === value) ?? null;
      return query;
    },
    in: (col: string, values: string[]) => {
      selected = selected?.filter((row) => values.includes(row[col]!)) ?? null;
      return query;
    },
    order: () => query,
    range: (start: number, end: number) => selected
      ? { data: selected.slice(start, end + 1), count: selected.length, error: null }
      : { data: null, count: null, error: { message: table } },
  };
  return query;
}

const offers = ["member-manager", "engaged", "direct-owner", "revoked", "ordinary", "other-user", "independent"];
let tables: Record<string, Row[] | null>;
beforeEach(() => {
  vi.clearAllMocks();
  tables = {
    company_memberships: [
      ...Array.from({ length: 205 }, (_, i) => membership(`previous-${i}`, "owner")),
      membership("member-manager", "manager"), membership("revoked", "manager", "revoked"),
      membership("ordinary", "member"), membership("other-user", "manager", "active", "someone-else"),
    ],
    engagement_contexts: [{ organization_id: "engaged", profile_id: me, status: "active", relationship_slug: "external_manager" }],
    organizations: [{ id: "direct-owner", owner_profile_id: me }],
  };
  client.from.mockImplementation((table: string) => arm(table, tables[table] ?? null));
  client.auth.getUser.mockResolvedValue({ data: { user: { id: me } } });
  client.rpc.mockResolvedValue({ data: offers.map((team_org_id) => ({
    offer_id: `offer-${team_org_id}`, team_org_id, status: "offered", offer_kind: "organization",
  })), error: null });
});

describe("the side of each offer the receiver is allowed to see", () => {
  it("uses three own relations for the whole list, including a manager beyond the first page", async () => {
    const read = await listReceivedOffers("need");
    expect(read.status === "ok" && read.rows.map((row) => row.mySide)).toEqual([
      "supplier", "supplier", "supplier", "receiver", "receiver", "receiver", "receiver",
    ]);
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.from).toHaveBeenCalledTimes(3);
  });

  it("keeps positive supplier matches when another relation fails, without guessing who can answer", async () => {
    tables.company_memberships = null;
    const read = await listReceivedOffers("need");
    expect(read.status === "ok" && read.rows.map((row) => row.mySide)).toEqual([
      null, "supplier", "supplier", null, null, null, null,
    ]);
  });

  it("a third party sees no offer and triggers no authority reads", async () => {
    client.rpc.mockResolvedValue({ data: [], error: null });
    expect(await listReceivedOffers("need")).toEqual({ status: "ok", rows: [] });
    expect(client.from).not.toHaveBeenCalled();
  });
});
