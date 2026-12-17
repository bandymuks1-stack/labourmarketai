import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { dashboardDocumentDirectory, dashboardGoalHref, selectedDashboardGoal, selectedDashboardGoalFromSearch } from "@/lib/navigation/dashboard-goal";
import { PUBLIC_INTENT_IDS } from "@/lib/navigation/public-intents";
import {
  SIGNED_IN_GOAL_FUNCTIONS,
  signedInGoals,
  type GoalAdmission,
} from "@/lib/navigation/signed-in-goals";

/**
 * THE SIX GOALS, SIGNED IN (owner P0 2026-11-23: all six goals reachable on
 * public and signed-in screens, functions adapted to the role;
 * CAROUSEL_NAVIGATION_SPEC OD-1 (a), step N4).
 */
const APP_ROOT = resolve(__dirname, "..", "..");
const LOCALE_ROOT = join(APP_ROOT, "app", "[locale]");
const read = (rel: string) => readFileSync(join(APP_ROOT, rel), "utf8");
const en = JSON.parse(read("messages/en.json")) as Record<string, unknown>;

function pageExists(href: string): boolean {
  if (href.startsWith("/#")) return true; // a fragment of the landing
  const path = href.replace(/[?#].*$/, "").replace(/^\/+/, "");
  return [join(LOCALE_ROOT, path, "page.tsx"), join(LOCALE_ROOT, "(marketing)", path, "page.tsx")].some((c) =>
    existsSync(c),
  );
}
const messageAt = (key: string): unknown =>
  key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), en);

const WORKER: GoalAdmission = { heldRoles: ["worker"], opensCompanySpace: false, education: false };
const EMPLOYER: GoalAdmission = { heldRoles: ["company"], opensCompanySpace: true, education: false };
const INSTITUTION: GoalAdmission = { heldRoles: [], opensCompanySpace: true, education: true, canOpenEducation: true };
const CUSTOMER: GoalAdmission = { heldRoles: ["customer"], opensCompanySpace: false, education: false };
const NOBODY: GoalAdmission = { heldRoles: [], opensCompanySpace: false, education: false };
const ids = (a: GoalAdmission, goal: string) =>
  signedInGoals(a).find((g) => g.id === goal)!.functions.map((f) => f.id);

describe("addressed signed-in categories", () => {
  it("only holds the two full directory documents for their native links", () => {
    const document = new Headers({ "sec-fetch-dest": "document" });
    for (const category of ["organization", "menu"]) {
      const params = new URLSearchParams({ category });
      expect(dashboardDocumentDirectory("/dashboard", params, document)).toBe(category);
      expect(dashboardDocumentDirectory("/dashboard", params, new Headers({ accept: "text/html" }))).toBe(category);
      expect(dashboardDocumentDirectory("/dashboard", params, new Headers({ rsc: "1", accept: "text/html" }))).toBeNull();
      expect(dashboardDocumentDirectory("/dashboard", params, new Headers({ "sec-fetch-dest": "empty" }))).toBeNull();
      expect(dashboardDocumentDirectory("/dashboard/journal", params, document)).toBeNull();
    }
    for (const query of ["", "category=workers", "category=menu&group=places",
      "category=menu&category=organization", "category=organization&other=1"]) {
      expect(dashboardDocumentDirectory("/dashboard", new URLSearchParams(query), document)).toBeNull();
    }
  });

  it("keeps directory and group routing consistent without URLSearchParams.size", () => {
    const document = new Headers({ "sec-fetch-dest": "document" });
    for (const [query, goal, directory] of [
      ["category=menu", "menu", "menu"],
      ["category=organization", "organization", "organization"],
      ["category=menu&group=places", "menu", null],
      ["category=workers&group=2", "workers", null],
      ["category=menu&category=menu", null, null],
      ["category=menu&group=places&group=places", null, null],
      ["category=menu&notice=1", null, null],
    ] as const) {
      const search = new URLSearchParams(query);
      Object.defineProperty(search, "size", { value: undefined });
      expect(selectedDashboardGoalFromSearch(search), query).toBe(goal);
      expect(dashboardDocumentDirectory("/dashboard", search, document), query).toBe(directory);
    }
  });

  it("resolves every real category and leaves existing query views in control", () => {
    for (const id of [...PUBLIC_INTENT_IDS, "menu", "organization"] as const) {
      expect(dashboardGoalHref(id)).toBe(`/dashboard?category=${id}`);
      expect(selectedDashboardGoal({ category: id })).toBe(id);
    }
    for (const query of [
      {}, { category: "admin" }, { category: ["work", "workers"] },
      { category: "work", result: "experiences" }, { category: "workers", notice: "needs_company_role" },
    ]) expect(selectedDashboardGoal(query)).toBeNull();
  });

  it("keeps an addressed group on the same signed-in goal screen in the page and chrome", () => {
    for (const id of PUBLIC_INTENT_IDS) {
      expect(selectedDashboardGoal({ category: id, group: "2" })).toBe(id);
      expect(selectedDashboardGoalFromSearch(new URLSearchParams(`category=${id}&group=2`))).toBe(id);
    }
    const cases = [
      ["category=work&group=2&group=3", "work"],
      ["category=work&category=workers&group=2", null],
      ["category=work&group=2&result=experiences", null],
      ["category=menu&group=places", "menu"],
      ["category=menu&group=company", "menu"],
      ["category=menu&group=places&group=company", null],
      ["category=menu&group=places&result=experiences", null],
      ["category=menu&group=2", null],
      ["category=organization&group=2", null],
    ] as const;
    for (const [query, expected] of cases) {
      expect(selectedDashboardGoalFromSearch(new URLSearchParams(query))).toBe(expected);
    }
  });
});

