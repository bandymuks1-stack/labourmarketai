"use client";

import { useTranslations } from "next-intl";
import { CalendarClock, Plane, Sparkles, ArrowRight, MapPin } from "lucide-react";
import { Link } from "@/lib/i18n/navigation";
import { CV_EDITORS } from "@/components/app/cv/cv-editor-links";
import type { OwnAvailability } from "@/lib/market-map/owner-readiness";
import type { OwnCapabilities, CapabilityStatus } from "@/lib/market-map/owner-readiness";

/**
 * Market Map — OWNER-only availability/mobility + capability (skills) signals.
 *
 * Fed by the RLS-scoped owner read layer. Shows only the caller's own real data;
 * every fact opens the existing editor or the records it comes from. With none, it shows an action to complete the profile,
 * never a fake/empty state. "confirmed" is rendered only when the data layer
 * marked a real platform verification — never a fabricated claim.
 */

const STATUS_TONE: Record<CapabilityStatus, string> = {
  confirmed: "border-state-success/40 bg-state-success/5 text-state-success",
  suggested: "border-brand-blue/40 bg-brand-blue/5 text-brand-blue",
  self_declared: "border-border-subtle bg-surface-1 text-text-secondary",
};
/** A pressable pill: the chip keeps its size, the press area is 44 px tall. */
const PRESS_CLASS =
  "group inline-flex min-h-11 min-w-11 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";
const STATUS_ORDER: CapabilityStatus[] = ["confirmed", "suggested", "self_declared"];

/** A skill read from the journal opens its entries; any other, the skills editor. */
function skillHref(c: { slug: string | null; status: CapabilityStatus }): string {
  return c.status === "suggested" && c.slug
    ? `/dashboard/journal?skill=${encodeURIComponent(c.slug)}#journal-entries`
    : CV_EDITORS.skills;
}

