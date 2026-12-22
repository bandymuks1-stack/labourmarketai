import { getTranslations } from "next-intl/server";

import {
  FirstValueProfessionPicker,
  FirstValueSkillChips,
} from "@/components/app/home/home-first-value-controls";
import { Region } from "@/components/app/home/region-frame";
import { buttonLinkClassName } from "@/components/ui/Button";
import {
  FIRST_VALUE_JOBS_HREF,
  FIRST_VALUE_PROFESSION_HREF,
} from "@/lib/home/first-value";
import type { HomeFirstValue } from "@/lib/home/first-value-server";
import type { ActiveLocale } from "@/lib/i18n/config";
import { opportunitiesHrefFor } from "@/lib/cv/cv-market-reach";
import { Link } from "@/lib/i18n/navigation";
import { PROFESSION_SLUGS } from "@/lib/taxonomy/profession-skills";

/**
 * "START HERE" — the first screen's value for a person who has just arrived
 * (model and rules: `lib/home/first-value.ts`). Drawn at the top of the
 * opportunity column, above "Your opportunities", and only while the person
 * has no trade from the catalogue or fewer than three skills on record.
 *
 *   no trade  → ONE question: which trade (the existing catalogue)
 *   a trade   → the open jobs for it now, the skills they ask for (tap to add
 *               the ones the profile accepts), and where the work is
 *
 * Every figure is an exact count from the public market read, with its source
 * named; nothing here is estimated, and pay is never shown.
 */

const LABEL = "text-support font-medium text-text-muted";
const NOTE = "text-meta text-text-muted";
const SECONDARY = `${buttonLinkClassName("secondary")} shrink-0 max-md:w-full`;
const QUIET_LINK =
  "inline-flex min-h-11 items-center text-support font-medium text-text-secondary underline-offset-4 hover:text-text-primary hover:underline";

export async function HomeFirstValueView({
  start,
  locale,
}: {
  readonly start: HomeFirstValue;
  readonly locale: ActiveLocale | undefined;
}) {
  const view = start.view;
  if (view.kind === "hidden") return null;

  const [t, tProf, tSkill, tlm] = await Promise.all([
    getTranslations("homeRegions.start"),
    getTranslations("professions"),
    getTranslations("skillNames"),
    getTranslations("labourMarket"),
  ]);
  const professionName = (slug: string) => (tProf.has(slug) ? tProf(slug) : slug);

  if (view.kind === "pick-profession") {
    const collator = new Intl.Collator(locale);
    const options = PROFESSION_SLUGS.map((slug) => ({ slug, label: professionName(slug) })).sort((a, b) =>
      collator.compare(a.label, b.label),
    );
    return (
      <Region id="start" index="" title={t("title")} state="pick-profession" testId="home-start">
        <div className="flex flex-col gap-3">
          <p className="font-display text-body font-semibold text-text-primary sm:text-card-title">{t("pickQuestion")}</p>
          <FirstValueProfessionPicker
            options={options}
            mode={view.mode}
            labels={{
              field: t("pickField"),
              placeholder: t("pickPlaceholder"),
              submit: t("pickSubmit"),
              error: t("pickError"),
            }}
          />
        </div>
      </Region>
    );
  }

  const profession = professionName(view.professionSlug);
  const skillName = (slug: string) => (tSkill.has(slug) ? tSkill(slug) : slug);
  const countryName = (code: string) =>
    tlm.has(`countryNames.${code}`) ? tlm(`countryNames.${code}`) : code;
  const chips = view.skills.map((s) => ({ slug: s.slug, label: skillName(s.slug), state: s.state, skillId: s.skillId }));
  const places = view.countries.map((c) => ({ key: c.key, label: countryName(c.key), ads: c.ads }));
  const maxPlace = Math.max(1, ...places.map((p) => p.ads));

  return (
    <Region
      id="start"
      index=""
      title={t("title")}
      state="market"
      testId="home-start"
      extra={{ "data-profession": view.professionSlug }}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1" data-testid="home-start-jobs">
          <p className="font-display text-body font-semibold text-text-primary sm:text-card-title">
            {view.activeAds > 0
              ? t("openJobs", { n: view.activeAds, profession })
              : t("noneOpen", { profession })}
          </p>
          {view.newAds7d > 0 ? <p className="text-support text-text-secondary">{t("newThisWeek", { n: view.newAds7d })}</p> : null}
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {view.activeAds > 0 ? (
              <Link href={FIRST_VALUE_JOBS_HREF as "/dashboard"} data-testid="home-start-see-jobs" className={SECONDARY} prefetch={false}>
                {t("seeJobs")} →
              </Link>
            ) : null}
            <Link href={FIRST_VALUE_PROFESSION_HREF as "/dashboard"} data-testid="home-start-change-trade" className={QUIET_LINK} prefetch={false}>
              {t("changeTrade")}
            </Link>
          </div>
        </div>

        {chips.length > 0 ? (
          <div className="flex flex-col gap-2 border-t border-ink-600/60 pt-4">
            <p className={LABEL}>{t("skillsTitle")}</p>
            {start.workerId ? (
              <FirstValueSkillChips
                workerId={start.workerId}
                chips={chips}
                labels={{
                  add: Object.fromEntries(chips.map((c) => [c.slug, t("skillAdd", { skill: c.label })])),
                  held: t("skillHeld"),
                  error: t("skillError"),
                }}
              />
            ) : null}
          </div>
        ) : null}

        {places.length > 0 ? (
          <div className="flex flex-col gap-2 border-t border-ink-600/60 pt-4" data-testid="home-start-places">
            <p className={LABEL}>{t("placesTitle")}</p>
            <ul className="flex flex-col gap-2">
              {places.map((p) => (
                <li key={p.key} data-country={p.key}>
                  <Link
                    href={opportunitiesHrefFor(view.professionSlug, p.key) as "/dashboard"}
                    className="flex min-h-11 flex-col justify-center gap-1 rounded-control hover:bg-ink-700/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                    data-testid="home-start-place"
                    prefetch={false}
                  >
                    <span className="flex items-baseline justify-between gap-3 text-support text-text-primary">
                      <span className="min-w-0 break-words">{p.label}</span>
                      <span className="shrink-0 font-mono text-meta tabular-nums text-text-secondary">
                        {t("placeJobs", { n: p.ads })}
                      </span>
                    </span>
                    <span aria-hidden className="h-1.5 w-full overflow-hidden rounded-full bg-ink-600/70">
                      <span className="block h-full rounded-full bg-text-secondary/70" style={{ width: `${Math.max((p.ads / maxPlace) * 100, 4)}%` }} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {view.cities.length > 0 ? (
              <p className="text-support text-text-secondary" data-testid="home-start-cities">
                {t("cities", { list: view.cities.map((c) => c.key).join(", ") })}
              </p>
            ) : null}
          </div>
        ) : null}

        <p className={NOTE} data-testid="home-start-source">
          {view.rankingWindowCoversAll ? t("source") : `${t("source")} ${t("windowNote", { window: view.rankingWindowAds })}`}
        </p>
      </div>
    </Region>
  );
}
