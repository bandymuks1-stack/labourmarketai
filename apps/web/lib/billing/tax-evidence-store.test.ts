/**
 * Stripe Tax evidence store — against a scripted fake of the service-role
 * client. Idempotency per Stripe object, event ordering, admin review state
 * kept on re-capture, verification updates on matching rows only, 42P01 →
 * needs-migration, and the superadmin gate on the review list / mark reviewed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/auth/superadmin", () => ({ isSuperadmin: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import { isSuperadmin } from "@/lib/auth/superadmin";
import { parseCheckoutSessionTax, type TaxEvidence } from "@/lib/billing/stripe-tax-core";
import { readLatestTaxEvidence } from "./tax-evidence-read";
import {
  applyTaxIdVerification,
  listTaxEvidenceForAdmin,
  markTaxEvidenceReviewed,
  upsertTaxEvidence,
} from "./tax-evidence-store";

interface Call {
  table: string;
  op: "insert" | "update" | "select";
  args: unknown[];
  filters: Array<[string, unknown]>;
}
type Outcome = { data?: unknown; error?: { code?: string } | null };

function installFakeAdmin(handler: (call: Call, index: number) => Outcome): Call[] {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const make = (op: Call["op"], args: unknown[]) => {
        const call: Call = { table, op, args, filters: [] };
        calls.push(call);
        const idx = calls.length - 1;
        const finish = () => {
          const out = handler(call, idx);
          // An UPDATE the script says nothing about matched its one row.
          const data = out.data !== undefined ? out.data : op === "update" && !out.error ? [{ id: "matched" }] : null;
          return { data, error: out.error ?? null };
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {
          eq(c: string, v: unknown) { call.filters.push([c, v]); return b; },
          not(c: string, _o: string, v: unknown) { call.filters.push([`not.${c}`, v]); return b; },
          or(v: string) { call.filters.push(["or", v]); return b; },
          is(c: string, v: unknown) { call.filters.push([`is.${c}`, v]); return b; },
          select() { return b; },
          order() { return b; },
          limit() { return b; },
          maybeSingle: () => Promise.resolve(finish()),
          then(ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) {
            return Promise.resolve(finish()).then(ok, err);
          },
        };
        return b;
      };
      return {
        insert: (...a: unknown[]) => make("insert", a),
        update: (...a: unknown[]) => make("update", a),
        select: (...a: unknown[]) => make("select", a),
      };
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(client as unknown as ReturnType<typeof createAdminClient>);
  return calls;
}

const DE_REVERSE: TaxEvidence = parseCheckoutSessionTax({
  id: "cs_de",
  customer: "cus_de",
  metadata: { owner_id: "owner-1", organization_id: "org-1" },
  customer_details: { business_name: "Beispiel GmbH", address: { country: "DE" }, tax_exempt: "reverse", tax_ids: [{ type: "eu_vat", value: "DE123456789" }] },
  automatic_tax: { enabled: true, status: "complete" },
  amount_subtotal: 9500,
  amount_total: 9500,
  currency: "eur",
  total_details: { amount_tax: 0, breakdown: { taxes: [{ amount: 0, taxable_amount: 9500, taxability_reason: "reverse_charge", rate: { percentage: 0, country: "DE" } }] } },
})!;

const EVENT = { id: "evt_2", created: 1_800_000_000 };

beforeEach(() => {
  vi.mocked(isSuperadmin).mockResolvedValue(true);
});

describe("upsertTaxEvidence", () => {
  it("first capture INSERTS one row with the review decision (DE reverse charge, VAT id pending → flagged)", async () => {
    const calls = installFakeAdmin((c) => (c.op === "select" ? { data: null } : {}));
    const r = await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null }, event: EVENT });
    expect(r).toBe("ok");
    const insert = calls.find((c) => c.op === "insert")!;
    const row = insert.args[0] as Record<string, unknown>;
    expect(row).toMatchObject({
      provider: "stripe",
      object_kind: "checkout_session",
      provider_object_id: "cs_de",
      organization_id: "org-1",
      owner_id: "owner-1",
      test_mode: true,
      billing_country: "DE",
      tax_id_value: "DE123456789",
      tax_id_verification_status: "pending",
      reverse_charge: true,
      amount_tax: 0,
      review_required: true,
      review_reason: "foreign_b2b_zero_tax_vat_id_pending",
      last_event_id: "evt_2",
    });
  });

  it("a replay of the same object UPDATES the same row (idempotent: never a second row)", async () => {
    const calls = installFakeAdmin((c) =>
      c.op === "select" ? { data: { id: "row-1", last_event_created_at: new Date(EVENT.created * 1000).toISOString(), reviewed_at: null } } : {},
    );
    const r = await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null }, event: EVENT });
    expect(r).toBe("ok");
    expect(calls.some((c) => c.op === "insert")).toBe(false);
    const up = calls.find((c) => c.op === "update")!;
    expect(up.filters).toContainEqual(["id", "row-1"]);
  });

  it("an OLDER event than the one that last wrote the row is skipped", async () => {
    const calls = installFakeAdmin((c) =>
      c.op === "select" ? { data: { id: "row-1", last_event_created_at: new Date((EVENT.created + 60) * 1000).toISOString() } } : {},
    );
    const r = await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null }, event: EVENT });
    expect(r).toBe("stale-event");
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("a row an admin reviewed keeps its review columns on re-capture", async () => {
    const calls = installFakeAdmin((c) =>
      c.op === "select" ? { data: { id: "row-1", last_event_created_at: null, reviewed_at: "2026-10-23T10:00:00Z", review_required: false } } : {},
    );
    await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null }, event: EVENT });
    const patch = calls.find((c) => c.op === "update")!.args[0] as Record<string, unknown>;
    expect(patch).not.toHaveProperty("review_required");
    expect(patch).not.toHaveProperty("review_reason");
  });

  it("an unreadable verification ('unknown') never replaces a status Stripe already gave", async () => {
    const calls = installFakeAdmin((c) =>
      c.op === "select" ? { data: { id: "row-1", last_event_created_at: null, reviewed_at: null, tax_id_verification_status: "verified" } } : {},
    );
    await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "unknown", verifiedName: null }, event: EVENT });
    const patch = calls.find((c) => c.op === "update")!.args[0] as Record<string, unknown>;
    // The stored status is left as it is (not rewritten) and decides the review.
    expect(patch).not.toHaveProperty("tax_id_verification_status");
    expect(patch.review_required).toBe(false);
  });

  it("a concurrent insert (23505) is decided again against the row the other delivery wrote", async () => {
    let selects = 0;
    const calls = installFakeAdmin((c) => {
      if (c.op === "select") {
        selects += 1;
        return selects === 1
          ? { data: null }
          : { data: { id: "row-1", last_event_created_at: new Date(EVENT.created * 1000).toISOString(), reviewed_at: null } };
      }
      if (c.op === "insert") return { error: { code: "23505" } };
      return {};
    });
    const r = await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null }, event: EVENT });
    expect(r).toBe("ok");
    const up = calls.find((c) => c.op === "update")!;
    expect(up.filters).toContainEqual(["id", "row-1"]);
    expect(up.filters).toContainEqual(["is.reviewed_at", null]);
  });

  // Codex #2685 (2): the guards hold at WRITE time, in the UPDATE itself.
  it("the update is conditional: no newer event, still unreviewed, no newer verification", async () => {
    const at = new Date(EVENT.created * 1000).toISOString();
    const calls = installFakeAdmin((c) =>
      c.op === "select" ? { data: { id: "row-1", last_event_created_at: at, reviewed_at: null, tax_id_verification_event_at: null } } : {},
    );
    await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null }, event: EVENT });
    const up = calls.find((c) => c.op === "update")!;
    expect(up.filters).toContainEqual(["is.reviewed_at", null]);
    const or = up.filters.find(([k]) => k === "or")![1] as string;
    expect(or).toContain(`last_event_created_at.lte.${at}`);
    expect(or).toContain("tax_id_verification_event_at.is.null");
  });

  it("an admin review that lands between the read and the write is never clobbered", async () => {
    let selects = 0;
    let updates = 0;
    const calls = installFakeAdmin((c) => {
      if (c.op === "select") {
        selects += 1;
        return { data: { id: "row-1", last_event_created_at: null, reviewed_at: selects === 1 ? null : "2026-11-30T09:00:00Z", review_required: false } };
      }
      updates += 1;
      // The first UPDATE carries reviewed_at IS NULL; the admin closed the row
      // in between, so it matches nothing.
      return updates === 1 ? { data: [] } : {};
    });
    const r = await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null }, event: EVENT });
    expect(r).toBe("ok");
    const ups = calls.filter((c) => c.op === "update");
    expect(ups).toHaveLength(2);
    const second = ups[1].args[0] as Record<string, unknown>;
    expect(second).not.toHaveProperty("review_required");
    expect(second).not.toHaveProperty("review_reason");
    expect(ups[1].filters).not.toContainEqual(["is.reviewed_at", null]);
  });

  it("a newer delivery that wins the race makes the older one stale, not a late overwrite", async () => {
    let selects = 0;
    const calls = installFakeAdmin((c) => {
      if (c.op === "select") {
        selects += 1;
        const t = selects === 1 ? EVENT.created - 60 : EVENT.created + 60;
        return { data: { id: "row-1", last_event_created_at: new Date(t * 1000).toISOString(), reviewed_at: null } };
      }
      return { data: [] };
    });
    const r = await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null }, event: EVENT });
    expect(r).toBe("stale-event");
    expect(calls.filter((c) => c.op === "update")).toHaveLength(1);
  });

  it("an update that never matches gives up with an error (bounded retries)", async () => {
    installFakeAdmin((c) => (c.op === "select" ? { data: { id: "row-1", last_event_created_at: null, reviewed_at: null } } : { data: [] }));
    expect(await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null }, event: EVENT })).toBe("error");
  });

  // Codex #2685 (1): the capture-time read is a verification watermark.
  it("a capture-time verification is stored with its read time as the watermark", async () => {
    const readAt = Date.UTC(2026, 10, 30, 9, 0, 0);
    const calls = installFakeAdmin((c) => (c.op === "select" ? { data: null } : {}));
    await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "verified", verifiedName: "Beispiel GmbH", readAt }, event: EVENT });
    const row = calls.find((c) => c.op === "insert")!.args[0] as Record<string, unknown>;
    expect(row).toMatchObject({ tax_id_verification_status: "verified", tax_id_verification_event_at: new Date(readAt).toISOString(), review_required: false });
  });

  it("the watermark has whole seconds, so a verification in the same second as the read still applies", async () => {
    const readAt = Date.UTC(2026, 10, 30, 9, 0, 0) + 750;
    const calls = installFakeAdmin((c) => (c.op === "select" ? { data: null } : {}));
    await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null, readAt }, event: EVENT });
    const row = calls.find((c) => c.op === "insert")!.args[0] as Record<string, unknown>;
    expect(row.tax_id_verification_event_at).toBe("2026-11-30T09:00:00.000Z");
    // The same-second verified event (Stripe `created` in whole seconds) is not stale.
    const verifiedAt = Math.floor(readAt / 1000);
    const pendingRow = {
      id: "row-1", automatic_tax_requested: true, automatic_tax_status: "complete", billing_country: "DE",
      amount_subtotal: 9500, amount_tax: 0, taxes: [{ amount: 0 }], tax_id_value: "DE123456789",
      tax_id_verification_status: "pending", review_required: true, review_reason: "foreign_b2b_zero_tax_vat_id_pending",
      reviewed_at: null, tax_id_verification_event_at: row.tax_id_verification_event_at,
    };
    const calls2 = installFakeAdmin((c) => (c.op === "select" ? { data: [pendingRow] } : {}));
    await applyTaxIdVerification({ providerCustomerId: "cus_de", taxIdValue: "DE123456789", status: "verified", verifiedName: null, event: { id: "evt_v", created: verifiedAt } });
    expect(calls2.find((c) => c.op === "update")!.args[0]).toMatchObject({ tax_id_verification_status: "verified", review_required: false });
  });

  // Codex #2685: a retained (stored) verification must still be the one read at write time.
  it("a verification that lands between the read and the write is not overwritten by a retained-status decision", async () => {
    const pendingAt = "2026-11-30T09:00:00.000Z";
    let selects = 0;
    let updates = 0;
    const calls = installFakeAdmin((c) => {
      if (c.op === "select") {
        selects += 1;
        return {
          data:
            selects === 1
              ? { id: "row-1", last_event_created_at: null, reviewed_at: null, tax_id_verification_status: "pending", tax_id_verification_event_at: pendingAt }
              : { id: "row-1", last_event_created_at: null, reviewed_at: null, tax_id_verification_status: "verified", tax_id_verification_event_at: "2026-11-30T09:01:00.000Z" },
        };
      }
      updates += 1;
      // The first UPDATE still expects pending; the verified event changed it.
      return updates === 1 ? { data: [] } : {};
    });
    // The capture read failed ("unknown"): the stored status is retained.
    const r = await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "unknown", verifiedName: null }, event: EVENT });
    expect(r).toBe("ok");
    const ups = calls.filter((c) => c.op === "update");
    expect(ups).toHaveLength(2);
    const firstOr = ups[0].filters.find(([k]) => k === "or")![1] as string;
    expect(firstOr).toContain("tax_id_verification_status.eq.pending");
    expect(firstOr).toContain(`tax_id_verification_event_at.lte.${pendingAt}`);
    expect(ups[0].args[0]).toMatchObject({ review_required: true });
    // Re-decided on the fresh verified row: no review, the verified status kept.
    expect(ups[1].args[0]).toMatchObject({ review_required: false });
    expect(ups[1].args[0]).not.toHaveProperty("tax_id_verification_status");
    expect(ups[1].filters.find(([k]) => k === "or")![1]).toContain("tax_id_verification_status.eq.verified");
  });

  it("a capture read OLDER than the stored verification keeps the stored result", async () => {
    const stored = "2026-11-30T09:05:00.000Z";
    const calls = installFakeAdmin((c) =>
      c.op === "select"
        ? { data: { id: "row-1", last_event_created_at: null, reviewed_at: null, tax_id_verification_status: "verified", tax_id_verification_event_at: stored } }
        : {},
    );
    await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: "pending", verifiedName: null, readAt: Date.parse(stored) - 60_000 }, event: EVENT });
    const patch = calls.find((c) => c.op === "update")!.args[0] as Record<string, unknown>;
    expect(patch).not.toHaveProperty("tax_id_verification_status");
    expect(patch).not.toHaveProperty("tax_id_verification_event_at");
    expect(patch.review_required).toBe(false);
  });

  it("table not applied (42P01) → needs-migration; other failures → error", async () => {
    installFakeAdmin(() => ({ error: { code: "42P01" } }));
    expect(await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: null, verifiedName: null }, event: EVENT })).toBe("needs-migration");
    installFakeAdmin(() => ({ error: { code: "XX000" } }));
    expect(await upsertTaxEvidence({ evidence: DE_REVERSE, testMode: true, verification: { status: null, verifiedName: null }, event: EVENT })).toBe("error");
  });
});

describe("applyTaxIdVerification", () => {
  const flagged = {
    id: "row-1",
    automatic_tax_requested: true,
    automatic_tax_status: "complete",
    billing_country: "DE",
    amount_subtotal: 9500,
    amount_tax: 0,
    taxes: [{ amount: 0 }],
    tax_id_value: "DE 123 456 789",
    tax_id_verification_status: "pending",
    review_required: true,
    review_reason: "foreign_b2b_zero_tax_vat_id_pending",
    reviewed_at: null,
    tax_id_verification_event_at: null,
  };

  it("verified clears the flag on the matching row of that customer only", async () => {
    const other = { ...flagged, id: "row-2", tax_id_value: "FR999" };
    const calls = installFakeAdmin((c) => (c.op === "select" ? { data: [flagged, other] } : {}));
    const r = await applyTaxIdVerification({ providerCustomerId: "cus_de", taxIdValue: "DE123456789", status: "verified", verifiedName: "Beispiel GmbH", event: EVENT });
    expect(r).toBe("ok");
    expect(calls[0].filters).toContainEqual(["provider_customer_id", "cus_de"]);
    const updates = calls.filter((c) => c.op === "update");
    expect(updates).toHaveLength(1);
    expect(updates[0].filters).toContainEqual(["id", "row-1"]);
    expect(updates[0].args[0]).toMatchObject({ tax_id_verification_status: "verified", review_required: false, review_reason: null });
  });

  // Codex #2685 (1): an older tax_id.updated never overwrites a newer verified result.
  it("an event older than the capture-time verified watermark is ignored", async () => {
    const watermark = new Date((EVENT.created + 300) * 1000).toISOString();
    const verified = { ...flagged, tax_id_verification_status: "verified", review_required: false, review_reason: null, tax_id_verification_event_at: watermark };
    const calls = installFakeAdmin((c) => (c.op === "select" ? { data: [verified] } : {}));
    const r = await applyTaxIdVerification({ providerCustomerId: "cus_de", taxIdValue: "DE123456789", status: "pending", verifiedName: null, event: EVENT });
    expect(r).toBe("ok");
    expect(calls.filter((c) => c.op === "update")).toEqual([]);
  });

  it("the verification write is conditional on the watermark and on the row still being unreviewed", async () => {
    const calls = installFakeAdmin((c) => (c.op === "select" ? { data: [flagged] } : {}));
    await applyTaxIdVerification({ providerCustomerId: "cus_de", taxIdValue: "DE123456789", status: "verified", verifiedName: null, event: EVENT });
    const up = calls.find((c) => c.op === "update")!;
    expect(up.filters).toContainEqual(["is.reviewed_at", null]);
    expect(up.filters.find(([k]) => k === "or")![1]).toContain(`tax_id_verification_event_at.lte.${new Date(EVENT.created * 1000).toISOString()}`);
  });

  it("a review closed concurrently is re-read and kept (the status still lands)", async () => {
    let updates = 0;
    const calls = installFakeAdmin((c) => {
      if (c.op === "select") {
        return c.filters.some(([k]) => k === "id")
          ? { data: { ...flagged, reviewed_at: "2026-11-30T09:00:00Z", review_required: false } }
          : { data: [flagged] };
      }
      updates += 1;
      return updates === 1 ? { data: [] } : {};
    });
    expect(await applyTaxIdVerification({ providerCustomerId: "cus_de", taxIdValue: "DE123456789", status: "verified", verifiedName: null, event: EVENT })).toBe("ok");
    const ups = calls.filter((c) => c.op === "update");
    expect(ups).toHaveLength(2);
    expect(ups[1].args[0]).toMatchObject({ tax_id_verification_status: "verified" });
    expect(ups[1].args[0]).not.toHaveProperty("review_required");
  });

  it("no evidence table yet → needs-migration (the route treats it as nothing to do)", async () => {
    installFakeAdmin(() => ({ error: { code: "42P01" } }));
    expect(await applyTaxIdVerification({ providerCustomerId: "cus", taxIdValue: "DE1", status: "verified", verifiedName: null, event: EVENT })).toBe("needs-migration");
  });
});

describe("superadmin review list and mark reviewed", () => {
  it("non-admins read nothing and cannot mark", async () => {
    vi.mocked(isSuperadmin).mockResolvedValue(false);
    const calls = installFakeAdmin(() => ({ data: [] }));
    expect(await listTaxEvidenceForAdmin()).toEqual({ status: "not_admin" });
    expect(await markTaxEvidenceReviewed({ id: "row-1", reviewerProfileId: "admin-1" })).toBe("not_admin");
    expect(calls).toEqual([]);
  });

  it("the list asks only for flagged rows", async () => {
    const calls = installFakeAdmin(() => ({ data: [] }));
    expect(await listTaxEvidenceForAdmin()).toEqual({ status: "ok", rows: [] });
    expect(calls[0].filters).toContainEqual(["review_required", true]);
  });

  it("mark reviewed records who/when and touches no amount", async () => {
    const calls = installFakeAdmin(() => ({ data: [{ id: "row-1" }] }));
    expect(await markTaxEvidenceReviewed({ id: "row-1", reviewerProfileId: "admin-1" })).toBe("ok");
    const patch = calls[0].args[0] as Record<string, unknown>;
    expect(patch).toMatchObject({ review_required: false, reviewed_by: "admin-1" });
    expect(Object.keys(patch).some((k) => k.startsWith("amount_") || k === "taxes" || k === "review_reason")).toBe(false);
  });
});

// Codex #2685 (3): the customer's "last payment" is the latest by the provider's time.
describe("readLatestTaxEvidence", () => {
  it("orders by the provider event time, then invoice over session, then a fixed id — never by insertion time", async () => {
    const orders: Array<[string, unknown]> = [];
    const filters: Array<[string, unknown]> = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {
      from() { return b; },
      select() { return b; },
      eq(c: string, v: unknown) { filters.push([c, v]); return b; },
      order(c: string, o: unknown) { orders.push([c, o]); return b; },
      limit() { return b; },
      maybeSingle: () => Promise.resolve({ data: { amount_tax: 0, amount_total: 9500, currency: "eur", reverse_charge: true, created_at: "2026-11-30T09:00:00Z" }, error: null }),
    };
    const r = await readLatestTaxEvidence(b, { organizationId: "org-1", testMode: true });
    expect(r?.amountTotal).toBe(9500);
    expect(filters).toEqual([["organization_id", "org-1"], ["test_mode", true]]);
    expect(orders.map(([c]) => c)).toEqual(["last_event_created_at", "object_kind", "provider_object_id"]);
    expect(orders[0][1]).toEqual({ ascending: false, nullsFirst: false });
    expect(orders.some(([c]) => c === "created_at")).toBe(false);
  });
});
