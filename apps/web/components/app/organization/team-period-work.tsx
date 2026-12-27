import { Suspense } from "react";
import { getTranslations } from "next-intl/server";

import { SkeletonBlock, SkeletonCardGrid, SkeletonScreen } from "@/components/app/skeleton";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Notice } from "@/components/ui/Notice";
import { Select } from "@/components/ui/Select";
import { Link } from "@/lib/i18n/navigation";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { loadTeamPeriodWork } from "@/lib/organization/team-work-read";
import { TEAM_WORK_PERIODS, type TeamWorkPeriod } from "@/lib/organization/team-work-period";
import type {
  TeamPeriodMember,
  TeamPeriodWork,
  TeamScopeOption,
  TeamWorkScope,
} from "@/lib/organization/team-work-summary";
import { formatUtcDate } from "@/lib/time/display";

/**
 * "KOMANDOS DARBAS" — the work of a team, or of the whole organization, over
 * the period the manager picked (owner vision IX, X, XVIII; its own block,
 * decision 0034). The compact roster roll-up on the People screen grown into
 * a screen: the same reader per person (`loadWorkIntelligence`, as the
 * manager), the same organization, a chosen window.
 *
 * Recorded hours and the hours someone else confirmed are two figures and are
 * never one. A person without entries has "no readable records", never "0 h"
 * (the roll-up's own wording); entries that state no duration are "no timed
 * hours", never "0 h" either; a read that failed is "could not be read"; a
 * read that was cut is "at least".
 * A plan stands beside the recorded work only where a plan exists, and has
 * an hour total only where its shift pattern names the working days.
 *
 * The team, the period and the dates live in the URL (a plain GET form), so
 * the screen works without script, by keyboard, and can be linked. The form
 * paints at once; the figures (one reading per person) follow into their own
 * placeholder.
 */

const PEOPLE_HREF = "/dashboard/company/people";
const FIELD = "flex min-w-0 flex-col gap-1 text-meta text-text-secondary";
const ROW = "flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sm text-text-primary";

type T = Awaited<ReturnType<typeof getTranslations>>;

