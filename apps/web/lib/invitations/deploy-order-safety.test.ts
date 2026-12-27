import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Review round 21: the by-id door is SAFE BY DEFAULT. Its one-argument call
 * (an app deployed before migration 20261204130000, and the sign-in retry)
 * accepts a LIVE row only; only `allowRevival: true` sends
 * `p_allow_revival: true`. Before the migration the door has no such
 * parameter and nothing to revive: the id alone is the same acceptance.
 */
vi.mock("server-only", () => ({}));
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u-1" } } }) },
    rpc: (...a: unknown[]) => rpc(...a),
  }),
}));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));

const { acceptInvitationByIdAction, acceptInvitationAction } = await import("./actions");
const { readSameSourceAnswer, listInvitationsForMe, readIncomingInvitationById } = await import("./network");
const { resolveFocusedIncomingInvitation, INCOMING_INVITATIONS_LIMIT, acceptOutcomeOf, onboardingPathFromDashboard } =
  await import("./model");
const { readReferralFeed, readMyReferralByInvitation, REFERRAL_FEED_PAGE } = await import("./my-referral-context");

beforeEach(() => rpc.mockReset());

const WEB = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(WEB, p), "utf8");

describe("acceptInvitationByIdAction — revival only when asked", () => {
  it("allowRevival sends p_allow_revival = true", async () => {
    rpc.mockResolvedValue({ data: { outcome: "error" }, error: null });
    await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en", allowRevival: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("accept_invitation_by_id_v2", {
      p_invitation_id: "inv-1",
      p_allow_revival: true,
    });
  });

  it("without allowRevival the one-argument call (live only by the database default); 'expired' is the answer", async () => {
    rpc.mockResolvedValue({ data: { outcome: "expired" }, error: null });
    const r = await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("accept_invitation_by_id_v2", { p_invitation_id: "inv-1" });
    expect(r).toEqual({ status: "ok", outcome: "expired" });
  });

  it("before the migration (no such parameter) allowRevival retries the same door with the id alone", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "not found" } })
      .mockResolvedValueOnce({ data: { outcome: "error" }, error: null });
    await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en", allowRevival: true });
    expect(rpc).toHaveBeenNthCalledWith(2, "accept_invitation_by_id_v2", { p_invitation_id: "inv-1" });
    expect(rpc).not.toHaveBeenCalledWith("accept_invitation_by_id_v1", expect.anything());
  });
});

