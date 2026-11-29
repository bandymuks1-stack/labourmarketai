import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CORE_NAV_IDS, getCoreNavItems, getHeaderOverflowNavItems } from "@/lib/config/navigation";
import { menuAreaHref, phoneMenuAreas } from "@/lib/navigation/dashboard-menu-areas";
import { actingRoleForWorkspace } from "@/lib/company/organization-switch";
import {
  CUSTOMER_HEADER_DOORS,
  customerHeaderDoors,
  ORGANIZATION_WORK_AREAS,
  organizationHeaderAreas,
} from "@/lib/navigation/work-areas";
import { existsSync } from "node:fs";

/**
 * NAVIGATION BY ROLE WITHOUT A SECOND CORE (owner P0-2, direction A,
 * 2026-11-03; independent review of #2995).
 *
 * The primary row is the A-03 core loop for everyone. What follows the role is
 * "More" and the phone sheet: for the person whose acting role in the ACTIVE
 * workspace is company or agency (the ONE resolver, `actingRoleForWorkspace`),
 * they open with that organization's own doors, the role's core first.
 */
const header = readFileSync(
  join(__dirname, "../../components/app/conversation/chat/conversation-header.tsx"),
  "utf8",
);
const ids = (items: readonly { id: string }[]) => items.map((i) => i.id);

describe("the header follows the acting role, the primary row stays the core loop", () => {
  it("the primary row is exactly the A-03 core loop, for every workspace", () => {
    expect(header).toMatch(/const primary = getCoreNavItems\(\);/);
    expect(ids(getCoreNavItems())).toEqual([...CORE_NAV_IDS]);
  });

  it("the acting role comes from the ONE resolver, with the held roles", () => {
    expect(header).toMatch(/actingRoleForWorkspace\(activeWorkspace, auth\?\.roles \?\? \[\]\)/);
    expect(header).toMatch(
      // The worker's own doors (job search, offers) lead, then the
      // organization's, the customer's and the catalogue's (2026-11-22).
      /const overflow = \[\.\.\.personalDoors, \.\.\.organizationAreas, \.\.\.customerDoors, \.\.\.getHeaderOverflowNavItems\(\{ isAdmin \}\)\]/,
    );
  });

  it("only an owner or manager who HOLDS the role gets the organization's doors", () => {
    const org = { kind: "organization", organizationType: "company", relationship: "owner" } as const;
    expect(actingRoleForWorkspace(org, ["company"])).toBe("company");
    expect(actingRoleForWorkspace(org, ["worker"])).toBeNull();
    expect(actingRoleForWorkspace({ ...org, relationship: "employee" }, ["company", "worker"])).toBe("worker");
    expect(actingRoleForWorkspace({ kind: "personal" }, ["company"])).toBeNull();
    // An agency organization where the person holds only the company role is
    // run as a company — the same answer the home and the assistant use.
    expect(actingRoleForWorkspace({ ...org, organizationType: "agency" }, ["company"])).toBe("company");
    expect(actingRoleForWorkspace({ ...org, organizationType: "agency" }, ["agency"])).toBe("agency");
  });

  it("a company leads with people · projects · hours; an agency with people · clients · projects", () => {
    expect(ids(organizationHeaderAreas("company")).slice(0, 3)).toEqual([
      "area:people",
      "area:projects",
      "area:work",
    ]);
    expect(ids(organizationHeaderAreas("agency")).slice(0, 3)).toEqual([
      "area:people",
      "area:clients",
      "area:projects",
    ]);
  });

  it("every organization door is listed once, and none repeats a core-loop destination", () => {
    const coreHrefs = new Set(getCoreNavItems().map((i) => i.href));
    for (const role of ["company", "agency"] as const) {
      const areas = organizationHeaderAreas(role);
      const hrefs = areas.map((a) => a.href);
      expect(new Set(hrefs).size).toBe(hrefs.length);
      for (const h of hrefs) expect(coreHrefs.has(h), h).toBe(false);
      for (const a of ORGANIZATION_WORK_AREAS) {
        if (!coreHrefs.has(a.href)) expect(hrefs, a.id).toContain(a.href);
      }
    }
  });

  it("a customer finds their requests first in More — by the HELD role, like the page's gate", () => {
    expect(header).toMatch(/const customerDoors = customerHeaderDoors\(auth\?\.roles \?\? \[\], activeWorkspace\);/);
    expect(CUSTOMER_HEADER_DOORS.map(({ href, tabLabelKey }) => [href, tabLabelKey])).toEqual([
      ["/dashboard/buyer", "roleDashboards.buyer.title"],
      ["/dashboard/buyer?tab=menu", "activitySetupHub.buyer"],
    ]);
    expect(existsSync(join(__dirname, "../../app/[locale]/dashboard/buyer/page.tsx"))).toBe(true);
    const coreHrefs = new Set(getCoreNavItems().map((i) => i.href));
    for (const d of CUSTOMER_HEADER_DOORS) expect(coreHrefs.has(d.href)).toBe(false);
  });

  it("REGRESSION (walk 41676554374): a customer whose ACTIVE role is worker still gets the door", () => {
    const personal = { kind: "personal" } as const;
    // holds customer + worker, active = worker (the normal post-onboarding state)
    expect(customerHeaderDoors(["worker", "customer"], personal)).toEqual(CUSTOMER_HEADER_DOORS);
    expect(customerHeaderDoors(["customer"], null)).toEqual(CUSTOMER_HEADER_DOORS);
    // no customer role → no door
    expect(customerHeaderDoors(["worker"], personal)).toEqual([]);
    expect(customerHeaderDoors([], personal)).toEqual([]);
    // an organization workspace → no door, even for a customer
    expect(customerHeaderDoors(["worker", "customer", "company"], { kind: "organization" })).toEqual([]);
    // the page's own gate asks for the same held role
    const buyer = readFileSync(join(__dirname, "../../app/[locale]/dashboard/buyer/page.tsx"), "utf8");
    expect(buyer).toMatch(/requireRoleOrRedirect\(locale, "customer"\)/);
  });
});


