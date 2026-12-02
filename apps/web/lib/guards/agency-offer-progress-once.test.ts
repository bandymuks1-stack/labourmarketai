import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * list_agency_offer_progress_v1 checks the caller's ownership once per offer
 * (RED draft 20261202160000, needs-human-gate, NOT applied).
 *
 * Production, read-only, 2026-12-02: the planner re-ran
 * `owns_company(o.agency_company_id)` for every offer in every share x
 * connection pair (2,523 ms for 41 rows). The draft fixes the caller's offers
 * first in a MATERIALIZED CTE (31 ms, the same rows). This guard pins that
 * the rewrite keeps every gate of the applied body: the agency-owner check,
 * the active connection, the active share, the review-stage CASE, the order
 * and the limit; and that the rollback restores the production body.
 */
const APP = join(__dirname, "..", "..");
const REPO = join(APP, "..", "..");
const readRepo = (rel: string) => readFileSync(join(REPO, rel), "utf8");
const MIG = "supabase/migrations/20261202160000_agency_offer_progress_owner_check_once_v1.sql";
const DOWN = "supabase/rollbacks/20261202160000_agency_offer_progress_owner_check_once_v1.down.sql";
const APPLIED = "supabase/migrations/20260901052300_agency_disclosure_revocation_v1.sql";
const stripSql = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
const norm = (s: string) => stripSql(s).toLowerCase().replace(/\s+/g, " ").trim();

function body(sql: string): string {
  const start = sql.indexOf("create or replace function public.list_agency_offer_progress_v1()");
  expect(start).toBeGreaterThanOrEqual(0);
  const open = sql.indexOf("$$", start);
  const close = sql.indexOf("$$", open + 2);
  return sql.slice(open + 2, close);
}

/** The review-stage CASE, which the rewrite must not touch. */
function reviewStage(fnBody: string): string {
  const n = norm(fnBody);
  return n.slice(n.indexOf("case"), n.indexOf("end as review_stage"));
}

describe("package shape", () => {
  it("migration and rollback exist and the migration is marked RED, not applied", () => {
    expect(existsSync(join(REPO, MIG))).toBe(true);
    expect(existsSync(join(REPO, DOWN))).toBe(true);
    const raw = readRepo(MIG);
    expect(raw).toMatch(/RED CLASS/);
    expect(raw).toMatch(/needs-human-gate, NOT applied/);
  });

  it("refuses to run over any body but the reviewed production one (or its repo-replay twin)", () => {
    const raw = readRepo(MIG);
    expect(raw).toMatch(/md5\(p\.prosrc\)/);
    expect(raw).toMatch(
      /v_md5 is null or v_md5 not in \('a44a490a945410cdea6803c094804e58', '4de803ae5c69486399d2f2a36d7d859b'\)/,
    );
    expect(raw).toMatch(/raise exception/);
  });
});

describe("the rewrite keeps every gate", () => {
  const fn = norm(body(readRepo(MIG)));

  it("the caller's ownership is checked once, inside a materialized CTE", () => {
    expect(fn).toMatch(
      /with mine as materialized \( select o\.\* from public\.agency_candidate_offers o where public\.owns_company\(o\.agency_company_id\) \)/,
    );
    expect(fn).toMatch(/from mine o /);
    expect(fn.match(/owns_company/g)).toHaveLength(1);
  });

  it("an active connection and an active share are still required", () => {
    expect(fn).toMatch(/join public\.agency_client_request_shares s on s\.id = o\.request_share_id/);
    expect(fn).toMatch(/join public\.agency_client_connections c on c\.id = o\.connection_id/);
    expect(fn).toMatch(/c\.status = 'active'/);
    expect(fn).toMatch(/s\.status = 'active'/);
  });

  it("the review-stage CASE, order and limit are the applied ones", () => {
    const applied = readRepo(APPLIED);
    const appliedFn = applied.slice(applied.indexOf("create or replace function public.list_agency_offer_progress_v1()"));
    expect(reviewStage(body(readRepo(MIG)))).toBe(reviewStage(body(appliedFn)));
    expect(fn).toMatch(/order by o\.created_at desc limit 200;?$/);
  });

  it("the signature, security settings and grants do not change", () => {
    const raw = norm(readRepo(MIG));
    expect(raw).toMatch(
      /list_agency_offer_progress_v1\(\) returns table \( offer_id uuid, request_id uuid, worker_id uuid, offer_status text, review_stage text, created_at timestamptz \) language sql stable security definer set search_path = public/,
    );
    // Only the applied ACL, re-asserted (production: postgres + authenticated).
    const privileges = raw.match(/\b(?:grant|revoke) [^;]+;/g) ?? [];
    expect(privileges).toEqual([
      "revoke all on function public.list_agency_offer_progress_v1() from public;",
      "revoke all on function public.list_agency_offer_progress_v1() from anon;",
      "grant execute on function public.list_agency_offer_progress_v1() to authenticated;",
    ]);
  });
});

describe("rollback", () => {
  it("restores the applied body: one owns_company filter on the offers, no CTE", () => {
    const down = norm(body(readRepo(DOWN)));
    expect(down).not.toMatch(/materialized/);
    expect(down).toMatch(
      /from public\.agency_candidate_offers o join public\.agency_client_request_shares s on s\.id = o\.request_share_id join public\.agency_client_connections c on c\.id = o\.connection_id where public\.owns_company\(o\.agency_company_id\) and c\.status = 'active' and s\.status = 'active' order by o\.created_at desc limit 200;?$/,
    );
  });
});
