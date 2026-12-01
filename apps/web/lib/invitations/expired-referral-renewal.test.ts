import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P3 + P6.1 (task 2026-11-30): renewing an EXPIRED partner invitation from the
 * invite page, the address guard of a new referral, and the funnel's
 * opened-vs-started split.
 *
 * The database half is asserted statically on migration 20261201061500 (no DB
 * in unit tests); the app half runs the real orchestration with fakes.
 */

const redirectMock = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
);
const emitMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirectMock(u) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "198.51.100.7" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: emitMock }));

const { renewExpiredReferral, sha256Hex } = await import("./expired-referral-renewal");
type Deps = Parameters<typeof renewExpiredReferral>[1];

const root = join(__dirname, "..", "..", "..", "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8").replace(/\r\n/g, "\n");
const MIGRATION = read("supabase/migrations/20261201061500_external_referral_renewal_v1.sql");
const ROLLBACK = read("supabase/rollbacks/20261201061500_external_referral_renewal_v1.down.sql");

function fnBody(sql: string, fn: string): string {
  const start = sql.indexOf(`create or replace function public.${fn}(`);
  expect(start, fn).toBeGreaterThanOrEqual(0);
  const open = sql.indexOf("$$", start) + 2;
  return sql.slice(open, sql.indexOf("$$", open));
}

const OLD_TOKEN = "OldTokenOldTokenOldToken_-123";
const ID = "11111111-2222-4333-8444-555555555555";
const INVITED = "worker@example.org";

function fakeDeps(over: Partial<Deps> = {}) {
  const calls = {
    renew: [] as Array<[string, string]>,
    send: [] as Array<[string, string, string]>,
    mark: [] as Array<[string, string]>,
    attempts: 0,
  };
  const deps: Deps = {
    emailConfigured: () => true,
    mintToken: () => ({ token: "NewTokenNewTokenNewToken_-456", hash: "b".repeat(64) }),
    renew: async (current, next) => {
      calls.renew.push([current, next]);
      return { id: ID, code: "ok" };
    },
    addressFor: async () => INVITED,
    send: async (to, locale, link) => {
      calls.send.push([to, locale, link]);
      return { status: "sent" };
    },
    mark: async (id, outcome) => {
      calls.mark.push([id, outcome]);
    },
    recordAttempt: async () => {
      calls.attempts += 1;
    },
    ...over,
  };
  return { deps, calls };
}

describe("P3.1 renewal — the app half", () => {
  it("renews by the CURRENT token's hash and mails the new link to the STORED address only", async () => {
    const { deps, calls } = fakeDeps();
    const out = await renewExpiredReferral({ token: OLD_TOKEN, locale: "lt" }, deps);
    expect(out).toBe("sent");
    expect(calls.renew).toEqual([[sha256Hex(OLD_TOKEN), "b".repeat(64)]]);
    expect(calls.send).toHaveLength(1);
    expect(calls.send[0][0]).toBe(INVITED);
    expect(calls.send[0][2]).toContain("/lt/invite/NewTokenNewTokenNewToken_-456");
    expect(calls.send[0][2]).not.toContain(OLD_TOKEN);
    expect(calls.mark).toEqual([[ID, "sent"]]);
    expect(calls.attempts).toBe(1);
  });

  it("the input carries no address: the function takes only token + locale", async () => {
    const { deps, calls } = fakeDeps();
    await renewExpiredReferral(
      { token: OLD_TOKEN, locale: "en", email: "attacker@evil.test" } as never,
      deps,
    );
    expect(calls.send[0][0]).toBe(INVITED);
  });

  it("a database refusal (24 h, 3 per row, has account, live link…) mails nothing", async () => {
    for (const code of ["too_soon", "resend_limit", "has_account", "address_already_sent", "not_expired", "not_found"]) {
      const { deps, calls } = fakeDeps({ renew: async () => ({ id: null, code }) });
      expect(await renewExpiredReferral({ token: OLD_TOKEN, locale: "en" }, deps)).toBe("refused");
      expect(calls.send).toHaveLength(0);
      expect(calls.mark).toHaveLength(0);
    }
  });

  it("no provider → no rotation (the old link is not killed for nothing)", async () => {
    const { deps, calls } = fakeDeps({ emailConfigured: () => false });
    expect(await renewExpiredReferral({ token: OLD_TOKEN, locale: "en" }, deps)).toBe("unavailable");
    expect(calls.renew).toHaveLength(0);
  });

  it("a malformed token never reaches the database", async () => {
    const { deps, calls } = fakeDeps();
    expect(await renewExpiredReferral({ token: "../x", locale: "en" }, deps)).toBe("invalid");
    expect(calls.renew).toHaveLength(0);
  });

  it("a send exception is a delivery failure and the reservation is released", async () => {
    const { deps, calls } = fakeDeps({
      send: async () => {
        throw new Error("smtp down");
      },
    });
    expect(await renewExpiredReferral({ token: OLD_TOKEN, locale: "en" }, deps)).toBe("delivery_failed");
    expect(calls.mark).toEqual([[ID, "delivery_failed"]]);
  });

  it("an unreadable address after rotation mails nothing and releases the reservation", async () => {
    const { deps, calls } = fakeDeps({ addressFor: async () => null });
    expect(await renewExpiredReferral({ token: OLD_TOKEN, locale: "en" }, deps)).toBe("delivery_failed");
    expect(calls.send).toHaveLength(0);
    expect(calls.mark).toEqual([[ID, "delivery_failed"]]);
  });
});

