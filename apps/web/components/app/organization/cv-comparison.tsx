import { getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/Card";
import { Link } from "@/lib/i18n/navigation";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { topWorkDescriptions } from "@/lib/organization-evidence/company-work-history";
import { personRecordsHref, type PersonHistorySummary } from "@/lib/organization-evidence/person-history-summary";
import type { PersonCompetencySignalsRead } from "@/lib/organization-evidence/competency-signals-read";
import { hoursFigure, hoursText, span } from "@/components/app/organization/company-work-history";

const FIGURE_LINK =
  "flex min-h-11 flex-col rounded-md transition-colors hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";

/**
 * THE SAME PERSON, TWO CVs (owner P0.2, 2026-10-13) — for the organization
 * that holds the history, on its own historical person card.
 *
 * LEFT is what a traditional CV says about this person, built from the SAME
 * facts and nothing more: name, role, employer, years. RIGHT is what the
 * organization's own records document: projects, the documented span,
 * recorded days, stated hours, the work as the timesheet described it, and
 * the skills those words named. Nothing is invented on either side; a fact
 * the data does not carry is said to be absent.
 *
 * This is the ORGANIZATION's internal view of history it recorded — not the
 * person's public profile and not something they manage until they claim it
 * (said on screen). Hours are day hours; period totals stay apart.
 */
export async function CvComparison({
  personName,
  relationship,
  organizationName,
  summary,
  signals,
  locale,
  personId,
  organizationId,
}: {
  personName: string;
  relationship: string | null;
  organizationName: string;
  summary: PersonHistorySummary;
  signals: PersonCompetencySignalsRead;
  locale: string;
  personId: string;
  organizationId: string;
}) {
  const recordsHref = personRecordsHref(personId, organizationId, null) as "/dashboard";
  const t = await getTranslations("companyPerson.cvCompare");
  const tSkill = await getTranslations("skillNames");
  const { history } = summary;
  const firstYear = history.firstDate?.slice(0, 4) ?? null;
  const lastYear = history.lastDate?.slice(0, 4) ?? null;
  const years = firstYear ? (firstYear === lastYear ? firstYear : `${firstYear}–${lastYear}`) : null;

  const projectPlaces = history.places.filter((p) => p.scope.projectId);
  // Distinct projects, not places: several places (and merged fragments,
  // already re-pointed to their canonical) can belong to one project.
  const projectCount = new Set(projectPlaces.map((p) => p.scope.projectId)).size;
  const allRecords = history.places.flatMap((p) => p.records);
  const recordedDays = new Set(allRecords.map((r) => r.activityDate).filter((d): d is string => !!d)).size;
  const topProjects = [...projectPlaces].sort((a, b) => b.dayHours - a.dayHours).slice(0, 3);
  const work = topWorkDescriptions(allRecords, 3);
  const skills = signals.kind === "ok" ? signals.signals.slice(0, 5) : [];

  return (
    <section className="flex flex-col gap-3" data-testid="cv-compare" aria-label={t("title")}>
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-xl font-semibold text-text-primary">{t("title")}</h2>
        <p className="text-meta leading-relaxed text-text-muted" data-testid="cv-compare-scope">
          {t("scope", { organization: organizationName })}
        </p>
      </header>
      <div className="grid gap-3 md:grid-cols-2">
        {/* LEFT — the traditional CV, from the same facts. */}
        <Card compact className="flex flex-col gap-2" data-testid="cv-compare-traditional">
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">{t("traditional.label")}</p>
          <p className="font-display text-lg font-semibold text-text-primary">{personName}</p>
          <dl className="flex flex-col gap-1 text-sm">
            <div className="flex gap-2">
              <dt className="text-text-muted">{t("traditional.role")}</dt>
              <dd className="text-text-primary">{relationship ?? t("absent")}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-text-muted">{t("traditional.employer")}</dt>
              <dd className="text-text-primary">{organizationName}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-text-muted">{t("traditional.years")}</dt>
              <dd className="text-text-primary">{years ?? t("absent")}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-text-muted">{t("traditional.skills")}</dt>
              <dd className="text-text-secondary">{t("traditional.skillsSelf")}</dd>
            </div>
          </dl>
        </Card>

        {/* RIGHT — what the records document. */}
        <Card compact className="flex flex-col gap-2 border-brand-blue/40" data-testid="cv-compare-living">
          <p className="font-mono text-meta uppercase tracking-label text-brand-blue">{t("living.label")}</p>
          <div className="grid grid-cols-3 gap-2">
            <a href="#company-person-places" className={FIGURE_LINK} data-testid="cv-compare-projects">
              <span className="font-mono text-2xl font-bold text-text-primary">{projectCount}</span>
              <span className="text-meta text-text-muted">{t("living.projects")}</span>
            </a>
            <Link href={recordsHref} className={FIGURE_LINK} data-testid="cv-compare-days">
              <span className="font-mono text-2xl font-bold text-text-primary">{recordedDays}</span>
              <span className="text-meta text-text-muted">{t("living.days")}</span>
            </Link>
            <Link href={recordsHref} className={FIGURE_LINK} data-testid="cv-compare-hours">
              <span className="font-mono text-2xl font-bold text-text-primary">{hoursFigure(history.dayHours, history.totalRecords)}</span>
              <span className="text-meta text-text-muted">{t("living.hours")}</span>
            </Link>
          </div>
          {history.firstDate ? (
            <p className="text-sm text-text-secondary" data-testid="cv-compare-span">
              {t("living.span", { span: span(history.firstDate, history.lastDate, locale) ?? "" })}
            </p>
          ) : null}
          {topProjects.length > 0 ? (
            <ul className="flex flex-col gap-1" data-testid="cv-compare-top-projects">
              {topProjects.map((p) => (
                <li key={p.key} className="flex items-center justify-between gap-2 text-sm">
                  <Link
                    href={workspaceHref(`/dashboard/projects/${p.scope.projectId}`, organizationId) as "/dashboard"}
                    className="inline-flex min-h-11 min-w-0 items-center break-words text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                  >
                    {p.name ?? t("absent")}
                  </Link>
                  <span className="shrink-0 font-mono text-meta text-text-muted">
                    {p.firstDate ? span(p.firstDate, p.lastDate, locale) : ""} · {hoursText(p.dayHours)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {work.length > 0 ? (
            <div className="flex flex-col gap-0.5">
              <p className="text-meta text-text-muted">{t("living.work")}</p>
              {work.map((w) => (
                <p key={w.text} className="text-meta leading-relaxed text-text-secondary">
                  {w.text}
                  <span className="font-mono text-text-muted"> ×{w.records}</span>
                </p>
              ))}
            </div>
          ) : null}
          {skills.length > 0 ? (
            <span className="flex flex-wrap gap-1.5">
              {skills.map((s) => (
                <Link
                  key={s.slug}
                  href={personRecordsHref(personId, organizationId, { kind: "skill", value: s.slug }) as "/dashboard"}
                  prefetch={false}
                  className="inline-flex min-h-11 items-center gap-1 rounded-full border border-ink-600 px-3 text-meta text-text-secondary transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                >
                  {tSkill.has(s.slug) ? tSkill(s.slug) : s.slug}
                  <span className="font-mono text-text-muted"> {s.records}</span>
                </Link>
              ))}
            </span>
          ) : null}
        </Card>
      </div>
    </section>
  );
}
