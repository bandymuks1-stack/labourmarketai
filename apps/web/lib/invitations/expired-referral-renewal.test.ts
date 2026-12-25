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
const afterQueue = vi.hoisted(() => [] as Array<() => Promise<void>>);
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => afterQueue.push(fn) }));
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
    release: [] as Array<[string, string, string]>,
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
    release: async (id, hash, original) => {
      calls.release.push([id, hash, original]);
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

  it("M1: a failed or thrown send releases the row (keyed by the NEW token) and records the attempt", async () => {
    for (const send of [
      async () => {
        throw new Error("smtp down");
      },
      async () => ({ status: "failed" as const, reason: "smtp_4xx" }),
    ]) {
      const { deps, calls } = fakeDeps({ send });
      expect(await renewExpiredReferral({ token: OLD_TOKEN, locale: "en" }, deps)).toBe("delivery_failed");
      expect(calls.release).toEqual([[ID, "b".repeat(64), sha256Hex(OLD_TOKEN)]]);
      expect(calls.mark).toHaveLength(0);
      expect(calls.attempts).toBe(1);
    }
  });

  it("M1: an unreadable address after rotation mails nothing and releases the row", async () => {
    const recorded: Array<[string, unknown]> = [];
    const { deps, calls } = fakeDeps({
      addressFor: async () => null,
      recordAttempt: async (id, result) => {
        recorded.push([id, result]);
      },
    });
    expect(await renewExpiredReferral({ token: OLD_TOKEN, locale: "en" }, deps)).toBe("delivery_failed");
    expect(calls.send).toHaveLength(0);
    expect(calls.release).toEqual([[ID, "b".repeat(64), sha256Hex(OLD_TOKEN)]]);
    // P3-1: the failed attempt goes through the existing record path; nothing
    // left, so the classifier files it TEMPORARY (retryable)
    expect(recorded).toEqual([[ID, { status: "failed", reason: "address_unreadable" }]]);
  });

  it("a delivered renewal is never released", async () => {
    const { deps, calls } = fakeDeps();
    await renewExpiredReferral({ token: OLD_TOKEN, locale: "en" }, deps);
    expect(calls.release).toHaveLength(0);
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
      afterQueue.length = 0;
      try {
        await renewInviteFormAction(fd);
      } catch (e) {
        urls.push(String((e as Error).message).replace("REDIRECT:", ""));
      }
      // The renewal is queued for after the response, never awaited before it.
      expect(afterQueue).toHaveLength(1);
      await afterQueue[0]!();
      vi.resetModules();
    }
    expect(new Set(urls)).toEqual(new Set([`/lt/invite/${OLD_TOKEN}?notice=renew_requested`]));
    // Three cold imports of the page-action module graph (resetModules between
    // them): ~4.5 s locally already before 2026-12-04, at the 5 s default.
  }, 20_000);

  it("the response does not wait for the renewal (no timing signal)", async () => {
    vi.resetModules();
    let started = false;
    vi.doMock("@/lib/invitations/expired-referral-renewal", () => ({
      renewExpiredReferral: async () => {
        started = true;
        return "sent";
      },
      renewalDeps: () => ({}),
    }));
    const { renewInviteFormAction } = await import("./invite-page-actions");
    const fd = new FormData();
    fd.set("token", OLD_TOKEN);
    fd.set("locale", "lt");
    afterQueue.length = 0;
    await expect(renewInviteFormAction(fd)).rejects.toThrow("REDIRECT:");
    expect(started).toBe(false);
    await afterQueue[0]!();
    expect(started).toBe(true);
    vi.resetModules();
  });
});

