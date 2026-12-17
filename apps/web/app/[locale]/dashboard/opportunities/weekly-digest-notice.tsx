import { getTranslations } from "next-intl/server";

import { HomeRetry } from "@/components/app/home/home-retry";
import { PageBack } from "@/components/app/premium/page-back";
import { PageTitle } from "@/components/app/premium/page-title";
import { WeeklyIntelligenceSection } from "@/components/app/weekly-intelligence-section";
import { Notice } from "@/components/ui/Notice";
import { getOwnWeeklyJournalDigest, getWeeklyPersonalIntelligence } from "@/lib/worker/weekly-intelligence";

export async function WeeklyDigestNotice({
  locale, recipientProfileId, journalEntityId,
}: { locale: string; recipientProfileId: string; journalEntityId?: string | string[] }) {
  const journalOnly = journalEntityId !== undefined;
  const [historical, live, t, tHome, tReport] = await Promise.all([
    journalOnly ? getOwnWeeklyJournalDigest(recipientProfileId, journalEntityId) : null,
    journalOnly ? null : getWeeklyPersonalIntelligence(true),
    getTranslations("opportunities"),
    getTranslations("homeRegions"),
    getTranslations("reports.worker.activity"),
  ]);
  const result = historical ?? live;
  const intel = result?.kind === "ready" ? result.intelligence : null;
  const journalReceipt = historical?.kind === "ready" ? historical.bounds : undefined;
  const available = intel && (intel.journal.available || (!journalOnly && intel.opportunities.available));
  const missing = historical?.kind === "missing" || (!journalOnly && live?.kind === "no-worker");
  return (
    <div className="flex flex-col gap-4" data-testid="weekly-digest-notice">
      <PageBack href="/dashboard/opportunities" prefetch={false}>{t("world.title")}</PageBack>
      {intel && available ? (
        <WeeklyIntelligenceSection intel={intel} locale={locale} journalReceipt={journalReceipt} pageTitle />
      ) : (
        <>
          <PageTitle>{t("weekly.title")}</PageTitle>
          {missing ? (
            <Notice tone="warning" destination={{ href: "/dashboard/journal", label: tReport("link") }}>
              {t("weekly.journalUnavailable")}
            </Notice>
          ) : (
            <Notice tone="warning" action={<HomeRetry label={tHome("retry")} pendingLabel={tHome("retrying")} testid="weekly-digest-retry" />}>
              {journalOnly ? t("weekly.journalUnavailable") : tHome("waiting.unknown")}
            </Notice>
          )}
        </>
      )}
    </div>
  );
}
