import { getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/Card";
import { Link } from "@/lib/i18n/navigation";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { topWorkDescriptions } from "@/lib/organization-evidence/company-work-history";
import { SemanticIcon } from "@/components/app/semantic-icon";
import { hoursKnown } from "@/components/app/work-in-numbers/format";
import { formatUtcDate } from "@/lib/time/display";
import { personRecordsHref, type PersonHistorySummary, type PersonRecordFilter } from "@/lib/organization-evidence/person-history-summary";
import type { PersonCompetencySignalsRead } from "@/lib/organization-evidence/competency-signals-read";
import { Stat, hoursText, nf, span } from "@/components/app/organization/company-work-history";

const RECORDS_LINK =
  "inline-flex min-h-11 items-center underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";
const RECORDS_CHIP =
  "inline-flex min-h-11 max-w-full items-center gap-2 break-words rounded-full border border-ink-600 bg-ink-800/40 px-3 py-1 text-sm text-text-primary transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";

/**
 * THE HISTORICAL PERSON CARD'S SUMMARY (company side, 2026-10-07): stated
 * hours, where the work was, hours by month, and the skills the organization's
 * own words point to. Presentational over `summarizePersonHistory` and
 * `readCompetencySignalsForPerson`; the records themselves are drawn by
 * `PersonImportedHistory` (one record renderer, not two).
 *
 * Honesty carried on screen: hours are the STATED hours; records that state
 * none are counted, not zeroed; a period total is its own figure, never in
 * the headline or a place's hours and never spread onto days or months; a record with no project/place stays in the history under its source
 * label or under "not recorded"; skills are DERIVED and not verified; a failed
 * skill read is said, never rendered as "no skills".
 */
export async function PersonHistorySummaryBlock({
  summary,
  signals,
  locale,
  personId,
  organizationId,
}: {
  summary: PersonHistorySummary;
  signals: PersonCompetencySignalsRead;
  locale: string;
  personId: string;
  organizationId: string;
}) {
  const recordsHref = (filter: PersonRecordFilter) => personRecordsHref(personId, organizationId, filter) as "/dashboard";
  const t = await getTranslations("companyPerson");
  const tSkill = await getTranslations("skillNames");
  const { history } = summary;
  const when = span(history.firstDate, history.lastDate, locale);

  return (
    <div className="flex flex-col gap-5" data-testid="company-person-summary">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Stat concept="object" value={String(summary.liveRecords)} label={t("stats.records")} href={recordsHref(null)} />
        {/* Day hours only: a period total is its own figure (below), never
            added in — the same figure each place line states. */}
        {hoursKnown({ hours: summary.dayHours, entries: summary.liveRecords }) ? (
          <Stat concept="time" value={`${nf(summary.dayHours)} h`} label={t("stats.hours")} href={recordsHref(null)} />
        ) : (
          <Stat concept="time" value="—" label={t("stats.hours")} href={recordsHref(null)} />
        )}
        <Stat concept="calendar" value={when ?? "—"} label={t("stats.period")} />
      </div>
      <div className="flex flex-col gap-1 text-meta leading-relaxed text-text-muted">
        {summary.recordsWithoutHours > 0 ? (
          <p data-testid="company-person-no-hours">{t("noHours", { count: summary.recordsWithoutHours })}</p>
        ) : null}
        {summary.recordsUndated > 0 ? (
          <p data-testid="company-person-undated">{t("undated", { count: summary.recordsUndated })}</p>
        ) : null}
        {summary.periodHours > 0 ? (
          <p data-testid="company-person-period-apart">{t("periodApart", { hours: nf(summary.periodHours) })}</p>
        ) : null}
        {summary.recordsWithoutWorkObject > 0 ? (
          <p data-testid="company-person-no-work-object">
            {t("noWorkObject", { count: summary.recordsWithoutWorkObject })}
          </p>
        ) : null}
      </div>

      <section id="company-person-places" className="flex scroll-mt-20 flex-col gap-2" aria-label={t("places.title")} data-testid="company-person-places">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("places.title")}</h2>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {history.places.map((p) => {
            // WHAT was done here: the organization's own words, most frequent
            // first, and the skills its words named in THESE records.
            const work = topWorkDescriptions(p.records);
            const ids = new Set(p.records.map((r) => r.id));
            const placeSkills =
              signals.kind === "ok"
                ? signals.signals.filter((s) => s.recordIds.some((id) => ids.has(id))).slice(0, 4)
                : [];
            return (
              <li key={p.key} className="min-w-0">
                <Card compact className="flex min-w-0 flex-col gap-2" data-testid="company-person-place" data-place={p.key}>
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex min-w-0 flex-col gap-0.5">
                      {p.scope.projectId ? (
                        <Link
                          href={workspaceHref(`/dashboard/projects/${p.scope.projectId}`, organizationId) as "/dashboard"}
                          className="inline-flex min-h-11 min-w-0 items-center break-words text-sm font-medium text-brand-blue hover:underline"
                          data-testid="company-person-place-project"
                          data-project={p.scope.projectId}
                        >
                          {p.name ?? t("places.none")} →
                        </Link>
                      ) : (
                        <span className="break-words text-sm font-medium text-text-primary">
                          {p.name ?? t("places.none")}
                        </span>
                      )}
                      <span className="text-meta text-text-muted">
                        {p.firstDate ? span(p.firstDate, p.lastDate, locale) : t("places.undated")}
                        {" · "}
                        {t("places.days", { count: p.recordedDays })}
                      </span>
                    </span>
                    <Link
                      href={recordsHref({ kind: "place", value: p.key })}
                      prefetch={false}
                      aria-label={`${p.name ?? t("places.none")}: ${hoursText(p.dayHours)}`}
                      className={`shrink-0 font-mono text-sm text-text-primary ${RECORDS_LINK}`}
                      data-testid="company-person-place-hours"
                    >
                      {hoursText(p.dayHours)}
                    </Link>
                  </span>
                  {p.periodHours > 0 ? (
                    <span className="text-meta text-text-muted" data-testid="company-person-place-period-apart">
                      {t("periodApart", { hours: nf(p.periodHours) })}
                    </span>
                  ) : null}
                  {work.length > 0 ? (
                    <ul className="flex flex-col gap-0.5" data-testid="company-person-place-work">
                      {work.map((w) => (
                        <li key={w.text} className="break-words text-meta leading-relaxed text-text-secondary">
                          {w.text}
                          {w.records > 1 ? <span className="font-mono text-text-muted"> ×{w.records}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {placeSkills.length > 0 ? (
                    <span className="flex flex-wrap gap-1.5" data-testid="company-person-place-skills">
                      {placeSkills.map((s) => (
                        <span key={s.slug} className="rounded-full border border-ink-600 px-2 py-0.5 text-meta text-text-secondary">
                          {tSkill.has(s.slug) ? tSkill(s.slug) : s.slug}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      </section>

      {summary.byMonth.length > 0 ? (
        <section className="flex flex-col gap-2" aria-label={t("months.title")} data-testid="company-person-months">
          <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("months.title")}</h2>
          <ul className="flex flex-wrap gap-2">
            {summary.byMonth.map((m) => (
              <li key={m.month}>
                <Link href={recordsHref({ kind: "month", value: m.month })} prefetch={false} className={RECORDS_CHIP}>
                {formatUtcDate(`${m.month}-01`, locale, { month: "short", year: "numeric" }) ?? m.month}
                <span className="font-mono text-meta text-text-muted">{hoursText(m.hours)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-2" aria-label={t("skills.title")} data-testid="company-person-skills">
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <SemanticIcon concept="evidence" label={t("skills.title")} className="h-3.5 w-3.5" />
          {t("skills.title")}
        </h2>
        {signals.kind === "ok" ? (
          signals.signals.length === 0 ? (
            <p className="text-sm text-text-secondary" data-testid="company-person-skills-empty">
              {t("skills.empty")}
            </p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {signals.signals.map((s) => (
                <li
                  key={s.slug}
                  data-testid="company-person-skill"
                  data-skill={s.slug}
                  className="max-w-full"
                >
                  <Link href={recordsHref({ kind: "skill", value: s.slug })} prefetch={false} className={RECORDS_CHIP}>
                  {tSkill.has(s.slug) ? tSkill(s.slug) : s.slug}
                  <span className="font-mono text-meta text-text-muted">{t("skills.records", { count: s.records })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )
        ) : (
          <p className="text-sm text-text-muted" data-testid="company-person-skills-unavailable">
            {t("skills.unavailable")}
          </p>
        )}
        {signals.kind === "ok" && signals.truncated ? (
          <p className="text-meta text-text-muted">{t("skills.truncated")}</p>
        ) : null}
      </section>
    </div>
  );
}
