import { Suspense } from "react";
import { getTranslations } from "next-intl/server";

import { TeamWorkPending, shownOfPeople } from "@/components/app/organization/team-period-work";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Notice } from "@/components/ui/Notice";
import { Select } from "@/components/ui/Select";
import { resolveDemandTitle } from "@/lib/demand/sanitize-demand-title";
import { EVIDENCE_TIER_MESSAGE_KEY, type EvidenceTier } from "@/lib/evidence/evidence-tier";
import { Link } from "@/lib/i18n/navigation";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import type {
  MemberAvailability,
  NeedForComparison,
  TeamNeedComparison,
} from "@/lib/organization/team-need-comparison";
import { listStatedNeeds, loadTeamNeedComparison } from "@/lib/organization/team-work-read";
import type { TeamScopeOption, TeamWorkScope } from "@/lib/organization/team-work-summary";
import { formatUtcDate } from "@/lib/time/display";

/**
 * "PALYGINTI PAGAL POREIKĮ" — two of the organization's own teams beside ONE
 * of its stated needs (owner vision X, XVIII; its own block, decision 0034).
 *
 * The rows are the need's own requirements in the need's order; the columns
 * are the two teams in the order the manager picked them. A cell names the
 * people who have the skill and the evidence state of each (the one
 * `evidenceTier` vocabulary). Below: who is away or already assigned on the
 * need's dates. No total, no percentage, no better or worse team: the
 * decision is the manager's (PRODUCT_CONSTITUTION §19).
 *
 * Every bound is said: needs beyond the newest read, people of a team beyond
 * those shown, requirements the skills catalogue does not hold, people who
 * joined by invitation and could not be read.
 *
 * The need and the teams live in the URL (a plain GET form): no script, any
 * keyboard, one column on a phone. The needs are read here, not by the page
 * that only links to this screen; the comparison follows into its own
 * placeholder.
 */

const FIELD = "flex min-w-0 flex-col gap-1 text-meta text-text-secondary";
const NOTE = "text-meta leading-relaxed text-text-muted";

type T = Awaited<ReturnType<typeof getTranslations>>;

export async function TeamNeedComparisonView({
  locale,
  organizationId,
  currentOrg,
  teams,
  needId,
  picked,
  rosterCapped,
  rosterIncomplete,
  todayIso,
}: {
  readonly locale: string;
  /** The organization this page rendered for (the server-resolved workspace). */
  readonly organizationId: string;
  readonly currentOrg: string | null;
  /** The teams this organization's screen offers. */
  readonly teams: readonly TeamScopeOption[];
  /** The need named in the URL; used only when it is one of this
   *  organization's stated needs. */
  readonly needId: string | null;
  /** The two picked teams, in the order picked; null = not picked yet. */
  readonly picked: readonly TeamWorkScope[] | null;
  /** The roster read returned as many rows as it may read. */
  readonly rosterCapped: boolean;
  /** The people who joined by invitation could not be read. */
  readonly rosterIncomplete: boolean;
  /** The viewer's own day: a need that has begun is asked from today. */
  readonly todayIso: string | null;
}) {
  const [t, tNeed, tStructure, stated] = await Promise.all([
    getTranslations("teamRecordedWork.compare"),
    getTranslations("demandReadback"),
    getTranslations("teamBrigades.structure"),
    listStatedNeeds(organizationId).catch(() => null),
  ]);
  const titleLabels = {
    hiringWorkers: tNeed("syntheticTitle.hiringWorkers"),
    agencyPartnership: tNeed("syntheticTitle.agencyPartnership"),
  };
  const needTitle = (n: NeedForComparison): string => resolveDemandTitle(n.title, titleLabels) || tNeed("untitledInquiry");
  const day = (iso: string): string => formatUtcDate(iso, locale, { day: "numeric", month: "short", year: "numeric" }) ?? iso;
  const span = (from: string, to: string): string => (from === to ? day(from) : `${day(from)} – ${day(to)}`);
  const needDates = (n: NeedForComparison): string =>
    n.startIso === null ? t("noDates") : n.endIso ? span(n.startIso, n.endIso) : t("dateFrom", { from: day(n.startIso) });

  const needs = stated?.needs ?? [];
  const need = needs.find((n) => n.id === needId) ?? null;

  return (
    <section className="flex flex-col gap-5" data-testid="team-need-comparison" aria-label={t("title")}>
      {stated === null ? (
        <Notice tone="warning" testId="team-compare-unread">{t("unread")}</Notice>
      ) : needs.length === 0 ? (
        <Notice testId="team-compare-no-needs">{t("noStatedNeeds")}</Notice>
      ) : (
        <form method="get" className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-[2fr_1fr_1fr_auto] lg:items-end"
          data-testid="team-compare-form">
          <input type="hidden" name="view" value="compare" />
          {currentOrg ? <input type="hidden" name="org" value={currentOrg} /> : null}
          <label className={`${FIELD} sm:col-span-3 lg:col-span-1`}>
            {t("needLabel")}
            <Select name="need" defaultValue={need?.id ?? ""} required className="min-h-11" data-testid="team-compare-need">
              <option value="" disabled>{t("choose")}</option>
              {needs.map((n) => (
                <option key={n.id} value={n.id}>{needTitle(n)} · {needDates(n)}</option>
              ))}
            </Select>
          </label>
          {(["a", "b"] as const).map((slot, i) => (
            <label key={slot} className={FIELD}>
              {slot === "a" ? t("teamALabel") : t("teamBLabel")}
              <Select name={slot} defaultValue={picked?.[i]?.teamId ?? ""} required className="min-h-11"
                data-testid={`team-compare-team-${slot}`}>
                <option value="" disabled>{t("choose")}</option>
                {teams.map((o) => (
                  <option key={o.teamId} value={o.teamId}>{o.name}</option>
                ))}
              </Select>
            </label>
          ))}
          <Button type="submit" variant="secondary" size="sm" className="min-h-11" data-testid="team-compare-show">
            {t("show")}
          </Button>
        </form>
      )}
      {/* The picker holds the stated needs among the newest read: said, not
          taken for "these are all". */}
      {stated?.mayBeCut ? (
        <p className={NOTE} data-testid="team-compare-needs-bound">{t("needsBound", { count: stated.limit })}</p>
      ) : null}
      {rosterIncomplete ? (
        <p className={NOTE} data-testid="team-compare-roster-incomplete">{tStructure("outsideIncomplete")}</p>
      ) : null}

      {stated === null || needs.length === 0 ? null : !need || !picked ? (
        <Notice testId="team-compare-pick">{t("pick")}</Notice>
      ) : (
        <Suspense fallback={<TeamWorkPending testId="team-compare-pending" />}>
          <ComparisonLoader locale={locale} organizationId={organizationId} currentOrg={currentOrg} need={need}
            picked={picked} rosterCapped={rosterCapped} todayIso={todayIso} needTitle={needTitle(need)}
            needDates={needDates(need)} />
        </Suspense>
      )}
    </section>
  );
}

