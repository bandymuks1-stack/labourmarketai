import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/scouting/scouting", () => ({ listCompanyDemands: vi.fn() }));
vi.mock("@/lib/agency/bridge-read", () => ({ listOfferedCandidatesForRequest: vi.fn(async () => []) }));
vi.mock("@/lib/company/team-offer", () => ({ listReceivedOffers: vi.fn() }));

import { listCompanyDemands } from "@/lib/scouting/scouting";
import { listReceivedOffers } from "@/lib/company/team-offer";
import { loadClientOffersForChat } from "@/lib/conversation/client-offers";

/**
 * DECISION 0022 / SEP-7 — "no team offers" and "could not read the team
 * offers" are different answers. A need whose team-offer read did not answer
 * used to come back as an empty list inside `kind: "ok"`, so the chat said
 * "nobody has offered" over a read that failed. It now marks the answer
 * `teamOffersUnreadable`, the rule the bell and the count already follow.
 */
const asMock = <T,>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>;

const demand = (id: string) => ({ id, title: `Need ${id}`, status: "open" });
const offer = {
  offerId: "o1",
  teamName: "Crew A",
  status: "offered",
  memberCount: 3,
  offeredAt: "2026-12-01T10:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  asMock(listCompanyDemands).mockResolvedValue([demand("d1"), demand("d2")]);
});

describe("client offers for the chat: a failed team-offer read is not 'none'", () => {
  it("every read answered with nothing: an honest empty list", async () => {
    asMock(listReceivedOffers).mockResolvedValue({ status: "ok", rows: [] });
    const res = await loadClientOffersForChat();
    expect(res).toMatchObject({ kind: "ok", teamOffers: [], teamOffersUnreadable: false });
  });

  it("a read that did not answer marks the answer unreadable", async () => {
    asMock(listReceivedOffers).mockResolvedValue({ status: "unavailable" });
    const res = await loadClientOffersForChat();
    expect(res).toMatchObject({ kind: "ok", teamOffers: [], teamOffersUnreadable: true });
  });

  it("a missing migration is also not 'none' (the bell's rule)", async () => {
    asMock(listReceivedOffers).mockResolvedValue({ status: "needs_migration" });
    const res = await loadClientOffersForChat();
    expect(res).toMatchObject({ kind: "ok", teamOffersUnreadable: true });
  });

  it("one need read, one not: the offers that were read are kept, and the answer says it is incomplete", async () => {
    asMock(listReceivedOffers).mockImplementation(async (id: string) =>
      id === "d1" ? { status: "ok", rows: [offer] } : { status: "unavailable" },
    );
    const res = await loadClientOffersForChat();
    expect(res.kind).toBe("ok");
    if (res.kind !== "ok") return;
    expect(res.teamOffers.map((o) => o.offerId)).toEqual(["o1"]);
    expect(res.teamOffersUnreadable).toBe(true);
  });

  it("the chat never says 'nobody offered' over an unreadable answer", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const chat = readFileSync(
      join(__dirname, "..", "..", "components", "app", "conversation", "chat", "conversation-chat.tsx"),
      "utf8",
    );
    const unreadable = chat.indexOf("res.teamOffersUnreadable) {");
    const none = chat.indexOf("assistant(labels.clientOffersNone");
    expect(unreadable).toBeGreaterThan(-1);
    expect(none).toBeGreaterThan(unreadable);
    expect(chat).toContain("...(res.teamOffersUnreadable ? [labels.teamOffersUnavailable] : [])");
  });
});
