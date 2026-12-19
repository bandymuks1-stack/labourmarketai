"use client";

import { Badge } from "@/components/ui/Badge";
import { PersonPortrait } from "@/components/app/identity/person-portrait";
import type { TeamViewPerson } from "@/lib/projects/team-view-model";
import { cn } from "@/lib/utils";
import { useTeamWords } from "./team-words";

/** ONE PERSON on the project: the shared portrait, the name, the profession as
 *  recorded, and what needs a look. The whole card opens the person's panel. */
export function TeamPersonCard({
  person,
  open,
  panelId,
  onToggle,
}: {
  readonly person: TeamViewPerson;
  readonly open: boolean;
  readonly panelId: string;
  readonly onToggle: () => void;
}) {
  const { t, day } = useTeamWords();
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onClick={onToggle}
      data-testid={`stadium-player-open-${person.workerId}`}
      className={cn(
        "flex min-h-11 w-full items-start gap-3 rounded-card border bg-ink-800/50 p-3 text-left transition-colors duration-fast hover:border-brand-blue/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue motion-reduce:transition-none",
        open ? "border-brand-blue" : "border-ink-600",
      )}
    >
      <PersonPortrait name={person.name} avatarUrl={person.photoUrl} initials={person.initials} width="48px" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="break-words font-display text-base font-semibold leading-tight tracking-tightest text-text-primary">{person.name}</span>
        <span className="break-words text-sm text-text-secondary" data-testid="stadium-player-position">
          {person.profession}
        </span>
        {person.teams.length > 0 ? (
          <span className="flex flex-wrap gap-1.5" data-testid="stadium-player-teams">
            {person.teams.map((name, i) => (
              <Badge key={`${name ?? "team"}-${i}`} tone="neutral" className="max-w-full break-words normal-case">
                {name ?? t("teamUnnamed")}
              </Badge>
            ))}
          </span>
        ) : null}
        <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-text-muted">
          {person.openTasks && person.openTasks.length > 0 ? <span>{t("openTasks", { n: person.openTasks.length })}</span> : null}
          {person.docsMissing > 0 ? <span className="text-state-warning">{t("docsMissing", { n: person.docsMissing })}</span> : null}
          {person.absence.kind === "now" ? <span className="text-state-warning">{t("awayUntil", { date: day(person.absence.to) })}</span> : null}
        </span>
      </span>
    </button>
  );
}
