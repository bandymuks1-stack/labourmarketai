import "server-only";

import { getTranslations } from "next-intl/server";

import type { WorkspaceNoticeLabels } from "@/components/app/organization/workspace-changed-notice";

/** The words of `WorkspaceChangedNotice`, from the existing catalog keys. */
export async function workspaceNoticeLabels(): Promise<WorkspaceNoticeLabels> {
  const [review, open, common, billingRead, retry] = await Promise.all([
    getTranslations("companyModel.today"),
    getTranslations("companyWorkHistory.business.workspace"),
    getTranslations("common"),
    getTranslations("accountBilling.refresh"),
    getTranslations("homeRegions"),
  ]);
  return {
    changed: review("workspaceChanged"),
    unavailable: review("workspaceUnavailable"),
    open: review("openWorkspace"),
    opening: open("opening"),
    error: open("error"),
    home: common("backHome"),
    readFailed: billingRead("tryLater"),
    retry: retry("retry"),
    retrying: retry("retrying"),
  };
}