describe("all six goals for every role", () => {
  it.each([["worker", WORKER], ["employer", EMPLOYER], ["institution", INSTITUTION], ["customer", CUSTOMER], ["nobody", NOBODY]] as const)(
    "%s: the six public goals in the public order, none empty",
    (_name, admission) => {
      const goals = signedInGoals(admission);
      expect(goals.map((g) => g.id)).toEqual([...PUBLIC_INTENT_IDS]);
      for (const g of goals) expect(g.functions.length, g.id).toBeGreaterThan(0);
    },
  );
});

describe("functions adapted to the role, never a page that turns the person away", () => {
  it("a worker gets their own steps, never an organization's area", () => {
    expect(ids(WORKER, "work")).toEqual(expect.arrayContaining(["area-world", "area-journal", "area-cv"]));
    for (const goal of PUBLIC_INTENT_IDS) {
      expect(ids(WORKER, goal).filter((id) => id.startsWith("area-") && !["area-world", "area-journal", "area-cv", "area-profile", "area-numbers", "area-gallery"].includes(id))).toEqual([]);
    }
  });

  it("offers the person's own documents in the Work category, for every person", () => {
    for (const a of [WORKER, CUSTOMER, NOBODY]) {
      const fn = signedInGoals(a).find((goal) => goal.id === "work")!.functions.find((f) => f.id === "documents");
      expect(fn).toMatchObject({ href: "/dashboard/documents", source: "personal" });
    }
  });

  it("puts the canonical job board first in the worker's Work category", () => {
    const functions = signedInGoals(WORKER).find((goal) => goal.id === "work")!.functions;
    expect(functions[0]).toMatchObject({ id: "jobs", href: "/jobs" });
    expect(functions.filter((fn) => fn.id === "jobs")).toHaveLength(1);
  });

  it("the opportunities station is the worker's (its route is worker-gated)", () => {
    expect(ids(EMPLOYER, "work")).not.toContain("area-world");
  });

  it("an employer's Find workers opens the need, candidates and people first", () => {
    expect(ids(EMPLOYER, "workers").slice(0, 3)).toEqual(["area-need", "area-candidates", "area-people"]);
  });

  it("the education area needs the capability; the customer door needs the role", () => {
    expect(ids(EMPLOYER, "partners")).not.toContain("area-education");
    expect(ids(INSTITUTION, "partners")).toContain("area-education");
    expect(ids(WORKER, "contractors")).not.toContain("area-buyer");
    expect(ids(CUSTOMER, "contractors")[0]).toBe("area-buyer");
  });

  // Owner instruction 2026-12-13: every person arriving for the first time
  // must easily create their own needs. The held-role gate on /dashboard/buyer
  // no longer hides that from a person: without the customer role they are
  // offered the role's EXISTING activation (its setupRoute), first in the
  // category; with it, their requests. Never both, never neither.
  it("every signed-in person can start their own need from the contractors goal", () => {
    for (const a of [WORKER, EMPLOYER, INSTITUTION, NOBODY]) {
      const fns = signedInGoals(a).find((g) => g.id === "contractors")!.functions;
      expect(fns[0]).toMatchObject({ id: "customer-setup", href: "/dashboard/start/buyer" });
      expect(fns.map((f) => f.id)).not.toContain("area-buyer");
    }
    expect(ids(CUSTOMER, "contractors")).not.toContain("customer-setup");
  });

  it("keeps operator routes private and offers each addressed function once per goal", () => {
    for (const a of [WORKER, EMPLOYER, INSTITUTION, CUSTOMER]) {
      for (const g of signedInGoals(a)) {
        expect(g.functions.some((f) => f.href.startsWith("/dashboard/admin"))).toBe(false);
        const destinations = g.functions.map((f) => f.href);
        expect(new Set(destinations).size, g.id).toBe(destinations.length);
      }
    }
  });
});

