import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  CalendarDays,
  Images,
  MapPin,
  MessageSquare,
  NotebookPen,
} from "lucide-react";

import type { WorkerProjectView } from "@/lib/projects/worker-project-access";
import {
  deriveProjectLocation,
  formatProjectPlace,
} from "@/lib/projects/location";
import { ProjectWorkGallery } from "@/components/app/project-work-gallery";
import { ProjectCourseTrack } from "@/components/app/projects/project-course-track";
import { deriveProjectCourse } from "@/lib/projects/project-course";
import { ProjectWeekGoal } from "@/components/app/projects/project-week-goal";
import { ProjectTraceRegion } from "@/components/app/projects/project-trace";
import { loadProjectTrace } from "@/lib/projects/project-trace-server";
import { deriveWeeklyGoal } from "@/lib/projects/weekly-goal";
import { listProjectTasks } from "@/lib/tasks/tasks";
import { listProjectStages } from "@/lib/projects/stages";
import { viewerWorkToday } from "@/lib/time/viewer-day";

/**
 * Worker/member project view (F11 / RC2). Shown when the visitor is a real
 * assigned worker on the project — only facts their session may read:
 * project card (live projects are RLS-readable), their OWN assignment, a
 * journal entry point and their own photo evidence on this project.
 *
 * Deliberately NO team list: pwa_select RLS gives a worker only their own
 * assignment row, and we never fake what we cannot read.
 */
export async function WorkerProjectPanel({
  locale,
  projectId,
  view,
  mapLink,
}: {
  locale: string;
  projectId: string;
  view: WorkerProjectView;
  /** The way back to the map the page built (the layer and time the person came from). */
  mapLink?: { href: string; label: string };
}) {
  const t = await getTranslations("projectOps.workerView");
  // THE PROJECT COURSE (Future Experience C): the stages this worker's
  // session may read (stage RLS admits assigned workers), as one shared
  // route. A failed read is UNKNOWN, never "no stages".
  const [stages, today, tasks] = await Promise.all([
    listProjectStages(projectId).catch(() => null),
    viewerWorkToday(),
    listProjectTasks(projectId).catch(() => null),
  ]);
  const course = deriveProjectCourse(stages, today.todayIso);
  // THIS WEEK'S GOAL: the tasks this worker's session may read (their own
  // and their team's) due this week — named as theirs, never the team's.
  const weekGoal = deriveWeeklyGoal(tasks, { todayIso: today.todayIso, scope: "mine" });
  // KAS PASIKEITĖ PROJEKTE: this worker's OWN chains on this project + the
  // project's own facts — never a co-worker's entry.
  const trace = await loadProjectTrace(projectId, "member", stages, tasks);

  const project = view.project;
  const location = deriveProjectLocation({
    city: project?.city ?? null,
    country: project?.country ?? null,
  });
  const place = formatProjectPlace(location);
  const active = view.assignment.status === "active";

  return (
    <div
      className="mx-auto flex w-full max-w-content flex-col gap-6"
      data-testid="worker-project-view"
    >
      <header className="flex flex-col gap-2">
        {mapLink ? (
          <Link
            href={mapLink.href}
            className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline"
            data-testid="project-map-link"
          >
            ← {mapLink.label}
          </Link>
        ) : null}
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("eyebrow")}
        </span>
        <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
          {project?.title ?? t("untitled")}
        </h1>
        <div className="flex flex-wrap gap-2">
          <span
            className={
              active
                ? "inline-flex items-center gap-1.5 rounded-full border border-state-success/40 bg-state-success/10 px-3 py-1 font-mono text-meta uppercase tracking-label text-state-success"
                : "inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary"
            }
            data-testid="worker-project-assignment-status"
          >
            {active ? t("assignmentActive") : t("assignmentEnded")}
          </span>
          {view.viaTeam ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary"
              data-testid="worker-project-via-team"
            >
              {t("viaTeam", { team: view.viaTeam })}
            </span>
          ) : null}
          {view.projectRole ? (
            <span
              className="inline-flex items-center rounded-full border border-ink-500 bg-ink-800 px-3 py-1 text-meta text-text-primary"
              data-testid="worker-project-role"
            >
              {t("role", { role: view.projectRole })}
            </span>
          ) : null}
          {place ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary">
              <MapPin className="h-3 w-3" aria-hidden />
              {place}
            </span>
          ) : null}
          {project?.startDate ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary">
              <CalendarDays className="h-3 w-3" aria-hidden />
              {project.startDate}
              {project.endDate ? ` – ${project.endDate}` : ""}
            </span>
          ) : null}
        </div>
        {!project && (
          <p
            className="card-border p-4 text-sm text-text-secondary"
            data-testid="worker-project-restricted"
          >
            {t("projectRestricted")}
          </p>
        )}
      </header>

      <ProjectCourseTrack course={course} locale={locale} />
      <ProjectWeekGoal goal={weekGoal} locale={locale} projectId={projectId} />

      {/* Direct actions — journal first: the worker's real lever on a project. */}
      <section className="flex flex-wrap gap-3">
        <Link
          href={`/${locale}/dashboard/journal`}
          data-testid="worker-project-journal-cta"
          className="inline-flex min-h-11 items-center gap-2 rounded-md bg-gradient-cta px-5 py-3 text-sm font-semibold text-text-on-brand transition-transform duration-fast ease-out hover:-translate-y-0.5"
        >
          <NotebookPen className="h-4 w-4" aria-hidden />
          {t("journalCta")}
        </Link>
        <Link
          href={`/${locale}/dashboard/communication`}
          data-testid="worker-project-chat-cta"
          className="inline-flex min-h-11 items-center gap-2 rounded-md border border-brand-blue/40 px-4 py-2.5 text-sm font-medium text-brand-blue transition-colors duration-fast hover:bg-brand-blue/10"
        >
          <MessageSquare className="h-4 w-4" aria-hidden />
          {t("chatCta")}
        </Link>
      </section>

      <ProjectTraceRegion trace={trace} locale={locale} />

      {/* Own photo evidence on this project — session RLS shows exactly the
          photos this worker attached to their own journal entries. */}
      <section className="flex flex-col gap-2" id="project-gallery">
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <Images className="h-3.5 w-3.5" aria-hidden />
          {t("galleryTitle")}
        </h2>
        <ProjectWorkGallery projectId={projectId} workerNames={new Map()} />
      </section>
    </div>
  );
}
