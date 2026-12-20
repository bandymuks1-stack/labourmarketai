import { Link } from "@/lib/i18n/navigation";
import { Button } from "@/components/ui/Button";
import { turnOnPersonProfileAction } from "@/lib/profile/person-identity-actions";

import type { NonWorkerIdentityNotice as Notice } from "@/lib/profile/non-worker-identity";

/**
 * W7-S5b — THE one honest state the person profile renders when the signed-in
 * account has no person (worker) identity.
 *
 * Follows the `EmployerContextNotice` precedent (W8 slice 1): the person must
 * be told WHICH identity they are viewing with, WHY the person sections are
 * absent, WHERE the organisation's information lives, and WHAT would change
 * it — otherwise 13 silently missing blocks read as breakage. The reason is
 * exposed as a machine-readable `data-reason`; the person sees localized
 * sentences, never an internal state name.
 *
 * Presentational only: callers pass already-localized strings. This component
 * explains an absence — it must never fabricate worker data, render worker
 * sections, or imply a person identity exists.
 */
export function NonWorkerIdentityNotice({
  reason,
  presentation,
  labels,
}: {
  reason: Extract<Notice, { kind: "visible" }>["reason"];
  presentation: Extract<Notice, { kind: "visible" }>["presentation"];
  labels: {
    title: string;
    /** Only the failed-read presentation carries a body. */
    body: string | null;
    companyProfileLink: string;
    /** The one action that ends this state: adds the person identity. */
    turnOnPersonProfile: string;
  };
}) {
  return (
    <section
      data-testid="profile-identity-context-notice"
      data-reason={reason}
      data-presentation={presentation}
      className="flex flex-col gap-2 rounded-lg border border-brand-blue/30 bg-brand-blue/5 px-4 py-3"
    >
      <p className="text-sm font-semibold text-text-primary">{labels.title}</p>
      {labels.body ? (
        <p className="text-xs leading-relaxed text-text-secondary">{labels.body}</p>
      ) : null}
      {/* The state's own way out, named by what it does — instead of a hint
          pointing at a role switcher elsewhere (owner rule 2026-12-20). */}
      <form action={turnOnPersonProfileAction}>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          className="min-h-11 w-fit"
          data-testid="profile-identity-turn-on-person"
        >
          {labels.turnOnPersonProfile}
        </Button>
      </form>
      {/* The company pointer renders only when an organisation identity
          actually exists — a link to a company profile the account does not
          have would be a dead control. */}
      {reason === "organization-only" ? (
        <p className="text-xs leading-relaxed text-text-secondary">
          <Link
            href={"/dashboard/company" as "/dashboard"}
            className="inline-flex min-h-11 items-center font-medium text-brand-blue underline-offset-2 hover:underline"
            data-testid="profile-identity-company-link"
          >
            {labels.companyProfileLink} →
          </Link>
        </p>
      ) : null}
    </section>
  );
}
