"use client";

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { UserPlus } from "lucide-react";

import { PersonIdentityCard, type IdentityMeta } from "@/components/app/identity/person-identity-card";
import { Badge } from "@/components/ui/Badge";
import { Link } from "@/lib/i18n/navigation";
import type { ReadinessStatus } from "@/lib/projects/operations-derive";
import type { ProjectTeamView as TeamView, TeamViewLane, TeamViewPerson, TeamViewTask } from "@/lib/projects/team-view-model";
import { cn } from "@/lib/utils";
import { TeamFigures } from "./team-figures";
import { TeamPersonPanel } from "./team-person-panel";
import { useTeamWords } from "./team-words";

/** An open place: dashed edge, what is missing, and the existing screen that
 *  fills it. The link IS the place, so the whole tile is the target. */
function OpenPlace({ href, title, detail }: { readonly href: string; readonly title: string; readonly detail?: string | null }) {
  const { t } = useTeamWords();
  return (
    <li className="min-w-0" data-testid="team-open-place">
      <Link
        href={href as "/dashboard"}
        prefetch={false}
        className="flex h-full min-h-11 items-center gap-3 rounded-card border border-dashed border-ink-500 p-3 transition-colors duration-fast hover:border-brand-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue motion-reduce:transition-none"
      >
        <UserPlus className="size-5 shrink-0 text-text-muted" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="break-words text-sm font-medium text-text-primary">{title}</span>
          {detail ? <span className="text-meta text-text-muted">{detail}</span> : null}
          <span className="text-sm font-medium text-brand-blue">{t("assign")} →</span>
        </span>
      </Link>
    </li>
  );
}

/**
 * THE PROJECT'S TEAM BY STAGE — the manager's own page grows its people field
 * into this: one line of figures, then each stage with the people who hold
 * work in it and the places nobody holds. Each person is the ONE shared
 * identity card (identity/person-identity-card.tsx, variant "assignment"); it
 * opens the person's panel right under itself, on a phone and on a wide screen
 * alike. One door leads to the move simulation with this project as its
 * source (`view.moveHref`).
 *
 * Rendered only in the manager branch of the project page; every fact arrives
 * from `buildProjectTeamView` (lib/projects/team-view-model.ts). The only
 * write is a person's role on this project, in the opened panel.
 */
