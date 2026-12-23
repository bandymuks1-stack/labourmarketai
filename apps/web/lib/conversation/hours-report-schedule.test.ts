import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  overview: vi.fn(),
  schedules: vi.fn(),
  save: vi.fn(),
  active: "org-b",
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async () => (key: string, values?: { date?: string; zone?: string }) =>
    values ? `${key}(${values.date}|${values.zone})` : key,
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ activeWorkspaceId: m.active }),
}));
vi.mock("@/lib/time/viewer-day", () => ({ viewerWorkToday: async () => ({ timeZone: "Europe/Vilnius" }) }));
vi.mock("@/lib/timesheets/timesheets", () => ({ getTimesheetsOverview: m.overview }));
vi.mock("@/lib/timesheets/timesheet-schedules", () => ({ getTimesheetSchedules: m.schedules }));
vi.mock("@/lib/timesheets/timesheet-schedule-core", () => ({ saveTimesheetSchedule: m.save }));

import { HoursReportScheduleAction } from "@/components/app/conversation/hours-report-schedule-action";
import { loadHoursReportChatAction, saveHoursReportFromChatAction } from "./hours-report-chat";
import { readHoursReportSchedule } from "./hours-report-statement";
import { classifyIntent } from "./intent-router";

const ORGS = [
  { organizationId: "org-a", name: "A", canGovern: false },
  { organizationId: "org-b", name: "B", canGovern: false },
];
const TEMPLATE_B = { id: "t-b", organization_id: "org-b", name: "Approvers B" };

beforeEach(() => {
  vi.clearAllMocks();
  m.active = "org-b";
  m.overview.mockResolvedValue({ status: "ok", error: null, orgOptions: ORGS });
  m.schedules.mockResolvedValue({ available: true, schedules: [], templates: [TEMPLATE_B] });
  m.save.mockResolvedValue("saved");
});

describe("which sentences open the schedule card", () => {
  it.each([
    "Kas penktadieni siusk mano darbo valandas",
    "Automatiškai pateik mano darbo ataskaitą kas savaitę",
    "Send my timesheet every week",
    "Submit my hours automatically every month",
    "Отправляй мой табель каждый понедельник",
    "Schick meinen Stundenzettel jeden Freitag um 17 Uhr",
    "Elke vrijdag mijn uren versturen",
    "Wysyłaj moje godziny co tydzień",
    "Varje fredag, skicka in mina timmar",
    "Stop sending my hours report every Friday",
  ])("%s", (sentence) => {
    expect(classifyIntent(sentence).intent).toBe("hours-report-schedule");
  });

  it.each([
    // A reminder has no engine and keeps its honest answer.
    "Primink man kiekvieną penktadienį pateikti valandų ataskaitą",
    "Remind me every Friday to send my hours report",
    // Somebody else's hours are not the speaker's own report.
    "Kiekvieną penktadienį siųsk man darbuotojų valandas",
    "Send me the workers' hours every Friday",
    // Recorded work, a look and an import are not a schedule.
    "Kiekvieną dieną dirbu po 8 valandas",
    "Šiandien dirbau 8 valandas",
    "Parodyk mano tabelį",
    "Įkelk tabelį",
    "Paruošk ataskaitą",
    "How do I send my hours every Friday?",
  ])("not: %s", (sentence) => {
    expect(classifyIntent(sentence).intent).not.toBe("hours-report-schedule");
  });
});

describe("what the sentence says about the schedule", () => {
  it.each([
    ["Kiekvieną penktadienį 17 val. siųsk mano valandų ataskaitą", { frequency: "weekly", weekday: 5, localTime: "17:00" }],
    ["Every Monday at 8:30 send my hours report", { frequency: "weekly", weekday: 1, localTime: "08:30" }],
    ["Send my hours daily at 6 pm", { frequency: "daily", weekday: null, localTime: "18:00" }],
    ["Каждый месяц отправляй мой табель", { frequency: "monthly", weekday: null, localTime: null }],
    ["Skicka min tidrapport varje fredag", { frequency: "weekly", weekday: 5, localTime: null }],
    ["Automatiškai siųsk mano valandas", { frequency: null, weekday: null, localTime: null }],
  ])("%s", (sentence, expected) => {
    expect(readHoursReportSchedule(sentence)).toEqual({ stop: false, ...expected });
  });

  it.each([
    "Nustok kas penktadienį siųsti mano valandų ataskaitą",
    "Don't send my hours report every Friday",
    "Не отправляй мой табель каждую пятницу",
    "Sluta skicka min tidrapport varje fredag",
  ])("a request to switch it off is never read as a new schedule: %s", (sentence) => {
    expect(readHoursReportSchedule(sentence).stop).toBe(true);
  });
});