export async function TeamPeriodWorkView({
  locale,
  organizationId,
  currentOrg,
  scope,
  teams,
  period,
  rosterCapped,
  rosterIncomplete,
  rosterUnread,
  compareHref,
  compareLabel,
}: {
  readonly locale: string;
  /** The organization this page rendered for (the server-resolved workspace). */
  readonly organizationId: string;
  readonly currentOrg: string | null;
  readonly scope: TeamWorkScope;
  /** The teams this organization's screen offers. */
  readonly teams: readonly TeamScopeOption[];
  readonly period: TeamWorkPeriod;
  readonly rosterCapped: boolean;
  /** The people who joined by invitation could not be read: some of the
   *  organization's people may be missing from every figure here. */
  readonly rosterIncomplete: boolean;
  /** The roster itself could not be read: unknown, never an empty team. */
  readonly rosterUnread: boolean;
  /** "Compare by need", only when two teams and a stated need exist. */
  readonly compareHref: string | null;
  readonly compareLabel: string;
}) {
  const [t, tStructure] = await Promise.all([
    getTranslations("teamRecordedWork.period"),
    getTranslations("teamBrigades.structure"),
  ]);
  const range = period.range;

  return (
    <section className="flex flex-col gap-5" data-testid="team-period-work" data-period={period.key}
      data-scope={scope.kind} aria-label={t("title")}>
      <form method="get" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] lg:items-end"
        data-testid="team-period-form">
        <input type="hidden" name="view" value="work" />
        {currentOrg ? <input type="hidden" name="org" value={currentOrg} /> : null}
        <label className={FIELD}>
          {t("teamLabel")}
          <Select name="team" defaultValue={scope.teamId ?? ""} className="min-h-11" data-testid="team-period-team">
            <option value="">{t("wholeOrganization")}</option>
            {teams.map((o) => (
              <option key={o.teamId} value={o.teamId}>{o.name}</option>
            ))}
          </Select>
        </label>
        <label className={FIELD}>
          {t("periodLabel")}
          <Select name="period" defaultValue={period.key} className="min-h-11" data-testid="team-period-period">
            {TEAM_WORK_PERIODS.map((key) => (
              <option key={key} value={key}>{t(`periods.${key}`)}</option>
            ))}
          </Select>
        </label>
        {period.key === "custom" ? (
          <div className="grid grid-cols-2 gap-3 sm:col-span-2 lg:col-span-2">
            <label className={FIELD}>
              {t("from")}
              <Input type="date" name="from" defaultValue={range?.startIso ?? ""} className="min-h-11"
                data-testid="team-period-from" />
            </label>
            <label className={FIELD}>
              {t("to")}
              <Input type="date" name="to" defaultValue={range?.endIso ?? ""} className="min-h-11"
                data-testid="team-period-to" />
            </label>
          </div>
        ) : null}
        <Button type="submit" variant="secondary" size="sm" className="min-h-11" data-testid="team-period-show">
          {t("show")}
        </Button>
      </form>

      {range === null && period.key === "custom" ? (
        <Notice testId="team-period-dates-needed">{t("datesNeeded")}</Notice>
      ) : range === null || rosterUnread ? (
        <Notice tone="warning" testId="team-period-unread">{t("unread")}</Notice>
      ) : scope.people.length === 0 ? (
        <Notice testId="team-period-empty">{t("nobody")}</Notice>
      ) : (
        <Suspense fallback={<TeamWorkPending testId="team-period-pending" />}>
          <PeriodResult locale={locale} organizationId={organizationId} currentOrg={currentOrg} scope={scope}
            range={range} rosterCapped={rosterCapped} />
        </Suspense>
      )}
      {/* The roster note of the team structure, for the same reason: people
          who joined by invitation may be missing from everything above. */}
      {rosterIncomplete && !rosterUnread ? (
        <p className="text-meta leading-relaxed text-text-muted" data-testid="team-period-roster-incomplete">
          {tStructure("outsideIncomplete")}
        </p>
      ) : null}

      {compareHref ? (
        <Link href={compareHref as "/dashboard"} prefetch={false} data-testid="team-period-compare-link"
          className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline">
          {compareLabel} →
        </Link>
      ) : null}
    </section>
  );
}

/** "Showing N of M people": one sentence for both team screens. */
export function shownOfPeople(t: T, shown: number, people: number, atLeast: boolean): string {
  return atLeast ? t("boundAtLeast", { shown, total: people }) : t("bound", { shown, total: people });
}

/** The neutral placeholder both team screens load into (the platform's one
 *  skeleton primitive; unlabelled, as every Suspense fallback is). */
export function TeamWorkPending({ testId }: { readonly testId: string }) {
  return (
    <SkeletonScreen testId={testId} className="gap-3">
      <SkeletonCardGrid count={4} height="h-20" columns="grid-cols-2 lg:grid-cols-4" className="gap-2" />
      <SkeletonBlock size="panel" variant="surface" />
    </SkeletonScreen>
  );
}

/** The figures: one reading per person, streamed after the form. */
async function PeriodResult({
  locale,
  organizationId,
  currentOrg,
  scope,
  range,
  rosterCapped,
}: {
  readonly locale: string;
  readonly organizationId: string;
  readonly currentOrg: string | null;
  readonly scope: TeamWorkScope;
  readonly range: NonNullable<TeamWorkPeriod["range"]>;
  readonly rosterCapped: boolean;
}) {
  const [t, tWork, tSkillNames, work] = await Promise.all([
    getTranslations("teamRecordedWork.period"),
    getTranslations("teamRecordedWork"),
    getTranslations("skillNames"),
    loadTeamPeriodWork({ organizationId, scope, window: range, rosterCapped }),
  ]);
  if (work === null) return <Notice tone="warning" testId="team-period-unread">{t("unread")}</Notice>;
  const skillName = (slug: string): string => (tSkillNames.has(slug) ? tSkillNames(slug) : slug);
  const day = (iso: string): string => formatUtcDate(iso, locale, { day: "numeric", month: "short", year: "numeric" }) ?? iso;
  return (
    <PeriodFigures work={work} scope={scope} t={t} locale={locale} day={day} skillName={skillName}
      currentOrg={currentOrg}
      // One wording with the roster roll-up of the same page.
      noRecords={tWork("memberNoReadable")} noTimedHours={tWork("confirmedNoHours")} />
  );
}