export function ProjectTeamView({
  view,
  projectId,
  readinessLabels,
  focusIds,
  needDoor,
}: {
  readonly view: TeamView;
  readonly projectId: string;
  readonly readinessLabels: Readonly<Record<ReadinessStatus, string>>;
  /** The work area chosen above the field; null = everybody. */
  readonly focusIds: readonly string[] | null;
  /** The existing need door, offered beside the open places. */
  readonly needDoor: ReactNode;
}) {
  const { t, day } = useTeamWords();
  const tStages = useTranslations("projectStages");
  // The simulation's own name: one wording for it on both screens.
  const tMove = useTranslations("workforcePlanning.moveSim");
  const root = useRef<HTMLDivElement>(null);
  const base = useId();
  // Group + person: somebody holding work in two stages opens where tapped.
  const [selected, setSelected] = useState<string | null>(null);
  const panelId = `${base}-panel`;

  useEffect(() => {
    if (selected) document.getElementById(panelId)?.scrollIntoView({ block: "nearest" });
  }, [selected, panelId]);

  const close = () => {
    root.current?.querySelector<HTMLElement>('[data-testid="stadium-player"] button[aria-expanded="true"]')?.focus();
    setSelected(null);
  };

  const peopleById = new Map(view.people.map((p) => [p.workerId, p] as const));
  const focus = focusIds ? new Set(focusIds) : null;
  const shown = (ids: readonly string[]) => (focus ? ids.filter((id) => focus.has(id)) : ids);

  // The role on this project, the availability line and the work held here, in the card's own fact row.
  const metaOf = (person: TeamViewPerson): IdentityMeta[] => [
    ...(person.projectRole?.role ? [{ key: "role", kind: "role" as const, label: person.projectRole.role }] : []),
    ...(person.absence.kind === "now"
      ? [{ key: "absence", kind: "availability" as const, label: t("awayUntil", { date: day(person.absence.to) }) }]
      : []),
    ...(person.openTasks && person.openTasks.length > 0
      ? [{ key: "tasks", kind: "assignment" as const, label: t("openTasks", { n: person.openTasks.length }) }]
      : []),
  ];

  const cards = (group: string, ids: readonly string[]) =>
    shown(ids).map((id) => {
      const person = peopleById.get(id);
      if (!person) return null;
      const key = `${group}:${id}`;
      const open = selected === key;
      return (
        <Fragment key={key}>
          <li
            className={cn(
              "relative min-h-11 min-w-0 rounded-card border bg-ink-800/50 p-3 transition-colors duration-fast hover:border-brand-blue/60 motion-reduce:transition-none",
              open ? "border-brand-blue" : "border-ink-600",
            )}
            data-testid="stadium-player"
          >
            <PersonIdentityCard
              variant="assignment"
              density="compact"
              testid={`team-person-identity-${person.workerId}`}
              name={person.name}
              initials={person.initials}
              avatarUrl={person.photoUrl}
              professions={[person.profession]}
              meta={metaOf(person)}
              chips={
                person.teams.length > 0 || person.docsMissing > 0 ? (
                  <>
                    {person.teams.length > 0 ? (
                      <span className="contents" data-testid="stadium-player-teams">
                        {person.teams.map((name, i) => (
                          <Badge key={`${name ?? "team"}-${i}`} tone="neutral" className="max-w-full break-words normal-case">
                            {name ?? t("teamUnnamed")}
                          </Badge>
                        ))}
                      </span>
                    ) : null}
                    {person.docsMissing > 0 ? (
                      <span className="text-meta text-state-warning">{t("docsMissing", { n: person.docsMissing })}</span>
                    ) : null}
                  </>
                ) : null
              }
              // The caller's own control: it covers the whole card, so the card
              // opens the panel wherever it is tapped.
              actions={
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={open ? panelId : undefined}
                  aria-label={person.name}
                  onClick={() => setSelected(open ? null : key)}
                  data-testid={`stadium-player-open-${person.workerId}`}
                  className="absolute inset-0 rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
                />
              }
            />
          </li>
          {open ? (
            <li className="col-span-full min-w-0">
              <TeamPersonPanel
                id={panelId}
                person={person}
                projectId={projectId}
                tasksHref={view.tasksHref}
                readinessLabels={readinessLabels}
                onClose={close}
              />
            </li>
          ) : null}
        </Fragment>
      );
    });

  const taskPlaces = (tasks: readonly TeamViewTask[]) =>
    focus
      ? null
      : tasks.map((task) => (
          <OpenPlace
            key={task.id}
            href={task.href}
            title={task.title}
            detail={[t("taskOpen"), ...(task.dueDay ? [t("due", { date: day(task.dueDay) })] : [])].join(" · ")}
          />
        ));

  const GRID = "grid grid-flow-row-dense grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3";
  const lane = (l: TeamViewLane) => {
    const ids = shown(l.peopleIds);
    if (focus && ids.length === 0) return null;
    return (
      <section key={l.id} className="flex flex-col gap-3" data-testid="team-lane" aria-labelledby={`${base}-${l.id}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-ink-600 pb-2">
          <h3 id={`${base}-${l.id}`} className="min-w-0 break-words font-display text-title font-semibold tracking-tightest text-text-primary">
            <Link href={l.href as "/dashboard"} prefetch={false} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
              {l.name}
            </Link>
          </h3>
          <p className="text-meta text-text-muted">
            {tStages(`statuses.${l.status}`)}
            {l.start ? ` · ${day(l.start)}${l.end && l.end !== l.start ? ` – ${day(l.end)}` : ""}` : ""}
            {ids.length > 0 ? ` · ${t("lanePeople", { n: ids.length })}` : ""}
          </p>
        </div>
        <ul className={GRID}>
          {cards(l.id, l.peopleIds)}
          {taskPlaces(l.openTasks)}
          {!focus && l.needsPerson ? <OpenPlace href={l.assignHref} title={t("stageOpen")} /> : null}
        </ul>
        {!focus && l.outside > 0 ? <p className="text-meta text-text-muted">{t("outside", { n: l.outside })}</p> : null}
      </section>
    );
  };

  const unplaced = shown(view.unplacedIds);
  const looseTasks = focus ? [] : view.looseTasks;

  return (
    <div
      ref={root}
      className="flex flex-col gap-6"
      data-testid="project-team-view"
      onKeyDown={(e) => {
        if (e.key === "Escape" && selected) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <TeamFigures view={view} />

      {/* What if these people moved: the simulation, opened on this project. */}
      {view.moveHref ? (
        <Link
          href={view.moveHref as "/dashboard"}
          prefetch={false}
          className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
          data-testid="team-move-simulation"
        >
          {tMove("title")} →
        </Link>
      ) : null}

      {!focus && (view.openPlaces ?? 0) > 0 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1" data-testid="team-open-places">
          <p className="text-sm font-medium text-text-primary">{t("openPlaces", { n: view.openPlaces ?? 0 })}</p>
          {needDoor}
        </div>
      ) : null}
      {!view.placementKnown ? (
        <p role="status" className="text-sm text-text-secondary" data-testid="team-placement-unknown">
          {t("placementUnknown")}
        </p>
      ) : null}

      {view.lanes.map(lane)}

      {unplaced.length > 0 || looseTasks.length > 0 ? (
        <section className="flex flex-col gap-3" data-testid="team-unplaced" aria-labelledby={`${base}-unplaced`}>
          <h3 id={`${base}-unplaced`} className="border-b border-ink-600 pb-2 font-display text-title font-semibold tracking-tightest text-text-primary">
            {view.placementKnown && view.hasStages ? t("unplaced") : t("people")}
          </h3>
          <ul className={GRID}>
            {cards("unplaced", view.unplacedIds)}
            {taskPlaces(looseTasks)}
          </ul>
        </section>
      ) : null}

      {!focus && view.closedStages.length > 0 ? (
        <details className="rounded-card border border-ink-600" data-testid="team-closed-stages">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium text-text-secondary">
            {t("closedStages", { n: view.closedStages.length })}
          </summary>
          <ul className="flex flex-col divide-y divide-ink-600/60 px-4 pb-2">
            {view.closedStages.map((s) => (
              <li key={s.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-sm">
                <Link href={s.href as "/dashboard"} prefetch={false} className="inline-flex min-h-11 items-center text-text-primary underline-offset-4 hover:underline">
                  {s.name}
                </Link>
                <span className="text-meta text-text-muted">{tStages(`statuses.${s.status}`)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