describe("P3.1 renewal — the page action answers the same for every outcome", () => {
  beforeEach(() => {
    redirectMock.mockClear();
    emitMock.mockClear();
  });

  it("renewed, refused or thrown: one notice, no outcome in the URL", async () => {
    vi.resetModules();
    const outcomes: Array<() => Promise<string>> = [
      async () => "sent",
      async () => "refused",
      async () => {
        throw new Error("boom");
      },
    ];
    const urls: string[] = [];
    for (const impl of outcomes) {
      vi.doMock("@/lib/invitations/expired-referral-renewal", () => ({
        renewExpiredReferral: impl,
        renewalDeps: () => ({}),
      }));
      const { renewInviteFormAction } = await import("./invite-page-actions");
      const fd = new FormData();
      fd.set("token", OLD_TOKEN);
      fd.set("locale", "lt");
      fd.set("email", "attacker@evil.test");
      try {
        await renewInviteFormAction(fd);
      } catch (e) {
        urls.push(String((e as Error).message).replace("REDIRECT:", ""));
      }
      vi.resetModules();
    }
    expect(new Set(urls)).toEqual(new Set([`/lt/invite/${OLD_TOKEN}?notice=renew_requested`]));
  });
});

describe("P3 — the database half (migration 20261201061500)", () => {
  const resend = fnBody(MIGRATION, "resend_invitation_v1");
  const partner = resend.slice(0, resend.indexOf("INVITER / ORGANIZATION PATH"));
  const reserve = fnBody(MIGRATION, "reserve_external_referral_send_v1");
  const reissue = fnBody(MIGRATION, "reissue_external_referral_v1");

  it("the renewal path is service_role only and finds the row by the CURRENT token", () => {
    expect(partner).toMatch(/coalesce\(auth\.role\(\), ''\) <> 'service_role'/);
    expect(partner).toMatch(/where token_hash = p_current_token_hash for update/);
    expect(partner).toMatch(/p_new_token_hash = p_current_token_hash then\s+return 'invalid_token_hash'/);
  });

  it("only an EXPIRED, unaccepted partner row (no inviter, no organization) is renewable", () => {
    expect(partner).toMatch(/v_row\.inviter_profile_id is not null/);
    expect(partner).toMatch(/v_row\.organization_id is not null/);
    expect(partner).toMatch(/v_row\.accepted_at is not null/);
    expect(partner).toMatch(/v_row\.expires_at > now\(\) then\s+return 'not_expired'/);
  });

  it("the address is fixed: no address parameter, the mail target stays invited_email", () => {
    expect(MIGRATION).toMatch(/p_current_token_hash text default null\s*\)/);
    expect(partner).not.toMatch(/set\s+invited_email|invited_email\s*=/);
  });

  it("at most once per 24 h and at most 3 per row (the existing resend_count)", () => {
    expect(partner).toMatch(/coalesce\(v_row\.resend_count, 0\) >= 3 then\s+return 'resend_limit'/);
    expect(partner).toMatch(/last_sent_at > now\(\) - interval '24 hours'/);
    expect(partner).toMatch(/a\.action = 'resend_invitation_v1'[\s\S]*a\.created_at > now\(\) - interval '24 hours'[\s\S]*return 'too_soon'/);
  });

  it("the old token dies: the stored hash is replaced, the row reserved, no automatic retry", () => {
    expect(partner).toMatch(/set token_hash\s+= p_new_token_hash/);
    expect(partner).toMatch(/delivery_reserved_at\s+= now\(\)/);
    expect(partner).toMatch(/next_delivery_retry_at = null/);
    expect(partner).toMatch(/resend_count\s+= coalesce\(resend_count, 0\) \+ 1/);
  });

  it("an existing account and a live mailed link for the address are refused", () => {
    expect(partner).toMatch(/from auth\.users u where lower\(u\.email\) = v_email\) then\s+return 'has_account'/);
    expect(partner).toMatch(/return 'address_already_sent'/);
    expect(partner).toMatch(/return 'address_reserved'/);
  });

  it("the inviter / organization path is the 20261021094000 body, unchanged", () => {
    const authed = resend.slice(resend.indexOf("INVITER / ORGANIZATION PATH"));
    const original = fnBody(
      read("supabase/migrations/20261021094000_invitations_follow_org_authority_v1.sql"),
      "resend_invitation_v1",
    );
    const tail = original.slice(original.indexOf("  if uid is null then"));
    expect(authed).toContain(tail.trim().replace(/\s*end\s*$/, ""));
  });

  it("P3.2: a new referral is mailed when every earlier mailed row expired unaccepted", () => {
    for (const body of [reserve, reissue]) {
      expect(body).toMatch(
        /o\.delivery_status = 'sent'\s+and not \(o\.accepted_at is null\s+and o\.status in \('pending', 'expired'\)\s+and o\.expires_at is not null\s+and o\.expires_at <= now\(\)\)\) then\s+return 'address_already_sent'/,
      );
    }
  });

  it("P3.3: intake mails nobody who already has an account", () => {
    expect(reserve).toMatch(/from auth\.users u\s+where lower\(u\.email\) = v_email\) then\s+return 'has_account'/);
    // the reservation is written only after every refusal
    expect(reserve.indexOf("return 'has_account'")).toBeLessThan(reserve.indexOf("set delivery_reserved_at = now()"));
  });

  it("P3.4: historical rows are untouched — no row write outside the functions, nothing mails", () => {
    const outside = MIGRATION.replace(/\$\$[\s\S]*?\$\$/g, "");
    expect(outside).not.toMatch(/\bupdate\s+public\.invitations\b|\binsert\s+into\b|\bdelete\s+from\b/i);
    // the automatic paths still never touch an expired row
    expect(reissue).toMatch(/v_row\.expires_at <= now\(\) then\s+return 'expired'/);
  });

  it("grants: service_role gains resend; anon never; reserve/reissue stay service_role only", () => {
    expect(MIGRATION).toMatch(/grant execute on function public\.resend_invitation_v1\(uuid, text, text\) to authenticated;/);
    expect(MIGRATION).toMatch(/grant execute on function public\.resend_invitation_v1\(uuid, text, text\) to service_role;/);
    expect(MIGRATION).not.toMatch(/to anon\b/);
    expect(MIGRATION).toMatch(/revoke all on function public\.reserve_external_referral_send_v1\(uuid\)\s+from public, anon, authenticated;/);
    expect(MIGRATION).toMatch(/revoke all on function public\.reissue_external_referral_v1\(uuid, text\)\s+from public, anon, authenticated;/);
  });

  it("composes with PR #3885: none of its functions are redefined here", () => {
    for (const fn of [
      "mark_external_referral_delivery_v1",
      "invitation_delivery_retry_candidates_v2",
      "external_referral_reprocess_candidates_v5",
      "confirm_my_email_v1",
    ]) {
      expect(MIGRATION).not.toContain(`function public.${fn}(`);
    }
  });

  it("the rollback restores the two-argument resend and the earlier reserve/reissue bodies", () => {
    expect(ROLLBACK).toMatch(/drop function if exists public\.resend_invitation_v1\(uuid, text, text\);/);
    expect(ROLLBACK).toMatch(/create or replace function public\.resend_invitation_v1\(p_invitation_id uuid, p_new_token_hash text\)/);
    expect(ROLLBACK).toMatch(/grant execute on function public\.resend_invitation_v1\(uuid, text\) to authenticated;/);
    const orig = read("supabase/migrations/20261028070000_referral_send_address_guard_v1.sql");
    for (const fn of ["reserve_external_referral_send_v1", "reissue_external_referral_v1"]) {
      expect(fnBody(ROLLBACK, fn)).toBe(fnBody(orig, fn));
    }
  });
});

