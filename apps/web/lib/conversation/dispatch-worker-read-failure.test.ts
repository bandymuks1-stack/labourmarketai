import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A company-only person saves a work entry in the chat while the read of their
 * own personal record does not answer: that is a failure to retry, never
 * "you may not do this" — and it never grants the role either (#1314).
 * Driven through the REAL dispatcher.
 */
const h = vi.hoisted(() => ({
  logWork: vi.fn(), readWorker: vi.fn(),
  profileId: "11111111-1111-4111-8111-111111111111", workspaceId: "personal", selectionRead: true, complete: true,
}));

function query() {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit"]) chain[m] = () => chain;
  chain.insert = async () => ({ error: null });
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });
  return chain;
}

vi.mock("@/lib/env", () => ({
  env: { CONVERSATION_TOKEN_SECRET: "unit-test-secret-with-enough-length", SUPABASE_SERVICE_ROLE_KEY: undefined },
}));
vi.mock("@/lib/auth/actions", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: h.profileId } } }) },
    from: () => query(),
  }),
}));
vi.mock("@/lib/auth/profile-roles", () => ({ readActiveProfileRoles: async () => [{ role: "company" }] }));
vi.mock("@/lib/data/worker-core", () => ({ readWorkerCoreRow: h.readWorker }));
vi.mock("@/lib/conversation/worker-executors", () => ({
  WORKER_EXECUTORS: { "worker.log-work": h.logWork },
  logWorkFields: () => ({}),
  logWorkResultData: () => ({}),
}));
vi.mock("@/lib/journal/confirmed-draft-replay", () => ({ alreadyRecordedJournalEntry: async () => null }));
vi.mock("@/lib/journal/journal-chain-fingerprint", () => ({
  journalChainFingerprint: async () => ({ ok: true, fingerprint: "journal-head:v1:w:h0" }),
}));
vi.mock("@/lib/engagements/engagement-executors", () => ({ ENGAGEMENT_EXECUTORS: {} }));
vi.mock("@/lib/conversation/company-executors", () => ({ COMPANY_EXECUTORS: { "company.create-task": vi.fn() } }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ activeWorkspaceId: h.workspaceId, workspaces: [], membershipsComplete: h.complete, pointerAvailable: true, selectionRead: h.selectionRead }),
}));
vi.mock("@/lib/opportunities/interest", () => ({ interestStateFingerprint: vi.fn() }));
vi.mock("@/lib/invitations/attention", () => ({ invitationStateFingerprint: vi.fn() }));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));

import { authorizeDispatch } from "./dispatch-core";
import { getConversationAction } from "./action-registry";
import { dispatchWorkerAction, prepareConfirmationAction } from "./dispatch";

const ACTION = "worker.log-work";
const INPUT = {
  engagementContextId: "22222222-2222-4222-8222-222222222222",
  notes: "Klijavau plyteles 6 val.",
  workDate: "2026-10-29",
};

beforeEach(() => {
  vi.clearAllMocks();
  h.profileId = "11111111-1111-4111-8111-111111111111";
  h.workspaceId = "personal";
  h.selectionRead = true;
  h.complete = true;
  h.logWork.mockResolvedValue({ ok: true, data: { entryId: "e" } });
});

describe("reviewed journal context", () => {
  it.each(["selectionRead", "complete"] as const)("does not save after a failed %s read", async (field) => {
    const expected = { profileId: h.profileId, workspaceId: h.workspaceId };
    h.readWorker.mockResolvedValue({ ok: true, value: { id: "w" } });
    const prep = await prepareConfirmationAction(ACTION, INPUT, expected);
    if (!prep.ok) throw new Error(prep.code);
    const opts = { reviewedContext: expected, confirmationToken: prep.token, expectedWorkspaceId: expected.workspaceId };
    h[field] = false;
    expect(await dispatchWorkerAction(ACTION, INPUT, opts)).toEqual({ ok: false, code: "stale_context" });
    expect(h.logWork).not.toHaveBeenCalled();
    h[field] = true;
    expect((await dispatchWorkerAction(ACTION, INPUT, opts)).ok).toBe(true);
    expect(h.logWork).toHaveBeenCalledTimes(1);
  });

  it.each(["profileId", "workspaceId"] as const)("checks %s before issuance and at save", async (field) => {
    const expected = { profileId: h.profileId, workspaceId: h.workspaceId };
    h.readWorker.mockResolvedValue({ ok: true, value: { id: "w" } });
    const prep = await prepareConfirmationAction(ACTION, INPUT, expected);
    if (!prep.ok) throw new Error(prep.code);
    h[field] = "33333333-3333-4333-8333-333333333333";
    expect(await prepareConfirmationAction(ACTION, INPUT, expected)).toEqual({ ok: false, code: "stale_context" });
    const saved = await dispatchWorkerAction(ACTION, INPUT, {
      locale: "lt", confirmationToken: prep.token, reviewedContext: expected, expectedWorkspaceId: expected.workspaceId,
    });
    expect(saved.ok).toBe(false);
    expect(h.logWork).not.toHaveBeenCalled();
  });
});

describe("a failed read of the person's own record", () => {
  it("is a failure, not a missing permission, and writes nothing", async () => {
    h.readWorker.mockResolvedValue({ ok: true, value: { id: "w" } });
    const prep = await prepareConfirmationAction(ACTION, INPUT);
    if (!prep.ok) throw new Error(prep.code);

    h.readWorker.mockResolvedValue({ ok: false, reason: "unavailable" });
    expect(await prepareConfirmationAction(ACTION, INPUT)).toEqual({ ok: false, code: "error" });
    expect(await dispatchWorkerAction(ACTION, INPUT, { locale: "lt", confirmationToken: prep.token })).toEqual({
      ok: false,
      code: "error",
    });
    expect(h.logWork).not.toHaveBeenCalled();

    // the read answers again: the same confirmation saves
    h.readWorker.mockResolvedValue({ ok: true, value: { id: "w" } });
    expect((await dispatchWorkerAction(ACTION, INPUT, { locale: "lt", confirmationToken: prep.token })).ok).toBe(true);
  });

  it("a read that answered 'no record' is still a refusal", async () => {
    h.readWorker.mockResolvedValue({ ok: true, value: null });
    expect(await prepareConfirmationAction(ACTION, INPUT)).toEqual({ ok: false, code: "not_authorized" });
  });

  it("never softens a refusal that does not rest on it", () => {
    expect(
      authorizeDispatch({
        descriptor: getConversationAction("company.create-task"),
        heldRoles: new Set(["customer"]),
        executable: true,
        workerReadFailed: true,
      }),
    ).toEqual({ ok: false, code: "not_authorized" });
  });
});
