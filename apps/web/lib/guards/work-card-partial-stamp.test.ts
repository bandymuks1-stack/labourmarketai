import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { WORK_CARD_PARTIAL_STAMP_AVAILABLE } from "@/lib/worker/work-card-state";

/**
 * THE WORK CARD'S PARTIAL SAVE (owner decision on #3903, variant 1: "Naudok
 * esamą save_worker_card funkciją. Dalinis duomenų patvirtinimas neturi
 * atnaujinti visos darbo kortelės patvirtinimo datos.")
 *
 *  1. No new RPC: the existing `save_worker_card` gains defaulted parameters
 *     (`p_stamp_confirmed`, `p_expected_updated_at`) in migration
 *     `*_save_worker_card_partial_stamp_v1.sql`.
 *  2. The switch may be on only while docs/APPLIED_LEDGER.md lists that
 *     migration, so nothing sends parameters the database does not take.
 *  3. The app reads the refusal of a changed card by the SQLSTATE that
 *     migration raises.
 */

const APP = join(__dirname, "..", "..");
const REPO = join(APP, "..", "..");
const SUFFIX = "_save_worker_card_partial_stamp_v1.sql";

describe("work card partial save", () => {
  it("is on only while the ledger lists the migration as applied", () => {
    const ledger = readFileSync(join(REPO, "docs/APPLIED_LEDGER.md"), "utf8");
    if (!ledger.includes(SUFFIX)) expect(WORK_CARD_PARTIAL_STAMP_AVAILABLE).toBe(false);
    expect(WORK_CARD_PARTIAL_STAMP_AVAILABLE).toBe(true);
  });

  it("no second card writer: the review saves through saveWorkerCardCore only", () => {
    const actions = readFileSync(join(APP, "lib/invitations/actions.ts"), "utf8");
    expect(actions).toContain("saveWorkerCardCore(");
    expect(actions).not.toMatch(/rpc\("save_worker_card"|\.from\("workers"\)\.update/);
  });

  it("the migration extends the EXISTING function and keeps the old default", () => {
    const dir = join(REPO, "supabase", "migrations");
    const file = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith(SUFFIX)) : undefined;
    expect(file, SUFFIX).toBeDefined();
    const sql = readFileSync(join(dir, file!), "utf8");
    expect(sql).toMatch(/create or replace function public\.save_worker_card\(/);
    expect(sql).toMatch(/p_stamp_confirmed\s+boolean\s+default true/);
    expect(sql).toMatch(/p_expected_updated_at timestamptz default null/);
    const code = /raise exception 'Work card changed' using errcode = '([A-Z0-9]{5})'/.exec(sql)?.[1];
    expect(code).toBe("PT409");
    expect(readFileSync(join(APP, "lib/worker/work-card-core.ts"), "utf8")).toContain(`const WORK_CARD_CHANGED_CODE = "${code}";`);
    expect(sql).not.toMatch(/function public\.save_worker_card_v2|function public\.save_worker_card_partial/);
  });
});