describe("P6.1 — opened (render) and started (human press) are separate", () => {
  beforeEach(() => {
    redirectMock.mockClear();
    emitMock.mockClear();
  });

  it("the press records invitation_started and keeps the invitation in next", async () => {
    vi.resetModules();
    const { startInviteFormAction } = await import("./invite-page-actions");
    const { FUNNEL_EVENTS } = await import("@/lib/telemetry/funnel-events");
    for (const door of ["signup", "login"] as const) {
      emitMock.mockClear();
      const fd = new FormData();
      fd.set("token", "abc123_-");
      fd.set("locale", "en");
      fd.set("door", door);
      let url = "";
      try {
        await startInviteFormAction(fd);
      } catch (e) {
        url = String((e as Error).message).replace("REDIRECT:", "");
      }
      expect(url).toBe(`/en/auth/${door}?next=${encodeURIComponent("/en/invite/abc123_-")}`);
      expect(emitMock).toHaveBeenCalledTimes(1);
      const [event, opts] = emitMock.mock.calls[0] as [string, { metadata: Record<string, unknown> }];
      expect(event).toBe(FUNNEL_EVENTS.invitationStarted);
      expect(event).not.toBe(FUNNEL_EVENTS.invitationOpened);
      expect(opts.metadata).toEqual({ surface: "invite_page", step: door, success: true });
      expect(JSON.stringify(opts)).not.toContain("abc123");
    }
  });

  it("a scanner's render records only opened: the read path never emits started", () => {
    const preview = read("apps/web/lib/invitations/public-preview.ts");
    expect(preview).toMatch(/FUNNEL_EVENTS\.invitationOpened/);
    expect(preview).not.toMatch(/invitationStarted/);
    const page = read("apps/web/app/[locale]/invite/[token]/page.tsx");
    // started is a POST (form action), never a GET link a scanner follows
    expect(page).toMatch(/<form action=\{startInviteFormAction\}/);
    expect(page).not.toMatch(/href=\{`\/auth\/signup\?next=/);
    expect(page).not.toMatch(/invitationStarted/);
  });

  it("the admin funnel shows both stages", async () => {
    const { FUNNEL_STAGES } = await import("@/lib/admin/conversion-funnel");
    const keys = FUNNEL_STAGES.map((s) => s.key as string);
    expect(keys).toContain("invitation_opened");
    expect(keys).toContain("invitation_started");
  });

  it("the expired partner page offers the renewal; the result page reads nothing", () => {
    const page = read("apps/web/app/[locale]/invite/[token]/page.tsx");
    expect(page).toMatch(/p\.status === "expired" &&\s+Boolean\(p\.externalSourceSlug\) &&\s+!p\.inviterName &&\s+!p\.organizationName/);
    expect(page).toMatch(/<form action=\{renewInviteFormAction\}>/);
    const branch = page.slice(page.indexOf('notice === "renew_requested"'), page.indexOf("readPublicInvitationPreview(token)"));
    expect(branch).toMatch(/renewRequested/);
    expect(branch).not.toMatch(/rpc\(|readPublicInvitationPreview/);
  });
});
