import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SPINE_SIGNALS } from "@/lib/notifications/spine-signals";

import { readPendingTeamOffers } from "@/lib/company/team-offer";

const fixture = vi.hoisted(() => ({ demands: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/scouting/scouting", () => ({ readCompanyDemandsResult: fixture.demands }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "receiver" } } }) },
    rpc: fixture.rpc,
  }),
}));
vi.mock("@/lib/notifications/event-emitters", () => ({ resolveTeamOfferCounterpart: vi.fn() }));

/**
 * A brigade's offer against a company's need must REACH that company (walk
 * 2026-10-11): a bell/Today signal while it waits, and the scouting page opens
 * the need that carries it — before worker-interest and the structured-first
 * fallback. Same receiver RPC the section renders; no new table.
 */
const APP = resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(resolve(APP, rel), "utf8");

describe("a team offer reaches the receiving company", () => {
  it("is a spine signal that clears on the scouting page", () => {
    const s = SPINE_SIGNALS.find((x) => x.id === "open-team-offers");
    expect(s?.type).toBe("open_team_offers");
    expect(s?.href).toBe("/dashboard/company/scouting?pendingOffers=teams");
    expect(s?.count({ openTeamOffers: 2 } as never)).toBe(2);
  });

  it("uses the same scoped, open groups for the count and the destination", async () => {
    const spine = read("lib/notifications/spine.ts");
    const view = read("app/[locale]/dashboard/company/scouting/pending-received-offers.tsx");
    expect(spine).toContain("const { groups } = await readPendingTeamOffers()");
    expect(spine).toContain("group.offers.length");
    expect(view).toContain('kind === "teams" ? readPendingTeamOffers()');
    expect(view).toContain("requestId={demand.id}");

    fixture.demands.mockResolvedValue({ rows: [
      { id: "first", status: "submitted", ownedByCaller: true },
      { id: "colleague", status: "submitted", ownedByCaller: false },
      { id: "closed", status: "closed" },
      { id: "draft", status: "draft" },
      { id: "unreadable", status: "submitted" },
    ], truncated: false });
    // Before the batch door is applied it answers "missing function", and
    // each need is read on its own through the same per-id receiver read.
    fixture.rpc.mockImplementation(async (fn, args) =>
      fn === "list_team_offers_for_requests_v1"
        ? { error: { code: "PGRST202" } }
        : args.p_request_id === "unreadable"
        ? { error: { code: "42501" } }
        : { data: [
            { offer_id: `${args.p_request_id}-waiting`, team_org_id: "team", status: "offered" },
            { offer_id: `${args.p_request_id}-handled`, team_org_id: "team", status: "accepted" },
          ] });
    const result = await readPendingTeamOffers();
    expect(result.unreadable).toBe(true);
    expect(result.groups.map(({ demand, offers }) => [demand.id, offers.map((row) => row.offerId)])).toEqual([
      ["first", ["first-waiting"]],
      ["colleague", ["colleague-waiting"]],
    ]);
    expect(fixture.rpc.mock.calls).toEqual([
      ["list_team_offers_for_requests_v1", { p_request_ids: ["first", "colleague", "unreadable"] }],
      ...["first", "colleague", "unreadable"].map((id) => ["list_team_offers_for_request_v2", { p_request_id: id }]),
    ]);
  });

  it("reads every need in ONE batch call once the door is applied, with the same groups", async () => {
    fixture.rpc.mockReset();
    fixture.demands.mockResolvedValue({ rows: [
      { id: "first", status: "submitted" },
      { id: "colleague", status: "submitted" },
      { id: "quiet", status: "submitted" },
    ], truncated: false });
    fixture.rpc.mockResolvedValue({ data: ["first", "colleague"].flatMap((id) => [
      { request_id: id, offer_id: `${id}-waiting`, team_org_id: "team", status: "offered" },
      { request_id: id, offer_id: `${id}-handled`, team_org_id: "team", status: "accepted" },
    ]) });
    const result = await readPendingTeamOffers();
    expect(result).toEqual({
      groups: [
        expect.objectContaining({ demand: expect.objectContaining({ id: "first" }) }),
        expect.objectContaining({ demand: expect.objectContaining({ id: "colleague" }) }),
      ],
      unreadable: false,
    });
    expect(result.groups.map(({ offers }) => offers.map((row) => row.offerId))).toEqual([["first-waiting"], ["colleague-waiting"]]);
    expect(fixture.rpc.mock.calls).toEqual([
      ["list_team_offers_for_requests_v1", { p_request_ids: ["first", "colleague", "quiet"] }],
    ]);
  });

  it("a failed batch read is unreadable for every need, never an empty answer", async () => {
    fixture.rpc.mockReset();
    fixture.demands.mockResolvedValue({ rows: [{ id: "first", status: "submitted" }], truncated: false });
    fixture.rpc.mockResolvedValue({ error: { code: "57014" } });
    expect(await readPendingTeamOffers()).toEqual({ groups: [], unreadable: true });
    expect(fixture.rpc).toHaveBeenCalledTimes(1);
  });

  it("does not show a false empty when the eligible needs exceed the scan bound", async () => {
    fixture.rpc.mockClear();
    fixture.rpc.mockResolvedValue({ data: [] });
    fixture.demands.mockResolvedValue({
      rows: Array.from({ length: 21 }, (_, n) => ({ id: String(n), status: "submitted" })),
      truncated: false,
    });
    expect(await readPendingTeamOffers()).toEqual({ groups: [], unreadable: true });
    // The 20 scanned needs go in ONE batch call (the 21st makes it incomplete).
    expect(fixture.rpc).toHaveBeenCalledTimes(1);
    expect(fixture.rpc.mock.calls[0]?.[1]).toEqual({ p_request_ids: Array.from({ length: 20 }, (_, n) => String(n)) });
  });

  it("keeps the pane incomplete when the existing company-demand list was capped", async () => {
    fixture.demands.mockResolvedValue({ rows: [], truncated: true });
    expect(await readPendingTeamOffers()).toEqual({ groups: [], unreadable: true });
  });

  it("enters the pending view only after role and workspace admission, before scouting data", () => {
    const page = read("app/[locale]/dashboard/company/scouting/page.tsx");
    const admission = page.indexOf("await requireRoleOrRedirect");
    const workspace = page.indexOf("if (employerContext.kind !==");
    const selection = page.indexOf('if (pendingOffers === "teams" || pendingOffers === "candidates")');
    const discovery = page.indexOf("listAvailableSupplyForEmployer({ limit");
    expect(admission).toBeGreaterThan(-1);
    expect(workspace).toBeGreaterThan(admission);
    expect(selection).toBeGreaterThan(workspace);
    expect(discovery).toBeGreaterThan(selection);
  });

  it("scouting opens the need with a waiting team offer first, and badges it", () => {
    const page = read("app/[locale]/dashboard/company/scouting/page.tsx");
    // A team offer still comes first; an agency's offered candidate now sits
    // between it and a worker's interest (lib/agency/open-candidate-offers.test.ts).
    expect(page).toMatch(
      /request \?\?\s*mostTeamOffered \?\?\s*(mostAgencyOffered \?\?\s*)?mostAwaited \?\?/,
    );
    expect(page).toContain("scouting-demand-team-offers-");
  });
});
