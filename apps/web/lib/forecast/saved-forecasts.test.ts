import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityCaller } from "@/lib/capabilities/contract";
import messages from "../../messages/en.json";
import { ProjectForecastPanel } from "@/components/app/projects/project-forecast-panel";
import { formatUtcDate } from "@/lib/time/display";
import { readSavedForecasts } from "./saved-forecasts";
import type { ProjectForecast } from "./forecast-engine";

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
  getTranslations: () => createTranslator({ locale: "en", messages, namespace: "projectForecast" }),
}));
const run = vi.hoisted(() => vi.fn());
vi.mock("@/lib/capabilities/registry", () => ({ runCapability: run }));
vi.mock("@/lib/company/active-organization", () => ({
  withSessionWorkspacePointer: async () => ({ sessionWorkspacePointer: "active" }),
}));

const projectId = "1a000000-0000-4000-8000-000000000001";
const session = { supabase: {} as CapabilityCaller["supabase"], userId: "manager", locale: "en" };
const latest = {
  projectId, version: 3, computedAt: "2026-12-29T12:30:45.123456+00:00", asOf: "2026-12-29",
  status: "ok", confidence: "medium", mode: "weekly", deadlineRisk: "tight", completionDate: "2027-01-03",
  forecast: { internal: "do not render" },
};
const previous = { ...latest, version: 2, status: "insufficient_data", completionDate: null };
const payload = { kind: "forecast", latest, history: [previous], cadence: { mode: "daily", enabled: false } };
const render = async (manager: boolean, projectIsDraft = false) => renderToStaticMarkup(await ProjectForecastPanel({
  projectId, locale: "en",
  read: manager
    ? { state: "ok", forecast: { status: "insufficient_data", asOf: "2026-12-31" } as ProjectForecast }
    : { state: "not_manager" },
  projectIsDraft,
  historyHref: "/en/dashboard/projects/example?org=active#project-forecast",
  history: await readSavedForecasts(projectId, session),
}));

describe("project manager saved forecasts", () => {
  beforeEach(() => {
    run.mockReset();
    run.mockResolvedValue({ ok: true, data: payload });
  });

  it("uses the current cookie caller, one exact project and the same capability as MCP", async () => {
    const data = await readSavedForecasts(projectId, session);
    expect(run).toHaveBeenCalledWith("project.forecast.get", {
      ...session, sessionWorkspacePointer: "active", transport: "cookie", actorKind: "human",
    }, { projectId });
    expect(data).toMatchObject({ state: "saved", cadence: payload.cadence, versions: [{ version: 3 }, { version: 2 }] });
    expect(JSON.stringify(data)).not.toContain("do not render");
  });

  it("still shows saved estimates if the on-read calculation is unavailable for a manager", async () => {
    const history = await readSavedForecasts(projectId.toUpperCase(), session);
    const html = renderToStaticMarkup(await ProjectForecastPanel({
      projectId, locale: "en", read: { state: "unavailable" }, history, historyHref: "#project-forecast",
    }));
    expect(html).toContain("Version 3");
    expect(html).toContain("forecast-history-link");
    const day = formatUtcDate(latest.asOf, "en", { year: "numeric", month: "short", day: "numeric" });
    expect(html).toContain(messages.projectForecast.saved.asOf.replace("{date}", day!));
    expect(html).not.toContain("recalculated each time");
  });

  it.each([
    ["2026-12-31", 3, "+3"],
    ["2027-01-03", 0, "0"],
    ["2027-01-05", -2, "-2"],
  ] as const)("shows the recorded shift from %s with its actual baseline", async (date, days, label) => {
    const comparisonWithPrevious = { previousVersion: 2, completionShiftDays: days, workerGapDelta: "private" };
    run.mockResolvedValue({ ok: true, data: {
      ...payload, latest: { ...latest, comparisonWithPrevious },
      history: [{ ...latest, version: 2, completionDate: date }],
    } });
    const html = await render(true);
    expect(html).toContain("Change in estimated finish date since version 2 (days)");
    expect(html).toContain(`>${label}</dd>`);
    expect(JSON.stringify(await readSavedForecasts(projectId, session))).not.toContain("private");
    expect(await render(false)).toBe("");
  });

  it.each([
    [null, latest],
    [{ previousVersion: 2, completionShiftDays: null }, latest],
    [{ previousVersion: 1, completionShiftDays: 0 }, latest],
    [{ previousVersion: 2, completionShiftDays: 7 }, latest],
    [{ previousVersion: 2, completionShiftDays: 0 }, previous],
    [{ previousVersion: 2, completionShiftDays: 0 }, { ...latest, status: "not_applicable" }],
    [{ previousVersion: 2, completionShiftDays: 0 }, null],
  ] as const)("does not imply a change without consistent evidence %#", async (comparisonWithPrevious, prior) => {
    run.mockResolvedValue({ ok: true, data: {
      ...payload, latest: { ...latest, comparisonWithPrevious },
      history: prior ? [{ ...prior, version: 2 }] : [],
    } });
    const html = await render(true);
    expect(html).toContain("Version 3");
    expect(html).not.toContain("forecast-completion-shift");
  });

  it("keeps all versions visible if optional schedule settings cannot be read", async () => {
    run.mockResolvedValue({ ok: true, data: { ...payload, cadence: { unavailable: true } } });
    expect(await readSavedForecasts(projectId, session)).toMatchObject({ state: "saved", cadence: null });
  });

  it("explains the draft only for a manager with a successful empty history read", async () => {
    run.mockResolvedValueOnce({ ok: true, data: { projectId, forecast: null } });
    expect(await render(true, true)).toContain(messages.projectForecast.saved.draft);
    run.mockRejectedValueOnce(new Error("network"));
    expect(await render(true, true)).toContain(messages.projectForecast.saved.unavailable);
    expect(await render(true, true)).toContain("Version 3");
    expect(await render(false, true)).toBe("");
  });

  it("shows a real empty read separately from an unavailable read", async () => {
    run.mockResolvedValueOnce({ ok: true, data: { projectId, forecast: null } });
    expect(await render(true)).toContain(messages.projectForecast.saved.empty);
    run.mockRejectedValueOnce(new Error("network"));
    expect(await render(true)).toContain(messages.projectForecast.saved.unavailable);
    run.mockResolvedValueOnce({ ok: false, code: "unauthorized" });
    expect(await readSavedForecasts(projectId, session)).toEqual({ state: "unavailable" });
  });

  it.each([
    { projectId: "other", forecast: null },
    { ...payload, latest: { ...latest, computedAt: "unknown" } },
    { ...payload, history: [{ ...previous, projectId: "10000000-0000-4000-8000-000000000002" }] },
    { ...payload, history: [previous, previous] },
    { ...payload, history: [previous, latest] },
    { ...payload, history: [{ ...previous, version: 0 }] },
  ])("rejects incomplete or inconsistent saved history %#", async (data) => {
    run.mockResolvedValue({ ok: true, data });
    expect(await readSavedForecasts(projectId, session)).toEqual({ state: "unavailable" });
  });

  it("keeps today's insufficient forecast distinct from stored estimates and respects manager visibility", async () => {
    const html = await render(true);
    expect(html).toContain("Version 3");
    expect(html).toContain("Version 2");
    expect(html).toContain(messages.projectForecast.saved.paused);
    expect(html).toContain(messages.projectForecast.risk.tight);
    expect(html).toContain("org=active#project-forecast");
    expect(await render(false)).toBe("");
  });
});
