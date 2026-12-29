import { ConfirmSubmit } from "@/components/app/connected-app-revoke-submit";
import { revokeConnectedApp } from "@/lib/auth/connected-apps-actions";

// Native disclosure keeps both opening and cancelling local, even before hydration.
// Only the explicit submit button in this server-rendered form can disconnect the app.
export function ConnectedAppRevokeButton({
  clientId,
  name,
  locale,
  labels,
}: {
  clientId: string;
  name: string;
  locale: string;
  labels: {
    disconnect: string;
    confirmTitle: string;
    confirmBody: string;
    confirmYes: string;
    pending: string;
    cancel: string;
  };
}) {
  return (
    <details className="group/app min-w-0 sm:max-w-sm">
      <summary
        className="flex min-h-11 w-fit cursor-pointer list-none items-center rounded-md border border-ink-500 px-3 py-2 text-sm font-medium text-text-primary hover:border-state-danger/60 hover:text-state-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan [&::-webkit-details-marker]:hidden"
        data-testid="connected-app-disconnect"
      >
        <span className="group-open/app:hidden">{labels.disconnect}</span>
        <span className="hidden group-open/app:inline">{labels.cancel}</span>
        <span className="sr-only"> {name}</span>
      </summary>
      <form
        action={revokeConnectedApp}
        className="mt-2 flex min-w-0 flex-col gap-2 rounded-md border border-state-danger/40 bg-state-danger/5 p-3"
        role="group"
        aria-label={labels.confirmTitle}
        data-testid="connected-app-confirm"
      >
        <input type="hidden" name="client_id" value={clientId} />
        <input type="hidden" name="locale" value={locale} />
        <p dir="auto" className="break-words text-sm font-medium text-text-primary [overflow-wrap:anywhere]">{labels.confirmTitle}</p>
        <p className="text-sm leading-relaxed text-text-secondary">{labels.confirmBody}</p>
        <ConfirmSubmit label={labels.confirmYes} pendingLabel={labels.pending} />
      </form>
    </details>
  );
}
