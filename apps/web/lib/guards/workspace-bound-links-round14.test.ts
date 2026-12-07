import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PR #4014 round 14:
 *  1. ONE parse of a link's workspace: a repeated `org` (`?org=A&org=B`) is
 *     invalid — the gate shows "unavailable", never the first value over a
 *     page that would read unscoped;
 *  2. the timesheets link keeps the scoped calendar as its way back
 *     (`calendarOrg`), while the timesheets themselves stay unscoped;
 *  3. ANY failed or capped source suppresses the "nothing planned" copy;
 *  4. People and Partners recover an offer notice link before their role gate
 *     — only for an organization the person governs;
 *  5. the partial locales carry the booking source note.
 */

vi.mock("server-only", () => ({}));

const A = "0a1b2c3d-0000-4000-8000-00000000000a";
const B = "0a1b2c3d-0000-4000-8000-00000000000b";
const C = "0a1b2c3d-0000-4000-8000-00000000000c";

const state = vi.hoisted(() => ({
  active: "",
  complete: true,
  workspaces: [] as { id: string; kind: string; name: string; accentIndex: number; relationship?: string }[],
}));

vi.mock("@/lib/company/active-organization", () => ({
  getWorkspaceContext: async () => ({
    activeWorkspaceId: state.active,
    membershipsComplete: state.complete,
    workspaces: state.workspaces,
  }),
}));
vi.mock("@/lib/navigation/workspace-notice-labels", () => ({
  workspaceNoticeLabels: async () => ({ changed: "changed", unavailable: "unavailable", open: "open", opening: "opening", error: "error", home: "home" }),
}));
vi.mock("@/components/app/organization/workspace-changed-notice", () => ({
  WorkspaceChangedNotice: (props: { state: string; organizationId?: string; testId?: string }) =>
    createElement("p", { "data-notice": props.state, "data-org": props.organizationId ?? "", "data-testid": props.testId ?? "" }),
}));

