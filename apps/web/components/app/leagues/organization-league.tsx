import type { Translate } from "@/components/app/work-in-numbers/format";
import { Link } from "@/lib/i18n/navigation";
import {
  LEAGUE_MEASURES,
  LEAGUE_PERIOD_KEYS,
  type ActivityLeague,
  type ActivityPeriodResult,
  type LeagueMeasure,
  type LeaguePeriodKey,
  type MemberStanding,
  type OrganizationLeague,
} from "@/lib/leagues/divisions";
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


const LINK_CLASS =
  "inline-flex min-h-11 min-w-11 items-center text-sm font-medium text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const CHOICE_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const CHOICE_ON = "border-brand-blue bg-brand-blue/15 font-semibold text-text-primary";
const CHOICE_OFF = "border-ink-500 text-text-secondary hover:text-text-primary";
const CHIP_CLASS = "rounded-md border border-ink-500 px-2 py-0.5 text-meta text-text-primary";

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

function Members({
  members,
  t,
  hours,
}: {
  members: readonly MemberStanding[];
  t: Translate;
  hours: (n: number) => string;
}) {
  return (
    <>
      {members.map((m) => (
        <li
          key={m.personKey}
          className="flex flex-wrap items-center justify-between gap-x-3 border-b border-ink-600 last:border-b-0"
          data-testid="league-member"
          data-step={m.step ?? ""}
        >
          {UUID_RE.test(m.personKey) ? (
            // The person's work records in this organization, where these hours come from.
            <Link href={`/dashboard/people/${m.personKey}#work-intelligence` as "/dashboard"} className={`${LINK_CLASS} [overflow-wrap:anywhere]`}>
              {m.name}
            </Link>
          ) : (
            <span className="inline-flex min-h-11 items-center text-sm text-text-primary [overflow-wrap:anywhere]">{m.name}</span>
          )}
          <span className="flex flex-wrap items-center gap-x-3 text-sm tabular-nums text-text-secondary">
            {m.step !== null ? (
              <span className={CHIP_CLASS} data-testid="league-member-step">
                {t("division", { step: hours(m.step) })}
              </span>
            ) : null}
            {t("memberHours", { confirmed: hours(m.confirmedHours), recorded: hours(m.recordedHours), period: t("period.all") })}
          </span>
        </li>
      ))}
    </>
  );
}

function FigureRow({
  label,
  value,
  href,
  recordsLabel,
  t,
  bold,
  testId,
  measure,
}: {
  label: string;
  value: string;
  href: string;
  recordsLabel: string;
  t: Translate;
  bold?: boolean;
  testId: string;
  measure: LeagueMeasure;
}) {
  return (
    <li className="flex flex-col gap-1 border-b border-ink-600 py-2 last:border-b-0" data-testid={testId} data-measure={measure}>
      <span className="text-sm text-text-secondary [overflow-wrap:anywhere]">{label}</span>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <span className={`text-lg tabular-nums text-text-primary ${bold ? "font-semibold" : ""}`}>{value}</span>
        <a href={href} className={LINK_CLASS} aria-label={t("recordsOf", { activity: recordsLabel })}>
          {t("records")} →
        </a>
      </div>
    </li>
  );
}

function ActivityView({
  league,
  activity,
  activityLabel,
  teamsRead,
  locale,
  t,
  hours,
}: {
  league: OrganizationLeague;
  activity: ActivityLeague;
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
    t("row", { activity: activityLabel, measure: t(MEASURE_KEY[measure]), period: periodDates });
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
        <ul className="flex flex-col" data-testid="league-people">
          <Members members={members} t={t} hours={hours} />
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
        <ul className="flex flex-col" data-testid="league-results">
          {LEAGUE_MEASURES.map((measure) => (
            <FigureRow
              key={measure}
              measure={measure}
              testId="league-result"
              label={rowOf(measure)}
              value={shownOf(measure, result)}
              // The people behind the figure, each opening their own records.
              href="#league-people"
              recordsLabel={rowOf(measure)}
              t={t}
            />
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
                className="flex flex-col gap-1 rounded-md border border-ink-500 p-3"
                data-testid="league-team"
                data-team={team.teamId}
                data-measure={league.orderedBy}
              >
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className="text-sm font-semibold text-text-primary [overflow-wrap:anywhere]">{team.name}</span>
                  {team.step !== null ? (
                    <span className={CHIP_CLASS} data-testid="league-team-step">
                      {t("division", { step: hours(team.step) })}
                    </span>
                  ) : null}
                </div>
                <span className="text-sm text-text-secondary [overflow-wrap:anywhere]">{rowOf(league.orderedBy)}</span>
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className="text-lg font-semibold tabular-nums text-text-primary">
                    {shownOf(league.orderedBy, team)}
                  </span>
                  <Link
                    href={teamRecordsHref(team.teamId, league.period) as "/dashboard"}
                    prefetch={false}
                    className={LINK_CLASS}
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
  teamsRead,
  selectedActivity,
  locale,
  t,
  activityName,
}: {
  readonly league: OrganizationLeague;
  readonly organizationName: string;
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
        activityLabel={activityName(activity.activityKey)}
        teamsRead={teamsRead}
        locale={locale}
        t={t}
        hours={hours}
      />
    </div>
  );
}
