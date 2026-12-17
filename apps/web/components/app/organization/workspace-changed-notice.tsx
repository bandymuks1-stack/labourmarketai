import type { ReactNode } from "react";

import { Notice } from "@/components/ui/Notice";
import { OpenWorkspaceButton } from "@/components/app/organization/open-workspace-button";
import { HomeRetry } from "@/components/app/home/home-retry";

/** The resolved words of the notice (`workspaceNoticeLabels()` on the server). */
export type WorkspaceNoticeLabels = {
  /** companyModel.today.workspaceChanged */
  readonly changed: string;
  /** companyModel.today.workspaceUnavailable */
  readonly unavailable: string;
  /** companyModel.today.openWorkspace */
  readonly open: string;
  /** companyWorkHistory.business.workspace.opening */
  readonly opening: string;
  /** companyWorkHistory.business.workspace.error */
  readonly error: string;
  /** common.backHome — the way out of a link naming an unavailable workspace. */
  readonly home: string;
  /** accountBilling.refresh.tryLater — the membership check itself failed. */
  readonly readFailed: string;
  /** homeRegions.retry / retrying — re-runs the server reads. */
  readonly retry: string;
  readonly retrying: string;
};

/**
 * THE ONE "THIS WAS OPENED FOR ANOTHER WORKSPACE" NOTICE (owner 2026-12-04).
 *
 * A link, notice or e-mail named an organization (`?org=`, lib/navigation/
 * workspace-href.ts) that is not the active workspace. `changed`: it is
 * another of the person's organizations — say so and offer the existing,
 * membership-checked switch (`OpenWorkspaceButton`); the page then reads that
 * workspace. `unavailable`: it is not one of their workspaces. `read-failed`:
 * the membership list could not be read in full, so whether it is theirs is
 * unknown — try again, never "unavailable" (decision 0022). Never switched
 * automatically: opening a link must not change state.
 *
 * Rendered by the server-side destination gate (`workspaceLinkGate`) and by the pages
 * that answer the param themselves (people, review inbox, quick review,
 * account plan, documents) — one copy of the words and the action.
 */
export function WorkspaceChangedNotice({
  state,
  organizationId,
  labels,
  title,
  openLabel,
  testId,
  unavailableDestination,
}: {
  readonly state: "changed" | "unavailable" | "read-failed";
  readonly organizationId?: string;
  readonly labels: WorkspaceNoticeLabels;
  readonly title?: ReactNode;
  /** A named "Open <organization>" label, when the page has the name. */
  readonly openLabel?: string;
  readonly testId?: string;
  readonly unavailableDestination?: { readonly href: string; readonly label: string };
}) {
  if (state === "changed" && organizationId) {
    return (
      <Notice title={title} testId={testId ?? "workspace-link-changed"}
        action={<OpenWorkspaceButton organizationId={organizationId} label={openLabel ?? labels.open}
          pendingLabel={labels.opening} errorLabel={labels.error} />}>
        {labels.changed}
      </Notice>
    );
  }
  if (state === "read-failed") {
    return (
      <Notice title={title} tone="warning" testId={testId ?? "workspace-link-read-failed"}
        action={<HomeRetry label={labels.retry} pendingLabel={labels.retrying} testid="workspace-link-retry" />}>
        {labels.readFailed}
      </Notice>
    );
  }
  if (unavailableDestination) {
    return (
      <Notice title={title} testId={testId ?? "workspace-link-unavailable"}
        destination={{ href: unavailableDestination.href, label: unavailableDestination.label }}>
        {labels.unavailable}
      </Notice>
    );
  }
  return <Notice title={title} testId={testId ?? "workspace-link-unavailable"}>{labels.unavailable}</Notice>;
}
