import { getTranslations, setRequestLocale } from "next-intl/server";
import type { Metadata } from "next";
import { LegalDocument } from "@/components/marketing/legal-document";
import { PAID_SERVICES_TERMS, PAID_TERMS_ANCHOR } from "@/lib/billing/paid-terms-core";
import { readPublishedPaidTerms } from "@/lib/legal/paid-terms";
import { buildPageMetadata } from "@/lib/seo/metadata";

/**
 * Public Terms of Service — core contractual truth (legal-entity truth v1).
 *
 * Renders the mandatory, entity-accurate core (contracting party = UAB
 * „Nonstop Group“; Lithuanian law with mandatory-rights carve-outs; IP owner
 * = Labour Market AI Sp. z o.o. as licensor only; no employment guarantee)
 * from `legal.terms.sections`, followed by the contact line. Guarded by
 * legal-entity-truth.test.ts. The Paid Services Terms follow on the same page
 * once approved (OI-192); while they are a draft nothing of them shows.
 */
/**
 * The Paid Services Terms exist in Lithuanian and English only. A reader of
 * another language gets the English text; one line in their own language says
 * so, so the switch of language under the same heading is not a surprise.
 */
const PAID_TERMS_LANGUAGE_NOTE: Record<string, string> = {
  en: "The Paid Services Terms are published in Lithuanian and English. The English text follows.",
  lt: "Mokamų paslaugų sąlygos skelbiamos lietuvių ir anglų kalbomis. Toliau pateikiamas tekstas anglų kalba.",
  ru: "Условия платных услуг опубликованы на литовском и английском языках. Ниже приведён текст на английском языке.",
  nl: "De voorwaarden voor betaalde diensten zijn gepubliceerd in het Litouws en het Engels. Hieronder volgt de Engelse tekst.",
  de: "Die Bedingungen für kostenpflichtige Leistungen sind auf Litauisch und Englisch veröffentlicht. Es folgt der englische Text.",
  pl: "Warunki usług płatnych są opublikowane w języku litewskim i angielskim. Poniżej znajduje się tekst w języku angielskim.",
  sv: "Villkoren för betaltjänster publiceras på litauiska och engelska. Den engelska texten följer nedan.",
  da: "Vilkårene for betalte tjenester offentliggøres på litauisk og engelsk. Den engelske tekst følger nedenfor.",
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "legal" });
  return buildPageMetadata({
    locale,
    path: "/legal/terms",
    title: t("terms.title"),
    // Own copy (the contracting-party line), not the inherited homepage
    // description that every legal page duplicated (SEO gap, 2026-09-20).
    description: t("terms.metaDescription"),
  });
}

export default async function LegalPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("legal");
  const paidTerms = readPublishedPaidTerms(locale);

  const sections = ["0", "1", "2"].map((i) => ({
    heading: t(`terms.sections.${i}.heading`),
    items: [0, 1, 2]
      .map((j) =>
        t.has(`terms.sections.${i}.items.${j}` as never)
          ? t(`terms.sections.${i}.items.${j}` as never)
          : null,
      )
      .filter((x): x is string => x !== null),
  }));

  return (
    <article className="mx-auto max-w-3xl px-6 py-16 sm:px-12" data-testid="legal-terms">
      <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary break-words hyphens-auto sm:text-4xl">
        {t("terms.title")}
      </h1>

      <div className="mt-8 flex flex-col gap-8">
        {sections.map((s) => (
          <section key={s.heading}>
            <h2 className="font-display text-xl font-semibold text-text-primary">
              {s.heading}
            </h2>
            <ul className="mt-3 flex flex-col gap-2">
              {s.items.map((item) => (
                <li
                  key={item.slice(0, 40)}
                  className="text-sm leading-relaxed text-text-secondary"
                >
                  {item}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <div className="mt-10 border-t border-ink-600/60 pt-6 text-sm leading-relaxed text-text-secondary">
        <p className="text-text-muted">{t("preparing.contact")}</p>
      </div>

      {paidTerms ? (
        <section
          id={PAID_TERMS_ANCHOR}
          lang={paidTerms.lang}
          className="mt-16 scroll-mt-24 border-t border-ink-600/60 pt-10"
          data-testid="legal-paid-terms"
          data-terms-version={PAID_SERVICES_TERMS.version}
        >
          {paidTerms.lang !== locale && PAID_TERMS_LANGUAGE_NOTE[locale] ? (
            <p
              lang={locale}
              className="mb-6 text-sm text-text-muted"
              data-testid="legal-paid-terms-language-note"
            >
              {PAID_TERMS_LANGUAGE_NOTE[locale]}
            </p>
          ) : null}
          <LegalDocument markdown={paidTerms.markdown} />
        </section>
      ) : null}
    </article>
  );
}
