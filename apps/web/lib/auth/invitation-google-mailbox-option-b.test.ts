import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * OWNER DECISION 2026-12-07 (PR #4003, option B): a Google sign-in by itself
 * does NOT prove control of the invited mailbox. When the proof is not
 * sufficient, the EXISTING one-time e-mail confirmation is used - the same
 * request (`request_email_verification_v1`), the same mailed one-time link
 * (`signInWithOtp`, `shouldCreateUser: false`) and the same confirmation
 * (`confirm_my_email_v1()` in the callback's `flow=verify_email`). No new
 * mechanism. The database half (no receipt, no details, no acceptance before
 * the confirmation; accepted once after it) is the lifecycle proof LC7 in
 * scripts/db-proof/invitation-lifecycle-v1.sql.
 */

const rpcMock = vi.fn();
const getUserMock = vi.fn();
const otpMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: getUserMock, signInWithOtp: otpMock },
    rpc: rpcMock,
  })),
}));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ host: "labourmarket.ai", "x-forwarded-proto": "https" })),
}));

import { requestEmailVerificationAction } from "@/lib/auth/email-verification-actions";

const WEB = join(__dirname, "..", "..");
const MIGRATION = join(
  WEB, "..", "..", "supabase", "migrations", "20261204130000_invitation_registered_in_time_v1.sql",
);
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

beforeEach(() => {
  rpcMock.mockReset();
  getUserMock.mockReset();
  otpMock.mockReset();
  getUserMock.mockResolvedValue({ data: { user: { id: "u-google" } } });
  otpMock.mockResolvedValue({ error: null });
});

describe("option B: insufficient Google proof falls back to the existing one-time e-mail confirmation", () => {
  it("a Google account the database does not accept as mailbox proof is sent the ordinary one-time link", async () => {
    // The ordinary request would answer already_verified for a provider-verified
    // account; the invitation request asks for the mailbox challenge instead.
    rpcMock.mockResolvedValue({ data: { outcome: "requested", email: "person@example.test" }, error: null });
    const r = await requestEmailVerificationAction({
      locale: "en", invitation: true, next: "/dashboard/network?view=pending-invitations",
    });
    expect(r).toEqual({ status: "ok", outcome: "sent", email: "person@example.test" });
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith("request_email_verification_v1", { p_invitation: true });
    // The SAME one-time link as every other mailbox proof: no account creation,
    // the address the database returned, the existing verify_email return.
    expect(otpMock).toHaveBeenCalledTimes(1);
    const arg = otpMock.mock.calls[0][0];
    expect(arg.email).toBe("person@example.test");
    expect(arg.options.shouldCreateUser).toBe(false);
    expect(String(arg.options.emailRedirectTo)).toContain("flow=verify_email");
  });

  it("nothing is mailed and nothing is claimed when the database does not ask for the challenge", async () => {
    rpcMock.mockResolvedValue({ data: { outcome: "already_verified", email: "person@example.test" }, error: null });
    const r = await requestEmailVerificationAction({ locale: "en", invitation: true });
    expect(r).toEqual({ status: "ok", outcome: "already_verified", email: "person@example.test" });
    expect(otpMock).not.toHaveBeenCalled();
  });

  it("an older database without the invitation request uses the ordinary request (it cannot revive rows)", async () => {
    rpcMock
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } })
      .mockResolvedValueOnce({ data: { outcome: "already_verified" }, error: null });
    await requestEmailVerificationAction({ locale: "en", invitation: true });
    expect(rpcMock.mock.calls).toEqual([
      ["request_email_verification_v1", { p_invitation: true }],
      ["request_email_verification_v1"],
    ]);
  });

  it("other flows keep the ordinary request", async () => {
    rpcMock.mockResolvedValue({ data: { outcome: "already_verified" }, error: null });
    await requestEmailVerificationAction({ locale: "en" });
    expect(rpcMock).toHaveBeenCalledExactlyOnceWith("request_email_verification_v1");
  });
});

