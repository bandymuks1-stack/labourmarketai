import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  adoptableLegacyTabDraft,
  draftProfessionsToSave,
  expiredOnboardingDraftKeys,
  draftRolesToSave,
  ONBOARDING_DRAFT_TTL_MS,
  onboardingDraftFresh,
  restoredOnboardingDraft,
} from "@/lib/onboarding/first-run-intent";

import {
  answeredBySamePartner,
  focusedInvitationIdFromNext,
  INCOMING_INVITATIONS_LIMIT,
  incomingRowRevived,
  inviteTokenFromNextPath,
  nextFocusesInvitation,
  nextIsAfterRenewal,
  nextNamesInviteLink,
  pickAddressedJoinPlatform,
  tokenInvitationLapsed,
} from "./model";
import { focusedIncomingInvitationId, incomingInvitationHref } from "@/lib/planning/planning-model";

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
      { ...row({ id: "old", createdAt: "2026-10-23T10:00:00Z" }), sameSourceAccepted: false },
      { ...row({ id: "new", createdAt: "2026-11-03T10:00:00Z" }), sameSourceAccepted: false },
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
        { ...row({ id: "r-old", expiresAt: LAPSED, createdAt: "2026-09-01T00:00:00Z" }), sameSourceAccepted: false },
        { ...row({ id: "r-new", expiresAt: "2026-11-25T00:00:00Z", createdAt: "2026-10-26T00:00:00Z" }), sameSourceAccepted: false },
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

  it("opening onboarding saves no professions until the person edits them (review round 9)", () => {
    // Untouched: nothing saved, so a later landing-flow prefill is not erased
    // by an empty list restored from this draft.
    expect(draftProfessionsToSave(false, [])).toBeNull();
    expect(draftProfessionsToSave(false, ["welder"])).toBeNull();
    // Edited: saved as it stands, an emptied list included.
    expect(draftProfessionsToSave(true, ["welder"])).toEqual(["welder"]);
    expect(draftProfessionsToSave(true, [])).toEqual([]);
    // Round trip: an untouched draft restores no professions (keeps the prefill).
    const untouched = { step: 2 as const, intents: ["work"], professions: draftProfessionsToSave(false, []) };
    expect(restoredOnboardingDraft(untouched, { skipRoleStep: false }).professions).toBeNull();
    const wizard = read("components/app/onboarding-wizard.tsx");
    expect(wizard).toMatch(/professions: draftProfessionsToSave\(\s*professionsEditedRef\.current,/);
    // Every change the person makes goes through editProfessions; the only
    // direct setter is the restore of a list they edited earlier.
    expect(wizard.match(/setProfessions\(/g)).toHaveLength(2);
    expect(wizard).toMatch(/professionsEditedRef\.current = true;\s*setProfessions\(restored\.professions/);
  });

  it("the wizard restores through that one rule", () => {
    const wizard = read("components/app/onboarding-wizard.tsx");
    expect(wizard).toMatch(/const restored = restoredOnboardingDraft\(draft, \{ skipRoleStep \}\);/);
    expect(wizard).not.toMatch(/current\.length > 0 \? current : draft\.professions/);
  });

  it("an invitation's default role is never saved as the person's choice (review round 13)", () => {
    const invited = { step: 2 as const, intents: ["work"] };
    // The person had chosen hiring before the invitation: the draft keeps it.
    expect(draftRolesToSave({ skipRoleStep: true }, invited, { step: 2, intents: ["hire"] })).toEqual({
      step: 2,
      intents: ["hire"],
    });
    // No earlier choice: nothing is saved, so a return without the invitation
    // opens the role picker.
    const saved = draftRolesToSave({ skipRoleStep: true }, invited, null);
    expect(saved).toEqual({ step: 1, intents: [] });
    const back = restoredOnboardingDraft({ ...saved, professions: null }, { skipRoleStep: false });
    expect(back.intents).toBeNull();
    expect(back.step).toBeNull();
    // Without an invitation the person's own choice is saved as it stands.
    expect(draftRolesToSave({ skipRoleStep: false }, invited, { step: 1, intents: ["hire"] })).toEqual(invited);
    const wizard = read("components/app/onboarding-wizard.tsx");
    expect(wizard).toMatch(
      /\.\.\.draftRolesToSave\(\{ skipRoleStep \}, \{ step, intents: \[\.\.\.intents\] \}, savedDraftRolesRef\.current\)/,
    );
    expect(wizard).not.toMatch(/^\s+intents: \[\.\.\.intents\],$/m);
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
      /myDecision !== "accepted" && preview\.kind === "ok" && tokenInvitationLapsed\(preview\.preview\)\) \{\s*return resolveLapsedTokenInvitation\(inviteToken, record\?\.invitationId \?\? null, preview\.preview\);/,
    );
    // Review round 7: the lapsed link is accepted through its TOKEN door
    // (accept_invitation_v2 re-checks the token hash under the row lock),
    // never by the id read from the preview.
    expect(resolver).toMatch(/lapsedLinkToken: token,/);
    expect(resolver).toMatch(/const doorToken = invited\.inviteToken \?\? invited\.lapsedLinkToken \?\? null;/);
    expect(resolver).toMatch(/token: doorToken as string,/);
    const page = read("app/[locale]/onboarding/page.tsx");
    expect(page).toMatch(
      /myDecision !== "accepted" && preview\.kind === "ok" && tokenInvitationLapsed\(preview\.preview\)\) \{\s*inviteToken = null;\s*tokenLapsed = true;/,
    );
    expect(page).toMatch(/resolveInvitedWorkerContext\(safeNext, tokenReads\)/);
    // The wizard never tries the lapsed token itself.
    expect(page).toMatch(/invitationToken=\{inviteToken\}/);
  });
});

