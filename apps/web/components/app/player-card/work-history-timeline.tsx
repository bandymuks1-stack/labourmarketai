import type { ReactNode } from "react";

import { Link } from "@/lib/i18n/navigation";
import type { HistoryTimeline } from "@/lib/player-card/evidence-visuals";

/**
 * §5.2 WORK HISTORY TIMELINE — WHERE and WHEN the work happened, on one real
 * time band instead of a stack of date strings.
 *
 * Segments are absolutely positioned by the fractions the pure deriver
 * computed from real `engagement_contexts` dates, so the picture cannot drift
 * from the data. Year ticks are real calendar boundaries inside the span.
 *
 * HONESTY: an engagement with no start date is never placed — it is counted in
 * a line under the band. A running engagement ends at "now" and says so.
 */

export interface HistoryTimelineLabels {
  readonly title: string;
  readonly current: string;
  /** "{count} records without a date …" — interpolated, or null when none. */
  readonly undated: string | null;
  /** "2023-06-01 – 2026-07-30" — the real span, already formatted. */
  readonly range: string | null;
  /** Real dates per placed engagement, index-aligned with `timeline.lanes`.
   *  These replace the card's old second history list — the same facts, once. */
  readonly laneDetails: readonly string[];
  readonly empty: string;
  readonly ariaLabel: string;
  /** "could not be read" — rendered when `readState` is `unavailable`. */
  readonly unavailable?: string;
  /** "{hours} h recorded · {confirmed} h confirmed", per engagement id — the
   *  journal's own per-context figures (`WorkIntelligence.contexts`) joined
   *  on `engagement_contexts.id`. Absent id = nothing recorded there. */
  readonly hoursById?: Readonly<Record<string, string>>;
}

function Lane({ href, id, children }: { href: string | null; id: string; children: ReactNode }) {
  const shared = { "data-testid": "player-card-history-lane", "data-lane": id };
  return href ? (
    <Link
      href={href as "/dashboard"}
      prefetch={false}
      className="flex min-h-11 flex-col justify-center gap-0.5 rounded-control transition-colors hover:bg-ink-700/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
      {...shared}
    >
      {children}
    </Link>
  ) : (
    <div className="flex flex-col gap-0.5" {...shared}>
      {children}
    </div>
  );
}

