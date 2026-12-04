import type { ReactNode } from "react";

import { Notice } from "@/components/ui/Notice";
import { OpenWorkspaceButton } from "@/components/app/organization/open-workspace-button";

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
};

/**
 * THE ONE "THIS WAS OPENED FOR ANOTHER WORKSPACE" NOTICE (owner 2026-12-04).
 *
 * A link, notice or e-mail named an organization (`?org=`, lib/navigation/
 * workspace-href.ts) that is not the active workspace. `changed`: it is
 * another of the person's organizations — say so and offer the existing,
 * membership-checked switch (`OpenWorkspaceButton`); the page then reads that
 * workspace. `unavailable`: it is not one of their workspaces. Never switched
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
  readonly state: "changed" | "unavailable";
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
