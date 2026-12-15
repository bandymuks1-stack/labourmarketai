import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The chat / brief read of the invitations addressed to me shows the deadline
 * the DATABASE computed (`accept_until`): a revived partner referral's
 * acceptance window end, never its lapsed original date - the same date the
 * Network list and planning show (registration continuity, review round 13).
 */
vi.mock("server-only", () => ({}));

const { listMine } = vi.hoisted(() => ({ listMine: vi.fn() }));
vi.mock("@/lib/invitations/network", () => ({ listInvitationsForMe: () => listMine() }));
vi.mock("@/lib/worker/invitations", () => ({ listMyPendingWorkerInvitations: async () => [] }));

import { listInvitationsAddressedToMe } from "./attention";

const base = {
  invitationType: "join_platform",
  relationshipSlug: null,
  organizationName: null,
  projectTitle: null,
  inviterName: null,
  personalMessage: null,
  createdAt: "2026-10-01T00:00:00Z",
  sameSourceAccepted: false,
};

beforeEach(() => listMine.mockReset());

describe("attention read: the acceptance deadline", () => {
  it("a revived referral carries its accept_until, a live one its own date", async () => {
    listMine.mockResolvedValue({
      status: "ok",
      items: [
        { ...base, id: "revived", expiresAt: "2026-11-01T00:00:00Z", acceptUntil: "2027-01-30T00:00:00Z" },
        { ...base, id: "live", createdAt: "2026-09-01T00:00:00Z", expiresAt: "2026-12-20T00:00:00Z", acceptUntil: null },
      ],
    });
    const r = await listInvitationsAddressedToMe();
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    const byId = new Map(
      r.items.map((i) => [i.ref.source === "invitation" ? i.ref.invitationId : "", i.expiresAt]),
    );
    expect(byId.get("revived")).toBe("2027-01-30T00:00:00Z");
    expect(byId.get("live")).toBe("2026-12-20T00:00:00Z");
  });
});
