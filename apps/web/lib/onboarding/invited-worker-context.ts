import "server-only";

import {
  addressedReferralImpliesWorker,
  invitationImpliesWorkerContext,
  invitationJoinsExistingOrganization,
  inviteTokenFromNextPath,
  pickAddressedJoinPlatform,
} from "@/lib/invitations/model";
import { isSafeReturnPath } from "@/lib/auth/redirect";
import { acceptInvitationAction, acceptInvitationByIdAction } from "@/lib/invitations/actions";
import { listInvitationsForMe } from "@/lib/invitations/network";
import { readMyInvitationDecision } from "@/lib/invitations/my-decision";
import { readPublicInvitationPreview } from "@/lib/invitations/public-preview";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";

/**
 * WHO THIS INVITED PERSON IS, decided ON THE SERVER from verifiable data only
 * (2026-10-27). The onboarding page uses it to skip the role question; the
 * `completeOnboarding` action uses the SAME function to fix the role, so a
 * hand-crafted form cannot change what the invitation already settled.
 *
 *   - a token in `?next=/invite/<token>`: the invitation preview decides, by
 *     the token-path rule (`invitationImpliesWorkerContext`) or because the
 *     invitation joins an existing organization
 *     (`invitationJoinsExistingOrganization`, owner P0 2026-11-22);
 *   - no token: the caller's own pending invitations for their VERIFIED
 *     e-mail; exactly one `join_platform` (`pickAddressedJoinPlatform`), and a
 *     worker only for a registered partner whose notice is about the person's
 *     own job search (`addressedReferralImpliesWorker`).
 *
 * Anything missing, ambiguous or unreadable → `workerImplied: false`, and the
 * role question is shown.
 */
export type InvitedWorkerContext = {
  readonly inviteToken: string | null;
  readonly addressedInvitationId: string | null;
  /** The invitation's type when it was readable (token preview or my list). */
  readonly invitationType: string | null;
  readonly workerImplied: boolean;
};

export async function resolveInvitedWorkerContext(
  nextPath: string | null,
): Promise<InvitedWorkerContext> {
  const inviteToken = inviteTokenFromNextPath(nextPath);
  if (inviteToken) {
    const [preview, myDecision] = await Promise.all([
      readPublicInvitationPreview(inviteToken, { emitOpened: false }),
      readMyInvitationDecision(inviteToken),
    ]);
    return {
      inviteToken,
      addressedInvitationId: null,
      invitationType: preview.kind === "ok" ? preview.preview.invitationType : null,
      // A person joining an existing organization is not asked to set one up
      // (owner P0 2026-11-22: no duplicate organization by accident).
      workerImplied:
        preview.kind === "ok" &&
        (invitationImpliesWorkerContext({
          invitationType: preview.preview.invitationType,
          externalSourceSlug: preview.preview.externalSourceSlug,
        }) ||
          invitationJoinsExistingOrganization({
            invitationType: preview.preview.invitationType,
            organizationName: preview.preview.organizationName,
            status: preview.preview.status,
            expiresAt: preview.preview.expiresAt,
            myDecision,
          })),
    };
  }
  const mine = await listInvitationsForMe();
  const addressed = mine.status === "ok" ? pickAddressedJoinPlatform(mine.items) : null;
  return {
    inviteToken: null,
    addressedInvitationId: addressed?.id ?? null,
    invitationType: addressed?.invitationType ?? null,
    workerImplied: addressed ? addressedReferralImpliesWorker(addressed) : false,
  };
}

