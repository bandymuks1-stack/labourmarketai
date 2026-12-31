import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  calendar: vi.fn(),
  workload: vi.fn(),
  myTimesheets: vi.fn(),
  schedules: vi.fn(),
  hashBridge: vi.fn<(props: unknown) => null>().mockReturnValue(null),
}));
const state = vi.hoisted(() => ({
  activeWorkspaceId: "org-b",
  schedulesAvailable: true,
  orgOptionsComplete: true,
  scheduleOrganization: "org-b",
  scheduleEnabled: true,
  lastRun: null as string | null,
  searchFailed: false,
  templatesUnknown: false,
  searches: [] as unknown[],
  matchDates: null as Map<string, string[]> | null,
  reportId: null as string | null,
  olderOwnReports: new Map<string, string>(),
  mine: [] as unknown[],
  options: [
    { organizationId: "org-a", name: "Organization A", canGovern: false },
    { organizationId: "org-b", name: "Organization B", canGovern: false },
  ],
}));

vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async (namespace?: unknown) => Object.assign(
    (key: string) => typeof namespace === "string" ? namespace + "." + key : key,
    { has: () => true },
  ),
}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({ activeWorkspaceId: state.activeWorkspaceId }),
}));
vi.mock("@/lib/time/viewer-day", () => ({
  viewerWorkToday: async () => ({ todayIso: "2026-11-27" }),
}));
vi.mock("@/lib/timesheets/timesheets", () => ({
  getMyJournalWorkHours: reads.workload,
  getTimesheetsOverview: (...args: unknown[]) => {
    reads.myTimesheets(...args);
    return {
    status: "ok", mine: state.mine, org: [], workerNames: new Map(), workflows: new Map(),
    templates: new Map(state.options.map(o => [o.organizationId, { published: state.templatesUnknown ? null : true }])),
    orgOptions: state.options, orgOptionsComplete: state.orgOptionsComplete, error: null,
    };
  },
}));
vi.mock("@/lib/timesheets/timesheets-actions", () => ({
  createTimesheetAction: vi.fn(), installTimesheetApprovalPackAction: vi.fn(),
  refreshTimesheetAction: vi.fn(), reopenTimesheetAction: vi.fn(),
  submitTimesheetAction: vi.fn(), syncTimesheetDecisionAction: vi.fn(),
}));

vi.mock("@/lib/timesheets/timesheet-schedule-actions", () => ({ saveTimesheetScheduleAction: vi.fn() }));
vi.mock("@/lib/timesheets/timesheet-schedules", () => ({
  getTimesheetSchedules: (...args: unknown[]) => {
    reads.schedules(...args);
    return { available: state.schedulesAvailable, olderOwnReports: state.olderOwnReports,
    schedules: [{ id:'schedule-b',organization_id:state.scheduleOrganization,definition_id:'template-b',frequency:'weekly',local_time:'09:15:00',time_zone:'Europe/Vilnius',weekday:2,enabled:state.scheduleEnabled,next_run_at:'2026-12-01T07:15:00Z',last_outcome:state.lastRun?'submitted':null,last_run_at:state.lastRun,last_timesheet_id:state.reportId }],
    templates: [{ id:'template-a',organization_id:'org-a',name:'Approvers A' },{ id:'template-b',organization_id:'org-b',name:'Approvers B' }],
    };
  },
}));

vi.mock("@/lib/opportunities/saved-searches", () => ({
  getMySavedSearches: async (options?: { withMatchHistory?: boolean }) => ({ available: !state.searchFailed, readFailed: state.searchFailed, searches: state.searches, matchDates: options?.withMatchHistory ? state.matchDates : undefined }),
}));

vi.mock("@/lib/planning/planning", () => ({ getPlanning: reads.calendar }));
vi.mock("@/components/app/organization/organization-doors-server", () => ({ OrganizationDoorsServer: () => null }));
vi.mock("@/components/app/hash-tab-redirect", () => ({ HashTabRedirect: reads.hashBridge }));
vi.mock("@/components/app/planning/derived-period-evidence", () => ({ DerivedPeriodEvidence: () => null }));

import PlanningPage, { generateMetadata } from "@/app/[locale]/dashboard/planning/page";
import { PLANNING_SOURCE_TYPES } from "@/lib/planning/planning-model";
import { TimesheetsSection } from "@/app/[locale]/dashboard/planning/timesheets-section";

