import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { SiteNav } from "@/components/layouts/site-nav";
import { GoalNavigation } from "@/components/navigation/goal-navigation";
import { NavigationBack } from "@/components/navigation/navigation-back";
import { isPublicIntentId, PUBLIC_INTENT_IDS } from "@/lib/navigation/public-intents";
import { NAVIGATION_CLIENT_MESSAGE_ROOTS, pickMessages } from "@/lib/i18n/client-messages";

type Props = {
  params: Promise<{ locale: string; section: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
export const dynamicParams = false;
export function generateStaticParams() {
  return ["menu", "more", ...PUBLIC_INTENT_IDS].map(section => ({ section }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, section } = await params;
  const t = await getTranslations({ locale });
  const title = isPublicIntentId(section) ? t(`siteNav.intents.${section}.title`)
    : section === "more" ? t("todayScreen.home.stations.title") : t("siteNav.nav.heading");
  return { title, robots: { index: false, follow: true } };
}

export default async function PublicNavigationPage({ params, searchParams }: Props) {
  const { locale, section } = await params;
  setRequestLocale(locale);
  if (!isPublicIntentId(section) && section !== "menu" && section !== "more") notFound();
  const t = await getTranslations();
  const fromWorkerIntake = section === "menu" && (await searchParams).from === "worker-intake";
  return (
    <NextIntlClientProvider messages={pickMessages(await getMessages(), NAVIGATION_CLIENT_MESSAGE_ROOTS)}>
      <main id="main-content" data-navigation-screen={section} className="mx-auto min-h-[100svh] w-full max-w-5xl bg-ink-900 px-4 py-5 text-text-primary sm:px-8 sm:py-8">
        {isPublicIntentId(section) ? <GoalNavigation selectedGoal={section} publicDirectory /> : (
          <div className="grid gap-5">
            <NavigationBack href="/" label={t("auth.onboarding.back")} testId="navigation-back" />
            <h1 className="font-display text-2xl font-bold">{section === "more" ? t("todayScreen.home.stations.title") : t("nav.menuOpen")}</h1>
            <SiteNav directory={section} fromWorkerIntake={fromWorkerIntake} />
          </div>
        )}
      </main>
    </NextIntlClientProvider>
  );
}
