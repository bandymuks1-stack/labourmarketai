import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { isInterestWithdrawn } from "@/lib/scouting/candidate-actionability";

/**
 * RED draft 20261207120000 (NOT applied): every database door through which
 * an employer or an agency puts a worker forward for a need refuses a worker
 * who withdrew from THAT need — the database twin of the app re-check in
 * #3979, so a direct PostgREST call cannot skip it.
 *   - propose_booking_request_v3 (the direct proposal, and the client's accept
 *     of an agency candidate, which enters through it);
 *   - submit_agency_candidate_offer_v1 (an agency puts its worker forward);
 *   - reschedule_booking_proposal_v1 (new dates are a new ask);
 *   - propose_contact_disclosure_request_v1 (an ask for contact details).
 * Pins the shape the owner reviews, and recomputes the exact md5 of each
 * replayed body from the repository, so the closed precondition lists are
 * proven to hold on a replay (the isolated CI job replays every file).
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const MIGRATIONS = join(ROOT, "supabase", "migrations");
const NAME = "20261207120000_proposal_paths_refuse_withdrawn_interest_v1";
const up = readFileSync(join(MIGRATIONS, `${NAME}.sql`), "utf8").replace(/\r\n/g, "\n");
const down = readFileSync(join(ROOT, "supabase", "rollbacks", `${NAME}.down.sql`), "utf8").replace(/\r\n/g, "\n");

/** The SQL guards compare the EXACT md5 of pg_get_functiondef against a closed list. */
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

/** pg_get_functiondef's header for these plpgsql SECURITY DEFINER functions. */
const header = (sig: string, ret: string) =>
  `CREATE OR REPLACE FUNCTION public.${sig}\n RETURNS ${ret}\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$`;

const DOORS = [
  {
    fn: "propose_booking_request_v3",
    regproc: "public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)",
    sig: "propose_booking_request_v3(p_request_id uuid, p_worker_id uuid, p_start_date text, p_expected_end_date text, p_location_country text, p_role_text text, p_note text)",
    ret: "uuid",
    grant: "public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text)",
    write: "return public.propose_booking_request(",
    // Production (no comments) and the replay of 20260806120000 (same code + 3 comment lines).
    replay: "4851e78f6934fcd66853bc958dfd04cb",
    pre: ["a4a190e20cbbef4c8d951098deb168d2", "4851e78f6934fcd66853bc958dfd04cb"],
    restored: "a4a190e20cbbef4c8d951098deb168d2",
    post: "b052fbf39838d0f9b47d474d4f9731fa",
  },
  {
    fn: "submit_agency_candidate_offer_v1",
    regproc: "public.submit_agency_candidate_offer_v1(uuid,uuid,text)",
    sig: "submit_agency_candidate_offer_v1(p_request_share_id uuid, p_worker_id uuid, p_note text DEFAULT NULL::text)",
    ret: "uuid",
    grant: "public.submit_agency_candidate_offer_v1(uuid, uuid, text)",
    write: "insert into public.agency_candidate_offers",
    replay: "34bc5bf256717684dc227fd29aa69cba",
    pre: ["34bc5bf256717684dc227fd29aa69cba"],
    restored: "34bc5bf256717684dc227fd29aa69cba",
    post: "e5040ce02cdd9eb05294aa8a922f1b92",
  },
  {
    fn: "propose_contact_disclosure_request_v1",
    regproc: "public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)",
    sig: "propose_contact_disclosure_request_v1(p_request_id uuid, p_worker_id uuid, p_organization_id uuid, p_requested_fields jsonb, p_note text DEFAULT NULL::text)",
    ret: "jsonb",
    grant: "public.propose_contact_disclosure_request_v1(uuid, uuid, uuid, jsonb, text)",
    write: "insert into public.contact_disclosure_requests",
    replay: "bd1619669896536ec334191849a8c8f4",
    pre: ["bd1619669896536ec334191849a8c8f4"],
    restored: "bd1619669896536ec334191849a8c8f4",
    post: "f482b27e2a62741cebcac301d070ddee",
  },
  {
    fn: "reschedule_booking_proposal_v1",
    regproc: "public.reschedule_booking_proposal_v1(uuid,date,date,text)",
    sig: "reschedule_booking_proposal_v1(p_booking_id uuid, p_start_date date, p_end_date date, p_note text)",
    ret: "text",
    grant: "public.reschedule_booking_proposal_v1(uuid, date, date, text)",
    write: "update public.booking_requests",
    replay: "cf239bca188e3e8e12fc976a05d1162b",
    pre: ["cf239bca188e3e8e12fc976a05d1162b"],
    restored: "cf239bca188e3e8e12fc976a05d1162b",
    post: "6ae20e0f7eccad0adb3f033405cb8ea7",
  },
] as const;

/** `fn` as the LAST earlier migration defining it leaves it on a replay. */
function replayedDefinition(fn: string, ret: string, sig: string): string {
  const files = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql") && f < `${NAME}.sql`)
    .sort();
  let body: string | null = null;
  for (const f of files) {
    const s = readFileSync(join(MIGRATIONS, f), "utf8").replace(/\r\n/g, "\n");
    const lower = s.toLowerCase();
    let at = lower.indexOf(`create or replace function public.${fn}(`);
    while (at >= 0) {
      const asAt = lower.indexOf("\nas $", at);
      const tagEnd = s.indexOf("$", asAt + 5);
      const tag = s.slice(asAt + 4, tagEnd + 1);
      const end = s.indexOf(tag, tagEnd + 1);
      body = s.slice(tagEnd + 1, end);
      at = lower.indexOf(`create or replace function public.${fn}(`, end);
    }
  }
  if (body === null) throw new Error(`no definition of ${fn}`);
  return `${header(sig, ret)}${body}$function$\n`;
}

