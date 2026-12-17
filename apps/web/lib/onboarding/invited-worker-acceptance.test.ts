import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P1 (2026-11-30): the invitation a person came through is accepted ON THE
 * SERVER — at the onboarding finish with or without the token, and again at
 * the next sign-in when it is still pending. A failure is recorded with the
 * database's own reason code and never throws.
 */
vi.mock("server-only", () => ({}));

const { acceptByToken, acceptById, listMine, byId, preview, decision, record, funnel, rpc, sameSource } = vi.hoisted(() => ({
  rpc: vi.fn(),
  byId: vi.fn(),
  sameSource: vi.fn(),
  record: vi.fn(),
  acceptByToken: vi.fn(),
  acceptById: vi.fn(),
  listMine: vi.fn(),
  preview: vi.fn(),
  decision: vi.fn(),
  funnel: vi.fn(),
}));
vi.mock("@/lib/invitations/actions", () => ({
  acceptInvitationAction: (...a: unknown[]) => acceptByToken(...a),
  acceptInvitationByIdAction: (...a: unknown[]) => acceptById(...a),
}));
vi.mock("@/lib/invitations/network", () => ({
  listInvitationsForMe: () => listMine(),
  readIncomingInvitationById: (...a: unknown[]) => byId(...a),
  readSameSourceAnswer: (...a: unknown[]) => sameSource(...a),
}));
vi.mock("@/lib/invitations/public-preview", () => ({
  readPublicInvitationPreview: (...a: unknown[]) => preview(...a),
}));
vi.mock("@/lib/invitations/my-decision", () => ({
  readMyInvitationDecision: () => decision(),
  readMyInvitationRecord: () => record(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: (...a: unknown[]) => rpc(...a) }),
}));
vi.mock("@/lib/telemetry/server-funnel", () => ({
  emitServerFunnelEvent: (...a: unknown[]) => funnel(...a),
}));

import {
  acceptInvitedInvitation,
  linkAnsweredBySamePartner,
  resolveInvitedWorkerContext,
  retryInvitedAcceptanceAtSignIn,
  signInMayAccept,
  type InvitedWorkerContext,
} from "./invited-worker-context";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUv0123456789_-xyzXYZab";
const NEXT = `/en/invite/${TOKEN}`;

function partnerPreview(invitationType = "join_platform") {
  preview.mockResolvedValue({
    kind: "ok",
    preview: {
      invitationType,
      externalSourceSlug: "nonstop",
      organizationName: null,
      status: "pending",
      expiresAt: "2099-01-01T00:00:00Z",
    },
  });
}

function mine(
  items: Array<{
    id: string;
    invitationType: string;
    externalSourceSlug?: string | null;
    createdAt?: string;
    expiresAt?: string;
  }>,
) {
  listMine.mockResolvedValue({ status: "ok", items });
}

beforeEach(() => {
  for (const m of [acceptByToken, acceptById, listMine, byId, preview, decision, record, funnel, rpc, sameSource]) m.mockReset();
  decision.mockResolvedValue(null);
  // The database's same-partner answer for the link's own id: no other
  // referral from the partner accepted. No id -> unknown (null), as the
  // real reader answers (review round 19).
  sameSource.mockImplementation(async (id: string | null) => (id ? false : null));
  // The signed-in read of the link answers for its addressee (its id).
  record.mockResolvedValue({ decision: null, invitationId: "link-own-id" });
});

describe("onboarding finish — token present (?next=/invite/<token>)", () => {
  it("accepts through the token door on the server (the case that used to rely on the browser only)", async () => {
    partnerPreview();
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const invited = await resolveInvitedWorkerContext(NEXT);
    expect(invited).toMatchObject({ inviteToken: TOKEN, addressedInvitationId: null, workerImplied: true });
    const r = await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" });
    expect(r).toEqual({ kind: "accepted", outcome: "accepted" });
    expect(acceptByToken).toHaveBeenCalledWith(expect.objectContaining({ token: TOKEN, noticeSurface: "onboarding" }));
    expect(acceptById).not.toHaveBeenCalled();
    expect(funnel).not.toHaveBeenCalled();
  });

  it("is idempotent: the wizard already accepted it → already_accepted, nothing recorded as a failure", async () => {
    partnerPreview();
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "already_accepted" });
    const r = await acceptInvitedInvitation(await resolveInvitedWorkerContext(NEXT), {
      locale: "en",
      surface: "onboarding",
    });
    expect(r).toEqual({ kind: "accepted", outcome: "already_accepted" });
    expect(funnel).not.toHaveBeenCalled();
  });

  it("a refusal is recorded with the database's reason code (result error) and does not throw", async () => {
    partnerPreview();
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "email_mismatch" });
    const r = await acceptInvitedInvitation(await resolveInvitedWorkerContext(NEXT), {
      locale: "en",
      surface: "onboarding",
    });
    expect(r).toEqual({ kind: "failed", reason: "email_mismatch" });
    expect(funnel).toHaveBeenCalledWith(
      "invitation_accept_failed",
      expect.objectContaining({
        result: "error",
        errorCode: "email_mismatch",
        metadata: expect.objectContaining({ surface: "onboarding", step: "token", entity_type: "join_platform", success: false }),
      }),
    );
  });

  it("an exception becomes reason 'exception', never a thrown error", async () => {
    partnerPreview();
    acceptByToken.mockRejectedValue(new Error("boom"));
    const r = await acceptInvitedInvitation(await resolveInvitedWorkerContext(NEXT), {
      locale: "en",
      surface: "onboarding",
    });
    expect(r).toEqual({ kind: "failed", reason: "exception" });
    expect(funnel).toHaveBeenCalledWith("invitation_accept_failed", expect.objectContaining({ errorCode: "exception" }));
  });
});

