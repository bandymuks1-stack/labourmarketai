import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { actsAsClient, resolveNeedsAudience, resolveNeedsSides } from "@/lib/company/agency-capability";
import { needsPageDoors } from "@/lib/company/needs-page-doors";

/**
 * OI-195 (owner 2026-12-09): the needs page shows every side an organization
 * has, side by side — never an either/or switch — plus a door to the open
 * needs it may offer itself on. The type × capability matrix below is the
 * whole contract.
 */

describe("resolveNeedsSides — type × capability matrix", () => {
  const cases: Array<[string, string[], string[], string]> = [
    // companyType, capabilities, sides, primary
    ["construction", [], ["need"], "need"],
    ["construction", ["employer"], ["need"], "need"],
    ["construction", ["client"], ["need"], "need"],
    ["construction", ["workforce_provider"], ["need", "offer"], "need"],
    ["other", [], ["need"], "need"],
    ["other", ["recruitment_partner"], ["need", "offer"], "need"],
    // an agency publishes its own needs too, whatever it declared (OI-195)
    ["staffing_agency", [], ["need", "offer"], "offer"],
    ["staffing_agency", ["employer"], ["need", "offer"], "offer"],
    // a declared CLIENT role makes an agency a client too (OI-195)
    ["staffing_agency", ["client"], ["need", "offer"], "offer"],
    ["staffing_agency", ["workforce_provider"], ["need", "offer"], "offer"],
  ];
  for (const [type, caps, sides, primary] of cases) {
    it(`${type} × [${caps.join(",") || "none"}] → ${sides.join("+")} (${primary})`, () => {
      expect(resolveNeedsSides({ companyType: type, capabilities: caps })).toEqual({ sides, primary });
    });
  }

  it("?audience= deep links keep working, but only for an available side", () => {
    const dual = { companyType: "construction", capabilities: ["workforce_provider"] };
    expect(resolveNeedsSides({ ...dual, requested: "offer" }).primary).toBe("offer");
    expect(resolveNeedsSides({ ...dual, requested: "need" }).primary).toBe("need");
    expect(resolveNeedsSides({ ...dual, requested: "bogus" }).primary).toBe("need");
    // no widening: a plain company asking for the offer side stays on need
    expect(resolveNeedsSides({ companyType: "construction", capabilities: [], requested: "offer" })).toEqual({
      sides: ["need"],
      primary: "need",
    });
    expect(resolveNeedsSides({ companyType: "staffing_agency", capabilities: [], requested: "need" })).toEqual({
      sides: ["need", "offer"],
      primary: "need",
    });
  });

  it("resolveNeedsAudience keeps the home doors: the same primary side, a choice only for declared clients", () => {
    for (const caps of [[], ["employer"], ["client"], ["workforce_provider"]]) {
      for (const type of ["construction", "staffing_agency", "other"]) {
        const s = resolveNeedsSides({ companyType: type, capabilities: caps });
        expect(resolveNeedsAudience({ companyType: type, capabilities: caps })).toEqual({
          audience: s.primary,
          canChoose: s.sides.length > 1 && actsAsClient(type, caps),
        });
      }
    }
  });

  it("actsAsClient accepts a declared client capability", () => {
    expect(actsAsClient("staffing_agency", ["client"])).toBe(true);
    expect(actsAsClient("staffing_agency", ["employer"])).toBe(true);
    expect(actsAsClient("staffing_agency", ["workforce_provider"])).toBe(false);
  });
});

describe("needsPageDoors", () => {
  it("both sides AND the board for a dual organization that may offer", () => {
    expect(needsPageDoors({ sides: ["need", "offer"], primary: "need", canOfferOnBoard: true })).toEqual([
      { key: "need", href: "/dashboard/company/needs?audience=need#demand-intake", active: true },
      { key: "offer", href: "/dashboard/company/needs?audience=offer#demand-intake", active: false },
      { key: "board", href: "/dashboard/services?board=1#open-needs", active: false },
    ]);
  });

  it("one side: no side doors (the intake is that side), the board door stays", () => {
    expect(needsPageDoors({ sides: ["need"], primary: "need", canOfferOnBoard: true })).toEqual([
      { key: "board", href: "/dashboard/services?board=1#open-needs", active: false },
    ]);
  });

  it("no board door without the authority the board itself checks", () => {
    expect(needsPageDoors({ sides: ["need"], primary: "need", canOfferOnBoard: false })).toEqual([]);
    expect(needsPageDoors({ sides: ["need", "offer"], primary: "offer", canOfferOnBoard: false }).map((d) => [d.key, d.active])).toEqual([
      ["need", false],
      ["offer", true],
    ]);
  });
});

describe("the needs page renders the sides, not an either/or switch", () => {
  const page = readFileSync(
    join(__dirname, "..", "..", "app", "[locale]", "dashboard", "company", "needs", "page.tsx"),
    "utf8",
  );

  it("reads the sides and lays out the doors with the pure helper", () => {
    expect(page).toContain("resolveNeedsSides(");
    expect(page).toContain("needsPageDoors(");
    expect(page).not.toContain("canChoose");
    expect(page).toContain('data-testid="company-needs-sides"');
    expect(page).toContain('data-testid="company-needs-open-needs-door"');
    // the per-side testids the earlier switch carried stay addressable
    expect(page).toContain("data-testid={`company-needs-audience-${door.key}`}");
  });

  it("the board door uses the same authority the board page checks", () => {
    expect(page).toMatch(/canOfferOnBoard =[\s\S]*projectOrganizationAuthority\([\s\S]*\.canManageInvitations/);
  });
});
