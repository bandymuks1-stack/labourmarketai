import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Accepting an agency's candidate proposes a booking through
 * propose_booking_request_v3. Once 20261203120000 is applied, v3 refuses a
 * worker who withdrew from that need (`worker_withdrew`). The client must be
 * told that — never a generic error — on the page and in the chat.
 */
let rpcAnswer: { data: unknown; error: { code?: string; message?: string } | null } = { data: null, error: null };
const notified: string[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "client-1" } } }) },
    rpc: async () => rpcAnswer,
    from() {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) chain[m] = () => chain;
      chain.maybeSingle = async () => ({ data: { created_by: "agency-1" }, error: null });
      return chain;
    },
  }),
}));
vi.mock("@/lib/booking/booking-notify", () => ({
  notifyBooking: async (_s: unknown, id: string) => {
    notified.push(id);
  },
}));
vi.mock("@/lib/notifications/event-emitters", () => ({
  emitOfferAnsweredNotification: async () => undefined,
  emitOfferReceivedNotification: async () => undefined,
}));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: () => undefined }));
vi.mock("@/lib/invitations/actions", () => ({
  createShareableInvitationAction: async () => undefined,
  resendInvitationAction: async () => undefined,
}));
vi.mock("@/lib/company/stale-workspace", () => ({
  displayedWorkspaceOf: () => undefined,
  refuseStaleWorkspace: async () => undefined,
}));

import { respondCandidateOfferAction } from "./bridge-actions";

const OFFER = "11111111-1111-4111-8111-111111111111";
function form(decision: string): FormData {
  const f = new FormData();
  f.set("offerId", OFFER);
  f.set("decision", decision);
  return f;
}

beforeEach(() => {
  rpcAnswer = { data: null, error: null };
  notified.length = 0;
});

describe("accepting an agency offer for a worker who withdrew", () => {
  it("the database refusal is its own state, and nobody is notified", async () => {
    rpcAnswer = { data: null, error: { code: "P0001", message: "worker_withdrew" } };
    expect(await respondCandidateOfferAction({ status: "idle" }, form("accepted"))).toEqual({ status: "worker-withdrew" });
    expect(notified).toEqual([]);
  });

  it("other refusals keep their answers", async () => {
    rpcAnswer = { data: null, error: { code: "P0004", message: "offer_not_open" } };
    expect(await respondCandidateOfferAction({ status: "idle" }, form("accepted"))).toEqual({ status: "not-found" });
  });

  it("a normal accept still proposes and notifies", async () => {
    rpcAnswer = { data: "22222222-2222-4222-8222-222222222222", error: null };
    expect(await respondCandidateOfferAction({ status: "idle" }, form("accepted"))).toEqual({ status: "ok" });
    expect(notified).toEqual(["22222222-2222-4222-8222-222222222222"]);
  });

  it("the page and the chat say so with the shared sentence", () => {
    const exec = readFileSync(join(__dirname, "..", "conversation", "company-executors.ts"), "utf8");
    expect(exec).toContain('if (r.status === "worker-withdrew") return { ok: false, code: "worker_withdrew" };');
    const buttons = readFileSync(join(__dirname, "..", "..", "components", "app", "offer-decision-buttons.tsx"), "utf8");
    expect(buttons).toContain('state.status === "worker-withdrew"');
    expect(buttons).toContain('tRecheck("withdrew")');
    const chat = readFileSync(join(__dirname, "..", "..", "components", "app", "conversation", "chat", "conversation-chat.tsx"), "utf8");
    expect(chat).toContain('res.code === "worker_withdrew" ? tRecheck("withdrew") : labels.offerDecisionFailed');
  });
});
