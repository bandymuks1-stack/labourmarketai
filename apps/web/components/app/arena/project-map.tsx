import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CalendarRange, MapPin, MessageSquare, Users } from "lucide-react";

import type { ProjectMapCard } from "@/lib/projects/map";
import type { ProjectProgress } from "@/lib/projects/progress-model";
import { CountUp } from "@/components/app/today/count-up";
import { hoursKnown } from "@/components/app/work-in-numbers/format";
import {
  WORKSPACE_ACCENT_DOT,
  WORKSPACE_PERSONAL_DOT,
} from "@/components/app/conversation/chat/workspace-chip";
import { workspaceAccentIndex } from "@/lib/company/organization-switch";
import { carryProjectListBack } from "@/lib/projects/project-list-address";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { dateLocale } from "@/lib/time/display";

/**
 * Manager MAP (TASK 07 slice 2 — MAP → ARENA → DRAFT). The infrastructure
 * view: each project is an arena card with its REAL team size and one click
 * into the ARENA (operations board) — max 2 clicks from map to action
 * (DESIGN_SOUL §4). No score, no fake activity; a project with zero workers
 * shows a plain zero and points at the draft.
 */
export async function ProjectMap({
  projects,
  locale,
  progress,
  workspace = null,
  listBack,
}: {
  projects: ProjectMapCard[];
  locale: string;
  /** The organization the LIST was explicitly opened for (`?org=A`, its
   *  read scope). Both project links keep it, so a switch made in another
   *  tab cannot open A's project for B. `null` (an account-wide list, an
   *  agency- or team-only result) leaves the links unbound (PR #4014). */
  workspace?: string | null;
  listBack?: string | null;
  /** Train D: per-project DERIVED progress (tasks + stages). Optional —
   *  surfaces without the read simply render no progress row. */
  progress?: Readonly<Record<string, ProjectProgress>>;
}) {
  const t = await getTranslations("projects.map");
  if (projects.length === 0) return null;

  // Workspace context (rebuild W6): a manager of SEVERAL organizations sees
  // which org each project belongs to — same deterministic accent hue as the
  // workspace chip. One org → no chip (nothing ambiguous to label).
  const distinctOrgs = new Set(projects.map((p) => p.organizationId ?? "—"));
  const showOrg = distinctOrgs.size > 1;
  // Server-rendered only (this is a server component), so the locale's own
  // date and number formats cannot drift between server and browser.
  const day = new Intl.DateTimeFormat(dateLocale(locale), { dateStyle: "medium", timeZone: "UTC" });
  const fmtDay = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`));
  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });

  return (
    <section className="flex flex-col gap-3" data-testid="project-map">
      <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
        {t("title")}
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {projects.map((p) => (
          <li
            key={p.id}
            className="card-border glow-hover rise-in flex h-full flex-col gap-3 p-5"
          >
            {/* Card body → STADIONAS (the live project view, T07.3). */}
            <Link
              href={carryProjectListBack(keepWorkspaceParam(`/${locale}/dashboard/projects/${p.id}`, workspace), listBack)}
              data-testid="project-stadium-link"
              className="flex flex-1 flex-col gap-3"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-display text-lg font-semibold tracking-tightest text-text-primary">
                  {p.title ?? t("untitled")}
                </span>
                {p.status &&
                ["draft", "live", "paused", "completed"].includes(p.status) ? (
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${
                      p.status === "live"
                        ? "border-state-success/50 text-state-success"
                        : p.status === "completed"
                          ? "border-ink-500 text-text-muted"
                          : "border-ink-500 text-text-secondary"
                    }`}
                    data-testid={`project-status-${p.id}`}
                  >
                    {t(`status.${p.status}`)}
                  </span>
                ) : null}
              </span>
              {showOrg && p.orgName ? (
                <span
                  className="inline-flex items-center gap-1.5 text-meta text-text-muted"
                  data-testid={`project-org-context-${p.id}`}
                >
                  <span
                    className={`size-2 flex-none rounded-full ${
                      p.organizationId
                        ? WORKSPACE_ACCENT_DOT[
                            workspaceAccentIndex(p.organizationId) %
                              WORKSPACE_ACCENT_DOT.length
                          ]
                        : WORKSPACE_PERSONAL_DOT
                    }`}
                    aria-hidden
                  />
                  {p.orgName}
                </span>
              ) : null}
              {p.city ? (
                <span className="inline-flex items-center gap-1.5 font-mono text-meta uppercase tracking-label text-text-muted">
                  <MapPin className="h-3.5 w-3.5" aria-hidden />
                  {p.city}
                </span>
              ) : null}
              {/* DOCUMENTED WORK — the span, days, hours and people the
                  project's OWN records carry (derived on read; a historical
                  project has no contract dates). Recorded participation,
                  never the current team below. Unreadable → nothing said. */}
              {p.documentedPeriod && p.documentedPeriod.firstDate ? (
                <span className="flex flex-col gap-1" data-testid={`project-documented-${p.id}`}>
                  <span className="inline-flex items-center gap-1.5 font-mono text-meta uppercase tracking-label text-text-muted">
                    <CalendarRange className="h-3.5 w-3.5" aria-hidden />
                    {t("documented.label")}
                  </span>
                  <span className="text-sm text-text-primary" data-testid={`project-documented-span-${p.id}`}>
                    {p.documentedPeriod.firstDate === p.documentedPeriod.lastDate
                      ? fmtDay(p.documentedPeriod.firstDate)
                      : `${fmtDay(p.documentedPeriod.firstDate)} – ${fmtDay(p.documentedPeriod.lastDate ?? p.documentedPeriod.firstDate)}`}
                  </span>
                  <span className="text-xs text-text-secondary">
                    {t("documented.facts", {
                      days: p.documentedPeriod.recordedDays,
                      hours: hoursKnown({ hours: p.documentedPeriod.dayHours, entries: p.documentedPeriod.recordedDays })
                        ? num.format(p.documentedPeriod.dayHours)
                        : "—",
                      people: p.documentedPeriod.people,
                    })}
                    {p.documentedPeriod.periodRecords > 0
                      ? ` · ${t("documented.periodHours", { hours: num.format(p.documentedPeriod.periodHours) })}`
                      : ""}
                  </span>
                </span>
              ) : p.documentedPeriod === null && p.status === "completed" ? (
                <span className="text-xs text-text-muted" data-testid={`project-documented-none-${p.id}`}>
                  {t("documented.none")}
                </span>
              ) : null}
              {/* Train D: derived progress — leaf-task percent only (stages are a
                  declared count when no task exists), computed at read time. No countable work → an honest
                  "no measurable progress yet" line, never 0% or 100%. */}
              {progress && progress[p.id] ? (
                progress[p.id].percent !== null ? (
                  <span
                    className="flex items-center gap-2"
                    data-testid={`project-progress-${p.id}`}
                  >
                    <span className="h-1.5 w-24 overflow-hidden rounded-full bg-ink-700">
                      <span
                        className="block h-full rounded-full bg-brand-blue"
                        style={{ width: `${progress[p.id].percent}%` }}
                      />
                    </span>
                    <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {progress[p.id].percent}% (
                      {progress[p.id].taskDone}/{progress[p.id].taskTotal})
                    </span>
                  </span>
                ) : progress[p.id].basis === "stages" ? (
                  <span
                    className="font-mono text-meta uppercase tracking-label text-text-muted"
                    data-testid={`project-progress-stages-${p.id}`}
                  >
                    {t("progressStages", {
                      done: progress[p.id].stageDone,
                      total: progress[p.id].stageTotal,
                    })}
                  </span>
                ) : (
                  <span
                    className="font-mono text-meta uppercase tracking-label text-text-muted"
                    data-testid={`project-progress-none-${p.id}`}
                  >
                    {t("progressNone")}
                  </span>
                )
              ) : null}
              <span className="mt-auto flex items-center gap-2">
                <Users className="h-4 w-4 text-brand-cyan" aria-hidden />
                <CountUp
                  text={p.assignedCount === null ? "—" : String(p.assignedCount)}
                  className="font-mono text-2xl font-bold tracking-tightest text-text-primary"
                />
                <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {t("teamLabel")}
                </span>
              </span>
            </Link>
            {/* Project-scoped actions: open the project board + a clearly
                scoped communication entry (systemic-ux-project-v1). */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Link
                href={keepWorkspaceParam(`/${locale}/dashboard/projects/${p.id}/operations`, workspace)}
                data-testid="project-operations-link"
                className="inline-flex min-h-11 w-fit items-center font-mono text-meta uppercase tracking-label text-brand-blue hover:underline"
              >
                {t("openArena")} →
              </Link>
              <Link
                href={`/${locale}/dashboard/communication`}
                data-testid="project-card-chat-cta"
                className="inline-flex min-h-11 w-fit items-center gap-1.5 font-mono text-meta uppercase tracking-label text-text-secondary hover:text-brand-blue hover:underline"
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                {t("chatCta")}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
