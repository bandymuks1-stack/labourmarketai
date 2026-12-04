import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The employer review queue checks authority on candidates only (RED draft,
 * 2026-12-02). The cheap conditions run first in a MATERIALIZED CTE, and
 * journal_entry_review_authority_v1 runs only on what is left. The
 * conditions, signature, security, grants and result are the same.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const NAME = "20261202230000_reviewable_journal_entry_ids_candidates_first_v1";
const UP = readFileSync(join(ROOT, "supabase", "migrations", `${NAME}.sql`), "utf8");
const DOWN = readFileSync(join(ROOT, "supabase", "rollbacks", `${NAME}.down.sql`), "utf8");

function body(src: string): string {
  const i = src.indexOf("CREATE OR REPLACE FUNCTION public.reviewable_journal_entry_ids()");
  const a = src.indexOf("$function$", i) + "$function$".length;
  return src.slice(a, src.indexOf("$function$", a));
}
const squash = (s: string) => s.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

describe("reviewable_journal_entry_ids: candidates first", () => {
  it("keeps the signature, security and grants", () => {
    expect(UP).toMatch(
      /CREATE OR REPLACE FUNCTION public\.reviewable_journal_entry_ids\(\)\s+RETURNS SETOF uuid\s+LANGUAGE plpgsql\s+STABLE SECURITY DEFINER\s+SET search_path TO 'public'/,
    );
    expect(UP).toContain("revoke all on function public.reviewable_journal_entry_ids() from public, anon;");
    expect(UP).toContain("grant execute on function public.reviewable_journal_entry_ids() to authenticated;");
    expect(UP).not.toMatch(/\bto\s+anon\b(?!.*revoke)/i);
  });

  it("evaluates every old condition, the authority check last and on the candidates only", () => {
    const b = squash(body(UP));
    expect(b).toContain("with cand as materialized (");
    for (const cond of [
      "ec.organization_id is not null",
      "ec.status in ('active', 'paused')",
      "je.superseded_by is null",
      "je.deleted_at is null",
      "coalesce(ec.journal_review_enabled, false) is true",
      "coalesce(w.profile_id <> uid, true)",
      "c.confirmer_id is distinct from w.profile_id",
      "coalesce(c.confirmation_scope #>> '{authority,basis}', 'employer') <> 'counterparty'",
    ]) {
      expect(b).toContain(cond);
    }
    const cte = b.slice(b.indexOf("with cand as materialized ("), b.indexOf(") select cand.id"));
    expect(cte).not.toContain("journal_entry_review_authority_v1");
    expect(b).toMatch(
      /select cand\.id from cand where \(public\.journal_entry_review_authority_v1\(cand\.id, uid\) ->> 'basis'\) = 'employer'; end$/,
    );
    expect(b.startsWith("declare uid uuid := auth.uid(); begin if uid is null then return; end if;")).toBe(true);
  });

  it("refuses to replace any body but production's or the repository replay's", () => {
    expect(UP).toContain("'ea24c8520a7592f78a9669125600137a', '478bbc01bb2f78ecc3bd2b92032c84d7'");
    expect(UP).toMatch(/raise exception '20261202230000:/);
  });

  it("rolls back to production's body with the same grants", () => {
    expect(squash(body(DOWN))).toContain(
      "and (public.journal_entry_review_authority_v1(je.id, uid) ->> 'basis') = 'employer' and not exists",
    );
    expect(DOWN).toContain("grant execute on function public.reviewable_journal_entry_ids() to authenticated;");
  });

  it("is marked for the human gate and names its rollback", () => {
    expect(UP).toMatch(/^-- @human-gate-approved$/m);
    expect(UP).toMatch(new RegExp(`^-- ROLLBACK: supabase/rollbacks/${NAME}\\.down\\.sql`, "m"));
  });
});
