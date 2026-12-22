import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { offerRefusalOf } from "@/lib/market/team-offer-model";
import { isInterestWithdrawn } from "@/lib/scouting/candidate-actionability";

/**
 * RED draft 20261210091000 (NOT applied): every database door through which
 * an employer or an agency puts a worker forward for a need refuses a worker
 * who withdrew from THAT need — the database twin of the app re-check in
 * #3979, so a direct PostgREST call cannot skip it.
 *   - propose_booking_request_v3 (the direct proposal, and the client's accept
 *     of an agency candidate, which enters through it);
 *   - submit_agency_candidate_offer_v1 (an agency puts its worker forward);
 *   - reschedule_booking_proposal_v1 (new dates are a new ask);
 *   - propose_contact_disclosure_request_v1 (an ask for contact details);
 *   - set_booking_response_deadline_v1 (a respond-by date is no way around it);
 *   - add_offer_candidate_v1 (an agency attaches its worker to an open need).
 * And, owner decision 2026-12-07, every door that ACCEPTS something made
 * earlier (it stays in history, but is not accepted around the worker's
 * current decision; a decline is never refused):
 *   - respond_booking_request_v3 / _v4 (v1 and v2 delegate onto v3);
 *   - respond_contact_disclosure_request_v1 (accepting a contact ask);
 *   - grant_employer_data_disclosure (the contact grant for a need).
 * Pins the shape the owner reviews, and recomputes the exact md5 of each
 * replayed body from the repository, so the closed precondition lists are
 * proven to hold on a replay (the isolated CI job replays every file).
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const MIGRATIONS = join(ROOT, "supabase", "migrations");
const NAME = "20261210091000_proposal_paths_refuse_withdrawn_interest_v1";
const up = readFileSync(join(MIGRATIONS, `${NAME}.sql`), "utf8").replace(/\r\n/g, "\n");
const down = readFileSync(join(ROOT, "supabase", "rollbacks", `${NAME}.down.sql`), "utf8").replace(/\r\n/g, "\n");

/** The SQL guards compare the EXACT md5 of pg_get_functiondef against a closed list. */
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

/** pg_get_functiondef's header for these plpgsql SECURITY DEFINER functions. */
const header = (sig: string, ret: string) =>
  `CREATE OR REPLACE FUNCTION public.${sig}\n RETURNS ${ret}\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$`;

