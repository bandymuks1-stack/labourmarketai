import { text } from "node:stream/consumers";
import { createElement, type ReactElement } from "react";
import { prerenderToNodeStream } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { COMMAND_REGISTRY } from "@/lib/navigation/command-registry";
import { ADMIN_NAV_ITEM } from "@/lib/config/navigation";
import { dashboardGoalHref } from "@/lib/navigation/dashboard-goal";
import { GOAL_ICONS } from "@/lib/navigation/nav-card-icons";
import { PUBLIC_INTENT_IDS } from "@/lib/navigation/public-intents";

const auth = vi.hoisted(() => ({ isAdmin: false, adminUiHidden: false }));
const admission = vi.hoisted(() => vi.fn());
const organizationDoors = vi.hoisted(() => vi.fn());
vi.mock("@/lib/company/organization-doors", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/company/organization-doors")>(),
  loadOrganizationDoors: organizationDoors,
}));
vi.mock("@/lib/auth/context", () => ({ useAuthOptional: () => auth }));
vi.mock("@/lib/navigation/signed-in-goals-server", () => ({ loadGoalAdmission: admission }));
vi.mock("@/components/layouts/nav-auth-ctas", () => ({ useSignedInHint: () => true }));
// The mock Link prefixes the locale exactly as the real next-intl Link does
// (`localePrefix: "always"`), so a rendered href is the one the browser gets.
vi.mock("@/lib/i18n/navigation", async () => {
  const { createElement } = await import("react");
  const getPathname = ({ href, locale }: { href: string; locale: string }) => `/${locale}${href}`;
  function Link({ href, locale, prefetch, ...rest }: { href: string; locale?: string; prefetch?: boolean } & Record<string, unknown>) {
    void prefetch;
    return createElement("a", { ...rest, href: getPathname({ href, locale: locale ?? "lt" }) });
  }
  return { Link, getPathname };
});
vi.mock("next-intl", () => ({ useLocale: () => "lt", useTranslations: () => (key: string) => key }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "lt",
  getTranslations: async () => Object.assign((key: string) => key, { has: () => false }),
}));

import { DashboardGoalMenuProvider, DashboardGoalRail, DashboardMenuGoals } from "@/components/navigation/dashboard-goal-choices";
import { loadSignedInGoalGroups, SignedInGoalNavigation } from "@/components/navigation/signed-in-goal-navigation";
import { GoalNavigation } from "@/components/navigation/goal-navigation";
import { OrganizationDoorsServer } from "@/components/app/organization/organization-doors-server";

const menu = {
  heading: "Ką norite padaryti?",
  otherPlaces: "Kitos vietos",
  organization: "Organizacijos erdvės",
  previous: "Atgal",
  next: "Pirmyn",
  cards: PUBLIC_INTENT_IDS.map((id) => ({ id, label: id, href: dashboardGoalHref(id), iconKey: GOAL_ICONS[id] })),
};

async function markup(element: ReactElement) {
  const { prelude } = await prerenderToNodeStream(element);
  return text(prelude);
}

function inDashboard(children: ReactElement) {
  return createElement(DashboardGoalMenuProvider, { menu }, children);
}

beforeEach(() => {
  auth.isAdmin = false;
  auth.adminUiHidden = false;
  admission.mockReset();
  organizationDoors.mockReset();
});