describe("onboarding finish — no token (mail opened elsewhere, plain signup)", () => {
  it("accepts the one join_platform invitation for the verified address through the by-id door", async () => {
    mine([{ id: "inv-1", invitationType: "join_platform", externalSourceSlug: "nonstop" }]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const invited = await resolveInvitedWorkerContext(null);
    expect(invited).toMatchObject({ inviteToken: null, addressedInvitationId: "inv-1", invitationType: "join_platform" });
    const r = await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" });
    expect(r.kind).toBe("accepted");
    expect(acceptById).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv-1", noticeSurface: "onboarding", allowRevival: true }));
  });

  it("an unproven mailbox finds nothing and accepts nothing (the verified-email boundary is unchanged)", async () => {
    listMine.mockResolvedValue({ status: "email_unverified" });
    const invited = await resolveInvitedWorkerContext(null);
    const r = await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" });
    expect(r).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
    expect(funnel).not.toHaveBeenCalled();
  });

  it("a by-id refusal is recorded with its reason and retried later", async () => {
    mine([{ id: "inv-1", invitationType: "join_platform", externalSourceSlug: "nonstop" }]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "expired" });
    const r = await acceptInvitedInvitation(await resolveInvitedWorkerContext(null), {
      locale: "en",
      surface: "onboarding",
    });
    expect(r).toEqual({ kind: "failed", reason: "expired" });
    expect(funnel).toHaveBeenCalledWith(
      "invitation_accept_failed",
      expect.objectContaining({ errorCode: "expired", metadata: expect.objectContaining({ step: "addressed" }) }),
    );
  });
});

