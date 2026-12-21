import type { Translate } from "@/components/app/work-in-numbers/format";
import { Link } from "@/lib/i18n/navigation";
import { figureLabel, stepPath, type ActivityDivision, type PersonDivisions } from "@/lib/leagues/divisions";

/**
 * A PERSON'S DIVISIONS (decision 0035) — one block of the Living CV, at its
 * own address (`/cv?tab=divisions`, decision 0034).
 *
 * One card per kind of work: its name, the path through the shared steps, the
 * two hour figures the path is drawn from, and the records behind them. The
 * path carries the meaning: solid = confirmed by another party, faint = the
 * person's own record, and the figure under each stretch is its step. A
 * division is named on its own kind of work's row; nothing on the block joins
 * two kinds of work, and nothing describes the person as a whole.
 *
 * Evidence states stay apart: the step is read from hours another party
 * confirmed; the person's own record is shown beside it and moves nothing.
 * Work that names no kind of work stands on its own rows and enters no
 * division. No intro, no hint, no heading above the list (owner 2026-12-20).
 * Server-rendered, no state, no dialog.
 */

const LINK_CLASS =
  "inline-flex min-h-11 min-w-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const CARD_CLASS = "flex min-w-0 flex-col gap-4 rounded-xl border border-ink-600 bg-ink-800 p-4 sm:p-5";
const NAME_CLASS = "min-w-0 font-display text-lg font-semibold text-text-primary [overflow-wrap:anywhere]";
const FIGURE_CLASS = "text-xl font-semibold tabular-nums text-text-primary";
const CHIP_CLASS =
  "rounded-full border border-brand-blue bg-brand-blue/15 px-3 py-1 text-sm font-semibold tabular-nums text-text-primary";

const JOURNAL_HREF = "/dashboard/journal" as "/dashboard";

type Words = { t: Translate; hours: (n: number) => string };

function RecordsLink({ href, label, words, external }: { href: string; label: string; words: Words; external?: boolean }) {
  const text = `${words.t("records")} →`;
  const aria = words.t("recordsOf", { activity: label });
  return external ? (
    <a href={href} className={LINK_CLASS} aria-label={aria}>
      {text}
    </a>
  ) : (
    <Link href={href as "/dashboard"} className={LINK_CLASS} aria-label={aria}>
      {text}
    </Link>
  );
}

const SWATCH_CLASS = {
  confirmed: "bg-brand-blue",
  recorded: "bg-brand-blue/70",
  estimated: "border border-ink-500",
} as const;

