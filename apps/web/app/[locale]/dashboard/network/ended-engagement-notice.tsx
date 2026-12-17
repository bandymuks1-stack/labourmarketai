import { getTranslations } from "next-intl/server";

import { PageBack } from "@/components/app/premium/page-back";
import { PageTitle } from "@/components/app/premium/page-title";
import { EngagementReadback } from "@/components/app/workspace/engagement-readback";
import { recordRecoveryNotice } from "@/components/app/access-refusal-notice";
import { loadEndedEngagementForNotice } from "@/lib/engagements/engagements-result";

export async function EndedEngagementNotice({
  engagementId,
  backLabel,
}: { engagementId?: string; backLabel: string }) {
  const [t, result] = await Promise.all([
    getTranslations("conversation.results"),
    engagementId ? loadEndedEngagementForNotice(engagementId) : null,
  ]);
  const row = result?.kind === "engagements" ? result.rows[0] : undefined;
  let recovery;
  if (!row) {
    if (result?.kind === "blocked") recovery = await recordRecoveryNotice("read-failed", t("engagementsBlocked"));
    else if (result?.kind === "needs-migration") recovery = await recordRecoveryNotice("not-ready", t("engagementsNeedsMigration"));
    else recovery = await recordRecoveryNotice("unavailable");
  }

  return (
    <div className="flex flex-col gap-4" data-testid="network-engagement-notice">
      <header className="flex flex-col gap-2">
        <PageBack href="/dashboard/network" prefetch={false}>{backLabel}</PageBack>
        <PageTitle>{t("engagements.title")}</PageTitle>
      </header>
      {row ? (
        <div className="flex flex-col gap-2 rounded-md border border-ink-600 px-4 py-2"
          data-testid={`engagement-${row.engagementId}`}>
          <EngagementReadback row={row} />
        </div>
      ) : recovery}
    </div>
  );
}
