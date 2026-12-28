"use client";

import { useState, useTransition } from "react";

/**
 * Billing portal button (commercial safe-prep v1; harvested from draft PR
 * #893). Opens the provider's TEST customer portal so a subscriber can cancel,
 * update the card, or download invoices without contacting support. Rendered
 * ONLY when the server has resolved a real stored billing customer for the
 * signed-in user in a valid Stripe TEST config — never while payments are
 * disabled.
 *
 * The server supplies the translated error and workspace recovery instructions.
 */

/** Provider round-trip budget for opening the portal. */
const PORTAL_TIMEOUT_MS = 15_000;

const PORTAL_CONTROLS = {
  organization: { path: "/api/billing/portal?subject=organization", testId: "billing-organization-portal-open" },
  payer: { path: "/api/billing/portal?subject=payer", testId: "billing-portal-open" },
  profile: { path: "/api/billing/portal?subject=profile", testId: "billing-profile-portal-open" },
} as const;

export function BillingPortalButton({
  labels,
  subject,
}: {
  subject?: "profile" | { organizationId: string };
  labels: { open: string; opening: string; error: string; workspaceChanged?: string };
}) {
  const control = PORTAL_CONTROLS[typeof subject === "object" ? "organization" : subject ?? "payer"];
  const path = typeof subject === "object"
    ? `${control.path}&expectedOrganizationId=${encodeURIComponent(subject.organizationId)}`
    : control.path;
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function open() {
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch(path, {
          method: "POST",
          // Bounded: a hanging request must not leave the button spinning
          // forever on a mobile connection.
          signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS),
        });
        const data = (await res.json()) as {
          ok: boolean;
          url?: string;
          reason?: string;
        };
        if (data.ok && data.url) {
          window.location.href = data.url;
          return;
        }
        setError(data.reason === "workspace_changed" && labels.workspaceChanged ? labels.workspaceChanged : labels.error);
      } catch {
        setError(labels.error);
      }
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={open}
        disabled={pending}
        className="w-fit max-w-full rounded-md border border-brand-blue/50 px-3 py-1.5 text-xs font-medium text-brand-blue hover:bg-brand-blue/10 disabled:opacity-50"
        data-testid={control.testId}
      >
        {pending ? labels.opening : labels.open}
      </button>
      {error ? (
        <span role="alert" className="text-meta text-state-warning">
          {error}
        </span>
      ) : null}
    </div>
  );
}
