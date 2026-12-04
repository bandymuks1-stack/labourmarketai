import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * One batch read of received team offers (RED draft, 2026-12-02). The batch
 * door holds no rule of its own. It is SECURITY INVOKER, it calls
 * list_team_offers_for_request_v2 for each asked id, it reads at most 20
 * positions, and only authenticated may run it. The app reads through it and
 * falls back to the per-id read until it is applied.
 */
const ROOT = join(__dirname, "..", "..", "..", "..");
const NAME = "20261202233000_team_offers_for_requests_batch_v1";
const UP = readFileSync(join(ROOT, "supabase", "migrations", `${NAME}.sql`), "utf8");
const DOWN = readFileSync(join(ROOT, "supabase", "rollbacks", `${NAME}.down.sql`), "utf8");
const SVC = readFileSync(join(ROOT, "apps", "web", "lib", "company", "team-offer.ts"), "utf8");
const CHAT = readFileSync(join(ROOT, "apps", "web", "lib", "conversation", "client-offers.ts"), "utf8");
const code = (s: string) => s.replace(/--[^\n]*/g, "");

describe("the batch door decides nothing itself", () => {
  const sql = code(UP);

  it("runs as the caller and answers each id through v2", () => {
    expect(sql).toMatch(/create or replace function public\.list_team_offers_for_requests_v1\(p_request_ids uuid\[\]\)/);
    expect(sql).toMatch(/language sql\s+stable\s+security invoker\s+set search_path = public/);
    expect(sql).not.toMatch(/security definer/i);
    expect(sql).toMatch(/cross join lateral public\.list_team_offers_for_request_v2\(a\.id\)/);
    // No table of its own: the only rows are v2's.
    expect(sql).not.toMatch(/\bfrom\s+public\.(team_demand_offers|customer_requests|organizations|company_memberships)\b/i);
  });

  it("reads at most 20 positions, each id once, nulls ignored, v2's order kept", () => {
    expect(sql).toContain("unnest(p_request_ids[1:20]) with ordinality as u(id, ord)");
    expect(sql).toContain("where u.id is not null");
    expect(sql).toContain("group by u.id");
    expect(sql).toMatch(/order by a\.ord, o\.n/);
  });

  it("only authenticated may execute it", () => {
    expect(sql).toContain("revoke all on function public.list_team_offers_for_requests_v1(uuid[]) from public;");
    expect(sql).toContain("revoke all on function public.list_team_offers_for_requests_v1(uuid[]) from anon;");
    expect(sql).toContain("grant execute on function public.list_team_offers_for_requests_v1(uuid[]) to authenticated;");
    expect(sql.match(/grant execute/gi) ?? []).toHaveLength(1);
  });

  it("rolls back by removing the door only", () => {
    expect(code(DOWN)).toContain("drop function if exists public.list_team_offers_for_requests_v1(uuid[]);");
    expect(code(DOWN).match(/\bdrop\b/gi) ?? []).toHaveLength(1);
  });

  it("is marked for the human gate and names its rollback", () => {
    expect(UP).toMatch(/^-- @human-gate-approved$/m);
    expect(UP).toMatch(new RegExp(`^-- ROLLBACK: supabase/rollbacks/${NAME}\\.down\\.sql`, "m"));
  });
});

describe("the app reads through the batch, with the per-id fallback", () => {
  it("bounds the batch like the door and falls back while it is missing", () => {
    expect(SVC).toContain("export const RECEIVED_OFFERS_BATCH_MAX = 20;");
    expect(SVC).toMatch(/"list_team_offers_for_requests_v1",\s*\{ p_request_ids: ids \}/);
    expect(SVC).toMatch(/if \(batch\.status === "needs_migration"\) return readReceivedOffersOneByOne\(ids\);/);
    expect(SVC).toMatch(/readReceivedOffersOnce\(id\)/);
  });

  it("the bell, the scouting count and the chat read through it", () => {
    expect(SVC).toMatch(/const many = await listReceivedOffersMany\(scanned\);/);
    expect(CHAT).toMatch(/const many = await listReceivedOffersMany\(scanned\.map\(\(d\) => d\.id\)\);/);
  });
});