/** The definition of `fn` as written in `sql` (forward or rollback file). */
function writtenDefinition(sql: string, fn: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  // pg_get_functiondef's own text, then the statement's `;` on its own line.
  const end = sql.indexOf("$function$\n;\n", start);
  if (start < 0 || end < start) throw new Error(`${fn} not written`);
  return sql.slice(start, end + "$function$\n".length);
}

const guardLine = (regproc: string, values: readonly string[]) =>
  `  v_md5 := md5(pg_get_functiondef('${regproc}'::regprocedure));\n` +
  `  IF v_md5 NOT IN (${values.map((v) => `'${v}'`).join(", ")}) THEN\n` +
  "    RAISE EXCEPTION '";

describe("proposal paths refuse a worker who withdrew from the need", () => {
  it("the marker says it is not an approval, and each file is one transaction", () => {
    expect(up).toMatch(/^-- @human-gate-approved — MARKER ONLY, NOT AN OWNER APPROVAL/);
    expect(down).toMatch(/^-- @human-gate-approved — MARKER ONLY, NOT AN OWNER APPROVAL/);
    expect(up).toMatch(/\nbegin;\n[\s\S]*\ncommit;\n$/);
    expect(down).toMatch(/\nbegin;\n[\s\S]*\ncommit;\n$/);
  });

  for (const d of DOORS) {
    describe(d.fn, () => {
      const before = replayedDefinition(d.fn, d.ret, d.sig);
      const after = writtenDefinition(up, d.fn);
      const restored = writtenDefinition(down, d.fn);

      it("its exact precondition holds on a replay of the repository, and the result is pinned", () => {
        expect(md5(before)).toBe(d.replay);
        expect(d.pre).toContain(d.replay);
        expect(md5(after)).toBe(d.post);
        // Forward: the closed pre list before the swap, the exact new hash after it.
        expect(up.indexOf(guardLine(d.regproc, d.pre))).toBeGreaterThan(-1);
        expect(up.indexOf(guardLine(d.regproc, d.pre))).toBeLessThan(up.indexOf(after.trimEnd()));
        expect(up.indexOf(guardLine(d.regproc, [d.post]))).toBeGreaterThan(up.indexOf(after.trimEnd()));
        // Rollback: the new hash before, the restored body's exact hash after.
        expect(down.indexOf(guardLine(d.regproc, [d.post]))).toBeGreaterThan(-1);
        expect(down.indexOf(guardLine(d.regproc, [d.post]))).toBeLessThan(down.indexOf(restored.trimEnd()));
        expect(down.indexOf(guardLine(d.regproc, [d.restored]))).toBeGreaterThan(down.indexOf(restored.trimEnd()));
      });

      it("the rollback restores a reviewed previous body and has no refusal", () => {
        expect(md5(restored)).toBe(d.restored);
        expect(d.pre).toContain(d.restored);
        expect(restored).not.toContain("worker_withdrew");
      });

      it("reads the interest row under a row lock, with the app's rule, before its write", () => {
        expect(after).toContain("select lower(btrim(s.status)) into v_interest");
        expect(after).toContain("for share of s;");
        expect(after).toContain("if v_interest = 'withdrawn' then\n");
        // The contact ask answers in its own jsonb style; the others raise.
        const refuse =
          d.fn === "propose_contact_disclosure_request_v1"
            ? after.indexOf("return jsonb_build_object('ok', false, 'error', 'worker_withdrew');")
            : after.indexOf("raise exception 'worker_withdrew' using errcode = 'P0001'");
        expect(refuse).toBeGreaterThan(-1);
        expect(after.indexOf(d.write)).toBeGreaterThan(refuse);
        // Only lines were added: every line of the previous body is still there, in order.
        const kept = after.split("\n");
        let i = 0;
        for (const line of restored.split("\n")) {
          i = kept.indexOf(line, i);
          expect(i).toBeGreaterThan(-1);
          i += 1;
        }
      });

      it("grants are re-stated unchanged", () => {
        for (const sql of [up, down]) {
          expect(sql).toContain(`revoke all on function ${d.grant} from public;`);
          expect(sql).toContain(`revoke all on function ${d.grant} from anon;`);
          expect(sql).toContain(`grant execute on function ${d.grant} to authenticated;`);
        }
      });
    });
  }

  it("propose v3 checks only the caller's own need", () => {
    const v3 = writtenDefinition(up, "propose_booking_request_v3");
    expect(v3).toContain("and cr.profile_id = v_uid");
    expect(v3).toContain("and s.worker_id = p_worker_id");
  });

  it("the SQL rule and the app rule agree on every spelling the SQL accepts", () => {
    for (const s of ["withdrawn", " Withdrawn ", "WITHDRAWN"]) expect(isInterestWithdrawn(s)).toBe(true);
    for (const s of ["interested", "reviewed", "contacted", "", null]) expect(isInterestWithdrawn(s)).toBe(false);
  });

  it("changes only these bodies: v1, the agency accept, tables and policies untouched", () => {
    expect(up).not.toMatch(/function public\.propose_booking_request\(/i);
    expect(up).not.toMatch(/function public\.respond_agency_candidate_offer_v1\(/i);
    expect(up).not.toMatch(/create (table|policy|trigger)|alter (table|policy)|drop /i);
    expect((up.match(/CREATE OR REPLACE FUNCTION/g) ?? []).length).toBe(DOORS.length);
  });

  it("the earlier single-door draft is gone (one migration for this change)", () => {
    expect(readdirSync(MIGRATIONS).some((f) => f.startsWith("20261203120000_"))).toBe(false);
  });
});