describe("P3 — the database half (migration 20261201061500)", () => {
  const resend = fnBody(MIGRATION, "resend_invitation_v1");
  const partner = resend.slice(0, resend.indexOf("INVITER / ORGANIZATION PATH"));
  const release = partner.slice(partner.indexOf("if p_invitation_id is not null then"), partner.indexOf("return 'released'"));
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

  it("M1: renewal failed -> reservation released, delivery failed, row stays pending and unexpired", () => {
    expect(release).toMatch(/set delivery_reserved_at = null,\s+delivery_status\s+= 'delivery_failed'\s+where/);
    // owner 2026-12-01: a failed send never leaves the person unable to
    // register — the row keeps the renewal's 30-day expiry and its status
    expect(release).not.toMatch(/expires_at\s+= now\(\)/);
    expect(release).not.toMatch(/\bstatus\s*=\s*'expired'/);
    expect(release).toMatch(/and i\.status = 'pending'\s+and i\.expires_at > now\(\)/);
    expect(release).toMatch(/i\.id = p_invitation_id\s+and i\.token_hash = p_current_token_hash/);
    expect(release).toMatch(/a\.payload ->> 'path' = 'partner_renewal'[\s\S]*?and a\.created_at > now\(\) - interval '1 hour'/);
    expect(release).toMatch(/i\.delivery_status <> 'sent'/);
    // the release path sits behind the same service_role check
    expect(partner.indexOf("'service_role'")).toBeLessThan(partner.indexOf("if p_invitation_id is not null then"));
    // the renewal's own audit row keeps counting for the 24 h rule
    expect(partner).toMatch(/a\.action = 'resend_invitation_v1'[\s\S]*a\.created_at > now\(\) - interval '24 hours'/);
  });

  it("owner B: a failed renewal releases the row but never restores the old link", () => {
    // the renewal records the hash of the link the person holds
    expect(partner).toMatch(/'previous_token_hash', p_current_token_hash/);
    // that hash is only the proof; the release writes no token (the new one,
    // which nobody holds, stays), found by id AND the new hash
    expect(release).not.toMatch(/set token_hash|token_hash\s+= p_new_token_hash/);
    expect(release).toMatch(/a\.payload ->> 'result' = 'token_rotated'\s+and a\.payload ->> 'previous_token_hash' = p_new_token_hash/);
    expect(release).toMatch(/i\.id = p_invitation_id\s+and i\.token_hash = p_current_token_hash/);
    // the renewal path itself never takes a row id (the page cannot pick a row)
    const renewal = partner.slice(partner.indexOf("return 'released'"));
    expect(renewal).toMatch(/where token_hash = p_current_token_hash for update/);
    expect(renewal).not.toMatch(/p_invitation_id/);
  });

  it("owner 2026-12-01: after a failed renewal mail the EXISTING retry and registration still reach the row", () => {
    // The released row (partner, pending, delivery_failed, unexpired, not
    // reserved) meets every row condition of the existing retry candidates;
    // a TEMPORARY failure with a retry time (recorded by the app) and the
    // existing exclusions (opened, bounced, account, live sibling) decide.
    for (const fn of ["invitation_delivery_retry_candidates_v1", "invitation_delivery_retry_candidates_v2"]) {
      const body = fnBody(MIGRATION, fn);
      expect(body, fn).toMatch(/i\.status = 'pending'/);
      expect(body, fn).toMatch(/i\.delivery_status = 'delivery_failed'/);
      expect(body, fn).toMatch(/i\.delivery_failure_class = 'TEMPORARY'/);
      expect(body, fn).toMatch(/i\.delivery_reserved_at is null/);
      expect(body, fn).toMatch(/\(i\.expires_at is null or i\.expires_at > now\(\)\)/);
    }
    // the app records the failed renewal mail WITH a retry time (path resend)
    const app = read("apps/web/lib/invitations/expired-referral-renewal.ts");
    const wiring = app.slice(app.indexOf("recordAttempt: async"));
    expect(wiring).toMatch(/path: "resend",[\s\S]*?autoRetry: true/);
    expect(wiring).not.toMatch(/autoRetry: false/);
    // registering with the invited address accepts a pending, unexpired
    // join_platform row without a link (the existing addressed door)
    const list = read("supabase/migrations/20261027231000_list_invitations_for_me_source_slug_v1.sql");
    expect(list).toMatch(/i\.status = 'pending'\s+and i\.expires_at > now\(\)/);
  });

  it("owner B holds after the change: the failed release never brings the old hash back", () => {
    expect(release).not.toMatch(/set token_hash|token_hash\s*=\s*p_new_token_hash\s*,/);
    expect(MIGRATION).toMatch(/It is never put back on the row\./);
    expect(MIGRATION).not.toMatch(/what a failed renewal restores/);
  });

  it("Codex P2: the app hands the release the original hash of the link the person holds", async () => {
    const { deps, calls } = fakeDeps({ send: async () => ({ status: "failed" as const, reason: "x" }) });
    await renewExpiredReferral({ token: OLD_TOKEN, locale: "en" }, deps);
    const [id, current, restored] = calls.release[0]!;
    expect(id).toBe(ID);
    expect(current).toBe("b".repeat(64));
    expect(restored).toBe(sha256Hex(OLD_TOKEN));
    expect(restored).toBe(calls.renew[0]![0]);
  });

  it("L2: the renewal's sibling check is the reserve predicate, excluding the row itself", () => {
    const tail = partner.slice(partner.indexOf("return 'address_reserved'"));
    expect(tail).toMatch(/o\.id <> v_row\.id[\s\S]*o\.delivery_status = 'sent'\s+and not \(o\.accepted_at is null\s+and o\.status in \('pending', 'expired'\)\s+and o\.expires_at is not null\s+and o\.expires_at <= now\(\)\)\) then\s+update public\.invitations set token_hash = p_new_token_hash where id = v_row\.id;[\s\S]{0,260}?return 'address_already_sent'/);
  });

  it("L3: retry candidates v1 and v2 let an expired unaccepted mailed sibling stop blocking", () => {
    for (const fn of ["invitation_delivery_retry_candidates_v1", "invitation_delivery_retry_candidates_v2"]) {
      const body = fnBody(MIGRATION, fn);
      expect(body, fn).toMatch(/and \(o\.delivery_reserved_at is not null\s+or \(o\.delivery_status = 'sent'\s+and not \(o\.accepted_at is null\s+and o\.status in \('pending', 'expired'\)\s+and o\.expires_at is not null\s+and o\.expires_at <= now\(\)\)\)\)\)/);
      // the row itself must still be live: expired rows are never retried
      expect(body, fn).toMatch(/and \(i\.expires_at is null or i\.expires_at > now\(\)\)/);
    }
    // v1 is the 20261113190000 body with ONLY the sibling predicate changed
    // and the account exclusion removed (owner B, review round 3)
    const orig = fnBody(read("supabase/migrations/20261113190000_invitation_delivery_attempts_v1.sql"), "invitation_delivery_retry_candidates_v1");
    const before = "                        and (o.delivery_status = 'sent' or o.delivery_reserved_at is not null))";
    const account =
      "     and not exists (select 1 from auth.users u\n" +
      "                      where lower(u.email) = lower(trim(i.invited_email)))\n";
    const mine = fnBody(MIGRATION, "invitation_delivery_retry_candidates_v1");
    expect(orig).toContain(before);
    expect(orig).toContain(account);
    expect(mine.replace(/\n\s+and \(o\.delivery_reserved_at is not null[\s\S]*?<= now\(\)\)\)\)\)/, "\n" + before)).toBe(
      orig.replace(account, ""),
    );
  });

  it("(b) every reserve refusal is recorded internally with its reason", () => {
    expect(reserve).toMatch(/insert into public\.audit_logs[\s\S]*'reserve_external_referral_send_v1'[\s\S]*'reason', v_reason/);
    for (const r of ["already_sent", "address_already_sent", "address_reserved"]) {
      expect(reserve).toContain("v_reason := '" + r + "'");
    }
  });

  it("a live mailed link or a send in progress for the address is refused; an account is not", () => {
    expect(partner).toMatch(/return 'address_already_sent'/);
    expect(partner).toMatch(/return 'address_reserved'/);
    expect(partner).not.toMatch(/has_account/);
  });

  it("owner B (review P1 / P2-1): nothing the partner can observe depends on an account", () => {
    // intake: no account check in reserve, so 201 delivery sent / not_sent says nothing about one
    expect(reserve).not.toMatch(/auth\.users/);
    expect(reserve).not.toMatch(/has_account/);
    // renewal: no account check, so an account holder is rotated and mailed
    // like anyone else and the row's raw status (the 200 replay) is the same
    expect(partner).not.toMatch(/auth\.users/);
    // the one remaining refusal that retires the link is account-independent
    const head = partner.slice(0, partner.indexOf("return 'address_already_sent'"));
    const branch = head.slice(head.lastIndexOf(" then\n"));
    expect(branch).toMatch(/update public\.invitations set token_hash = p_new_token_hash where id = v_row\.id;/);
    expect(branch).toContain("'link_retired'");
    expect(branch).not.toMatch(/expires_at|status\s*=|resend_count|delivery_reserved_at/);
    // a retirement is never restorable through the renewal-failed path
    expect(release).toContain("'token_rotated'");
    expect(release).not.toContain("link_retired");
  });

  it("owner B (review round 3): the automatic paths treat an account holder like anyone else", () => {
    // reissue (retry + owner reprocess) no longer refuses an account holder
    expect(reissue).not.toMatch(/auth\.users|has_account/);
    // neither retry candidate read excludes one
    for (const fn of ["invitation_delivery_retry_candidates_v1", "invitation_delivery_retry_candidates_v2"]) {
      expect(fnBody(MIGRATION, fn), fn).not.toMatch(/auth\.users/);
    }
    // no function this migration creates reads auth.users at all
    expect(MIGRATION.replace(/^\s*--.*$/gm, "")).not.toMatch(/auth\.users/);
    // the reprocess planner and its run no longer act on an account
    const planner = read("apps/web/lib/invitations/external-referral-reprocess.ts");
    const run = read("apps/web/lib/invitations/external-referral-reprocess-run.ts");
    expect(planner).not.toMatch(/has_account|existingAccountEmails/);
    expect(run).not.toMatch(/r\.has_account|existingAccountEmails/);
    // the rollback restores the earlier bodies, account checks included
    expect(ROLLBACK).toMatch(/return 'has_account'/);
    expect((ROLLBACK.match(/not exists \(select 1 from auth\.users u/g) ?? []).length).toBe(2);
  });

  it("optional P3: the rotation keeps the old link's open marker in its audit row", () => {
    expect(partner).toMatch(/'previous_first_opened_at', v_row\.first_opened_at/);
  });

  it("P2-2: a rotation starts the new link's counters afresh; resend_count stays shared", () => {
    const rotate = partner.slice(partner.indexOf("expires_at             = now() + interval '30 days'"), partner.lastIndexOf("'token_rotated'"));
    expect(rotate).toMatch(/first_opened_at\s+= null/);
    expect(rotate).toMatch(/delivery_attempts\s+= 0/);
    expect(rotate).toMatch(/resend_count\s+= coalesce\(resend_count, 0\) \+ 1/);
  });

  it("P3-4: a permanent failure or a dead letter is not renewed, before any address check", () => {
    expect(partner).toMatch(/v_row\.delivery_failure_class = 'PERMANENT'\s+or v_row\.delivery_dead_lettered_at is not null then\s+return 'undeliverable'/);
    expect(partner.indexOf("return 'undeliverable'")).toBeLessThan(partner.indexOf("return 'address_reserved'"));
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
        /o\.delivery_status = 'sent'\s+and not \(o\.accepted_at is null\s+and o\.status in \('pending', 'expired'\)\s+and o\.expires_at is not null\s+and o\.expires_at <= now\(\)\)\) then\s+(return|v_reason :=) 'address_already_sent'/,
      );
    }
  });

  it("P3.3: the reservation follows every refusal", () => {
    // the reservation is written only after every refusal
    expect(reserve.indexOf("return v_reason")).toBeLessThan(reserve.indexOf("set delivery_reserved_at = now()"));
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

  it("apply order is enforced: migration and rollback refuse before #3885; every DO block is $$-quoted", () => {
    for (const sql of [MIGRATION, ROLLBACK]) {
      expect(sql).toContain("to_regprocedure('public.external_referral_reprocess_candidates_v5()') is null");
      expect(sql, "a DO block opens with a lone $").not.toMatch(/^do \$(?!\$)/m);
      expect(sql, "a DO block closes with a lone $").not.toMatch(/^end \$(?!\$);/m);
    }
  });

  it("a hard-bounced address is never renewed", () => {
    expect(MIGRATION).toMatch(/if v_row\.delivery_bounced_at is not null then\s+return 'bounced';/);
  });

  it("composes with PR #3885: only candidates_v2 is carried forward (applied after #3885), nothing else of it", () => {
    for (const fn of [
      "mark_external_referral_delivery_v1",
      "external_referral_reprocess_candidates_v5",
      "confirm_my_email_v1",
    ]) {
      expect(MIGRATION).not.toContain(`function public.${fn}(`);
    }
    expect(MIGRATION).toMatch(/APPLY ORDER: AFTER PR #3885/);
    // v2 keeps #3885's columns, so its caller (delivery-retry-run) reads it unchanged
    expect(fnBody(MIGRATION, "invitation_delivery_retry_candidates_v2")).toMatch(
      /i\.external_source_slug, i\.external_reference, i\.token_hash/,
    );
    expect(ROLLBACK).toContain("create or replace function public.invitation_delivery_retry_candidates_v2()");
    expect(ROLLBACK).toContain("create or replace function public.invitation_delivery_retry_candidates_v1()");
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

  it("M2: the expired partner page and the result page show Sign in for every visitor", () => {
    const page = read("apps/web/app/[locale]/invite/[token]/page.tsx");
    // Before renewal the sign-in comes back to THIS link (review P1).
    expect(page).toMatch(/<Link\s+href=\{signInHref\}\s+className="[^"]*"\s+data-testid="invite-closed-signin"/);
    // Shown on no condition (FN-1.12, 2026-12-10): every closed link, not only a renewable one.
    expect(page).not.toMatch(/(\?|&&) \(\s+<Link\s+href=\{signInHref\}/);
    // After renewal THIS token is retired (review round 13): the result page's
    // sign-in goes to the Network list, never back to the dead token.
    const branch = page.slice(page.indexOf('notice === "renew_requested"'), page.indexOf("readPublicInvitationPreview(token)"));
    expect(branch).toMatch(/href=\{renewedSignInHref\}[\s\S]*data-testid="invite-renew-signin"/);
    expect(branch).not.toMatch(/href=\{signInHref\}/);
    expect(page).toMatch(
      /const renewedSignInHref = `\/auth\/login\?next=\$\{encodeURIComponent\(`\/\$\{locale\}\/dashboard\/network\?\$\{AFTER_RENEWAL_QUERY\}`\)\}`;/,
    );
    const renewed = page.slice(page.indexOf("const renewedSignInHref"), page.indexOf("const shell"));
    expect(renewed).not.toMatch(/token/);
  });

  it("the expired partner page offers the renewal; the result page reads nothing", () => {
    const page = read("apps/web/app/[locale]/invite/[token]/page.tsx");
    expect(page).toMatch(/p\.status === "expired" &&\s+Boolean\(p\.externalSourceSlug\) &&\s+!p\.inviterName &&\s+!p\.organizationName/);
    expect(page).toMatch(/<form action=\{renewInviteFormAction\}>/);
    const branch = page.slice(page.indexOf('notice === "renew_requested"'), page.indexOf("readPublicInvitationPreview(token)"));
    expect(branch).toMatch(/renewRequested/);
    expect(branch).not.toMatch(/rpc\(|readPublicInvitationPreview/);
  });

  it("FN-1.12: every closed or unknown link offers sign-in beside a new account (no second account for a returning person)", () => {
    const page = read("apps/web/app/[locale]/invite/[token]/page.tsx");
    const anon = page.slice(page.indexOf('pub.kind === "not_found"'), page.indexOf("readClaimInvitationPreview(token)"));
    expect(anon).toMatch(/href=\{signInHref\}\s+className="[^"]*"\s+data-testid="invite-invalid-signin"[\s\S]*data-testid="invite-selfstart"/);
    // On a closed link the sign-in depends on no condition; only the new account does.
    expect(anon).toMatch(/data-testid="invite-closed-signin"\s*>\s*\{t\("signIn"\)\}\s*<\/Link>\s*\{!renewable && \(/);
  });

  it("FN-1.12 D2: a signed-in person on a lapsed, not revivable referral gets the SAME renewal", () => {
    const page = read("apps/web/app/[locale]/invite/[token]/page.tsx");
    // The renewal result page for a signed-in person (after the visitor
    // branch) reads nothing and points to the Network list: the token was
    // retired, and the marker accepts nothing.
    const start = page.lastIndexOf('notice === "renew_requested"');
    expect(start).toBeGreaterThan(page.indexOf("readPublicInvitationPreview(token)"));
    const result = page.slice(start, page.indexOf("readClaimInvitationPreview(token)"));
    expect(result).toMatch(/renewRequested/);
    expect(result).toMatch(/href=\{`\/dashboard\/network\?\$\{AFTER_RENEWAL_QUERY\}`\}[\s\S]*data-testid="invite-renew-network"/);
    expect(result).not.toMatch(/rpc\(|readPublicInvitationPreview|signInHref/);
    // Offered only for my own lapsed partner referral the database does not revive.
    expect(page).toMatch(
      /const renewableSignedIn =\s+lapsed &&\s+!revivable &&\s+Boolean\(preview\.external_source_slug\) &&\s+!preview\.inviter_name &&\s+!preview\.organization_name &&\s+addressedToMe;/,
    );
    // Never to a signed-in person who is not the invitee (review P3).
    expect(page).toMatch(
      /const addressedToMe = invitedAddress\.length > 0 && invitedAddress === signedInAddress;/,
    );
    // The existing action, never a parallel mechanism; the dashboard link stays.
    const closedBranch = page.slice(page.indexOf(") : closed ? ("), page.indexOf(") : answeredByPartner ? ("));
    expect(closedBranch).toMatch(
      /\{renewableSignedIn && \(\s+<form action=\{renewInviteFormAction\}>[\s\S]*name="token" value=\{token\}[\s\S]*data-testid="invite-renew-signed-in"[\s\S]*\{t\("renewLink"\)\}/,
    );
    expect(closedBranch).toMatch(/data-testid="invite-closed-dashboard"/);
    // Exactly two renewal forms: the visitor's and the signed-in person's.
    expect(page.match(/<form action=\{renewInviteFormAction\}>/g)?.length).toBe(2);
  });

  it("FN-1.12 D2: the signed-in renewal words exist wherever the invite page is localised", () => {
    for (const locale of ["da", "de", "en", "lt", "nl", "pl", "ru", "sv", "uk"]) {
      const messages = JSON.parse(read(`apps/web/messages/${locale}.json`)) as {
        network: { invitePage: { renewLink?: string; renewSignedIn?: { hint?: string; toNetwork?: string } } };
      };
      const p = messages.network.invitePage;
      expect(p.renewLink, locale).toBeTruthy();
      expect(p.renewSignedIn?.hint, locale).toBeTruthy();
      expect(p.renewSignedIn?.toNetwork, locale).toBeTruthy();
      // the hint names the button the person presses, in their language
      expect(p.renewSignedIn?.hint, locale).toContain(p.renewLink as string);
    }
  });
});

describe("review P3-2: release / mark that do not land are logged (codes only)", () => {
  it("the wiring logs an error or an unexpected answer of mark and release", () => {
    const app = read("apps/web/lib/invitations/expired-referral-renewal.ts");
    const wiring = app.slice(app.indexOf("export function renewalDeps"));
    expect(wiring).toMatch(/logRenewalStep\("mark", invitationId, error, data, "ok"\)/);
    expect(wiring).toMatch(/logRenewalStep\("release", invitationId, error, data, "released"\)/);
    const log = app.slice(app.indexOf("function logRenewalStep"), app.indexOf("export function renewalDeps"));
    expect(log).not.toMatch(/email|token|address\b/i);
  });
});
