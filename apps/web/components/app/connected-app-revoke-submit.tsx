"use client";

import { useFormStatus } from "react-dom";

export function ConfirmSubmit({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <>
      <button
        type="submit"
        disabled={pending}
        aria-busy={pending}
        className="min-h-11 rounded-md bg-state-danger px-4 py-2 text-sm font-medium text-text-on-danger hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        data-testid="connected-app-confirm-yes"
      >
        {pending ? pendingLabel : label}
      </button>
      {pending && (
        <span role="status" className="sr-only">
          {pendingLabel}
        </span>
      )}
    </>
  );
}
