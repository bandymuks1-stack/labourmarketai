import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { offerRefusalOf, parseMyAgencyProposalChoice } from "@/lib/market/team-offer-model";

/**
 * OI-198 (owner 2026-12-09): a worker forbids an agency to propose them, in
 * advance. Every proposing path asks the ONE question; nothing already made
 * is touched; the rollback never drops a person's setting.
 */
const ROOT = join(process.cwd(), "..", "..");
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const NAME = "20261210110000_worker_forbids_agency_proposals_v1";
const mig = (n: string) =>
  read(join(ROOT, "supabase/migrations", `${n}.sql`)).replace(/CREATE OR REPLACE FUNCTION/g, "create or replace function");
const UP = mig(NAME);
const DOWN = read(join(ROOT, "supabase/rollbacks", `${NAME}.down.sql`));

const BASED_ON: Record<string, string> = {
  add_offer_candidate_v1: "20261210091000_proposal_paths_refuse_withdrawn_interest_v1",
  submit_agency_candidate_offer_v1: "20261210091000_proposal_paths_refuse_withdrawn_interest_v1",
  propose_booking_request: "20261021095200_booking_propose_reachable_open_v1",
};

function body(sql: string, fn: string): string {
  const i = sql.indexOf(`create or replace function public.${fn}(`);
  expect(i, fn).toBeGreaterThan(-1);
  const tag = /\nas (\$[a-z]*\$)/i.exec(sql.slice(i))![1];
  const from = sql.slice(i);
  const ends = [from.indexOf(`\n${tag};`), from.indexOf(`\n${tag}\n;`)].filter((n) => n > 0);
  return from.slice(0, Math.min(...ends));
}

describe("OI-198 — a worker forbids an agency to propose them", () => {
  it("every proposing path refuses before its first write, and is otherwise its last definition", () => {
    for (const [fn, from] of Object.entries(BASED_ON)) {
      const now = body(UP, fn);
      const was = body(mig(from), fn);
      expect(now.indexOf("worker_forbids_agency"), fn).toBeGreaterThan(-1);
      expect(now.indexOf("worker_forbids_agency"), fn).toBeLessThan(now.indexOf("insert into"));
      const added = now.split("\n");
      for (const line of was.split("\n")) {
        const at = added.indexOf(line);
        expect(at, `${fn} lost: ${line}`).toBeGreaterThan(-1);
        added.splice(at, 1);
      }
      expect(added.filter((l) => /\b(insert|update|delete|grant)\b/i.test(l.replace(/--.*/, "")))).toEqual([]);
      expect(body(DOWN, fn), fn).toBe(was);
    }
  });

  it("the setting is the worker's own: RPC-only table, subject from auth.uid()", () => {
    expect(UP).toMatch(/alter table public\.worker_agency_proposal_blocks force row level security;/);
    expect(UP).toMatch(/revoke all on public\.worker_agency_proposal_blocks from public, anon, authenticated;/);
    expect(UP).not.toMatch(/create policy/);
    expect(body(UP, "set_my_agency_proposal_choice_v1")).toMatch(/w\.profile_id = uid/);
    expect(UP).not.toMatch(/grant execute on function public\.worker_forbids_agency_v1/);
    expect(UP).not.toMatch(/grant execute on function public\.propose_booking_request\(/);
  });

  it("no existing proposal, offer or booking is changed, and lifting keeps the row", () => {
    const own = UP.slice(0, UP.indexOf("the proposing paths"));
    expect(own).not.toMatch(/(update|delete from) public\.(team_demand|agency_candidate|booking_requests)/);
    expect(own).toMatch(/set lifted_at = now\(\)/);
    expect(own).not.toMatch(/delete from public\.worker_agency_proposal_blocks/);
    expect(DOWN).toMatch(/rollback refused/);
  });

  it("the refusal has its own word, and the worker's read is parsed", () => {
    expect(offerRefusalOf({ code: "22023", message: "worker_forbids_agency" })).toBe("worker_forbids_agency");
    expect(parseMyAgencyProposalChoice({ agency_company_id: "a", agency_name: "Agency", forbidden: true })).toEqual({
      agencyCompanyId: "a",
      agencyName: "Agency",
      forbidden: true,
    });
    expect(parseMyAgencyProposalChoice({ agency_company_id: "a" })).toBeNull();
  });
});
