import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Review round 21: the by-id door is SAFE BY DEFAULT. Its one-argument call
 * (an app deployed before migration 20261204070000, and the sign-in retry)
 * accepts a LIVE row only; only `allowRevival: true` sends
 * `p_allow_revival: true`. Before the migration the door has no such
 * parameter and nothing to revive: the id alone is the same acceptance.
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
const { readSameSourceAnswer } = await import("./network");

beforeEach(() => rpc.mockReset());

const WEB = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(WEB, p), "utf8");

describe("acceptInvitationByIdAction — revival only when asked", () => {
  it("allowRevival sends p_allow_revival = true", async () => {
    rpc.mockResolvedValue({ data: { outcome: "error" }, error: null });
    await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en", allowRevival: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("accept_invitation_by_id_v2", {
      p_invitation_id: "inv-1",
      p_allow_revival: true,
    });
  });

  it("without allowRevival the one-argument call (live only by the database default); 'expired' is the answer", async () => {
    rpc.mockResolvedValue({ data: { outcome: "expired" }, error: null });
    const r = await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("accept_invitation_by_id_v2", { p_invitation_id: "inv-1" });
    expect(r).toEqual({ status: "ok", outcome: "expired" });
  });

  it("before the migration (no such parameter) allowRevival retries the same door with the id alone", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "not found" } })
      .mockResolvedValueOnce({ data: { outcome: "error" }, error: null });
    await acceptInvitationByIdAction({ invitationId: "inv-1", locale: "en", allowRevival: true });
    expect(rpc).toHaveBeenNthCalledWith(2, "accept_invitation_by_id_v2", { p_invitation_id: "inv-1" });
    expect(rpc).not.toHaveBeenCalledWith("accept_invitation_by_id_v1", expect.anything());
  });
});

describe("every surface where the person accepts the row passes allowRevival: true", () => {
  it("the Network list's Accept", () => {
    const src = read("components/app/invitation-list.tsx");
    expect(src).toMatch(/acceptInvitationByIdAction\(\{\s*invitationId: id,\s*locale,[\s\S]{0,200}?allowRevival: true,/);
  });

  it("the chat's accept", () => {
    const src = read("lib/conversation/worker-executors.ts");
    expect(src).toMatch(/acceptInvitationByIdAction\(\{\s*invitationId: input\.invitationId,\s*locale: ctx\.locale,[\s\S]{0,300}?allowRevival: true,/);
  });

  it("onboarding (only onboarding: the sign-in retry never revives)", () => {
    const src = read("lib/onboarding/invited-worker-context.ts");
    expect(src).toMatch(/allowRevival: opts\.surface === "onboarding",/);
  });

  it("no other caller of the by-id action opts into revival", () => {
    const actions = read("lib/invitations/actions.ts");
    expect(actions).toMatch(
      /input\.allowRevival === true\s+\? \{ p_invitation_id: input\.invitationId, p_allow_revival: true \}\s+: \{ p_invitation_id: input\.invitationId \}/,
    );
  });
});

describe("readSameSourceAnswer — a missing read is not an unknown answer (review round 21)", () => {
  it.each(["PGRST202", "42883"])("%s (database before the migration) answers function_missing", async (code) => {
    rpc.mockResolvedValue({ data: null, error: { code, message: "missing" } });
    expect(await readSameSourceAnswer("inv-1")).toBe("function_missing");
  });

  it("any other error stays unknown (null)", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    expect(await readSameSourceAnswer("inv-1")).toBeNull();
  });

  it("the database's own answer is passed through; no id is unknown", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await readSameSourceAnswer("inv-1")).toBe(false);
    rpc.mockResolvedValue({ data: true, error: null });
    expect(await readSameSourceAnswer("inv-1")).toBe(true);
    expect(await readSameSourceAnswer(null)).toBeNull();
  });
});
