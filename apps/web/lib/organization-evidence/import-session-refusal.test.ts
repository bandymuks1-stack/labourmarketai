import { describe, expect, it } from "vitest";

import { actor, seedFixtureDb } from "./__fixtures__/historical-timesheet-v3/script";
import type { EvidenceStore } from "./evidence-store";
import { createImportSession } from "./import-core";

/**
 * A DATABASE REFUSAL IS A REFUSAL, NOT AN OUTAGE (#4077 D-12). M1 P2
 * (`hist_p2_sessions_insert`) refuses the import envelope with 42501 when the
 * caller does not govern both organizations, or when the supplying
 * organization does not hold the capability its `supplier_role` claims. The
 * session insert mapped every error but a missing object to `error`, which the
 * MCP door reports as "The evidence store could not be read." - so an employer
 * without a declared `employer` capability was told the store was down.
 */
const opts = {
  sourceKind: "csv",
  supplierRole: "employer",
  sourceLanguage: "en",
  sourceFingerprint: "d".repeat(64),
} as const;

function refusingInsert(store: EvidenceStore, code: string): EvidenceStore {
  return {
    ...store,
    insertSession: async () => ({ data: null, error: { code, message: "new row violates row-level security policy" } }),
  };
}

describe("opening an evidence import the database refuses", () => {
  it("a 42501 on the session insert is not-authorized, never the generic error", async () => {
    const db = seedFixtureDb();
    const res = await createImportSession(refusingInsert(db.as(actor("O_OSCAR")), "42501"), opts);
    expect(res).toEqual({ kind: "not-authorized", reason: "not-authorized" });
    expect(db.tables.sessions.some((s) => s.source_fingerprint === opts.sourceFingerprint)).toBe(false);
  });

  it("NEGATIVE: a real failure still reads as an error, and a missing table as needs-migration", async () => {
    const db = seedFixtureDb();
    expect(await createImportSession(refusingInsert(db.as(actor("O_OSCAR")), "08006"), opts)).toEqual({ kind: "error" });
    expect(await createImportSession(refusingInsert(db.as(actor("O_OSCAR")), "42P01"), opts)).toEqual({ kind: "needs-migration" });
  });

  it("NEGATIVE: an admitted insert still opens the session", async () => {
    const db = seedFixtureDb();
    const res = await createImportSession(db.as(actor("O_OSCAR")), opts);
    expect(res.kind).toBe("ok");
  });
});
