import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Review round 20: the sign-in retry asks the by-id door for a LIVE row only
 * (`p_allow_revival: false`), so the database refuses a revival even when the
 * row lapsed after the app read its date. Every other caller keeps the
 * one-argument call. Before migration 20261204070000 the door has no such
 * parameter and never revives: the id alone is the same live-only call.
 */
vi.mock("server-only", () => ({}));
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u-1" } } }) },
    rpc: (...a: unknown[]) => rpc(...a),
  }),
}));
vi.mock("@/lib/telemetry/server-funnel", () => ({ emitServerFunnelEvent: vi.fn() }));

const { acceptInvitationByIdAction } = await import("./actions");

beforeEach(() => rpc.mockReset());

describe("acceptInvitationByIdAction — live only", () => {
  it("liveOnly sends p_allow_revival = false; the database's 'expired' is the answer", async () => {
    rpc.mockResolvedValue({ data: { outcome: "expired" }, error: null });
    const r = await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en", liveOnly: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("accept_invitation_by_id_v2", {
      p_invitation_id: "inv-1",
      p_allow_revival: false,
    });
    expect(r).toEqual({ status: "ok", outcome: "expired" });
  });

  it("without liveOnly the one-argument call is unchanged", async () => {
    rpc.mockResolvedValue({ data: { outcome: "error" }, error: null });
    await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en" });
    expect(rpc).toHaveBeenCalledWith("accept_invitation_by_id_v2", { p_invitation_id: "inv-1" });
  });

  it("before the migration (no such parameter) liveOnly retries the same door with the id alone", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "not found" } })
      .mockResolvedValueOnce({ data: { outcome: "error" }, error: null });
    await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en", liveOnly: true });
    expect(rpc).toHaveBeenNthCalledWith(2, "accept_invitation_by_id_v2", { p_invitation_id: "inv-1" });
    expect(rpc).not.toHaveBeenCalledWith("accept_invitation_by_id_v1", expect.anything());
  });
});
