import { getTranslations } from "next-intl/server";

import { PersonName } from "@/components/app/identity/person-name";
import { StructureTree, type StructureNode } from "@/components/ui/StructureTree";
import type { TeamBrigade } from "@/lib/company/team-brigades";
import { peopleOutsideTeams, type CompanyRoster } from "@/lib/company/people-outside-teams";
import type { TeamStructureScope } from "@/lib/company/team-structure-scope";

/**
 * THE COMPANY'S TEAM STRUCTURE, read from what the people door already holds:
 * company → teams → people, plus the company's people who are in no team.
 *
 * A view only. It reads no new data and stores nothing: the teams and their
 * members are what the teams panel holds; "not in a team" is the company's
 * roster (the people page's own roster reads) minus every team member, with
 * the roster read's bound stated when it was reached, and a failed members
 * read stated as an incomplete list. Names only; an id is
 * never shown as a name. A team (a shift, a care team, a crew) has no stored
 * link to a parent team, so this is two levels and never draws a hierarchy
 * the data does not hold. Nor does a team have a stored link to a company:
 * with `scope = "owner"` (`team-structure-scope.ts`) the root is the owner's
 * own teams, never the selected company. Drawn by the shared `StructureTree`
 * (DESIGN.md §10). It is the people page's own `?view=structure` block
 * (decision 0034), so the page title names it.
 */
export async function CompanyTeamStructure({
  organizationName,
  teams,
  roster,
  scope,
  rosterReadLimit,
  workerIdByProfile = {},
}: {
  organizationName: string;
  teams: readonly TeamBrigade[];
  /** The company's people; null = the roster could not be read (unknown). */
  roster: CompanyRoster | null;
  scope: TeamStructureScope;
  rosterReadLimit: number;
  /** Members whose own page this viewer can open. */
  workerIdByProfile?: Readonly<Record<string, string>>;
}) {
  const t = await getTranslations("teamBrigades.structure");
  const outside = peopleOutsideTeams(roster, teams);

  const teamNodes: StructureNode[] = teams.map((team) => ({
    id: `team-${team.id}`,
    label: <span className="break-words">{team.name}</span>,
    meta: t("kindTeam"),
    count: team.members.length,
    empty: t("teamEmpty"),
    children: team.members.map((m) => ({
      id: `team-${team.id}-${m.profileId}`,
      label: <PersonName name={m.name} workerId={workerIdByProfile[m.profileId]} />,
      ...(m.teamRole === "lead" ? { meta: t("lead") } : {}),
    })),
  }));
  const nodes: StructureNode[] = [
    {
      id: scope === "company" ? "company" : "owner",
      label: (
        <span className="break-words">
          {scope === "company" ? organizationName || t("company") : t("ownerRoot")}
        </span>
      ),
      count: teams.length,
      meta: t("teamsCount", { count: teams.length }),
      empty: t("noTeams"),
      children: [
        ...teamNodes,
        ...(outside !== null && outside.people.length > 0
          ? [
              {
                id: "outside",
                label: t("outside"),
                count: outside.people.length,
                children: outside.people.map((p) => ({
                  id: `outside-${p.profileId}`,
                  label: <PersonName name={p.name} workerId={workerIdByProfile[p.profileId]} />,
                })),
              },
            ]
          : []),
      ],
    },
  ];

  return (
    <section className="flex flex-col gap-2" data-testid="company-team-structure">
      <p className="text-meta leading-relaxed text-text-muted">{t("scopeNote")}</p>
      {scope === "owner" ? (
        <p className="text-meta leading-relaxed text-text-muted" data-testid="company-team-owner-scope">
          {t("ownerScopeNote", { company: organizationName || t("company") })}
        </p>
      ) : null}
      <StructureTree label={t("title")} nodes={nodes} openDepth={2} testId="company-team-tree" />
      {outside?.incomplete ? (
        <p className="text-meta leading-relaxed text-text-muted" data-testid="company-team-outside-incomplete">
          {t("outsideIncomplete")}
        </p>
      ) : null}
      {outside?.capped ? (
        <p className="text-meta leading-relaxed text-text-muted" data-testid="company-team-outside-capped">
          {t("outsideCapped", { count: rosterReadLimit })}
        </p>
      ) : null}
    </section>
  );
}
