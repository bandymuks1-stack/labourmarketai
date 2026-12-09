/**
 * OI-188 — the Paid Services Terms version identity and the server verdict.
 *
 *   - the pinned sha256 IS the hash of the text the version names (LT,
 *     primary, LF line endings): editing the text without moving the version
 *     and the hash fails here;
 *   - the verdict accepts only the current version AND a literal `true`
 *     business-buyer confirmation.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PAID_SERVICES_TERMS, evaluatePaidTermsAcceptance } from "@/lib/billing/paid-terms-core";

const REPO = join(__dirname, "..", "..", "..", "..");

describe("version identity", () => {
  it("the pinned hash is the sha256 of the named document (LF)", () => {
    const text = readFileSync(join(REPO, PAID_SERVICES_TERMS.sourcePath), "utf8").replace(/\r\n/g, "\n");
    expect(createHash("sha256").update(text, "utf8").digest("hex")).toBe(PAID_SERVICES_TERMS.documentSha256);
  });

  it("while the text is the unreviewed draft, the version says so", () => {
    expect(PAID_SERVICES_TERMS.sourcePath).toMatch(/drafts\//);
    expect(PAID_SERVICES_TERMS.version).toMatch(/draft/);
  });
});

describe("evaluatePaidTermsAcceptance", () => {
  const ok = { acceptedTermsVersion: PAID_SERVICES_TERMS.version, businessBuyerConfirmed: true };

  it("current version + business buyer → ok, with the version and hash to record", () => {
    expect(evaluatePaidTermsAcceptance(ok)).toEqual({
      ok: true, version: PAID_SERVICES_TERMS.version, documentSha256: PAID_SERVICES_TERMS.documentSha256,
    });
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
