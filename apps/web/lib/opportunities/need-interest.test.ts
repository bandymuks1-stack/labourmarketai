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
/** The counterparty read (demand_interest_counterparty_states_v1) answers what
 *  the database would for the pair in `answers.demand_interest_signals`: the
 *  row's state, a withdrawn hand as the neutral 'unavailable'. It is a read,
 *  so it is not counted among the write RPCs in `rpcCalls`. */
async function okRpc(name: string, args?: { p_worker_id?: string }): Promise<RpcAnswer> {
  if (name === "demand_interest_counterparty_states_v1") {
    const a = answerFor("demand_interest_signals");
    if (a.error) return { data: null, error: a.error as RpcAnswer["error"] };
    const status = (a.data as { status?: string } | null)?.status;
    if (!status) return { data: [], error: null };
    return {
      data: [{ worker_id: args?.p_worker_id ?? "worker-1", status: status === "withdrawn" ? "unavailable" : status }],
      error: null,
    };
  }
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

import { interestGateForEmployerAction, readCounterpartyInterest, readWorkerInterestOnNeed } from "./need-interest";
import { requestWorkerConversationAction } from "@/lib/communication/request-worker-conversation";
import {
  proposeBookingAction,
  rescheduleBookingAction,
  respondBookingAction,
  setBookingDeadlineAction,
} from "@/lib/booking/booking-actions";
import { proposeOutcomeState } from "@/lib/booking/propose-outcome";
import { mapKind } from "@/lib/conversation/executor-contract";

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
  it("returns the state as the need's side may read it: a withdrawal only as 'unavailable'", async () => {
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    expect(await readWorkerInterestOnNeed(supabase as never, "need-1", "worker-1")).toEqual({ kind: "ok", status: "unavailable" });
    answers.demand_interest_signals = { data: { status: "reviewed" }, error: null };
    expect(await readWorkerInterestOnNeed(supabase as never, "need-1", "worker-1")).toEqual({ kind: "ok", status: "reviewed" });
  });

  it("before the counterparty read is applied, the table is read and mapped the same way", async () => {
    const reads: string[] = [];
    const legacy = {
      rpc: async () => ({ data: null, error: { code: "PGRST202" } }),
      from(table: string) {
        reads.push(table);
        const chain: Record<string, unknown> = {};
        for (const m of ["select", "eq"]) chain[m] = () => chain;
        chain.then = (resolve: (v: unknown) => unknown) =>
          resolve({ data: [{ worker_id: "worker-1", status: "withdrawn" }], error: null });
        return chain;
      },
    };
    expect(await readWorkerInterestOnNeed(legacy as never, "need-1", "worker-1")).toEqual({ kind: "ok", status: "unavailable" });
    expect(await interestGateForEmployerAction(legacy as never, "need-1", "worker-1")).toBe("withdrawn");
    expect(reads).toEqual(["demand_interest_signals", "demand_interest_signals"]);
  });

  it.each(["PGRST202", "42883"])("%s requires a visible pair until the RPC answers again", async (code) => {
    const rpcError = { code };
    const refreshing = { ...supabase, rpc: async () => ({ data: null, error: rpcError }) };
    const gate = () => interestGateForEmployerAction(refreshing as never, "need-1", "worker-1");
    answers.demand_interest_signals = { data: [], error: null };
    expect(await gate()).toBe("unreadable");
    answers.demand_interest_signals = { data: [{ worker_id: "worker-2", status: "reviewed" }], error: null };
    expect(await gate()).toBe("unreadable");
    expect(await readCounterpartyInterest(refreshing as never, "need-1")).toEqual({
      rows: [{ workerId: "worker-2", status: "reviewed" }],
      error: rpcError,
    });
    answers.demand_interest_signals = { data: null, error: { code: "42P01" } };
    expect(await gate()).toBe("unreadable");
    answers.demand_interest_signals = { data: [{ worker_id: "worker-1", status: "withdrawn" }], error: null };
    expect(await gate()).toBe("withdrawn");
    answers.demand_interest_signals = { data: [{ worker_id: "worker-1", status: "interested" }], error: null };
    expect(await gate()).toBe("allowed");
    const refreshed = { rpc: async () => ({ data: [], error: null }) };
    expect(await interestGateForEmployerAction(refreshed as never, "need-1", "worker-1")).toBe("allowed");
  });

  it("the read never hands the need's side the word 'withdrawn'", async () => {
    const raw = {
      rpc: async () => ({ data: [{ worker_id: "w", status: "withdrawn" }, { worker_id: "v", status: "interested" }], error: null }),
    };
    const read = await readCounterpartyInterest(raw as never, "need-1");
    expect(read).toEqual({
      rows: [
        { workerId: "w", status: "unavailable" },
        { workerId: "v", status: "interested" },
      ],
      error: null,
    });
  });

  it("no row is 'no hand raised', not a refusal", async () => {
    answers.demand_interest_signals = { data: null, error: null };
    expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("allowed");
  });

  it("a missing RPC dependency cannot establish an absent withdrawal", async () => {
    answers.demand_interest_signals = { data: null, error: { code: "42P01" } };
    expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("unreadable");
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

  it.each(["57014", "42P01"])("an unread hand (%s) is refused and nothing is opened", async (code) => {
    answers.demand_interest_signals = { data: null, error: { code } };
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
    answers.booking_requests = { data: [{ status: "declined" }], error: null, count: 0 };
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    expect(await propose()).toEqual({ kind: "refused", reason: "already-answered" });
    expect(rpcCalls).toEqual([]);
  });

  it("the database's own refusal (20261210091000) reads as the same answer", async () => {
    answers.demand_interest_signals = { data: null, error: null };
    supabase.rpc = async (name: string, args?: { p_worker_id?: string }) => {
      if (name === "demand_interest_counterparty_states_v1") return okRpc(name, args);
      rpcCalls.push(name);
      return { data: null, error: { code: "P0001", message: "worker_unavailable" } };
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

  it("the database's refusal (20261210091000) is the same answer as a new proposal", async () => {
    supabase.rpc = async (name: string) => {
      rpcCalls.push(name);
      return { data: null, error: { code: "P0001", message: "worker_unavailable" } };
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

/** Every RPC answers with the database's refusal (FN-4.16, 20261210091000). */
async function withDbRefusal<T>(run: () => Promise<T>): Promise<T> {
  supabase.rpc = async (name: string) => {
    rpcCalls.push(name);
    return { data: null, error: { code: "P0001", message: "worker_unavailable" } };
  };
  try {
    return await run();
  } finally {
    supabase.rpc = okRpc;
  }
}

describe("a respond-by date for a worker who withdrew (FN-4.16)", () => {
  const deadline = () =>
    setBookingDeadlineAction({ locale: "en", bookingId: "booking-1", deadline: "2027-01-05" });

  it("the database's refusal is the same neutral answer as a new proposal", async () => {
    expect(await withDbRefusal(deadline)).toEqual({ kind: "refused", reason: "worker-unavailable" });
  });

  it("a standing hand still sets the date", async () => {
    expect(await deadline()).toEqual({ kind: "ok", status: "proposed" });
    expect(rpcCalls).toEqual(["set_booking_response_deadline_v1"]);
  });
});

describe("the worker accepts after withdrawing (FN-4.16)", () => {
  const respond = (decision: "accepted" | "declined", acknowledgeClash?: boolean) =>
    respondBookingAction({ locale: "en", bookingId: "booking-1", decision, acknowledgeClash });

  it("the accept is refused with the worker's own answer, never the counterparty's", async () => {
    const r = await withDbRefusal(() => respond("accepted"));
    expect(r).toEqual({ kind: "interest-withdrawn" });
    expect(mapKind(r.kind)).toBe("interest_withdrawn");
    expect(rpcCalls).toEqual(["respond_booking_request_v3"]);
  });

  it("an accept that acknowledges a clash is refused the same way", async () => {
    const r = await withDbRefusal(() => respond("accepted", true));
    expect(r).toEqual({ kind: "interest-withdrawn" });
    expect(rpcCalls).toEqual(["respond_booking_request_v4"]);
  });

  it("a decline is never refused", async () => {
    expect(await respond("declined")).toEqual({ kind: "ok", status: "declined" });
  });
});

describe("the worker shows interest again (FN-4.16 re-interest)", () => {
  it("withdrawn refuses; the same pair raised again opens contact and proposal at once", async () => {
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    expect(await contact()).toEqual({ ok: false, reason: "worker_unavailable" });
    expect(await propose()).toEqual({ kind: "refused", reason: "worker-unavailable" });
    expect(rpcCalls).toEqual([]);
    expect(conversationsOpened).toEqual([]);

    // The same row, raised again: the gate reads the CURRENT status each time,
    // so nothing from the withdrawal is left behind.
    answers.demand_interest_signals = { data: { status: "interested" }, error: null };
    expect(await interestGateForEmployerAction(supabase as never, "need-1", "worker-1")).toBe("allowed");
    expect(await contact()).toEqual({ ok: true, conversationId: "conv-1" });
    expect(await propose()).toEqual({ kind: "ok", status: "proposed" });
    expect(rpcCalls).toEqual(["propose_booking_request_v3"]);
  });

  it("a withdrawal after a re-raise refuses again", async () => {
    answers.demand_interest_signals = { data: { status: "interested" }, error: null };
    expect(await propose()).toEqual({ kind: "ok", status: "proposed" });
    answers.demand_interest_signals = { data: { status: "withdrawn" }, error: null };
    expect(await propose()).toEqual({ kind: "refused", reason: "worker-unavailable" });
    expect(rpcCalls).toEqual(["propose_booking_request_v3"]);
  });
});
