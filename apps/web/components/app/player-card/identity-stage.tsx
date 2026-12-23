import type { ReactNode } from "react";
import { CircleDashed, MapPin, Pencil } from "lucide-react";

import { PLAYER_AVATAR_PX } from "@/lib/identity/player-identity";
import { WorkCardEditorLink } from "@/components/app/work-card-editor-link";
import { PersonPortrait } from "@/components/app/identity/person-portrait";
import { cn } from "@/lib/utils";
import { WORK_EXPERIENCE_HREF } from "@/lib/worker/editor-anchor";
import { Link } from "@/lib/i18n/navigation";

/**
 * THE IDENTITY STAGE — the person as the primary visual object of the
 * Professional Player Card (owner command 2026-09-29 §6–§8).
 *
 * WHAT IT REPLACES. A 56 px round-ish avatar beside a name and a line of
 * small text — the "2000s avatar + name + badges" pattern the owner rejected.
 * Here the portrait is large, lit and framed by the work world; the name is
 * display type; EVERY profession the person holds is named (0 / 1 / N — never
 * one "true" profession); where they are, whether they are working now, and
 * a strip of REAL facts (recorded hours, confirmed hours, days worked).
 *
 * WHAT IT IS NOT. A data source or a score. It is presentational and takes
 * only already-resolved facts from its caller (the card's labels, the
 * profile hub's reads). No rating, no percentage, no stars — the fact strip
 * carries figures the journal itself states, each with its own unit.
 *
 * SLOTS, NOT RE-IMPLEMENTATIONS. The caller keeps its own heading (`heading`)
 * and its own provenance edge (`edge`): those are pinned per surface
 * (semantic headings, "gold only as the derived provenance edge"), so the
 * stage lays them out and never re-states them.
 *
 * PORTRAIT HONESTY. A real consented photo when one exists; otherwise the
 * shared initials monogram on the canonical fallback surface. Never a
 * synthesised or placeholder face (DESIGN_SOUL §1).
 */

export interface IdentityFact {
  /** The figure, already formatted ("1 284"). `null` = the fact is ABSENT
   *  (not provided / not yet confirmed / no recorded evidence): shown as a
   *  dashed state in words, never as 0 — UNKNOWN is not zero (SEP-7). */
  readonly value: string | null;
  /** Its unit/meaning in words ("val. užfiksuota"). */
  readonly label: string;
  /** Visual role: recorded work is evidence (cyan); confirmed is trust green. */
  readonly tone: "evidence" | "confirmed" | "neutral";
  readonly testid: string;
  /** The records behind the figure — set only on your own identity. */
  readonly href?: string;
}

/** Where your own stated facts are kept. Supplied only on your own identity. */
export interface IdentityOwnHrefs {
  readonly professions: string;
  readonly currentWork: string;
}

export const OWN_IDENTITY_HREFS: IdentityOwnHrefs = {
  professions: "/dashboard/profile?tab=edit#profile-edit",
  currentWork: WORK_EXPERIENCE_HREF,
};

const OWN_LINK =
  "transition-colors hover:border-brand-blue hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

const FACT_TONE: Record<IdentityFact["tone"], string> = {
  evidence: "text-brand-cyan",
  // Confirmation colour lives ONLY in the provenance edge (person-card
  // family rule); the confirmed figure is said in words, in plain ink.
  confirmed: "text-text-primary",
  neutral: "text-text-primary",
};

