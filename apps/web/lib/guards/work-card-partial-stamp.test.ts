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
 *     (`p_stamp_confirmed`, `p_expected_updated_at`) in RED migration
 *     `*_save_worker_card_partial_stamp_v1.sql`.
 *  2. The switch stays off until docs/APPLIED_LEDGER.md lists that migration,
 *     so nothing sends parameters the database does not take, and the
 *     referral review writes no residence or destination meanwhile.
 */

const APP = join(__dirname, "..", "..");
const REPO = join(APP, "..", "..");
const SUFFIX = "_save_worker_card_partial_stamp_v1.sql";

describe("work card partial save", () => {
  it("stays off until the owner applies the migration", () => {
    const ledger = readFileSync(join(REPO, "docs/APPLIED_LEDGER.md"), "utf8");
    if (!ledger.includes(SUFFIX)) expect(WORK_CARD_PARTIAL_STAMP_AVAILABLE).toBe(false);
  });

  it("no second card writer: the review saves through saveWorkerCardCore only", () => {
    const actions = readFileSync(join(APP, "lib/invitations/actions.ts"), "utf8");
    expect(actions).toContain("saveWorkerCardCore(");
    expect(actions).not.toMatch(/rpc\("save_worker_card"|\.from\("workers"\)\.update/);
  });

  it("the migration, when in the repo, extends the EXISTING function and keeps the old default", () => {
    const dir = join(REPO, "supabase", "migrations");
    const file = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith(SUFFIX)) : undefined;
    if (!file) return; // the RED PR is not merged yet
    const sql = readFileSync(join(dir, file), "utf8");
    expect(sql).toMatch(/create or replace function public\.save_worker_card\(/);
    expect(sql).toMatch(/p_stamp_confirmed\s+boolean\s+default true/);
    expect(sql).toMatch(/p_expected_updated_at timestamptz default null/);
    expect(sql).toContain("using errcode = '40001'");
    expect(sql).not.toMatch(/function public\.save_worker_card_v2|function public\.save_worker_card_partial/);
  });
});