export function WorkHistoryTimeline({
  timeline,
  labels,
  appearance = "boxed",
  tone = "brand",
  readState = "ok",
  lanesHref = null,
}: {
  /** Where the person's own history rows are kept; null = read only. */
  lanesHref?: string | null;
  timeline: HistoryTimeline;
  labels: HistoryTimelineLabels;
  /** `unavailable` — the history READ failed: the band says so instead of
   *  posing as "no history yet" (identity truth, SEP-7). */
  readState?: "ok" | "unavailable";
  /** `boxed` (default) — its own bordered panel; `bare` — the band alone,
   *  for a surface that composes it into a larger identity object. */
  appearance?: "boxed" | "bare";
  /** `brand` (default) — brand fill; `evidence` — the evidence-supported
   *  cyan, for lanes that are organization-reported evidence, not a claim. */
  tone?: "brand" | "evidence";
}) {
  const frame =
    appearance === "boxed"
      ? "rounded-md border border-ink-600 bg-ink-800/40 p-3"
      : "";
  const laneFill =
    tone === "evidence"
      ? "bg-brand-cyan/20 ring-1 ring-inset ring-brand-cyan/50"
      : "bg-brand-blue/25 ring-1 ring-inset ring-brand-blue/50";
  if (readState === "unavailable") {
    // A FAILED read is not an empty history — it is named, with no lanes.
    return (
      <section
        className={`flex flex-col gap-1.5 ${frame}`}
        data-testid="player-card-history-timeline"
        data-chart-state="unavailable"
        role="status"
      >
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.title}
        </span>
        <p className="text-meta leading-relaxed text-text-secondary">
          {labels.unavailable ?? labels.empty}
        </p>
      </section>
    );
  }
  if (timeline.lanes.length === 0) {
    // Nothing placeable. When there is not even an undated row, the whole
    // block would say nothing at all — so it renders nothing.
    if (timeline.undatedCount === 0) return null;
    return (
      <section
        className={`flex flex-col gap-1.5 ${frame}`}
        data-testid="player-card-history-timeline"
        data-chart-state="empty"
      >
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.title}
        </span>
        <p className="text-meta leading-relaxed text-text-secondary">
          {labels.undated ?? labels.empty}
        </p>
      </section>
    );
  }

  return (
    <section
      className={`flex flex-col gap-2 ${frame}`}
      data-testid="player-card-history-timeline"
      data-chart-state="live"
      data-chart-tone={tone}
      data-chart-lanes={timeline.lanes.length}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.title}
        </span>
        {labels.range ? (
          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
            {labels.range}
          </span>
        ) : null}
      </div>

      <div
        className="relative flex flex-col gap-1.5"
        role={lanesHref ? "group" : "img"}
        aria-label={labels.ariaLabel}
      >
        {/* Real year boundaries, behind the segments. */}
        <div aria-hidden className="pointer-events-none absolute inset-0">
          {timeline.ticks.map((t) => (
            <span
              key={t.year}
              className="absolute top-0 bottom-4 w-px bg-ink-600"
              style={{ left: `${t.fraction * 100}%` }}
            />
          ))}
        </div>

        {/* A bar is at least 6% wide, so it starts where that still fits. */}
        {timeline.lanes.map((l) => ({ ...l, startFraction: Math.min(l.startFraction, 0.94) })).map((lane, i) => (
          <Lane
            key={lane.id}
            href={lanesHref}
            id={lane.id}
          >
            <div className="relative h-6 w-full">
              <div className="absolute inset-y-0 left-0 right-0 rounded-full bg-ink-700/60" />
              <div
                className={`absolute inset-y-0 flex items-center rounded-full px-1 ${
                  lane.current
                    ? "bg-brand-cyan/25 ring-1 ring-inset ring-brand-cyan/60"
                    : laneFill
                }`}
                style={{
                  left: `${lane.startFraction * 100}%`,
                  width: `${Math.max(6, (lane.endFraction - lane.startFraction) * 100)}%`,
                }}
              >
                <span className="truncate text-meta font-medium leading-none text-text-primary">
                  {lane.label}
                </span>
              </div>
            </div>
            {/* The real dates, stated once — the card no longer repeats this
                as a separate history list below (owner: no filler rows). */}
            {labels.laneDetails[i] ? (
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                {labels.laneDetails[i]}
              </span>
            ) : null}
            {/* The journal's hours in THIS engagement — recorded, and how
                many of them someone confirmed. Only where entries exist. */}
            {labels.hoursById?.[lane.id] ? (
              <span
                className="text-meta leading-relaxed text-text-secondary"
                data-testid="player-card-history-hours"
              >
                {labels.hoursById[lane.id]}
              </span>
            ) : null}
          </Lane>
        ))}

        {/* Year scale under the band. */}
        <div aria-hidden className="relative h-3">
          {timeline.ticks.map((t) => (
            <span
              key={t.year}
              className="absolute top-0 -translate-x-1/2 font-mono text-meta uppercase tracking-label text-text-muted"
              style={{ left: `${t.fraction * 100}%` }}
            >
              {t.year}
            </span>
          ))}
        </div>
      </div>

      {/* The "current" key only when a lane IS current — a historical band
          (an import's places) has none, and a key for an absent state reads
          as a claim. */}
      {(timeline.lanes.some((l) => l.current) || labels.undated) && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta leading-relaxed text-text-secondary">
          {timeline.lanes.some((l) => l.current) && (
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="h-1.5 w-4 rounded-full bg-brand-cyan/60"
              />
              {labels.current}
            </span>
          )}
          {labels.undated ? <span>{labels.undated}</span> : null}
        </p>
      )}
    </section>
  );
}
