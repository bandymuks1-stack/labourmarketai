import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { restoredOnboardingDraft } from "@/lib/onboarding/first-run-intent";

import { pickAddressedJoinPlatform, tokenInvitationLapsed } from "./model";

/**
 * REGISTERED IN TIME (registration continuity, 2026-12-04).
 *
 * A partner referral is accepted when the invited person FINISHES onboarding.
 * Production: the invited people who signed in with Google and left onboarding
 * unfinished lost the referral the day its 30-day link lapsed — the list
 * hid it, the accept marked it 'expired', and onboarding asked the role
 * question again without the trades the partner had declared. These pins keep
 * the fix: the database rule (migration 20261204070000), the lapsed-token
 * fallback, and the one-partner-sent-twice pick.
 */
const ROOT = join(process.cwd(), "..", "..");
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20261204070000_invitation_registered_in_time_v1.sql"),
  "utf-8",
);
const ROLLBACK = readFileSync(
  join(ROOT, "supabase/rollbacks/20261204070000_invitation_registered_in_time_v1.down.sql"),
  "utf-8",
);
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf-8");

const row = (
  over: Partial<{ id: string; invitationType: string; externalSourceSlug: string | null; createdAt: string; expiresAt: string }> = {},
) => ({
  id: "inv-1",
  invitationType: "join_platform",
  externalSourceSlug: "nonstop" as string | null,
  createdAt: "2026-10-23T10:00:00Z",
  ...over,
});

describe("one partner, sent twice", () => {
  it("picks the newest row when every join_platform row names the same partner", () => {
    const picked = pickAddressedJoinPlatform([
      row({ id: "old", createdAt: "2026-10-23T10:00:00Z" }),
      row({ id: "new", createdAt: "2026-11-03T10:00:00Z" }),
    ]);
    expect(picked?.id).toBe("new");
  });

  it("a person-to-person row or a second partner is still ambiguous", () => {
    expect(pickAddressedJoinPlatform([row({ id: "a" }), row({ id: "b", externalSourceSlug: null })])).toBeNull();
    expect(pickAddressedJoinPlatform([row({ id: "a" }), row({ id: "b", externalSourceSlug: "other" })])).toBeNull();
    expect(
      pickAddressedJoinPlatform([row({ id: "a", externalSourceSlug: null }), row({ id: "b", externalSourceSlug: null })]),
    ).toBeNull();
  });
});

describe("live before revived (review P2)", () => {
  const now = Date.parse("2026-12-04T00:00:00Z");
  const LIVE = "2026-12-20T00:00:00Z";
  const LAPSED = "2026-11-20T00:00:00Z";

  it("a revived row of another partner never suppresses the one live referral", () => {
    const picked = pickAddressedJoinPlatform(
      [
        row({ id: "revived-a", externalSourceSlug: "nonstop", expiresAt: LAPSED, createdAt: "2026-10-01T00:00:00Z" }),
        row({ id: "live-b", externalSourceSlug: "other", expiresAt: LIVE, createdAt: "2026-11-25T00:00:00Z" }),
      ],
      now,
    );
    expect(picked?.id).toBe("live-b");
  });

  it("a live row wins even when the revived one is newer", () => {
    const picked = pickAddressedJoinPlatform(
      [
        row({ id: "live", expiresAt: LIVE, createdAt: "2026-10-01T00:00:00Z" }),
        row({ id: "revived-newer", expiresAt: LAPSED, createdAt: "2026-11-01T00:00:00Z" }),
      ],
      now,
    );
    expect(picked?.id).toBe("live");
  });

  it("with nothing live, the revived rows are judged by the same rule (one partner → newest)", () => {
    const picked = pickAddressedJoinPlatform(
      [
        row({ id: "r-old", expiresAt: LAPSED, createdAt: "2026-09-01T00:00:00Z" }),
        row({ id: "r-new", expiresAt: "2026-11-25T00:00:00Z", createdAt: "2026-10-26T00:00:00Z" }),
      ],
      now,
    );
    expect(picked?.id).toBe("r-new");
    expect(
      pickAddressedJoinPlatform(
        [row({ id: "a", expiresAt: LAPSED }), row({ id: "b", externalSourceSlug: "other", expiresAt: LAPSED })],
        now,
      ),
    ).toBeNull();
  });
});