function PeriodFigures({
  work,
  scope,
  t,
  locale,
  day,
  skillName,
  currentOrg,
  noRecords,
  noTimedHours,
}: {
  work: TeamPeriodWork;
  scope: TeamWorkScope;
  t: T;
  locale: string;
  day: (iso: string) => string;
  skillName: (slug: string) => string;
  currentOrg: string | null;
  /** "No readable records": a person, or everyone, without entries. */
  noRecords: string;
  /** "No timed hours": entries exist and none states a duration. */
  noTimedHours: string;
}) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const hours = (n: number, atLeast = false): string => {
    const value = t("hours", { value: number.format(n) });
    return atLeast ? t("atLeast", { value }) : value;
  };
  // Entries that state no duration have no hour figure: never "0 h".
  const timed = (h: number | null, atLeast = false): string => (h === null ? noTimedHours : hours(h, atLeast));
  const r = work.recorded;
  const figures: readonly { key: string; label: string; value: string; notes?: readonly string[] }[] = [
    {
      key: "recorded",
      label: t("recorded"),
      value: r ? timed(r.hours, r.atLeast) : noRecords,
      ...(r
        ? {
            notes: [
              t("entries", { count: r.entries }),
              // Of the people behind the hours, those whose entries carry none.
              ...(r.hours !== null && r.untimedPeople > 0 ? [t("untimedPeople", { count: r.untimedPeople })] : []),
            ],
          }
        : {}),
    },
    // Beside the recorded hours, never added to them: a part of the same hours.
    {
      key: "confirmed",
      label: t("confirmed"),
      value: r ? (r.hours === null ? noTimedHours : hours(r.confirmedHours, r.atLeast)) : noRecords,
    },
    {
      key: "people",
      label: t("peopleRecorded"),
      value: t("ofPeople", { count: r?.people ?? 0, total: work.members.length }),
    },
    { key: "noEntries", label: noRecords, value: t("people", { count: work.noEntries }) },
    // A failed read is its own figure: it is in neither count above.
    ...(work.unknown > 0 ? [{ key: "unknown", label: t("unread"), value: t("people", { count: work.unknown }) }] : []),
  ];
  const plan = work.plan;

  return (
    <div className="flex flex-col gap-5" data-testid="team-period-result" data-recorded={r?.people ?? 0}
      data-no-entries={work.noEntries} data-unknown={work.unknown}>
      <p className="font-mono text-meta text-text-muted tabular-nums" data-testid="team-period-window">
        {scope.teamName ?? t("wholeOrganization")} · {day(work.window.startIso)} – {day(work.window.endIso)}
      </p>

      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {figures.map((f) => (
          <div key={f.key} className="relative flex min-w-0 flex-col gap-0.5 rounded-card border border-ink-600 bg-ink-800/50 p-3 transition-colors hover:border-brand-blue"
            data-testid={`team-period-figure-${f.key}`}>
            <dt className="text-meta text-text-muted">
              <a
                href="#team-period-people"
                className="after:absolute after:inset-0 after:rounded-card after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-cyan"
              >
                {f.label}
              </a>
            </dt>
            <dd className="break-words font-display text-title font-semibold tabular-nums text-text-primary">{f.value}</dd>
            {(f.notes ?? []).map((note) => (
              <dd key={note} className="text-meta tabular-nums text-text-secondary">{note}</dd>
            ))}
          </div>
        ))}
      </dl>

      {work.bound.shown < work.bound.total || work.bound.totalAtLeast ? (
        <p className="text-meta text-text-muted" data-testid="team-period-bound">
          {shownOfPeople(t, work.bound.shown, work.bound.total, work.bound.totalAtLeast)}
        </p>
      ) : null}
      {work.outsideOrganization > 0 ? (
        <p className="text-meta text-text-muted" data-testid="team-period-outside">
          {t("outside", { count: work.outsideOrganization })}
        </p>
      ) : null}

      {plan.state === "planned" ? (
        <Card compact className="flex flex-col gap-1" data-testid="team-period-plan">
          <h2 className="text-sm font-semibold text-text-primary">{t("planTitle")}</h2>
          <div className={ROW}>
            <span>{t("planned")}</span>
            <span className="tabular-nums text-text-secondary">
              {[
                plan.hours !== null ? `${hours(plan.hours, plan.atLeast)} · ${t("people", { count: plan.hoursPeople })}` : null,
                plan.daysWithoutHours > 0 ? t("daysNoHours", { count: plan.daysWithoutHours }) : null,
              ].filter((x): x is string => x !== null).join(" + ")}
            </span>
          </div>
          {plan.hours !== null ? (
            <div className={ROW} data-testid="team-period-plan-fact">
              <span>{t("recordedSamePeople")}</span>
              <span className="tabular-nums text-text-secondary">
                {plan.recorded
                  ? `${timed(plan.recorded.hours, plan.recorded.atLeast)} · ${t("people", { count: plan.recorded.people })}`
                  : noRecords}
              </span>
            </div>
          ) : null}
        </Card>
      ) : null}

      {work.skills.length > 0 ? (
        <Card compact className="flex flex-col gap-1" data-testid="team-period-skills">
          <h2 className="text-sm font-semibold text-text-primary">
            {t("skillsTitle")}
            {work.skillsAtLeast ? <span className="font-normal text-text-muted"> · {t("fromEntriesRead")}</span> : null}
          </h2>
          <ul className="flex flex-col">
            {work.skills.map((s) => (
              <li key={s.slug} className={ROW}>
                <span>{skillName(s.slug)}</span>
                <span className="tabular-nums text-text-secondary">{t("people", { count: s.people })}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card compact className="flex flex-col gap-1" data-testid="team-period-people">
        <h2 id="team-period-people" className="scroll-mt-20 text-sm font-semibold text-text-primary">{t("peopleTitle")}</h2>
        <ul className="flex flex-col divide-y divide-ink-700">
          {work.members.map((m) => (
            <li key={m.profileId} className={ROW} data-testid={`team-period-person-${m.profileId}`}
              data-state={m.work.state}>
              <PersonName m={m} currentOrg={currentOrg} />
              <span className="tabular-nums text-text-secondary">
                {m.work.state === "recorded"
                  ? m.work.hours === null
                    ? `${t("entries", { count: m.work.entries })} · ${noTimedHours}`
                    : `${hours(m.work.hours, m.work.atLeast)} · ${t("confirmedShort", { value: hours(m.work.confirmedHours) })}`
                  : m.work.state === "no_entries"
                    ? noRecords
                    : m.work.reason === "read_cut"
                      ? t("notKnownCut")
                      : t("unread")}
                {m.planned
                  ? ` · ${t("plannedShort", {
                      value: m.planned.hours !== null ? hours(m.planned.hours) : t("days", { count: m.planned.days }),
                    })}`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function PersonName({ m, currentOrg }: { m: TeamPeriodMember; currentOrg: string | null }) {
  if (m.workerId === null) return <span>{m.name}</span>;
  return (
    <Link
      href={keepWorkspaceParam(`/dashboard/people/${m.workerId}#work-intelligence`, currentOrg) as "/dashboard"}
      prefetch={false}
      className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
    >
      {m.name}
    </Link>
  );
}

/** Where "Komandos darbas" lives, with the page's workspace kept. */
export function teamPeriodHref(currentOrg: string | null, query = ""): string {
  return keepWorkspaceParam(`${PEOPLE_HREF}?view=work${query}`, currentOrg);
}
