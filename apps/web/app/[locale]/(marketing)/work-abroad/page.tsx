import { ChevronDown } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { GUIDE_CHROME } from "@/content/worker-guides/professions";
import { GUIDE_LANGUAGES, guidesInLanguage, type GuideLanguage } from "@/lib/seo/worker-guides";
import { buildPageMetadataFor } from "@/lib/seo/metadata";
import { Link } from "@/lib/i18n/navigation";
import { AuthCtaLink } from "@/components/layouts/auth-cta-link";
import { WORKER_PROFILE_DOOR_HREF } from "@/lib/marketing/worker-profile-door";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadataFor("workAbroad", locale, "/work-abroad");
}

/** "Русский", "Türkçe": a language named in itself. */
function languageOwnName(language: GuideLanguage): string {
  const name = new Intl.DisplayNames([language], { type: "language" }).of(language) ?? language;
  return name.charAt(0).toLocaleUpperCase(language) + name.slice(1);
}

function GuideList({ language }: { language: GuideLanguage }) {
  return (
    <section lang={language} className="mt-12 group-open:mb-6 group-open:mt-4" data-guide-hub={language}>
      <h2 className="font-display text-2xl font-bold text-text-primary">{GUIDE_CHROME[language].hubTitle}</h2>
      <ul className="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {guidesInLanguage(language).map((g) => (
          <li key={g.key}>
            <Link
              href={g.path}
              locale={g.homeLocale}
              hrefLang={language}
              className="text-sm font-semibold text-brand-blue hover:text-brand-champagne"
            >
              {g.h1} →
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Foreign-worker funnel (Staffing Operating Model v1, PR3). An honest overview
 * of the agency operating model for a worker: the chain (intake → structured
 * profile draft → readiness → match → interest loop), what may be needed, and
 * CTAs into the existing profile / readiness / trades surfaces. No fake jobs,
 * no wage promises, no legal guarantee — copy lives in the `workAbroad` i18n
 * namespace (en/lt/ru). The old `workAbroad.aiNote` claimed help with no
 * model behind it (audit §4) and is no longer rendered; `structuredNote`
 * states the real deterministic capability instead.
 */
export default async function WorkAbroadPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("workAbroad");
  const steps = t.raw("steps") as { title: string; body: string }[];
  const needItems = t.raw("needItems") as string[];
  const otherLanguages = GUIDE_LANGUAGES.filter((language) => language !== locale);

  return (
    <div className="mx-auto max-w-container px-6 py-14 sm:px-12" id="main-content">
      <header className="max-w-3xl">
        {/* Same eyebrow pill and accent as the other role pages' PageHero (which this
            page cannot use: it has no header CTA) — one header language across the site. */}
        <p className="inline-flex items-center gap-2 rounded-sm border border-ink-500 px-3 py-1 font-mono text-meta uppercase tracking-label text-text-secondary">
          <span className="live-dot" aria-hidden />
          {t("eyebrow")}
        </p>
        <h1 className="mt-6 font-display text-4xl font-bold leading-[1.05] tracking-tightest text-text-primary sm:text-5xl">
          {t("title")}{" "}
          <span className="text-gradient-accent">{t("titleAccent")}</span>
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-text-secondary sm:text-base">
          {t("subcopy")}
        </p>
      </header>

      <section className="mt-12">
        <h2 className="font-display text-2xl font-bold text-text-primary">
          {t("stepsTitle")}
        </h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {steps.map((s, i) => (
            <li
              key={i}
              className="rounded-card border border-border-subtle bg-surface-1 p-5"
            >
              <h3 className="font-display text-base font-semibold text-text-primary">
                {s.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                {s.body}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-12 grid gap-8 lg:grid-cols-2">
        <div>
          <h2 className="font-display text-2xl font-bold text-text-primary">
            {t("needTitle")}
          </h2>
          <ul className="mt-5 space-y-2">
            {needItems.map((item, i) => (
              <li
                key={i}
                className="flex gap-2 text-sm leading-relaxed text-text-secondary"
              >
                <span aria-hidden className="text-brand-blue">
                  •
                </span>
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-card border border-border-subtle bg-surface-1 p-6">
          <h2 className="font-display text-xl font-bold text-text-primary">
            {t("directionsTitle")}
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-text-secondary">
            {t("directionsNote")}
          </p>
          <Link
            href="/labour-market"
            className="mt-2 inline-flex min-h-11 items-center font-mono text-meta uppercase tracking-label text-brand-blue hover:text-brand-champagne"
          >
            {t("directionsCta")} →
          </Link>
        </div>
      </section>

      {/* Country and profession guides (lib/seo/worker-guides.ts) in the page's own language. */}
      {GUIDE_LANGUAGES.filter((language) => language === locale).map((language) => (
        <GuideList key={language} language={language} />
      ))}

      {/* Honest capability statement: CV text is structured by the
          deterministic extractor and every suggestion is human-confirmed.
          No model runs behind this page, so no AI claim is made. */}
      <p className="mt-10 rounded-xl border border-border-subtle bg-surface-2 p-4 text-xs leading-relaxed text-text-secondary">
        {t("structuredNote")}
      </p>

      <div className="mt-8 flex flex-wrap gap-3">
        {/* Public visitors go to signup (a real entry), not straight into the
            auth-walled /onboarding redirect bounce; sign-up returns to the one
            profile builder (the worker profile door, F6). AuthCtaLink so the CTA
            crosses to the app host from apex (PKCE-safe OAuth origin). */}
        <AuthCtaLink
          relPath={`/${locale}${WORKER_PROFILE_DOOR_HREF}`}
          className="inline-flex min-h-11 items-center justify-center rounded-full bg-brand-blue px-5 py-2.5 text-sm font-semibold text-text-on-brand hover:opacity-90"
        >
          {t("ctaProfile")}
        </AuthCtaLink>
        <Link
          href="/labour-market"
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-border-subtle px-5 py-2.5 text-sm font-semibold text-text-primary hover:bg-surface-1"
        >
          {t("ctaReadiness")}
        </Link>
        <Link
          href="/for-workers"
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-border-subtle px-5 py-2.5 text-sm font-semibold text-text-primary hover:bg-surface-1"
        >
          {t("ctaTrades")}
        </Link>
      </div>

      <p className="mt-8 text-xs leading-relaxed text-text-muted">
        {t("disclaimer")}
      </p>

      {/* The guides in other languages: a reader who lands on /de still finds the Turkish
          ones, folded under the languages' own names and in the HTML either way. Links carry
          the guide's own UI locale (a Turkish guide lives under /en) and declare their
          language with `hreflang`, so the crossing is a declared choice, not a leak. */}
      <details className="group mt-10 border-t border-border-subtle" data-testid="guides-other-languages">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-3 text-sm font-semibold text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue [&::-webkit-details-marker]:hidden">
          <span>
            {otherLanguages.map((language, i) => (
              <span key={language} lang={language}>
                {i > 0 ? " · " : ""}
                {languageOwnName(language)}
              </span>
            ))}
          </span>
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 text-text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        {otherLanguages.map((language) => (
          <GuideList key={language} language={language} />
        ))}
      </details>
    </div>
  );
}
