import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { isInterestWithdrawn } from "@/lib/scouting/candidate-actionability";

/**
 * RED draft 20261203120000 (NOT applied): the booking-propose door
 * `propose_booking_request_v3` refuses a worker who withdrew from the
 * caller's OWN need — the database twin of the app re-check in #3979, so a
 * direct PostgREST call cannot skip it. Pins the shape the owner reviews.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const NAME = "20261203120000_booking_propose_refuses_withdrawn_interest_v1";
const up = readFileSync(join(ROOT, "supabase", "migrations", `${NAME}.sql`), "utf8");
const down = readFileSync(join(ROOT, "supabase", "rollbacks", `${NAME}.down.sql`), "utf8");

const PRE = "a4a190e20cbbef4c8d951098deb168d2";
const POST = "9b0e0e7e168da5a971657d32cae5ec9f";

describe("propose v3 refuses a withdrawn worker", () => {
  it("runs only over the reviewed production body, and the rollback only over this one", () => {
    expect(up).toContain(`<> '${PRE}'`);
    expect(down).toContain(`<> '${POST}'`);
  });

  it("the marker says it is not an approval", () => {
    expect(up).toMatch(/^-- @human-gate-approved — MARKER ONLY, NOT AN OWNER APPROVAL/);
  });

  it("uses the app's rule, only on the caller's own need, before the inner call", () => {
    expect(up).toContain("and lower(btrim(s.status)) = 'withdrawn'");
    expect(up).toContain("and cr.profile_id = v_uid");
    const refuse = up.indexOf("raise exception 'worker_withdrew'");
    const inner = up.indexOf("return public.propose_booking_request(");
    expect(refuse).toBeGreaterThan(-1);
    expect(inner).toBeGreaterThan(refuse);
    // The SQL rule and the app rule agree on every spelling the SQL accepts.
    for (const s of ["withdrawn", " Withdrawn ", "WITHDRAWN"]) expect(isInterestWithdrawn(s)).toBe(true);
    for (const s of ["interested", "reviewed", "contacted", "", null]) expect(isInterestWithdrawn(s)).toBe(false);
  });

  it("changes only v3's body: v1 untouched, grants re-stated, no table or policy", () => {
    expect(up).not.toMatch(/function public\.propose_booking_request\(/i);
    expect(up).not.toMatch(/create (table|policy)|alter (table|policy)|drop /i);
    expect(up).toContain("grant execute on function public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text) to authenticated;");
    expect(up).toContain("from anon;");
  });

  it("the rollback restores the exact previous body (no refusal)", () => {
    expect(down).not.toContain("worker_withdrew");
    expect(down).toContain("return public.propose_booking_request(");
  });
});