describe("migration 20261204070000 — the registered-in-time rule", () => {
  const helper = MIGRATION.slice(
    MIGRATION.indexOf("create or replace function public.invitation_registered_in_time_core_v1"),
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

  it("EVERY account needs a proof of the invited address older than the lapse (review round 3)", () => {
    // The former shortcut (account opened after the referral was issued) let
    // an account opened under ANOTHER address, which proved the reassigned
    // invited mailbox only after the lapse, revive the row.
    expect(helper).not.toMatch(/u\.created_at > i\.created_at/);
    expect(helper).toMatch(/and u\.created_at < i\.expires_at\s+(--[^\n]*\n\s*)*and least\(/);
    expect(helper).toMatch(/select min\(v\.verified_at\)\s+from public\.email_verifications_v1 v/);
    // Review round 9: only a real mailbox proof - never the backfilled
    // legacy_autoconfirmed / legacy_confirmed rows nor social_provider.
    expect(helper).toMatch(/and v\.email = lower\(i\.invited_email\)\s+(--[^\n]*\n\s*)*and v\.method = 'mailbox_proof'\)/);
    expect(helper).not.toMatch(/legacy_autoconfirmed'|'legacy_confirmed'|'social_provider'/);
    const google = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.invitation_google_identity_v1"),
      MIGRATION.indexOf("revoke all on function public.invitation_google_identity_v1"),
    );
    expect(google).toContain("ai.provider = 'google'");
    expect(google).toContain("nullif(trim(ai.provider_id), '') = ai.identity_data ->> 'sub'");
    expect(google).toContain("lower(trim(ai.identity_data ->> 'email')) = lower(trim(u.email))");
    expect(google).toContain("ai.identity_data -> 'email_verified' = 'true'::jsonb");
    expect(google).toContain("like '%@gmail.com'");
    expect(google).toContain("ai.identity_data #>> '{custom_claims,hd}'");
    expect(google).toContain("a ->> 'method' = 'oauth'");
    expect(google).toContain("j.created_at <= ai.created_at");
    expect(helper).toContain("public.invitation_mailbox_current_v1()");
    expect(helper).toContain("greatest(ai.created_at, ai.updated_at, ai.last_sign_in_at)");
    expect(helper).toContain("a.action = 'invitation_google_verified'");
    expect(helper).toContain("a.actor_id = u.id and a.entity_id = i.id");
    expect(helper).toContain("a.payload ->> 'address_digest'");
    expect(helper).not.toContain("min(ai.created_at)");
    expect(helper).toMatch(/where ai\.user_id = u\.id\s+and u\.created_at >= i\.created_at\s+and ai\.provider = 'google'/);
    expect(helper.match(/u\.created_at >= i\.created_at/g)).toHaveLength(1);
    expect(helper).not.toMatch(/linkedin_oidc|ai\.provider = 'email'|email_change_sent_at/);
    expect(helper).toMatch(/\) < i\.expires_at\s+and public\.invitation_mailbox_current_v1\(\)\s+and \(p\.onboarded_at is null/);
  });

  it("only a personal referral, and never behind another accepted referral of the same partner", () => {
    expect(helper).toMatch(/and i\.max_uses = 1/);
    expect(helper).toMatch(/and s\.external_source_slug = i\.external_source_slug\)/);
    const list = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.list_invitations_for_me_v1"));
    expect(list).toMatch(/'same_source_accepted', ans\.answered,/);
    expect(list).toMatch(
      /cross join lateral \(\s+select public\.invitation_same_source_accepted_v1\(i\.id\) as answered\s+\) ans/,
    );
  });

  it("anon and public get nothing; the re-created functions keep authenticated only", () => {
    expect(MIGRATION).toMatch(/revoke all on function public\.invitation_registered_in_time_v1\(uuid\) from public, anon;/);
    expect(MIGRATION).not.toMatch(/grant[^;]*\bto\s+(anon|public)\b/i);
    for (const fn of [
      "accept_invitation_by_id_v2(uuid, boolean)",
      "list_invitations_for_me_v1(boolean, uuid)",
      "list_my_referral_context_v1(uuid, timestamptz, uuid, integer, boolean)",
    ]) {
      expect(MIGRATION).toContain(`grant execute on function public.${fn} to authenticated;`);
    }
  });

  it("the lists widen only by the rule; the referral's own date is never changed", () => {
    // Both lists only when the caller asks (p_include_revived; the inbox in
    // review round 22, the onboarding suggestions in round 23).
    expect(MIGRATION).not.toMatch(/\bor public\.invitation_registered_in_time_v1\(i\.id\)/);
    expect(
      MIGRATION.match(/or \(coalesce\(p_include_revived, false\)\s+and public\.invitation_registered_in_time_v1\(i\.id\)\)\)/g),
    ).toHaveLength(2);
    expect(MIGRATION).not.toMatch(/set expires_at|expires_at\s*=\s*now\(\)/i);
  });

  it("the accept is locked and idempotent (double click → already_accepted)", () => {
    const accept = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.accept_invitation_by_id_v2"));
    // ONE revival step, shared by both doors (review round 6).
    const revival = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.accept_invitation_revival_v1"),
      MIGRATION.indexOf("revoke all on function public.accept_invitation_revival_v1"),
    );
    expect(revival).toMatch(/if uid is null or not public\.invitation_registered_in_time_v1\(p_invitation_id\) then\s+return null;\s+end if;\s+select \* into v_row from public\.invitations\s+where id = p_invitation_id\s+for update;/);
    expect(revival).toMatch(/v_prior\.decision = 'accepted' then\s+return jsonb_build_object\('outcome', 'already_accepted'/);
    // The rule and the date are re-checked UNDER the lock, before any write.
    expect(revival).toMatch(/if not \(v_row\.expires_at <= now\(\)\s+and public\.invitation_registered_in_time_v1\(v_row\.id\)\) then\s+return null;\s+end if;\s+insert into public\.invitation_acceptances/);
    expect(revival).toMatch(/on conflict \(invitation_id, profile_id\) do update/);
    expect(revival).toMatch(/'registered_in_time', true/);
    // A multi-use row keeps its status below max_uses, like accept_invitation_apply_v2.
    expect(revival).toMatch(/status = case when v_uses >= max_uses then 'accepted' else status end,/);
    // Not SECURITY DEFINER and not granted to any client role.
    expect(revival).not.toMatch(/security definer/i);
    expect(MIGRATION).toMatch(/revoke all on function public\.accept_invitation_revival_v1\(uuid\) from public, anon, authenticated;/);
    expect(MIGRATION).not.toMatch(/grant execute on function public\.accept_invitation_revival_v1/);
    // The e-mail boundary checks stay ahead of the revival in the by-id door.
    expect(accept).toMatch(/if coalesce\(p_allow_revival, false\) then\s+v_revived := public\.accept_invitation_revival_v1\(p_invitation_id\);\s+if v_revived is not null then\s+return v_revived;\s+end if;\s+end if;/);
    expect(accept.indexOf("'email_unverified'")).toBeLessThan(accept.indexOf("accept_invitation_revival_v1"));
    expect(accept.indexOf("'not_found'")).toBeLessThan(accept.indexOf("accept_invitation_revival_v1"));
    expect(accept).toMatch(/return public\.accept_invitation_apply_v2\(p_invitation_id, uid\);/);
  });

  it("one partner, one acceptance: a per-(profile, partner) lock before the rule (review rounds 3 and 5)", () => {
    const accept = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.accept_invitation_by_id_v2"));
    expect(accept).toMatch(
      /if v_type = 'join_platform' and v_slug is not null then\s+perform pg_advisory_xact_lock\(\s+hashtextextended\('invitation_partner_accept:' \|\| uid::text \|\| ':' \|\| v_slug, 0\)\);/,
    );
    expect(MIGRATION).not.toMatch(/'invitation_partner_accept:' \|\| v_(email|invited)/);
    // Taken before the revival rule AND before the live path delegates.
    const lock = accept.indexOf("pg_advisory_xact_lock");
    expect(lock).toBeLessThan(accept.indexOf("v_revived := public.accept_invitation_revival_v1(p_invitation_id);"));
    expect(lock).toBeLessThan(accept.indexOf("return public.accept_invitation_apply_v2"));
    // ...and after the addressee check: a stranger never waits on another person's lock.
    expect(accept.indexOf("'not_found'")).toBeLessThan(lock);
  });

  it("live first: never while a live same-partner referral is pending, never a retired link (review round 4)", () => {
    expect(helper).toMatch(
      /and \(not coalesce\(p_partner_rule, true\) or not exists \(\s+select 1\s+from public\.invitations o\s+where o\.id <> i\.id\s+and o\.status = 'pending'\s+and o\.expires_at > now\(\)\s+and lower\(o\.invited_email\) = lower\(i\.invited_email\)\s+and o\.external_source_slug = i\.external_source_slug\)\)/,
    );
    expect(helper).toMatch(/and al\.action = 'resend_invitation_v1'\s+and al\.payload ->> 'result' = 'link_retired'\)/);
  });

  it("actionable, then live rows are ordered before the 50-row cap (review rounds 4 and 12)", () => {
    const list = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.list_invitations_for_me_v1"));
    expect(list).toMatch(
      /order by ans\.answered asc,\s+\(i\.status = 'pending' and i\.expires_at > now\(\)\) desc,\s+i\.created_at desc\s+limit 50/,
    );
  });

  it("the token door takes the same partner lock before the shared core (review round 4)", () => {
    const tokenDoor = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.accept_invitation_v2"));
    expect(tokenDoor).toMatch(
      /perform pg_advisory_xact_lock\(\s+hashtextextended\('invitation_partner_accept:' \|\| uid::text \|\| ':' \|\| v_slug, 0\)\);/,
    );
    expect(tokenDoor).toMatch(/and public\.invitation_session_email_matches_v1\(v_invited\), false\);\s+if v_addressee then/);
    expect(tokenDoor.indexOf("pg_advisory_xact_lock")).toBeLessThan(
      tokenDoor.indexOf("return public.accept_invitation_apply_v2(v_id, uid);"),
    );
  });

  it("only an expired personal partner referral can be revoked; an acceptance is never overwritten (review rounds 4 and 5)", () => {
    const revoke = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.revoke_invitation_v1"));
    const revivable =
      /\(?status = 'expired' and accepted_at is null\s+and invitation_type = 'join_platform'\s+and external_source_slug is not null\s+and nullif\(trim\(coalesce\(invited_email, ''\)\), ''\) is not null\s+and organization_id is null\s+and declined_at is null and revoked_at is null\s+and max_uses = 1 and use_count = 0\s+and expires_at is not null\s+and now\(\) < expires_at \+ interval '90 days'\)/g;
    // The same state decides the answer AND conditions the write.
    expect(revoke.match(revivable)).toHaveLength(2);
    expect(revoke).toMatch(/if not \(v_status = 'pending' or coalesce\(v_revivable, false\)\) then\s+return 'not_pending';/);
    expect(revoke).toMatch(/where id = p_invitation_id\s+and \(status = 'pending'\s+or \(status = 'expired'/);
    expect(revoke).toMatch(/interval '90 days'\)\);\s+if not found then return 'not_pending'; end if;/);
    // the same callers as before
    expect(revoke).toMatch(/and not public\.is_admin\(\)\s+and not public\.invitation_org_authority_v1\(v_org\) then\s+return 'not_authorized';/);
  });

  it("review round 29: the same-partner read and both doors ask the account's CURRENT address", () => {
    const helper = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.invitation_account_email_current_v1"),
      MIGRATION.indexOf("revoke all on function public.invitation_account_email_current_v1()"),
    );
    expect(helper).toMatch(/from auth\.users u\s+where u\.id = auth\.uid\(\)/);
    expect(helper).toMatch(/= lower\(trim\(coalesce\(auth\.jwt\(\) ->> 'email', ''\)\)\)/);
    expect(MIGRATION).toMatch(
      /revoke all on function public\.invitation_account_email_current_v1\(\) from public, anon, authenticated;/,
    );
    expect(MIGRATION).not.toMatch(/grant execute on function public\.invitation_account_email_current_v1/);
    const read = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.invitation_same_source_accepted_v1"),
      MIGRATION.indexOf("revoke all on function public.invitation_same_source_accepted_v1"),
    );
    expect(read).toMatch(/or \(public\.invitation_account_email_current_v1\(\) and public\.invitation_mailbox_current_v1\(\)\)\)\s+and exists \(/);
    const byId = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.accept_invitation_by_id_v2"));
    expect(byId.indexOf("invitation_account_email_current_v1()")).toBeGreaterThan(0);
    expect(byId.indexOf("invitation_account_email_current_v1()")).toBeLessThan(byId.indexOf("pg_advisory_xact_lock"));
    const tokenDoor = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.accept_invitation_v2"));
    const check = tokenDoor.indexOf("not public.invitation_account_email_current_v1()");
    expect(check).toBeGreaterThan(tokenDoor.indexOf("v_row.token_hash is distinct from v_hash"));
    expect(check).toBeLessThan(tokenDoor.indexOf("'same_source_accepted', true"));
    expect(ROLLBACK).toMatch(/drop function if exists public\.invitation_account_email_current_v1\(\);/);
  });

  it("every replaced function is guarded by its production md5 before it is replaced", () => {
    const guard = MIGRATION.slice(MIGRATION.indexOf("do $guard$"), MIGRATION.indexOf("$guard$;"));
    expect(MIGRATION.indexOf("do $guard$")).toBeLessThan(MIGRATION.indexOf("create or replace function"));
    for (const md5 of [
      "839f2a25e4cbe2a48bea9d9d2e555f29",
      "97be23ed68132171a233ad653c08df77",
      "60ddcd117be7c627a05a0d5b8ec8603d",
      "92f6a26a658627ed7cfd4ad78ee714d1",
      "1d3957b55e2ae3dbf2d1b64653f3cd1c",
    ]) {
      expect(guard).toContain(md5);
    }
  });

  it("ships a rollback that restores the five functions and drops the rule", () => {
    expect(ROLLBACK).toContain("create or replace function public.accept_invitation_v2(");
    expect(ROLLBACK).toContain("create or replace function public.revoke_invitation_v1(p_invitation_id uuid)");
    expect(ROLLBACK).toMatch(/if v_status <> 'pending' then return 'not_pending'; end if;/);
    expect(ROLLBACK).not.toMatch(/invitation_partner_accept/);
    expect(ROLLBACK).toMatch(/drop function if exists public\.invitation_registered_in_time_v1\(uuid\);/);
    expect(ROLLBACK).toMatch(/drop function if exists public\.accept_invitation_revival_v1\(uuid\);/);
    expect(ROLLBACK).not.toMatch(/accept_invitation_revival_v1\(p_invitation_id\)|accept_invitation_revival_v1\(v_id\)/);
    expect(ROLLBACK).toMatch(/drop trigger if exists trg_profiles_onboarded_at_keep on public\.profiles;/);
    expect(ROLLBACK).toMatch(/drop function if exists public\.profiles_onboarded_at_keep_v1\(\);/);
    expect(ROLLBACK).not.toMatch(/invitation_registered_in_time_v1\(i\.id\)/);
    expect(ROLLBACK).toMatch(/and i\.expires_at > now\(\)/);
    expect(ROLLBACK).toContain("create or replace function public.accept_invitation_by_id_v2");
  });
});