export function IdentityStage({
  name,
  avatarUrl,
  initials,
  edge,
  heading,
  eyebrow,
  professions,
  location,
  availability,
  currentWork,
  currentWorkLabel,
  facts = [],
  trailing,
  children,
  editPortraitLabel,
  ownHrefs,
  avatarTestids = { photo: "identity-stage-photo", monogram: "identity-stage-monogram" },
}: {
  readonly name: string;
  readonly avatarUrl: string | null;
  readonly initials: string;
  /** The caller's provenance edge (a vertical rule beside the portrait). */
  readonly edge?: ReactNode;
  /** The caller's own heading element carrying the name. */
  readonly heading: ReactNode;
  readonly eyebrow?: ReactNode;
  /** Every profession, already resolved to display names. May be empty. */
  readonly professions: readonly string[];
  readonly location: string | null;
  readonly availability: { readonly label: string; readonly live: boolean } | null;
  /** Organizations the person works for NOW (current engagements only). */
  readonly currentWork: readonly string[];
  readonly currentWorkLabel: string;
  readonly facts?: readonly IdentityFact[];
  /** Right-hand element on wide screens (e.g. the readiness ring). */
  readonly trailing?: ReactNode;
  /** Lines under the identity (provenance words, status). */
  readonly children?: ReactNode;
  /** Supplied only on your own identity. Other people’s portraits stay read-only. */
  readonly editPortraitLabel?: string;
  readonly ownHrefs?: IdentityOwnHrefs;
  readonly avatarTestids?: { readonly photo: string; readonly monogram: string };
}) {
  const px = PLAYER_AVATAR_PX.portrait;
  const portrait = (
    <PersonPortrait
      name={name}
      avatarUrl={avatarUrl}
      initials={initials}
      width={`clamp(96px, 30vw, ${px}px)`}
      testids={avatarTestids}
    />
  );
  return (
    <div
      className="identity-stage relative isolate overflow-hidden rounded-2xl border border-ink-600 bg-surface-1/60 p-4 sm:p-6"
      data-testid="identity-stage"
      data-professions={professions.length}
    >
      {/* The environment: a soft light from where the portrait stands and a
          faint horizon line — depth, not decoration; no particles, no blobs. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(90%_70%_at_12%_18%,rgb(var(--c-brand-cyan)/0.10),transparent_62%)]"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-1/2 bg-gradient-to-t from-ink-900/70 to-transparent"
      />

      {/* Phone: the portrait sits BESIDE the name and the details run full
          width below; wider: the portrait holds its own column. */}
      <div className="identity-stage-grid grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-4 sm:gap-x-6">
        {/* ── THE PERSON ───────────────────────────────────────────────── */}
        <div className="identity-stage-person flex items-stretch gap-3 sm:row-span-2">
          {edge}
          {editPortraitLabel ? (
            <Link
              href="/dashboard/profile?tab=details#profile-identity"
              aria-label={editPortraitLabel}
              title={editPortraitLabel}
              prefetch={false}
              data-testid="identity-edit-portrait"
              className="group/portrait relative inline-flex self-start rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
            >
              {portrait}
              <span aria-hidden className="absolute bottom-1 right-1 grid size-8 place-items-center rounded-full border border-ink-500 bg-surface-1 text-text-primary shadow-sm motion-safe:transition-colors group-hover/portrait:border-brand-blue group-hover/portrait:text-brand-blue">
                <Pencil size={16} />
              </span>
            </Link>
          ) : portrait}
        </div>

        {/* ── WHO, WHAT, WHERE, NOW ───────────────────────────────────── */}
        {/* The name keeps a 9rem minimum, so a trailing element (the readiness
            ring) wraps below it instead of squeezing it — but never more than
            its own cell: on a 320 px phone the cell is ~112 px, and a fixed
            9rem pushed the name past the stage's clipped edge. */}
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2 self-center sm:flex-nowrap sm:self-start">
            <div className="flex min-w-[min(9rem,100%)] flex-1 flex-col gap-1 [overflow-wrap:anywhere]">
              {eyebrow}
              {heading}
            </div>
            {trailing ? <div className="shrink-0">{trailing}</div> : null}
        </div>

        <div className="identity-stage-details col-span-2 flex min-w-0 flex-col gap-3 sm:col-span-1 sm:col-start-2">

          {professions.length > 0 ? (
            <ul
              className="flex flex-wrap items-center gap-x-2 gap-y-1.5"
              data-testid="identity-stage-professions"
            >
              {professions.map((p, i) => {
                const chip = cn(
                  "inline-flex min-h-8 items-center rounded-full border px-3 py-1 text-sm",
                  i === 0
                    ? "border-ink-500 bg-ink-700/70 font-semibold text-text-primary"
                    : "border-ink-600 bg-ink-800/60 text-text-secondary",
                );
                return ownHrefs ? (
                  <li key={`${p}-${i}`}>
                    <Link href={ownHrefs.professions as "/dashboard"} prefetch={false} className={cn(chip, "min-h-11", OWN_LINK)} data-testid="identity-stage-profession-link">
                      {p}
                    </Link>
                  </li>
                ) : (
                  <li key={`${p}-${i}`} className={chip}>
                    {p}
                  </li>
                );
              })}
            </ul>
          ) : null}

          {(location || availability || currentWork.length > 0) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-text-secondary">
              {currentWork.length > 0 ? (
                <span
                  className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5"
                  data-testid="identity-stage-current-work"
                >
                  <span className="live-dot" aria-hidden />
                  <span className="whitespace-nowrap font-mono text-meta uppercase tracking-label text-text-muted">
                    {currentWorkLabel}
                  </span>
                  {ownHrefs ? (
                    <Link
                      href={ownHrefs.currentWork as "/dashboard"}
                      prefetch={false}
                      className={cn("inline-flex min-h-11 min-w-0 items-center break-words rounded-control font-medium text-text-primary underline-offset-4 hover:underline", OWN_LINK)}
                      data-testid="identity-stage-current-work-link"
                    >
                      {currentWork.join(" · ")}
                    </Link>
                  ) : (
                    <span className="min-w-0 break-words font-medium text-text-primary">
                      {currentWork.join(" · ")}
                    </span>
                  )}
                </span>
              ) : null}
              {location ? (
                <span className="inline-flex items-center gap-1.5" data-testid="identity-stage-location">
                  {ownHrefs ? (
                    <WorkCardEditorLink className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-control underline-offset-4 hover:underline", OWN_LINK)} testid="identity-stage-location-link">
                      <MapPin className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                      {location}
                    </WorkCardEditorLink>
                  ) : (
                    <>
                      <MapPin className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                      {location}
                    </>
                  )}
                </span>
              ) : null}
              {availability ? (
                <span className="inline-flex items-center gap-1.5" data-testid="identity-stage-availability">
                  {availability.live ? <span className="live-dot" aria-hidden /> : null}
                  {availability.label}
                </span>
              ) : null}
            </div>
          )}

          {children}

          {facts.length > 0 ? (
            <div className="mt-auto flex flex-col gap-3 border-t border-ink-600/70 pt-3" data-testid="identity-stage-facts">
              {/* Figures keep their grid; ABSENT states (not provided / not yet
                  confirmed / no records) get their own row so they can wrap
                  freely and can never collide with a number (phone, 2026-10-02). */}
              {facts.some((f) => f.value !== null) ? (
                <dl
                  className="grid gap-2 sm:gap-4"
                  style={{ gridTemplateColumns: `repeat(${Math.min(3, facts.filter((f) => f.value !== null).length)}, minmax(0, 1fr))` }}
                >
                  {facts
                    .filter((f) => f.value !== null)
                    .map((f) => (
                      <div key={f.testid} className="relative flex min-w-0 flex-col gap-0.5" data-testid={f.testid}>
                        <dt className="order-2 min-w-0 break-words font-mono text-meta uppercase tracking-label text-text-muted">
                          {f.label}
                          {/* The whole tile is the target; the figure's own
                              description list keeps its semantics. */}
                          {f.href ? (
                            <Link
                              href={f.href as "/dashboard"}
                              prefetch={false}
                              aria-label={`${f.value} ${f.label}`}
                              className="absolute -inset-1.5 min-h-11 rounded-control border border-transparent transition-colors hover:border-ink-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                              data-testid={`${f.testid}-link`}
                            />
                          ) : null}
                        </dt>
                        <dd
                          className={cn(
                            "order-1 font-display text-2xl font-bold leading-none tracking-tightest tabular-nums sm:text-3xl",
                            FACT_TONE[f.tone],
                          )}
                        >
                          {f.value}
                        </dd>
                      </div>
                    ))}
                </dl>
              ) : null}
              {facts.some((f) => f.value === null) ? (
                <ul className="flex flex-wrap gap-2" data-testid="identity-stage-absent">
                  {facts
                    .filter((f) => f.value === null)
                    .map((f) => (
                      <li
                        key={f.testid}
                        data-testid={f.testid}
                        data-absent="true"
                        className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-dashed border-ink-500 px-2 py-1 font-mono text-meta uppercase tracking-label text-text-secondary"
                      >
                        <CircleDashed className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
                        {f.href ? (
                          <Link href={f.href as "/dashboard"} prefetch={false} className={cn("-my-1 inline-flex min-h-11 min-w-0 items-center break-words underline-offset-4 hover:underline", OWN_LINK)} data-testid={`${f.testid}-link`}>
                            {f.label}
                          </Link>
                        ) : (
                          <span className="min-w-0 break-words">{f.label}</span>
                        )}
                      </li>
                    ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
