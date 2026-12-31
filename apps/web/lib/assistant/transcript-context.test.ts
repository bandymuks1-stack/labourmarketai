import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  profileId: "worker", workspaceId: "personal", complete: true, readable: true,
  from: vi.fn(), rpc: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.profileId ? { id: h.profileId } : null } }) },
    from: h.from, rpc: h.rpc,
  }),
}));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    activeWorkspaceId: h.workspaceId, membershipsComplete: h.complete, pointerAvailable: true, selectionRead: h.readable,
  }),
}));

import { appendAssistantTurn, isCurrentConversationContext, loadAssistantThread } from "./transcript";

const expected = { profileId: "worker", workspaceId: "personal" };
const turn = { expected, role: "user" as const, conversationId: null, text: "reviewed", language: "lt" };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(h, expected, { complete: true, readable: true });
});

describe("the displayed conversation is a refusal condition, never a choice of recipient", () => {
  it.each([
    { profileId: "someone-else" }, { profileId: "" }, { workspaceId: "company-b" },
    { complete: false }, { readable: false },
  ])("blocks interrupted hand-offs and queued appends after %o", async (change) => {
    expect(await isCurrentConversationContext(expected)).toBe(true);
    Object.assign(h, change);
    expect(await isCurrentConversationContext(expected)).toBe(false);
    expect(await loadAssistantThread(40, expected)).toEqual({ available: false });
    expect(await appendAssistantTurn(turn)).toEqual({ available: false });
    expect(h.from).not.toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("checks a second workspace belonging to the very same person", async () => {
    h.workspaceId = "company-a";
    const original = { ...expected, workspaceId: h.workspaceId };
    expect(await isCurrentConversationContext(original)).toBe(true);
    h.workspaceId = "company-b";
    expect(await appendAssistantTurn({ ...turn, expected: original })).toEqual({ available: false });
    expect(h.from).not.toHaveBeenCalled();
  });

  it("writes the same person's reviewed turn once through the original RPC", async () => {
    const query = {
      select: () => query, eq: () => query, is: () => query, order: () => query, limit: () => query,
      maybeSingle: async () => ({ data: { id: "thread" }, error: null }),
    };
    h.from.mockReturnValue(query);
    h.rpc.mockResolvedValue({ data: { seq: 1 }, error: null });
    expect(await appendAssistantTurn(turn)).toEqual({ available: true, conversationId: "thread", seq: 1 });
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.rpc).toHaveBeenCalledWith("append_assistant_message", expect.objectContaining({
      p_conversation_id: "thread", p_original_text: turn.text,
    }));
  });
});