describe("both doors give the same sibling answer (review round 5)", () => {
  const sibling =
    /if (?:v_addressee\s+and )?not public\.invitation_closed_for_acceptance_v1\((?:p_invitation_id, p_allow_revival|v_id, true)\)\s+and exists \(\s+select 1\s+from public\.invitation_acceptances a\s+join public\.invitations s on s\.id = a\.invitation_id\s+where a\.profile_id = uid\s+and a\.decision = 'accepted'\s+and s\.id <> (p_invitation_id|v_id)\s+and s\.external_source_slug = v_slug\)/;
  it("by id and by token: another accepted referral from the partner -> already_accepted + same_source_accepted, nothing written", () => {
    const byId = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.accept_invitation_by_id_v2"),
      MIGRATION.indexOf("create or replace function public.accept_invitation_v2"),
    );
    const byToken = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.accept_invitation_v2"),
      MIGRATION.indexOf("create or replace function public.revoke_invitation_v1"),
    );
    for (const door of [byId, byToken]) {
      expect(door).toMatch(sibling);
      const at = door.search(sibling);
      // After the lock, before every write and before the shared core.
      expect(door.indexOf("pg_advisory_xact_lock")).toBeLessThan(at);
      expect(at).toBeLessThan(door.indexOf("return public.accept_invitation_apply_v2"));
      const answer = door.slice(at, door.indexOf("end if;", door.indexOf("'same_source_accepted', true")));
      // The code every deployed app understands (review round 23), WITH the
      // field that says it was ANOTHER referral (review round 6).
      expect(answer).toMatch(/return jsonb_build_object\('outcome', 'already_accepted',/);
      expect(answer).toContain("'same_source_accepted', true");
      expect(answer).not.toContain("'same_partner_already_accepted'");
      expect(answer).not.toMatch(/insert into|update public/);
    }
    expect(byId.indexOf("'same_source_accepted', true")).toBeLessThan(
      byId.indexOf("v_revived := public.accept_invitation_revival_v1(p_invitation_id);"),
    );
  });
});

describe("the row's own state answers before the same-partner rule (review round 24)", () => {
  const check = MIGRATION.slice(
    MIGRATION.indexOf("create or replace function public.invitation_closed_for_acceptance_v1"),
    MIGRATION.indexOf("revoke all on function public.invitation_closed_for_acceptance_v1"),
  );
  it("one internal check: withdrawn, declined, used up, archived, or lapsed and not revivable in this call", () => {
    expect(check).toMatch(/i\.status in \('revoked', 'declined', 'accepted'\)/);
    expect(check).toMatch(/i\.revoked_at is not null/);
    expect(check).toMatch(/i\.declined_at is not null/);
    expect(check).toMatch(/coalesce\(i\.use_count >= i\.max_uses, false\)/);
    expect(check).toMatch(/o\.archived_at is not null/);
    expect(check).toMatch(/coalesce\(p_allow_revival, false\)/);
    expect(check).toMatch(/now\(\) < i\.expires_at \+ interval '90 days'/);
    expect(check).toMatch(/'link_retired'/);
    // Read-only, and no client may call it.
    expect(check).not.toMatch(/security definer/i);
    expect(check).not.toMatch(/insert into|update public|delete from/i);
    expect(MIGRATION).toContain(
      "revoke all on function public.invitation_closed_for_acceptance_v1(uuid, boolean) from public, anon, authenticated;",
    );
    expect(ROLLBACK).toContain("drop function if exists public.invitation_closed_for_acceptance_v1(uuid, boolean);");
  });
  it("the by-id door locks the row after the partner lock and before the check", () => {
    const byId = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.accept_invitation_by_id_v2"),
      MIGRATION.indexOf("create or replace function public.accept_invitation_v2"),
    );
    const lock = byId.indexOf("pg_advisory_xact_lock");
    const rowLock = byId.indexOf("select * into v_row from public.invitations where id = p_invitation_id for update;");
    const checkAt = byId.indexOf("if not public.invitation_closed_for_acceptance_v1(p_invitation_id, p_allow_revival)");
    expect(lock).toBeGreaterThan(-1);
    expect(rowLock).toBeGreaterThan(lock);
    expect(checkAt).toBeGreaterThan(rowLock);
  });
  it("the token door asks the check after the token re-check, with revival allowed", () => {
    const byToken = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.accept_invitation_v2"),
      MIGRATION.indexOf("create or replace function public.revoke_invitation_v1"),
    );
    const recheck = byToken.indexOf("v_row.token_hash is distinct from v_hash");
    const checkAt = byToken.indexOf("not public.invitation_closed_for_acceptance_v1(v_id, true)");
    expect(recheck).toBeGreaterThan(-1);
    expect(checkAt).toBeGreaterThan(recheck);
  });
});

describe("only THIS caller's registration keeps a lapsed row open (review round 27)", () => {
  const core = MIGRATION.slice(
    MIGRATION.indexOf("create or replace function public.invitation_registered_in_time_core_v1"),
    MIGRATION.indexOf("revoke all on function public.invitation_registered_in_time_core_v1"),
  );
  const wrapper = MIGRATION.slice(
    MIGRATION.indexOf("create or replace function public.invitation_registered_in_time_v1"),
    MIGRATION.indexOf("revoke all on function public.invitation_registered_in_time_v1"),
  );
  const check = MIGRATION.slice(
    MIGRATION.indexOf("create or replace function public.invitation_closed_for_acceptance_v1"),
    MIGRATION.indexOf("revoke all on function public.invitation_closed_for_acceptance_v1"),
  );
  it("the client rule is the one body with every clause; the body is not client-callable", () => {
    expect(wrapper).toMatch(/select public\.invitation_registered_in_time_core_v1\(p_invitation_id, true\);/);
    expect(MIGRATION).toContain(
      "revoke all on function public.invitation_registered_in_time_core_v1(uuid, boolean) from public, anon, authenticated;",
    );
    expect(MIGRATION).not.toMatch(/grant execute on function public\.invitation_registered_in_time_core_v1/);
    expect(ROLLBACK).toContain("drop function if exists public.invitation_registered_in_time_core_v1(uuid, boolean);");
  });
  it("only the two clauses about the partner's OTHER referrals can be left out", () => {
    expect(core.match(/not coalesce\(p_partner_rule, true\) or not exists/g)).toHaveLength(2);
    expect(core).toMatch(/not coalesce\(p_partner_rule, true\) or not exists \(\s+select 1\s+from public\.invitations o/);
    expect(core).toMatch(
      /not coalesce\(p_partner_rule, true\) or not exists \(\s+select 1\s+from public\.invitation_acceptances a/,
    );
  });
  it("a lapsed row is open for the sibling answer only when this caller registered in time", () => {
    expect(check).toMatch(/and public\.invitation_registered_in_time_core_v1\(i\.id, false\)\)\)/);
  });
});

describe("decline by id tells no status to a stale session (review round 27)", () => {
  it("the account's CURRENT address must be the row's before any answer", () => {
    const door = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.decline_invitation_by_id_v1"),
      MIGRATION.indexOf("-- The re-created door: exactly"),
    );
    const guard = door.search(
      /or not exists \(select 1 from auth\.users u\s+where u\.id = uid\s+and lower\(trim\(coalesce\(u\.email, ''\)\)\) = lower\(trim\(v_row\.invited_email\)\)\) then\s+return jsonb_build_object\('outcome', 'not_found'\);/,
    );
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(door.indexOf("'already_accepted'"));
    expect(guard).toBeLessThan(door.indexOf("when v_row.status in ('declined', 'revoked', 'expired')"));
  });
});

describe("the explicit link is read from the path (review round 5)", () => {
  it("a query string after the token is ignored, never read", () => {
    expect(inviteTokenFromNextPath("/en/invite/abcdefghijklmnop1234?notice=expired")).toBe("abcdefghijklmnop1234");
    expect(inviteTokenFromNextPath("/en/invite/?token=abcdefghijklmnop1234")).toBeNull();
  });
});

