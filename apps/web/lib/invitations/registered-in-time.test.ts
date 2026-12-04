import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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

const row = (over: Partial<{ id: string; invitationType: string; externalSourceSlug: string | null; createdAt: string }> = {}) => ({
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

  it("onboarding and completeOnboarding both fall back to the addressed invitation", () => {
    const resolver = read("lib/onboarding/invited-worker-context.ts");
    expect(resolver).toMatch(/tokenInvitationLapsed\(preview\.preview\)\) \{\n\s*return resolveAddressedInvitation\(\);/);
    const page = read("app/[locale]/onboarding/page.tsx");
    expect(page).toMatch(/tokenInvitationLapsed\(preview\.preview\)\) inviteToken = null;/);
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
    expect(helper).toMatch(/join auth\.users u on u\.id = auth\.uid\(\)/);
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
    expect(accept).toMatch(/on conflict \(invitation_id, profile_id\) do update/);
    expect(accept).toMatch(/'registered_in_time', true/);
    // The e-mail boundary checks stay ahead of the new branch.
    expect(accept.indexOf("'email_unverified'")).toBeLessThan(accept.indexOf("invitation_registered_in_time_v1"));
    expect(accept.indexOf("'not_found'")).toBeLessThan(accept.indexOf("invitation_registered_in_time_v1"));
    expect(accept).toMatch(/return public\.accept_invitation_apply_v2\(p_invitation_id, uid\);/);
  });

  it("ships a rollback that restores the three functions and drops the rule", () => {
    expect(ROLLBACK).toMatch(/drop function if exists public\.invitation_registered_in_time_v1\(uuid\);/);
    expect(ROLLBACK).not.toMatch(/invitation_registered_in_time_v1\(i\.id\)/);
    expect(ROLLBACK).toMatch(/and i\.expires_at > now\(\)/);
    expect(ROLLBACK).toContain("create or replace function public.accept_invitation_by_id_v2");
  });
});