describe("a saved onboarding draft (review P2)", () => {
  it("the invitation's worker context wins over a draft's employer-only roles", () => {
    const r = restoredOnboardingDraft({ step: 2, intents: ["hire"], professions: null }, { skipRoleStep: true });
    expect(r.intents).toBeNull();
    expect(r.step).toBeNull();
    // Without an invitation the draft's roles are restored as before.
    const free = restoredOnboardingDraft({ step: 2, intents: ["hire"], professions: null }, { skipRoleStep: false });
    expect(free.intents).toEqual(["hire"]);
    expect(free.step).toBe(2);
  });

  it("the draft's catalogue professions win over the landing default once saved, even when emptied", () => {
    expect(restoredOnboardingDraft({ step: 2, intents: ["work"], professions: ["welder"] }, { skipRoleStep: false }).professions).toEqual(["welder"]);
    expect(restoredOnboardingDraft({ step: 2, intents: ["work"], professions: [] }, { skipRoleStep: false }).professions).toEqual([]);
    // A draft saved before it carried professions keeps the landing default.
    expect(restoredOnboardingDraft({ step: 2, intents: ["work"], professions: null }, { skipRoleStep: false }).professions).toBeNull();
  });

  it("the wizard restores through that one rule", () => {
    const wizard = read("components/app/onboarding-wizard.tsx");
    expect(wizard).toMatch(/const restored = restoredOnboardingDraft\(draft, \{ skipRoleStep \}\);/);
    expect(wizard).not.toMatch(/current\.length > 0 \? current : draft\.professions/);
  });
});

describe("a lapsed link is not tried", () => {
  const now = Date.parse("2026-12-04T00:00:00Z");
  it("expired status or a past date is lapsed; a live or decided row is not", () => {
    expect(tokenInvitationLapsed({ status: "expired", expiresAt: null }, now)).toBe(true);
    expect(tokenInvitationLapsed({ status: "pending", expiresAt: "2026-11-22T10:00:00Z" }, now)).toBe(true);
    expect(tokenInvitationLapsed({ status: "pending", expiresAt: "2026-12-20T10:00:00Z" }, now)).toBe(false);
    expect(tokenInvitationLapsed({ status: "accepted", expiresAt: "2026-11-22T10:00:00Z" }, now)).toBe(false);
    expect(tokenInvitationLapsed({ status: "revoked", expiresAt: "2026-11-22T10:00:00Z" }, now)).toBe(false);
    expect(tokenInvitationLapsed({ status: "pending", expiresAt: null }, now)).toBe(false);
  });

  it("onboarding and completeOnboarding both resolve ONLY the link's own invitation", () => {
    const resolver = read("lib/onboarding/invited-worker-context.ts");
    expect(resolver).toMatch(
      /myDecision !== "accepted" && preview\.kind === "ok" && tokenInvitationLapsed\(preview\.preview\)\) \{\s*return resolveLapsedTokenInvitation\(record\?\.invitationId \?\? null, preview\.preview\);/,
    );
    const page = read("app/[locale]/onboarding/page.tsx");
    expect(page).toMatch(
      /myDecision !== "accepted" && preview\.kind === "ok" && tokenInvitationLapsed\(preview\.preview\)\) \{\s*inviteToken = null;\s*tokenLapsed = true;/,
    );
    expect(page).toMatch(/resolveInvitedWorkerContext\(tokenLapsed \? safeNext : null\)/);
    // The wizard never tries the lapsed token itself.
    expect(page).toMatch(/invitationToken=\{inviteToken\}/);
  });
});

