import type { Translate } from "@/components/app/work-in-numbers/format";
import { Link } from "@/lib/i18n/navigation";
import type { ActivityDivision, PersonDivisions } from "@/lib/leagues/divisions";

/**
 * A PERSON'S DIVISIONS (decision 0035) — one block of the Living CV, at its
 * own address (`/cv?tab=divisions`, decision 0034).
 *
 * One row per kind of work, each named with its kind of work, each with the
 * confirmed hours behind it and the hours left to the next step, and each
 * opening the records. Nothing on it joins two kinds of work, and nothing
 * describes the person as a whole.
 *
 * Evidence states stay apart: the step is read from hours another party
 * confirmed; the person's own record is shown beside it and moves nothing.
 * Server-rendered, no state, no dialog.
 */


const LINK_CLASS =
  "inline-flex min-h-11 min-w-11 w-fit items-center text-sm font-medium text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const ROW_CLASS = "flex flex-col gap-1 border-b border-ink-600 py-3 last:border-b-0";

const JOURNAL_HREF = "/dashboard/journal" as "/dashboard";

function ActivityRow({
  row,
  t,
  hours,
  activityName,
}: {
  row: ActivityDivision;
  t: Translate;
  hours: (n: number) => string;
  activityName: (key: string) => string;
}) {
  const name = activityName(row.activityKey);
  return (
    <li className={ROW_CLASS} data-testid="division-row" data-activity={row.activityKey} data-step={row.step ?? ""}>
      <h3 className="text-sm font-semibold text-text-primary [overflow-wrap:anywhere]">
        {row.step === null ? name : t("named", { activity: name, step: hours(row.step) })}
      </h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
        <div className="flex flex-col">
          <dt className="text-meta text-text-muted">{t("confirmed")}</dt>
          <dd className="tabular-nums text-text-primary" data-testid="division-confirmed-hours">
            {t("hours", { hours: hours(row.confirmedHours) })}
          </dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-meta text-text-muted">{t("recorded")}</dt>
          <dd className="tabular-nums text-text-primary">{t("hours", { hours: hours(row.recordedHours) })}</dd>
        </div>
        {row.nextStep !== null && row.hoursToNextStep !== null ? (
          <div className="col-span-2 flex flex-col sm:col-span-1">
            <dt className="text-meta text-text-muted">{t("toStep", { step: hours(row.nextStep) })}</dt>
            <dd className="tabular-nums text-text-primary" data-testid="division-hours-to-next">
              {t("hours", { hours: hours(row.hoursToNextStep) })}
            </dd>
          </div>
        ) : null}
      </dl>
      <Link href={JOURNAL_HREF} className={LINK_CLASS} aria-label={t("recordsOf", { activity: name })}>
        {t("records")} →
      </Link>
    </li>
  );
}

export function PersonDivisionsBlock({
  reading,
  locale,
  t,
  activityName,
  historyHref,
  titleClassName,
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
  readonly titleClassName: string;
}) {
  const hours = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n);
  return (
    <section
      id="cv-divisions"
      className="flex scroll-mt-20 flex-col gap-3 print:hidden"
      data-testid="cv-divisions"
      aria-labelledby="cv-divisions-heading"
    >
      <h2 id="cv-divisions-heading" className={titleClassName}>
        {t("title")}
      </h2>
      {reading.status === "unknown" ? (
        <p className="text-sm text-text-secondary" data-testid="cv-divisions-unknown" data-reason={reading.reason}>
          {t(reading.reason === "partial" ? "unknownPartial" : "unknown")}
        </p>
      ) : (
        <>
          {reading.divisions.length > 0 ? (
            <ul className="flex flex-col" data-testid="cv-divisions-held">
              {reading.divisions.map((row) => (
                <ActivityRow key={row.activityKey} row={row} t={t} hours={hours} activityName={activityName} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-secondary" data-testid="cv-divisions-none">
              {t("none")}
            </p>
          )}
          {reading.withoutDivision.length > 0 ? (
            <div className="flex flex-col gap-1">
              <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("withoutDivision")}</h3>
              <ul className="flex flex-col" data-testid="cv-divisions-without">
                {reading.withoutDivision.map((row) => (
                  <ActivityRow key={row.activityKey} row={row} t={t} hours={hours} activityName={activityName} />
                ))}
              </ul>
            </div>
          ) : null}
          {reading.unattributed.journalConfirmedHours > 0 ||
          reading.unattributed.organizationConfirmedHours === null ||
          reading.unattributed.organizationConfirmedHours > 0 ? (
            <div className="flex flex-col gap-1" data-testid="cv-divisions-unattributed">
              <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("unattributed")}</h3>
              <dl className="flex flex-col text-sm">
                {reading.unattributed.journalConfirmedHours > 0 ? (
                  <div className={ROW_CLASS}>
                    <dt className="text-text-secondary">{t("unattributedJournal")}</dt>
                    <dd className="tabular-nums text-text-primary">
                      {t("hours", { hours: hours(reading.unattributed.journalConfirmedHours) })}
                    </dd>
                    <dd>
                      <Link href={JOURNAL_HREF} className={LINK_CLASS} aria-label={t("recordsOf", { activity: t("unattributedJournal") })}>
                        {t("records")} →
                      </Link>
                    </dd>
                  </div>
                ) : null}
                {reading.unattributed.organizationConfirmedHours === null ||
                reading.unattributed.organizationConfirmedHours > 0 ? (
                  <div className={ROW_CLASS}>
                    <dt className="text-text-secondary">{t("unattributedOrganization")}</dt>
                    <dd className="tabular-nums text-text-primary" data-testid="cv-divisions-organization-hours">
                      {reading.unattributed.organizationConfirmedHours === null
                        ? t("notRead")
                        : t("hours", { hours: hours(reading.unattributed.organizationConfirmedHours) })}
                    </dd>
                    <dd>
                      <a href={historyHref} className={LINK_CLASS} aria-label={t("recordsOf", { activity: t("unattributedOrganization") })}>
                        {t("records")} →
                      </a>
                    </dd>
                  </div>
                ) : null}
              </dl>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
