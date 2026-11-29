import type { SupabaseClient } from "@supabase/supabase-js";
import { countRequestsForAdminReview } from "@/lib/buyer/admin-request-review";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Source-level guards for the admin manual-review clarity work (PR B).
 *
 *   1. The priority helper is PURE (no server-only, no clock/network).
 *   2. The admin listing is READ-ONLY (no mutation, no AI/OCR/extraction).
 *   3. The admin dashboard mounts the review section.
 *   4. LT + EN copy is present and honest (no fake AI/verification).
 */

const APP_ROOT = join(__dirname, "..", "..");
function read(rel: string): string {
  return readFileSync(join(APP_ROOT, rel), "utf8");
}

const FORBIDDEN = [
  "ai suprato",
  "automatiškai patikrinta",
  "garantuotai tinkamiausias",
  "patvirtinta",
  "verified",
  "automatically verified",
  "ai understood",
  "best match",
];

describe("Guard: admin-review-priority helper is pure", () => {
  const src = read("lib/buyer/admin-review-priority.ts");
  it("is NOT server-only", () => {
    expect(src).not.toMatch(/import\s+["']server-only["']/);
  });
  it("has no clock / network / randomness", () => {
    expect(src).not.toMatch(/Date\.now|new Date\(|Math\.random|fetch\(/);
  });
  it("exports the four admin-review statuses", () => {
    for (const s of [
      "review_ready",
      "manual_review_needed",
      "missing_description",
      "missing_files",
    ]) {
      expect(src).toContain(`"${s}"`);
    }
  });
});

describe("Guard: admin request-review listing is read-only", () => {
  const src = read("lib/buyer/admin-request-review.ts");

  it("is server-only", () => {
    expect(src).toMatch(/import\s+["']server-only["']/);
  });

  it("performs no mutation and no fake intelligence", () => {
    // Strip comments so the doctrine notes don't false-trigger.
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    expect(codeOnly).not.toMatch(/\.insert\(/);
    expect(codeOnly).not.toMatch(/\.update\(/);
    expect(codeOnly).not.toMatch(/\.delete\(/);
    expect(codeOnly).not.toMatch(/\.upsert\(/);
    expect(codeOnly).not.toMatch(/\.rpc\(/);
    // No extraction / analysis mutation, no signed-url minting here.
    expect(codeOnly).not.toMatch(/extracted_text/);
    expect(codeOnly).not.toMatch(/createSignedUrl/);
    expect(codeOnly).not.toMatch(/analysis_status/);
  });

  it("derives priority from the deterministic helper", () => {
    expect(src).toMatch(/computeAdminReviewPriority\(/);
  });

  it("classifies file readiness from MIME metadata only (PR F)", () => {
    // Reads mime_type (metadata) and the deterministic readiness helper —
    // never file bytes. (The read-only assertion above already forbids
    // .download / extracted_text / createSignedUrl.)
    expect(src).toMatch(/mime_type/);
    expect(src).toMatch(/computeExtractionReadiness\(/);
    expect(src).toMatch(/hasUsefulDescription/);
  });
});

describe("Overview counts the same bounded manual-review listing", () => {
  it.each([
    { admitted: true, error: null, expected: 3 },
    { admitted: true, error: { code: "42P01" }, expected: 0 },
    { admitted: true, error: { code: "08006" }, expected: 0 },
    { admitted: false, error: null, expected: 0 },
  ])("returns $expected with user signal $admitted and error $error", async ({ admitted, error, expected }) => {
    const limit = vi.fn().mockResolvedValue({ data: error ? null : [{}, {}, {}], error });
    const order = vi.fn().mockReturnValue({ limit });
    const select = vi.fn().mockReturnValue({ order });
    const from = vi.fn().mockReturnValue({ select });
    const getUser = vi.fn().mockResolvedValue({ data: { user: admitted ? { id: "operator" } : null } });
    const client = { from, auth: { getUser } } as unknown as SupabaseClient;
    await expect(countRequestsForAdminReview(client)).resolves.toBe(expected);
    if (admitted) {
      expect(from).toHaveBeenCalledExactlyOnceWith("customer_requests");
      expect(select).toHaveBeenCalledExactlyOnceWith("status");
      expect(order).toHaveBeenCalledExactlyOnceWith("created_at", { ascending: false });
      expect(limit).toHaveBeenCalledExactlyOnceWith(20);
    } else {
      expect(from).not.toHaveBeenCalled();
    }
  });
});

describe("Guard: admin dashboard mounts the review section", () => {
  const src = read("app/[locale]/dashboard/admin/page.tsx");
  it("imports + renders the read-only review listing", () => {
    expect(src).toMatch(
      /from\s+["']@\/lib\/buyer\/admin-request-review["']/,
    );
    expect(src).toMatch(/listRequestsForAdminReview\(/);
    expect(src).toMatch(/data-testid="admin-request-review"/);
  });
  it("is still gated by requireSuperadmin", () => {
    expect(src).toMatch(/requireSuperadmin\(\s*locale\s*\)/);
  });
});

describe("Guard: admin requestReview copy is present + honest (LT + EN)", () => {
  for (const locale of ["lt", "en"] as const) {
    it(`${locale}.json admin.requestReview keys present + no fake claims`, () => {
      const json = JSON.parse(read(`messages/${locale}.json`)) as Record<
        string,
        unknown
      >;
      const rr = (json.admin as Record<string, unknown>)
        .requestReview as Record<string, unknown>;
      expect(rr, `${locale} admin.requestReview missing`).toBeTruthy();
      for (const key of ["title", "help", "empty", "migrationBlocker"]) {
        expect(rr[key], `${locale} admin.requestReview.${key}`).toBeTruthy();
      }
      const priority = rr.priority as Record<string, string>;
      const action = rr.action as Record<string, string>;
      for (const s of [
        "review_ready",
        "manual_review_needed",
        "missing_description",
        "missing_files",
      ]) {
        expect(priority[s], `${locale} priority.${s}`).toBeTruthy();
        expect(action[s], `${locale} action.${s}`).toBeTruthy();
      }
      // PR F decision-support signals.
      const descriptionSignal = rr.descriptionSignal as Record<string, string>;
      expect(descriptionSignal?.present, `${locale} descriptionSignal.present`)
        .toBeTruthy();
      expect(descriptionSignal?.thin, `${locale} descriptionSignal.thin`)
        .toBeTruthy();
      const fileKinds = rr.fileKinds as Record<string, string>;
      for (const k of [
        "future_readable_text_file",
        "future_pdf_reader_needed",
        "future_ocr_needed",
        "manual_review_only",
      ]) {
        expect(fileKinds?.[k], `${locale} fileKinds.${k}`).toBeTruthy();
      }
      const flat = JSON.stringify(rr).toLowerCase();
      for (const phrase of FORBIDDEN) {
        expect(
          flat.includes(phrase),
          `${locale} admin.requestReview must not contain "${phrase}"`,
        ).toBe(false);
      }
    });
  }
});
