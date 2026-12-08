import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { buildPageMetadataFor } from "@/lib/seo/metadata";
import { WorkLifecycleSection } from "@/components/marketing/work-lifecycle-section";
import { BenefitCards } from "@/components/marketing/benefit-cards";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadataFor("workers", locale, "/for-workers");
}
import { PageHero } from "@/components/marketing/page-hero";
import { AudienceFacts, type AudienceFactsCopy } from "@/components/marketing/audience-facts";
import { WORKER_PROFILE_DOOR_NEXT } from "@/lib/marketing/worker-profile-door";

export default async function ForWorkersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("pages.workers");
  const benefits = t.raw("benefits") as { title: string; body: string }[];

  return (
    <>
      <PageHero
        eyebrow={t("eyebrow")}
        title={t("title")}
        accent={t("titleAccent")}
        subcopy={t("subcopy")}
        ctaKind="signup"
        ctaNext={WORKER_PROFILE_DOOR_NEXT}
        ctaLabel={t("cta")}
        ctaSource="workers_hero"
      />
      <WorkLifecycleSection audience="workers" />
      <BenefitCards items={benefits} />
      <AudienceFacts copy={t.raw("facts") as AudienceFactsCopy} />
    </>
  );
}
