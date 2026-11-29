import { getTranslations } from "next-intl/server";

import { StructureTree, type StructureNode } from "@/components/ui/StructureTree";
import type { TeamBrigade } from "@/lib/company/team-brigades";
import { peopleOutsideTeams } from "@/lib/company/people-outside-teams";

/**
 * THE COMPANY'S TEAM STRUCTURE, read from what the people door already holds:
 * company → teams → people, plus the company's people who are in no team.
 *
 * A view only. It reads no new data and stores nothing: the teams, their
 * members and the company's people who could be added are exactly what the
 * teams panel already holds (names included; an id is never shown as a name). A team (a shift, a care team, a crew) has no stored link
 * to a parent team, so this is two levels and never draws a hierarchy the data
 * does not hold. Drawn by the shared `StructureTree` (DESIGN.md §10). It is
 * the people page's own `?view=structure` block (decision 0034), so the page
 * title names it.
 */
export async function CompanyTeamStructure({
  organizationName,
  teams,
}: {
  organizationName: string;
  teams: readonly TeamBrigade[];
}) {
  const t = await getTranslations("teamBrigades.structure");
  const outside = peopleOutsideTeams(teams);

  const teamNodes: StructureNode[] = teams.map((team) => ({
    id: `team-${team.id}`,
    label: <span className="break-words">{team.name}</span>,
    meta: t("kindTeam"),
    count: team.members.length,
    empty: t("teamEmpty"),
    children: team.members.map((m) => ({
      id: `team-${team.id}-${m.profileId}`,
      label: <span className="break-words">{m.name}</span>,
    })),
  }));
  const nodes: StructureNode[] = [
    {
      id: "company",
      label: <span className="break-words">{organizationName || t("company")}</span>,
      count: teams.length,
      meta: t("teamsCount"),
      empty: t("noTeams"),
      children: [
        ...teamNodes,
        ...(outside !== null && outside.length > 0
          ? [
              {
                id: "outside",
                label: t("outside"),
                count: outside.length,
                children: outside.map((p) => ({
                  id: `outside-${p.profileId}`,
                  label: <span className="break-words">{p.name}</span>,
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
      <StructureTree label={t("title")} nodes={nodes} openDepth={2} testId="company-team-tree" />
    </section>
  );
}