/** The swatch beside a figure is the same mark the path is drawn with. */
function HourFigure({
  label,
  value,
  kind,
  testId,
}: {
  label: string;
  value: string;
  kind: "confirmed" | "recorded" | "estimated";
  testId?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="flex items-center gap-2 text-sm text-text-secondary">
        <span
          aria-hidden="true"
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${SWATCH_CLASS[kind]}`}
        />
        {label}
      </dt>
      <dd className={FIGURE_CLASS} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

/** The path through the steps of ONE kind of work: equal stretches, filled as far as the hours reach. */
function StepPath({ row, label, words }: { row: ActivityDivision; label: string; words: Words }) {
  const { t, hours } = words;
  return (
    <div
      role="img"
      aria-label={`${label}: ${t("hours", { hours: hours(row.confirmedHours) })} · ${t("measureRecorded")}: ${t("hours", { hours: hours(row.recordedHours) })}`}
      className="flex gap-1"
      data-testid="division-path"
    >
      {stepPath(row).map((s) => (
        <span key={s.step} className="flex min-w-0 flex-1 flex-col gap-1" data-stretch={s.step}>
          <span className="relative block h-2.5 overflow-hidden rounded-full border border-ink-600 bg-ink-700">
            <span className="absolute inset-y-0 left-0 bg-brand-blue/70" style={{ width: `${s.recorded * 100}%` }} />
            <span className="absolute inset-y-0 left-0 bg-brand-blue" style={{ width: `${s.confirmed * 100}%` }} />
          </span>
          <span
            className={`text-right text-meta tabular-nums ${s.confirmed === 1 ? "font-semibold text-text-primary" : "text-text-muted"}`}
          >
            {hours(s.step)}
          </span>
        </span>
      ))}
    </div>
  );
}

function ActivityCard({ row, name, words }: { row: ActivityDivision; name: string; words: Words }) {
  const { t, hours } = words;
  return (
    <li className={CARD_CLASS} data-testid="division-row" data-activity={row.activityKey} data-step={row.step ?? ""}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 className={NAME_CLASS}>{name}</h3>
        {row.step !== null ? (
          <span className={CHIP_CLASS} data-testid="division-step">
            {t("step", { step: hours(row.step) })}
          </span>
        ) : null}
      </div>
      <StepPath row={row} label={figureLabel(name, t("measureConfirmed"), t("allTime"))} words={words} />
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        <HourFigure
          kind="confirmed"
          label={t("measureConfirmed")}
          value={t("hours", { hours: hours(row.confirmedHours) })}
          testId="division-confirmed-hours"
        />
        <HourFigure
          kind="recorded"
          label={t("measureRecorded")}
          value={t("hours", { hours: hours(row.recordedHours) })}
          testId="division-recorded-hours"
        />
        {row.nextStep !== null && row.hoursToNextStep !== null ? (
          <div className="flex flex-col gap-0.5">
            <dt className="text-sm text-text-secondary">{t("toStep", { step: hours(row.nextStep) })}</dt>
            <dd className={FIGURE_CLASS} data-testid="division-hours-to-next">
              {t("hours", { hours: hours(row.hoursToNextStep) })}
            </dd>
          </div>
        ) : null}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <span className="text-sm text-text-muted">{t("allTime")}</span>
        <RecordsLink href={JOURNAL_HREF} label={name} words={words} />
      </div>
    </li>
  );
}

function UnattributedCard({
  label,
  recorded,
  confirmed,
  estimated,
  href,
  external,
  testId,
  words,
}: {
  label: string;
  recorded: number | null;
  confirmed: number | null;
  /** Present only when the organization estimated some of the hours. */
  estimated?: { label: string; hours: number };
  href: string;
  external?: boolean;
  testId: string;
  words: Words;
}) {
  const { t, hours } = words;
  const shown = (n: number | null) => (n === null ? t("notRead") : t("hours", { hours: hours(n) }));
  return (
    <li className={CARD_CLASS} data-testid={testId}>
      <h3 className={NAME_CLASS}>{label}</h3>
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        <HourFigure kind="confirmed" label={t("measureConfirmed")} value={shown(confirmed)} testId={`${testId}-hours`} />
        <HourFigure kind="recorded" label={t("measureRecorded")} value={shown(recorded)} testId={`${testId}-recorded`} />
        {estimated ? (
          <HourFigure kind="estimated" label={estimated.label} value={shown(estimated.hours)} testId={`${testId}-estimated`} />
        ) : null}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <span className="text-sm text-text-muted">{t("allTime")}</span>
        <RecordsLink href={href} label={label} words={words} external={external} />
      </div>
    </li>
  );
}

export function PersonDivisionsBlock({
  reading,
  locale,
  t,
  estimatedLabel,
  activityName,
  historyHref,
}: {
  readonly reading: PersonDivisions;
  readonly locale: string;
  /** Bound to the `leagues.person` messages. */
  readonly t: Translate;
  /** The Living CV's own word for estimated hours: one word for one state. */
  readonly estimatedLabel: string;
  /** A profession of the catalogue in the viewer's language; anything else is
   *  the person's own wording, shown as recorded. */
  readonly activityName: (key: string) => string;
  /** The block that lists the organization-recorded history. */
  readonly historyHref: string;
}) {
  const hours = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n);
  const words: Words = { t, hours };
  const rest = reading.status === "read" ? reading.unattributed : null;
  const rows =
    reading.status === "read"
      ? [...reading.divisions, ...reading.withoutDivision]
      : [];
  const estimatedHours = rest?.organizationEstimatedHours ?? 0;
  const showJournal = rest !== null && (rest.journalRecordedHours > 0 || rest.journalConfirmedHours > 0);
  const showOrganization = rest !== null && (rest.organizationRecordedHours === null || rest.organizationRecordedHours > 0 || estimatedHours > 0);
  return (
    <section
      id="cv-divisions"
      className="flex scroll-mt-20 flex-col gap-3 print:hidden"
      data-testid="cv-divisions"
      aria-labelledby="cv-divisions-heading"
    >
      {/* The tab above already reads "Divisions": the heading stays for
          assistive technology only, never as a repeated visible label. */}
      <h2 id="cv-divisions-heading" className="sr-only">
        {t("title")}
      </h2>
      {reading.status === "unknown" ? (
        <p className="text-sm text-text-secondary" data-testid="cv-divisions-unknown" data-reason={reading.reason}>
          {t(reading.reason === "partial" ? "unknownPartial" : "unknown")}
        </p>
      ) : rows.length === 0 && !showJournal && !showOrganization ? (
        <p className="text-sm text-text-secondary" data-testid="cv-divisions-none">
          {t("none")}
        </p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2" data-testid="cv-divisions-list">
          {rows.map((row) => (
            <ActivityCard key={row.activityKey} row={row} name={activityName(row.activityKey)} words={words} />
          ))}
          {showJournal ? (
            <UnattributedCard
              label={t("notStatedJournal")}
              recorded={rest.journalRecordedHours}
              confirmed={rest.journalConfirmedHours}
              href={JOURNAL_HREF}
              testId="cv-divisions-unattributed-journal"
              words={words}
            />
          ) : null}
          {showOrganization ? (
            <UnattributedCard
              label={t("notStatedOrganization")}
              recorded={rest.organizationRecordedHours}
              confirmed={rest.organizationConfirmedHours}
              estimated={estimatedHours > 0 ? { label: estimatedLabel, hours: estimatedHours } : undefined}
              href={historyHref}
              external
              testId="cv-divisions-organization"
              words={words}
            />
          ) : null}
        </ul>
      )}
    </section>
  );
}