describe("the card's read", () => {
  it("opens on the active organization with its own published templates only", async () => {
    const ctx = await loadHoursReportChatAction();
    expect(ctx).toMatchObject({ kind: "ok", defaultOrganizationId: "org-b", timeZone: "Europe/Vilnius" });
    if (ctx.kind !== "ok") return;
    expect(ctx.organizations.map((o) => o.templates.map((t) => t.id))).toEqual([[], ["t-b"]]);
    expect(ctx.weekdays[4]).toBe("Friday");
    expect(m.overview).toHaveBeenCalledWith({ syncDecisions: false });
  });

  it("says that no approval template is published instead of offering a card", async () => {
    m.schedules.mockResolvedValue({ available: true, schedules: [], templates: [] });
    expect(await loadHoursReportChatAction()).toEqual({ kind: "text", text: "noTemplateNote" });
  });

  it("a failed read is said as one, never as a missing template or organization", async () => {
    m.schedules.mockResolvedValue({ available: false, schedules: [], templates: [] });
    expect(await loadHoursReportChatAction()).toEqual({ kind: "text", text: "readError" });
    m.overview.mockResolvedValue({ status: "ok", error: "x", orgOptions: [] });
    expect(await loadHoursReportChatAction()).toEqual({ kind: "text", text: "readError" });
  });
});

describe("the card", () => {
  async function card(sentence: string) {
    const context = await loadHoursReportChatAction();
    if (context.kind !== "ok") throw new Error("no card");
    return renderToStaticMarkup(
      createElement(HoursReportScheduleAction, { draft: readHoursReportSchedule(sentence), context }),
    );
  }

  it("shows what the sentence said, who receives it and what it consents to, before the save", async () => {
    const html = await card("Every Friday at 17:00 send my hours report");
    expect(html).toContain('<option value="5" selected="">Friday</option>');
    expect(html).toContain('value="17:00"');
    expect(html).toContain("Approvers B");
    expect(html).toContain("schedule.consent");
    expect(html).toContain('data-testid="conversation-hours-report-save"');
    expect(m.save).not.toHaveBeenCalled();
  });

  it("the active organization without a published template: says so, and offers no save", async () => {
    m.active = "org-a";
    const html = await card("Every Friday send my hours report");
    expect(html).toContain("noTemplateNote");
    expect(html).not.toContain("conversation-hours-report-save");
  });
});

describe("the card's save", () => {
  const input = {
    organizationId: "org-b", definitionId: "t-b", frequency: "weekly",
    localTime: "17:00", timeZone: "Europe/Vilnius", weekday: 5,
  };

  it("goes through the one schedule write and reports the stored next run", async () => {
    m.schedules.mockResolvedValue({
      available: true, templates: [],
      schedules: [{ organization_id: "org-b", enabled: true, next_run_at: "2026-12-25T15:00:00Z", time_zone: "Europe/Vilnius" }],
    });
    const res = await saveHoursReportFromChatAction(input);
    expect(m.save).toHaveBeenCalledWith({ ...input, enabled: true });
    expect(res).toEqual({ ok: true, text: "notice.schedule_saved schedule.next(25 Dec 2026, 17:00|Europe/Vilnius)" });
  });

  it.each(["no_template", "not_authorized", "invalid", "error"])("%s is never said as saved", async (code) => {
    m.save.mockResolvedValue(code);
    expect(await saveHoursReportFromChatAction(input)).toEqual({ ok: false, text: `notice.${code}` });
  });
});