describe("migration 20261204070000 — the registered-in-time rule", () => {
  const helper = MIGRATION.slice(
    MIGRATION.indexOf("create or replace function public.invitation_registered_in_time_v1"),
    MIGRATION.indexOf("revoke all on function public.invitation_registered_in_time_v1"),
  );

  it("only a partner join_platform referral, never accepted, revoked or declined", () => {
    expect(helper).toMatch(/i\.invitation_type = 'join_platform'/);
    expect(helper).toMatch(/i\.external_source_slug is not null/);
    expect(helper).toMatch(/i\.organization_id is null/);
    expect(helper).toMatch(/i\.status in \('pending', 'expired'\)/);
    expect(helper).toMatch(/i\.accepted_at is null/);
    expect(helper).toMatch(/i\.revoked_at is null/);
    expect(helper).toMatch(/i\.declined_at is null/);
  });

  it("only the VERIFIED addressee, registered while the link was live, not onboarded in time", () => {
    expect(helper).toMatch(/lower\(i\.invited_email\) = lower\(coalesce\(auth\.jwt\(\) ->> 'email', ''\)\)/);
    expect(helper).toMatch(/public\.session_email_verified_v1\(\)/);
    expect(helper).toMatch(/u\.created_at < i\.expires_at/);
    expect(helper).toMatch(/\(p\.onboarded_at is null or p\.onboarded_at >= i\.expires_at\)/);
    // Revival window: 90 days after the date, never forever.
    expect(helper).toMatch(/and now\(\) < i\.expires_at \+ interval '90 days'/);
  });

  it("onboarded_at is server-controlled: the account can neither set, change nor clear it", () => {
    const keep = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.profiles_onboarded_at_keep_v1"));
    expect(keep).toMatch(/if current_user in \('authenticated', 'anon'\) and not public\.is_admin\(\) then/);
    // The FIRST set (NULL -> a date, insert or update) is refused too, not only a change.
    expect(keep).toMatch(/if tg_op = 'INSERT' then\s+if new\.onboarded_at is not null then\s+raise exception/);
    expect(keep).toMatch(/elsif new\.onboarded_at is distinct from old\.onboarded_at then\s+raise exception 'onboarded_at is set by onboarding only' using errcode = '42501';/);
    expect(keep).not.toMatch(/old\.onboarded_at is not null/);
    expect(MIGRATION).toMatch(/create trigger trg_profiles_onboarded_at_keep\s+before insert or update of onboarded_at on public\.profiles/);
    expect(MIGRATION).not.toMatch(/profiles_onboarded_at_keep_v1\(\)\s*returns trigger\s*language plpgsql\s*security definer/i);
    expect(helper).toMatch(/join auth\.users u on u\.id = auth\.uid\(\)/);
  });

  it("a mailbox proof made only after the referral lapsed, on an older account, revives nothing", () => {
    expect(helper).toMatch(/u\.created_at > i\.created_at\s+or least\(/);
    expect(helper).toMatch(/select min\(v\.verified_at\)\s+from public\.email_verifications_v1 v/);
    expect(helper).toMatch(/ai\.provider in \('google', 'linkedin_oidc'\)/);
    expect(helper).toMatch(/\) < i\.expires_at\s+\)/);
  });

  it("only a personal referral, and never behind another accepted referral of the same partner", () => {
    expect(helper).toMatch(/and i\.max_uses = 1/);
    expect(helper).toMatch(/and s\.external_source_slug = i\.external_source_slug\)/);
    const list = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.list_invitations_for_me_v1"));
    expect(list).toMatch(/'same_source_accepted', \(i\.external_source_slug is not null and exists \(/);
  });

  it("anon and public get nothing; the re-created functions keep authenticated only", () => {
    expect(MIGRATION).toMatch(/revoke all on function public\.invitation_registered_in_time_v1\(uuid\) from public, anon;/);
    expect(MIGRATION).not.toMatch(/grant[^;]*\bto\s+(anon|public)\b/i);
    for (const fn of [
      "accept_invitation_by_id_v2(uuid)",
      "list_invitations_for_me_v1()",
      "list_my_referral_context_v1(uuid, timestamptz, uuid, integer)",
    ]) {
      expect(MIGRATION).toContain(`grant execute on function public.${fn} to authenticated;`);
    }
  });

  it("the lists widen only by the rule; the referral's own date is never changed", () => {
    expect(MIGRATION.match(/or public\.invitation_registered_in_time_v1\(i\.id\)/g)).toHaveLength(2);
    expect(MIGRATION).not.toMatch(/set expires_at|expires_at\s*=\s*now\(\)/i);
  });

  it("the accept is locked and idempotent (double click → already_accepted)", () => {
    const accept = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.accept_invitation_by_id_v2"));
    expect(accept).toMatch(/if public\.invitation_registered_in_time_v1\(p_invitation_id\) then\s+select \* into v_row from public\.invitations\s+where id = p_invitation_id\s+for update;/);
    expect(accept).toMatch(/v_prior\.decision = 'accepted' then\s+return jsonb_build_object\('outcome', 'already_accepted'/);
    // The rule and the date are re-checked UNDER the lock, before any write.
    expect(accept).toMatch(/if v_locked and v_row\.expires_at <= now\(\)\s+and public\.invitation_registered_in_time_v1\(v_row\.id\) then\s+insert into public\.invitation_acceptances/);
    expect(accept).toMatch(/on conflict \(invitation_id, profile_id\) do update/);
    expect(accept).toMatch(/'registered_in_time', true/);
    // A multi-use row keeps its status below max_uses, like accept_invitation_apply_v2.
    expect(accept).toMatch(/status = case when v_uses >= max_uses then 'accepted' else status end,/);
    // The e-mail boundary checks stay ahead of the new branch.
    expect(accept.indexOf("'email_unverified'")).toBeLessThan(accept.indexOf("invitation_registered_in_time_v1"));
    expect(accept.indexOf("'not_found'")).toBeLessThan(accept.indexOf("invitation_registered_in_time_v1"));
    expect(accept).toMatch(/return public\.accept_invitation_apply_v2\(p_invitation_id, uid\);/);
  });

  it("ships a rollback that restores the three functions and drops the rule", () => {
    expect(ROLLBACK).toMatch(/drop function if exists public\.invitation_registered_in_time_v1\(uuid\);/);
    expect(ROLLBACK).toMatch(/drop trigger if exists trg_profiles_onboarded_at_keep on public\.profiles;/);
    expect(ROLLBACK).toMatch(/drop function if exists public\.profiles_onboarded_at_keep_v1\(\);/);
    expect(ROLLBACK).not.toMatch(/invitation_registered_in_time_v1\(i\.id\)/);
    expect(ROLLBACK).toMatch(/and i\.expires_at > now\(\)/);
    expect(ROLLBACK).toContain("create or replace function public.accept_invitation_by_id_v2");
  });
});

describe("one acceptance per partner (review P2)", () => {
  it("a partner's other referral is never picked once one of theirs was accepted", () => {
    // Onboarding accepted the newer one; at the next sign-in the older one is
    // still listed (marked by the database) and is NOT taken.
    expect(pickAddressedJoinPlatform([{ ...row({ id: "older" }), sameSourceAccepted: true }])).toBeNull();
    // Another partner's live referral is still the one candidate.
    const picked = pickAddressedJoinPlatform([
      { ...row({ id: "older" }), sameSourceAccepted: true },
      { ...row({ id: "other", externalSourceSlug: "other" }), sameSourceAccepted: false },
    ]);
    expect(picked?.id).toBe("other");
  });

  it("the list maps the database's mark", () => {
    expect(read("lib/invitations/network.ts")).toMatch(/sameSourceAccepted: i\.same_source_accepted === true,/);
  });
});

describe("an expired link keeps its own invitation through sign-in (review P1)", () => {
  it("the closed page's sign-in carries the link back in ?next=", () => {
    const page = read("app/[locale]/invite/[token]/page.tsx");
    expect(page).toMatch(/const signInHref = `\/auth\/login\?next=\$\{encodeURIComponent\(`\/\$\{locale\}\/invite\/\$\{encodeURIComponent\(token\)\}`\)\}`;/);
    expect(page).not.toMatch(/href="\/auth\/login"/);
  });

  it("the lapsed link's own invitation is asked for by id, never searched in a capped list", () => {
    const resolver = read("lib/onboarding/invited-worker-context.ts");
    expect(resolver).toMatch(/rpc\("invitation_registered_in_time_v1", \{\s*p_invitation_id: invitationId,/);
    const lapsed = resolver.slice(resolver.indexOf("async function resolveLapsedTokenInvitation"));
    expect(lapsed.slice(0, lapsed.indexOf("async function registeredInTime"))).not.toMatch(/listInvitationsForMe/);
  });
});

describe("the trades come from the invitation the person came through (review P2)", () => {
  it("a live link offers its own invitation's trades, never the newest referral's", () => {
    const page = read("app/[locale]/onboarding/page.tsx");
    expect(page).toMatch(/tradesInvitationId = record\?\.invitationId \?\? null;/);
    expect(page).toMatch(/if \(!tokenLapsed\) tradesInvitationId = addressedInvitationId;/);
    expect(page).toMatch(
      /impliedWorker && tradesInvitationId \? await readDeclaredOnboardingProfessions\(tradesInvitationId\) : \[\];/,
    );
  });
});

describe("the saved draft at rollout (review P3)", () => {
  const wizard = read("components/app/onboarding-wizard.tsx");
  it("the old tab draft is adopted once under the account key", () => {
    expect(wizard).toMatch(/store\.getItem\(key\) \?\? \(accountKey \? adoptLegacyTabDraft\(store, key\) : null\)/);
    expect(wizard).toMatch(/window\.sessionStorage\.removeItem\(ONBOARDING_DRAFT_KEY\);/);
  });
  it("every valid catalogue profession is restored (no cap of 12)", () => {
    const restore = wizard.slice(wizard.indexOf("professions: Array.isArray(d.professions)"));
    expect(restore.slice(0, 200)).not.toMatch(/\.slice\(0, 12\)/);
  });
});
