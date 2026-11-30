import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P1 (2026-11-30): the invitation a person came through is accepted ON THE
 * SERVER — at the onboarding finish with or without the token, and again at
 * the next sign-in when it is still pending. A failure is recorded with the
 * database's own reason code and never throws.
 */
vi.mock("server-only", () => ({}));

const { acceptByToken, acceptById, listMine, preview, decision, funnel } = vi.hoisted(() => ({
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
vi.mock("@/lib/invitations/network", () => ({ listInvitationsForMe: () => listMine() }));
vi.mock("@/lib/invitations/public-preview", () => ({
  readPublicInvitationPreview: (...a: unknown[]) => preview(...a),
}));
vi.mock("@/lib/invitations/my-decision", () => ({ readMyInvitationDecision: () => decision() }));
vi.mock("@/lib/telemetry/server-funnel", () => ({
  emitServerFunnelEvent: (...a: unknown[]) => funnel(...a),
}));

import {
  acceptInvitedInvitation,
  resolveInvitedWorkerContext,
  retryInvitedAcceptanceAtSignIn,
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

function mine(items: Array<{ id: string; invitationType: string; externalSourceSlug?: string | null }>) {
  listMine.mockResolvedValue({ status: "ok", items });
}

beforeEach(() => {
  for (const m of [acceptByToken, acceptById, listMine, preview, decision, funnel]) m.mockReset();
  decision.mockResolvedValue(null);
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
    expect(acceptById).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv-1", noticeSurface: "onboarding" }));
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

describe("retry at the next sign-in (onboarded person)", () => {
  it("with a token: a partner join_platform invitation is accepted", async () => {
    partnerPreview();
    acceptByToken.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const r = await retryInvitedAcceptanceAtSignIn(NEXT, "en");
    expect(r.kind).toBe("accepted");
    expect(acceptByToken).toHaveBeenCalledWith(expect.objectContaining({ token: TOKEN, noticeSurface: "invite_page" }));
  });

  it("with a token: an organization / team invitation is NEVER accepted from a sign-in (its own page decides)", async () => {
    partnerPreview("join_organization");
    const r = await retryInvitedAcceptanceAtSignIn(NEXT, "en");
    expect(r).toEqual({ kind: "none" });
    expect(acceptByToken).not.toHaveBeenCalled();
  });

  it("without a token: the verified-address join_platform invitation", async () => {
    mine([{ id: "inv-9", invitationType: "join_platform", externalSourceSlug: "nonstop" }]);
    acceptById.mockResolvedValue({ status: "ok", outcome: "accepted" });
    const r = await retryInvitedAcceptanceAtSignIn(null, "en");
    expect(r.kind).toBe("accepted");
    expect(acceptById).toHaveBeenCalledWith(expect.objectContaining({ invitationId: "inv-9", noticeSurface: "network" }));
  });

  it("an unsafe next is ignored, and a read failure never throws", async () => {
    listMine.mockRejectedValue(new Error("down"));
    await expect(retryInvitedAcceptanceAtSignIn("https://evil.example/invite/x", "en")).resolves.toEqual({ kind: "none" });
    expect(preview).not.toHaveBeenCalled();
  });
});
