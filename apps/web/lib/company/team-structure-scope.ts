/**
 * WHERE THE TEAM STRUCTURE MAY BE ROOTED - pure.
 *
 * A team is an organizations row the person OWNS (`create_team_v1`:
 * `owner_profile_id` only). No column ties it to one company, so the teams
 * read is the viewer's own teams, whichever company is selected. The tree may
 * name the selected company as their parent only when that is the one
 * possible parent: the viewer owns this company's organization (the
 * `legacyCompanyId` mapping the people page already uses) and owns no other
 * company or agency. Otherwise the teams are the owner's own collection and
 * the tree says so - it never reparents the same teams under each company.
 */
export type TeamStructureScope = "company" | "owner";

export function teamStructureScope(
  ownedOrganizations: readonly {
    readonly legacyCompanyId: string | null;
    readonly organizationType?: string | null;
  }[],
  companyId: string,
): TeamStructureScope {
  const companies = ownedOrganizations.filter((o) => o.organizationType !== "team");
  return companies.length === 1 && companies[0]?.legacyCompanyId === companyId ? "company" : "owner";
}