describe("a revived row shows the end of its acceptance window (review rounds 5 and 6)", () => {
  it("the database decides the date: a live row's own, a revived row's date + 90 days", () => {
    const list = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.list_invitations_for_me_v1"));
    expect(list).toMatch(
      /'accept_until', case when i\.status = 'pending' and i\.expires_at > now\(\)\s+then i\.expires_at\s+else i\.expires_at \+ interval '90 days' end/,
    );
    expect(read("lib/invitations/network.ts")).toMatch(
      /acceptUntil: typeof i\.accept_until === "string" \? i\.accept_until : null,/,
    );
  });
  it("the incoming list shows the server's date, never one computed from the browser clock", () => {
    const list = read("components/app/invitation-list.tsx");
    expect(list).toMatch(/date: formatUtcDate\(row\.acceptUntil \?\? row\.expiresAt, locale\)/);
    expect(list).not.toMatch(/Date\.now\(\)|incomingAcceptUntil/);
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

  it("live precedence is decided over the FULL set, before the same-partner rows are dropped (review round 6)", () => {
    const now = Date.parse("2026-12-04T00:00:00Z");
    // A live row of partner A the person cannot take (A already accepted) still
    // keeps partner B's LAPSED row from being taken in its place.
    expect(
      pickAddressedJoinPlatform(
        [
          { ...row({ id: "live-a", externalSourceSlug: "a", expiresAt: "2026-12-20T00:00:00Z" }), sameSourceAccepted: true },
          { ...row({ id: "lapsed-b", externalSourceSlug: "b", expiresAt: "2026-11-20T00:00:00Z" }), sameSourceAccepted: false },
        ],
        now,
      ),
    ).toBeNull();
    // With nothing live, the lapsed rows are judged, same-partner ones still dropped.
    expect(
      pickAddressedJoinPlatform(
        [
          { ...row({ id: "lapsed-a", externalSourceSlug: "a", expiresAt: "2026-11-21T00:00:00Z" }), sameSourceAccepted: true },
          { ...row({ id: "lapsed-b", externalSourceSlug: "b", expiresAt: "2026-11-20T00:00:00Z" }), sameSourceAccepted: false },
        ],
        now,
      )?.id,
    ).toBe("lapsed-b");
  });

  it("the list maps the database's mark", () => {
    expect(read("lib/invitations/network.ts")).toMatch(
      /sameSourceAccepted: typeof i\.same_source_accepted === "boolean" \? i\.same_source_accepted : null,/,
    );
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
    expect(lapsed.slice(0, lapsed.indexOf("export async function invitationRegisteredInTime"))).not.toMatch(/listInvitationsForMe/);
  });
});

describe("a sign-in from a specific link never accepts another invitation (review round 3)", () => {
  it("recognises an invitation link in next, with or without a readable token", () => {
    expect(nextNamesInviteLink("/lt/invite/abcdefghijklmnop1234")).toBe(true);
    expect(nextNamesInviteLink("/invite/abcdefghijklmnop1234?x=1")).toBe(true);
    expect(nextNamesInviteLink("/en/invite/short")).toBe(true);
    expect(nextNamesInviteLink("/en/dashboard")).toBe(false);
    expect(nextNamesInviteLink("/en/dashboard?from=/invite/x")).toBe(false);
    expect(nextNamesInviteLink(null)).toBe(false);
  });

  it("both sign-in doors pass the link; the retry never falls back to my list with a link", () => {
    const resolver = read("lib/onboarding/invited-worker-context.ts");
    const retry = resolver.slice(resolver.indexOf("export async function retryInvitedAcceptanceAtSignIn"));
    // Review round 18: a sign-in from a link accepts nothing; the link's own
    // page answers it (Accept / Decline, revived referrals included).
    expect(retry).toMatch(/if \(nextNamesInviteLink\(nextPath\)\) return \{ kind: "none" \};/);
    // A sign-in is not an open (review round 13): the retry never reads the
    // counting public preview.
    expect(retry).not.toMatch(/readPublicInvitationPreview/);
    // A revived (lapsed) row is never accepted at a sign-in (review round 18).
    expect(retry).toMatch(/if \(Number\.isFinite\(lapsedAt\) && lapsedAt <= Date\.now\(\)\) return \{ kind: "none" \};/);
    expect(retry).not.toMatch(/invitationRegisteredInTime\(/);
    expect(retry.indexOf("resolveInvitedWorkerContext(null)")).toBeGreaterThan(retry.indexOf("nextNamesInviteLink(nextPath)"));
    expect(read("app/[locale]/auth/callback/route.ts")).toMatch(
      /retryInvitedAcceptanceAtSignIn\(landingLocale, user\.created_at \?\? null, nextParam \?\? null\)/,
    );
    expect(read("lib/invitations/signup-accept-action.ts")).toMatch(/typeof input\.next === "string" \? input\.next : null/);
    expect(read("components/app/login-form.tsx")).toMatch(
      /retryInvitationAcceptanceAtSignIn\(\{ locale, next: nextParam \? nextPath : null \}\)/,
    );
  });
});

describe("a signed-in eligible person on an expired link can accept it (review round 3)", () => {
  const page = read("app/[locale]/invite/[token]/page.tsx");
  it("asks the database for THIS invitation and offers the by-id accept, else the closed page", () => {
    expect(page).toMatch(
      /lapsed && preview\.invitation_id \? await invitationRegisteredInTime\(preview\.invitation_id\) : false;/,
    );
    expect(page).toMatch(/\) : revivable \? \([\s\S]*?<form action=\{acceptRegisteredInTimeFormAction\}>[\s\S]*?\) : closed \? \(/);
    expect(page.indexOf(") : revivable ? (")).toBeLessThan(page.indexOf(") : closed ? ("));
    expect(page).toMatch(/: lapsed\s+\? "expired"/);
  });
  it("the action accepts BY THE TOKEN (review round 6): no id is resolved from it first", () => {
    const actions = read("lib/invitations/invite-page-actions.ts");
    const fn = actions.slice(actions.indexOf("export async function acceptRegisteredInTimeFormAction"));
    const body = fn.slice(0, fn.indexOf("export async function declineInviteFormAction"));
    expect(body).toMatch(/acceptInvitationAction\(\{ token, locale, noticeSurface: "invite_page" \}\)/);
    expect(body).not.toMatch(/acceptInvitationByIdAction|readMyInvitationRecord|invitationId/);
    expect(body).not.toMatch(/formData\.get\("invitationId"\)/);
  });
  it("the token door locks the row, re-reads its CURRENT hash, then revives (review round 6)", () => {
    const tokenDoor = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.accept_invitation_v2"),
      MIGRATION.indexOf("create or replace function public.revoke_invitation_v1"),
    );
    expect(tokenDoor).toMatch(
      /select \* into v_row from public\.invitations where id = v_id for update;\s+if not found or v_row\.token_hash is distinct from v_hash then\s+return jsonb_build_object\('outcome', 'not_found'\);/,
    );
    const recheck = tokenDoor.indexOf("v_row.token_hash is distinct from v_hash");
    expect(tokenDoor.indexOf("pg_advisory_xact_lock")).toBeLessThan(recheck);
    // A RETIRED LINK answers not_found, never the partner notice (review round 12):
    // the sibling answer comes only after the locked token re-check.
    expect(recheck).toBeLessThan(tokenDoor.indexOf("'same_source_accepted', true"));
    expect(recheck).toBeLessThan(tokenDoor.indexOf("v_revived := public.accept_invitation_revival_v1(v_id);"));
    expect(tokenDoor.indexOf("accept_invitation_revival_v1(v_id)")).toBeLessThan(
      tokenDoor.indexOf("return public.accept_invitation_apply_v2(v_id, uid);"),
    );
  });
  it("after accepting, an unfinished person continues onboarding WITH this link (review round 4)", () => {
    const actions = read("lib/invitations/invite-page-actions.ts");
    const fn = actions.slice(actions.indexOf("export async function acceptRegisteredInTimeFormAction"));
    const body = fn.slice(0, fn.indexOf("export async function declineInviteFormAction"));
    const accepted = body.slice(body.indexOf('result.outcome === "accepted"'));
    expect(accepted).toMatch(
      /if \(!\(await finishedOnboarding\(\)\)\) \{\s+redirect\(`\/\$\{locale\}\/onboarding\?next=\$\{encodeURIComponent\(invitePath\(locale, token\)\)\}`\);/,
    );
    expect(accepted.indexOf("finishedOnboarding()")).toBeLessThan(accepted.indexOf("notice=referral_accepted"));
    expect(actions).toMatch(/return Boolean\(session\.profile\?\.onboarded_at\);/);
  });
});

describe("the trades come from the invitation the person came through (review P2)", () => {
  it("the invitation is asked for BY ID, never searched in the capped feed (review round 6)", () => {
    const ctx = read("lib/invitations/my-referral-context.ts");
    const fn = ctx.slice(ctx.indexOf("export async function readDeclaredOnboardingProfessions"));
    expect(fn).toMatch(/readMyReferralByInvitation\(await createClient\(\), invitationId\)/);
    expect(fn).not.toMatch(/read\.items\.find/);
  });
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
  it("the old tab draft is adopted under the account key ONLY when it names this account (review round 3)", () => {
    expect(wizard).toMatch(/store\.getItem\(key\) \?\? \(accountKey \? adoptLegacyTabDraft\(store, key, accountKey\) : null\)/);
    // Always removed from the tab, before the owner check decides.
    const adopt = wizard.slice(wizard.indexOf("function adoptLegacyTabDraft"));
    expect(adopt).toMatch(
      /window\.sessionStorage\.removeItem\(ONBOARDING_DRAFT_KEY\);\s*const owned = adoptableLegacyTabDraft\(legacy, accountKey\);\s*if \(!owned\) return null;\s*store\.setItem\(key, owned\);/,
    );
  });
  it("an unowned or another account's tab draft is discarded", () => {
    const draft = (over: Record<string, unknown> = {}) => JSON.stringify({ step: 2, intents: ["hire"], country: "LT", ...over });
    expect(adoptableLegacyTabDraft(draft(), "acct-1")).toBeNull();
    expect(adoptableLegacyTabDraft(draft({ owner: "acct-2" }), "acct-1")).toBeNull();
    expect(adoptableLegacyTabDraft(draft({ owner: "acct-1" }), "acct-1")).toBe(draft({ owner: "acct-1" }));
    expect(adoptableLegacyTabDraft("not json", "acct-1")).toBeNull();
    expect(adoptableLegacyTabDraft("null", "acct-1")).toBeNull();
    expect(adoptableLegacyTabDraft(null, "acct-1")).toBeNull();
    expect(adoptableLegacyTabDraft(draft({ owner: "" }), "")).toBeNull();
  });
  it("every valid catalogue profession is restored (no cap of 12)", () => {
    const restore = wizard.slice(wizard.indexOf("professions: Array.isArray(d.professions)"));
    expect(restore.slice(0, 200)).not.toMatch(/\.slice\(0, 12\)/);
  });
});

describe("one partner, one acceptance on the incoming list (review round 8)", () => {
  const ref = (over: Partial<{ id: string; externalSourceSlug: string | null; sameSourceAccepted: boolean }> = {}) => ({
    id: "inv-2",
    externalSourceSlug: "nonstop",
    sameSourceAccepted: false,
    ...over,
  });

  it("a row the database marks same_source_accepted is answered", () => {
    expect(answeredBySamePartner(ref({ sameSourceAccepted: true }))).toBe(true);
    expect(answeredBySamePartner(ref())).toBe(false);
  });

  it("a sibling of a referral accepted on this page is answered before the refresh; the accepted row itself is not", () => {
    const accepted = new Map([["nonstop", "inv-1"]]);
    expect(answeredBySamePartner(ref(), accepted)).toBe(true);
    expect(answeredBySamePartner(ref({ id: "inv-1" }), accepted)).toBe(false);
    expect(answeredBySamePartner(ref({ externalSourceSlug: "other" }), accepted)).toBe(false);
    expect(answeredBySamePartner(ref({ externalSourceSlug: null }), accepted)).toBe(false);
  });

  it("the list shows the same_partner_already_accepted notice instead of Accept", () => {
    const list = read("components/app/invitation-list.tsx");
    expect(list).toMatch(/answeredBySamePartner\(row, acceptedSources\) \?/);
    expect(list).toContain('t("notices.same_partner_already_accepted")');
    expect(list).toContain("incoming-invitation-answered-");
    expect(list).toMatch(/setAcceptedSources\(\(m\) => new Map\(m\)\.set\(slug, id\)\)/);
  });

  it("answered rows are not counted as waiting (attention count) nor planned", () => {
    expect(read("lib/invitations/attention.ts")).toMatch(
      /canonical\.items\.filter\(\(i\) => !answeredBySamePartner\(i\)\)/,
    );
    expect(read("lib/planning/planning.ts")).toMatch(/\.filter\(\(i\) => !answeredBySamePartner\(i\)\)/);
  });
});

describe("revoke within the revival window, previous_status under the lock (review round 8)", () => {
  const revoke = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.revoke_invitation_v1"));

  it("an expired referral is revocable only while now() < expires_at + 90 days, in the check AND the write", () => {
    expect(revoke.match(/now\(\) < expires_at \+ interval '90 days'/g)?.length).toBe(2);
  });

  it("the state is read FOR UPDATE after the authority check, before the audit", () => {
    const lock = revoke.indexOf("for update;");
    expect(lock).toBeGreaterThan(revoke.indexOf("return 'not_authorized';"));
    expect(lock).toBeLessThan(revoke.indexOf("'previous_status', v_status"));
  });
});

describe("the Google branch is an owner decision (review rounds 8, 10 and 17)", () => {
  it("the header names it in one neutral line (round 17)", () => {
    expect(MIGRATION).toMatch(/^-- Owner decision: Google sign-in alone does not prove mailbox control\.$/m);
  });

  it("the public file carries no walkthrough of the residual case (round 10)", () => {
    expect(MIGRATION).not.toMatch(/SCENARIO:/);
    expect(MIGRATION).not.toMatch(/smiht|other\.person@/);
    expect(MIGRATION).not.toMatch(/renamed to the mistyped one/);
  });
});

describe("a live referral answered by the same partner on the invite page (review rounds 10-11)", () => {
  const page = read("app/[locale]/invite/[token]/page.tsx");

  it("an addressed proof request returns to this invitation without forwarding a token", () => {
    const proof = page.slice(page.indexOf('if (preview.outcome === "email_unverified"'), page.indexOf('if (preview.outcome !== "ok")'));
    expect(proof).toContain("<VerifyEmailPrompt");
    expect(proof).toContain("incomingInvitationsReturnPath(preview.invitation_id)");
    expect(proof).not.toContain("encodeURIComponent(token)");
    for (const version of [1, 2]) {
      const name = "create or replace function public.get_invitation_preview_v" + version + "(p_token text)";
      const at = MIGRATION.indexOf(name);
      const door = MIGRATION.slice(at, MIGRATION.indexOf("end $function$;", at));
      expect(door).toContain("'outcome', 'email_unverified', 'invitation_id', v_row.id");
      expect(door.indexOf("invitation_mailbox_current_v1()")).toBeLessThan(door.indexOf("'outcome', 'ok'"));
      expect(ROLLBACK).toContain(name);
    }
  });

  it("the page asks the database for THIS invitation, never the capped inbox (round 11)", () => {
    expect(page).toMatch(/import \{ readSameSourceAccepted \} from "@\/lib\/invitations\/network"/);
    expect(page).toMatch(/\? await readSameSourceAccepted\(preview\.invitation_id\)/);
    expect(page).not.toMatch(/listInvitationsForMe/);
    expect(page).not.toMatch(/mine\.items\.find/);
    const network = read("lib/invitations/network.ts");
    expect(network).toMatch(/rpc\("invitation_same_source_accepted_v1", \{\s+p_invitation_id: invitationId,/);
    expect(read("lib/security/canonical-authenticated-rpcs.ts")).toContain('"invitation_same_source_accepted_v1"');
  });

  it("one definition: the list's field and the one-row read are the same function (round 11)", () => {
    const fn = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.invitation_same_source_accepted_v1"),
      MIGRATION.indexOf("grant execute on function public.invitation_same_source_accepted_v1"),
    );
    // The token door's own e-mail rule (review round 20).
    expect(fn).toMatch(/and public\.invitation_session_email_matches_v1\(i\.invited_email\)/);
    expect(fn).toMatch(/where a\.profile_id = auth\.uid\(\)\s+and a\.decision = 'accepted'\s+and s\.id <> i\.id/);
    expect(MIGRATION).toMatch(/revoke all on function public\.invitation_same_source_accepted_v1\(uuid\) from public, anon;/);
    expect(ROLLBACK).toContain("drop function if exists public.invitation_same_source_accepted_v1(uuid);");
    // The list is restored before the helper it calls is dropped.
    expect(ROLLBACK.indexOf("drop function if exists public.invitation_same_source_accepted_v1(uuid);")).toBeGreaterThan(
      ROLLBACK.indexOf("create or replace function public.list_invitations_for_me_v1"),
    );
  });

  it("the one-row read covers an ADDRESSLESS partner link, as the token door does (round 18)", () => {
    const fn = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.invitation_same_source_accepted_v1"),
      MIGRATION.indexOf("grant execute on function public.invitation_same_source_accepted_v1"),
    );
    // The same addressless test and type the token door uses for v_addressee.
    const door = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.accept_invitation_v2"),
      MIGRATION.indexOf("-- WITHDRAWING A MISTAKEN REFERRAL"),
    );
    // ONE helper for both (review round 20): invitation_session_email_matches_v1
    // is true for an addressless row and for the address the session carries.
    expect(door).toMatch(/v_type = 'join_platform' and v_slug is not null\s+and public\.invitation_session_email_matches_v1\(v_invited\)/);
    expect(fn).toMatch(/and i\.invitation_type = 'join_platform'/);
    expect(fn).toMatch(/and public\.invitation_session_email_matches_v1\(i\.invited_email\)/);
    expect(fn).toMatch(/and auth\.uid\(\) is not null/);
  });

  it("it renders the same_partner_already_accepted notice and no Accept", () => {
    const start = page.indexOf(") : answeredByPartner ? (");
    const end = page.indexOf(") : addressedToOther ? (");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const branch = page.slice(start, end);
    expect(branch).toContain('t("notices.same_partner_already_accepted")');
    expect(branch).toContain("invite-same-partner-answered");
    expect(branch).not.toMatch(/acceptInviteFormAction|invite-accept/);
    // It comes before the open-invitation branch that holds the Accept form.
    expect(start).toBeLessThan(page.indexOf('data-testid="invite-accept"'));
    expect(page).toMatch(/\{!closed && !answeredByPartner && \(/);
  });
});

describe("a capped inbox is not the whole candidate set (review round 11)", () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, k) => ({
      ...row({ id: `t-${k}`, invitationType: "join_team" }),
    }));

  it("the limit is the database's limit 50", () => {
    expect(INCOMING_INVITATIONS_LIMIT).toBe(50);
    const list = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.list_invitations_for_me_v1"));
    expect(list).toMatch(/limit 50\b/);
  });

  it("a full (capped) read never auto-picks, even with exactly one join_platform row", () => {
    const items = [...many(INCOMING_INVITATIONS_LIMIT - 1), row({ id: "only" })];
    expect(items).toHaveLength(INCOMING_INVITATIONS_LIMIT);
    expect(pickAddressedJoinPlatform(items)).toBeNull();
  });

  it("below the cap the same single row is still picked", () => {
    const items = [...many(INCOMING_INVITATIONS_LIMIT - 2), row({ id: "only" })];
    expect(pickAddressedJoinPlatform(items)?.id).toBe("only");
  });

  it("an explicit capped flag wins over the row count", () => {
    expect(pickAddressedJoinPlatform([row({ id: "only" })], Date.now(), true)).toBeNull();
  });
});

describe("the revival matches the account's CURRENT e-mail too (review round 11)", () => {
  const helper = MIGRATION.slice(
    MIGRATION.indexOf("create or replace function public.invitation_registered_in_time_core_v1"),
    MIGRATION.indexOf("revoke all on function public.invitation_registered_in_time_v1"),
  );

  it("the invited address equals BOTH the session claim and auth.users.email (lower/trim)", () => {
    expect(helper).toMatch(
      /and lower\(trim\(i\.invited_email\)\) = lower\(trim\(coalesce\(auth\.jwt\(\) ->> 'email', ''\)\)\)/,
    );
    expect(helper).toMatch(/and lower\(trim\(i\.invited_email\)\) = lower\(trim\(coalesce\(u\.email, ''\)\)\)/);
    expect(helper).toMatch(/join auth\.users u on u\.id = auth\.uid\(\)/);
  });
});

describe("the public header keeps only the neutral owner-decision line (review round 11)", () => {
  it("no failure-scenario walkthrough for the Google branch", () => {
    expect(MIGRATION).not.toMatch(/MISTYP|mistyp/);
    expect(MIGRATION).not.toMatch(/meant for someone else/);
    expect(MIGRATION).not.toMatch(/lifetime holder/);
    expect(MIGRATION).not.toMatch(/Owner-operational risks/);
    expect(MIGRATION).toMatch(/Owner decision: Google sign-in alone does not prove mailbox control/);
  });
});

describe("review round 14: the renewal result page's sign-in marker", () => {
  it("recognises only the exact query marker", () => {
    expect(nextIsAfterRenewal("/en/dashboard/network?after=renewal")).toBe(true);
    expect(nextIsAfterRenewal("/en/dashboard/network?view=x&after=renewal#top")).toBe(true);
    expect(nextIsAfterRenewal("/en/dashboard/network")).toBe(false);
    expect(nextIsAfterRenewal("/en/dashboard/network?after=renewals")).toBe(false);
    expect(nextIsAfterRenewal("/en/dashboard/network#after=renewal")).toBe(false);
    expect(nextIsAfterRenewal(null)).toBe(false);
  });
});

describe("review round 25: a sign-in toward a focused invitation accepts nothing", () => {
  it("recognises the calendar / incoming-list focus in every shape", () => {
    const A = "11111111-2222-3333-4444-555555555555";
    expect(nextFocusesInvitation(incomingInvitationHref(A))).toBe(true);
    expect(nextFocusesInvitation(`/en${incomingInvitationHref(A)}`)).toBe(true);
    expect(nextFocusesInvitation(`/lt/dashboard/network?invitation=${A}`)).toBe(true);
    expect(nextFocusesInvitation("/lt/dashboard/network?invitation=")).toBe(true);
    expect(nextFocusesInvitation("/lt/dashboard/network?Invitation=x")).toBe(true);
    expect(nextFocusesInvitation(`/lt/dashboard/network#incoming-invitation-${A}`)).toBe(true);
    expect(nextFocusesInvitation("/lt/dashboard/network?view=pending-invitations")).toBe(true);
    expect(nextFocusesInvitation(encodeURIComponent(`/lt/dashboard/network?invitation=${A}`))).toBe(true);
    expect(nextFocusesInvitation(`/lt/dashboard/network%3Finvitation%3D${A}`)).toBe(true);
  });

  it("leaves other paths alone", () => {
    expect(nextFocusesInvitation("/en/dashboard")).toBe(false);
    expect(nextFocusesInvitation("/en/dashboard/network")).toBe(false);
    expect(nextFocusesInvitation("/en/dashboard/network?view=connections")).toBe(false);
    expect(nextFocusesInvitation("/en/dashboard/network?invitations=1")).toBe(false);
    expect(nextFocusesInvitation("/en/dashboard/network?x=invitation")).toBe(false);
    expect(nextFocusesInvitation("/en/dashboard#invitation")).toBe(false);
    expect(nextFocusesInvitation("/en/dashboard/planning")).toBe(false);
    expect(nextFocusesInvitation(null)).toBe(false);
    expect(nextFocusesInvitation(undefined)).toBe(false);
    expect(nextFocusesInvitation("%E0%A4%A")).toBe(false);
  });

  it("the sign-in retry returns before reading any addressed invitation", () => {
    const resolver = read("lib/onboarding/invited-worker-context.ts");
    const retry = resolver.slice(resolver.indexOf("export async function retryInvitedAcceptanceAtSignIn"));
    expect(retry).toMatch(/if \(nextFocusesInvitation\(nextPath\)\) return \{ kind: "none" \};/);
    expect(retry.indexOf("nextFocusesInvitation(nextPath)")).toBeGreaterThan(0);
    expect(retry.indexOf("resolveInvitedWorkerContext(null)")).toBeGreaterThan(
      retry.indexOf("nextFocusesInvitation(nextPath)"),
    );
    expect(retry.indexOf("acceptInvitedInvitation(")).toBeGreaterThan(retry.indexOf("nextFocusesInvitation(nextPath)"));
  });
});

describe("review round 26: the one invitation id a focused next names", () => {
  const A = "11111111-2222-3333-4444-555555555555";
  it("reads the top-level query id and/or the anchor", () => {
    expect(focusedInvitationIdFromNext(incomingInvitationHref(A))).toBe(A);
    expect(focusedInvitationIdFromNext(`/lt/dashboard/network?invitation=${A}`)).toBe(A);
    expect(focusedInvitationIdFromNext(`/lt/dashboard/network#incoming-invitation-${A}`)).toBe(A);
    // The value itself is decoded once (URLSearchParams), as the inbox reads it.
    expect(focusedInvitationIdFromNext(`/lt/dashboard/network?invitation=${encodeURIComponent(A)}`)).toBe(A);
    expect(focusedInvitationIdFromNext(`/lt/dashboard/network?%69nvitation=${A}`)).toBe(A);
  });
  it("review round 30: the URL is parsed first; an id inside other text is never the target", () => {
    const B = "99999999-8888-7777-6666-555555555555";
    // An encoded WHOLE path has no top-level parameter: unfocused (and
    // nextFocusesInvitation still marks it focused, so onboarding settles nothing).
    expect(focusedInvitationIdFromNext(encodeURIComponent(`/lt/dashboard/network?invitation=${A}`))).toBeNull();
    expect(nextFocusesInvitation(encodeURIComponent(`/lt/dashboard/network?invitation=${A}`))).toBe(true);
    // Dashboard search text that mentions an invitation id.
    expect(focusedInvitationIdFromNext(`/en/dashboard?q=x%26invitation%3D${B}`)).toBeNull();
    expect(focusedInvitationIdFromNext(`/en/dashboard?q=invitation%3D${B}`)).toBeNull();
    expect(focusedInvitationIdFromNext(`/en/dashboard/network%3Finvitation%3D${B}`)).toBeNull();
    expect(focusedInvitationIdFromNext(`/en/dashboard?say=%23incoming-invitation-${B}`)).toBeNull();
    // Search text beside a real top-level focus never replaces it.
    expect(focusedInvitationIdFromNext(`/en/dashboard/network?q=x%26invitation%3D${B}&invitation=${A}`)).toBe(A);
    // An absolute or protocol-relative next names its own query only.
    expect(focusedInvitationIdFromNext(`//evil.example/x?y=%26invitation%3D${B}`)).toBeNull();
  });
  it("no single readable id: null", () => {
    expect(focusedInvitationIdFromNext("/lt/dashboard/network?view=pending-invitations")).toBeNull();
    expect(focusedInvitationIdFromNext("/lt/dashboard/network?invitation=")).toBeNull();
    expect(focusedInvitationIdFromNext(`/lt/dashboard/network?invitation=${"x".repeat(65)}`)).toBeNull();
    expect(focusedInvitationIdFromNext(`/x?invitation=${A}#incoming-invitation-other`)).toBeNull();
    expect(focusedInvitationIdFromNext(`/x?invitation=${A}&invitation=other`)).toBeNull();
    expect(focusedInvitationIdFromNext(null)).toBeNull();
    expect(focusedInvitationIdFromNext("/en/dashboard")).toBeNull();
  });
  it("review round 29: a repeated invitation key is ambiguous, identical or not - the inbox rule", () => {
    expect(focusedInvitationIdFromNext(`/x?invitation=${A}&invitation=${A}`)).toBeNull();
    expect(focusedInvitationIdFromNext(`/x?view=pending-invitations&invitation=${A}&INVITATION=${A}`)).toBeNull();
    expect(focusedInvitationIdFromNext(encodeURIComponent(`/x?invitation=${A}&invitation=${A}`))).toBeNull();
    expect(focusedInvitationIdFromNext(`/x?invitation=${A}%26invitation%3D${A}`)).toBeNull();
    expect(focusedInvitationIdFromNext(`${incomingInvitationHref(A)}&invitation=${A}`)).toBeNull();
    // The inbox reads the same key through the same parser: an array is unfocused.
    expect(focusedIncomingInvitationId([A, A])).toBeNull();
    // One key plus its matching anchor stays one focused id.
    expect(focusedInvitationIdFromNext(`/x?invitation=${A}#incoming-invitation-${A}`)).toBe(A);
    const model = read("lib/invitations/model.ts");
    const fn = model.slice(model.indexOf("export function focusedInvitationIdFromNext"));
    expect(fn).toMatch(/focusedIncomingInvitationId\(values\.length === 1 \? values\[0\] : values\)/);
  });
  it("onboarding never falls back to the generic picker for a focused next", () => {
    const resolver = read("lib/onboarding/invited-worker-context.ts");
    const main = resolver.slice(
      resolver.indexOf("export async function resolveInvitedWorkerContext"),
      resolver.indexOf("export async function linkAnsweredBySamePartner"),
    );
    expect(main).toMatch(
      /if \(nextFocusesInvitation\(nextPath\)\) return resolveFocusedInvitation\(focusedInvitationIdFromNext\(nextPath\)\);/,
    );
    expect(main.indexOf("nextFocusesInvitation(nextPath)")).toBeLessThan(main.indexOf("return resolveAddressedInvitation()"));
  });
});

describe("review round 14: an abandoned onboarding draft expires", () => {
  const NOW = Date.parse("2026-12-04T12:00:00Z");
  it("is fresh within 30 days of its last save, stale after", () => {
    expect(ONBOARDING_DRAFT_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(onboardingDraftFresh(NOW, NOW)).toBe(true);
    expect(onboardingDraftFresh(NOW - ONBOARDING_DRAFT_TTL_MS, NOW)).toBe(true);
    expect(onboardingDraftFresh(NOW - ONBOARDING_DRAFT_TTL_MS - 1, NOW)).toBe(false);
  });
  it("a draft without a valid timestamp, or dated in the future, is discarded", () => {
    expect(onboardingDraftFresh(undefined, NOW)).toBe(false);
    expect(onboardingDraftFresh("2026-12-01", NOW)).toBe(false);
    expect(onboardingDraftFresh(Number.NaN, NOW)).toBe(false);
    expect(onboardingDraftFresh(NOW + 60_000, NOW)).toBe(false);
  });
});

describe("review round 15: every wizard mount sweeps expired drafts of any account", () => {
  const NOW = Date.parse("2026-12-05T12:00:00Z");
  const DAY = 24 * 60 * 60 * 1000;
  const P = "lm.onboarding.draft.v1:";
  const draft = (savedAt: unknown) => JSON.stringify({ step: 2, intents: ["work"], country: "LT", professions: null, savedAt });

  it("removes any account's draft whose valid savedAt is older than 30 days; keeps fresh ones and foreign keys", () => {
    const swept = expiredOnboardingDraftKeys(
      P,
      [
        [`${P}acct-a`, draft(NOW - ONBOARDING_DRAFT_TTL_MS - 1)],
        [`${P}acct-b`, draft(NOW - 40 * DAY)],
        [`${P}acct-c`, draft(NOW - 1000)],
        [`${P}acct-d`, draft(NOW - ONBOARDING_DRAFT_TTL_MS)],
        ["lm.other.setting", draft(NOW - 90 * DAY)],
        ["lm.onboarding.draft.v1", draft(NOW - 90 * DAY)],
      ],
      NOW,
      `${P}acct-c`,
    );
    expect(swept).toEqual([`${P}acct-a`, `${P}acct-b`]);
  });

  it("another account's draft with a missing, invalid or future savedAt is left in place", () => {
    expect(
      expiredOnboardingDraftKeys(
        P,
        [
          [`${P}x1`, draft(undefined)],
          [`${P}x2`, "{not json"],
          [`${P}x3`, null],
          [`${P}x4`, draft(NOW + 60_000)],
          [`${P}x5`, draft("2026-01-01")],
          [`${P}x6`, draft(Number.NaN)],
        ],
        NOW,
        `${P}mine`,
      ),
    ).toEqual([]);
    expect(expiredOnboardingDraftKeys("", [[`${P}x1`, draft(NOW - 90 * DAY)]], NOW)).toEqual([]);
  });

  it("the current account's own draft is removed when it is not fresh, kept when fresh", () => {
    for (const raw of [draft(undefined), "{not json", draft(NOW + 60_000), draft(NOW - 31 * DAY)]) {
      expect(expiredOnboardingDraftKeys(P, [[`${P}mine`, raw]], NOW, `${P}mine`)).toEqual([`${P}mine`]);
    }
    expect(expiredOnboardingDraftKeys(P, [[`${P}mine`, draft(NOW - DAY)]], NOW, `${P}mine`)).toEqual([]);
  });

  it("the wizard sweeps on mount, before it reads its own draft", () => {
    const wizard = read("components/app/onboarding-wizard.tsx");
    expect(wizard).toMatch(/draftRestoredRef\.current = true;\s+sweepExpiredOnboardingDrafts\(draftKey\);\s+const draft = readOnboardingDraft\(draftKey\);/);
    expect(wizard).toMatch(/expiredOnboardingDraftKeys\(prefix, entries, Date\.now\(\), current\)\) ls\.removeItem\(k\)/);
    expect(wizard).toMatch(/const prefix = `\$\{ONBOARDING_DRAFT_KEY\}:`;/);
    expect(wizard).toMatch(/const current = accountKey \? `\$\{prefix\}\$\{accountKey\}` : null;/);
  });
});

describe("review round 16", () => {
  const PAGE = read("app/[locale]/invite/[token]/page.tsx");
  const fn = (name: string, src: string = MIGRATION) => {
    const at = src.indexOf(`create or replace function public.${name}(`);
    expect(at, name).toBeGreaterThan(-1);
    return src.slice(at, src.indexOf("end $function$;", at));
  };

  it("app before migration: an unknown partner answer never picks the newest of a partner's referrals", () => {
    const older = { ...row({ id: "old", createdAt: "2026-10-23T10:00:00Z" }) };
    const newer = { ...row({ id: "new", createdAt: "2026-11-03T10:00:00Z" }) };
    // Absent (the list before 20261204070000 has no field) and null alike.
    expect(pickAddressedJoinPlatform([older, newer])).toBeNull();
    expect(
      pickAddressedJoinPlatform([
        { ...older, sameSourceAccepted: null },
        { ...newer, sameSourceAccepted: null },
      ]),
    ).toBeNull();
    // One unknown among known rows is still unknown.
    expect(
      pickAddressedJoinPlatform([
        { ...older, sameSourceAccepted: false },
        { ...newer, sameSourceAccepted: null },
      ]),
    ).toBeNull();
    // The database answered: the newest is picked, the older is then marked.
    expect(
      pickAddressedJoinPlatform([
        { ...older, sameSourceAccepted: false },
        { ...newer, sameSourceAccepted: false },
      ])?.id,
    ).toBe("new");
    expect(pickAddressedJoinPlatform([{ ...older, sameSourceAccepted: true }])).toBeNull();
  });

  it("the token door applies the partner rule to an ADDRESSLESS partner link too", () => {
    const door = fn("accept_invitation_v2");
    // The SAME helper as the read invitation_same_source_accepted_v1 (review
    // round 20): an addressless row, or an address the session matches.
    expect(door).toMatch(
      /v_addressee := coalesce\(v_type = 'join_platform' and v_slug is not null\s+and public\.invitation_session_email_matches_v1\(v_invited\), false\);/,
    );
    // The lock and the sibling answer still hang on the same flag.
    expect(door).toMatch(/if v_addressee then\s+perform pg_advisory_xact_lock\(/);
    expect(door).toMatch(/if v_addressee\s+and not public\.invitation_closed_for_acceptance_v1\(v_id, true\)\s+and exists \(/);
    // The by-id door's sibling check reads ANY accepted row of the partner,
    // addressed or not (symmetric).
    const byId = fn("accept_invitation_by_id_v2");
    const sibling = byId.slice(byId.indexOf("if not public.invitation_closed_for_acceptance_v1("), byId.indexOf("'same_source_accepted', true"));
    expect(sibling).not.toMatch(/invited_email/);
  });

  it("a revived referral can be declined, under the same rule, and is recorded", () => {
    const decline = fn("decline_invitation_v2");
    const branch = decline.slice(decline.indexOf("REGISTERED IN TIME"), decline.indexOf("if v_row.status <> 'pending' then"));
    // Round 19: the writes live in ONE shared step, also used by the by-id door.
    expect(branch).toMatch(/v_declined := public\.decline_invitation_revival_v1\(v_row\.id\);\s+if v_declined is not null then\s+return v_declined;/);
    const step = fn("decline_invitation_revival_v1");
    expect(step).toMatch(/for update;/);
    expect(step).toMatch(/v_row\.expires_at <= now\(\)\s+and v_row\.status in \('pending', 'expired'\)\s+and public\.invitation_registered_in_time_v1\(v_row\.id\)/);
    expect(step).toMatch(/values \(v_row\.id, uid, 'declined'\)/);
    expect(step).toMatch(/set status = 'declined', declined_at = now\(\)/);
    expect(step).toMatch(/'registered_in_time', true, 'previous_status', v_row\.status/);
    // The branch sits after the identity checks and before the old 'expired' answer.
    expect(decline.indexOf("email_mismatch")).toBeLessThan(decline.indexOf("REGISTERED IN TIME"));
    expect(decline.indexOf("'already_accepted'")).toBeLessThan(decline.indexOf("REGISTERED IN TIME"));
    // A declined row is never revivable again.
    expect(fn("invitation_registered_in_time_core_v1").replace("end $function$;", "")).toMatch(/and i\.declined_at is null/);
  });

  it("the decline door is guarded by its production body, and the rollback restores it exactly", () => {
    expect(MIGRATION).toMatch(
      /\('public\.decline_invitation_v2\(text\)',\s+array\['ff419d8d931e4e1f03905e6aba11a31a', 'c152e246a2a0dbe0769693f180e8b935'\]\)/,
    );
    const restored = fn("decline_invitation_v2", ROLLBACK);
    expect(restored).not.toMatch(/registered_in_time/);
    expect(restored).toMatch(/if v_row\.expires_at <= now\(\) then\s+update public\.invitations set status = 'expired'/);
    expect(ROLLBACK).toMatch(/grant execute on function public\.decline_invitation_v2\(text\) to authenticated;/);
    expect(MIGRATION).toMatch(/grant execute on function public\.decline_invitation_v2\(text\) to authenticated;/);
  });

  it("the revived invite page offers Decline next to Accept", () => {
    const revived = PAGE.slice(PAGE.indexOf(") : revivable ? ("), PAGE.indexOf(") : closed ? ("));
    expect(revived).toMatch(/<form action=\{acceptRegisteredInTimeFormAction\}>/);
    expect(revived).toMatch(/<form action=\{declineInviteFormAction\}>/);
    expect(revived).toMatch(/data-testid="invite-decline-registered-in-time"/);
    expect(revived).toMatch(/\{t\("decline"\)\}/);
  });
});

describe("review round 17", () => {
  it("onboarding: a DECLINED link takes the resolver's answer (no invitation), so the role question is shown", () => {
    const page = read("app/[locale]/onboarding/page.tsx");
    // The declined branch clears the token before any role decision is made
    // from it, and the page then takes the resolver's result.
    expect(page).toMatch(/if \(myDecision === "declined"\) \{\s*inviteToken = null;\s*tradesInvitationId = null;\s*\}/);
    const declinedAt = page.indexOf('if (myDecision === "declined")');
    expect(declinedAt).toBeGreaterThan(-1);
    expect(declinedAt).toBeLessThan(page.indexOf("impliedWorker =\n"));
    // impliedWorker from the token preview requires a token; without one the
    // resolver decides it (resolveInvitedWorkerContext answers NO_INVITATION
    // for a declined link: workerImplied false).
    expect(page).toMatch(/impliedWorker =\s+inviteToken !== null &&/);
    expect(page).toMatch(/if \(!inviteToken\) \{[\s\S]*?const invited = await resolveInvitedWorkerContext\(safeNext, tokenReads\);\s*impliedWorker = invited\.workerImplied;/);
    expect(page).toMatch(/skipRoleStep=\{impliedWorker\}/);
    const resolver = read("lib/onboarding/invited-worker-context.ts");
    expect(resolver).toMatch(/if \(myDecision === "declined"\) return NO_INVITATION;/);
  });

  it("the widened inbox and suggestions name the status set the partial address index covers", () => {
    expect(MIGRATION).toMatch(
      /create index if not exists invitations_invited_email_open_idx\s+on public\.invitations \(lower\(invited_email\)\)\s+where status in \('pending', 'expired'\);/,
    );
    expect(MIGRATION).toMatch(
      /create index if not exists audit_logs_invitation_link_retired_idx\s+on public\.audit_logs \(entity_id\)\s+where entity = 'invitations'\s+and action = 'resend_invitation_v1'\s+and \(payload ->> 'result'\) = 'link_retired';/,
    );
    for (const name of ["list_invitations_for_me_v1", "list_my_referral_context_v1"]) {
      const at = MIGRATION.indexOf(`create or replace function public.${name}(`);
      const body = MIGRATION.slice(at, MIGRATION.indexOf("$;", MIGRATION.indexOf("as $", at) + 5));
      expect(body, name).toMatch(/lower\(i\.invited_email\) = v_email[\s\S]{0,200}?and i\.status in \('pending', 'expired'\)\s+and \(\(i\.status = 'pending'/);
    }
    expect(ROLLBACK).toMatch(/drop index if exists public\.audit_logs_invitation_link_retired_idx;/);
    expect(ROLLBACK).toMatch(/drop index if exists public\.invitations_invited_email_open_idx;/);
  });

  it("the header keeps the Google branch to one neutral line", () => {
    expect(MIGRATION.match(/Owner decision: Google sign-in alone/gi)?.length).toBe(1);
    expect(MIGRATION).not.toMatch(/residual identity-proof/);
  });
});

describe("review round 19", () => {
  const fn = (name: string, src: string = MIGRATION) => {
    const at = src.indexOf(`create or replace function public.${name}(`);
    expect(at, name).toBeGreaterThan(-1);
    return src.slice(at, src.indexOf("end $function$;", at));
  };

  it("onboarding: a second referral from a partner already answered takes the resolver's answer (no invitation)", () => {
    const page = read("app/[locale]/onboarding/page.tsx");
    const at = page.indexOf("await linkAnsweredBySamePartner({");
    expect(at).toBeGreaterThan(-1);
    // Decided before any role is taken from the token preview, and it clears
    // the token and the trades source as the declined branch does.
    expect(at).toBeLessThan(page.indexOf("impliedWorker =\n"));
    expect(page.slice(at, at + 700)).toMatch(/\)\s*\{\s*inviteToken = null;\s*tradesInvitationId = null;\s*\}/);
    const resolver = read("lib/onboarding/invited-worker-context.ts");
    expect(resolver).toMatch(/await linkAnsweredBySamePartner\(\{[\s\S]*?\}\)\s*\)\s*\{\s*return NO_INVITATION;/);
    // Unknown counts as answered.
    expect(resolver).toMatch(/const answer = await readSameSourceAnswer\(link\.invitationId\);\s+[\s\S]{0,200}?if \(answer === "function_missing"\) return false;\s+return answer !== false;/);
  });

  it("a revived row is told apart by the server's dates, never the browser clock", () => {
    expect(incomingRowRevived({ expiresAt: "2026-11-01T00:00:00Z", acceptUntil: "2027-01-30T00:00:00Z" })).toBe(true);
    expect(incomingRowRevived({ expiresAt: "2099-01-01T00:00:00Z", acceptUntil: "2099-01-01T00:00:00Z" })).toBe(false);
    expect(incomingRowRevived({ expiresAt: "2099-01-01T00:00:00.000Z", acceptUntil: "2099-01-01T00:00:00+00:00" })).toBe(false);
    // The database before the migration sends no accept_until: never revived.
    expect(incomingRowRevived({ expiresAt: "2026-11-01T00:00:00Z", acceptUntil: null })).toBe(false);
    expect(incomingRowRevived({ expiresAt: null, acceptUntil: "2027-01-30T00:00:00Z" })).toBe(false);
  });

  it("the Network list offers Decline on a revived row only, through the by-id action", () => {
    const list = read("components/app/invitation-list.tsx");
    expect(list).toMatch(/\{incomingRowRevived\(row\) && \(\s*<button[\s\S]*?onClick=\{\(\) => onDecline\(row\)\}[\s\S]*?data-testid=\{`incoming-invitation-decline-\$\{row\.id\}`\}[\s\S]*?\{tPage\("decline"\)\}/);
    expect(list).toMatch(/await declineInvitationByIdAction\(\{ invitationId: row\.id, locale \}\)/);
    // Not offered on a row already answered by the same partner (that branch shows no buttons).
    const answered = list.indexOf("answeredBySamePartner(row, acceptedSources) ?");
    expect(answered).toBeGreaterThan(-1);
    expect(answered).toBeLessThan(list.indexOf("{incomingRowRevived(row) && ("));
    const actions = read("lib/invitations/actions.ts");
    expect(actions).toMatch(/rpc\("decline_invitation_by_id_v1", \{\s*p_invitation_id: input\.invitationId,/);
    expect(read("lib/security/canonical-authenticated-rpcs.ts")).toMatch(/"decline_invitation_by_id_v1",/);
  });

  it("the by-id door declines ONLY a revived row of its verified addressee, through the shared step", () => {
    const door = fn("decline_invitation_by_id_v1");
    expect(door).toMatch(/security definer/);
    expect(door).toMatch(/raise exception 'Not authenticated' using errcode = '42501'/);
    expect(door).toMatch(/if not public\.session_email_verified_v1\(\) then\s+return jsonb_build_object\('outcome', 'email_unverified'\);/);
    expect(door).toMatch(/where id = p_invitation_id\s+for update;/);
    // Never an addressless link; only the session's own address.
    expect(door).toMatch(/nullif\(trim\(coalesce\(v_row\.invited_email, ''\)\), ''\) is null\s+or not public\.invitation_session_email_matches_v1\(v_row\.invited_email\)/);
    expect(door.indexOf("'already_accepted'")).toBeLessThan(door.indexOf("decline_invitation_revival_v1"));
    expect(door).toMatch(/v_declined := public\.decline_invitation_revival_v1\(v_row\.id\);/);
    // Nothing else is written by the door itself.
    expect(door).not.toMatch(/insert into|update public\./);
    expect(MIGRATION).toMatch(/revoke all on function public\.decline_invitation_by_id_v1\(uuid\) from public, anon;\s+grant execute on function public\.decline_invitation_by_id_v1\(uuid\) to authenticated;/);
    expect(MIGRATION).toMatch(/revoke all on function public\.decline_invitation_revival_v1\(uuid\) from public, anon, authenticated;/);
    expect(fn("decline_invitation_revival_v1")).not.toMatch(/security definer/);
  });

  it("the rollback drops the door and the shared step", () => {
    expect(ROLLBACK).toMatch(/drop function if exists public\.decline_invitation_by_id_v1\(uuid\);/);
    expect(ROLLBACK).toMatch(/drop function if exists public\.decline_invitation_revival_v1\(uuid\);/);
  });
});

describe("review round 20", () => {
  const fnOf = (name: string) => {
    const start = MIGRATION.indexOf(`create or replace function public.${name}(`);
    expect(start, name).toBeGreaterThanOrEqual(0);
    return MIGRATION.slice(start, MIGRATION.indexOf("$function$;", start) + 11);
  };

  it("the by-id door takes p_allow_revival (default false); only true runs the revival step", () => {
    expect(MIGRATION).toMatch(
      /create or replace function public\.accept_invitation_by_id_v2\(\s+p_invitation_id uuid,\s+p_allow_revival boolean default false\)/,
    );
    const door = fnOf("accept_invitation_by_id_v2");
    // The revival step runs ONLY under the flag; the live core (row lock,
    // 'expired' for a lapsed row) answers otherwise.
    const revival = door.indexOf("v_revived := public.accept_invitation_revival_v1(p_invitation_id);");
    expect(door.lastIndexOf("if coalesce(p_allow_revival, false) then", revival)).toBeGreaterThan(-1);
    expect(door.match(/accept_invitation_revival_v1/g)).toHaveLength(1);
    // The one-argument door is dropped only after its md5 guard and a
    // dependency guard; the new one keeps its production ACL exactly.
    const guard = MIGRATION.indexOf("md5(p.prosrc) = any (r.ok)");
    const dep = MIGRATION.indexOf("'public.accept_invitation_by_id_v2(uuid)'::regprocedure");
    const drop = MIGRATION.indexOf("drop function if exists public.accept_invitation_by_id_v2(uuid);");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(dep);
    expect(dep).toBeLessThan(drop);
    expect(MIGRATION).toContain(
      "revoke all on function public.accept_invitation_by_id_v2(uuid, boolean) from public, anon, service_role;",
    );
    expect(MIGRATION).toContain("grant execute on function public.accept_invitation_by_id_v2(uuid, boolean) to authenticated;");
    // The rollback drops the two-argument door before restoring the one-argument one.
    const rbDrop = ROLLBACK.indexOf("drop function if exists public.accept_invitation_by_id_v2(uuid, boolean);");
    expect(rbDrop).toBeGreaterThan(-1);
    expect(rbDrop).toBeLessThan(ROLLBACK.indexOf("create or replace function public.accept_invitation_by_id_v2(p_invitation_id uuid)"));
    expect(ROLLBACK).toContain(
      "revoke all on function public.accept_invitation_by_id_v2(uuid) from public, anon, service_role;",
    );
  });

  it("the by-id door is safe by default: a one-argument call never revives (review round 21)", () => {
    const door = fnOf("accept_invitation_by_id_v2");
    expect(door).toContain("p_allow_revival boolean default false)");
    expect(door).toMatch(/if coalesce\(p_allow_revival, false\) then\s+v_revived := public\.accept_invitation_revival_v1\(p_invitation_id\);/);
    expect(door).not.toMatch(/default true/);
    const actions = read("lib/invitations/actions.ts");
    expect(actions).toMatch(
      /input\.allowRevival === true\s+\? \{ p_invitation_id: input\.invitationId, p_allow_revival: true \}\s+: \{ p_invitation_id: input\.invitationId \}/,
    );
    const ctx = read("lib/onboarding/invited-worker-context.ts");
    expect(ctx).toMatch(/allowRevival: opts\.surface === "onboarding",/);
  });

  it("the duplicate-partner read and the token door use the SAME e-mail rule", () => {
    const sameRead = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.invitation_same_source_accepted_v1"),
      MIGRATION.indexOf("revoke all on function public.invitation_same_source_accepted_v1"),
    );
    expect(sameRead).toMatch(/and i\.invitation_type = 'join_platform'/);
    expect(sameRead).toMatch(/and public\.invitation_session_email_matches_v1\(i\.invited_email\)/);
    expect(sameRead).not.toMatch(/session_email_verified_v1/);
    expect(fnOf("accept_invitation_v2")).toMatch(/public\.invitation_session_email_matches_v1\(v_invited\)/);
  });
});
