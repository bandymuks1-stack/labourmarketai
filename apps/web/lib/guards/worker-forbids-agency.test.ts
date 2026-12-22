import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { crewRefusalOf, offerRefusalOf, parseMyAgencyProposalChoice } from "@/lib/market/team-offer-model";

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
  offer_team_to_demand_v1: "20261209150000_needs_board_type_synthetic_offer_guard_v1",
  name_team_demand_offer_unit_v1: "20261209230000_company_offer_to_work_v1",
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
      const asks = now.search(/worker_forbids_agency_v1|worker_agency_proposal_blocks|crew_member_forbids_agency_v1/);
      expect(asks, fn).toBeGreaterThan(-1);
      expect(asks, fn).toBeLessThan(now.search(/insert into|update public/));
      expect(now.slice(asks), fn).toMatch(/raise exception 'worker_unavailable' using errcode = 'P0001'/);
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

  it("a brigade member can forbid the brigade owner's agency before any proposal of their own", () => {
    const list = body(UP, "my_known_agencies_v1");
    const crew = list.slice(list.indexOf("-- The agencies of the owner of a brigade"));
    expect(crew).toMatch(/ec\.profile_id = auth\.uid\(\)/);
    expect(crew).toMatch(/ec\.relationship_slug = 'employee'\s+and ec\.status = 'active'/);
    expect(crew).toMatch(/g\.organization_type = 'team'/);
    expect(crew).toMatch(/c\.profile_id = g\.owner_profile_id/);
    expect(crew).toMatch(/a\.owner_profile_id = g\.owner_profile_id/);
    expect(crew).toMatch(/public\.company_acts_as_agency\(c\.id\)/);
    // The setter and the list use the same WHOLE set; no page limit on either.
    const setter = body(UP, "set_my_agency_proposal_choice_v1");
    expect(setter).toMatch(/from public\.my_known_agencies_v1\(\) k/);
    expect(setter).not.toMatch(/list_my_agency_proposal_choices_v1/);
    expect(list).not.toMatch(/\blimit\b/);
    expect(body(UP, "list_my_agency_proposal_choices_v1")).toMatch(/from public\.my_known_agencies_v1\(\) kn/);
    expect(body(UP, "list_my_agency_proposal_choices_v1")).not.toMatch(/limit (?!1\))\d/);
    expect(UP).toMatch(/revoke all on function public\.my_known_agencies_v1\(\) from public, anon, authenticated/);
    expect(DOWN.indexOf("lock table public.worker_agency_proposal_blocks in access exclusive mode")).toBeLessThan(DOWN.indexOf("and exists (select 1 from public.worker_agency_proposal_blocks)"));
    // Down: not while the partner functions that ask worker_forbids_agency_v1 are installed.
    expect(DOWN).toMatch(/to_regclass\('public\.agency_partnerships'\) is not null/);
  });

  it("no existing proposal, offer or booking is changed, and lifting keeps the row", () => {
    const own = UP.slice(0, UP.indexOf("the proposing paths"));
    expect(own).not.toMatch(/(update|delete from) public\.(team_demand|agency_candidate|booking_requests)/);
    expect(own).toMatch(/set lifted_at = now\(\)/);
    expect(own).not.toMatch(/delete from public\.worker_agency_proposal_blocks/);
    expect(DOWN).toMatch(/rollback refused/);
  });

  it("a refused brigade reads as a brigade, neutrally and naming nobody, in every language", () => {
    expect(crewRefusalOf({ code: "P0001", message: "worker_unavailable" })).toBe("crew_not_available");
    expect(crewRefusalOf({ code: "P0001", message: "demand_closed" })).toBe("demand_closed");
    const offer = read("lib/company/team-offer.ts");
    for (const rpc of ["offer_team_to_demand_v1", "name_team_demand_offer_unit_v1"]) {
      const at = offer.indexOf(`rpc("${rpc}"`);
      expect(offer.slice(at, at + 350), rpc).toContain("crewRefusalOf(error)");
    }
    const texts = ["en", "lt", "ru", "uk", "nl", "de", "pl", "sv", "da", "no", "et", "lv"].map(
      (l) => JSON.parse(read(join("messages", `${l}.json`))).teamDemandOffer.refusal.crew_not_available as string,
    );
    expect(new Set(texts).size).toBe(12);
    expect(texts[0]).toBe("This crew is not available for this need. Nothing was changed.");
    for (const s of texts) expect(s).not.toMatch(/candidate|worker|member|forbid|agency|\[EN\]/i);
  });

  it("the refusal is the neutral one, and the worker's read is parsed", () => {
    expect(offerRefusalOf({ code: "P0001", message: "worker_unavailable" })).toBe("candidate_not_available");
    expect(parseMyAgencyProposalChoice({ agency_company_id: "a", agency_name: "Agency", forbidden: true })).toEqual({
      agencyCompanyId: "a",
      agencyName: "Agency",
      forbidden: true,
    });
    expect(parseMyAgencyProposalChoice({ agency_company_id: "a" })).toBeNull();
  });

  it("the agency is never told of a ban: no code, key or sentence names one", () => {
    expect(UP).not.toMatch(/raise exception '[^']*forbid/);
    for (const f of readdirSync(join(process.cwd(), "messages")).filter((n) => n.endsWith(".json"))) {
      const text = read(join(process.cwd(), "messages", f));
      expect(text, f).not.toMatch(/"(refusedForbids|workerForbidsLabel|worker_forbids_agency)"/);
    }
    for (const f of [
      "lib/agency/bridge-actions.ts",
      "lib/booking/booking-actions.ts",
      "lib/booking/propose-outcome.ts",
      "lib/market/team-offer-model.ts",
      "lib/conversation/company-executors.ts",
      "components/app/agency-bridge-section.tsx",
      "components/app/propose-booking-button.tsx",
    ]) {
      expect(read(join(process.cwd(), f)), f).not.toMatch(/worker[-_]forbids|refused_forbids/);
    }
  });

  it("a booking is checked on the caller's own agencies, whatever organization the need has", () => {
    const fn = body(UP, "propose_booking_request");
    const check = fn.slice(fn.indexOf("-- OI-198"), fn.indexOf("-- A proposal is made on an OPEN need"));
    expect(check).toMatch(/c\.profile_id = uid/);
    expect(check).toMatch(/public\.owns_company\(c\.id\)/);
    expect(check).toMatch(/g\.owner_profile_id = uid/);
    // Never conditional on the need naming an organization.
    expect(check).not.toMatch(/organization_id is not null|join public\.organizations/);
  });

  it("a concurrent ban cannot slip past: the question locks the worker's row and then reads what is committed", () => {
    const q = body(UP, "worker_forbids_agency_v1");
    expect(q).toMatch(/\nvolatile\n/);
    expect(q.indexOf("for key share")).toBeLessThan(q.indexOf("return exists"));
    expect(body(UP, "crew_member_forbids_agency_v1")).toMatch(/for key share of w/);
    expect(body(UP, "propose_booking_request")).toMatch(/where w\.id = p_worker_id for key share;/);
    expect(body(UP, "set_my_agency_proposal_choice_v1")).toMatch(/w\.profile_id = uid for update;/);
  });

  it("every re-based function is refused unless it is its reviewed revision", () => {
    const guard = UP.slice(UP.indexOf("do $guard$"), UP.indexOf("end $guard$"));
    for (const fn of Object.keys(BASED_ON)) expect(guard).toMatch(new RegExp(`public\\.${fn}\\([^']*', array\\['[0-9a-f]{32}'`));
    // The production text of propose_booking_request is its replay without comments: both are named.
    expect(guard).toContain("'823acc903d854871e5c933a546cbcf8f'");
  });
});

describe("CI runs the behaviour proof", () => {
  it("from the booking entry script the workflow already calls", () => {
    const entry = "supabase/tests/20261114100000_booking_refuses_closed_need_race.sh";
    expect(read(join(ROOT, ".github/workflows/signup-isolated.yml"))).toContain(`run: bash ${entry}`);
    expect(read(join(ROOT, entry))).toContain(
      '\npsql_q < "$HERE/20261210110000_worker_forbids_agency_proposals_regression.sql"\n',
    );
  });
});
