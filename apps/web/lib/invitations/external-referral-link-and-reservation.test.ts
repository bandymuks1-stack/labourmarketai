import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Nonstop referral fixes of 2026-11-30, through the REAL partner door
 * (route + receiver) against an in-memory stand-in for the invitation row:
 *
 *   P6.2  an exception from the send → 201, delivery 'delivery_failed', the
 *         reservation released (no stuck row, the partner gets its link);
 *   P6.3  a synthetic QA address → not mailed, reservation released through
 *         mark_external_referral_delivery_v1 ('not_sent');
 *   P4    the inviteUrl from the intake response still opens the invitation
 *         after the automatic retry reissued it.
 */
vi.mock("server-only", () => ({}));

type Row = {
  tokenHash: string | null;
  deliveryStatus: string;
  reservedAt: string | null;
  resendCount: number;
};

const { rpc, send, row } = vi.hoisted(() => ({
  rpc: vi.fn(),
  send: vi.fn(),
  row: { current: null as null | Row },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/email/transactional", () => ({ isTransactionalEmailConfigured: () => true }));
vi.mock("@/lib/email/send-ledger-store", () => ({ guardedSendTransactionalEmail: send }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k }));
vi.mock("@/lib/invitations/email-content", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/invitations/email-content")>()),
  buildInvitationSubject: () => "s",
  buildInvitationBody: () => "b",
}));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: () => {} }));

import { POST } from "@/app/api/referrals/external/v1/route";
import { retryDueDeliveries } from "./delivery-retry";
import { buildInviteLink } from "./model";
import { tokenForRetry } from "./referral-invite-token";

const SECRET = "s".repeat(40);
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

/** The stand-in: one invitation row and the functions intake / retry call. */
function fakeDb() {
  row.current = null;
  rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
    const r = row.current;
    switch (fn) {
      case "receive_external_referral_v1":
        row.current = {
          tokenHash: String(args.p_token_hash),
          deliveryStatus: "not_sent",
          reservedAt: null,
          resendCount: 0,
        };
        return { data: { outcome: "created", invitation_id: "inv-1" }, error: null };
      case "reserve_external_referral_send_v1":
        r!.reservedAt = "now";
        return { data: "ok", error: null };
      case "reissue_external_referral_v1":
        r!.tokenHash = String(args.p_new_token_hash);
        r!.resendCount += 1;
        r!.reservedAt = "now";
        return { data: "ok", error: null };
      case "mark_external_referral_delivery_v1":
        if (args.p_outcome !== "not_sent") r!.deliveryStatus = String(args.p_outcome);
        r!.reservedAt = null;
        return { data: "ok", error: null };
      case "record_invitation_delivery_attempt_v1":
        return { data: "ok", error: null };
      default:
        throw new Error(`unexpected rpc ${fn}`);
    }
  });
}

/** What every token door does first: find the row by sha256(token). */
function opens(inviteUrl: string): boolean {
  const token = inviteUrl.split("/invite/")[1];
  return Boolean(token) && row.current?.tokenHash === sha(token);
}

function post(email = "w@example.com"): Request {
  return new Request("https://labourmarket.ai/api/referrals/external/v1", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-referral-source": "nonstop",
      authorization: `Bearer ${SECRET}`,
      "x-forwarded-for": `10.1.0.${Math.floor(Math.random() * 250)}`,
    },
    body: JSON.stringify({
      v: 1,
      kind: "NONSTOP_WORKER_REFERRAL",
      leadId: "lead_p4",
      locale: "en",
      worker: {
        subjectType: "INDIVIDUAL_WORKER",
        professions: [{ raw: "welder" }],
        sectors: [],
        skills: [],
        languages: ["en"],
        availability: "AVAILABLE_NOW",
        destinations: [],
        contact: { email },
      },
      consent: { given: true, text: "I agree", version: "worker-broader-search-v1" },
      requests: [],
    }),
  });
}

beforeEach(() => {
  process.env.EXTERNAL_REFERRAL_TOKEN_NONSTOP = SECRET;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key-0123456789";
  rpc.mockReset();
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fakeDb();
});

