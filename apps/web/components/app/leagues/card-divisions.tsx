import type { Translate } from "@/components/app/work-in-numbers/format";
import { StepPath } from "@/components/app/leagues/step-path";
import { Link } from "@/lib/i18n/navigation";
import { figureLabel, type PersonDivisions } from "@/lib/leagues/divisions";

const SHOWN = 3;
const DIVISIONS_HREF = "/cv?tab=divisions" as "/dashboard";

/**
 * The person's divisions ON the player card (decision 0035): the kinds of work
 * with the most confirmed hours, each with its own path. The same reading and
 * drawing as the Living CV's Divisions block, which the row opens. An unread or
 * cut-short history is said to be so; one that names no kind of work draws
 * nothing.
 */
export function CardDivisions({
  reading,
  locale,
  t,
  activityName,
}: {
  readonly reading: PersonDivisions;
  readonly locale: string;
  /** Bound to the `leagues.person` messages. */
  readonly t: Translate;
  readonly activityName: (key: string) => string;
}) {
  if (reading.status !== "read") {
    return (
      <p className="text-meta text-text-secondary" data-testid="player-card-divisions-unknown">
        {t("title")}: {t(reading.reason === "partial" ? "unknownPartial" : "unknown")}
      </p>
    );
  }
  const rows = [...reading.divisions, ...reading.withoutDivision].slice(0, SHOWN);
  if (rows.length === 0) return null;
  const hours = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n);
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={t("title")} data-testid="player-card-divisions">
      <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("title")}</h3>
      <ul className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((row) => {
          const name = activityName(row.activityKey);
          const figure = (measure: string, n: number) =>
            `${figureLabel(name, measure, t("allTime"))}: ${t("hours", { hours: hours(n) })}`;
          return (
            <li key={row.activityKey} className="min-w-0">
              <Link
                href={DIVISIONS_HREF}
                className="flex h-full min-h-11 min-w-0 flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/40 p-3 transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                data-testid="player-card-division"
                data-activity={row.activityKey}
                data-step={row.step ?? ""}
              >
                <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 text-sm font-semibold text-text-primary [overflow-wrap:anywhere]">{name}</span>
                  {row.step !== null ? (
                    <span className="text-sm font-semibold tabular-nums text-brand-blue">{t("step", { step: hours(row.step) })}</span>
                  ) : null}
                </span>
                <StepPath
                  confirmedHours={row.confirmedHours}
                  recordedHours={row.recordedHours}
                  label={`${figure(t("measureConfirmed"), row.confirmedHours)}. ${figure(t("measureRecorded"), row.recordedHours)}`}
                  hours={hours}
                />
                <span className="flex min-w-0 flex-wrap gap-x-4 text-meta tabular-nums text-text-secondary">
                  <span>{t("allTime")}</span>
                  <span>{t("measureConfirmed")}: {t("hours", { hours: hours(row.confirmedHours) })}</span>
                  <span>{t("measureRecorded")}: {t("hours", { hours: hours(row.recordedHours) })}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