/**
 * ACCEPT THE INVITATION THIS PERSON CAME THROUGH, ON THE SERVER (P1,
 * 2026-11-30). One helper for the two moments that may accept it:
 *
 *   - `onboarding`: `completeOnboarding`, after the role was settled from the
 *     still-pending invitation. A token in `?next=` is accepted through the
 *     token door (`accept_invitation_v2`, proved by possession of the link,
 *     whatever its type — registering through the link IS accepting it, the
 *     frictionless addressed invite of 2026-10-06); without a token, the one
 *     `join_platform` invitation for the VERIFIED address through the by-id
 *     door. The wizard's own token accept may have run first: the database
 *     then answers `already_accepted`, nothing is written twice.
 *   - `login`: the retry on the next sign-in of an ONBOARDED person (auth
 *     callback for Google / LinkedIn / e-mail links / the mailbox proof, and
 *     the password form). Only a `join_platform` invitation is accepted here;
 *     every other kind names an organization, team or project the person
 *     must see on its own page first (`pickAddressedJoinPlatform`'s rule).
 *
 * Nothing found → `none`. Anything but accepted / already_accepted is a
 * failure: it is recorded as `invitation_accept_failed` (pilot_events,
 * result = error, error_code = the database's own outcome) and the next
 * sign-in retries it. Never throws — the person's onboarding or sign-in goes
 * on whatever happens here.
 */
export type InvitedAcceptance =
  | { readonly kind: "none" }
  | { readonly kind: "accepted"; readonly outcome: "accepted" | "already_accepted" }
  | { readonly kind: "failed"; readonly reason: string };

export type InvitedAcceptanceSurface = "onboarding" | "login";

const ACCEPTED_OUTCOMES = new Set(["accepted", "already_accepted"]);

/** Reason codes are the database's bounded outcomes; anything else is cut to
 *  a safe identifier so a stray message can never reach the event row. */
function reasonCode(value: string): string {
  const v = value.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").slice(0, 64);
  return v.length > 0 ? v : "unknown";
}

export async function acceptInvitedInvitation(
  invited: InvitedWorkerContext,
  opts: { readonly locale: string; readonly surface: InvitedAcceptanceSurface },
): Promise<InvitedAcceptance> {
  const byToken = invited.inviteToken !== null;
  if (!byToken && !invited.addressedInvitationId) return { kind: "none" };
  if (opts.surface === "login" && invited.invitationType !== "join_platform") {
    return { kind: "none" };
  }
  let result: InvitedAcceptance;
  try {
    const res = byToken
      ? await acceptInvitationAction({
          token: invited.inviteToken as string,
          locale: opts.locale,
          noticeSurface: opts.surface === "onboarding" ? "onboarding" : "invite_page",
          reviewNotice: null,
        })
      : await acceptInvitationByIdAction({
          invitationId: invited.addressedInvitationId as string,
          locale: opts.locale,
          noticeSurface: opts.surface === "onboarding" ? "onboarding" : "network",
        });
    if (res.status !== "ok") {
      result = { kind: "failed", reason: reasonCode(res.status) };
    } else if (ACCEPTED_OUTCOMES.has(res.outcome)) {
      result = { kind: "accepted", outcome: res.outcome as "accepted" | "already_accepted" };
    } else {
      result = { kind: "failed", reason: reasonCode(res.outcome) };
    }
  } catch {
    result = { kind: "failed", reason: "exception" };
  }
  if (result.kind === "failed") {
    emitServerFunnelEvent(FUNNEL_EVENTS.invitationAcceptFailed, {
      source: "invitations",
      route: opts.surface === "onboarding" ? "/onboarding" : "/auth/login",
      result: "error",
      errorCode: result.reason,
      metadata: {
        surface: opts.surface,
        step: byToken ? "token" : "addressed",
        entity_type: invited.invitationType ?? "unknown",
        success: false,
      },
    });
  }
  return result;
}

/**
 * The retry at the next sign-in of an ONBOARDED person (the callers check
 * onboarding): the invitation in a safe `?next=` or, without one, the one
 * `join_platform` invitation for the verified address. Never throws.
 */
export async function retryInvitedAcceptanceAtSignIn(
  nextPath: string | null | undefined,
  locale: string,
): Promise<InvitedAcceptance> {
  try {
    const invited = await resolveInvitedWorkerContext(
      typeof nextPath === "string" && isSafeReturnPath(nextPath) ? nextPath : null,
    );
    return await acceptInvitedInvitation(invited, { locale, surface: "login" });
  } catch {
    return { kind: "none" };
  }
}
