import { getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/Card";
import { Link } from "@/lib/i18n/navigation";
import {
  CAREER_EVIDENCE_STATES,
  demandMapHref,
  heldByState,
  type CareerEvidenceState,
  type CareerProfession,
  type CareerRead,
} from "@/lib/career/career-universe-model";
import { importedJobsHref } from "@/lib/learning/learning-compass-model";

/** Chip tone per evidence state. The tone only accompanies the state's own
 *  words: every group of chips is headed by its state in text. */
export const CAREER_STATE_CHIP: Record<CareerEvidenceState | "potential" | "missing", string> = {
  confirmed: "border-state-success/40 bg-state-success/10 text-text-primary",
  recorded: "border-border-subtle bg-ink-800 text-text-primary",
  declared: "border-ink-500 bg-ink-800/60 text-text-secondary",
  potential: "border-dashed border-ink-500 text-text-secondary",
  missing: "border-brand-orange/40 bg-brand-orange/10 text-text-primary",
};

/**
 * CAREER UNIVERSE — professions next to what the person's recorded work
 * shows, with the skills they hold (each evidence state under its own
 * heading and its own count — never one figure across states, decision
 * 0023), the ones missing (potential first) and the real open demand for
 * each (vision §1.15 XVIII, FN-11.3). Server component over the pure
 * `buildCareerUniverse` model; read-only. A profession with measured demand
 * also opens the world map on its public vacancies (`demandMapHref`).
 */
export async function CareerUniverseSection({ read }: { readonly read: CareerRead | null }) {
  const [t, tCompass, tSkill, tProf, tMap] = await Promise.all([
    getTranslations("careerUniverse"),
    getTranslations("learningCompass"),
    getTranslations("skillNames"),
    getTranslations("professions"),
    getTranslations("marketMap"),
  ]);
  const skillLabel = (slug: string) =>
    tSkill.has(slug as never) ? tSkill(slug as never) : slug.replace(/[-_]/g, " ");
  const professionLabel = (slug: string) =>
    tProf.has(slug as never) ? tProf(slug as never) : slug.replace(/[-_]/g, " ");

  // UNKNOWN ≠ ZERO: a reading that could not be read is said so — never
  // rendered as zero skills in every state.
  if (!read || read.status !== "ok") {
    return (
      <Card compact variant="empty">
        <p className="text-sm text-text-secondary" role="status" data-testid="career-universe-state" data-state="unavailable">
          {t("unavailable")}
        </p>
      </Card>
    );
  }

  const { universe } = read;
  const { counts } = universe;

  const neighbour = (p: CareerProfession) => {
    const held = heldByState(p);
    const mapHref = demandMapHref(p);
    return (
      <li
        key={p.professionSlug}
        className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/40 p-3"
        data-testid={`career-neighbour-${p.professionSlug}`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="text-sm font-semibold text-text-primary">{professionLabel(p.professionSlug)}</h3>
          <span className="font-mono text-meta tracking-label text-text-muted" data-testid="career-neighbour-demand">
            {p.openDemand === null ? t("demandUnknown") : t("openDemand", { count: p.openDemand })}
          </span>
        </div>
        {CAREER_EVIDENCE_STATES.map((state) =>
          held[state].length > 0 ? (
            <div key={state} className="flex flex-col gap-1" data-testid="career-neighbour-held" data-evidence-state={state}>
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                {t(`count_${state}`, { count: held[state].length })}
              </span>
              <ul className="flex flex-wrap gap-1.5 text-xs">
                {held[state].map((s) => (
                  <li key={s.slug} className={`rounded-full border px-2 py-0.5 ${CAREER_STATE_CHIP[state]}`}>
                    {skillLabel(s.slug)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null,
        )}
        {p.missingTotal > 0 ? (
          <div className="flex flex-col gap-1">
            <span className="font-mono text-meta uppercase tracking-label text-text-muted">
              {t("missing", { count: p.missingTotal })}
            </span>
            <ul className="flex flex-wrap gap-1.5 text-xs">
              {p.missing.map((m) => (
                <li
                  key={m.slug}
                  className={`rounded-full border px-2 py-0.5 ${m.potentialFrom.length > 0 ? CAREER_STATE_CHIP.potential : CAREER_STATE_CHIP.missing}`}
                  data-evidence-state={m.potentialFrom.length > 0 ? "potential" : "missing"}
                >
                  {skillLabel(m.slug)}
                  {m.potentialFrom.length > 0 ? (
                    <span className="ml-1 text-text-muted">
                      · {t("potentialFrom", { skills: m.potentialFrom.map(skillLabel).join(", ") })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-x-4">
          {p.openDemand !== null && p.openDemand > 0 ? (
            <Link
              href={importedJobsHref(p.professionSlug) as "/jobs"}
              className="inline-flex min-h-11 items-center text-xs font-medium text-text-primary underline-offset-4 hover:underline"
              data-testid="career-neighbour-jobs"
            >
              {t("openJobs")} →
            </Link>
          ) : null}
          <Link
            href={`/dashboard/opportunities?profession=${encodeURIComponent(p.professionSlug)}` as "/dashboard/opportunities"}
            className="inline-flex min-h-11 items-center text-xs font-medium text-text-primary underline-offset-4 hover:underline"
            data-testid="career-neighbour-board"
          >
            {t("openBoard")} →
          </Link>
          {mapHref ? (
            <Link
              href={mapHref as "/dashboard"}
              className="inline-flex min-h-11 items-center text-xs font-medium text-text-primary underline-offset-4 hover:underline"
              data-testid="career-neighbour-map"
            >
              {tMap("pageTitle")} →
            </Link>
          ) : null}
        </div>
      </li>
    );
  };

  return (
    <Card compact>
      <section
        id="career-universe"
        className="flex flex-col gap-4 scroll-mt-4"
        data-testid="career-universe"
        data-limitation={universe.limitation}
        aria-labelledby="career-universe-title"
      >
        <header className="flex flex-col gap-2">
          <h2 id="career-universe-title" className="font-display text-base font-semibold text-text-primary">
            {t("universeTitle")}
          </h2>
          <ul className="flex flex-wrap gap-1.5 text-xs" data-testid="career-evidence-counts">
            {CAREER_EVIDENCE_STATES.map((state) => (
              <li key={state} className={`rounded-full border px-2 py-0.5 ${CAREER_STATE_CHIP[state]}`} data-evidence-state={state}>
                {t(`count_${state}`, { count: counts[state] })}
              </li>
            ))}
            {counts.potential > 0 ? (
              <li className={`rounded-full border px-2 py-0.5 ${CAREER_STATE_CHIP.potential}`} data-evidence-state="potential">
                {t("count_potential", { count: counts.potential })}
              </li>
            ) : null}
          </ul>
        </header>

        {universe.neighbours.length > 0 ? (
          <ul className="flex flex-col gap-3">{universe.neighbours.map(neighbour)}</ul>
        ) : (
          <div className="flex flex-col gap-1" data-testid="career-universe-empty">
            <p className="text-sm text-text-secondary">
              {universe.limitation === "insufficient_skills" ? t("limitInsufficient") : t("limitNone")}
            </p>
            {/* Neighbours are read from recorded work, so the door is the
                journal — the compass's own label for it. */}
            <Link
              href="/dashboard/journal"
              className="inline-flex min-h-11 w-fit items-center text-xs font-medium text-text-primary underline-offset-4 hover:underline"
            >
              {tCompass("openJournal")} →
            </Link>
          </div>
        )}
      </section>
    </Card>
  );
}
