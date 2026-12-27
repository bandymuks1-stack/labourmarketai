"use client";

import { UsersRound } from "lucide-react";
import { useTranslations } from "next-intl";

import { PersonPortrait } from "@/components/app/identity/person-portrait";
import { Link } from "@/lib/i18n/navigation";
import { playerInitials } from "@/lib/identity/player-identity";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import type { CrewPerson, ProjectCrew } from "@/lib/projects/project-crew-model";

/** The people and teams on one project; a face opens that person where the viewer may. */
export function ProjectCrewRow({ crew, workspaceId }: { crew: ProjectCrew; workspaceId: string | null | undefined }) {
  const t = useTranslations("marketMap.world");
  if (crew.teams.length === 0 && crew.people.length === 0) return null;
  const face = (p: CrewPerson) => {
    const label = p.name || t("crewUnnamed");
    const portrait = <PersonPortrait name={label} avatarUrl={p.avatarUrl} initials={playerInitials(p.name ?? "")} width="32px" />;
    return (
      <li key={p.profileId}>
        {p.workerId ? (
          <Link
            href={workspaceHref(`/dashboard/people/${p.workerId}`, workspaceId) as "/dashboard"}
            prefetch={false}
            title={label}
            aria-label={label}
            data-testid="world-crew-person"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl hover:bg-brand-blue/10"
          >
            {portrait}
          </Link>
        ) : (
          <span title={label} className="inline-flex min-h-11 min-w-11 items-center justify-center">
            {portrait}
            {/* A photo carries the name itself; initials do not. */}
            {p.avatarUrl ? null : <span className="sr-only">{label}</span>}
          </span>
        )}
      </li>
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="world-crew">
      {crew.teams.map((team) => (
        <div key={team.id} className="flex flex-wrap items-center gap-1 rounded-xl border border-ink-600 pl-2" data-testid="world-crew-team">
          <UsersRound aria-hidden className="size-4 text-text-muted" />
          {team.name ? <span className="font-medium text-text-primary [overflow-wrap:anywhere]">{team.name}</span> : null}
          <ul className="flex flex-wrap">{team.members.map(face)}</ul>
        </div>
      ))}
      {crew.people.length > 0 ? <ul className="flex flex-wrap">{crew.people.map(face)}</ul> : null}
    </div>
  );
}
