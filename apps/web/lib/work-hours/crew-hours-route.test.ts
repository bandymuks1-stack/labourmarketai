import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The download door: a read that is not whole never becomes a file, and a
 * file always carries the period and the organization it was read for.
 */
let user: { id: string } | null;
const readCrewHours = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }),
}));
vi.mock("@/lib/work-hours/crew-hours-read", () => ({ readCrewHours: (...a: unknown[]) => readCrewHours(...a) }));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: async () => ({ todayIso: "2026-12-21" }) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k }));

import { GET } from "@/app/[locale]/dashboard/hours/export/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const get = (query: string) =>
  GET(new NextRequest(`https://internal:3000/lt/dashboard/hours/export?${query}`), {
    params: Promise.resolve({ locale: "lt" }),
  });

beforeEach(() => {
  user = { id: "manager" };
  readCrewHours.mockReset();
});

describe("GET /dashboard/hours/export", () => {
  it("reads nothing without a session", async () => {
    user = null;
    expect((await get("")).status).toBe(401);
    expect(readCrewHours).not.toHaveBeenCalled();
  });

  it("a failed read goes back to the form with its period and an error", async () => {
    readCrewHours.mockResolvedValue({ status: "error" });
    const res = await get(`org=${ORG}&from=2026-11-01&to=2026-11-30`);
    expect(res.status).toBe(303);
    expect(res.headers.get("content-disposition")).toBeNull();
    expect(res.headers.get("location")).toBe(
      `/lt/dashboard/reports?view=hours&from=2026-11-01&to=2026-11-30&org=${ORG}&failed=1`,
    );
  });

  it("a form of another workspace gets no file, and the page answers the switch", async () => {
    readCrewHours.mockResolvedValue({ status: "other-workspace" });
    const res = await get(`org=${ORG}`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).not.toContain("failed");
    expect(readCrewHours).toHaveBeenCalledWith({ start: "2026-12-01", end: "2026-12-31" }, ORG);
  });

  it("a whole read is one named file; swapped or invalid days still make a period", async () => {
    readCrewHours.mockResolvedValue({ status: "ok", organizationName: "Statyba", rows: [] });
    const csv = await get("from=2026-11-30&to=2026-11-01&format=csv");
    expect(csv.headers.get("content-disposition")).toContain('filename="worker-hours-statyba-2026-11-01-2026-11-30.csv"');
    const xlsx = await get("from=nonsense&format=xlsx");
    expect(xlsx.headers.get("content-disposition")).toContain('filename="worker-hours-statyba-2026-12-01-2026-12-31.xlsx"');
    expect(new Uint8Array(await xlsx.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]));
  });
});
