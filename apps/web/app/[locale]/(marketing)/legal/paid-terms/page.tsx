import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { LegalDocument } from "@/components/marketing/legal-document";
import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";
import { paidTermsLocales, readPublishedPaidTerms } from "@/lib/legal/paid-terms";
import { buildPageMetadata, localizedUrl } from "@/lib/seo/metadata";

/**
 * Paid Services Terms (OI-192) — deny by default: a 404 until the pinned
 * version is approved and its text is published (lib/legal/paid-terms.ts).
 * Guarded by lib/guards/paid-terms-publication.test.ts.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const terms = readPublishedPaidTerms(locale);
  if (!terms) notFound();
  const t = await getTranslations({ locale, namespace: "legal.paidTerms" });
  const base = buildPageMetadata({
    locale,
    path: PAID_SERVICES_TERMS.path,
    title: t("title"),
    description: t("metaDescription"),
  });
  const languages = Object.fromEntries(
    paidTermsLocales().map((l) => [l, localizedUrl(l, PAID_SERVICES_TERMS.path)]),
  );
  return {
    ...base,
    alternates: { ...base.alternates, languages },
    // A locale without its own text shows the English one: readable, not indexed twice.
    ...(terms.lang === locale ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function PaidTermsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const terms = readPublishedPaidTerms(locale);
  if (!terms) notFound();

  return (
    <article
      lang={terms.lang}
      className="mx-auto max-w-3xl px-6 py-16 sm:px-12"
      data-testid="legal-paid-terms"
      data-terms-version={PAID_SERVICES_TERMS.version}
    >
      <LegalDocument markdown={terms.markdown} />
    </article>
  );
}