// Exact input lists only. The additional variants for agency submission,
// booking response v3 and both contact requests differ from replay by
// whole-line comments. Rollback always restores their canonical replay.
const DOORS = [
  {
    fn: "propose_booking_request_v3",
    regproc: "public.propose_booking_request_v3(uuid,uuid,text,text,text,text,text)",
    sig: "propose_booking_request_v3(p_request_id uuid, p_worker_id uuid, p_start_date text, p_expected_end_date text, p_location_country text, p_role_text text, p_note text)",
    ret: "uuid",
    grant: "public.propose_booking_request_v3(uuid, uuid, text, text, text, text, text)",
    write: "return public.propose_booking_request(",
    refusal: "raise",
    anon: true,
    // Production (no comments) and the replay of 20260806120000 (same code + 3 comment lines).
    replay: "4851e78f6934fcd66853bc958dfd04cb",
    pre: ["a4a190e20cbbef4c8d951098deb168d2", "4851e78f6934fcd66853bc958dfd04cb"],
    restored: "a4a190e20cbbef4c8d951098deb168d2",
    post: "cad5b31b35560001f062baf9b3e0be16",
  },
  {
    fn: "submit_agency_candidate_offer_v1",
    regproc: "public.submit_agency_candidate_offer_v1(uuid,uuid,text)",
    sig: "submit_agency_candidate_offer_v1(p_request_share_id uuid, p_worker_id uuid, p_note text DEFAULT NULL::text)",
    ret: "uuid",
    grant: "public.submit_agency_candidate_offer_v1(uuid, uuid, text)",
    write: "insert into public.agency_candidate_offers",
    refusal: "raise",
    anon: true,
    replay: "34bc5bf256717684dc227fd29aa69cba",
    pre: ["34bc5bf256717684dc227fd29aa69cba", "0dc5206d216df9047f86ece0dcd9dbe6"],
    restored: "34bc5bf256717684dc227fd29aa69cba",
    post: "9bb927594e991e10cb91a04fc594060a",
  },
  {
    fn: "propose_contact_disclosure_request_v1",
    regproc: "public.propose_contact_disclosure_request_v1(uuid,uuid,uuid,jsonb,text)",
    sig: "propose_contact_disclosure_request_v1(p_request_id uuid, p_worker_id uuid, p_organization_id uuid, p_requested_fields jsonb, p_note text DEFAULT NULL::text)",
    ret: "jsonb",
    grant: "public.propose_contact_disclosure_request_v1(uuid, uuid, uuid, jsonb, text)",
    write: "insert into public.contact_disclosure_requests",
    refusal: "jsonb",
    anon: true,
    replay: "bd1619669896536ec334191849a8c8f4",
    pre: ["bd1619669896536ec334191849a8c8f4", "d17a838369c71ffeb76ff0102ecbfcba"],
    restored: "bd1619669896536ec334191849a8c8f4",
    post: "162c13979375e4c2bde5a0128a141f97",
  },
  {
    fn: "reschedule_booking_proposal_v1",
    regproc: "public.reschedule_booking_proposal_v1(uuid,date,date,text)",
    sig: "reschedule_booking_proposal_v1(p_booking_id uuid, p_start_date date, p_end_date date, p_note text)",
    ret: "text",
    grant: "public.reschedule_booking_proposal_v1(uuid, date, date, text)",
    write: "update public.booking_requests",
    refusal: "raise",
    anon: true,
    replay: "cf239bca188e3e8e12fc976a05d1162b",
    pre: ["cf239bca188e3e8e12fc976a05d1162b"],
    restored: "cf239bca188e3e8e12fc976a05d1162b",
    post: "9321bf75bf09d5708c0372d03c1a3ace",
  },
  // ── Accepts of something made earlier, and the respond-by date ─────────
  {
    fn: "respond_booking_request_v3",
    regproc: "public.respond_booking_request_v3(uuid,text,text,text)",
    sig: "respond_booking_request_v3(p_booking_id uuid, p_decision text, p_reason_kind text, p_reason_note text)",
    ret: "jsonb",
    grant: "public.respond_booking_request_v3(uuid, text, text, text)",
    write: "update public.booking_requests",
    refusal: "raise",
    anon: true,
    replay: "378229aa0d2939dac337db6335b47a3e",
    pre: ["378229aa0d2939dac337db6335b47a3e", "5cb1a2adab96571191b41ef655fcbdb9"],
    restored: "378229aa0d2939dac337db6335b47a3e",
    post: "7e8426220c6bb39c818d5b50c6f0e09c",
  },
  {
    fn: "respond_booking_request_v4",
    regproc: "public.respond_booking_request_v4(uuid,text,text,text,boolean)",
    sig: "respond_booking_request_v4(p_booking_id uuid, p_decision text, p_reason_kind text, p_reason_note text, p_acknowledge_clash boolean DEFAULT false)",
    ret: "jsonb",
    grant: "public.respond_booking_request_v4(uuid, text, text, text, boolean)",
    write: "update public.booking_requests",
    refusal: "raise",
    anon: true,
    replay: "a374208fb280fb16a7176ae24440ebbd",
    pre: ["a374208fb280fb16a7176ae24440ebbd"],
    restored: "a374208fb280fb16a7176ae24440ebbd",
    post: "1a34ed26da9104b5fc9ce71a7dca9261",
  },
  {
    fn: "respond_contact_disclosure_request_v1",
    regproc: "public.respond_contact_disclosure_request_v1(uuid,text)",
    sig: "respond_contact_disclosure_request_v1(p_id uuid, p_decision text)",
    ret: "jsonb",
    grant: "public.respond_contact_disclosure_request_v1(uuid, text)",
    // The answer itself (the lazy expiry above it is not an accept).
    write: "set status = p_decision, responded_at = now()",
    refusal: "jsonb",
    anon: true,
    replay: "45d19e80a7e2eabd0d6ffdc217d0a8a5",
    pre: ["45d19e80a7e2eabd0d6ffdc217d0a8a5", "84374a4c3a3402aa360d079420577196"],
    restored: "45d19e80a7e2eabd0d6ffdc217d0a8a5",
    post: "c68410c3b9920d344371f46192a75686",
  },
  {
    fn: "set_booking_response_deadline_v1",
    regproc: "public.set_booking_response_deadline_v1(uuid,date)",
    sig: "set_booking_response_deadline_v1(p_booking_id uuid, p_deadline date)",
    ret: "date",
    grant: "public.set_booking_response_deadline_v1(uuid, date)",
    write: "update public.booking_requests",
    refusal: "raise",
    // 20260711290000 revoked PUBLIC only. Forward and rollback now both add
    // the same explicit anon revoke (secdef-local-reset guard), so neither
    // file leaves it anon-reachable.
    anon: true,
    replay: "254b5fe002784f0f8f7e9b73b5843633",
    pre: ["254b5fe002784f0f8f7e9b73b5843633"],
    restored: "254b5fe002784f0f8f7e9b73b5843633",
    post: "2537aa3ac9d12d1ed776319afcdeba51",
  },
  {
    fn: "grant_employer_data_disclosure",
    regproc: "public.grant_employer_data_disclosure(text,text,text,text,uuid,text,uuid,jsonb)",
    sig: "grant_employer_data_disclosure(p_version text, p_hash text, p_locale text, p_source text, p_recipient_organization_id uuid, p_context_type text, p_context_id uuid, p_selected_fields jsonb)",
    ret: "jsonb",
    grant: "public.grant_employer_data_disclosure(text, text, text, text, uuid, text, uuid, jsonb)",
    write: "insert into public.privacy_consent_events",
    refusal: "jsonb",
    anon: true,
    replay: "bac3cca4fb6a28cd234e1c169978404e",
    pre: ["bac3cca4fb6a28cd234e1c169978404e"],
    restored: "bac3cca4fb6a28cd234e1c169978404e",
    post: "6572422eabd1f46ae6eff89a474cdd7a",
  },
  // 2026-12-10: the new door of 20261209233000 (agency candidates on an open need).
  {
    fn: "add_offer_candidate_v1",
    regproc: "public.add_offer_candidate_v1(uuid,uuid)",
    sig: "add_offer_candidate_v1(p_offer_id uuid, p_worker_id uuid)",
    ret: "jsonb",
    grant: "public.add_offer_candidate_v1(uuid, uuid)",
    write: "insert into public.team_demand_offer_candidates",
    refusal: "raise",
    anon: true,
    replay: "bd0ad2f62b526f9195f6616f5e5b222f",
    pre: ["bd0ad2f62b526f9195f6616f5e5b222f"],
    restored: "bd0ad2f62b526f9195f6616f5e5b222f",
    post: "7f9f84251633200381e0f4b7b04102c8",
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

/** The one previous line a door rewrites (instead of only adding lines): before, after. */
const LOCKED_READ: Partial<Record<string, readonly [string, string]>> = {
  set_booking_response_deadline_v1: [
    "  select * into br from public.booking_requests where id = p_booking_id;",
    "  select * into br from public.booking_requests where id = p_booking_id for update;",
  ],
};

/** Statements that write a journal / audit / ledger row. Each door keeps exactly
 *  as many as its previous body: one canonical entry per decision, no duplicate. */
const JOURNAL_WRITES = [
  "insert into public.booking_request_events",
  "perform public.contact_disclosure_log_change(",
  "insert into public.privacy_consent_events",
  "insert into public.audit_logs",
  "insert into public.company_worker_engagements",
  "insert into public.agency_candidate_offers",
  "insert into public.contact_disclosure_requests",
] as const;
const count = (s: string, needle: string) => s.split(needle).length - 1;

/** The forward file's one counterparty block (20261210091000, owner order
 *  2026-12-09): the narrowed select policy and the neutral read. */
const COUNTERPARTY_BLOCK_RE =
  /-- ── Counterparty read: a withdrawn hand reads as neutral[\s\S]*?grant execute on function public\.demand_interest_counterparty_states_v1\(uuid, uuid\) to authenticated;\n/;

const guardLine = (regproc: string, values: readonly string[]) =>
  `  v_md5 := md5(pg_get_functiondef('${regproc}'::regprocedure));\n` +
  `  IF v_md5 NOT IN (${values.map((v) => `'${v}'`).join(", ")}) THEN\n` +
  "    RAISE EXCEPTION '";

describe("proposal and accept paths refuse a worker who withdrew from the need", () => {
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
        expect(restored).not.toContain("worker_unavailable");
      });

      it("reads the interest row under a row lock, with the app's rule, before its write", () => {
        expect(after).toContain("select lower(btrim(s.status)) into v_interest");
        expect(after).toContain("for share of s;");
        expect(after).toContain("if v_interest = 'withdrawn' then\n");
        // The jsonb doors answer in their own style; the others raise.
        const refuse =
          d.refusal === "jsonb"
            ? after.indexOf("return jsonb_build_object('ok', false, 'error', 'worker_unavailable');")
            : after.indexOf("raise exception 'worker_unavailable' using errcode = 'P0001'");
        expect(refuse).toBeGreaterThan(-1);
        expect(after.indexOf(d.write)).toBeGreaterThan(refuse);
        // Only lines were added: every line of the previous body is still there, in order.
        // One named exception: the respond-by date's booking read now takes the row lock.
        const kept = after.split("\n");
        const rewritten = LOCKED_READ[d.fn];
        let i = 0;
        for (const line of restored.split("\n")) {
          i = kept.indexOf(rewritten && rewritten[0] === line ? rewritten[1] : line, i);
          expect(i).toBeGreaterThan(-1);
          i += 1;
        }
      });

      it("keeps exactly the journal/audit writes of the previous body, and adds none before the refusal", () => {
        for (const w of JOURNAL_WRITES) expect(count(after, w), w).toBe(count(restored, w));
        // A write ahead of the new check may only be one the previous body
        // already made ahead of its own decision write (the contact ask's lazy
        // expiry of a stale ask); a decision's own entry always comes after.
        const check = after.indexOf("select lower(btrim(s.status)) into v_interest");
        for (const w of JOURNAL_WRITES) {
          expect(count(after.slice(0, check), w), w).toBeLessThanOrEqual(
            count(restored.slice(0, restored.indexOf(d.write)), w),
          );
        }
      });

      it("grants are re-stated unchanged", () => {
        for (const sql of [up, down]) {
          expect(sql).toContain(`revoke all on function ${d.grant} from public;`);
          if (d.anon) expect(sql).toContain(`revoke all on function ${d.grant} from anon;`);
          else expect(sql).not.toContain(`revoke all on function ${d.grant} from anon;`);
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

  it("an accept door refuses only an accept, never a decline", () => {
    for (const fn of ["respond_booking_request_v3", "respond_booking_request_v4", "respond_contact_disclosure_request_v1"]) {
      const after = writtenDefinition(up, fn);
      const gate = after.indexOf("  if p_decision = 'accepted' then\n");
      expect(gate).toBeGreaterThan(-1);
      expect(gate).toBeLessThan(after.indexOf("select lower(btrim(s.status)) into v_interest"));
    }
    // The booking accepts check after the row lock and the subject-worker check.
    for (const fn of ["respond_booking_request_v3", "respond_booking_request_v4"]) {
      const after = writtenDefinition(up, fn);
      expect(after.indexOf("Only the addressed worker may respond")).toBeLessThan(after.indexOf("into v_interest"));
      expect(after.indexOf("into v_interest")).toBeLessThan(after.indexOf("pg_advisory_xact_lock"));
    }
  });

  it("the contact grant checks only a need, and only the caller's own hand on it", () => {
    const after = writtenDefinition(up, "grant_employer_data_disclosure");
    expect(after).toContain("  if p_context_type = 'company_need' then\n    select lower(btrim(s.status)) into v_interest");
    expect(after).toContain("join public.workers w on w.id = s.worker_id");
    expect(after).toContain("and w.profile_id = v_uid");
  });

  it("the respond-by date locks the booking row, checks owner, open and the hand, then writes one event", () => {
    const after = writtenDefinition(up, "set_booking_response_deadline_v1");
    const lock = after.indexOf("  select * into br from public.booking_requests where id = p_booking_id for update;\n");
    expect(lock).toBeGreaterThan(-1);
    // No unlocked read of the booking row is left.
    expect(after).not.toContain("where id = p_booking_id;\n");
    expect(lock).toBeLessThan(after.indexOf("Only the proposing company may set a deadline"));
    expect(after.indexOf("Only the proposing company may set a deadline")).toBeLessThan(after.indexOf("into v_interest"));
    expect(after.indexOf("Booking is no longer open")).toBeLessThan(after.indexOf("into v_interest"));
    expect(after.indexOf("raise exception 'worker_unavailable'")).toBeLessThan(after.indexOf("set response_deadline_date = p_deadline"));
    expect(after.indexOf("set response_deadline_date = p_deadline")).toBeLessThan(after.indexOf("'deadline_set'"));
    expect(count(after, "'deadline_set'")).toBe(1);
  });

  it("the doors left untouched reach a refusing body: v1/v2 respond delegate to v3, the agency accept to propose v3", () => {
    const v1 = replayedDefinition("respond_booking_request", "text", "respond_booking_request(p_booking_id uuid, p_decision text)");
    const v2 = replayedDefinition("respond_booking_request_v2", "text", "respond_booking_request_v2(p_booking_id uuid, p_decision text, p_reason_kind text, p_reason_note text)");
    for (const def of [v1, v2]) {
      expect(def).toContain("v_result := public.respond_booking_request_v3(");
      expect(def).not.toMatch(/update public\.booking_requests/);
    }
    const accept = replayedDefinition(
      "respond_agency_candidate_offer_v1",
      "uuid",
      "respond_agency_candidate_offer_v1(p_offer_id uuid, p_decision text, p_note text DEFAULT NULL::text)",
    );
    expect(accept).toContain("v_booking := public.propose_booking_request_v3(");
    expect(accept.indexOf("public.propose_booking_request_v3(")).toBeLessThan(accept.indexOf("update public.agency_candidate_offers"));
  });

  it("the client's choice of an open-need candidate reaches propose v3 through the agency accept", () => {
    const choose = replayedDefinition(
      "select_offer_candidate_v1",
      "jsonb",
      "select_offer_candidate_v1(p_candidate_id uuid, p_note text DEFAULT NULL::text)",
    );
    expect(choose).toContain("v_booking := public.respond_agency_candidate_offer_v1(v_aco, 'accepted', v_note);");
    // Both sides of that flow are told only that the candidate is not available.
    expect(offerRefusalOf({ code: "P0001", message: "worker_unavailable" })).toBe("candidate_not_available");
  });

  it("a direct RPC caller is told only that the worker is unavailable, never why", () => {
    expect(up).not.toContain("worker_withdrew");
  });

  it("changes only these bodies and the counterparty read: v1, the agency accept, tables untouched", () => {
    expect(up).not.toMatch(/function public\.propose_booking_request\(/i);
    expect(up).not.toMatch(/function public\.respond_agency_candidate_offer_v1\(/i);
    expect(up).not.toMatch(/function public\.respond_booking_request(_v2)?\(/i);
    // Outside the one counterparty block, nothing but the door bodies.
    const rest = up.replace(COUNTERPARTY_BLOCK_RE, "").replace(/--.*$/gm, "");
    expect(rest.length).toBeLessThan(up.length);
    expect(rest).not.toMatch(/create (table|policy|trigger|function)|alter (table|policy)|drop /i);
    expect((up.match(/CREATE OR REPLACE FUNCTION/g) ?? []).length).toBe(DOORS.length);
  });

  it("the earlier single-door draft is gone (one migration for this change)", () => {
    expect(readdirSync(MIGRATIONS).some((f) => f.startsWith("20261203120000_"))).toBe(false);
  });

  it("the migration follows its policy and latest function source, with one unique version", () => {
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql"));
    const version = NAME.slice(0, 14);
    expect(files.filter((f) => f.startsWith(version + "_"))).toEqual([NAME + ".sql"]);
    // The replay checks above hash all ten incoming definitions. Later,
    // unrelated migrations do not change the inputs to this transaction.
    for (const source of [
      "20261021095000_demand_interest_org_managers_v1.sql",
      "20261209233000_agency_open_need_candidates_v1.sql",
    ]) {
      expect(files).toContain(source);
      expect(source.slice(0, 14) < version).toBe(true);
    }
    expect(files.some((f) => /^20261207(120000|213000)_proposal_paths/.test(f))).toBe(false);
  });
});

/**
 * Owner decision 2026-12-07 (FN-4.16): the other side — the employer, the
 * client, the agency — is never told the worker withdrew. It reads only the
 * neutral "not available for this need" sentence, in every locale, and no
 * code, key or page hook it can see names a withdrawal. Only the worker's
 * own surfaces say "you withdrew".
 */
describe("the other side is told only that the person is not available", () => {
  const WEB = join(__dirname, "..", "..");
  const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
  const LOCALES = ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"] as const;
  // Each locale's own words for "withdrew / took back" — none may appear in the neutral sentence.
  const WITHDRAWAL_WORDS = /withdr|trukket|trukk|zurückgezog|loobu|atsiėm|atsiim|atsauc|teruggetrokken|wycofa|отозва|отзыв|dragit|відклик/i;
  const COUNTERPARTY_SURFACES = [
    "components/app/agency-bridge-section.tsx",
    "components/app/offer-decision-buttons.tsx",
    "components/app/booking-manage-controls.tsx",
    "components/app/propose-booking-button.tsx",
    "components/app/request-contact-details-button.tsx",
    "components/app/request-communication-button.tsx",
    "components/app/workspace/candidates-result.tsx",
    "components/app/conversation/inline-action-form.tsx",
  ];
  const COUNTERPARTY_ACTIONS = [
    "lib/agency/bridge-actions.ts",
    "lib/booking/propose-outcome.ts",
    "lib/communication/request-worker-conversation.ts",
    "lib/conversation/company-executors.ts",
  ];

  it("every locale carries the neutral sentence and no 'withdrew' variant", () => {
    for (const locale of LOCALES) {
      const messages = JSON.parse(read(`messages/${locale}.json`)) as {
        candidatePipeline?: { recheck?: Record<string, string> };
      };
      const recheck = messages.candidatePipeline?.recheck ?? {};
      expect(Object.keys(recheck).sort(), locale).toEqual(["interestUnread", "notAvailable"]);
      expect(recheck.notAvailable?.trim().length ?? 0, locale).toBeGreaterThan(10);
      expect(recheck.notAvailable, locale).not.toMatch(WITHDRAWAL_WORDS);
    }
  });

  it("the counterparty surfaces show the neutral sentence, never the worker's own one", () => {
    for (const rel of COUNTERPARTY_SURFACES) {
      const src = read(rel);
      expect(src, rel).toContain("notAvailable");
      expect(src, rel).not.toMatch(/interestWithdrawn|recheck\.withdrew|tRecheck\("withdrew"\)/);
      expect(src, rel).not.toMatch(/data-testid=\{?["`][^"`]*withdrew/);
    }
  });

  it("no code the other side can receive names the withdrawal", () => {
    const codeOut = /(reason|code|kind|status)\s*:\s*["']worker[-_]withdrew["']/;
    for (const rel of COUNTERPARTY_ACTIONS) expect(read(rel), rel).not.toMatch(codeOut);
    const booking = read("lib/booking/booking-actions.ts");
    expect(booking).not.toMatch(codeOut);
    // The propose, reschedule and respond-by doors map the database code to the
    // neutral refusal before the generic classifier (which gives the worker's own answer).
    expect(booking.match(/proposeRefusal\(error\) === "worker-unavailable"/g)?.length).toBe(2);
    expect(booking).toMatch(/if \(\/\\bworker_unavailable\\b\/\.test\(m\)\) return "worker-unavailable";/);
    const contact = read("lib/privacy/contact-disclosure-actions.ts");
    expect(contact).toContain('if (data?.error === "worker_unavailable") return { kind: "worker-unavailable" };');
  });

  it("the worker's own surfaces keep their own sentence", () => {
    const en = JSON.parse(read("messages/en.json")) as {
      bookings: { actions: { interestWithdrawn: string } };
      privacyConsent: { contactRequests: { interestWithdrawn: string } };
    };
    expect(en.bookings.actions.interestWithdrawn).toMatch(/^You withdrew/);
    expect(en.privacyConsent.contactRequests.interestWithdrawn).toMatch(/^You withdrew/);
    expect(read("components/app/booking-respond-buttons.tsx")).toContain("interest-withdrawn");
    expect(read("components/app/contact-disclosure-requests.tsx")).toContain("interestWithdrawn");
  });
});

/**
 * Owner order 2026-12-09 (FN-4.16, same PR): the status is consistent across
 * every process the other side reads. The need's creator and its
 * organization's demand managers never receive 'withdrawn' — not on the
 * interest-notice page, the hand-raiser list, the pending counts, the
 * organization rollup and reports, the MCP demand list or the assistant's
 * context. The database does it (the select policy hides the row; the
 * counterparty read answers 'unavailable'), and the app maps the same way
 * before the migration is applied. A hand raised again is visible again.
 */
describe("the other side never reads the word 'withdrawn' (counterparty reads)", () => {
  const WEB = join(__dirname, "..", "..");
  const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
  const block = up.match(COUNTERPARTY_BLOCK_RE)?.[0] ?? "";
  const policyGuard = (value: string) =>
    "  SELECT md5(p.polcmd::text || p.polpermissive::text || p.polroles::text\n" +
    "             || coalesce(pg_get_expr(p.polqual, p.polrelid), '')\n" +
    "             || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''))\n" +
    "    into v_md5\n" +
    "    from pg_policy p\n" +
    "   where p.polrelid = 'public.demand_interest_signals'::regclass\n" +
    "     and p.polname = 'demand_interest_signals_demand_owner_select';\n" +
    `  IF v_md5 IS DISTINCT FROM '${value}' THEN`;
  const BEFORE = "5d0e88eee34031903337eb47dff531fa"; // 20261021095000's policy
  const AFTER = "6d3e4447a564fe0792b3d37aa441cf6e";
  const FN = "779152ee4ddac34565667b360d84c27c";
  const fnGuard = guardLine("public.demand_interest_counterparty_states_v1(uuid,uuid)", [FN]);

  it("the policy is narrowed, never widened: the same two parties, minus a withdrawn row", () => {
    expect(block).toContain("drop policy if exists demand_interest_signals_demand_owner_select");
    expect(block).toMatch(
      /create policy demand_interest_signals_demand_owner_select\s+on public\.demand_interest_signals for select\s+using \(\s+public\.is_admin\(\)\s+or \(\s+lower\(btrim\(status\)\) <> 'withdrawn'\s+and exists \(/,
    );
    expect(block).toMatch(
      /cr\.profile_id = auth\.uid\(\)\s+or coalesce\(public\.has_org_demand_access\(cr\.organization_id\), false\)/,
    );
    expect(block).not.toMatch(/using \(true\)|to anon|to public/i);
  });

  it("the counterparty read answers only 'unavailable' for a withdrawn hand, to the same two parties", () => {
    expect(block).toMatch(/create function public\.demand_interest_counterparty_states_v1\(\s*p_request_id uuid,\s*p_worker_id\s+uuid default null\s*\)/);
    expect(block).toMatch(/returns table \(worker_id uuid, status text\)\s+language sql\s+stable\s+security definer\s+set search_path to 'public'/);
    expect(block).toMatch(/case when lower\(btrim\(s\.status\)\) = 'withdrawn' then 'unavailable'\s+else s\.status end/);
    expect(block).toMatch(/and auth\.uid\(\) is not null/);
    expect(block).toMatch(/cr\.profile_id = auth\.uid\(\)\s+or coalesce\(public\.has_org_demand_access\(cr\.organization_id\), false\)/);
    expect(block).toContain("revoke all on function public.demand_interest_counterparty_states_v1(uuid, uuid) from public;");
    expect(block).toContain("revoke all on function public.demand_interest_counterparty_states_v1(uuid, uuid) from anon;");
    expect(block).toContain("grant execute on function public.demand_interest_counterparty_states_v1(uuid, uuid) to authenticated;");
  });

  it("both files are md5-guarded on the policy and the function, before and after", () => {
    const at = up.indexOf(block);
    expect(up.indexOf(policyGuard(BEFORE))).toBeGreaterThan(-1);
    expect(up.indexOf(policyGuard(BEFORE))).toBeLessThan(at);
    expect(up).toContain("IF to_regprocedure('public.demand_interest_counterparty_states_v1(uuid,uuid)') IS NOT NULL THEN");
    expect(up.indexOf(policyGuard(AFTER))).toBeGreaterThan(at);
    expect(up.indexOf(fnGuard)).toBeGreaterThan(at);
    expect(up).toContain("IF has_function_privilege('anon', 'public.demand_interest_counterparty_states_v1(uuid,uuid)', 'EXECUTE') THEN");
    // Rollback: the forward result before, the 20261021095000 policy and no function after.
    const drop = down.indexOf("drop function public.demand_interest_counterparty_states_v1(uuid, uuid);");
    expect(drop).toBeGreaterThan(-1);
    expect(down.indexOf(policyGuard(AFTER))).toBeLessThan(drop);
    expect(down.indexOf(fnGuard)).toBeLessThan(drop);
    expect(down.indexOf(policyGuard(BEFORE))).toBeGreaterThan(drop);
    expect(down.indexOf("IF to_regprocedure('public.demand_interest_counterparty_states_v1(uuid,uuid)') IS NOT NULL THEN")).toBeGreaterThan(drop);
  });

  it("the rollback re-creates the 20261021095000 policy verbatim", () => {
    const original = readFileSync(join(MIGRATIONS, "20261021095000_demand_interest_org_managers_v1.sql"), "utf8").replace(/\r\n/g, "\n");
    const stmt = (sql: string) => {
      const a = sql.indexOf("create policy demand_interest_signals_demand_owner_select");
      return sql.slice(a, sql.indexOf(");\n", a) + 3);
    };
    expect(stmt(original).length).toBeGreaterThan(100);
    expect(down).toContain(stmt(original));
  });

  it("the app reads hands on the need's side through the counterparty read, and maps the same way", () => {
    const pair = read("lib/opportunities/need-interest.ts");
    expect(pair).toContain('rpc("demand_interest_counterparty_states_v1"');
    expect(pair).toMatch(/isInterestWithdrawn\(r\.status\) \? COUNTERPARTY_UNAVAILABLE : r\.status/);
    expect(pair).toContain('const FUNCTION_FALLBACK = new Set(["42883", "PGRST202"]);');
    const scouting = read("lib/scouting/scouting.ts");
    // One of the parallel reads of the demand page (#4104), still through the one counterparty read.
    expect(scouting).toMatch(/await Promise\.all\(\[[\s\S]*?\n {4}readCounterpartyInterest\(supabase, requestId\),/);
    expect(scouting).toMatch(/interestByWorker: Object\.fromEntries\(\s*Object\.entries\(interestByWorker\)\.filter\(\(\[, status\]\) => !isInterestWithdrawn\(status\)\),/);
    // The neutral spelling is a step back for every refusal.
    expect(isInterestWithdrawn("unavailable")).toBe(true);
  });

  it("the interest-notice page and the rollup never show or count a withdrawal", () => {
    const notice = read("lib/opportunities/interest.ts");
    expect(notice).toContain('if (signal.status === "withdrawn") return { kind: "not-owner" as const };');
    const page = read("app/[locale]/dashboard/company/scouting/page.tsx");
    expect(page).not.toMatch(/status\.withdrawn|signal\.status === "withdrawn"|signal\.status !== "withdrawn"/);
    const rollup = read("lib/company/org-demand-rollup.ts");
    expect(rollup).toContain("COUNTERPARTY_INTEREST_STATUSES.map((s) => [s, 0])");
    expect(rollup).not.toMatch(/\bINTEREST_STATUSES\b/);
    const ack = read("components/app/company-interest-ack.tsx");
    expect(ack).toContain('r.kind === "no-signal") setFailure("not-available")');
  });
});

describe("CI runs the database proofs, through the booking entry the workflow already calls", () => {
  it("workflow → entry script → both proofs, and a failure stops the step", () => {
    const entry = "supabase/tests/20261114100000_booking_refuses_closed_need_race.sh";
    const text = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
    expect(text(".github/workflows/signup-isolated.yml")).toContain(`run: bash ${entry}`);
    const sh = text(entry);
    expect(sh).toMatch(/^set -euo pipefail$/m);
    expect(sh).toMatch(new RegExp(`^psql_q < "\\$HERE/${NAME.replace(/_v1$/, "")}_regression\\.sql"$`, "m"));
    expect(sh).toMatch(new RegExp(`^DB_CONTAINER="\\$DB_CONTAINER" bash "\\$HERE/${NAME.replace(/_v1$/, "")}_race\\.sh"$`, "m"));
  });
});
