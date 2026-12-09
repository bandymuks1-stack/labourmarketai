import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { BenefitCards } from "@/components/marketing/benefit-cards";
import { PageHero } from "@/components/marketing/page-hero";
import { INSTITUTION_DOOR_NEXT } from "@/lib/marketing/public-doors";
import { buildPageMetadataFor } from "@/lib/seo/metadata";

/**
 * FOR EDUCATION INSTITUTIONS — the page the institution sign-up door had no
 * "learn more" for (owner P0 2026-11-13).
 *
 * The same structure as the sibling audience pages: hero + benefit cards.
 * Every card states a function that is LIVE_VERIFIED in the function register
 * (rows 11.1, 11.2, 11.5, 11.6, 11.7); nothing that is not built is named
 * (decisions 0032 and 0034: no limits list, no how-to text, one screen). The
 * CTA is the SAME destination as the landing's institution door: organisation
 * setup with the training-provider capability preselected.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadataFor("education", locale, "/for-education");
}

export default async function ForEducationPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("pages.education");
  const benefits = t.raw("benefits") as { title: string; body: string }[];

  return (
    <>
      <PageHero
        eyebrow={t("eyebrow")}
        title={t("title")}
        accent={t("titleAccent")}
        subcopy={t("subcopy")}
        ctaKind="signup"
        ctaLabel={t("cta")}
        ctaSource="education_hero"
        ctaNext={INSTITUTION_DOOR_NEXT}
        ctaAudience="education"
      />
      <BenefitCards items={benefits} />
    </>
  );
}
