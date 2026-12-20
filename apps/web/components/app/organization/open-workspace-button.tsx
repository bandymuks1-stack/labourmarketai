"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { pillLinkClassName } from "@/components/ui/Button";
import { switchWorkspaceAction } from "@/lib/company/organization-actions";
import { switchReturnTarget } from "@/lib/company/organization-switch";

/**
 * Enter an organization's workspace from a page opened for it by name
 * (`?org=`). The people, projects and planning doors read the ACTIVE
 * workspace; this is the one move that makes them read this organization -
 * through the existing membership-checked switch, never a client claim.
 *
 * `keepAnchor`: the page was opened at a `#fragment` (the brief's door to one
 * group's requests) and must land there once the switched tree renders it.
 *
 * `variant="quiet"`: one of several equal choices on the same surface (the
 * canonical quiet pill), so a list of organizations is not a row of primary
 * actions.
 */
export function OpenWorkspaceButton({
  organizationId,
  label,
  pendingLabel,
  errorLabel,
  keepAnchor = false,
  variant = "primary",
}: {
  readonly organizationId: string;
  readonly label: string;
  readonly pendingLabel: string;
  readonly errorLabel: string;
  readonly keepAnchor?: boolean;
  readonly variant?: "primary" | "quiet";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setFailed(false);
            // The action revalidates the layout and answers with the new tree;
            // a second client refresh here rendered the whole dashboard twice
            // inside one transition (audit 2026-10-21).
            const res = await switchWorkspaceAction(organizationId);
            if (!res.ok) {
              setFailed(true);
              return;
            }
            // Same address with its fragment: a hash-only navigation (no
            // second fetch) that scrolls to the anchor the new tree now holds.
            const target = keepAnchor ? switchReturnTarget(window.location) : null;
            if (target) router.replace(target, { scroll: true });
          })
        }
        className={
          variant === "quiet"
            ? pillLinkClassName
            : "inline-flex min-h-11 items-center rounded-full bg-gradient-cta px-4 text-sm font-semibold text-text-on-brand disabled:opacity-50"
        }
        data-testid="open-workspace-button"
      >
        {pending ? pendingLabel : label}
      </button>
      {failed ? (
        <span role="alert" className="text-meta text-state-danger">
          {errorLabel}
        </span>
      ) : null}
    </span>
  );
}