async function organizationOptions() {
  const html = renderToStaticMarkup(await TimesheetsSection({ locale: "en", notice: null }));
  const select = html.match(/<select[^>]*id="timesheet-org"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? "";
  const options = select.match(/<option[^>]*>/g) ?? [];
  return {
    values: options.map(tag => tag.match(/value="([^"]*)"/)?.[1]),
    selected: options.find(tag => tag.includes('selected=""'))?.match(/value="([^"]*)"/)?.[1],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.activeWorkspaceId = "org-b";
  state.schedulesAvailable = true;
  state.orgOptionsComplete = true;
  state.scheduleOrganization = "org-b";
  state.scheduleEnabled = true;
  state.lastRun = null;
  state.searchFailed = false;
  state.templatesUnknown = false;
  state.searches = [];
  state.matchDates = new Map();
  state.reportId = null;
  state.olderOwnReports.clear();
  state.mine = [];
  reads.calendar.mockResolvedValue({
    status: "ok", items: [], journalConfirmedIds: null,
    sources: Object.fromEntries(PLANNING_SOURCE_TYPES.map((id) => [id, { status: "ok", count: 0 }])),
  });
  reads.workload.mockResolvedValue({ status: "ok", days: [] });
});

describe("the timesheet form's organization", () => {
  it("starts in the displayed organization even when it is not first, preserving both choices", async () => {
    expect(await organizationOptions()).toEqual({ values: ["org-a", "org-b"], selected: "org-b" });
  });

  it("follows a subsequent workspace render", async () => {
    expect((await organizationOptions()).selected).toBe("org-b");
    state.activeWorkspaceId = "org-a";
    expect((await organizationOptions()).selected).toBe("org-a");
  });

  it.each(["personal", "org-not-eligible"])("keeps the existing eligible fallback for %s without adding an organization", async (workspaceId) => {
    state.activeWorkspaceId = workspaceId;
    expect(await organizationOptions()).toEqual({ values: ["org-a", "org-b"], selected: "org-a" });
  });
});

describe("timesheet schedule settings",()=>{
  it("keeps opt-in and recipients separate for each organization",async()=>{
    const html=renderToStaticMarkup(await TimesheetsSection({locale:"en",notice:null}));
    const forms=html.match(/<form[\s\S]*?<\/form>/g)??[];
    const a=forms.find(f=>f.includes('value="org-a"')&&f.includes('name="frequency"'))??'';
    const b=forms.find(f=>f.includes('value="org-b"')&&f.includes('name="frequency"'))??'';
    expect(a).toContain('value="template-a"');expect(a).not.toContain('value="template-b"');
    expect(a.match(/<input[^>]*name="enabled"[^>]*>/)?.[0]).not.toContain('checked');
    expect(b).toContain('value="template-b"');expect(b).not.toContain('value="template-a"');
    expect(b.match(/<input[^>]*name="enabled"[^>]*>/)?.[0]).toContain('checked');
    expect(b).toContain('value="09:15"');expect(b).toContain('value="Europe/Vilnius"');
    expect(b).toContain('<option value="weekly" selected="">');
    expect(html).toContain('/dashboard/network#approvals');
  });
  it("opens only the listed company's own report settings, even when the schedule is paused", async () => {
    state.activeWorkspaceId = "org-a";
    state.scheduleEnabled = false;
    const html = renderToStaticMarkup(await TimesheetsSection({ locale: "en", notice: null }));
    expect(html).toContain('href="#ts-schedule-org-b"');
    expect(html).not.toContain('href="#ts-schedule-org-a"');
    const target = html.match(/<form[^>]*id="ts-schedule-org-b"[^>]*>[\s\S]*?<\/form>/g) ?? [];
    expect(target).toHaveLength(1);
    expect(target[0]).toContain('name="organizationId" value="org-b"');
    expect(target[0]).toContain("timesheets.schedule.consent");
    expect(target[0]).not.toContain("template-a");
    state.schedulesAvailable = false;
    expect(await rules()).not.toContain("#ts-schedule-");
    state.schedulesAvailable = true;
    state.scheduleOrganization = "org-ended";
    expect(await rules()).not.toContain("#ts-schedule-");
  });
  it("keeps an off-only action for a known active report when templates fail", async () => {
    expect(await rules()).not.toContain("automation-schedule-off");
    state.schedulesAvailable = false;
    const html = renderToStaticMarkup(await TimesheetsSection({ locale: "en", notice: null }));
    expect(html).toContain("timesheets.readError");
    expect(html).toContain('data-testid="timesheet-create-form"');
    expect(html).not.toContain('name="frequency"');
    const forms = (html.match(/<form\b[\s\S]*?<\/form>/g) ?? []).filter(form => form.includes("automation-schedule-off"));
    expect(forms).toHaveLength(1);
    expect(forms[0]).toContain('name="organizationId" value="org-b"');
    expect(forms[0]).not.toMatch(/name="(enabled|definitionId|frequency)"/);
    expect(forms[0]).not.toContain("org-a");
    state.scheduleEnabled = false;
    expect(await rules()).not.toContain("automation-schedule-off");
  });
});

