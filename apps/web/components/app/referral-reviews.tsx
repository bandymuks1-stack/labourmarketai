import "server-only";

import { ReferralContextReview } from "@/components/app/referral-context-review";
import { findExternalReferralSource } from "@/lib/invitations/external-sources";
import { readMyReferralContext } from "@/lib/invitations/my-referral-context";
import { loadReferralReviewLabels } from "@/lib/invitations/referral-review-labels";

/**
 * WHAT A PARTNER DECLARED ABOUT ME, on my own profile (Nonstop referral P2).
 *
 * The review used to live only on `/invite/<token>`, a page the person sees
 * once. Here it is reachable at every sign-in, without the link, for every
 * accepted partner referral that still has a line to decide. Renders nothing
 * when there is nothing to decide, or when the read fails (the profile below
 * is never blocked by it).
 */
export async function ReferralReviews() {
  const read = await readMyReferralContext();
  if (read.status !== "ok") return null;
  const open = read.items.filter((r) => r.state === "accepted" && r.undecided > 0);
  if (open.length === 0) return null;
  const labels = await loadReferralReviewLabels();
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
          labels={labels}
        />
      ))}
    </div>
  );
}