describe("option B: the invitation surfaces offer that existing confirmation, never a bypass", () => {
  it("the proof prompt defaults to the invitation request", () => {
    const src = strip(readFileSync(join(WEB, "components", "app", "verify-email-prompt.tsx"), "utf8"));
    expect(src).toMatch(/variant = "invitations"/);
    expect(src).toContain('requestEmailVerificationAction({ locale, next, invitation: variant === "invitations" })');
  });

  it("the invite link page shows the prompt (row id only) when the database asks for the proof", () => {
    const src = strip(readFileSync(join(WEB, "app", "[locale]", "invite", "[token]", "page.tsx"), "utf8"));
    expect(src).toMatch(/preview\.outcome === "email_unverified" && preview\.invitation_id\)[\s\S]{0,300}<VerifyEmailPrompt locale=\{locale\} next=\{incomingInvitationsReturnPath\(preview\.invitation_id\)\}/);
  });

  it("the Google callback only asks the database; it never calls the ordinary confirmation for Google", () => {
    const src = strip(readFileSync(join(WEB, "app", "[locale]", "auth", "callback", "route.ts"), "utf8"));
    const google = src.slice(src.indexOf('identity.provider === "google"'));
    // PR #4007 moved this block into the shared post-sign-in step (one
    // indentation level less): end at the first closing pair at any indent.
    const block = google.slice(0, google.search(/\}\n\s*\}/) + 1);
    expect(block).toContain('rpc("confirm_my_email_v1", { p_invitation_google: true })');
    expect(block).not.toMatch(/rpc\(\s*"confirm_my_email_v1"\s*\)/);
  });
});

describe("option B in the SQL: Google is proof only where Google is authoritative, else the session's mailbox proof", () => {
  const sql = readFileSync(MIGRATION, "utf8");

  it("the header records the owner decision", () => {
    expect(sql).toContain("Owner decision: Google sign-in alone does not prove mailbox control.");
    expect(sql).toContain("An ambiguous assertion goes through the existing one-time verification.");
  });

  it("a Google identity counts only for Gmail or a signed hosted-domain claim, as the first identity of a current OAuth session", () => {
    const fn = sql.slice(sql.indexOf("create or replace function public.invitation_google_identity_v1"));
    const body = fn.slice(0, fn.indexOf("$$;"));
    expect(body).toContain("ai.provider = 'google'");
    expect(body).toContain("ai.identity_data -> 'email_verified' = 'true'::jsonb");
    expect(body).toMatch(/like '%@gmail\.com'\s+or \(jsonb_typeof\(ai\.identity_data #> '\{custom_claims,hd\}'\) = 'string'/);
    expect(body).toContain("a ->> 'method' = 'oauth'");
  });

  it("otherwise the invitation needs this session's mailbox_proof from the existing confirmation", () => {
    const fn = sql.slice(sql.indexOf("create or replace function public.invitation_mailbox_current_v1"));
    const body = fn.slice(0, fn.indexOf("$$;"));
    expect(body).toContain("public.invitation_google_identity_v1(true) is not null");
    expect(body).toContain("v.method = 'mailbox_proof'");
    expect(body).toContain("v.invitation_proof_session::text = auth.jwt() ->> 'session_id'");
  });

  it("the invitation request reuses the existing request table and the ordinary request", () => {
    const fn = sql.slice(sql.indexOf("create or replace function public.request_email_verification_v1(p_invitation boolean)"));
    const body = fn.slice(0, fn.indexOf("$$;"));
    expect(body).toContain("return public.request_email_verification_v1();");
    expect(body).toContain("insert into public.email_verification_requests_v1");
    expect(body).not.toMatch(/insert into public\.email_verifications_v1/);
  });

  it("a Google receipt never writes a verification", () => {
    const fn = sql.slice(sql.indexOf("create or replace function public.confirm_my_email_v1(p_invitation_google boolean)"));
    const body = fn.slice(0, fn.indexOf("$$;"));
    expect(body).not.toMatch(/email_verifications_v1/);
    expect(body).toContain("'invitation_google_verified'");
  });
});