describe("retry at the next sign-in (onboarded person) — review M1", () => {
  const INVITED_AT = "2026-11-10T10:00:00Z";
  const ACCOUNT_AFTER = "2026-11-10T10:30:00Z";
  const ACCOUNT_BEFORE = "2026-01-01T00:00:00Z";

  it("a partner join_platform referral addressed to me, older than my account, is accepted", async () => {
    mine([{ id: "inv-9", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: INVITED_AT }]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const r = await retryInvitedAcceptanceAtSignIn("en", ACCOUNT_AFTER);
    expect(r.kind).toBe("accepted");
    expect(acceptById).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv-9", noticeSurface: "network" }));
    // A LIVE row only (review rounds 20 and 21): the sign-in never asks for a
    // revival, so the database's default refuses one itself.
    expect(acceptById).toHaveBeenCalledWith(expect.objectContaining({ allowRevival: false }));
  });

  it("a row that lapses between the app's date check and the call is not accepted at sign-in (review round 20)", async () => {
    // Live when the app read it; the database (live-only door) finds it lapsed.
    mine([{ id: "inv-9", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: INVITED_AT, expiresAt: "2099-01-01T00:00:00Z" }]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "expired" });
    const r = await retryInvitedAcceptanceAtSignIn("en", ACCOUNT_AFTER);
    expect(r).toEqual({ kind: "failed", reason: "expired" });
    expect(acceptById).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv-9", allowRevival: false }));
  });

  it("a person-to-person join_platform invite (no partner source) is NOT accepted at sign-in", async () => {
    mine([{ id: "inv-p", invitationType: "join_platform", externalSourceSlug: null, createdAt: INVITED_AT }]);
    const r = await retryInvitedAcceptanceAtSignIn("en", ACCOUNT_AFTER);
    expect(r).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
    expect(acceptByToken).not.toHaveBeenCalled();
  });

  it("a campaign / shareable link is NOT accepted at sign-in — the token is never used there", async () => {
    // No addressed row (a shareable multi-use link has no invited address).
    mine([]);
    partnerPreview();
    const r = await retryInvitedAcceptanceAtSignIn("en", ACCOUNT_AFTER);
    expect(r).toEqual({ kind: "none" });
    expect(acceptByToken).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it("the token path never accepts at sign-in, even for a partner join_platform link", async () => {
    partnerPreview();
    const invited = await resolveInvitedWorkerContext(NEXT);
    const r = await acceptInvitedInvitation(invited, { locale: "en", surface: "login", accountCreatedAt: ACCOUNT_AFTER });
    expect(r).toEqual({ kind: "none" });
    expect(acceptByToken).not.toHaveBeenCalled();
  });

  it("a referral created AFTER the account (somebody already registered on their own) is NOT accepted", async () => {
    mine([{ id: "inv-9", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: INVITED_AT }]);
    const r = await retryInvitedAcceptanceAtSignIn("en", ACCOUNT_BEFORE);
    expect(r).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("an unknown account creation time accepts nothing", async () => {
    mine([{ id: "inv-9", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: INVITED_AT }]);
    expect(await retryInvitedAcceptanceAtSignIn("en", null)).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("onboarding behaviour is unchanged: a person-to-person join_platform invite IS accepted at the onboarding finish", async () => {
    mine([{ id: "inv-p", invitationType: "join_platform", externalSourceSlug: null, createdAt: INVITED_AT }]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const r = await acceptInvitedInvitation(await resolveInvitedWorkerContext(null), { locale: "en", surface: "onboarding" });
    expect(r.kind).toBe("accepted");
  });

  it("a read failure never throws", async () => {
    listMine.mockRejectedValue(new Error("down"));
    await expect(retryInvitedAcceptanceAtSignIn("en", ACCOUNT_AFTER)).resolves.toEqual({ kind: "none" });
  });
});

describe("a LAPSED link accepts only its OWN invitation, never another one (review P1, 2026-12-04)", () => {
  function lapsedPreview() {
    preview.mockResolvedValue({
      kind: "ok",
      preview: {
        invitationType: "join_platform",
        externalSourceSlug: "nonstop",
        organizationName: null,
        status: "expired",
        expiresAt: "2026-11-01T00:00:00Z",
      },
    });
  }

  it("the link's own invitation, registered in time, is asked for BY ID and accepted BY ITS TOKEN (review round 7)", async () => {
    lapsedPreview();
    record.mockResolvedValue({ decision: null, invitationId: "own" });
    rpc.mockResolvedValue({ data: true, error: null });
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const invited = await resolveInvitedWorkerContext(NEXT);
    expect(rpc).toHaveBeenCalledWith("invitation_registered_in_time_v1", { p_invitation_id: "own" });
    // Never searched for in the capped list (review P2).
    expect(listMine).not.toHaveBeenCalled();
    expect(invited).toMatchObject({
      inviteToken: null,
      addressedInvitationId: "own",
      lapsedLinkToken: TOKEN,
      workerImplied: true,
    });
    await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" });
    // The token door re-checks the token hash under the row lock: never the id.
    expect(acceptByToken).toHaveBeenCalledWith(expect.objectContaining({ token: TOKEN, noticeSurface: "onboarding" }));
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("a token rotated between the preview and the accept: the token door answers not_found, nothing by id (review round 7)", async () => {
    lapsedPreview();
    record.mockResolvedValue({ decision: null, invitationId: "own" });
    rpc.mockResolvedValue({ data: true, error: null });
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "not_found" });
    const invited = await resolveInvitedWorkerContext(NEXT);
    const r = await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" });
    expect(r).toEqual({ kind: "failed", reason: "not_found" });
    expect(acceptById).not.toHaveBeenCalled();
    expect(funnel).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorCode: "not_found", metadata: expect.objectContaining({ step: "token" }) }),
    );
  });

  it("partner A's lapsed link with partner B's live referral: nothing is accepted, B is not substituted", async () => {
    lapsedPreview();
    record.mockResolvedValue({ decision: null, invitationId: "own-a" });
    // A is not registered in time; B is live and alone on the list.
    rpc.mockResolvedValue({ data: false, error: null });
    mine([{ id: "live-b", invitationType: "join_platform", externalSourceSlug: "partner-b" }]);
    const invited = await resolveInvitedWorkerContext(NEXT);
    expect(invited).toMatchObject({ inviteToken: null, addressedInvitationId: null, workerImplied: false });
    expect(await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" })).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
    expect(acceptByToken).not.toHaveBeenCalled();
  });

  it("an unreadable rule revives nothing", async () => {
    lapsedPreview();
    record.mockResolvedValue({ decision: null, invitationId: "own" });
    rpc.mockResolvedValue({ data: null, error: { code: "42883" } });
    const invited = await resolveInvitedWorkerContext(NEXT);
    expect(invited).toMatchObject({ addressedInvitationId: null, workerImplied: false });
  });

  it("a link the caller is not the addressee of (no id) accepts nothing and asks nothing", async () => {
    lapsedPreview();
    record.mockResolvedValue({ decision: null, invitationId: null });
    const invited = await resolveInvitedWorkerContext(NEXT);
    expect(invited).toMatchObject({ inviteToken: null, addressedInvitationId: null, workerImplied: false });
    expect(listMine).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("an organization link the caller ACCEPTED before it expired keeps its worker context (review P1)", async () => {
    preview.mockResolvedValue({
      kind: "ok",
      preview: {
        invitationType: "join_organization",
        externalSourceSlug: null,
        organizationName: "Acme",
        status: "expired",
        expiresAt: "2026-11-01T00:00:00Z",
      },
    });
    record.mockResolvedValue({ decision: "accepted", invitationId: "org-inv" });
    const invited = await resolveInvitedWorkerContext(NEXT);
    // Not treated as lapsed: the token context stays, and the role picker
    // (which could create a second company) is skipped.
    expect(invited).toMatchObject({ inviteToken: TOKEN, workerImplied: true });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("a SIGN-IN from a specific link considers only that link (review round 3, 2026-12-04)", () => {
  const ACCOUNT = "2026-10-20T00:00:00Z";
  function lapsedPreview() {
    preview.mockResolvedValue({
      kind: "ok",
      preview: {
        invitationType: "join_platform",
        externalSourceSlug: "nonstop",
        organizationName: null,
        status: "expired",
        expiresAt: "2026-11-01T00:00:00Z",
      },
    });
  }

  // The signed-in read carries the invitation's own fields (review round 13).
  const LAPSED_FIELDS = {
    invitationType: "join_platform",
    externalSourceSlug: "nonstop",
    status: "expired",
    expiresAt: "2026-11-01T00:00:00Z",
  };

  it("expired link A, not registered in time, with referral B on my list: NOTHING is accepted", async () => {
    lapsedPreview();
    record.mockResolvedValue({ decision: null, invitationId: "own-a", ...LAPSED_FIELDS });
    rpc.mockResolvedValue({ data: false, error: null });
    mine([{ id: "b", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-01T00:00:00Z" }]);
    expect(await retryInvitedAcceptanceAtSignIn("en", ACCOUNT, NEXT)).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
    expect(acceptByToken).not.toHaveBeenCalled();
    expect(listMine).not.toHaveBeenCalled();
  });

  it("expired link A, registered in time: the sign-in accepts NOTHING; A's page offers Accept and Decline (review round 18)", async () => {
    lapsedPreview();
    record.mockResolvedValue({ decision: null, invitationId: "own-a", ...LAPSED_FIELDS });
    rpc.mockResolvedValue({ data: true, error: null });
    mine([{ id: "b", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-01T00:00:00Z" }]);
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "accepted" });
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    expect(await retryInvitedAcceptanceAtSignIn("en", ACCOUNT, NEXT)).toEqual({ kind: "none" });
    expect(acceptByToken).not.toHaveBeenCalled();
    expect(acceptById).not.toHaveBeenCalled();
    expect(listMine).not.toHaveBeenCalled();
    expect(funnel).not.toHaveBeenCalled();
  });

  it("a LIVE link accepts nothing at sign-in (its page has the button), and B is not taken either", async () => {
    partnerPreview();
    record.mockResolvedValue({
      decision: null,
      invitationId: "own-a",
      ...LAPSED_FIELDS,
      status: "pending",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mine([{ id: "b", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-01T00:00:00Z" }]);
    expect(await retryInvitedAcceptanceAtSignIn("en", ACCOUNT, NEXT)).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
    expect(acceptByToken).not.toHaveBeenCalled();
  });

  it("a sign-in never calls the counting public preview (review round 13)", async () => {
    // Live link: no open is counted, nothing is accepted.
    partnerPreview();
    record.mockResolvedValue({ decision: null, invitationId: "own-a", ...LAPSED_FIELDS, status: "pending", expiresAt: "2099-01-01T00:00:00Z" });
    expect(await retryInvitedAcceptanceAtSignIn("en", ACCOUNT, NEXT)).toEqual({ kind: "none" });
    // Lapsed link registered in time: left to its page (review round 18).
    record.mockResolvedValue({ decision: null, invitationId: "own-a", ...LAPSED_FIELDS });
    rpc.mockResolvedValue({ data: true, error: null });
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "accepted" });
    expect(await retryInvitedAcceptanceAtSignIn("en", ACCOUNT, NEXT)).toEqual({ kind: "none" });
    // Addressed to someone else (no id, no fields) or already accepted: nothing.
    record.mockResolvedValue({ decision: null, invitationId: null });
    expect(await retryInvitedAcceptanceAtSignIn("en", ACCOUNT, NEXT)).toEqual({ kind: "none" });
    record.mockResolvedValue({ decision: "accepted", invitationId: "own-a", ...LAPSED_FIELDS });
    expect(await retryInvitedAcceptanceAtSignIn("en", ACCOUNT, NEXT)).toEqual({ kind: "none" });
    expect(preview).not.toHaveBeenCalled();
    expect(acceptByToken).not.toHaveBeenCalled();
  });

  it("a link whose token cannot be read accepts nothing (no fallback to my list)", async () => {
    mine([{ id: "b", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-01T00:00:00Z" }]);
    expect(await retryInvitedAcceptanceAtSignIn("en", ACCOUNT, "/en/invite/short")).toEqual({ kind: "none" });
    expect(listMine).not.toHaveBeenCalled();
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("without a link the addressed retry is unchanged", async () => {
    mine([{ id: "b", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-01T00:00:00Z" }]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    expect((await retryInvitedAcceptanceAtSignIn("en", ACCOUNT, "/en/dashboard")).kind).toBe("accepted");
    expect(acceptById).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "b" }));
  });

  const ctx = (over: Partial<InvitedWorkerContext> = {}): InvitedWorkerContext => ({
    inviteToken: null,
    addressedInvitationId: "inv-a",
    invitationType: "join_platform",
    externalSourceSlug: "nonstop",
    invitationCreatedAt: null,
    workerImplied: true,
    ...over,
  });
  it("signInMayAccept: only the account-age rule, never an override (review round 18)", () => {
    const created = { invitationCreatedAt: "2026-10-01T00:00:00Z" };
    expect(signInMayAccept(ctx(), ACCOUNT)).toBe(false);
    expect(signInMayAccept(ctx(created), ACCOUNT)).toBe(true);
    expect(signInMayAccept(ctx(created), "2026-09-01T00:00:00Z")).toBe(false);
    expect(signInMayAccept(ctx({ ...created, inviteToken: "tok" }), ACCOUNT)).toBe(false);
    expect(signInMayAccept(ctx({ ...created, externalSourceSlug: null }), ACCOUNT)).toBe(false);
    expect(signInMayAccept(ctx({ ...created, invitationType: "join_team" }), ACCOUNT)).toBe(false);
    expect(signInMayAccept(ctx({ ...created, addressedInvitationId: null }), ACCOUNT)).toBe(false);
  });
});

describe("review round 5: the explicit link and the revivable retry", () => {
  const LAPSED = "2026-11-01T00:00:00Z";
  function lapsedPreview() {
    preview.mockResolvedValue({
      kind: "ok",
      preview: {
        invitationType: "join_platform",
        externalSourceSlug: "nonstop",
        organizationName: null,
        status: "expired",
        expiresAt: LAPSED,
      },
    });
  }

  it("a link with a query string (?notice=expired) is still the link: its own invitation, never my list", async () => {
    lapsedPreview();
    record.mockResolvedValue({ decision: null, invitationId: "own" });
    rpc.mockResolvedValue({ data: true, error: null });
    mine([{ id: "other", invitationType: "join_platform", externalSourceSlug: "nonstop" }]);
    const invited = await resolveInvitedWorkerContext(`${NEXT}?notice=expired`);
    expect(invited).toMatchObject({ addressedInvitationId: "own" });
    expect(listMine).not.toHaveBeenCalled();
  });

  it("a link whose token cannot be read resolves nothing (no fallback to my list)", async () => {
    mine([{ id: "other", invitationType: "join_platform", externalSourceSlug: "nonstop" }]);
    const invited = await resolveInvitedWorkerContext("/en/invite/short?notice=expired");
    expect(invited).toMatchObject({ inviteToken: null, addressedInvitationId: null, workerImplied: false });
    expect(listMine).not.toHaveBeenCalled();
  });

  it("generic retry, revivable row on my list: left to the person, never accepted at a sign-in (review round 18)", async () => {
    mine([
      {
        id: "rev",
        invitationType: "join_platform",
        externalSourceSlug: "nonstop",
        createdAt: "2026-10-01T00:00:00Z",
        expiresAt: LAPSED,
      },
    ]);
    rpc.mockResolvedValue({ data: true, error: null });
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    expect(await retryInvitedAcceptanceAtSignIn("en", "2025-01-01T00:00:00Z")).toEqual({ kind: "none" });
    // Not even when the account is newer than the referral.
    expect(await retryInvitedAcceptanceAtSignIn("en", "2026-10-02T00:00:00Z")).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
    expect(acceptByToken).not.toHaveBeenCalled();
  });

  it("generic retry, lapsed row the database does not find registered in time: nothing, whatever the account age", async () => {
    mine([
      {
        id: "rev",
        invitationType: "join_platform",
        externalSourceSlug: "nonstop",
        createdAt: "2026-10-01T00:00:00Z",
        expiresAt: LAPSED,
      },
    ]);
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await retryInvitedAcceptanceAtSignIn("en", "2026-10-02T00:00:00Z")).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("generic retry, LIVE row: the account-age rule stays (review M1), the database rule is not asked", async () => {
    mine([
      {
        id: "live",
        invitationType: "join_platform",
        externalSourceSlug: "nonstop",
        createdAt: "2026-10-01T00:00:00Z",
        expiresAt: "2099-01-01T00:00:00Z",
      },
    ]);
    expect(await retryInvitedAcceptanceAtSignIn("en", "2025-01-01T00:00:00Z")).toEqual({ kind: "none" });
    expect(rpc).not.toHaveBeenCalled();
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("the database's sibling answer (already_accepted) is success, not a failure", async () => {
    partnerPreview();
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "already_accepted" });
    const r = await acceptInvitedInvitation(await resolveInvitedWorkerContext(NEXT), { locale: "en", surface: "onboarding" });
    expect(r).toEqual({ kind: "accepted", outcome: "already_accepted" });
    expect(funnel).not.toHaveBeenCalled();
  });
});

describe("review round 14: the sign-in from the renewal result page accepts nothing", () => {
  const AFTER_RENEWAL = "/en/dashboard/network?after=renewal";
  function lapsedB() {
    mine([
      {
        id: "B",
        invitationType: "join_platform",
        externalSourceSlug: "nonstop",
        createdAt: "2026-10-01T00:00:00Z",
        expiresAt: "2026-11-01T00:00:00Z",
      },
    ]);
    // The database WOULD find B registered in time: only the marker stops it.
    rpc.mockResolvedValue({ data: true, error: null });
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "accepted" });
  }

  it("another lapsed referral (B) registered in time is never accepted from this path", async () => {
    lapsedB();
    expect(await retryInvitedAcceptanceAtSignIn("en", "2025-01-01T00:00:00Z", AFTER_RENEWAL)).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
    expect(acceptByToken).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(listMine).not.toHaveBeenCalled();
  });

  it("nor a live referral older than the account", async () => {
    mine([
      {
        id: "live",
        invitationType: "join_platform",
        externalSourceSlug: "nonstop",
        createdAt: "2026-10-01T00:00:00Z",
        expiresAt: "2099-01-01T00:00:00Z",
      },
    ]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    expect(await retryInvitedAcceptanceAtSignIn("en", "2026-10-02T00:00:00Z", AFTER_RENEWAL)).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("an unfinished onboarding reached from it resolves no invitation (nothing accepted at the finish)", async () => {
    lapsedB();
    const invited = await resolveInvitedWorkerContext(AFTER_RENEWAL);
    expect(invited).toMatchObject({ inviteToken: null, addressedInvitationId: null, workerImplied: false });
    expect(await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" })).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
    expect(listMine).not.toHaveBeenCalled();
  });

  it("the plain Network destination keeps the generic retry (the marker is the only switch)", async () => {
    mine([
      {
        id: "live",
        invitationType: "join_platform",
        externalSourceSlug: "nonstop",
        createdAt: "2026-10-01T00:00:00Z",
        expiresAt: "2099-01-01T00:00:00Z",
      },
    ]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const r = await retryInvitedAcceptanceAtSignIn("en", "2026-10-02T00:00:00Z", "/en/dashboard/network");
    expect(r.kind).toBe("accepted");
    expect(acceptById).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "live" }));
  });
});

describe("review round 16", () => {
  it("a link the person DECLINED resolves nothing: no role settled, nothing accepted in its name", async () => {
    partnerPreview();
    record.mockResolvedValue({ invitationId: "inv-d", decision: "declined", status: "declined", invitationType: "join_platform" });
    const invited = await resolveInvitedWorkerContext(NEXT);
    expect(invited).toMatchObject({ inviteToken: null, addressedInvitationId: null, workerImplied: false });
    expect(await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" })).toEqual({ kind: "none" });
    expect(acceptByToken).not.toHaveBeenCalled();
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("app deployed before the migration: two referrals of one partner are not split over onboarding and the next sign-in", async () => {
    // The list carries no `same_source_accepted` (the database before
    // 20261204130000): onboarding takes neither row...
    mine([
      { id: "old", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z" },
      { id: "new", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-05T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z" },
    ]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const invited = await resolveInvitedWorkerContext(null);
    expect(invited.addressedInvitationId).toBeNull();
    expect(await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" })).toEqual({ kind: "none" });
    // ...and the next sign-in neither.
    expect(await retryInvitedAcceptanceAtSignIn("en", "2026-10-10T00:00:00Z")).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("with the database's answer, the newest is taken once and the older one is then left alone", async () => {
    listMine.mockResolvedValue({
      status: "ok",
      items: [
        { id: "old", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z", sameSourceAccepted: false },
        { id: "new", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-05T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z", sameSourceAccepted: false },
      ],
    });
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    expect((await resolveInvitedWorkerContext(null)).addressedInvitationId).toBe("new");
    listMine.mockResolvedValue({
      status: "ok",
      items: [
        { id: "old", invitationType: "join_platform", externalSourceSlug: "nonstop", createdAt: "2026-10-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z", sameSourceAccepted: true },
      ],
    });
    expect(await retryInvitedAcceptanceAtSignIn("en", "2026-10-10T00:00:00Z")).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
  });
});

describe("review round 19: a second referral from a partner already answered", () => {
  it("B's link after A was accepted: no role, no trades id, nothing accepted (the role question is shown)", async () => {
    partnerPreview();
    record.mockResolvedValue({ decision: null, invitationId: "ref-b", invitationType: "join_platform", externalSourceSlug: "nonstop" });
    sameSource.mockResolvedValue(true);
    const invited = await resolveInvitedWorkerContext(NEXT);
    expect(invited).toMatchObject({ inviteToken: null, addressedInvitationId: null, workerImplied: false });
    expect(sameSource).toHaveBeenCalledWith("ref-b");
    expect(await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" })).toEqual({ kind: "none" });
    expect(acceptByToken).not.toHaveBeenCalled();
    expect(acceptById).not.toHaveBeenCalled();
    // Never falls back to another referral addressed to the person.
    expect(listMine).not.toHaveBeenCalled();
  });

  it("UNKNOWN counts as answered: no database answer settles nothing", async () => {
    partnerPreview();
    record.mockResolvedValue({ decision: null, invitationId: "ref-b" });
    sameSource.mockResolvedValue(null);
    expect(await resolveInvitedWorkerContext(NEXT)).toMatchObject({ inviteToken: null, workerImplied: false });
  });

  it("before the migration (the read is missing, review round 21) a live partner link is NOT answered: the old behaviour", async () => {
    partnerPreview();
    record.mockResolvedValue({ decision: null, invitationId: "ref-b", invitationType: "join_platform", externalSourceSlug: "nonstop" });
    sameSource.mockResolvedValue("function_missing");
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const invited = await resolveInvitedWorkerContext(NEXT);
    expect(invited).toMatchObject({ inviteToken: TOKEN, workerImplied: true });
    expect(await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" })).toMatchObject({ kind: "accepted" });
    expect(acceptByToken).toHaveBeenCalledWith(expect.objectContaining({ token: TOKEN }));
  });

  it("UNKNOWN counts as answered: the link's id unread (no addressee answer)", async () => {
    partnerPreview();
    record.mockResolvedValue(null);
    expect(await resolveInvitedWorkerContext(NEXT)).toMatchObject({ inviteToken: null, workerImplied: false });
  });

  it("the person's OWN accepted link is not 'another' referral: its context stays", async () => {
    partnerPreview();
    record.mockResolvedValue({ decision: "accepted", invitationId: "ref-a" });
    sameSource.mockResolvedValue(true);
    expect(await resolveInvitedWorkerContext(NEXT)).toMatchObject({ inviteToken: TOKEN, workerImplied: true });
  });

  it("the database answered false: B is the person's referral, as before", async () => {
    partnerPreview();
    record.mockResolvedValue({ decision: null, invitationId: "ref-b" });
    sameSource.mockResolvedValue(false);
    expect(await resolveInvitedWorkerContext(NEXT)).toMatchObject({ inviteToken: TOKEN, workerImplied: true });
  });

  it("not a partner referral (no slug): the rule is not asked", async () => {
    preview.mockResolvedValue({
      kind: "ok",
      preview: { invitationType: "join_company", externalSourceSlug: null, organizationName: "Acme", status: "pending", expiresAt: "2099-01-01T00:00:00Z" },
    });
    record.mockResolvedValue(null);
    expect((await resolveInvitedWorkerContext(NEXT)).inviteToken).toBe(TOKEN);
    expect(sameSource).not.toHaveBeenCalled();
  });

  it("linkAnsweredBySamePartner: the pure cases", async () => {
    sameSource.mockResolvedValue(true);
    const base = { invitationType: "join_platform", externalSourceSlug: "nonstop", invitationId: "x", myDecision: null };
    expect(await linkAnsweredBySamePartner(base)).toBe(true);
    expect(await linkAnsweredBySamePartner({ ...base, myDecision: "accepted" })).toBe(false);
    expect(await linkAnsweredBySamePartner({ ...base, invitationType: "join_team" })).toBe(false);
    expect(await linkAnsweredBySamePartner({ ...base, externalSourceSlug: null })).toBe(false);
    sameSource.mockResolvedValue(false);
    expect(await linkAnsweredBySamePartner(base)).toBe(false);
    sameSource.mockResolvedValue(null);
    expect(await linkAnsweredBySamePartner(base)).toBe(true);
    // Review round 21: a missing read (database before the migration) is not
    // an unknown answer - there is no same-partner rule there.
    sameSource.mockResolvedValue("function_missing");
    expect(await linkAnsweredBySamePartner(base)).toBe(false);
  });
});

describe("review round 26: onboarding toward a focused invitation uses ONLY that row", () => {
  const A = "11111111-2222-3333-4444-555555555555";
  const B = "99999999-8888-7777-6666-555555555555";
  const FOCUS_A = `/en/dashboard/network?view=pending-invitations&invitation=${A}#incoming-invitation-${A}`;
  const partner = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    invitationType: "join_platform",
    externalSourceSlug: "nonstop",
    createdAt: "2026-10-23T10:00:00Z",
    expiresAt: "2099-01-01T00:00:00Z",
    sameSourceAccepted: false,
    ...over,
  });

  it("the focused row A is the one settled and accepted at onboarding, even beside B", async () => {
    listMine.mockResolvedValue({ status: "ok", items: [partner(B), partner(A, { externalSourceSlug: "other" })] });
    const invited = await resolveInvitedWorkerContext(FOCUS_A);
    expect(invited.addressedInvitationId).toBe(A);
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" });
    expect(acceptById).toHaveBeenCalledTimes(1);
    expect(acceptById.mock.calls[0][0]).toMatchObject({ invitationId: A });
  });

  it("focused A not on my list: nothing, never the generic pick of B", async () => {
    listMine.mockResolvedValue({ status: "ok", items: [partner(B)] });
    const invited = await resolveInvitedWorkerContext(FOCUS_A);
    expect(invited).toMatchObject({ addressedInvitationId: null, workerImplied: false });
    expect(byId).not.toHaveBeenCalled();
    const r = await acceptInvitedInvitation(invited, { locale: "en", surface: "onboarding" });
    expect(r).toEqual({ kind: "none" });
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("focused A ineligible (not join_platform, or answered by the same partner): nothing, B untouched", async () => {
    listMine.mockResolvedValue({ status: "ok", items: [partner(B), partner(A, { invitationType: "join_organization" })] });
    expect((await resolveInvitedWorkerContext(FOCUS_A)).addressedInvitationId).toBeNull();
    listMine.mockResolvedValue({ status: "ok", items: [partner(B), partner(A, { sameSourceAccepted: true })] });
    expect((await resolveInvitedWorkerContext(FOCUS_A)).addressedInvitationId).toBeNull();
  });

  it("the incoming list itself, an unreadable or a conflicting focus: nothing", async () => {
    listMine.mockResolvedValue({ status: "ok", items: [partner(B)] });
    for (const next of [
      "/en/dashboard/network?view=pending-invitations",
      "/en/dashboard/network?invitation=",
      `/en/dashboard/network?invitation=${A}#incoming-invitation-${B}`,
      `/en/dashboard/network?invitation=${A}&invitation=${B}`,
    ]) {
      expect((await resolveInvitedWorkerContext(next)).addressedInvitationId).toBeNull();
    }
  });

  it("past the 50-row cap the focused row is asked for by id, and only it", async () => {
    const full = Array.from({ length: 50 }, (_, k) => partner(`row-${k}`, { externalSourceSlug: null }));
    listMine.mockResolvedValue({ status: "ok", items: full });
    byId.mockResolvedValue({ status: "ok", item: partner(A) });
    expect((await resolveInvitedWorkerContext(FOCUS_A)).addressedInvitationId).toBe(A);
    expect(byId).toHaveBeenCalledWith(A);
    byId.mockResolvedValue({ status: "unknown" });
    expect((await resolveInvitedWorkerContext(FOCUS_A)).addressedInvitationId).toBeNull();
  });

  it("an unreadable list resolves nothing", async () => {
    listMine.mockResolvedValue({ status: "error" });
    expect((await resolveInvitedWorkerContext(FOCUS_A)).addressedInvitationId).toBeNull();
  });
});

describe("review round 28: the onboarding page opens the link ONCE", () => {
  it("reads handed over for the same token are reused: no second public preview (no second open_count)", async () => {
    partnerPreview();
    const reads = {
      token: TOKEN,
      preview: {
        kind: "ok" as const,
        preview: {
          invitationType: "join_platform",
          status: "pending",
          organizationName: null,
          projectTitle: null,
          inviterName: null,
          relationshipSlug: null,
          campaignLabel: null,
          externalSourceSlug: "nonstop",
          locale: null,
          expiresAt: "2099-01-01T00:00:00Z",
        },
      },
      record: { decision: null, invitationId: "ref-b", invitationType: "join_platform", externalSourceSlug: "nonstop" },
    };
    sameSource.mockResolvedValue(true);
    const invited = await resolveInvitedWorkerContext(NEXT, reads as never);
    // The duplicate partner link: the same answer as with fresh reads ...
    expect(invited).toMatchObject({ inviteToken: null, workerImplied: false });
    expect(sameSource).toHaveBeenCalledWith("ref-b");
    // ... without opening the link again.
    expect(preview).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it("reads made for ANOTHER token are never reused", async () => {
    partnerPreview();
    const reads = { token: "other-token", preview: { kind: "not_found" as const }, record: null };
    const invited = await resolveInvitedWorkerContext(NEXT, reads as never);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(invited).toMatchObject({ inviteToken: TOKEN, workerImplied: true });
  });

  it("the onboarding page hands its own reads to the resolver", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const page = readFileSync(join(__dirname, "..", "..", "app", "[locale]", "onboarding", "page.tsx"), "utf8");
    expect(page.match(/readPublicInvitationPreview\(/g)).toHaveLength(1);
    expect(page).toMatch(/tokenReads = \{ token: inviteToken, preview, record \};/);
    expect(page).toMatch(/resolveInvitedWorkerContext\(safeNext, tokenReads\)/);
  });
});

describe("review round 30: the submit accepts only the referral the page showed", () => {
  const A = "11111111-2222-3333-4444-555555555555";
  const B = "99999999-8888-7777-6666-555555555555";
  const partner = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    invitationType: "join_platform",
    externalSourceSlug: "nonstop",
    createdAt: "2026-10-23T10:00:00Z",
    expiresAt: "2099-01-01T00:00:00Z",
    sameSourceAccepted: false,
    ...over,
  });

  it("the page shows A; B from the same partner arrives before Finish: A is accepted, never B", async () => {
    listMine.mockResolvedValue({ status: "ok", items: [partner(A)] });
    const rendered = await resolveInvitedWorkerContext(null);
    expect(rendered.addressedInvitationId).toBe(A);
    // B is newer: the generic picker would now take it.
    listMine.mockResolvedValue({ status: "ok", items: [partner(B, { createdAt: "2026-11-01T10:00:00Z" }), partner(A)] });
    expect((await resolveInvitedWorkerContext(null)).addressedInvitationId).toBe(B);
    const submitted = await resolveInvitedWorkerContext(null, undefined, { displayedAddressedId: A });
    expect(submitted).toMatchObject({ addressedInvitationId: A, workerImplied: true });
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    await acceptInvitedInvitation(submitted, { locale: "en", surface: "onboarding" });
    expect(acceptById).toHaveBeenCalledTimes(1);
    expect(acceptById.mock.calls[0][0]).toMatchObject({ invitationId: A });
  });

  it("the page showed no referral: the submit accepts nothing, even when one arrived meanwhile", async () => {
    listMine.mockResolvedValue({ status: "ok", items: [partner(B)] });
    for (const shown of [null, "", "   "]) {
      const submitted = await resolveInvitedWorkerContext(null, undefined, { displayedAddressedId: shown });
      expect(submitted).toMatchObject({ addressedInvitationId: null, workerImplied: false });
      expect(await acceptInvitedInvitation(submitted, { locale: "en", surface: "onboarding" })).toEqual({ kind: "none" });
    }
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("the shown id is re-checked: not mine, answered, not join_platform, oversized or unreadable -> nothing", async () => {
    listMine.mockResolvedValue({ status: "ok", items: [partner(B)] });
    expect((await resolveInvitedWorkerContext(null, undefined, { displayedAddressedId: A })).addressedInvitationId).toBeNull();
    listMine.mockResolvedValue({ status: "ok", items: [partner(A, { sameSourceAccepted: true }), partner(B)] });
    expect((await resolveInvitedWorkerContext(null, undefined, { displayedAddressedId: A })).addressedInvitationId).toBeNull();
    listMine.mockResolvedValue({ status: "ok", items: [partner(A, { invitationType: "join_organization" })] });
    expect((await resolveInvitedWorkerContext(null, undefined, { displayedAddressedId: A })).addressedInvitationId).toBeNull();
    listMine.mockResolvedValue({ status: "ok", items: [partner(A)] });
    expect(
      (await resolveInvitedWorkerContext(null, undefined, { displayedAddressedId: "x".repeat(65) })).addressedInvitationId,
    ).toBeNull();
    listMine.mockResolvedValue({ status: "error" });
    expect((await resolveInvitedWorkerContext(null, undefined, { displayedAddressedId: A })).addressedInvitationId).toBeNull();
    expect(acceptById).not.toHaveBeenCalled();
  });

  it("a link in next still decides by the link, not by the posted id", async () => {
    partnerPreview();
    const submitted = await resolveInvitedWorkerContext(NEXT, undefined, { displayedAddressedId: A });
    expect(submitted).toMatchObject({ inviteToken: TOKEN, addressedInvitationId: null });
  });

  it("the page posts the id it rendered and completeOnboarding hands it to the resolver", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "..", "..");
    const page = readFileSync(join(root, "app", "[locale]", "onboarding", "page.tsx"), "utf8");
    expect(page).toMatch(/addressedInvitationId=\{addressedInvitationId\}/);
    const wizard = readFileSync(join(root, "components", "app", "onboarding-wizard.tsx"), "utf8");
    // The fallback belongs to the explicit return path check. Adding the
    // invitation field must never replace a company-need form's return URL.
    expect(wizard).toMatch(
      /if \(returnTo && !cameThroughDoor\) \{\s*form\.set\("next", returnTo\);\s*\} else \{\s*const routedNext = nextPathForIntents\(intentList\);\s*if \(routedNext\) form\.set\("next", routedNext\);\s*\}\s*if \(addressedInvitationId\) form\.set\("addressed_invitation_id", addressedInvitationId\);/,
    );
    const actions = readFileSync(join(root, "lib", "auth", "actions.ts"), "utf8");
    expect(actions).toMatch(/formData\.get\("addressed_invitation_id"\)/);
    expect(actions).toMatch(/\{ displayedAddressedId: typeof rawDisplayed === "string" \? rawDisplayed : null \}/);
  });
});