describe("the phone Menu keeps every admitted direct action exactly once", () => {
  const primary = getCoreNavItems();
  it("keeps the existing pending-invitations count on the mobile home logo", () => {
    expect(header).toContain('primary.some(item => item.id === "overview") ? badges.overview ?? 0');
    const logo = header.match(/data-testid="shell-logo-home"[\s\S]*?<\/Link>/)?.[0];
    expect(logo).toContain('invitations > 0');
    expect(logo).toContain('t("todayScreen.home.open.invitations", { n: invitations })');
    expect(logo).toContain('<NavBadge id="home-invitations" count={invitations}');
    expect(logo).toContain('"md:hidden"');
  });
  for (const actor of ["company", "agency", "personal", "customer"] as const) {
    it(`preserves ${actor} routes and granted scopes`, () => {
      const organization = actor === "company" || actor === "agency";
      const areas = organization ? organizationHeaderAreas(actor, { education: true }) : [];
      const customer = customerHeaderDoors(actor === "customer" ? ["worker", "customer"] : ["worker"], { kind: "personal" });
      const extras = getHeaderOverflowNavItems({ isAdmin: actor === "company" });
      const all = [...primary, ...areas, ...customer, ...extras];
      for (const hasHub of [false, true]) {
        const covered = hasHub ? ["/dashboard/company/people", "/dashboard/projects", "/dashboard/company/history"] : [];
        const { core, directDirectories, places, company } = phoneMenuAreas(primary, all, areas, covered);
        expect(ids(core)).toEqual(CORE_NAV_IDS.slice(1));
        expect(ids(directDirectories)).toEqual(actor === "company" ? ["area:people", "admin"]
          : actor === "agency" ? ["area:people"] : actor === "customer" ? ["area:buyer", "area:buyer-menu"] : []);
        const actual = [...core, ...directDirectories, ...places, ...company].map(menuAreaHref);
        expect(new Set(actual).size).toBe(actual.length);
        expect(actual.toSorted()).toEqual(all.filter(item => item.id !== "overview"
          && (primary.includes(item) || !covered.includes(menuAreaHref(item)))).map(menuAreaHref).toSorted());
        expect(actual.includes("/dashboard/admin")).toBe(actor === "company");
        expect(actual.includes("/dashboard/company/people?view=menu")).toBe(organization);
        expect(ids(places)).not.toContain("area:buyer");
        expect(company.length > 0).toBe(!hasHub && organization);
      }
    });
  }
});