describe("the person's own rules in one list", () => {
  it("shows a report schedule's organization, state, next run, last run and last result", async () => {
    state.lastRun = "2026-11-24T07:15:00Z";
    const html = await rules();
    expect(html).toContain("timesheets.schedule.title · Organization B");
    expect(html).toContain("timesheets.schedule.weekly · Tuesday · 09:15");
    for (const key of ["schedule.enabled", "schedule.next", "rules.lastRun", "schedule.outcome.submitted"]) {
      expect(html).toContain("timesheets." + key);
    }
  });
  it("links only my visible reports sharing a day and the organization with the next period", async () => {
    const sheet = { status: "draft", organizationId: "org-b",
      snapshot: { lines: [], conflicts: [], totals: { totalHours: 0, totalDayUnits: 0, lineCount: 0 } } };
    state.mine = [
      { ...sheet, id: "previous", periodStart: "2026-11-22", periodEnd: "2026-11-23" },
      { ...sheet, id: "first", periodStart: "2026-11-24", periodEnd: "2026-11-25" },
      { ...sheet, id: "last", status: "submitted", periodStart: "2026-11-30", periodEnd: "2026-12-01" },
      { ...sheet, id: "other", organizationId: "org-a", periodStart: "2026-11-26", periodEnd: "2026-11-29" },
    ];
    const html = await rules();
    expect(html).toContain("timesheets.rules.coverage");
    expect(html).toContain("timesheets.rules.periodJournal");
    expect(html).toContain('href="/dashboard/journal?review=recorded&amp;to=2026-11-30&amp;from=2026-11-24#journal-focused-records"');
    expect(html).toContain('href="#timesheet-first"');
    expect(html).toContain('href="#timesheet-last"');
    expect(html).not.toMatch(/href="#timesheet-(other|previous)"/);
    expect(html).not.toContain("schedule.outcome");
    state.scheduleEnabled = false;
    expect(await rules()).not.toMatch(/automation-(coverage|overlap|journal)/);
  });
  it("opens only the linked document in the person's own readable reports for this organization", async () => {
    state.lastRun = "2026-11-24T07:15:00Z";
    state.reportId = "sheet-one";
    expect(await rules()).not.toContain('href="#timesheet-sheet-one"');
    const sheet = { id: "sheet-one", status: "approved", periodStart: "2026-11-16", periodEnd: "2026-11-22",
      snapshot: { lines: [], conflicts: [], totals: { totalHours: 0, totalDayUnits: 0, lineCount: 0 } } };
    state.mine = [{ ...sheet, organizationId: "org-a" }];
    expect(await rules()).not.toContain('href="#timesheet-sheet-one"');
    state.mine = [{ ...sheet, organizationId: "org-b" }];
    const html = renderToStaticMarkup(await TimesheetsSection({ locale: "en", notice: null }));
    expect(html).toContain('href="#timesheet-sheet-one"');
    expect(html).toContain('id="timesheet-sheet-one"');
  });

  it("downloads a verified older own report for exactly this rule's organization", async () => {
    const id = "3e640d83-fed5-4ac2-a239-e5ef76d0c693";
    state.lastRun = "2026-11-24T07:15:00Z";
    state.reportId = id;
    const href = `/en/dashboard/planning/timesheets/${id}/export`;
    expect(await rules()).not.toContain(href);
    state.olderOwnReports.set(id, "org-a");
    expect(await rules()).not.toContain(href);
    state.olderOwnReports.set(id, "org-b");
    const html = renderToStaticMarkup(await TimesheetsSection({ locale: "en", notice: null }));
    expect(html).toContain(`href="${href}"`);
    expect(html).toContain("timesheets.actions.exportCsv");
    expect(html).not.toContain(`id="timesheet-${id}"`);
    expect(reads.schedules).toHaveBeenLastCalledWith(["org-a", "org-b"], new Map());
  });

  it("keeps the filtered search separate from the new matches behind the notification dates", async () => {
    const id = "3e640d83-fed5-4ac2-a239-e5ef76d0c693";
    state.searches = [{ id, label: "Welding", criteria: { country: "NL" }, notify: false, lastSeenAt: "2001-01-01" }];
    state.matchDates = new Map([[id, ["2026-11-26T14:00:00Z"]]]);
    const render = async () => renderToStaticMarkup(await TimesheetsSection({ locale: "en", notice: null }));
    const html = await render();
    expect(html).toContain('dateTime="2026-11-26T14:00:00Z"');
    expect(html).not.toContain("2001-01-01");
    const filteredHref = "/dashboard/opportunities?country=NL";
    const newMatchesHref = `/dashboard/opportunities?savedSearch=${id}#saved-search-results`;
    const opportunityLinks = (markup: string) => Array.from(
      markup.matchAll(/<a\b[^>]*\shref="(\/dashboard\/opportunities[^"]*)"[^>]*>([^<]*)<\/a>/g),
      ([, href, label]) => ({ href, label }),
    );
    const filteredLink = { href: filteredHref, label: "Welding" };
    expect(opportunityLinks(html)).toContainEqual(filteredLink);
    expect(opportunityLinks(html)).toContainEqual({ href: newMatchesHref, label: "timesheets.rules.openNewMatches" });
    state.matchDates = null;
    const failed = await render();
    expect(failed).toContain("timesheets.rules.matchHistoryUnavailable");
    expect(failed).not.toContain("timesheets.rules.recentMatchNotices");
    expect(failed).not.toContain("timesheets.rules.openNewMatches");
    expect(failed).not.toContain(`href="${newMatchesHref}"`);
    expect(opportunityLinks(failed)).toContainEqual(filteredLink);
  });

  it("claims no last run or result before the first run", async () => {
    const html = await rules();
    expect(html).toContain("schedule.next");
    expect(html).not.toContain("rules.lastRun");
    expect(html).not.toContain("schedule.outcome");
  });
  it("a schedule for an organization the person left: says so and can be switched off", async () => {
    state.scheduleOrganization = "org-left";
    const html = await rules();
    expect(html).toContain("timesheets.rules.accessEnded");
    expect(html).not.toContain("unnamedOrganization");
    // Nothing will be submitted for it, so no next submission is promised.
    expect(html).not.toContain("schedule.next");
    expect(html).not.toContain("automation-coverage");
    expect(html).not.toContain("automation-journal");
    const off = html.match(/<form[\s\S]*?<\/form>/)?.[0] ?? "";
    expect(off).toContain('name="organizationId" value="org-left"');
    expect(off).not.toContain('name="enabled"');
    expect(off).toContain("timesheets.rules.turnOff");

    state.scheduleEnabled = false;
    expect(await rules()).not.toContain("rules.turnOff");
  });
  it("reports failed searches and unknown approvals without suggesting a template install", async () => {
    state.searchFailed = true;
    state.templatesUnknown = true;
    const html = renderToStaticMarkup(await TimesheetsSection({ locale: "en", notice: null }));
    expect(html).toContain("opportunities.savedSearches.noticeReadFailed");
    expect(html).toContain("timesheets.readError");
    expect(html).not.toContain("org.noTemplateFor");
    expect(html).toContain("automation-schedule");
  });

  it("keeps the saved rule visible when an incomplete membership lookup returns no options", async () => {
    const original = state.options;
    try {
      state.options = [];
      state.orgOptionsComplete = false;
      const render = async () => renderToStaticMarkup(await TimesheetsSection({ locale: "en", notice: null }));
      const html = await render();
      expect(html).toContain("timesheets.readError");
      expect(html).not.toContain("mine.noOrganizations");
      expect(html).not.toContain("accessEnded");
      expect(html).toContain("automation-schedule");
      state.orgOptionsComplete = true;
      expect(await render()).toContain("mine.noOrganizations");
    } finally {
      state.options = original;
    }
  });

  it("does not say that access has ended when the memberships were not read", async () => {
    state.scheduleOrganization = "org-c";
    state.orgOptionsComplete = false;
    const html = await rules();
    expect(html).not.toContain("accessEnded");
    expect(html).not.toContain("automation-journal");
    expect(html).not.toContain("unnamedOrganization");
    expect(html).toContain("rules.turnOff");
  });
  it("a schedule for an active organization is changed in the form, not in the list", async () => {
    expect(await rules()).not.toContain("rules.turnOff");
  });
  it("lists a saved search with only what is stored: its link and whether it notifies", async () => {
    state.searches = [{ id: "s1", label: "Welding", criteria: { country: "NL" }, notify: false, lastSeenAt: null }];
    const html = await rules();
    const search = html.match(/<li[^>]*data-testid="automation-search"[\s\S]*?<\/li>/)?.[0] ?? "";
    expect(search).toContain('href="/dashboard/opportunities?country=NL"');
    expect(search).toContain("timesheets.rules.disabled");
    expect(search).not.toMatch(/schedule\.next|lastRun|outcome/);
  });
});