describe("the shared authenticated category navigation", () => {
  it("omits the organization card without an admitted organization and redirects direct visits", async () => {
    organizationDoors.mockResolvedValue({ organizationId: null, doors: [] });
    expect(await OrganizationDoorsServer({ presentation: "menu" })).toBeNull();
    await expect(OrganizationDoorsServer({ presentation: "directory" })).rejects.toMatchObject({
      digest: expect.stringContaining("/lt/dashboard?category=menu"),
    });
  });

  it("links the menu to a separate directory containing only the organization's admitted destinations", async () => {
    organizationDoors.mockResolvedValue({ organizationId: "qa", isStaffingAgency: true, doors: ["work", "needs", "calendar"] });
    const shortcut = await OrganizationDoorsServer({ presentation: "menu" });
    const directory = await OrganizationDoorsServer({ presentation: "directory" });
    if (!shortcut || !directory) throw new Error("Expected an admitted organization");
    const entry = await markup(shortcut);
    expect(entry).toContain('href="/lt/dashboard?category=organization"');
    expect(entry).toMatch(/<a\b[^>]*\sid="organization-areas-link"/);
    expect(entry).not.toContain('href="/lt/dashboard/projects"');
    const screen = await markup(directory);
    expect(screen).toContain('href="/lt/dashboard?category=menu#organization-areas-link"');
    expect(screen).toContain('href="/lt/dashboard/projects"');
    expect(screen).toContain('href="/lt/dashboard/company/needs"');
    expect(screen).toContain('href="/lt/dashboard/planning"');
    expect(screen).toContain("needsAgency");
    expect(screen).not.toContain('href="/lt/dashboard/company/education"');
    expect(screen).not.toContain('data-testid="goal-rail"');
  });

  it("puts the same six real category URLs in the menu and on the home rail", async () => {
    const home = await markup(inDashboard(createElement(DashboardGoalRail)));
    const header = await markup(inDashboard(createElement(DashboardMenuGoals)));
    for (const card of menu.cards) {
      expect(home).toContain(`href="/lt${card.href}"`);
      expect(header).toContain(`href="/lt${card.href}"`);
    }
    expect(header).toContain(menu.heading);
    expect(header).toContain(menu.otherPlaces);
    for (const id of ["tasks", "documents"]) {
      const command = COMMAND_REGISTRY.find((entry) => entry.id === id)!;
      expect(header.match(new RegExp(`href="/lt${command.route}"`, "g"))).toHaveLength(1);
    }
    expect(home).not.toContain(ADMIN_NAV_ITEM.href);
    expect(admission).not.toHaveBeenCalled();
  });

  it("only links overflow groups admitted in the current workspace and keeps the original category links", async () => {
    admission.mockResolvedValue({ heldRoles: ["worker"], opensCompanySpace: false, education: false });
    const personal = await loadSignedInGoalGroups();
    expect(Object.keys(personal)).toEqual(["work"]);
    const personalMenu = await markup(inDashboard(createElement(DashboardMenuGoals, { groups: personal })));
    expect(personalMenu).toContain('data-goal-id="work" data-goal-group="2"');
    expect(personalMenu).toContain('href="/lt/dashboard?category=work&amp;group=2"');
    expect(personalMenu).toContain('data-card-id="work"');
    expect(personalMenu).not.toContain('group=3');
    expect(personalMenu).not.toContain('category=workers&amp;group=2');

    admission.mockResolvedValue({ heldRoles: ["worker", "company"], opensCompanySpace: true, education: false, invitationOrganizationId: "private-scope" });
    const organization = await loadSignedInGoalGroups();
    expect(Object.keys(organization)).toEqual(["work", "workers"]);
    const organizationMenu = await markup(inDashboard(createElement(DashboardMenuGoals, { groups: organization })));
    expect(organizationMenu).toContain('href="/lt/dashboard?category=workers&amp;group=2"');
    expect(organizationMenu).toContain('data-goal-id="workers" data-goal-group="2"');
    expect(organizationMenu).toContain("siteNav.links.companyNeed");
    expect(organizationMenu).toContain("conversation.actions.company.inviteWorker.label");
    expect(organizationMenu).not.toContain("private-scope");
    expect(organizationMenu).not.toContain('data-card-id="invite-worker"');
    expect(await markup(inDashboard(createElement(DashboardGoalRail)))).not.toContain('data-goal-group=');
  });

  it("shows the canonical operator card immediately and respects the operator's opt-out", async () => {
    auth.isAdmin = true;
    expect(await markup(inDashboard(createElement(DashboardGoalRail)))).toContain(`href="/lt${ADMIN_NAV_ITEM.href}"`);
    auth.adminUiHidden = true;
    expect(await markup(inDashboard(createElement(DashboardGoalRail)))).not.toContain(ADMIN_NAV_ITEM.href);
  });

  it("opens the existing work records, bookings and scoped review functions", async () => {
    admission.mockResolvedValue({ heldRoles: ["worker"], opensCompanySpace: false, education: false });
    const work = await markup(await SignedInGoalNavigation({ selectedGoal: "work" }));
    const booking = COMMAND_REGISTRY.find((entry) => entry.id === "bookings")!;
    for (const href of [booking.route, "/dashboard/profile?tab=background", "/dashboard/profile?tab=skills"]) {
      expect(work).toContain(`href="/lt${href}"`);
    }
    const reviewInbox = COMMAND_REGISTRY.find((entry) => entry.id === "review_inbox")!;
    expect(work).not.toContain(`href="/lt${reviewInbox.route}"`);

    const workers = async () => markup(await SignedInGoalNavigation({ selectedGoal: "workers" }));
    expect(await workers()).not.toContain('data-card-id="invite-worker"');
    admission.mockResolvedValue({ heldRoles: ["company"], opensCompanySpace: true, education: false });
    const employer = await workers();
    expect(employer).toContain(`href="/lt${reviewInbox.route}"`);
    const drafts = COMMAND_REGISTRY.find((entry) => entry.id === "candidates")!;
    expect(employer).toContain(`href="/lt${drafts.route}"`);
    expect(await workers()).not.toContain('data-card-id="invite-worker"');
    admission.mockResolvedValue({ heldRoles: [], opensCompanySpace: true, education: false, invitationOrganizationId: "current-org" });
    expect(await workers()).toContain('href="/lt/dashboard/network?invite=1&amp;type=join_as_employee&amp;org=current-org"');
  });

  it("offers roster and supply only inside an operating agency; scopes the learner invitation to the active institution", async () => {
    const agency = async () => markup(await SignedInGoalNavigation({ selectedGoal: "agencies" }));
    const partners = async () => markup(await SignedInGoalNavigation({ selectedGoal: "partners" }));
    const ordinary = { heldRoles: ["agency"], opensCompanySpace: true, education: false };
    admission.mockResolvedValue(ordinary);
    expect(await agency()).not.toContain('data-card-id="agency-offer"');
    expect(await partners()).not.toContain('data-card-id="invite-learner"');
    admission.mockResolvedValue({ ...ordinary, operatesAgency: true });
    const operating = await agency();
    expect(operating).toContain('href="/lt/dashboard/company/people#company-team"');
    expect(operating).toContain('href="/lt/dashboard/company/needs?audience=offer#demand-intake"');

    admission.mockResolvedValue({ ...ordinary, education: true, canOpenEducation: true });
    expect(await partners()).toContain('href="/lt/dashboard/company/education"');
    expect(await partners()).not.toContain('data-card-id="invite-learner"');
    admission.mockResolvedValue({ ...ordinary, education: true, canOpenEducation: true, invitationOrganizationId: "current-org" });
    expect(await partners()).toContain('href="/lt/dashboard/network?invite=1&amp;type=join_organization&amp;relationship=student&amp;org=current-org"');
    admission.mockResolvedValue({ ...ordinary, opensCompanySpace: false, education: true, operatesAgency: true, invitationOrganizationId: "stale" });
    expect(await partners()).not.toContain('data-card-id="invite-learner"');
    expect(await agency()).not.toContain('data-card-id="agency-roster"');
  });

  it("server-renders a requested group while keeping every admitted function in desktop order", async () => {
    admission.mockResolvedValue({ heldRoles: ["worker"], opensCompanySpace: false, education: false });
    const html = await markup(await SignedInGoalNavigation({ selectedGoal: "work", requestedGroup: "2" }));
    expect(html).toContain('data-rail-part="groups"');
    expect(html).toMatch(/aria-label="1–8, siteNav.links.jobs[^"]*"/);
    expect(html).toMatch(/aria-label="9–15, conversation.results.experiences.title[^"]*"/);
    expect(html).toContain('data-rail-part="range">1–8</span>');
    expect(html).toMatch(/aria-label="[^"]*quickNav.capabilities[^"]*quickNav.background[^"]*"/);
    expect(html).toMatch(/aria-current="page"[^>]*href="\/lt\/dashboard\?category=work&amp;group=2"/);
    expect(html).toMatch(/<li[^>]*max-sm:hidden[^>]*><a[^>]*data-card-id="jobs"/);
    expect(html).not.toMatch(/<li[^>]*max-sm:hidden[^>]*><a[^>]*data-card-id="area-profile"/);
    expect(html.match(/data-card-id="jobs"/g)).toHaveLength(1);
    expect(html.indexOf('data-card-id="jobs"')).toBeLessThan(html.indexOf('data-card-id="area-profile"'));

    const invalid = await markup(await SignedInGoalNavigation({ selectedGoal: "work", requestedGroup: ["2", "3"] }));
    expect(invalid).toMatch(/aria-current="page"[^>]*href="\/lt\/dashboard\?category=work"/);
    expect(invalid).not.toMatch(/<li[^>]*max-sm:hidden[^>]*><a[^>]*data-card-id="jobs"/);
    const short = await markup(await SignedInGoalNavigation({ selectedGoal: "contractors" }));
    const publicCategory = await markup(await GoalNavigation({ selectedGoal: "work", publicDirectory: true }));
    expect(short).not.toContain('data-rail-part="groups"');
    expect(publicCategory).not.toContain('data-rail-part="groups"');
  });

  it.each([false, true])("server-renders only the selected functions with company membership %s", async (opensCompanySpace) => {
    admission.mockResolvedValue({ heldRoles: ["worker"], opensCompanySpace, education: false });
    const html = await markup(await SignedInGoalNavigation({ selectedGoal: "workers" }));
    expect(html).toContain('data-testid="goal-panel" data-goal="workers"');
    expect(html).toContain('href="/lt/company-need"');
    expect(html.includes('href="/lt/dashboard/company/people"')).toBe(opensCompanySpace);
    expect(html).not.toContain('data-testid="goal-rail"');
    expect(html).not.toContain('data-card-id="area-journal"');
    expect(html).not.toContain('data-testid="profession-box"');
    expect(html).not.toContain(ADMIN_NAV_ITEM.href);
  });
});