describe("every card is a real, existing step with a real label", () => {
  it("each href is an existing page (or a landing fragment) and each label exists in en", () => {
    for (const goal of PUBLIC_INTENT_IDS) {
      for (const fn of SIGNED_IN_GOAL_FUNCTIONS[goal]) {
        expect(pageExists(fn.href), `${goal}/${fn.id} → ${fn.href}`).toBe(true);
        expect(typeof messageAt(fn.labelKey), `${goal}/${fn.id} label ${fn.labelKey}`).toBe("string");
      }
    }
  });

  it("the homes mount the one navigator, never a second goal list", () => {
    const screen = read("components/app/today/today-screen.tsx");
    const company = read("components/app/organization/company-model-screen.tsx");
    expect(screen).toMatch(/<SignedInGoalNavigation \/>/);
    expect(company).toMatch(/<SignedInGoalNavigation \/>/);
    const dashboard = read("app/[locale]/dashboard/page.tsx");
    expect(dashboard).toMatch(/openingNavigation=\{!workerToday && !companyModel[\s\S]*?<SignedInGoalNavigation \/>/);
    const wrapper = read("components/navigation/signed-in-goal-navigation.tsx");
    expect(wrapper).toMatch(/<DashboardGoalRail \/>/);
    expect(wrapper).toMatch(/<GoalNavigation ownFunctions=\{own\} selectedGoal=\{selectedGoal\} requestedGroup=\{requestedGroup\} \/>/);
    expect(read("lib/navigation/signed-in-goals.ts")).not.toMatch(/PUBLIC_INTENT_IDS = |const .*GOAL_IDS/);
  });
});

describe("the main action stays on the first screen (owner P0 2026-11-07, Lane A/M review of N4)", () => {
  const before = (src: string, a: string, b: string) => {
    const i = src.indexOf(a);
    const j = src.indexOf(b);
    expect(i, a).toBeGreaterThan(-1);
    expect(j, b).toBeGreaterThan(-1);
    return i < j;
  };

  it("the worker home: regions (the one primary action) → goals → stations", () => {
    const src = read("components/app/today/today-screen.tsx");
    expect(before(src, 'data-testid="today-regions"', "<SignedInGoalNavigation")).toBe(true);
    expect(before(src, "<SignedInGoalNavigation", 'data-testid="today-stations"')).toBe(true);
  });

  it("the company home: title → approvals → primary action → goals → area switcher", () => {
    const src = read("components/app/organization/company-model-screen.tsx");
    expect(before(src, "<h2", "<OrganizationApprovalsCard")).toBe(true);
    expect(before(src, "<OrganizationApprovalsCard", 'testId="company-model-primary"')).toBe(true);
    expect(before(src, 'testId="company-model-primary"', "<SignedInGoalNavigation")).toBe(true);
    expect(before(src, "<SignedInGoalNavigation", "<AreaSwitcher")).toBe(true);
  });
});
