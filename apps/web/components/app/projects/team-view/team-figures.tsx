"use client";

import { useId, useState, type ReactNode } from "react";

import { Link } from "@/lib/i18n/navigation";
import { TEAM_VIEW_LIST_MAX, type ProjectTeamView } from "@/lib/projects/team-view-model";
import { cn } from "@/lib/utils";
import { TeamTaskLink } from "./team-person-panel";
import { useTeamWords } from "./team-words";

type FigureKey = "people" | "recorded" | "planned" | "tasks";

const ROW = "flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-sm text-text-primary";
const LINK = "inline-flex min-h-11 items-center text-sm font-medium text-brand-blue hover:underline";

/** THE WHOLE TEAM IN ONE LINE. Each figure is a button; pressing it lists the
 *  records it is made of. Recorded work and plans stay separate figures. */
export function TeamFigures({ view }: { readonly view: ProjectTeamView }) {
  const { t, hours, atLeast, day, recorded, planned, daysWindow } = useTeamWords();
  const [open, setOpen] = useState<FigureKey | null>(null);
  const listId = useId();
  const f = view.figures;

  const figures: readonly { key: FigureKey; label: string; value: string; note?: string }[] = [
    { key: "people", label: t("people"), value: String(view.people.length) },
    {
      key: "recorded",
      label: t("recorded"),
      value: recorded(f.recorded),
      ...(f.recorded.kind === "known" && f.recorded.entries > 0 ? { note: t("confirmed", { value: hours(f.recorded.confirmedHours) }) } : {}),
    },
    {
      key: "planned",
      label: t("planned"),
      value: planned(f.planned),
      ...(f.planned.kind === "known" && f.planned.hoursToDate !== null ? { note: t("plannedToDate", { value: hours(f.planned.hoursToDate) }) } : {}),
    },
    {
      key: "tasks",
      label: t("tasksDone"),
      value:
        f.tasks === null ? t("unread") : f.tasks.total === 0 ? t("tasksNone") : atLeast(t("doneOf", { done: f.tasks.done, total: f.tasks.total }), f.tasks.atLeast),
    },
  ];

  const rest = (total: number) => (total > TEAM_VIEW_LIST_MAX ? ` (+${total - TEAM_VIEW_LIST_MAX})` : "");
  const records: Record<FigureKey, ReactNode> = {
    people: view.people.slice(0, TEAM_VIEW_LIST_MAX).map((p) => (
      <li key={p.workerId} className={ROW}>
        {p.href ? (
          <Link href={p.href as "/dashboard"} prefetch={false} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
            {p.name}
          </Link>
        ) : (
          <span>{p.name}</span>
        )}
        <span className="text-text-secondary">{p.profession}</span>
      </li>
    )),
    recorded: (
      <>
        {view.people.slice(0, TEAM_VIEW_LIST_MAX).map((p) => (
          <li key={p.workerId} className={ROW}>
            {p.href ? (
              <Link href={p.href as "/dashboard"} prefetch={false} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
                {p.name}
              </Link>
            ) : (
              <span>{p.name}</span>
            )}
            <span className="text-text-secondary">
              {recorded(p.recorded)}
              {p.recorded.kind === "known" && p.recorded.entries > 0 ? ` · ${t("confirmed", { value: hours(p.recorded.confirmedHours) })}` : ""}
            </span>
          </li>
        ))}
        {f.unnamedHours > 0 ? (
          <li className={ROW}>
            <span>{t("unnamedHours")}</span>
            <span className="text-text-secondary">{hours(f.unnamedHours)}</span>
          </li>
        ) : null}
        {f.ledgerHours !== null ? (
          <li className={ROW}>
            <Link href={view.hoursHref as "/dashboard"} prefetch={false} className={LINK}>
              {t("ledger")} →
            </Link>
            <span className="text-text-secondary">{hours(f.ledgerHours)}</span>
          </li>
        ) : null}
      </>
    ),
    planned: (
      <>
        {f.planRows.slice(0, TEAM_VIEW_LIST_MAX).map((r) => (
          <li key={r.id} className={ROW}>
            <span>{r.name ?? t("personUnnamed")}</span>
            <span className="text-text-secondary">
              {day(r.from)}
              {r.to !== r.from ? ` – ${day(r.to)}` : ""} ·{" "}
              {r.hours !== null ? hours(r.hours) : r.window ? daysWindow({ days: r.days, ...r.window }) : t("daysNoTimes", { n: r.days })}
            </span>
          </li>
        ))}
        <li>
          <Link href={view.planHref as "/dashboard"} prefetch={false} className={LINK}>
            {t("openPlan")}
            {rest(f.planRows.length)} →
          </Link>
        </li>
      </>
    ),
    tasks: (
      <>
        {f.taskRows.slice(0, TEAM_VIEW_LIST_MAX).map((task) => (
          <li key={task.id}>
            <TeamTaskLink task={task} />
          </li>
        ))}
        <li>
          <Link href={view.tasksHref as "/dashboard"} prefetch={false} className={LINK}>
            {t("allTasks")}
            {rest(f.taskRows.length)} →
          </Link>
        </li>
      </>
    ),
  };
  const current = figures.find((x) => x.key === open) ?? null;

  return (
    <div className="flex flex-col gap-2" data-testid="team-figures">
      <div role="group" aria-label={t("figuresLabel")} className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {figures.map((x) => (
          <button
            key={x.key}
            type="button"
            aria-expanded={open === x.key}
            aria-controls={open === x.key ? listId : undefined}
            onClick={() => setOpen((cur) => (cur === x.key ? null : x.key))}
            data-testid={`team-figure-${x.key}`}
            className={cn(
              "flex min-h-11 min-w-0 flex-col gap-0.5 rounded-card border bg-ink-800/50 p-3 text-left transition-colors duration-fast hover:border-brand-blue/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue motion-reduce:transition-none",
              open === x.key ? "border-brand-blue" : "border-ink-600",
            )}
          >
            <span className="text-meta text-text-muted">{x.label}</span>
            <span className="break-words font-display text-title font-semibold tabular-nums text-text-primary">{x.value}</span>
            {x.note ? <span className="text-meta tabular-nums text-text-secondary">{x.note}</span> : null}
          </button>
        ))}
      </div>
      {current ? (
        <ul
          id={listId}
          aria-label={current.label}
          data-testid="team-figure-records"
          className="flex flex-col divide-y divide-ink-600/60 rounded-card border border-ink-600 bg-ink-800/50 px-4 py-1"
        >
          {records[current.key]}
          {(current.key === "people" || current.key === "recorded") && view.people.length > TEAM_VIEW_LIST_MAX ? (
            <li className={ROW}>+{view.people.length - TEAM_VIEW_LIST_MAX}</li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
