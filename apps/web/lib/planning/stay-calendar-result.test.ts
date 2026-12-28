import { expect, it, vi } from "vitest";
import { loadCalendarResult } from "./calendar-result";

const read = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/planning/planning", () => ({ getPlanning: read }));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: async () => ({ todayIso: "2026-12-29" }) }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "lt",
  getTranslations: async () => (key: string) => key,
}));

it("warns about incomplete accommodation in chat without flagging a complete calendar", async () => {
  for (const mayBeCut of [true, false]) {
    read.mockResolvedValueOnce({ status: "ok", items: [], sources: { stay: { status: "ok", count: 200, mayBeCut } } });
    expect(await loadCalendarResult()).toMatchObject({ kind: "ready", degraded: mayBeCut ? ["source.stay"] : [] });
  }
});
