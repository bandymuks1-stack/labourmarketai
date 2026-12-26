import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "me" } as { id: string } | null,
  board: [] as { id: string }[] | null,
  needs: [] as { id: string; organization_id: string | null }[],
  asked: [] as string[][],
  employer: true,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: () => ({
      select: () => ({
        in: async (_column: string, ids: string[]) => {
          state.asked.push(ids);
          return { data: state.needs.filter((n) => ids.includes(n.id)) };
        },
      }),
    }),
  }),
}));
vi.mock("@/lib/opportunities/interest", () => ({ listVisibleDemandsForCaller: async () => state.board }));
vi.mock("@/lib/company/employer-company-context", () => ({ requireEmployerCompany: async () => ({ ok: state.employer }) }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ workspaces: [{ id: ORG, kind: "organization" }] }),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
import { bookingNeedHrefs } from "./booking-need-links";

const row = (id: string, requestId: string) => ({ id, requestId });

/** A booking's role opens the need it was proposed for (owner order 2026-12-22). */
describe("a booking's role opens its need", () => {
  beforeEach(() => Object.assign(state, { user: { id: "me" }, board: [], needs: [], asked: [], employer: true }));

  it("for the person asked: the need on their own board, only while the board shows it", async () => {
    state.board = [{ id: "open" }];
    const hrefs = await bookingNeedHrefs({ incoming: [row("b1", "open"), row("b2", "closed")], outgoing: [] });
    expect([...hrefs]).toEqual([["b1", "/dashboard/opportunities?view=all#opp-open"]]);
  });

  it("a board that could not be read gives no address", async () => {
    state.board = null;
    expect((await bookingNeedHrefs({ incoming: [row("b1", "open")], outgoing: [] })).size).toBe(0);
  });

  it("for the side that proposed: the need in its own organization, only when they may read it", async () => {
    state.needs = [{ id: "n1", organization_id: ORG }];
    const hrefs = await bookingNeedHrefs({ incoming: [], outgoing: [row("b1", "n1"), row("b2", "not-mine")] });
    expect([...hrefs.keys()]).toEqual(["b1"]);
    expect(hrefs.get("b1")).toContain("/dashboard/company/scouting?request=n1");
    expect(hrefs.get("b1")).toContain(ORG);
  });

  it("a long register is asked for in parts", async () => {
    const outgoing = Array.from({ length: 250 }, (_, i) => row(`b${i}`, `n${i}`));
    await bookingNeedHrefs({ incoming: [], outgoing });
    expect(state.asked.map((ids) => ids.length)).toEqual([100, 100, 50]);
  });

  it("the bookings page opens the role through it", () => {
    const page = readFileSync(join(__dirname, "../../app/[locale]/dashboard/bookings/page.tsx"), "utf8");
    expect(page).toContain("await bookingNeedHrefs(result)");
    expect(page).toMatch(/href=\{needHref as "\/dashboard"\}[\s\S]{0,400}data-testid="booking-role-need"/);
  });
});
