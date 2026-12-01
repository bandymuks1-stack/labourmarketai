import {
  ReferralContextReview,
  type ReferralReviewLabels,
} from "@/components/app/referral-context-review";
import { findExternalReferralSource } from "@/lib/invitations/external-sources";
import type { MyReferralContext } from "@/lib/invitations/my-referral-context";

/**
 * WHAT A PARTNER DECLARED ABOUT ME, on my own profile (Nonstop referral P2).
 *
 * The review used to live only on `/invite/<token>`, a page the person sees
 * once. Here it is reachable at every sign-in, without the link, for every
 * accepted partner referral with a line that still needs the person. The page
 * reads the data in its own parallel stage and passes it in (no Suspense on
 * the profile, #1011). Renders nothing when nothing waits.
 */
export function ReferralReviews({
  items,
  labels,
}: {
  items: readonly MyReferralContext[];
  labels: ReferralReviewLabels;
}) {
  const open = items.filter((r) => r.state === "accepted" && r.undecided > 0);
  if (open.length === 0) return null;
  return (
    <div id="referral-review" className="flex scroll-mt-20 flex-col gap-4" data-testid="profile-referral-review">
      {open.map((r) => (
        <ReferralContextReview
          key={r.invitationId}
          invitationId={r.invitationId}
          sourceName={findExternalReferralSource(r.sourceSlug)?.displayName ?? r.sourceSlug}
          items={r.items}
          freeText={r.freeText}
          initialReviews={r.settled}
          acceptTrades={r.acceptTrades}
          labels={labels}
        />
      ))}
    </div>
  );
}
