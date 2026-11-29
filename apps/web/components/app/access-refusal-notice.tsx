import { getTranslations } from "next-intl/server";
import { Notice } from "@/components/ui/Notice";
import { HomeRetry } from "@/components/app/home/home-retry";
import { Link } from "@/lib/i18n/navigation";

/** Recovery for a specific record opened from a notice. A missing or inaccessible
 * row gets the same answer, so the link never discloses someone else's record. */
export async function recordRecoveryNotice(kind: "unavailable" | "read-failed" | "not-ready", message?: string) {
  if (kind === "read-failed") {
    const retry = await getTranslations("homeRegions");
    const text = message ?? (await getTranslations("auth.notifications"))("recordReadFailed");
    return <Notice tone="warning" className="relative" action={
      <HomeRetry label={retry("retry")} pendingLabel={retry("retrying")} testid="record-notice-retry" coverNotice />
    }>{text}</Notice>;
  }
  const support = await getTranslations("communication.launcher");
  const text = message ?? (await getTranslations("auth.notifications"))("recordUnavailable");
  return <Notice tone="warning" destination={{ href: "/dashboard/communication?support=access", label: support("openLabel") }}>
    {text}
  </Notice>;
}

/**
 * The one honest line a person gets when a link asked for a space their
 * account does not hold.
 *
 * Until now the refusal carried its reason in the URL (`?notice=…`) and
 * nothing read it: the person was bounced to the canonical home with no
 * explanation at all, which reads as "the link was broken" rather than "that
 * space is not yours yet". Measured 2026-09-22 on the local production build —
 * zero explanatory copy on the destination, for every refused route.
 *
 * Follows the `EmployerContextNotice` / `NonWorkerIdentityNotice` precedent:
 * presentational only, already-localized strings passed in, the machine
 * reason exposed as `data-reason` for tests while the person reads a sentence.
 * The internal token (`needs_company_role`) never reaches the DOM text.
 *
 * It points at `/dashboard/start`, the Activity Setup Hub — the real surface
 * where an identity is added. Not a fabricated control: if that route ever
 * stops being the place roles begin, the link must move with it.
 */
export function AccessRefusalNotice({
  reason,
  labels,
}: {
  /** The refused reason — a machine value, rendered only as an attribute. */
  reason: string;
  /** `setupCta` is null when there is no honest place to send the person —
   *  operator access is granted out of band, so a setup link would be a
   *  control that cannot do what it promises. */
  labels: { body: string; setupCta: string | null };
}) {
  return (
    <div
      data-testid="access-refusal-notice"
      data-reason={reason}
      role="status"
      className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-ink-600/60 bg-ink-800/60 px-3 py-2 text-xs leading-relaxed text-text-secondary sm:px-12"
    >
      {labels.setupCta ? (
        <Link
          href={"/dashboard/start" as "/dashboard"}
          className="flex min-h-11 w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
          data-testid="access-refusal-notice-setup"
        >
          <span>{labels.body}</span>
          <span className="font-medium text-brand-blue underline-offset-2 hover:underline">{labels.setupCta} →</span>
        </Link>
      ) : <span>{labels.body}</span>}
    </div>
  );
}
