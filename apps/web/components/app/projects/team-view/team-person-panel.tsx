"use client";

import { useId, useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";

import { MessageButton } from "@/components/app/message-button";
import { useDisplayedWorkspaceId } from "@/components/app/workspace/displayed-workspace-field";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Link } from "@/lib/i18n/navigation";
import { setProjectPersonRoleAction } from "@/lib/projects/actions";
import type { ReadinessStatus } from "@/lib/projects/operations-derive";
import type { ProjectPersonRole, TeamViewPerson, TeamViewTask } from "@/lib/projects/team-view-model";
import { useTeamWords } from "./team-words";

/** Tasks named in the panel; the rest is counted behind the project's list. */
const PANEL_TASKS = 5;

function Fact({ label, children, testId }: { readonly label: string; readonly children: ReactNode; readonly testId?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1" data-testid={testId}>
      <dt className="text-meta text-text-muted">{label}</dt>
      <dd className="flex min-w-0 flex-col gap-1 break-words text-sm text-text-primary">{children}</dd>
    </div>
  );
}

export function TeamTaskLink({ task }: { readonly task: TeamViewTask }) {
  const { t, day } = useTeamWords();
  const tTasks = useTranslations("tasks");
  return (
    <Link
      href={task.href as "/dashboard"}
      prefetch={false}
      className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-sm text-text-primary underline-offset-4 hover:underline focus-visible:underline"
    >
      <span className="min-w-0 break-words">{task.title}</span>
      <span className={task.overdue ? "text-meta text-state-warning" : "text-meta text-text-muted"}>
        {tTasks(`status.${task.status}`)}
        {task.dueDay ? ` · ${t("due", { date: day(task.dueDay) })}` : ""}
        {task.overdue ? ` · ${t("overdue")}` : ""}
      </span>
    </Link>
  );
}

/** The person's role on this project, in the manager's words. The person sees
 *  it on their own project page; it gives no rights. Empty = none stated. */
