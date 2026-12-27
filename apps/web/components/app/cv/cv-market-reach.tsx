import { getTranslations } from "next-intl/server";

import { CV_EDITORS } from "@/components/app/cv/cv-editor-links";
import { Link } from "@/lib/i18n/navigation";
import { getPublicMarketFacts } from "@/lib/market/public-market-facts-read";
import { buildCvMarketReach, type CvMarketSkill } from "@/lib/cv/cv-market-reach";
import { countryDisplayName } from "@/lib/location/country-model";

/**
 * WHERE YOUR WORK IS ASKED FOR — the Living CV's door to the market (#4040).
 *
 * Screen-only (`print:hidden`): the printed CV stays the person's document.
 * Reads the SAME public-advertisement facts the opportunities board's market
 * panel and the market map's jobs layer read, for the CV's own profession, and
 * shows (1) the countries where it is advertised, each opening the board
 * filtered to that profession and country, and (2) which skills on this CV the
 * ads ask for. Renders nothing when there is no profession to ask about or the
 * store is unavailable: an additive section never breaks the CV.
 */
export async function CvMarketReach({
  professionSlug,
  derived,
  provenSkillSlugs,
  heldSkillSlugs,
  locale,
}: {
  professionSlug: string | null;
  /** True when the profession was read off recorded work, not declared. */
  derived: boolean;
  provenSkillSlugs: readonly string[];
  heldSkillSlugs: readonly string[];
  locale: string;
}) {
  if (!professionSlug) return null;
  let read: Awaited<ReturnType<typeof getPublicMarketFacts>>;
  try {
    read = await getPublicMarketFacts(professionSlug);
  } catch {
    return null;
  }
  if (read.kind !== "ok") return null;

  const reach = buildCvMarketReach({ facts: read.facts, provenSkillSlugs, heldSkillSlugs });
  const t = await getTranslations("cvMarketReach");
  const tProf = await getTranslations("professions");
  const tSkill = await getTranslations("skillNames");
  const profession = tProf.has(professionSlug) ? tProf(professionSlug) : professionSlug;
  const skillLabel = (slug: string) => (tSkill.has(slug) ? tSkill(slug) : slug);
  const num = new Intl.NumberFormat(locale);

  const linkClass =
    "inline-flex min-h-11 items-center text-sm font-medium text-brand-blue hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue";

  return (
    <section
      className="flex flex-col gap-4 rounded-card border border-ink-600 bg-ink-800/30 p-4 print:hidden"
      data-testid="cv-market-reach"
      aria-labelledby="cv-market-reach-title"
    >
      <header className="flex flex-col gap-1">
        <h2 id="cv-market-reach-title" className="font-display text-lg font-semibold text-text-primary">
          {t("title")}
        </h2>
        {reach.kind === "ok" ? (
          <p className="text-sm text-text-secondary" data-testid="cv-market-reach-summary">
            {t("summary", { count: reach.activeAds, profession, countries: reach.countries.length + reach.moreCountries })}
            {derived ? <DerivedTag label={t("derived")} /> : null}
          </p>
        ) : (
          <p className="text-sm text-text-secondary" data-testid="cv-market-reach-none">
            {t("none", { profession })}
            {derived ? <DerivedTag label={t("derived")} /> : null}
          </p>
        )}
      </header>

      {reach.kind === "ok" && reach.countries.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-text-primary">{t("countriesTitle")}</h3>
          <ul className="grid gap-2 sm:grid-cols-2" data-testid="cv-market-reach-countries">
            {reach.countries.map((c) => (
              <li key={c.code}>
                <Link
                  href={c.jobsHref}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-md border border-ink-600 bg-ink-800/50 px-3 py-2 text-sm text-text-primary hover:border-brand-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
                  data-testid={`cv-market-reach-country-${c.code}`}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">{countryDisplayName(c.code, locale)}</span>
                  <span className="shrink-0 text-text-secondary">{t("ads", { count: c.ads, formatted: num.format(c.ads) })} →</span>
                </Link>
              </li>
            ))}
          </ul>
          {/* Said only when the figures cover less than every open advert. */}
          {reach.windowCoversAll ? null : (
            <p className="text-xs text-text-muted">{t("scopeWindow", { window: num.format(reach.windowAds) })}</p>
          )}
        </div>
      ) : null}

      {reach.kind === "ok" ? (
        <>
          <SkillGroup title={t("provenTitle")} rows={reach.proven} label={skillLabel} t={t} num={num} testid="proven" hrefOf={(slug) => `/dashboard/journal?skill=${encodeURIComponent(slug)}#journal-entries`} />
          <SkillGroup title={t("onCvTitle")} rows={reach.onCv} label={skillLabel} t={t} num={num} testid="on-cv" hrefOf={() => CV_EDITORS.skills} />
          <SkillGroup title={t("notYetTitle")} rows={reach.notYet} label={skillLabel} t={t} num={num} testid="not-yet" />
        </>
      ) : null}

      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {reach.kind === "ok" ? (
          <Link href={reach.allJobsHref} className={linkClass} data-testid="cv-market-reach-all-jobs">
            {t("allJobs", { profession })} →
          </Link>
        ) : null}
        <Link href="/dashboard/market-map" className={linkClass} data-testid="cv-market-reach-map">
          {t("openMap")} →
        </Link>
      </div>

      <p className="text-xs text-text-muted">{t("source")}</p>
    </section>
  );
}

function SkillGroup({
  title,
  rows,
  label,
  t,
  num,
  testid,
  hrefOf,
}: {
  /** Where the person holds the skill; absent for skills not on their CV. */
  hrefOf?: (slug: string) => string;
  title: string;
  rows: readonly CvMarketSkill[];
  label: (slug: string) => string;
  t: Awaited<ReturnType<typeof getTranslations>>;
  num: Intl.NumberFormat;
  testid: string;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid={`cv-market-reach-${testid}`}>
      <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
      <ul className="flex flex-wrap gap-2">
        {rows.map((s) => {
          const chip = "rounded-full border border-ink-600 bg-ink-800/50 px-3 py-1 text-sm text-text-primary";
          const body = (
            <>
              {label(s.slug)} <span className="text-text-secondary">· {t("askedIn", { count: s.ads, formatted: num.format(s.ads) })}</span>
            </>
          );
          return hrefOf ? (
            <li key={s.slug}>
              <Link href={hrefOf(s.slug) as "/dashboard"} prefetch={false} className={`inline-flex min-h-11 items-center gap-1 hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue ${chip}`}>{body}</Link>
            </li>
          ) : (
            <li key={s.slug} className={chip}>
              {body}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The profession was read off recorded work, not declared: a provenance tag. */
function DerivedTag({ label }: { label: string }) {
  return (
    <span className="ml-1.5 text-xs text-text-muted" data-testid="cv-market-reach-derived">
      ({label})
    </span>
  );
}
