import { beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A PERSON'S PROFESSIONAL HISTORY IS NEVER CAPPED BY A PLAN (OI-196).
 *
 * Owner rule 2026-12-09 (canonical): no plan, add-on or organization limit may
 * restrict a person's right to their own professional history, competences or
 * Living CV. Free base functionality stays free.
 *
 * THE DEFECT (D-1, plan-economics audit 2026-12-09). A worker's journal photo
 * taken in an organization's engagement context was checked against THAT
 * ORGANIZATION's storage cap before upload, and refused ("quota") when the
 * organization was full. The stacked paid-tiers work moved the same door onto
 * the organization's PLAN allowance, failing closed when usage was unreadable.
 * Either way, an organization's limit decided whether a person's own work
 * evidence was kept.
 *
 * THE RULE PINNED HERE. The personal write paths below never import or call
 * the organization storage cap, the plan storage allowance gate, or the plan
 * entitlements. Abuse bounds that do not depend on any plan (MIME allow-list,
 * per-file size, one photo per entry, owner-scoped RLS, rate limits) are not
 * affected. Organization-owned documents keep the organization cap.
 */

const ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

/** Personal journal, evidence, skills and Living CV write paths. */
const PERSONAL_WRITE_MODULES = [
  // journal + its photo evidence
  "lib/journal/photo-upload.ts",
  "lib/journal/actions.ts",
  "lib/journal/journal-write-core.ts",
  "lib/journal/edit-entry.ts",
  "lib/journal/confirm-actions.ts",
  "lib/journal/quick-confirm-actions.ts",
  "lib/journal/task-evidence-actions.ts",
  // skills
  "lib/journal/journal-entry-skills-actions.ts",
  "lib/journal/skill-pipeline-actions.ts",
  "lib/profile/stated-skill-actions.ts",
  "lib/profile/profile-skill-claims-actions.ts",
  "lib/skills/candidate-clarifications-actions.ts",
  // Living CV sections
  "lib/profile/cv-section-import-actions.ts",
  "lib/profile/cv-ai-structuring-actions.ts",
  "lib/worker/worker-achievements-actions.ts",
  "lib/worker/worker-education-actions.ts",
  "lib/worker/worker-languages-actions.ts",
  "lib/worker/work-card-actions.ts",
  "lib/worker/actions.ts",
] as const;

/** Module specifiers that carry an organization cap or a plan decision. */
const FORBIDDEN_IMPORTS: readonly RegExp[] = [
  /from\s+["']@\/lib\/billing\//,
  /from\s+["'][^"']*storage\/org-storage-quota["']/,
  /from\s+["'][^"']*storage\/org-storage-actions["']/,
  /from\s+["'][^"']*storage-allowance-(gate|core)["']/,
];

/** Calls that refuse by an organization's cap or plan. */
const FORBIDDEN_CALLS: readonly RegExp[] = [
  /\borgStorageQuotaExceeded\s*\(/,
  /\bjournalPhotoQuotaExceeded\s*\(/,
  /\bjournalPhotoStorageRefusedAction\s*\(/,
  /\bgateOrgStorage\s*\(/,
  /\bdecideStorage\s*\(/,
  /\bgetEffectiveEntitlements\s*\(/,
  /\bentitlementAllows\s*\(/,
];

describe("personal history write paths never consult an organization cap or plan", () => {
  for (const rel of PERSONAL_WRITE_MODULES) {
    it(`${rel} exists (a rename must move this pin, not drop it)`, () => {
      expect(existsSync(join(ROOT, rel))).toBe(true);
    });
    it(`${rel} imports no org storage cap, allowance gate or plan entitlements`, () => {
      const src = read(rel);
      for (const re of FORBIDDEN_IMPORTS) expect(src).not.toMatch(re);
      for (const re of FORBIDDEN_CALLS) expect(src).not.toMatch(re);
    });
  }

  it("the worker's own document upload core never asks the organization cap", () => {
    const src = read("lib/documents/document-file-actions.ts");
    const start = src.indexOf("async function uploadWorkerDocumentFileCore(");
    const end = src.indexOf("export async function uploadOrgDocumentFileAction(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const workerCore = src.slice(start, end);
    for (const re of FORBIDDEN_CALLS) expect(workerCore).not.toMatch(re);
  });

  it("NEGATIVE CONTROL: organization-owned documents keep the organization cap", () => {
    const src = read("lib/documents/document-file-actions.ts");
    const orgDoor = src.slice(src.indexOf("export async function uploadOrgDocumentFileAction("));
    // The organization cap is either the fair-use quota or, with the paid
    // tiers (OI-191), the plan storage allowance gate over the same count.
    expect(orgDoor).toMatch(/\b(orgStorageQuotaExceeded|gateOrgStorage)\s*\(/);
  });

  it("the org storage module no longer offers a journal-photo refusal", () => {
    expect(read("lib/storage/org-storage-quota.ts")).not.toMatch(/journalPhotoQuotaExceeded/);
  });

  it("the plan storage allowance has no journal-photo door (OI-191 pre-check removed)", () => {
    expect(existsSync(join(ROOT, "lib/storage/org-storage-actions.ts"))).toBe(false);
    for (const rel of ["lib/billing/storage-allowance-gate.ts", "lib/billing/storage-allowance-core.ts"]) {
      expect(read(rel)).not.toMatch(/journalPhotoStorageRefusedAction|org-storage-actions/);
    }
  });
});

/* ── behaviour: a full or unreadable organization never refuses the photo ── */

const holder: {
  rpcCalls: string[];
  usage: { data: unknown; error: { code?: string; message?: string } | null };
} = { rpcCalls: [], usage: { data: null, error: null } };

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "profile-1" } } }) },
    storage: {
      from: () => ({
        upload: async (path: string) => ({ data: { path }, error: null }),
        remove: async () => ({ data: null, error: null }),
      }),
    },
    rpc: async (fn: string) => {
      holder.rpcCalls.push(fn);
      if (fn === "org_storage_journal_entry_org_v1") return { data: "org-1", error: null };
      if (fn === "org_storage_used_bytes_v1") return holder.usage;
      return { data: null, error: null };
    },
  }),
}));

describe("journal photo upload is not refused by an organization's storage", () => {
  const file = () => new File([new Uint8Array(1024)], "wall.jpg", { type: "image/jpeg" });

  beforeEach(() => {
    holder.rpcCalls = [];
  });

  it("organization far over any cap → photo still uploaded, no org usage read", async () => {
    holder.usage = { data: 10 ** 15, error: null };
    const { uploadJournalEntryPhoto } = await import("@/lib/journal/photo-upload");
    expect(await uploadJournalEntryPhoto("entry-1", file())).toBe("uploaded");
    expect(holder.rpcCalls).toEqual(["register_journal_entry_photo"]);
  });

  it("organization usage unreadable → photo still uploaded", async () => {
    holder.usage = { data: null, error: { code: "PGRST", message: "unavailable" } };
    const { uploadJournalEntryPhoto } = await import("@/lib/journal/photo-upload");
    expect(await uploadJournalEntryPhoto("entry-1", file())).toBe("uploaded");
    expect(holder.rpcCalls).toEqual(["register_journal_entry_photo"]);
  });

  it("NEGATIVE CONTROL: plan-independent bounds stay (wrong type / over 5 MB → invalid)", async () => {
    const { uploadJournalEntryPhoto, JOURNAL_PHOTO_MAX_BYTES } = await import("@/lib/journal/photo-upload");
    const gif = new File([new Uint8Array(10)], "a.gif", { type: "image/gif" });
    const huge = new File([new Uint8Array(JOURNAL_PHOTO_MAX_BYTES + 1)], "b.jpg", { type: "image/jpeg" });
    expect(await uploadJournalEntryPhoto("entry-1", gif)).toBe("invalid");
    expect(await uploadJournalEntryPhoto("entry-1", huge)).toBe("invalid");
    expect(holder.rpcCalls).toEqual([]);
  });
});
