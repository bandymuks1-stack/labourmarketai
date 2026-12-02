import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Review L4 (2026-12-01): the owner's MANUAL reprocess re-sends the link the
 * partner already showed — the token is re-derived from (source, lead id),
 * exactly as the automatic retry does — and only a row minted before that
 * change gets a fresh token.
 */
vi.mock("server-only", () => ({}));

const { rpc, send } = vi.hoisted(() => ({ rpc: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/email/transactional", () => ({ isTransactionalEmailConfigured: () => true }));
vi.mock("@/lib/email/send-ledger-store", () => ({ guardedSendTransactionalEmail: send }));
vi.mock("@/lib/email/durable-send-guard", () => ({ hashRecipient: () => "h".repeat(64) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k }));
vi.mock("@/lib/invitations/email-content", () => ({
  buildInvitationSubject: () => "s",
  buildInvitationBody: (_t: unknown, o: { link: string }) => o.link,
}));

import { runExternalReferralReprocess } from "./external-referral-reprocess-run";
import { deriveReferralInviteToken } from "./referral-invite-token";

const sha = (v: string) => createHash("sha256").update(v).digest("hex");

function candidate(tokenHash: string) {
  return {
    id: "inv-r",
    invited_email: "w@referral.invalid",
    locale: "en",
    created_at: "2026-11-29T10:00:00Z",
    expires_at: "2099-01-01T00:00:00Z",
    status: "pending",
    delivery_status: "not_sent",
    consent_given: true,
    external_source_slug: "nonstop",
    has_account: false,
    address_already_sent: false,
    delivery_reserved_at: null,
    address_reserved: false,
    first_opened_at: null,
    delivery_failure_class: "TEMPORARY",
    external_reference: "lead_l4",
    token_hash: tokenHash,
  };
}

function db(row: ReturnType<typeof candidate>) {
  rpc.mockImplementation(async (fn: string) => {
    if (fn === "external_referral_reprocess_candidates_v5") return { data: [row], error: null };
    if (fn === "reissue_external_referral_v1") return { data: "ok", error: null };
    if (fn === "mark_external_referral_delivery_v1") return { data: "ok", error: null };
    if (fn === "record_invitation_delivery_attempt_v1") return { data: "ok", error: null };
    throw new Error(`unexpected rpc ${fn}`);
  });
}

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key-0123456789";
  rpc.mockReset();
  send.mockReset();
  send.mockResolvedValue({ status: "sent" });
});

describe("manual reprocess keeps the partner's link (L4)", () => {
  it("re-derives the token: reissue keeps the stored hash, the mail carries the partner's inviteUrl", async () => {
    const token = deriveReferralInviteToken("nonstop", "lead_l4")!;
    db(candidate(sha(token)));
    const r = await runExternalReferralReprocess({ mode: "control", origin: "https://labourmarket.ai" });
    expect(r.kind).toBe("report");
    expect(rpc).toHaveBeenCalledWith("reissue_external_referral_v1", {
      p_invitation_id: "inv-r",
      p_new_token_hash: sha(token),
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].text).toBe(`https://labourmarket.ai/en/invite/${token}`);
  });

  it("a row minted before the change (random token) gets a fresh token, as before", async () => {
    db(candidate(sha("an-old-random-token")));
    await runExternalReferralReprocess({ mode: "control", origin: "https://labourmarket.ai" });
    const call = rpc.mock.calls.find((c) => c[0] === "reissue_external_referral_v1")!;
    expect(call[1].p_new_token_hash).not.toBe(sha("an-old-random-token"));
    expect(call[1].p_new_token_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