function ProjectRoleField({ value }: { readonly value: ProjectPersonRole }) {
  const { t } = useTeamWords();
  const workspaceId = useDisplayedWorkspaceId();
  const id = useId();
  const [role, setRole] = useState(value.role ?? "");
  const [pending, startTransition] = useTransition();
  const [answer, setAnswer] = useState<"saved" | "failed" | null>(null);
  return (
    <form
      className="flex flex-col gap-1"
      data-testid="team-person-role"
      onSubmit={(e) => {
        e.preventDefault();
        setAnswer(null);
        startTransition(async () => {
          const res = await setProjectPersonRoleAction(value.assignmentId, role, workspaceId);
          setAnswer(res.ok ? "saved" : "failed");
        });
      }}
    >
      <Label htmlFor={id}>{t("role")}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          value={role}
          maxLength={80}
          autoComplete="off"
          onChange={(e) => {
            setRole(e.target.value);
            setAnswer(null);
          }}
          className="w-64 max-w-full"
        />
        <Button type="submit" variant="secondary" disabled={pending}>
          {t("roleSave")}
        </Button>
        {answer ? (
          <span role="status" className={answer === "saved" ? "text-meta text-state-success" : "text-meta text-state-warning"}>
            {t(answer === "saved" ? "roleSaved" : "roleFailed")}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** WHAT THIS MANAGER MAY ALREADY READ about one person on this project, in one
 *  compact panel under the card. The one thing written here is the person's
 *  role on this project (`ProjectRoleField`). */
export function TeamPersonPanel({
  id,
  person,
  projectId,
  tasksHref,
  readinessLabels,
  onClose,
}: {
  readonly id: string;
  readonly person: TeamViewPerson;
  readonly projectId: string;
  readonly tasksHref: string;
  readonly readinessLabels: Readonly<Record<ReadinessStatus, string>>;
  readonly onClose: () => void;
}) {
  const { t, day, recorded, confirmedOf, planned } = useTeamWords();
  const a = person.absence;
  const r = person.recorded;
  const confirmed = confirmedOf(r);
  const more = (person.openTasks?.length ?? 0) - PANEL_TASKS;
  return (
    <section
      id={id}
      aria-label={person.name}
      data-testid="team-person-panel"
      className="flex scroll-mt-20 flex-col gap-4 rounded-card border border-brand-blue/50 bg-ink-800 p-4"
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <p className="break-words font-display text-title font-semibold tracking-tightest text-text-primary">{person.name}</p>
          <p className="text-sm text-text-secondary">{person.profession}</p>
          {person.responsibleFor.map((stage) => (
            <p key={stage} className="break-words text-sm text-text-secondary">
              {t("responsible", { stage })}
            </p>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className="flex size-11 shrink-0 items-center justify-center rounded-control border border-ink-500 text-text-secondary hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
        >
          <X className="size-4" aria-hidden />
        </button>
      </header>

      {person.projectRole ? <ProjectRoleField value={person.projectRole} /> : null}

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={t("recordedHere")} testId="team-person-recorded">
          <span>{recorded(r)}</span>
          {/* The entry count is already in the line above when no entry states a duration. */}
          {r.kind === "known" && r.entries > r.entriesWithoutDuration ? (
            <span className="text-text-secondary">
              {t("entries", { n: r.entries })}
              {confirmed ? ` · ${confirmed}` : ""}
            </span>
          ) : null}
          {person.lastEntryDay ? <span className="text-meta text-text-muted">{t("lastEntry", { date: day(person.lastEntryDay) })}</span> : null}
        </Fact>
        <Fact label={t("plannedHere")} testId="team-person-planned">
          {planned(person.planned)}
        </Fact>
        {a.kind === "self" ? null : (
          <Fact label={t("absence")} testId="team-person-absence">
            {a.kind === "now"
              ? t("awayUntil", { date: day(a.to) })
              : a.kind === "next"
                ? t("awayFrom", { from: day(a.from), to: day(a.to) })
                : a.kind === "noneVisible"
                  ? t("absenceNone")
                  : t("unread")}
          </Fact>
        )}
        <Fact label={t("readiness")} testId="team-person-readiness">
          {person.checklist.length === 0 ? (
            <span>{t("checklistNone")}</span>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {person.checklist.map((i, n) => (
                <li key={`${i.label}-${n}`}>
                  {i.label} <span className="text-text-muted">· {readinessLabels[i.status]}</span>
                </li>
              ))}
            </ul>
          )}
          {/* An unread standing is "—", never 0. */}
          <span className="text-meta text-text-muted">{t("skills", { n: person.confirmedSkills ?? "—" })}</span>
          {(person.openReviewItems ?? 0) > 0 ? <span className="text-meta text-state-warning">{t("review", { n: person.openReviewItems ?? 0 })}</span> : null}
        </Fact>
      </dl>

      <div className="flex flex-col gap-1" data-testid="team-person-tasks">
        <p className="text-meta text-text-muted">{t("tasksNow")}</p>
        {person.openTasks === null ? (
          <p className="text-sm text-text-primary">{t("unread")}</p>
        ) : person.openTasks.length === 0 ? (
          <p className="text-sm text-text-primary">{t("noTasks")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-ink-600/60">
            {person.openTasks.slice(0, PANEL_TASKS).map((task) => (
              <li key={task.id}>
                <TeamTaskLink task={task} />
              </li>
            ))}
          </ul>
        )}
        {more > 0 ? (
          <Link href={tasksHref as "/dashboard"} prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium text-brand-blue hover:underline">
            {t("allTasks")} (+{more})
          </Link>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {person.href ? (
          <Link
            href={person.href as "/dashboard"}
            prefetch={false}
            data-testid="team-person-open"
            className="inline-flex min-h-11 items-center rounded-control border border-brand-blue/40 px-4 text-sm font-medium text-brand-blue hover:bg-brand-blue/10"
          >
            {t("openPerson")} →
          </Link>
        ) : null}
        {/* The ONE conversation; nothing is sent until the manager writes. */}
        <MessageButton profileId={person.profileId} projectId={projectId} labelKey="messageWorker" variant="quiet" />
      </div>
    </section>
  );
}
