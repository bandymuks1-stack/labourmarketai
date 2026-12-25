import { beforeEach, describe, expect, it, vi } from "vitest";
import { endOrgMembership, grantOrgManager } from "./org-membership";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (scope: string) => (key: string) => scope + "." + key,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) }, rpc }),
}));
vi.mock("@/lib/learning/learning-shared", () => ({ terminalStaleFromError: vi.fn() }));
vi.mock("@/lib/journal/review-notification", () => ({ notifyJournalReviewDecisions: vi.fn() }));

describe("organization governance actions", () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it("keeps database diagnostics out of people-panel responses", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "0A000", message: "governance_requires_read_committed" } });
    const refusal = { ok: false, code: "error", message: "organizationMembers.outcomes.error" };
    expect(await endOrgMembership("engagement")).toEqual(refusal);
    expect(await grantOrgManager("org", "person")).toEqual(refusal);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each(["42883", "PGRST202"])("distinguishes an unavailable RPC (%s)", async (code) => {
    rpc.mockResolvedValue({ data: null, error: { code, message: "missing routine" } });
    expect(await endOrgMembership("engagement")).toEqual({ ok: false, code: "needs_migration" });
  });

  it("preserves the existing outcome on a completed or refused removal", async () => {
    rpc.mockResolvedValueOnce({ data: { outcome: "already_ended" }, error: null });
    rpc.mockResolvedValueOnce({ data: { outcome: "last_owner" }, error: null });
    expect(await endOrgMembership("engagement")).toEqual({ ok: true, code: "already_ended" });
    expect(await endOrgMembership("engagement")).toEqual({ ok: false, code: "last_owner" });
  });
});