/** The comparison itself: one reading per person shown, streamed. */
async function ComparisonLoader({
  locale,
  organizationId,
  currentOrg,
  need,
  picked,
  rosterCapped,
  todayIso,
  needTitle,
  needDates,
}: {
  readonly locale: string;
  readonly organizationId: string;
  readonly currentOrg: string | null;
  readonly need: NeedForComparison;
  readonly picked: readonly TeamWorkScope[];
  readonly rosterCapped: boolean;
  readonly todayIso: string | null;
  readonly needTitle: string;
  readonly needDates: string;
}) {
  const [t, tEvidence, tSkillNames, tPeriod, comparison] = await Promise.all([
    getTranslations("teamRecordedWork.compare"),
    getTranslations("evidenceTier"),
    getTranslations("skillNames"),
    getTranslations("teamRecordedWork.period"),
    loadTeamNeedComparison({ organizationId, need, teams: picked, todayIso }),
  ]);
  if (comparison === null) return <Notice tone="warning" testId="team-compare-unread">{t("unread")}</Notice>;
  const day = (iso: string): string => formatUtcDate(iso, locale, { day: "numeric", month: "short", year: "numeric" }) ?? iso;
  return (
    <ComparisonResult
      comparison={comparison}
      t={t}
      needTitle={needTitle}
      needDates={needDates}
      day={day}
      span={(from, to) => (from === to ? day(from) : `${day(from)} – ${day(to)}`)}
      skillName={(slug) => (tSkillNames.has(slug) ? tSkillNames(slug) : slug)}
      evidence={(tier) => tEvidence(EVIDENCE_TIER_MESSAGE_KEY[tier])}
      outside={(count) => tPeriod("outside", { count })}
      // "Showing N of M people": the team's other people are not read here.
      bound={(shown, people) => shownOfPeople(tPeriod, shown, people, rosterCapped)}
      rosterCapped={rosterCapped}
      currentOrg={currentOrg}
    />
  );
}

