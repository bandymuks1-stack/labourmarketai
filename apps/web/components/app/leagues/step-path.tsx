import { stepPath } from "@/lib/leagues/divisions";

/**
 * The path through the shared steps of ONE kind of work: equal stretches,
 * filled as far as the hours reach. Full height = confirmed by another party,
 * thin = the person's own record. The one drawing of it for a person's divisions
 * and an organization's league.
 */
export function StepPath({
  confirmedHours,
  recordedHours,
  label,
  hours,
}: {
  readonly confirmedHours: number;
  readonly recordedHours: number;
  /** The accessible name: it states both figures. */
  readonly label: string;
  readonly hours: (n: number) => string;
}) {
  return (
    <div role="img" aria-label={label} className="flex gap-1" data-testid="division-path">
      {stepPath({ confirmedHours, recordedHours }).map((s) => (
        <span key={s.step} className="flex min-w-0 flex-1 flex-col gap-1" data-stretch={s.step}>
          <span className="relative block h-2.5 overflow-hidden rounded-full border border-ink-600 bg-ink-700">
            <span className="absolute inset-y-[0.1875rem] left-0 bg-brand-blue/70" style={{ width: `${s.recorded * 100}%` }} />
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
