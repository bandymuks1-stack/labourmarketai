/**
 * OI-188 — the Paid Services Terms version identity and the server verdict.
 *
 *   - the pinned sha256 IS the hash of the text the version names (LT,
 *     primary, LF line endings): editing the text without moving the version
 *     and the hash fails here;
 *   - the verdict accepts only the current version AND a literal `true`
 *     business-buyer confirmation;
 *   - OI-193 (buyer-neutral): the verdict names the buyer type; only the
 *     business path is sold, a consumer buyer type is refused until the
 *     consumer checkout exists, and the migration encodes the same rules.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  PAID_SERVICES_TERMS,
  PAID_TERMS_STATUS,
  evaluatePaidTermsAcceptance,
  resolveCheckoutBuyerType,
} from "@/lib/billing/paid-terms-core";

const REPO = join(__dirname, "..", "..", "..", "..");

describe("version identity", () => {
  it("the pinned hash is the sha256 of the named document (LF)", () => {
    const text = readFileSync(join(REPO, PAID_SERVICES_TERMS.sourcePath), "utf8").replace(/\r\n/g, "\n");
    expect(createHash("sha256").update(text, "utf8").digest("hex")).toBe(PAID_SERVICES_TERMS.documentSha256);
  });

  it("while the text is the unreviewed draft, the version says so", () => {
    if (PAID_TERMS_STATUS !== "draft") return; // published: lib/guards/paid-terms-publication.test.ts
    expect(PAID_SERVICES_TERMS.sourcePath).toMatch(/drafts\//);
    expect(PAID_SERVICES_TERMS.version).toMatch(/draft/);
  });
});

describe("evaluatePaidTermsAcceptance", () => {
  const ok = { acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true };

  it("current version + business buyer → ok, with the version and hash to record", () => {
    expect(evaluatePaidTermsAcceptance(ok)).toEqual({
      ok: true, version: PAID_SERVICES_TERMS.version, documentSha256: PAID_SERVICES_TERMS.documentSha256,
      buyerType: "business",
    });
    expect(evaluatePaidTermsAcceptance({ ...ok, buyerType: "business" })).toMatchObject({ ok: true, buyerType: "business" });
  });

  it("missing or empty acceptance → 400 terms_not_accepted", () => {
    for (const acceptedTermsVersion of [undefined, null, ""]) {
      expect(evaluatePaidTermsAcceptance({ ...ok, acceptedTermsVersion })).toEqual({ ok: false, status: 400, reason: "terms_not_accepted" });
    }
  });

  it("another version → 409 terms_version_stale", () => {
    expect(evaluatePaidTermsAcceptance({ ...ok, acceptedTermsVersion: "2026-10-27.v1" })).toEqual({ ok: false, status: 409, reason: "terms_version_stale" });
  });

  it("only literal true confirms a business buyer", () => {
    for (const businessBuyerConfirmed of [undefined, null, false, "true", 1]) {
      expect(evaluatePaidTermsAcceptance({ ...ok, businessBuyerConfirmed })).toEqual({ ok: false, status: 400, reason: "business_buyer_required" });
    }
  });
});

describe("buyer-neutral record (OI-193)", () => {
  it("every checkout sold today is a business purchase, for an organization or a profile subject", () => {
    expect(resolveCheckoutBuyerType({ subjectType: "organization" })).toBe("business");
    expect(resolveCheckoutBuyerType({ subjectType: "profile" })).toBe("business");
  });

  it("a consumer buyer type is refused until the consumer checkout exists (403), even with the B2B box ticked", () => {
    for (const businessBuyerConfirmed of [true, false, undefined]) {
      expect(
        evaluatePaidTermsAcceptance({ acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed, buyerType: "consumer" }),
      ).toEqual({ ok: false, status: 403, reason: "consumer_checkout_not_offered" });
    }
  });

  describe("migration 20261209080000 encodes the same rules", () => {
    const sql = readFileSync(
      join(REPO, "supabase", "migrations", "20261209080000_billing_paid_terms_acceptances_v1.sql"),
      "utf8",
    ).replace(/\r\n/g, "\n");
    const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");

    it("no blanket business-only CHECK: the confirmation is required for a business buyer only", () => {
      expect(flat).not.toMatch(/business_buyer_confirmed boolean not null check \(business_buyer_confirmed\)/);
      expect(flat).toContain("buyer_type text not null check (buyer_type in ('business', 'consumer'))");
      expect(flat).toContain("check (buyer_type <> 'business' or business_buyer_confirmed)");
      expect(flat).toContain("check (buyer_type <> 'consumer' or not business_buyer_confirmed)");
      expect(flat).toContain("check (buyer_type <> 'consumer' or subject_type = 'profile')");
    });

    it("subject types mirror BillingSubject; a person subject carries no organization", () => {
      expect(flat).toContain("subject_type text not null check (subject_type in ('organization', 'profile'))");
      expect(flat).toContain("check (subject_type <> 'profile' or organization_id is null)");
    });

    it("the withdrawal acknowledgement is nullable and consumer-only", () => {
      expect(flat).toMatch(/withdrawal_acknowledged_at timestamptz,/);
      expect(flat).toContain("check (buyer_type = 'consumer' or withdrawal_acknowledged_at is null)");
    });

    it("RLS (N1, review of #4056): only billing managers (owner/admin) read organization rows, the person reads their own profile rows", () => {
      expect(flat).toContain(
        "(subject_type = 'organization' and organization_id is not null and public.org_owner_admin_v1(organization_id))",
      );
      // A plain member is never a reader of the terms acceptance evidence.
      expect(flat).not.toContain("is_active_org_member(organization_id)");
      expect(flat).toContain("(subject_type = 'profile' and user_id = (select auth.uid()))");
    });
  });
});
