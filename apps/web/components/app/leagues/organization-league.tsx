import type { Translate } from "@/components/app/work-in-numbers/format";
import { Link } from "@/lib/i18n/navigation";
import {
  LEAGUE_MEASURES,
  LEAGUE_PERIOD_KEYS,
  type ActivityLeague,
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
 * of work in that period. The order is stated above the list and is chosen by
 * links, so the address is the state. People are listed by name inside a
 * division; nobody is placed above anybody else, and no figure joins two
 * kinds of work.
 *
 * Server-rendered: links only, no state, no dialog.
 */


const LINK_CLASS =
  "inline-flex min-h-11 min-w-11 items-center text-sm font-medium text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const CHOICE_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const CHOICE_ON = "border-brand-blue bg-brand-blue/15 font-semibold text-text-primary";
const CHOICE_OFF = "border-ink-500 text-text-secondary hover:text-text-primary";
const LABEL_CLASS = "font-mono text-meta uppercase tracking-label text-text-muted";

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
    <ul className="flex flex-col">
      {members.map((m) => (
        <li
          key={m.personKey}
          className="flex flex-wrap items-center justify-between gap-x-3 border-b border-ink-600 last:border-b-0"
          data-testid="league-member"
        >
          {UUID_RE.test(m.personKey) ? (
            // The person's work records in this organization, where these hours come from.
            <Link href={`/dashboard/people/${m.personKey}#work-intelligence` as "/dashboard"} className={`${LINK_CLASS} [overflow-wrap:anywhere]`}>
              {m.name}
            </Link>
          ) : (
            <span className="inline-flex min-h-11 items-center text-sm text-text-primary [overflow-wrap:anywhere]">{m.name}</span>
          )}
          <span className="text-sm tabular-nums text-text-secondary">
            {t("memberHours", { confirmed: hours(m.confirmedHours), recorded: hours(m.recordedHours) })}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-md border border-ink-500 bg-ink-800/40 p-3">
      <dt className={LABEL_CLASS}>{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-text-primary">{value}</dd>
    </div>
  );
}

function ActivityView({
  league,
  activity,
  teamsRead,
  locale,
  t,
  hours,
}: {
  league: OrganizationLeague;
  activity: ActivityLeague;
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
  return (
    <div className="flex flex-col gap-5" data-testid="league-activity" data-activity={activity.activityKey}>
      {/* People by division: every step that holds somebody, highest first. */}
      <section className="flex flex-col gap-3" aria-labelledby="league-divisions-heading">
        <h3 id="league-divisions-heading" className="text-sm font-semibold text-text-primary">
          {t("divisions", { people: count(activity.people) })}
        </h3>
        {activity.spread.map((s) => (
          <div key={s.step} className="flex flex-col" data-testid="league-division" data-step={s.step}>
            <h4 className={LABEL_CLASS}>{t("division", { step: hours(s.step), count: count(s.members.length) })}</h4>
            <Members members={s.members} t={t} hours={hours} />
          </div>
        ))}
        {activity.withoutDivision.length > 0 ? (
          <div className="flex flex-col" data-testid="league-without-division">
            <h4 className={LABEL_CLASS}>{t("withoutDivision", { count: count(activity.withoutDivision.length) })}</h4>
            <Members members={activity.withoutDivision} t={t} hours={hours} />
          </div>
        ) : null}
      </section>

      {/* Results of this kind of work in the chosen period. */}
      <section className="flex flex-col gap-3" aria-labelledby="league-results-heading">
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
        <p className="text-sm tabular-nums text-text-secondary" data-testid="league-period-dates">
          {periodDates}
        </p>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="league-results">
          <Figure label={t("measure.confirmedHours")} value={hours(result.confirmedHours)} />
          <Figure label={t("measure.recordedHours")} value={hours(result.recordedHours)} />
          <Figure label={t("measure.people")} value={count(result.people)} />
          <Figure
            label={t("measure.finishedProjects")}
            value={result.finishedProjects === null ? "—" : count(result.finishedProjects)}
          />
        </dl>
      </section>

      {/* Teams: one named measure decides the order, and says so. */}
      {!teamsRead ? (
        <p className="text-sm text-text-secondary" data-testid="league-teams-unknown">
          {t("teamsUnknown")}
        </p>
      ) : activity.teams.length > 0 ? (
        <section className="flex flex-col gap-3" aria-labelledby="league-teams-heading">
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
          <p className="text-sm text-text-secondary" data-testid="league-ordered-by" data-measure={league.orderedBy}>
            {t("orderedBy", { measure: t(MEASURE_KEY[league.orderedBy]), period: periodDates })}
          </p>
          <ol className="flex flex-col gap-2" data-testid="league-teams">
            {activity.teams.map((team) => (
              <li
                key={team.teamId}
                className="flex flex-col gap-2 rounded-md border border-ink-500 p-3"
                data-testid="league-team"
                data-team={team.teamId}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-sm font-semibold text-text-primary [overflow-wrap:anywhere]">{team.name}</span>
                  <span className="text-sm text-text-secondary">
                    {team.step === null
                      ? t("teamNoDivision")
                      : t("teamDivision", { step: hours(team.step) })}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                  {(
                    [
                      ["confirmed_hours", hours(team.confirmedHours)],
                      ["recorded_hours", hours(team.recordedHours)],
                      ["people", count(team.people)],
                      ["finished_projects", team.finishedProjects === null ? "—" : count(team.finishedProjects)],
                    ] as const
                  ).map(([measure, shown]) => (
                    <div key={measure} className="flex flex-col">
                      <dt className="text-meta text-text-muted">{t(MEASURE_KEY[measure])}</dt>
                      <dd
                        className={`tabular-nums ${measure === league.orderedBy ? "font-semibold text-text-primary" : "text-text-secondary"}`}
                      >
                        {shown}
                      </dd>
                    </div>
                  ))}
                </dl>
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
        teamsRead={teamsRead}
        locale={locale}
        t={t}
        hours={hours}
      />
    </div>
  );
}
