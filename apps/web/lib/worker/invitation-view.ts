import "server-only";

import { getTranslations } from "next-intl/server";
import type { WorkerInvitationsLabels } from "@/components/app/worker-invitations";
import type { PendingWorkerInvitation } from "./invitations";

/** The copy the canonical accept control needs, resolved ONLY when there is
 *  something to accept — an empty list costs no translation lookup and sends
 *  no labels over the wire. */
export async function resolveWorkerInvitations(
  locale: string,
  rows: readonly PendingWorkerInvitation[],
): Promise<{ rows: readonly PendingWorkerInvitation[]; labels: WorkerInvitationsLabels } | null> {
  if (rows.length === 0) return null;
  const t = await getTranslations({ locale, namespace: "workerInvitations" });
  return {
    rows,
    labels: {
      title: t("title"),
      body: t("body"),
      companyLabel: t("companyLabel"),
      agencyLabel: t("agencyLabel"),
      accept: t("accept"),
      accepting: t("accepting"),
      noteLabel: t("noteLabel"),
      outcomeLinked: t("outcomeLinked"),
      outcomeAlreadyLinked: t("outcomeAlreadyLinked"),
      outcomeNoInvitation: t("outcomeNoInvitation"),
      outcomeEmailUnverified: t("outcomeEmailUnverified"),
      outcomeNoWorker: t("outcomeNoWorker"),
      outcomeError: t("outcomeError"),
      outcomeNeedsMigration: t("outcomeNeedsMigration"),
    },
  };
}
