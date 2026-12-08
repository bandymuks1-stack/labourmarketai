import { describe, expect, it } from "vitest";

import { teamStructureScope } from "@/lib/company/team-structure-scope";

const CO_A = "company-a";
const CO_B = "company-b";
const org = (legacyCompanyId: string | null, organizationType: string = "company") => ({
  legacyCompanyId,
  organizationType,
});

describe("where the team structure is rooted", () => {
  it("under the company when it is the only company the viewer owns (their teams do not count)", () => {
    expect(teamStructureScope([org(CO_A), org(null, "team"), org(null, "team")], CO_A)).toBe("company");
  });

  it("a multi-company owner's teams are never placed under the selected company", () => {
    const owned = [org(CO_A), org(CO_B, "agency"), org(null, "team")];
    expect(teamStructureScope(owned, CO_A)).toBe("owner");
    expect(teamStructureScope(owned, CO_B)).toBe("owner");
  });

  it("a viewer who does not own this company (a manager) sees their own teams as theirs", () => {
    expect(teamStructureScope([org(CO_B)], CO_A)).toBe("owner");
    expect(teamStructureScope([], CO_A)).toBe("owner");
  });
});