async function rules() {
  const html = renderToStaticMarkup(await TimesheetsSection({ locale: "en", notice: null }));
  return html.match(/data-testid="automations"[\s\S]*?<\/ul>/)?.[0] ?? "";
}

async function renderPlanning(query: Record<string, string>) {
  const stream = await renderToReadableStream(createElement(PlanningPage, {
    params: Promise.resolve({ locale: "en" }),
    searchParams: Promise.resolve(query),
  }));
  return new Response(stream).text();
}

const origin = { view: "agenda", date: "2026-11-26", source: "journal" };

describe("the planning document title names the selected screen", () => {
  it.each([
    { query: {}, title: "planning.title" },
    { query: { section: "timesheets" }, title: "timesheets.title" },
    { query: { ts: "submitted" }, title: "timesheets.title" },
    { query: { ts: "schedule_saved" }, title: "timesheets.title" },
    { query: { ts: "unknown" }, title: "planning.title" },
  ])("returns $title for $query", async ({ query, title }) => {
    await expect(generateMetadata({
      params: Promise.resolve({ locale: "en" }),
      searchParams: Promise.resolve(query),
    })).resolves.toEqual({ title: title + " · LabourMarket.ai" });
  });
});

describe("Calendar and Timesheets load only the selected view", () => {
  it("shows the Timesheets card with a validated return context without loading timesheets or schedules", async () => {
    const html = await renderPlanning({ ...origin, ts: "unknown" });
    expect(html).toContain('data-testid="planning-views"');
    // The calendar spans every organization unless its URL named one, so an
    // unscoped calendar's links stay unscoped (PR #4014 round 11).
    expect(html).toContain('href="/dashboard/planning?section=timesheets&amp;view=agenda&amp;date=2026-11-26&amp;source=journal"');
    expect(html).not.toContain("org=org-b");
    expect(html).not.toContain('data-testid="timesheets-section"');
    expect(reads.calendar).toHaveBeenCalledOnce();
    expect(reads.workload).toHaveBeenCalledOnce();
    expect(reads.myTimesheets).not.toHaveBeenCalled();
    expect(reads.schedules).not.toHaveBeenCalled();
    expect(reads.hashBridge).not.toHaveBeenCalled();
  });

  it("allows a legacy fragment on the ordinary calendar without a notice query", async () => {
    await renderPlanning(origin);
    expect(reads.hashBridge.mock.calls[0]?.[0]).toMatchObject({
      tabByAnchor: { timesheets: "timesheets" }, current: "calendar", param: "section",
    });
  });

  it.each([["section", "timesheets"], ["ts", "submitted"], ["ts", "schedule_saved"]])(
    "opens Timesheets with %s=%s, preserving context without calendar reads",
    async (key, value) => {
      const html = await renderPlanning({ ...origin, [key]: value });
      expect(html).toContain('data-testid="timesheets-section"');
      expect(html).toContain('data-testid="planning-timesheets-back"');
      expect(html).toContain('href="/dashboard/planning?view=agenda&amp;date=2026-11-26&amp;source=journal"');
      expect(html).not.toContain("org=org-b");
      expect(html).toContain('name="calendarOrigin" value="view=agenda&amp;date=2026-11-26&amp;source=journal"');
      expect(html.match(/id="timesheets"/g)).toHaveLength(1);
      expect(html).not.toContain('data-testid="planning-views"');
      if (key === "ts") expect(html).toContain("timesheets-notice-" + value);
      expect(reads.calendar).not.toHaveBeenCalled();
      expect(reads.workload).not.toHaveBeenCalled();
      expect(reads.myTimesheets).toHaveBeenCalledOnce();
      expect(reads.schedules).toHaveBeenCalledOnce();
    },
  );

  it("drops invalid dates and calendar origins without constructing an arbitrary destination", async () => {
    const html = await renderPlanning({
      section: "timesheets", view: "//elsewhere.example", date: "2026-11-31", source: "<invalid>",
    });
    expect(html).toContain('href="/dashboard/planning"');
    expect(html).not.toContain('name="calendarOrigin"');
    expect(html).not.toContain("elsewhere.example");
  });
});

describe("a personal render binds nothing (PR #4014 round 8)", () => {
  it("keeps the calendar's own links bare in the personal workspace", async () => {
    state.activeWorkspaceId = "personal";
    const html = await renderPlanning({ section: "timesheets" });
    expect(html).toContain('href="/dashboard/planning"');
    expect(html).not.toContain("org=");
  });
});