describe("every surface where the person accepts the row passes allowRevival: true", () => {
  it("the Network list's Accept", () => {
    const src = read("components/app/invitation-list.tsx");
    expect(src).toMatch(/acceptInvitationByIdAction\(\{\s*invitationId: id,\s*locale,[\s\S]{0,200}?allowRevival: true,/);
  });

  it("the chat's accept", () => {
    const src = read("lib/conversation/worker-executors.ts");
    expect(src).toMatch(/acceptInvitationByIdAction\(\{\s*invitationId: input\.invitationId,\s*locale: ctx\.locale,[\s\S]{0,300}?allowRevival: true,/);
  });

  it("onboarding (only onboarding: the sign-in retry never revives)", () => {
    const src = read("lib/onboarding/invited-worker-context.ts");
    expect(src).toMatch(/allowRevival: opts\.surface === "onboarding",/);
  });

  it("no other caller of the by-id action opts into revival", () => {
    const actions = read("lib/invitations/actions.ts");
    expect(actions).toMatch(
      /input\.allowRevival === true\s+\? \{ p_invitation_id: input\.invitationId, p_allow_revival: true \}\s+: \{ p_invitation_id: input\.invitationId \}/,
    );
  });
});

describe("readSameSourceAnswer — a missing read is not an unknown answer (review round 21)", () => {
  it.each(["PGRST202", "42883"])("%s (database before the migration) answers function_missing", async (code) => {
    rpc.mockResolvedValue({ data: null, error: { code, message: "missing" } });
    expect(await readSameSourceAnswer("inv-1")).toBe("function_missing");
  });

  it("any other error stays unknown (null)", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    expect(await readSameSourceAnswer("inv-1")).toBeNull();
  });

  it("the database's own answer is passed through; no id is unknown", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await readSameSourceAnswer("inv-1")).toBe(false);
    rpc.mockResolvedValue({ data: true, error: null });
    expect(await readSameSourceAnswer("inv-1")).toBe(true);
    expect(await readSameSourceAnswer(null)).toBeNull();
  });
});

/**
 * Review round 22: the inbox read is migration-first too. The zero-argument
 * call (an app deployed before 20261204130000) reads LIVE rows only; this app
 * asks for revived rows explicitly and falls back on an older database.
 */
const MIGRATION = readFileSync(
  join(WEB, "..", "..", "supabase", "migrations", "20261204130000_invitation_registered_in_time_v1.sql"),
  "utf8",
);
const ROLLBACK = readFileSync(
  join(WEB, "..", "..", "supabase", "rollbacks", "20261204130000_invitation_registered_in_time_v1.down.sql"),
  "utf8",
);
const ITEM = {
  id: "11111111-1111-4111-8111-111111111111",
  invitation_type: "join_platform",
  personal_message: null,
  proposed_role: null,
  created_at: "2026-12-01T00:00:00Z",
  expires_at: "2026-12-31T00:00:00Z",
  organization_name: null,
  project_title: null,
  inviter_name: null,
  relationship_slug: null,
  external_source_slug: "nonstop",
  same_source_accepted: false,
  accept_until: "2026-12-31T00:00:00Z",
};

describe("list_invitations_for_me_v1 — revived rows only when asked (review round 22)", () => {
  const body = MIGRATION.slice(
    MIGRATION.indexOf("create or replace function public.list_invitations_for_me_v1("),
    MIGRATION.indexOf("create or replace function public.list_my_referral_context_v1("),
  );

  it("the new signature defaults to the old behaviour: live rows only", () => {
    expect(body).toMatch(/p_include_revived boolean default false,\s+p_invitation_id\s+uuid\s+default null\)/);
    expect(body).toMatch(
      /\(\(i\.status = 'pending' and i\.expires_at > now\(\)\)[\s\S]{0,300}?or \(coalesce\(p_include_revived, false\)\s+and public\.invitation_registered_in_time_v1\(i\.id\)\)\)/,
    );
    expect(body).toMatch(/and \(p_invitation_id is null or i\.id = p_invitation_id\)/);
  });

  it("the zero-argument inbox is md5-guarded, dependency-guarded, dropped, and its production ACL restored", () => {
    expect(MIGRATION).toMatch(/\('public\.list_invitations_for_me_v1\(\)',\s+array\['839f2a25e4cbe2a48bea9d9d2e555f29'\]\)/);
    const guard = MIGRATION.indexOf("where p.oid = 'public.list_invitations_for_me_v1()'::regprocedure");
    const drop = MIGRATION.indexOf("drop function if exists public.list_invitations_for_me_v1();");
    const create = MIGRATION.indexOf("create or replace function public.list_invitations_for_me_v1(");
    expect(guard).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(guard);
    expect(create).toBeGreaterThan(drop);
    expect(MIGRATION).toContain(
      "revoke all on function public.list_invitations_for_me_v1(boolean, uuid) from public, anon, service_role;",
    );
    expect(MIGRATION).toContain("grant execute on function public.list_invitations_for_me_v1(boolean, uuid) to authenticated;");
  });

  it("the rollback drops the two-argument inbox before restoring the zero-argument one, with the same ACL", () => {
    const drop = ROLLBACK.indexOf("drop function if exists public.list_invitations_for_me_v1(boolean, uuid);");
    expect(drop).toBeGreaterThan(0);
    expect(ROLLBACK.indexOf("create or replace function public.list_invitations_for_me_v1()")).toBeGreaterThan(drop);
    expect(ROLLBACK).toContain("revoke all on function public.list_invitations_for_me_v1() from public, anon, service_role;");
    expect(ROLLBACK).toContain("grant execute on function public.list_invitations_for_me_v1() to authenticated;");
  });

  it("this app asks for revived rows", async () => {
    rpc.mockResolvedValue({ data: { items: [ITEM] }, error: null });
    const r = await listInvitationsForMe();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("list_invitations_for_me_v1", { p_include_revived: true });
    expect(r.status === "ok" && r.items.map((i) => i.id)).toEqual([ITEM.id]);
  });

  it.each(["PGRST202", "42883"])("on a database before the migration (%s) it falls back to the zero-argument call", async (code) => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code, message: "missing" } })
      .mockResolvedValueOnce({ data: { items: [ITEM] }, error: null });
    const r = await listInvitationsForMe();
    expect(rpc).toHaveBeenNthCalledWith(2, "list_invitations_for_me_v1");
    expect(r.status).toBe("ok");
  });

  it("one row by id: the same read narrowed; found / not the caller's / no answer", async () => {
    rpc.mockResolvedValue({ data: { items: [ITEM] }, error: null });
    expect(await readIncomingInvitationById(ITEM.id)).toMatchObject({ status: "ok", item: { id: ITEM.id } });
    expect(rpc).toHaveBeenCalledWith("list_invitations_for_me_v1", {
      p_include_revived: true,
      p_invitation_id: ITEM.id,
    });
    rpc.mockResolvedValue({ data: { items: [] }, error: null });
    expect(await readIncomingInvitationById(ITEM.id)).toEqual({ status: "ok", item: null });
    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "missing" } });
    // No fallback to the whole list: an older database has no by-id answer.
    expect(await readIncomingInvitationById(ITEM.id)).toEqual({ status: "unknown" });
    expect(rpc).toHaveBeenCalledTimes(1);
    rpc.mockResolvedValue({ data: { items: [], email_unverified: true }, error: null });
    expect(await readIncomingInvitationById(ITEM.id)).toEqual({ status: "unknown" });
  });
});

