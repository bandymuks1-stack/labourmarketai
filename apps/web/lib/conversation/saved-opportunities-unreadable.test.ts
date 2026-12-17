import { beforeEach, describe, expect, it, vi } from "vitest";

const board = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("next-intl/server", () => ({ getLocale: async () => "en" }));
vi.mock("@/lib/marketplace/worker-opportunities", () => ({
  loadWorkerOpportunityBoard: async () => board.current,
}));

import { loadSavedOpportunitiesForChat } from "./saved-opportunities";

function readyBoard(savedVacanciesReadable: boolean) {
  return {
    kind: "ready",
    capabilities: { savedAvailable: true },
    opportunities: [],
    savedRequestIds: [],
    savedVacancies: [],
    savedVacanciesReadable,
  };
}

/** Decision 0022: saved ads that could not be read are unknown, never "none". */
describe("the chat's saved list when the saved ads could not be read", () => {
  beforeEach(() => {
    board.current = null;
  });

  it("says unavailable, not an empty saved list", async () => {
    board.current = readyBoard(false);
    expect(await loadSavedOpportunitiesForChat()).toEqual({ kind: "unavailable" });
  });

  it("an empty list stays empty when the read answered", async () => {
    board.current = readyBoard(true);
    expect(await loadSavedOpportunitiesForChat()).toEqual({ kind: "ok", items: [] });
  });
});
