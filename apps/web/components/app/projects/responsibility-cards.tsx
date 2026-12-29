import { getTranslations } from "next-intl/server";
import { CalendarDays, MapPin, UserCheck } from "lucide-react";
import { Link } from "@/lib/i18n/navigation";
import { keepWorkspaceParam, rowWorkspaceOf, workspaceHref } from "@/lib/navigation/workspace-href";
import { formatUtcDate } from "@/lib/time/display";
import { isProjectStatus } from "@/lib/projects/project-lifecycle-model";
import type { ResponsibleCard, ResponsibilityRead } from "@/lib/projects/responsible-projects";
import { HomeRetry } from "@/components/app/home/home-retry";

export async function responsibilityLabels() {
  const [t, retry] = await Promise.all([getTranslations("projects"), getTranslations("homeRegions")]);
  return {
    heading: t("archiveToggle.responsible"),
    untitled: t("untitledProject"),
    back: t("myProjectsTitle"),
    unavailable: t("myProjectsUnavailable"),
    retry: retry("retry"),
    retrying: retry("retrying"),
    prev: t("archiveToggle.prev"),
    next: t("archiveToggle.next"),
    status: {
      draft: t("map.status.draft"), live: t("map.status.live"),
      paused: t("map.status.paused"), completed: t("map.status.completed"),
    },
  };
}

type Labels = Awaited<ReturnType<typeof responsibilityLabels>>;

export function ResponsibilityBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm font-semibold text-text-primary">
      <UserCheck aria-hidden className="h-4 w-4 shrink-0" />
      {label}
    </span>
  );
}

export function ResponsibilityFacts({ project, locale, labels }: {
  project: ResponsibleCard;
  locale: string;
  labels: Labels;
}) {
  const place = [project.city, project.country].filter(Boolean).join(", ");
  return (
    <>
      {isProjectStatus(project.status) ? (
        <span className="text-sm font-medium text-text-primary">{labels.status[project.status]}</span>
      ) : null}
      {place ? (
        <span className="inline-flex items-center gap-2 break-words text-sm text-text-secondary">
          <MapPin className="h-4 w-4 shrink-0" aria-hidden />{place}
        </span>
      ) : null}
      {project.startDate || project.endDate ? (
        <span className="inline-flex flex-wrap items-center gap-2 text-sm text-text-secondary">
          <CalendarDays className="h-4 w-4 shrink-0" aria-hidden />
          {project.startDate ? <time dateTime={project.startDate}>{formatUtcDate(project.startDate, locale)}</time> : "…"}
          {" – "}
          {project.endDate ? <time dateTime={project.endDate}>{formatUtcDate(project.endDate, locale)}</time> : "…"}
        </span>
      ) : null}
    </>
  );
}

export function ResponsibilityUnavailable({ labels }: { labels: Labels }) {
  return (
    <div role="status" className="card-border flex flex-wrap items-center justify-between gap-3 p-4">
      <p className="text-sm text-text-primary">{labels.heading} · {labels.unavailable}</p>
      <HomeRetry label={labels.retry} pendingLabel={labels.retrying} testid="responsibility-retry" />
    </div>
  );
}

export function ResponsibilityCards({ read, scope, workspaces, labels, locale, assigned, filters }: {
  read: ResponsibilityRead;
  scope: string | null | undefined;
  workspaces: readonly { readonly id: string; readonly kind: string }[];
  labels: Labels;
  locale: string;
  assigned?: ReadonlySet<string>;
  filters: { archived?: string; status?: string; page?: string };
}) {
  if (read.status !== "ok") return <ResponsibilityUnavailable labels={labels} />;
  // A worker who is also responsible keeps the original card and all of
  // its actions. That card carries the badge instead of a second copy.
  const cards = read.rows.filter((p) => !assigned?.has(p.id));
  if (!cards.length && read.page === 1 && !read.more) return null;
  function pageHref(page: number) {
    const params = new URLSearchParams({ responsibilityPage: String(page) });
    for (const key of ["archived", "status", "page"] as const) {
      const value = filters[key];
      if (typeof value === "string" && value) params.set(key, value);
    }
    return keepWorkspaceParam(`/dashboard/projects?${params}#responsibilities` as "/dashboard", scope);
  }
  return (
    <section id="responsibilities" className="flex flex-col gap-3" data-testid="project-responsibilities">
      <h2><ResponsibilityBadge label={labels.heading} /></h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {cards.map((project) => (
          <li key={project.id} className="min-w-0">
            <Link
              href={workspaceHref(`/dashboard/projects/${project.id}`, rowWorkspaceOf(project.organizationId, workspaces)) as "/dashboard"}
              className="card-border flex h-full flex-col gap-2 p-4 [overflow-wrap:anywhere] hover:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-cyan"
            >
              <span className="font-display text-base font-semibold text-text-primary">
                {project.title ?? labels.untitled}
              </span>
              <ResponsibilityFacts project={project} labels={labels} locale={locale} />
            </Link>
          </li>
        ))}
      </ul>
      {read.more || read.page > 1 ? (
        <nav aria-label={labels.heading} className="flex flex-wrap gap-4">
          {read.page > 1 ? <Link className="inline-flex min-h-11 items-center underline" href={pageHref(read.page - 1)}>{labels.prev}</Link> : null}
          {read.more ? <Link className="inline-flex min-h-11 items-center underline" href={pageHref(read.page + 1)}>{labels.next}</Link> : null}
        </nav>
      ) : null}
    </section>
  );
}