describe("unfinished onboarding keeps a focused invitation (review round 28)", () => {
  const A = "11111111-2222-3333-4444-555555555555";
  it("a focused invitation address rides as onboarding's next", () => {
    const focused = `/en/dashboard/network?view=pending-invitations&invitation=${A}`;
    expect(onboardingPathFromDashboard("en", focused)).toBe(`/en/onboarding?next=${encodeURIComponent(focused)}`);
  });

  it.each(["START", "BUSINESS", "PREMIUM"])("carries only the exact pricing destination for %s", async (plan) => {
    const { getSafeReturnPath } = await import("@/lib/auth/redirect");
    const path = getSafeReturnPath(`/dashboard/account?plan=${plan}`, "lt");
    expect(path).toBe(`/lt/dashboard/account?plan=${plan}`);
    expect(onboardingPathFromDashboard("lt", path)).toBe(`/lt/onboarding?next=${encodeURIComponent(path)}`);
  });

  it("preserves the intended plan after the return filter strips a nested redirect", async () => {
    const { getSafeReturnPath } = await import("@/lib/auth/redirect");
    const path = getSafeReturnPath("/en/dashboard/account?plan=START&next=https://example.com", "en");
    expect(path).toBe("/en/dashboard/account?plan=START");
    expect(onboardingPathFromDashboard("en", path)).toBe("/en/onboarding?next=%2Fen%2Fdashboard%2Faccount%3Fplan%3DSTART");
  });

  it.each([
    "/en/dashboard/account?plan=START&org=other",
    "/en/dashboard/account?plan=START&billing=success",
    "/en/dashboard/account?plan=START&plan=PREMIUM",
    "/en/dashboard/account?plan=START#account-plan",
    "/en/dashboard/account?plan=business",
    "/en/dashboard/account?plan=FREE",
    "/en/dashboard/account?plan=START&next=https://example.com",
    "/lt/dashboard/account?plan=START",
    "//example.com/en/dashboard/account?plan=START",
  ])("rejects a mixed, foreign or unknown pricing link passed directly to the helper: %s", (path) => {
    expect(onboardingPathFromDashboard("en", path)).toBe("/en/onboarding");
  });

  it("any other address, or none, keeps the bare onboarding", () => {
    expect(onboardingPathFromDashboard("en", "/en/dashboard")).toBe("/en/onboarding");
    expect(onboardingPathFromDashboard("en", "/en/dashboard/journal?x=1")).toBe("/en/onboarding");
    expect(onboardingPathFromDashboard("lt", null)).toBe("/lt/onboarding");
  });

  it("the shell and the middleware carry the sanitised address", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const layout = readFileSync(join(__dirname, "..", "..", "app", "[locale]", "dashboard", "layout.tsx"), "utf8");
    expect(layout).toMatch(
      /redirect\(onboardingPathFromDashboard\(locale, requested \? getSafeReturnPath\(requested, locale\) : null\)\)/,
    );
    const mw = readFileSync(join(__dirname, "..", "..", "middleware.ts"), "utf8");
    expect(mw).toMatch(/headers\.set\(\s*DASHBOARD_RETURN_HEADER,\s*getSafeReturnPath\(/);
  });
});

describe("the focused invitation past the 50-row cap (review round 22)", () => {
  const many = (n: number) => Array.from({ length: n }, (_, k) => ({ id: `row-${k}` }));

  it("listed: shown as listed, nothing read", async () => {
    const readById = vi.fn();
    const r = await resolveFocusedIncomingInvitation("row-3", many(INCOMING_INVITATIONS_LIMIT), readById);
    expect(r.gone).toBe(false);
    expect(readById).not.toHaveBeenCalled();
  });

  it("listed: the focused row is moved FIRST, the rest keep their order (review round 26)", async () => {
    const r = await resolveFocusedIncomingInvitation("row-3", many(5), vi.fn());
    expect(r.gone).toBe(false);
    expect(r.items.map((i) => i.id)).toEqual(["row-3", "row-0", "row-1", "row-2", "row-4"]);
  });

  it("not listed on a list below the cap: gone, nothing read", async () => {
    const readById = vi.fn();
    const r = await resolveFocusedIncomingInvitation("x", many(3), readById);
    expect(r).toEqual({ items: many(3), gone: true, unread: false });
    expect(readById).not.toHaveBeenCalled();
  });

  it("not listed on a FULL list but still the caller's: shown first, not gone", async () => {
    const readById = vi.fn().mockResolvedValue({ status: "ok", item: { id: "x" } });
    const r = await resolveFocusedIncomingInvitation("x", many(INCOMING_INVITATIONS_LIMIT), readById);
    expect(readById).toHaveBeenCalledWith("x");
    expect(r.gone).toBe(false);
    expect(r.items[0]).toEqual({ id: "x" });
    expect(r.items).toHaveLength(INCOMING_INVITATIONS_LIMIT + 1);
  });

  it("a FULL list, and the database says it is not the caller's: gone", async () => {
    const r = await resolveFocusedIncomingInvitation(
      "x",
      many(INCOMING_INVITATIONS_LIMIT),
      async () => ({ status: "ok", item: null }),
    );
    expect(r.gone).toBe(true);
  });

  it("a FULL list and no answer: neither shown nor called gone, but unread (review round 28)", async () => {
    const r = await resolveFocusedIncomingInvitation(
      "x",
      many(INCOMING_INVITATIONS_LIMIT),
      async () => ({ status: "unknown" }),
    );
    expect(r).toEqual({ items: many(INCOMING_INVITATIONS_LIMIT), gone: false, unread: true });
  });

  it("no focused id: the list as it is", async () => {
    expect(await resolveFocusedIncomingInvitation(null, many(2), vi.fn())).toEqual({
      items: many(2),
      gone: false,
      unread: false,
    });
  });

  it("only an UNANSWERED by-id read is unread; a listed, found or gone row is not (review round 28)", async () => {
    const full = many(INCOMING_INVITATIONS_LIMIT);
    expect((await resolveFocusedIncomingInvitation("row-3", full, vi.fn())).unread).toBe(false);
    expect((await resolveFocusedIncomingInvitation("x", many(3), vi.fn())).unread).toBe(false);
    expect(
      (await resolveFocusedIncomingInvitation("x", full, async () => ({ status: "ok", item: { id: "x" } }))).unread,
    ).toBe(false);
    expect((await resolveFocusedIncomingInvitation("x", full, async () => ({ status: "ok", item: null }))).unread).toBe(
      false,
    );
  });
});

/**
 * Review round 23: the onboarding suggestions read is migration-first too
 * (as the inbox, round 22). The call without `p_include_revived` (an app
 * deployed before 20261204130000) reads live pending rows only.
 */
describe("list_my_referral_context_v1 — revived rows only when asked (review round 23)", () => {
  const at = MIGRATION.indexOf("create or replace function public.list_my_referral_context_v1(");
  const body = MIGRATION.slice(at, MIGRATION.indexOf("end $$;", at));

  it("the new signature defaults to the old behaviour: live pending rows only", () => {
    expect(body).toMatch(/p_limit\s+integer\s+default 20,\s+p_include_revived boolean\s+default false\s+\)/);
    expect(body).toMatch(
      /\(\(i\.status = 'pending' and i\.expires_at > now\(\)\)[\s\S]{0,300}?or \(coalesce\(p_include_revived, false\)\s+and public\.invitation_registered_in_time_v1\(i\.id\)\)\)/,
    );
    expect(body).not.toMatch(/or public\.invitation_registered_in_time_v1\(i\.id\)/);
  });

  it("the four-argument function is md5-guarded, dependency-guarded, dropped, and its production ACL restored", () => {
    expect(MIGRATION).toMatch(
      /\('public\.list_my_referral_context_v1\(uuid,timestamp with time zone,uuid,integer\)',\s+array\['97be23ed68132171a233ad653c08df77'\]\)/,
    );
    const guard = MIGRATION.indexOf(
      "where p.oid = 'public.list_my_referral_context_v1(uuid,timestamp with time zone,uuid,integer)'::regprocedure",
    );
    const drop = MIGRATION.indexOf(
      "drop function if exists public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer);",
    );
    expect(guard).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(guard);
    expect(at).toBeGreaterThan(drop);
    expect(MIGRATION).toContain(
      "revoke all on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer, boolean) from public, anon, service_role;",
    );
    expect(MIGRATION).toContain(
      "grant execute on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer, boolean) to authenticated;",
    );
  });

  it("the rollback drops the five-argument function before restoring the four-argument one, with the same ACL", () => {
    const drop = ROLLBACK.indexOf(
      "drop function if exists public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer, boolean);",
    );
    expect(drop).toBeGreaterThan(0);
    expect(ROLLBACK.indexOf("create or replace function public.list_my_referral_context_v1(")).toBeGreaterThan(drop);
    expect(ROLLBACK).toContain(
      "revoke all on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) from public, anon, service_role;",
    );
    expect(ROLLBACK).toContain(
      "grant execute on function public.list_my_referral_context_v1(uuid, timestamptz, uuid, integer) to authenticated;",
    );
  });

  it("this app asks for revived rows, in the feed and by invitation", async () => {
    const sb = { rpc: vi.fn().mockResolvedValue({ data: { items: [], next: null }, error: null }) };
    await readReferralFeed(sb);
    expect(sb.rpc).toHaveBeenCalledWith("list_my_referral_context_v1", {
      p_limit: REFERRAL_FEED_PAGE,
      p_include_revived: true,
    });
    await readMyReferralByInvitation(sb, "inv-1");
    expect(sb.rpc).toHaveBeenLastCalledWith("list_my_referral_context_v1", {
      p_invitation_id: "inv-1",
      p_include_revived: true,
    });
  });

  it.each(["PGRST202", "42883"])("on a database before the migration (%s) it falls back to the call without it", async (code) => {
    const sb = {
      rpc: vi
        .fn()
        .mockResolvedValueOnce({ data: null, error: { code, message: "missing" } })
        .mockResolvedValueOnce({ data: { items: [], next: null }, error: null })
        .mockResolvedValueOnce({ data: null, error: { code, message: "missing" } })
        .mockResolvedValueOnce({ data: null, error: { code, message: "missing" } }),
    };
    expect(await readReferralFeed(sb)).toEqual([]);
    expect(sb.rpc).toHaveBeenNthCalledWith(2, "list_my_referral_context_v1", { p_limit: REFERRAL_FEED_PAGE });
    // No function at all (both calls missing): still "missing", never a row.
    expect(await readMyReferralByInvitation(sb, "inv-1")).toBe("missing");
    expect(sb.rpc).toHaveBeenNthCalledWith(4, "list_my_referral_context_v1", { p_invitation_id: "inv-1" });
  });

  it("any other error is not retried", async () => {
    const sb = { rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } }) };
    expect(await readReferralFeed(sb)).toBeNull();
    expect(sb.rpc).toHaveBeenCalledTimes(1);
  });
});

