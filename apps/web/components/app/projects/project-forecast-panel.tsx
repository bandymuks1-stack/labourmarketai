import Link from "next/link";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { getTranslations } from "next-intl/server";

import type { ProjectForecastRead } from "@/lib/forecast/forecast-read";
import type { SavedForecasts } from "@/lib/forecast/saved-forecasts";
import { formatUtcDate, formatUtcDateTime } from "@/lib/time/display";

/**
 * THE PROJECT FORECAST — beside the project course, for the project's manager
 * only (lib/forecast/forecast-read.ts decides who). SEP-1: every line here is
 * a FORECAST read from recorded facts under stated assumptions, and the panel
 * says so in words; it never borrows the course's "done" shapes, and green is
 * not used (green means a second party confirmed someone's work).
 *
 * SEP-7: a figure the engine could not read is "unknown", never zero and
 * never "on track". Too little evidence is its own honest state.
 *
 * Team-level only, like the course: no names, no per-person figures.
 */
export async function ProjectForecastPanel({
  read,
  locale,
  projectId,
  workspaceId = null,
  history = null,
  projectIsDraft = false,
  historyHref,
}: {
  readonly read: ProjectForecastRead;
  readonly locale: string;
  readonly projectId: string;
  /** The workspace the page rendered for: the doors keep it. */
  readonly workspaceId?: string | null;
  readonly history?: SavedForecasts | null;
  readonly projectIsDraft?: boolean;
  readonly historyHref?: string;
}) {
  if (read.state === "not_manager") return null;
  const t = await getTranslations("projectForecast");

  const day = (iso: string | null) => (iso ? (formatUtcDate(iso, locale, { year: "numeric", month: "short", day: "numeric" }) ?? iso) : null);

  const shell = (state: string, body: React.ReactNode) => (
    <section
      id="project-forecast"
      aria-label={t("title")}
      data-testid="project-forecast"
      data-state={state}
      className="rounded-card border border-ink-600/70 bg-ink-800/50 p-4 sm:p-5"
    >
      <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("title")}</h2>
      {body}
      {historyHref && (
        <div className="mt-4 border-t border-ink-600/70 pt-2">
          <Link
            href={historyHref}
            prefetch={false}
            replace
            data-testid="forecast-history-link"
            className="inline-flex min-h-11 items-center text-support font-medium text-text-primary underline underline-offset-4"
          >
            {history ? t("saved.hide") : t("saved.show")}
          </Link>
          {history && (
            <div data-testid="forecast-history" data-state={history.state} className="space-y-2 text-support text-text-secondary">
              {history.state === "saved" ? (
                <>
                  <p>{t("saved.schedule")} · {history.cadence
                    ? history.cadence.enabled ? t(`saved.${history.cadence.mode}`) : t("saved.paused")
                    : t("unknown")}</p>
                  {history.versions.map((v) => (
                    <details key={v.version} className="rounded-lg border border-ink-600/70 px-3">
                      <summary className="mb-1 cursor-pointer py-3 text-text-primary">
                        {t("saved.version", { version: v.version })} · <time dateTime={v.computedAt}>{formatUtcDateTime(v.computedAt, locale)} UTC</time>
                      </summary>
                      <p className="pb-2 text-meta">{t("saved.asOf", { date: day(v.asOf) ?? v.asOf })}</p>
                      {v.status === "ok" ? (
                        <dl className="mb-3 grid gap-2 sm:grid-cols-3">
                          <div><dt>{t("completionLabel")}</dt><dd>{day(v.completionDate) ?? t("unknown")}</dd></div>
                          <div><dt>{t("deadlineLabel")}</dt><dd>{t(`risk.${v.deadlineRisk}`)}</dd></div>
                          <div><dt>{t("confidenceLabel")}</dt><dd>{t(`confidence.${v.confidence}`)}</dd></div>
                          {v.comparisonWithPrevious && (
                            <div className="flex flex-wrap gap-x-2 sm:col-span-3" data-testid="forecast-completion-shift">
                              <dt>{t("saved.finishShift", { version: v.comparisonWithPrevious.previousVersion })}</dt>
                              <dd className="font-semibold tabular-nums text-text-primary">
                                {new Intl.NumberFormat(locale, { signDisplay: "exceptZero" }).format(v.comparisonWithPrevious.completionShiftDays)}
                              </dd>
                            </div>
                          )}
                        </dl>
                      ) : (
                        <p className="mb-3">{v.status === "not_applicable" ? t("notApplicable") : t("insufficient")}</p>
                      )}
                    </details>
                  ))}
                </>
              ) : (
                <p role="status">
                  {history.state === "unavailable"
                    ? t("saved.unavailable")
                    : projectIsDraft ? t("saved.draft") : t("saved.empty")}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );

  if (read.state === "unavailable") {
    return shell(
      "unavailable",
      <p role="status" className="mt-2 text-support text-text-secondary">
        {t("unavailable")}
      </p>,
    );
  }

  const f = read.forecast;
  const note = (
    <p className="mt-1 text-meta leading-relaxed text-text-muted" data-testid="project-forecast-note">
      {t("notFact", { date: day(f.asOf) ?? f.asOf })}
    </p>
  );

  if (f.status !== "ok") {
    return shell(
      f.status,
      <>
        {note}
        <p role="status" className="mt-2 text-support text-text-secondary">
          {f.status === "not_applicable" ? t("notApplicable") : t("insufficient")}
        </p>
      </>,
    );
  }

  const completion = f.completion.date
    ? (day(f.completion.date) ?? t("unknown"))
    : f.completion.beyondHorizon
      ? t("beyondHorizon")
      : t("unknown");
  const left =
    f.remaining.remaining !== null && f.remaining.total !== null && f.remaining.unit
      ? t(f.remaining.unit === "tasks" ? "leftTasks" : "leftStages", { left: f.remaining.remaining, total: f.remaining.total })
      : t("unknown");
  const people =
    f.workforce.workersNeeded !== null && f.workforce.activePeople !== null
      ? t("peopleValue", { needed: f.workforce.workersNeeded, active: f.workforce.activePeople })
      : t("unknown");

  // Each forecast line opens the recorded facts it was read from.
  const operations = (anchor: string) =>
    keepWorkspaceParam(`/${locale}/dashboard/projects/${projectId}/operations#${anchor}`, workspaceId);
  const rows: { key: string; label: string; value: string; href: string }[] = [
    { key: "completion", label: t("completionLabel"), value: completion, href: operations("project-stages") },
    { key: "deadline", label: t("deadlineLabel"), value: t(`risk.${f.deadline.risk}`), href: operations("ops-manage") },
    {
      key: "left",
      label: t("leftLabel"),
      value: left,
      href: f.remaining.unit === "tasks" ? `/${locale}/dashboard/tasks?project=${projectId}&status=open` : operations("project-stages"),
    },
    { key: "people", label: t("peopleLabel"), value: people, href: "#stadium-field" },
    { key: "quality", label: t("qualityLabel"), value: t(`quality.${f.quality.risk}`), href: operations("project-defects") },
  ];

  return shell(
    "ok",
    <>
      {note}
      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {rows.map((r) => (
          <div key={r.key} className="relative flex min-h-11 flex-col" data-testid={`project-forecast-${r.key}`}>
            <dt className="text-meta text-text-muted">
              <Link
                href={r.href}
                className="after:absolute after:inset-0 after:content-[''] hover:text-brand-blue focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-brand-cyan"
              >
                {r.label}
              </Link>
            </dt>
            <dd className="text-support font-semibold text-text-primary">{r.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-meta text-text-muted" data-testid="project-forecast-confidence">
        {t("confidenceLabel")}: {t(`confidence.${f.confidence}`)}
      </p>
      {f.actions.length > 0 && (
        <div className="mt-3">
          <h3 className="text-meta font-semibold text-text-secondary">{t("actionsTitle")}</h3>
          <ul className="mt-1 list-disc pl-5 text-meta text-text-secondary" data-testid="project-forecast-actions">
            {f.actions.map((a) => (
              <li key={a.key}>{t(`action.${a.key}`)}</li>
            ))}
          </ul>
        </div>
      )}
      {f.assumptions.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-meta text-text-muted">{t("assumptionsTitle")}</summary>
          <ul className="mt-1 list-disc pl-5 text-meta text-text-muted" data-testid="project-forecast-assumptions">
            {f.assumptions.map((a) => (
              <li key={a.key}>{t(`assumption.${a.key}`)}</li>
            ))}
          </ul>
        </details>
      )}
    </>,
  );
}