describe("P6.2 — an exception from the send", () => {
  it("answers 201 with the neutral delivery value (decision 0033) and leaves no reservation behind", async () => {
    send.mockRejectedValueOnce(new Error("socket hang up"));
    const res = await POST(post());
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json).toMatchObject({ ok: true, outcome: "created", delivery: "not_sent" });
    expect(json.inviteUrl).toMatch(/\/invite\//);
    expect(row.current).toMatchObject({ deliveryStatus: "delivery_failed", reservedAt: null });
    // Recorded with its own reason; an unclear outcome is never auto-retried.
    expect(rpc).toHaveBeenCalledWith(
      "record_invitation_delivery_attempt_v1",
      expect.objectContaining({ p_reason: "send_exception", p_failure_class: "UNKNOWN_OUTCOME", p_next_retry_at: null }),
    );
  });

  it("a throwing outcome write still answers 201 with the link", async () => {
    send.mockResolvedValueOnce({ status: "sent" });
    const base = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === "mark_external_referral_delivery_v1") throw new Error("network");
      return base(fn, args);
    });
    const res = await POST(post());
    expect(res.status).toBe(201);
    expect((await res.json()).delivery).toBe("sent");
  });
});

describe("P6.3 — a synthetic QA address", () => {
  it("is not mailed, stays not_sent, and its reservation is released through mark_external_referral_delivery_v1", async () => {
    send.mockResolvedValueOnce({ status: "suppressed_synthetic_address" });
    const res = await POST(post());
    expect(res.status).toBe(201);
    expect((await res.json()).delivery).toBe("not_sent");
    expect(rpc).toHaveBeenCalledWith("mark_external_referral_delivery_v1", {
      p_invitation_id: "inv-1",
      p_outcome: "not_sent",
    });
    expect(row.current).toMatchObject({ deliveryStatus: "not_sent", reservedAt: null });
  });
});

describe("P4 — the automatic retry keeps the link the partner already showed", () => {
  it("the inviteUrl from the intake response still opens the invitation after a reissue", async () => {
    send.mockResolvedValueOnce({
      status: "failed",
      reason: "timeout",
      detail: { provider: "smtp", step: "rcpt_to", messageTransmitted: false },
    });
    const res = await POST(post());
    const { inviteUrl } = await res.json();
    expect(opens(inviteUrl)).toBe(true);

    // The scheduled retry, with the run's own token rule (candidates v2 row).
    const links: string[] = [];
    send.mockResolvedValueOnce({ status: "sent" });
    const report = await retryDueDeliveries(
      [
        {
          id: "inv-1",
          invitedEmail: "w@example.com",
          locale: "en",
          attempts: 1,
          sourceSlug: "nonstop",
          reference: "lead_p4",
          tokenHash: row.current!.tokenHash,
        },
      ],
      {
        emailConfigured: () => true,
        mintToken: (r) => tokenForRetry(r),
        reissue: async (id, hash) => {
          const { data } = await rpc("reissue_external_referral_v1", { p_invitation_id: id, p_new_token_hash: hash });
          return data;
        },
        buildLink: (locale, token) => buildInviteLink(new URL(inviteUrl).origin, locale, token),
        send: async (_to, _locale, link) => {
          links.push(link);
          return { status: "sent" };
        },
        mark: async () => {},
        record: async () => null,
        deadLetter: async () => {},
        resolveLocale: (l) => l ?? "en",
      },
    );
    expect(report.sent).toBe(1);
    expect(row.current!.resendCount).toBe(1);
    // The partner's link and the re-sent link are the same, and it opens.
    expect(links[0]).toBe(inviteUrl);
    expect(opens(inviteUrl)).toBe(true);
  });

  it("a row minted before the change (random token) still gets a fresh token, as before", () => {
    const fresh = tokenForRetry({ sourceSlug: "nonstop", reference: "lead_old", tokenHash: sha("random-old-token") });
    expect(fresh.reused).toBe(false);
    expect(fresh.hash).toBe(sha(fresh.token));
  });

  it("different leads never share a token; the token keeps the old shape", async () => {
    const { deriveReferralInviteToken } = await import("./referral-invite-token");
    const a = deriveReferralInviteToken("nonstop", "lead_a")!;
    const b = deriveReferralInviteToken("nonstop", "lead_b")!;
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(deriveReferralInviteToken("other", "lead_a")).not.toBe(a);
  });
});