/**
 * Review round 23: another referral from the same partner is answered with
 * the code every deployed app understands - `already_accepted` - WITH
 * `same_source_accepted: true`; this app reads the pair as its own notice.
 */
describe("the same-partner answer is understood by an older app (review round 23)", () => {
  const fn = (name: string) => {
    const a = MIGRATION.indexOf(`create or replace function public.${name}(`);
    return MIGRATION.slice(a, MIGRATION.indexOf("end $function$;", a));
  };

  it("neither acceptance door returns a new outcome code", () => {
    for (const door of [fn("accept_invitation_by_id_v2"), fn("accept_invitation_v2")]) {
      expect(door).not.toContain("'same_partner_already_accepted'");
      expect(door).toMatch(/'outcome', 'already_accepted',[\s\S]{0,400}?'same_source_accepted', true\);/);
    }
    // The token door keeps its one argument.
    expect(MIGRATION).toMatch(/create or replace function public\.accept_invitation_v2\(p_token text\)/);
    // An acceptance of THIS row (the revival step) never carries the field.
    expect(fn("accept_invitation_revival_v1")).not.toContain("same_source_accepted");
  });

  it("the pair maps to this app's own notice; everything else passes through", () => {
    expect(acceptOutcomeOf({ outcome: "already_accepted", same_source_accepted: true })).toBe(
      "same_partner_already_accepted",
    );
    expect(acceptOutcomeOf({ outcome: "already_accepted" })).toBe("already_accepted");
    expect(acceptOutcomeOf({ outcome: "already_accepted", same_source_accepted: "true" })).toBe("already_accepted");
    expect(acceptOutcomeOf({ outcome: "accepted", same_source_accepted: true })).toBe("accepted");
    expect(acceptOutcomeOf(null)).toBe("error");
  });

  it("both actions report it as same_partner_already_accepted", async () => {
    rpc.mockResolvedValue({
      data: { outcome: "already_accepted", same_source_accepted: true, relationship: "none" },
      error: null,
    });
    expect(await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en" })).toEqual({
      status: "ok",
      outcome: "same_partner_already_accepted",
    });
    const byToken = await acceptInvitationAction({ token: "t", locale: "en" });
    expect(byToken.status === "ok" && byToken.outcome).toBe("same_partner_already_accepted");
  });
});
