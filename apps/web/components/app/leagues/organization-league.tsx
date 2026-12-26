import type { Translate } from "@/components/app/work-in-numbers/format";
import { StepPath } from "@/components/app/leagues/step-path";
import { AvatarDisplay } from "@/components/app/avatar-display";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { Link } from "@/lib/i18n/navigation";
import {
  figureLabel,
  LEAGUE_MEASURES,
  LEAGUE_PERIOD_KEYS,
  type ActivityLeague,
  type ActivityPeriodResult,
  type LeagueMeasure,
  type LeaguePeriodKey,
  type MemberStanding,
  type OrganizationLeague,
} from "@/lib/leagues/divisions";
import type { FinishedProject } from "@/lib/leagues/organization-league-read";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import { formatUtcDate, formatUtcDateRange } from "@/lib/time/display";

/**
 * AN ORGANIZATION'S LEAGUE (decision 0035) — a view of the reports screen
 * (`/dashboard/reports?view=league`), for the people who manage it.
 *
 * One kind of work on screen at a time: its people by division, its results
 * in a named period, and its teams ordered by ONE named measure of that kind
 * of work in that period. Every figure row says kind of work · measure ·
 * period, the figure, and opens its records; nothing explains above a list
 * (owner 2026-12-20). Choices are links, so the address is the state. People
 * are listed by name inside a division; nobody is placed above anybody else,
 * and no figure joins two kinds of work.
 *
 * Server-rendered: links only, no state, no dialog.
 */


const OPEN_CLASS = `inline-flex min-h-11 min-w-11 items-center text-sm font-medium text-brand-blue hover:underline ${CARD_LINK_CLASS}`;
const CHOICE_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const CHOICE_ON = "border-brand-blue bg-brand-blue/15 font-semibold text-text-primary";
const CHOICE_OFF = "border-ink-500 text-text-secondary hover:text-text-primary";
const CHIP_CLASS =
  "w-fit rounded-full border border-brand-blue bg-brand-blue/15 px-3 py-1 text-sm font-semibold tabular-nums text-text-primary";
const CARD_CLASS = "flex min-w-0 flex-col gap-3 rounded-xl border border-ink-600 bg-ink-800 p-4";
const CARD_OPENS_CLASS = `${CARD_CLASS} relative hover:border-brand-blue`;
const RESULT_CLASS = "flex min-w-0 flex-1 flex-col justify-between gap-2 rounded-xl border border-ink-600 bg-ink-800 p-4";

