import "server-only";

import { getTranslations } from "next-intl/server";

import type { WorkspaceNoticeLabels } from "@/components/app/organization/workspace-changed-notice";

/** The words of `WorkspaceChangedNotice`, from the existing catalog keys. */
export async function workspaceNoticeLabels(): Promise<WorkspaceNoticeLabels> {
  const [review, open] = await Promise.all([
    getTranslations("companyModel.today"),
    getTranslations("companyWorkHistory.business.workspace"),
  ]);
  return {
    changed: review("workspaceChanged"),
    unavailable: review("workspaceUnavailable"),
    open: review("openWorkspace"),
    opening: open("opening"),
    error: open("error"),
  };
}