import { orgLinkRecoveryOrganization } from "@/lib/auth/org-link-recovery";
import { offerNoticeWorkspaceRecovery } from "@/lib/navigation/linked-workspace-notice";
import { linkedWorkspaceOf, linkedWorkspaceParam, workspaceLinkGateApplies } from "@/lib/navigation/workspace-href";
import { linkedReadScopeOf, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { planningSourcesIncomplete } from "@/lib/planning/planning-model";
import {
  CALENDAR_ORG_PARAM,
  TIMESHEETS_PATH,
  calendarReturnHref,
  planningOriginParams,
  timesheetNoticeHref,
} from "@/lib/planning/timesheets-navigation";

const WEB = join(__dirname, "..", "..");
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8");
const html = (el: unknown) => (el ? renderToStaticMarkup(el as ReactElement) : null);

const ws = (id: string, name: string, relationship: string) =>
  ({ id, kind: "organization", name, accentIndex: 0, relationship });

beforeEach(() => {
  state.active = A;
  state.complete = true;
  state.workspaces = [
    { id: "personal", kind: "personal", name: "", accentIndex: 0 },
    ws(A, "Alpha", "owner"),
    ws(B, "Beta", "manager"),
    ws(C, "Gamma", "employee"),
  ];
});

describe("1. a repeated `org` is invalid everywhere — never its first value", () => {
  it("the one parse: none / one / invalid", () => {
    expect(linkedWorkspaceParam(new URLSearchParams(""))).toEqual({ kind: "none" });
    expect(linkedWorkspaceParam(new URLSearchParams(`org=${A.toUpperCase()}`))).toEqual({ kind: "one", id: A });
    expect(linkedWorkspaceParam(new URLSearchParams(`org=${A}&org=${B}`))).toEqual({ kind: "invalid" });
    expect(linkedWorkspaceParam(new URLSearchParams(`org=${A}&org=${A}`))).toEqual({ kind: "invalid" });
    expect(linkedWorkspaceParam(new URLSearchParams(`org=${A}&org=`))).toEqual({ kind: "invalid" });
    expect(linkedWorkspaceOf(new URLSearchParams(`org=${A}&org=${B}`))).toBeNull();
  });

  it("`?org=A&org=B` on the calendar (A active): the gate applies and answers `unavailable`, nothing of the page", async () => {
    expect(workspaceLinkGateApplies("/dashboard/planning", new URLSearchParams(`org=${A}&org=${B}`))).toBe(true);
    const out = html(await workspaceLinkGate("/dashboard/planning", Promise.resolve({ org: [A, B] })));
    expect(out).toContain('data-notice="unavailable"');
    expect(out).toContain('data-testid="workspace-link-guard"');
    // The same value twice is still not one value.
    expect(html(await workspaceLinkGate("/dashboard/planning", { org: [A, A] }))).toContain('data-notice="unavailable"');
    // …and the page's scope read never falls back to unscoped-as-A.
    expect(await linkedReadScopeOf({ org: [A, B] })).toBeNull();
  });

  it("one `org` naming the active workspace still renders the page (null)", async () => {
    expect(await workspaceLinkGate("/dashboard/planning", { org: A })).toBeNull();
    expect(await linkedReadScopeOf({ org: A })).toBe(A);
  });

  it("SECURITY: a repeated `org` never admits a company link past the role gate", () => {
    const workspace = { activeWorkspaceId: "personal", workspaces: state.workspaces as never, membershipsComplete: true };
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/partners", search: `org=${B}`, workspace })).toBe(B);
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/partners", search: `org=${B}&org=${B}`, workspace })).toBeNull();
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/partners", search: `org=${B}&org=${C}`, workspace })).toBeNull();
  });
});

describe("2. the timesheets link returns to the scoped calendar", () => {
  it("the origin carries `calendarOrg`, never `org`: the timesheets stay unscoped", () => {
    const origin = planningOriginParams({ view: "week", date: "2026-12-07", org: A.toUpperCase() });
    expect(origin.get(CALENDAR_ORG_PARAM)).toBe(A);
    expect(origin.has("org")).toBe(false);
    const link = TIMESHEETS_PATH + "&" + origin.toString();
    expect(new URLSearchParams(link.split("?")[1]).has("org")).toBe(false);
    expect(workspaceLinkGateApplies("/dashboard/planning", new URLSearchParams(link.split("?")[1]))).toBe(false);
  });

  it("the way back names the calendar's organization again", () => {
    // From the timesheets view, whose URL carries `calendarOrg`.
    const origin = planningOriginParams({ view: "week", date: "2026-12-07", calendarOrg: A });
    expect(calendarReturnHref(origin)).toBe(`/dashboard/planning?view=week&date=2026-12-07&org=${A}`);
    // An unscoped calendar returns unscoped.
    expect(calendarReturnHref(planningOriginParams({ view: "month" }))).toBe("/dashboard/planning?view=month");
    expect(calendarReturnHref(planningOriginParams({}))).toBe("/dashboard/planning");
    // An older timesheets URL that still carries `org` returns to that calendar.
    expect(calendarReturnHref(planningOriginParams({ org: A }))).toBe(`/dashboard/planning?org=${A}`);
    // Junk, a repeated value or a name never becomes a scope.
    expect(planningOriginParams({ org: [A, B] }).has(CALENDAR_ORG_PARAM)).toBe(false);
    expect(planningOriginParams({ calendarOrg: "Alpha UAB" }).has(CALENDAR_ORG_PARAM)).toBe(false);
  });

  it("a timesheet action's redirect keeps the return scope", () => {
    const form = new FormData();
    form.set("calendarOrigin", `view=week&date=2026-12-07&source=booking&${CALENDAR_ORG_PARAM}=${A}`);
    const href = timesheetNoticeHref("approved" as never, form);
    const query = new URLSearchParams(href.split("?")[1]!.split("#")[0]);
    expect(query.get(CALENDAR_ORG_PARAM)).toBe(A);
    expect(query.has("org")).toBe(false);
  });

  it("source: the back link is built from the origin, the forward link stays unbound", () => {
    const page = read("app/[locale]/dashboard/planning/page.tsx");
    expect(page).toContain("href={calendarReturnHref(calendarOriginParams)}");
    expect(page).toContain('href={calendarOrigin ? TIMESHEETS_PATH + "&" + calendarOrigin : TIMESHEETS_PATH}');
  });
});

describe("3. an incomplete plan never says `nothing planned`", () => {
  const ok = { status: "ok", count: 0 };
  const base = {
    booking: ok, project: ok, task: ok, journal: ok, finance: ok,
    invitation: ok, absence: ok, trip: ok, plan: ok, stage: ok,
  };

  type Source = { status: string; count: number; mayBeCut?: boolean };
  const incomplete = (over: Record<string, Source>) => planningSourcesIncomplete({ ...base, ...over });

  it("every source read in full → complete", () => {
    expect(planningSourcesIncomplete(base)).toBe(false);
    // Not switched on / another role's source is not a failed read.
    expect(incomplete({ plan: { status: "unavailable", count: 0 }, task: { status: "managers-only", count: 0 } })).toBe(false);
  });

  it("a capped project read, or a failed project / booking / finance / plan read → incomplete", () => {
    expect(incomplete({ project: { status: "ok", count: 100, mayBeCut: true } })).toBe(true);
    for (const key of ["project", "booking", "finance", "plan"] as const) {
      expect(incomplete({ [key]: { status: "error", count: 0 } }), key).toBe(true);
    }
  });

  it("source: the empty copy is suppressed by the one check; a capped read is said", () => {
    const page = read("app/[locale]/dashboard/planning/page.tsx");
    expect(page).toContain("const bookingsUnread = planningSourcesIncomplete(result.sources);");
    expect(page).toContain('if (sources.project.status === "error" || sources.project.mayBeCut === true) {');
  });
});

describe("4. People and Partners recover an offer notice link before their role gate", () => {
  beforeEach(() => {
    state.active = "personal";
  });

  it("a governed organization that is not active → the switch, the offer link kept for after it", async () => {
    const out = html(await offerNoticeWorkspaceRecovery(B, { testId: "partners-offer-workspace-recovery" }));
    expect(out).toContain('data-notice="changed"');
    expect(out).toContain(`data-org="${B}"`);
    // The layout admits exactly this request (People and Partners).
    const workspace = { activeWorkspaceId: "personal", workspaces: state.workspaces as never, membershipsComplete: true };
    for (const path of ["/dashboard/company/people", "/dashboard/company/partners"]) {
      expect(orgLinkRecoveryOrganization({ path, search: `offerNotice=candidate&offer=o1&org=${B}`, workspace }), path).toBe(B);
    }
  });

  it("an incomplete membership list → `try again`, never `unavailable`", async () => {
    state.complete = false;
    expect(html(await offerNoticeWorkspaceRecovery("0a1b2c3d-0000-4000-8000-0000000000ff"))).toContain('data-notice="read-failed"');
  });

  it("SECURITY: no `org`, the active organization, an employee-only or a foreign one → null (the role gate runs as before)", async () => {
    expect(await offerNoticeWorkspaceRecovery(undefined)).toBeNull();
    expect(await offerNoticeWorkspaceRecovery([B, B])).toBeNull();
    expect(await offerNoticeWorkspaceRecovery(C)).toBeNull();
    expect(await offerNoticeWorkspaceRecovery("0a1b2c3d-0000-4000-8000-0000000000ff")).toBeNull();
    state.active = B;
    expect(await offerNoticeWorkspaceRecovery(B)).toBeNull();
    const workspace = { activeWorkspaceId: "personal", workspaces: state.workspaces as never, membershipsComplete: true };
    expect(orgLinkRecoveryOrganization({ path: "/dashboard/company/partners", search: `offerNotice=candidate&org=${C}`, workspace })).toBeNull();
  });

  it("source: both pages ask before their role gate, and only for an offer notice", () => {
    for (const [page, notice] of [
      ["app/[locale]/dashboard/company/people/page.tsx", "sp.offerNotice !== undefined"],
      ["app/[locale]/dashboard/company/partners/page.tsx", "offerNotice !== undefined"],
    ] as const) {
      const src = read(page);
      const recovery = src.indexOf("await offerNoticeWorkspaceRecovery(");
      expect(recovery, page).toBeGreaterThan(-1);
      expect(src.indexOf(`if (${notice}) {\n    const offerRecovery`), page).toBeGreaterThan(-1);
      expect(recovery, page).toBeLessThan(src.indexOf('await requireRoleOrRedirect(locale, "company");'));
    }
  });
});

describe("5. the partial locales carry the booking source note", () => {
  it("et, lv, no", () => {
    for (const locale of ["et", "lv", "no"]) {
      const messages = JSON.parse(read("messages", `${locale}.json`)) as { planning: { sourceNotes: Record<string, string> } };
      expect(messages.planning.sourceNotes.bookingError, locale).toMatch(/\S/);
    }
  });
});
