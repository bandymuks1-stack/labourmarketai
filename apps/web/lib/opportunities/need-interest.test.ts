import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A WITHDRAWAL OUTRANKS A STALE PAGE (review of #3977).
 *
 * The scouting page withholds contact while raised hands cannot be read and
 * for a worker who withdrew. The server actions behind it (contact, booking
 * proposal — the same ones the chat and MCP run) now re-read the hand
 * themselves: a withdrawn hand refuses, an unread hand refuses ("nothing was
 * sent"), and no row at all keeps the existing gates exactly as they were.
 */

type Answer = { data: unknown; error: unknown; count?: number };
const answers: Record<string, Answer | (() => Answer)> = {};
const rpcCalls: string[] = [];
const conversationsOpened: string[] = [];

function answerFor(table: string): Answer {
  const a = answers[table];
  if (typeof a === "function") return a();
  return a ?? { data: null, error: null, count: 0 };
}

type RpcAnswer = { data: unknown; error: { code?: string; message?: string } | null };
async function okRpc(name: string): Promise<RpcAnswer> {
  rpcCalls.push(name);
  return { data: "booking-1", error: null };
}

const supabase = {
  auth: { getUser: async () => ({ data: { user: { id: "owner-1" } } }) },
  rpc: okRpc,
  from(table: string) {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "gt", "or", "not", "order", "limit"]) chain[m] = () => chain;
    chain.maybeSingle = async () => answerFor(table);
    chain.then = (resolve: (v: unknown) => unknown) => resolve(answerFor(table));
    return chain;
  },
};

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase }));
vi.mock("@/lib/company/stale-workspace", () => ({ refuseStaleWorkspace: async () => undefined }));
vi.mock("@/lib/company/employer-company-context", () => ({
  resolveEmployerCompanyContext: async () => ({ kind: "ok" }),
}));
vi.mock("@/lib/billing/effective-entitlements", () => ({ hasFeature: async () => true }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: () => undefined }));
vi.mock("@/lib/booking/booking-notify", () => ({ notifyBooking: async () => undefined }));
vi.mock("@/lib/data/worker-core", () => ({ readWorkerCoreRow: async () => ({ ok: true, value: null }) }));
vi.mock("@/lib/visibility/discoverable-workers", () => ({
  readDiscoverableWorkers: async () => new Map(),
  candidateProfileForContact: async () => "worker-profile-1",
}));
vi.mock("@/lib/communication/direct-conversation", () => ({
  getOrCreateDirectConversation: async (profileId: string) => {
    conversationsOpened.push(profileId);
    return { ok: true, data: { id: "conv-1" } };
  },
}));

import { interestGateForEmployerAction, readWorkerInterestOnNeed } from "./need-interest";
import { requestWorkerConversationAction } from "@/lib/communication/request-worker-conversation";
import { proposeBookingAction, rescheduleBookingAction } from "@/lib/booking/booking-actions";
import { proposeOutcomeState } from "@/lib/booking/propose-outcome";

const contact = () =>
  requestWorkerConversationAction({ locale: "en", requestId: "need-1", workerId: "worker-1" });
const propose = () =>
  proposeBookingAction({ locale: "en", requestId: "need-1", workerId: "worker-1", startDate: "2027-01-10" });

beforeEach(() => {
  for (const k of Object.keys(answers)) delete answers[k];
  rpcCalls.length = 0;
  conversationsOpened.length = 0;
  // A contactable, shortlisted worker on the caller's own open need.
  answers.customer_requests = { data: { id: "need-1", title: "Tiler", payload: null }, error: null };
  answers.demand_shortlist = { data: { status: "shortlisted" }, error: null };
  answers.workers = {
    data: { profile_id: "worker-profile-1", availability_status: "available", available_from: null },
    error: null,
  };
  answers.conversations = { data: null, error: null, count: 0 };
  answers.booking_requests = { data: null, error: null, count: 0 };
});

describe("the pair reader", () => {
  it("returns the stored status", async () => {
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    expect(await readWorkerInterestOnNeed(supabase as never, "need-1", "worker-1")).toEqual({ kind: "ok", status: "withdrawn" });
  });

  it("no row is 'no hand raised', not a refusal", async () => {
    answers.demand_interest_signals = { data: null, error: null };
    expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("allowed");
  });

  it("a table that is not installed is honest 'no rows'", async () => {
    answers.demand_interest_signals = { data: null, error: { code: "42P01" } };
    expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("allowed");
  });

  it("a failed or thrown read is unreadable, never 'still raised'", async () => {
    answers.demand_interest_signals = { data: null, error: { code: "57014" } };
    expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("unreadable");
    answers.demand_interest_signals = { data: null, error: { code: "PGRST205" } };
    expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("unreadable");
    answers.demand_interest_signals = () => {
      throw new Error("network");
    };
    expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("unreadable");
  });

  it("only a withdrawal refuses; live hands stay allowed", async () => {
    for (const status of ["interested", "reviewed", "contacted"]) {
      answers.demand_interest_signals = { data: { status }, error: null };
      expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("allowed");
    }
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("withdrawn");
  });
});