function ComparisonResult({
  comparison,
  t,
  needTitle,
  needDates,
  day,
  span,
  skillName,
  evidence,
  outside,
  bound,
  rosterCapped,
  currentOrg,
}: {
  comparison: TeamNeedComparison;
  t: T;
  needTitle: string;
  needDates: string;
  day: (iso: string) => string;
  span: (from: string, to: string) => string;
  skillName: (slug: string) => string;
  evidence: (tier: EvidenceTier) => string;
  outside: (count: number) => string;
  bound: (shown: number, people: number) => string;
  rosterCapped: boolean;
  currentOrg: string | null;
}) {
  const availability = (a: MemberAvailability): string =>
    a.state === "away"
      ? t("away", { dates: span(a.from, a.to) })
      : a.state === "committed"
        ? a.to
          ? t("committed", { dates: span(a.from, a.to) })
          : t("committedFrom", { from: day(a.from) })
        : a.state === "committed_undated"
          ? t("committedUndated")
          : a.state === "nothing_recorded"
            ? t("nothingRecorded")
            : t("unknown");
  const person = (p: { workerId: string | null; name: string }) =>
    p.workerId === null ? (
      <span>{p.name}</span>
    ) : (
      <Link href={keepWorkspaceParam(`/dashboard/people/${p.workerId}`, currentOrg) as "/dashboard"} prefetch={false}
        className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline">
        {p.name}
      </Link>
    );
  const dated = comparison.need.startIso !== null;
  const boundedTeams = comparison.teams.filter((team) => team.bound.shown < team.bound.people || rosterCapped);

  return (
    <div className="flex flex-col gap-5" data-testid="team-compare-result">
      <header className="flex flex-col gap-0.5">
        <h2 className="font-display text-lg font-semibold text-text-primary" data-testid="team-compare-need-title">{needTitle}</h2>
        <p className="font-mono text-meta text-text-muted tabular-nums" data-testid="team-compare-need-dates">{needDates}</p>
        {boundedTeams.map((team) => (
          <p key={team.teamId} className={NOTE} data-testid={`team-compare-bound-${team.teamId}`}>
            {team.name}: {bound(team.bound.shown, team.bound.people)}
          </p>
        ))}
      </header>

      <section className="flex flex-col gap-3" aria-labelledby="team-compare-requirements">
        <h3 id="team-compare-requirements" className="text-sm font-semibold text-text-primary">{t("requirementsTitle")}</h3>
        {comparison.requirements.map((row) => (
          <Card key={row.slug} compact className="flex flex-col gap-2" data-testid={`team-compare-requirement-${row.slug}`}>
            <h4 className="text-sm font-semibold text-text-primary">{skillName(row.slug)}</h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {row.cells.map((cell, i) => {
                const team = comparison.teams[i];
                return (
                  <div key={team?.teamId ?? i} className="flex min-w-0 flex-col gap-0.5"
                    data-testid={`team-compare-cell-${row.slug}-${i}`}>
                    <span className="text-meta text-text-muted">{team?.name}</span>
                    {cell.holders.length > 0 ? (
                      <ul className="flex flex-col">
                        {cell.holders.map((h) => (
                          <li key={h.profileId} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-sm text-text-primary">
                            {person(h)}
                            <span className="text-text-secondary" data-evidence={h.evidence}>{evidence(h.evidence)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : cell.unread === 0 ? (
                      <span className="text-sm text-text-secondary">{t("nobody")}</span>
                    ) : null}
                    {cell.unread > 0 ? (
                      <span className="text-sm text-text-secondary">{t("unreadPeople", { count: cell.unread })}</span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Card>
        ))}
        {/* Requirements the author picked that the skills catalogue does not
            hold cannot be a row above: counted, never dropped in silence. */}
        {comparison.need.outsideCatalogue > 0 ? (
          <p className={NOTE} data-testid="team-compare-outside-catalogue">
            {t("outsideCatalogue", { count: comparison.need.outsideCatalogue })}
          </p>
        ) : null}
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="team-compare-availability">
        <h3 id="team-compare-availability" className="text-sm font-semibold text-text-primary">{t("availabilityTitle")}</h3>
        {dated ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {comparison.teams.map((team, i) => (
              <Card key={team.teamId} compact className="flex flex-col gap-1" data-testid={`team-compare-availability-${i}`}>
                <h4 className="text-sm font-semibold text-text-primary">{team.name}</h4>
                <ul className="flex flex-col">
                  {team.members.map((m) => (
                    <li key={m.profileId} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-sm text-text-primary"
                      data-state={m.availability?.state}>
                      {person(m)}
                      <span className="text-text-secondary">{m.availability ? availability(m.availability) : t("unknown")}</span>
                    </li>
                  ))}
                </ul>
                {team.outsideOrganization > 0 ? (
                  <span className="text-meta text-text-muted">{outside(team.outsideOrganization)}</span>
                ) : null}
              </Card>
            ))}
          </div>
        ) : (
          <Notice testId="team-compare-no-dates">{t("noDates")}</Notice>
        )}
      </section>
    </div>
  );
}

/** Where the comparison lives, with the page's workspace kept. */
export function teamCompareHref(currentOrg: string | null): string {
  return keepWorkspaceParam("/dashboard/company/people?view=compare", currentOrg);
}
