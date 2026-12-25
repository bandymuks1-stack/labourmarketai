import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  user: { id: "reader" } as { id: string } | null,
  listings: [] as Row[],
  index: [] as Row[],
  error: null as string | null,
  federate: vi.fn(async () => ({ rows: [], unavailable: [] })),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/telemetry/server-funnel", () => ({}));
vi.mock("@/lib/communication/direct-conversation", () => ({}));
vi.mock("@/lib/marketplace/federation", () => ({ readFederatedMarketRows: db.federate }));
vi.mock("@/lib/marketplace/listing-purchases-read", () => ({ attachPurchasable: async () => {} }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: db.user } }) },
    rpc: async () => ({ data: [], error: null }),
    from(table: string) {
      let rows = table === "marketplace_listings" ? db.listings : db.index;
      let error = db.error;
      const query = {
        select(cols: string) {
          if (error === "42703" && !cols.includes("expires_at")) error = null;
          return query;
        },
        order: () => query,
        eq(k: string, value: string) {
          rows = rows.filter((r) => r[k] === value);
          return query;
        },
        in(k: string, values: string[]) {
          rows = rows.filter((r) => values.includes(String(r[k])));
          return query;
        },
        or(clause: string) {
          const prefix = "expires_at.is.null,expires_at.gt.";
          expect(clause.startsWith(prefix)).toBe(true);
          const now = Date.parse(clause.slice(prefix.length));
          rows = rows.filter((r) => r.expires_at == null || Date.parse(String(r.expires_at)) > now);
          return query;
        },
        limit(n: number) {
          rows = rows.slice(0, n);
          return query;
        },
        then(done: (value: unknown) => void) {
          done(error ? { error: { code: error } } : { data: rows, error: null });
        },
      };
      return query;
    },
  }),
}));

import { discoverMarketplaceListings } from "./listings";

function listing(id: string, listing_kind: string, extra: Row = {}) {
  return {
    id, listing_kind, category: "accommodation", title: id, owner_id: "other",
    status: "active", updated_at: "2026-01-01", ...extra,
  };
}

beforeEach(() => {
  db.user = { id: "reader" };
  db.error = null;
  db.federate.mockClear();
  db.listings = [listing("a", "sale"), listing("b", "rental"), listing("c", "wanted")];
  db.index = db.listings.map((row) => ({
    ...row, origin_table: "marketplace_listings", origin_id: row.id,
    subject: row.category, direction: row.listing_kind === "wanted" ? "need" : "offer",
  }));
});

describe("marketplace listing discovery", () => {
  it.each([["sale", "a"], ["rental", "b"], ["wanted", "c"]])(
    "distinguishes %s within one subject and keeps the normal enquiry route",
    async (listingKind, id) => {
      const result = await discoverMarketplaceListings({ category: "accommodation", listingKind });
      expect(result).toMatchObject({
        kind: "ok", extended: true,
        rows: [{
          id, subject: "accommodation", domain: "work_resource", ownerId: null,
          destinationPath: "/dashboard/listings?focus=" + id, contactAction: "enquire",
          direction: id === "c" ? "need" : "offer",
        }],
      });
    },
  );

  it("applies the kind, domain, active status and expiry before the 200-row limit", async () => {
    db.listings = [
      ...Array.from({ length: 205 }, (_, i) => listing(String(i), "sale")),
      listing("closed", "rental", { status: "closed" }),
      listing("old", "rental", { expires_at: "2001-02-03" }),
      listing("goods", "rental", { category: "goods_other" }),
      listing("valid", "rental", { expires_at: "2099-01-01", organization_id: "other-company" }),
    ];
    expect(await discoverMarketplaceListings({ listingKind: "rental", domain: "work_resource" }))
      .toMatchObject({ rows: [{ id: "valid", ownerId: null, organizationId: null }] });
    expect(db.federate).not.toHaveBeenCalled();
  });

  it("does not present a vacancy or service as a listing for sale", async () => {
    for (const domain of ["job", "service"]) {
      expect(await discoverMarketplaceListings({ domain, listingKind: "sale" }))
        .toMatchObject({ kind: "ok", rows: [] });
    }
    expect(db.federate).not.toHaveBeenCalled();
  });

  it("still uses the index and federated sources for broad discovery", async () => {
    expect(await discoverMarketplaceListings()).toMatchObject({ rows: [{ id: "a" }, { id: "b" }, { id: "c" }] });
    expect(db.federate).toHaveBeenCalledTimes(1);
  });

  it("keeps the subject and kind on the legacy schema when extended columns are absent", async () => {
    db.error = "42703";
    expect(await discoverMarketplaceListings({ category: "goods_other", listingKind: "rental" }))
      .toMatchObject({ kind: "ok", extended: false, rows: [] });
    expect(await discoverMarketplaceListings({ category: "accommodation", listingKind: "rental" }))
      .toMatchObject({ kind: "ok", extended: false, rows: [{ id: "b" }] });
  });

  it("preserves errors and requires a signed-in caller", async () => {
    db.error = "42501";
    expect(await discoverMarketplaceListings({ listingKind: "sale" })).toEqual({ kind: "unavailable" });
    db.user = null;
    expect(await discoverMarketplaceListings({ listingKind: "rental" })).toEqual({ kind: "not-authed" });
  });
});