describe("contact (company.contact-worker, scouting button)", () => {
  it("a scouted worker who never raised a hand is still contacted", async () => {
    answers.demand_interest_signals = { data: null, error: null };
    expect(await contact()).toEqual({ ok: true, conversationId: "conv-1" });
    expect(conversationsOpened).toEqual(["worker-profile-1"]);
  });

  it("a worker whose hand is up is still contacted", async () => {
    answers.demand_interest_signals = { data: { status: "interested" }, error: null };
    expect(await contact()).toEqual({ ok: true, conversationId: "conv-1" });
  });

  it("a worker who withdrew is refused and no conversation is opened", async () => {
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    expect(await contact()).toEqual({ ok: false, reason: "worker_unavailable" });
    expect(conversationsOpened).toEqual([]);
  });

  it("an unread hand is refused and nothing is opened", async () => {
    answers.demand_interest_signals = { data: null, error: { code: "57014" } };
    expect(await contact()).toEqual({ ok: false, reason: "interest_unreadable" });
    expect(conversationsOpened).toEqual([]);
  });

  it("the existing gates still decide first (shortlist)", async () => {
    answers.demand_shortlist = { data: null, error: null };
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    expect(await contact()).toEqual({ ok: false, reason: "not_shortlisted" });
    expect(conversationsOpened).toEqual([]);
  });
});

describe("booking proposal (company.propose-booking, scouting button)", () => {
  it("a scouted worker who never raised a hand is still proposed to", async () => {
    answers.demand_interest_signals = { data: null, error: null };
    expect(await propose()).toEqual({ kind: "ok", status: "proposed" });
    expect(rpcCalls).toContain("propose_booking_request_v3");
  });

  it("a worker who withdrew is refused before the RPC", async () => {
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    const r = await propose();
    expect(r).toEqual({ kind: "refused", reason: "worker-unavailable" });
    expect(rpcCalls).toEqual([]);
    expect(proposeOutcomeState(r)).toBe("refused_unavailable");
  });

  it("a declined proposal keeps its own answer first", async () => {
    answers.booking_requests = { data: { status: "declined" }, error: null, count: 0 };
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    expect(await propose()).toEqual({ kind: "refused", reason: "already-answered" });
    expect(rpcCalls).toEqual([]);
  });

  it("the database's own refusal (20261207213000) reads as the same answer", async () => {
    answers.demand_interest_signals = { data: null, error: null };
    supabase.rpc = async (name: string) => {
      rpcCalls.push(name);
      return { data: null, error: { code: "P0001", message: "worker_withdrew" } };
    };
    try {
      expect(await propose()).toEqual({ kind: "refused", reason: "worker-unavailable" });
    } finally {
      supabase.rpc = okRpc;
    }
  });

  it("an unread hand is refused before the RPC", async () => {
    answers.demand_interest_signals = { data: null, error: { code: "57014" } };
    const r = await propose();
    expect(r).toEqual({ kind: "refused", reason: "interest-unreadable" });
    expect(rpcCalls).toEqual([]);
    expect(proposeOutcomeState(r)).toBe("refused_interest_unread");
  });
});

describe("new dates for a worker who withdrew (reschedule)", () => {
  const reschedule = () =>
    rescheduleBookingAction({ locale: "en", bookingId: "booking-1", startDate: "2027-01-10", endDate: null, note: null });

  it("the database's refusal (20261207213000) is the same answer as a new proposal", async () => {
    supabase.rpc = async (name: string) => {
      rpcCalls.push(name);
      return { data: null, error: { code: "P0001", message: "worker_withdrew" } };
    };
    try {
      expect(await reschedule()).toEqual({ kind: "refused", reason: "worker-unavailable" });
    } finally {
      supabase.rpc = okRpc;
    }
  });

  it("other answers are unchanged", async () => {
    supabase.rpc = async (name: string) => {
      rpcCalls.push(name);
      return { data: "rescheduled", error: null };
    };
    try {
      expect(await reschedule()).toEqual({ kind: "ok", status: "proposed" });
    } finally {
      supabase.rpc = okRpc;
    }
  });

  it("the booking card shows the shared sentence", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const card = readFileSync(join(__dirname, "..", "..", "components", "app", "booking-manage-controls.tsx"), "utf8");
    expect(card).toContain('res.kind === "refused" && res.reason === "worker-unavailable"');
    expect(card).toContain('tRecheck("notAvailable")');
  });
});
