import type { Translate } from "@/components/app/work-in-numbers/format";
import { Link } from "@/lib/i18n/navigation";
import { figureLabel, type ActivityDivision, type PersonDivisions } from "@/lib/leagues/divisions";

/**
 * A PERSON'S DIVISIONS (decision 0035) — one block of the Living CV, at its
 * own address (`/cv?tab=divisions`, decision 0034).
 *
 * One list, one row per figure. Each row says what it measures (kind of work
 * · measure · period), the figure, and opens the records it comes from. A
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
const ROW_CLASS = "flex flex-col gap-1 border-b border-ink-600 py-3 last:border-b-0";
const LABEL_CLASS = "text-sm text-text-secondary [overflow-wrap:anywhere]";
const FIGURE_CLASS = "text-lg font-semibold tabular-nums text-text-primary";
const CHIP_CLASS = "rounded-md border border-ink-500 px-2 py-0.5 text-meta text-text-primary";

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

function ActivityRow({ row, name, words }: { row: ActivityDivision; name: string; words: Words }) {
  const { t, hours } = words;
  return (
    <li className={ROW_CLASS} data-testid="division-row" data-activity={row.activityKey} data-step={row.step ?? ""}>
      <p className={LABEL_CLASS}>
        {figureLabel(name, t("measureConfirmed"), t("allTime"))}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={FIGURE_CLASS} data-testid="division-confirmed-hours">
          {t("hours", { hours: hours(row.confirmedHours) })}
        </span>
        {row.step !== null ? (
          <span className={CHIP_CLASS} data-testid="division-step">
            {t("step", { step: hours(row.step) })}
          </span>
        ) : null}
      </div>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <div className="flex gap-1">
          <dt className="text-text-muted">{t("measureRecorded")}</dt>
          <dd className="tabular-nums text-text-primary">{t("hours", { hours: hours(row.recordedHours) })}</dd>
        </div>
        {row.nextStep !== null && row.hoursToNextStep !== null ? (
          <div className="flex gap-1">
            <dt className="text-text-muted">{t("toStep", { step: hours(row.nextStep) })}</dt>
            <dd className="tabular-nums text-text-primary" data-testid="division-hours-to-next">
              {t("hours", { hours: hours(row.hoursToNextStep) })}
            </dd>
          </div>
        ) : null}
      </dl>
      <RecordsLink href={JOURNAL_HREF} label={name} words={words} />
    </li>
  );
}

function UnattributedRow({
  label,
  value,
  href,
  external,
  testId,
  words,
}: {
  label: string;
  value: number | null;
  href: string;
  external?: boolean;
  testId: string;
  words: Words;
}) {
  const { t, hours } = words;
  return (
    <li className={ROW_CLASS} data-testid={testId}>
      <p className={LABEL_CLASS}>{figureLabel(label, t("measureConfirmed"), t("allTime"))}</p>
      <span className={FIGURE_CLASS} data-testid={`${testId}-hours`}>
        {value === null ? t("notRead") : t("hours", { hours: hours(value) })}
      </span>
      <RecordsLink href={href} label={label} words={words} external={external} />
    </li>
  );
}

export function PersonDivisionsBlock({
  reading,
  locale,
  t,
  activityName,
  historyHref,
}: {
  readonly reading: PersonDivisions;
  readonly locale: string;
  /** Bound to the `leagues.person` messages. */
  readonly t: Translate;
  /** A profession of the catalogue in the viewer's language; anything else is
   *  the person's own wording, shown as recorded. */
  readonly activityName: (key: string) => string;
  /** The block that lists the organization-recorded history. */
  readonly historyHref: string;
}) {
  const hours = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n);
  const words: Words = { t, hours };
  const journalUnattributed = reading.status === "read" ? reading.unattributed.journalConfirmedHours : 0;
  const organizationUnattributed = reading.status === "read" ? reading.unattributed.organizationConfirmedHours : 0;
  const rows =
    reading.status === "read"
      ? [...reading.divisions, ...reading.withoutDivision]
      : [];
  const showJournal = journalUnattributed > 0;
  const showOrganization = organizationUnattributed === null || organizationUnattributed > 0;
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
        <ul className="flex flex-col" data-testid="cv-divisions-list">
          {rows.map((row) => (
            <ActivityRow key={row.activityKey} row={row} name={activityName(row.activityKey)} words={words} />
          ))}
          {showJournal ? (
            <UnattributedRow
              label={t("notStatedJournal")}
              value={journalUnattributed}
              href={JOURNAL_HREF}
              testId="cv-divisions-unattributed-journal"
              words={words}
            />
          ) : null}
          {showOrganization ? (
            <UnattributedRow
              label={t("notStatedOrganization")}
              value={organizationUnattributed}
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