export function MarketMapOwnerReadiness({
  availability,
  capabilities,
}: {
  availability: OwnAvailability;
  capabilities: OwnCapabilities;
}) {
  const t = useTranslations("marketMap.readiness");
  const tc = useTranslations("marketMap.capabilities");
  const tlm = useTranslations("labourMarket");

  const countryName = (code: string): string => {
    const n = tlm(`countryNames.${code}`);
    return n.includes("countryNames.") ? code : n;
  };
  // The ESCO taxonomy dropped localized name columns; the catalogue slug is the
  // honest skill label — humanize it (steel-fixing → Steel fixing).
  const skillName = (s: { slug: string | null; category: string | null }): string => {
    const raw = s.slug || s.category || "—";
    return raw.replace(/[-_.]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  };

  const hasMobility =
    !!availability.currentCountry || availability.preferredCountries.length > 0;

  return (
    <section className="card-border flex flex-col gap-5 p-4 sm:p-5" data-testid="market-map-readiness">
      {/* ── Availability & mobility ───────────────────────────────────── */}
      <div className="flex flex-col gap-2" data-testid="readiness-availability">
        <h2 className="flex items-center gap-2 font-display text-base font-semibold text-text-primary">
          <CalendarClock className="h-4 w-4 text-brand-blue" strokeWidth={1.75} aria-hidden />
          {t("title")}
        </h2>
        <p className="text-xs leading-relaxed text-text-muted">{t("note")}</p>

        {!availability.hasWorker ? (
          <Link
            href={"/dashboard/profile" as "/dashboard"}
            data-testid="readiness-add"
            className="inline-flex min-h-11 w-fit items-center gap-1 text-meta font-semibold text-brand-blue hover:text-brand-champagne"
          >
            {t("addAction")}
            <ArrowRight className="h-3 w-3" strokeWidth={2} aria-hidden />
          </Link>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Link href={CV_EDITORS.workFacts as "/dashboard"} className={PRESS_CLASS}>
              <span
                data-testid="readiness-state"
                data-state={availability.availableFrom ? "from_date" : availability.state}
                className={`rounded-full border px-2.5 py-0.5 text-xs group-hover:border-brand-blue ${
                  availability.state === "available"
                    ? "border-state-success/40 bg-state-success/5 text-state-success"
                    : availability.state === "unknown"
                      ? "border-border-subtle bg-surface-1 text-text-secondary"
                      : "border-state-warning/40 bg-state-warning/5 text-state-warning"
                }`}
              >
                {availability.availableFrom
                  ? t("availableFrom", { date: availability.availableFrom })
                  : t(`state.${availability.state}`)}
              </span>
              </Link>
            </div>

            {hasMobility ? (
              <Link
                href={CV_EDITORS.workFacts as "/dashboard"}
                className={`${PRESS_CLASS} w-fit flex-wrap gap-2 text-meta text-text-muted hover:text-brand-blue`}
                data-testid="readiness-mobility"
              >
                <Plane className="h-3.5 w-3.5 text-brand-blue" strokeWidth={1.75} aria-hidden />
                {availability.currentCountry && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                    {t("currentLabel")}: {countryName(availability.currentCountry)}
                  </span>
                )}
                {availability.preferredCountries.length > 0 && (
                  <span className="inline-flex flex-wrap items-center gap-1">
                    {t("preferredLabel")}:
                    {availability.preferredCountries.map((c) => (
                      <span key={c} className="rounded-full border border-border-subtle bg-surface-1 px-2 py-0.5 text-text-secondary">
                        {countryName(c)}
                      </span>
                    ))}
                  </span>
                )}
              </Link>
            ) : (
              <Link
                href={"/dashboard/profile" as "/dashboard"}
                data-testid="readiness-mobility-add"
                className="inline-flex min-h-11 w-fit items-center gap-1 text-meta font-semibold text-brand-blue hover:text-brand-champagne"
              >
                {t("mobilityAdd")}
                <ArrowRight className="h-3 w-3" strokeWidth={2} aria-hidden />
              </Link>
            )}
          </div>
        )}
      </div>

      {/* ── Capability signals ────────────────────────────────────────── */}
      <div className="flex flex-col gap-2 border-t border-ink-600/60 pt-4" data-testid="readiness-capabilities">
        <h2 className="flex items-center gap-2 font-display text-base font-semibold text-text-primary">
          <Sparkles className="h-4 w-4 text-brand-blue" strokeWidth={1.75} aria-hidden />
          {tc("title")}
        </h2>
        <p className="text-xs leading-relaxed text-text-muted">{tc("note")}</p>

        {capabilities.signals.length === 0 ? (
          <Link
            href={"/dashboard/profile" as "/dashboard"}
            data-testid="capabilities-add"
            className="inline-flex min-h-11 w-fit items-center gap-1 text-meta font-semibold text-brand-blue hover:text-brand-champagne"
          >
            {tc("addAction")}
            <ArrowRight className="h-3 w-3" strokeWidth={2} aria-hidden />
          </Link>
        ) : (
          <div className="flex flex-col gap-2">
            {/* counts per status */}
            <div className="flex flex-wrap gap-1.5" data-testid="capabilities-counts">
              {STATUS_ORDER.map((s) => (
                <Link key={s} href={CV_EDITORS.skills as "/dashboard"} className={PRESS_CLASS}>
                  <span
                    data-testid={`capabilities-count-${s}`}
                    data-count={capabilities.counts[s]}
                    className={`rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label group-hover:border-brand-blue ${STATUS_TONE[s]}`}
                  >
                    {tc(`status.${s}`)}: {capabilities.counts[s]}
                  </span>
                </Link>
              ))}
            </div>
            {/* skill chips grouped by status */}
            <ul className="flex flex-wrap gap-1.5">
              {capabilities.signals.map((c) => (
                <li key={c.skillId} className="min-w-0">
                  <Link href={skillHref(c) as "/dashboard"} className={`${PRESS_CLASS} max-w-full`}>
                    <span
                      data-testid={`capability-chip-${c.status}`}
                      className={`min-w-0 rounded-full border px-2 py-0.5 text-meta [overflow-wrap:anywhere] group-hover:border-brand-blue ${STATUS_TONE[c.status]}`}
                    >
                      {skillName(c)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="text-meta leading-relaxed text-text-muted">{tc("legend")}</p>
          </div>
        )}
      </div>
    </section>
  );
}