/** One finished project the figure counts. */
type CountedProject = { readonly href: string; readonly title: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Message keys of the four measures, in the order of `LEAGUE_MEASURES`. */
const MEASURE_KEY: Record<LeagueMeasure, string> = {
  confirmed_hours: "measure.confirmedHours",
  recorded_hours: "measure.recordedHours",
  people: "measure.people",
  finished_projects: "measure.finishedProjects",
};

export type LeagueAddress = {
  readonly activity: string | null;
  readonly period: LeaguePeriodKey;
  readonly by: LeagueMeasure;
};

/**
 * The league view's address for a choice: every choice is a link. Query only,
 * so it stays on the reports screen and in the viewer's language.
 */
export function leagueHref(address: LeagueAddress): string {
  const q = new URLSearchParams({ view: "league" });
  if (address.activity) q.set("activity", address.activity);
  q.set("period", address.period);
  q.set("by", address.by);
  return `?${q.toString()}`;
}

/**
 * A team's own work records: the team's work screen (FN-3.7) for the same
 * days when the period has a start, else the team's work screen as it opens.
 */
export function teamRecordsHref(
  teamId: string,
  period: { readonly startIso: string | null; readonly endIso: string },
): string {
  const q = new URLSearchParams({ view: "work", team: teamId });
  if (period.startIso !== null) {
    q.set("period", "custom");
    q.set("from", period.startIso);
    q.set("to", period.endIso);
  }
  return `/dashboard/company/people?${q.toString()}`;
}

/** One person in ONE kind of work: the same path a person sees in their own Living CV. */
function MemberCard({
  member,
  activityLabel,
  t,
  hours,
}: {
  member: MemberStanding;
  activityLabel: string;
  t: Translate;
  hours: (n: number) => string;
}) {
  const figures = [
    { label: t("measure.confirmedHours"), value: hours(member.confirmedHours), swatch: "bg-brand-blue" },
    { label: t("measure.recordedHours"), value: hours(member.recordedHours), swatch: "bg-brand-blue/70" },
  ];
  const opens = UUID_RE.test(member.personKey);
  return (
    <li className={opens ? CARD_OPENS_CLASS : CARD_CLASS} data-testid="league-member" data-step={member.step ?? ""}>
      <div className="flex min-w-0 items-center gap-3">
        <AvatarDisplay signedUrl={null} displayName={member.name} alt="" />
        <div className="flex min-w-0 flex-col items-start">
          {opens ? (
            // The person's work records in this organization, where these hours come from.
            <Link href={`/dashboard/people/${member.personKey}#work-intelligence` as "/dashboard"} className={`${OPEN_CLASS} [overflow-wrap:anywhere]`}>
              {member.name}
            </Link>
          ) : (
            <span className="inline-flex min-h-11 items-center text-sm text-text-primary [overflow-wrap:anywhere]">{member.name}</span>
          )}
          {member.step !== null ? (
            <span className={CHIP_CLASS} data-testid="league-member-step">
              {t("division", { step: hours(member.step) })}
            </span>
          ) : null}
        </div>
      </div>
      <StepPath
        confirmedHours={member.confirmedHours}
        recordedHours={member.recordedHours}
        label={`${member.name} · ${figureLabel(activityLabel, figures.map((f) => `${f.label}: ${f.value}`).join(" · "), t("period.all"))}`}
        hours={hours}
      />
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {figures.map((f) => (
          <div key={f.label} className="flex flex-col gap-0.5">
            <dt className="flex items-center gap-2 text-sm text-text-secondary">
              <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${f.swatch}`} />
              {f.label}
            </dt>
            <dd className="text-lg font-semibold tabular-nums text-text-primary">{f.value}</dd>
          </div>
        ))}
      </dl>
      <span className="text-sm text-text-muted [overflow-wrap:anywhere]">{`${activityLabel} · ${t("period.all")}`}</span>
    </li>
  );
}

/**
 * One result. Its press opens what it counts: finished projects open exactly
 * the projects counted (the one project itself, or the list of them in place),
 * the other figures open the people behind them, each with their own records.
 * No finished project (or an unread count) opens nothing.
 */
function ResultTile({
  measure,
  counted,
  rowLabel,
  value,
  recordsLabel,
}: {
  measure: LeagueMeasure;
  counted: readonly CountedProject[];
  rowLabel: string;
  value: string;
  recordsLabel: string;
}) {
  const body = (
    <>
      <span className="text-sm text-text-secondary [overflow-wrap:anywhere]">{rowLabel}</span>
      <span className="text-2xl font-semibold tabular-nums text-text-primary">{value}</span>
    </>
  );
  const linkClass = `${RESULT_CLASS} hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue`;
  if (measure !== "finished_projects") {
    return (
      <a href="#league-people" aria-label={`${recordsLabel}: ${value}`} className={linkClass}>
        {body}
      </a>
    );
  }
  if (counted.length === 0) return <div className={RESULT_CLASS}>{body}</div>;
  if (counted.length === 1) {
    return (
      <Link href={counted[0]!.href as "/dashboard"} aria-label={`${recordsLabel}: ${value}`} className={linkClass}>
        {body}
      </Link>
    );
  }
  return (
    <details className={`${RESULT_CLASS} hover:border-brand-blue`} data-testid="league-finished-projects">
      <summary className="-m-4 flex min-h-11 cursor-pointer list-none flex-col gap-2 rounded-xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue [&::-webkit-details-marker]:hidden">
        {body}
      </summary>
      <ul className="mt-4 flex flex-col">
        {counted.map((p) => (
          <li key={p.href}>
            <Link
              href={p.href as "/dashboard"}
              className="flex min-h-11 items-center text-sm font-medium text-brand-blue [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
            >
              {p.title}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ActivityView({
  league,
  activity,
  activityLabel,
  counted,
  teamsRead,
  locale,
  t,
  hours,
}: {
  league: OrganizationLeague;
  activity: ActivityLeague;
  counted: readonly CountedProject[];
  activityLabel: string;
  teamsRead: boolean;
  locale: string;
  t: Translate;
  hours: (n: number) => string;
}) {
  const count = (n: number) => new Intl.NumberFormat(locale).format(n);
  const address: LeagueAddress = { activity: activity.activityKey, period: league.period.key, by: league.orderedBy };
  const result = activity.periodResult;
  // The period is always stated by its own days, never by its name alone.
  const periodDates =
    league.period.startIso === null
      ? t("period.until", { date: formatUtcDate(league.period.endIso, locale) ?? league.period.endIso })
      : (formatUtcDateRange(league.period.startIso, league.period.endIso, locale) ??
        `${league.period.startIso} – ${league.period.endIso}`);
  const rowOf = (measure: LeagueMeasure) =>
    figureLabel(activityLabel, t(MEASURE_KEY[measure]), periodDates);
  const shownOf = (measure: LeagueMeasure, figures: ActivityPeriodResult): string =>
    measure === "confirmed_hours"
      ? hours(figures.confirmedHours)
      : measure === "recorded_hours"
        ? hours(figures.recordedHours)
        : measure === "people"
          ? count(figures.people)
          : figures.finishedProjects === null
            ? "—"
            : count(figures.finishedProjects);
  const members = [...activity.spread.flatMap((s) => s.members), ...activity.withoutDivision];
  return (
    <div className="flex flex-col gap-5" data-testid="league-activity" data-activity={activity.activityKey}>
      {/* People: every step that holds somebody, highest first; inside a step by name. */}
      <section className="flex flex-col gap-2" aria-labelledby="league-people-heading" id="league-people">
        <h3 id="league-people-heading" className="text-sm font-semibold text-text-primary">
          {t("people")}
        </h3>
        <ul className="grid gap-3 md:grid-cols-2" data-testid="league-people">
          {members.map((m) => (
            <MemberCard key={m.personKey} member={m} activityLabel={activityLabel} t={t} hours={hours} />
          ))}
        </ul>
      </section>

      {/* Results of this kind of work in the chosen period. */}
      <section className="flex flex-col gap-2" aria-labelledby="league-results-heading">
        <h3 id="league-results-heading" className="text-sm font-semibold text-text-primary">
          {t("results")}
        </h3>
        <nav aria-label={t("period.label")}>
          <ul className="flex flex-wrap gap-2">
            {LEAGUE_PERIOD_KEYS.map((key) => (
              <li key={key}>
                <a
                  href={leagueHref({ ...address, period: key })}
                  aria-current={key === league.period.key ? "true" : undefined}
                  className={`${CHOICE_CLASS} ${key === league.period.key ? CHOICE_ON : CHOICE_OFF}`}
                  data-testid={`league-period-${key}`}
                >
                  {t(`period.${key}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="league-results">
          {LEAGUE_MEASURES.map((measure) => (
            <li key={measure} className="flex min-w-0" data-testid="league-result" data-measure={measure}>
              <ResultTile
                measure={measure}
                counted={counted}
                rowLabel={rowOf(measure)}
                value={shownOf(measure, result)}
                recordsLabel={t("recordsOf", { activity: rowOf(measure) })}
              />
            </li>
          ))}
        </ul>
      </section>

      {/* Teams: one named measure decides the order, and each row names it. */}
      {!teamsRead ? (
        <p className="text-sm text-text-secondary" data-testid="league-teams-unknown">
          {t("teamsUnknown")}
        </p>
      ) : activity.teams.length > 0 ? (
        <section className="flex flex-col gap-2" aria-labelledby="league-teams-heading">
          <h3 id="league-teams-heading" className="text-sm font-semibold text-text-primary">
            {t("teams")}
          </h3>
          <nav aria-label={t("orderedByLabel")}>
            <ul className="flex flex-wrap gap-2">
              {LEAGUE_MEASURES.map((measure) => (
                <li key={measure}>
                  <a
                    href={leagueHref({ ...address, by: measure })}
                    aria-current={measure === league.orderedBy ? "true" : undefined}
                    className={`${CHOICE_CLASS} ${measure === league.orderedBy ? CHOICE_ON : CHOICE_OFF}`}
                    data-testid={`league-by-${measure}`}
                  >
                    {t(MEASURE_KEY[measure])}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <ol className="flex flex-col gap-2" data-testid="league-teams" data-measure={league.orderedBy}>
            {activity.teams.map((team) => (
              <li
                key={team.teamId}
                className={CARD_OPENS_CLASS}
                data-testid="league-team"
                data-team={team.teamId}
                data-measure={league.orderedBy}
              >
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className="min-w-0 font-display text-lg font-semibold text-text-primary [overflow-wrap:anywhere]">{team.name}</span>
                  {team.step !== null ? (
                    <span className={CHIP_CLASS} data-testid="league-team-step">
                      {t("division", { step: hours(team.step) })}
                    </span>
                  ) : null}
                </div>
                <StepPath
                  confirmedHours={team.allTimeConfirmedHours}
                  recordedHours={team.allTimeConfirmedHours}
                  label={`${team.name} · ${figureLabel(activityLabel, `${t("measure.confirmedHours")}: ${hours(team.allTimeConfirmedHours)}`, t("period.all"))}`}
                  hours={hours}
                />
                <span className="text-sm text-text-secondary [overflow-wrap:anywhere]">{rowOf(league.orderedBy)}</span>
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className="text-2xl font-semibold tabular-nums text-text-primary">
                    {shownOf(league.orderedBy, team)}
                  </span>
                  <Link
                    href={teamRecordsHref(team.teamId, league.period) as "/dashboard"}
                    prefetch={false}
                    className={OPEN_CLASS}
                    aria-label={t("recordsOf", { activity: team.name })}
                  >
                    {t("records")} →
                  </Link>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}

export function OrganizationLeagueView({
  league,
  organizationName,
  finishedProjects,
  untitledProject,
  teamsRead,
  selectedActivity,
  locale,
  t,
  activityName,
}: {
  readonly league: OrganizationLeague;
  readonly organizationName: string;
  /** The finished projects the league counts, by id. */
  readonly finishedProjects: ReadonlyMap<string, FinishedProject>;
  readonly untitledProject: string;
  /** false = the teams could not be read; the people part still stands. */
  readonly teamsRead: boolean;
  /** `?activity=`; an unknown or absent value opens the first kind of work. */
  readonly selectedActivity: string | null;
  readonly locale: string;
  /** Bound to the `leagues.organization` messages. */
  readonly t: Translate;
  readonly activityName: (key: string) => string;
}) {
  const hours = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n);
  if (league.activities.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-ink-500 p-3 text-sm text-text-secondary" data-testid="league-empty">
        {t("empty")}
      </p>
    );
  }
  const activity = league.activities.find((a) => a.activityKey === selectedActivity) ?? league.activities[0]!;
  return (
    <div className="flex flex-col gap-4" data-testid="organization-league">
      <nav aria-label={t("activityLabel")}>
        <ul className="flex flex-wrap gap-2">
          {league.activities.map((a) => (
            <li key={a.activityKey} className="min-w-0">
              <a
                href={leagueHref({ activity: a.activityKey, period: league.period.key, by: league.orderedBy })}
                aria-current={a.activityKey === activity.activityKey ? "true" : undefined}
                className={`${CHOICE_CLASS} [overflow-wrap:anywhere] ${a.activityKey === activity.activityKey ? CHOICE_ON : CHOICE_OFF}`}
                data-testid="league-activity-choice"
              >
                {activityName(a.activityKey)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <h2 className="font-display text-base font-semibold text-text-primary [overflow-wrap:anywhere]" data-testid="league-name">
        {activityName(activity.activityKey)} · {organizationName}
      </h2>
      <ActivityView
        league={league}
        activity={activity}
        counted={activity.periodFinishedProjectIds.map((id) => ({
          href: workspaceHref(`/dashboard/projects/${id}`, finishedProjects.get(id)?.workspaceId),
          title: finishedProjects.get(id)?.title ?? untitledProject,
        }))}
        activityLabel={activityName(activity.activityKey)}
        teamsRead={teamsRead}
        locale={locale}
        t={t}
        hours={hours}
      />
    </div>
  );
}
