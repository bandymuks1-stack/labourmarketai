import "server-only";

import {
  addressedReferralImpliesWorker,
  invitationImpliesWorkerContext,
  invitationJoinsExistingOrganization,
  inviteTokenFromNextPath,
  nextIsAfterRenewal,
  nextNamesInviteLink,
  pickAddressedJoinPlatform,
  tokenInvitationLapsed,
} from "@/lib/invitations/model";
import { acceptInvitationAction, acceptInvitationByIdAction } from "@/lib/invitations/actions";
import { listInvitationsForMe } from "@/lib/invitations/network";
import { readMyInvitationRecord } from "@/lib/invitations/my-decision";
import { readPublicInvitationPreview } from "@/lib/invitations/public-preview";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { createClient } from "@/lib/supabase/server";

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
  /** The partner source (token preview or my list); null for a person's invite. */
  readonly externalSourceSlug: string | null;
  /** When the ADDRESSED invitation was created (my list only; null with a token). */
  readonly invitationCreatedAt: string | null;
  /** The ADDRESSED invitation's date (my list only; null otherwise). Past it,
   *  the row is on my list only because it is revivable (review round 5). */
  readonly invitationExpiresAt?: string | null;
  /** A LAPSED LINK's own token, set only when the database found the caller
   *  registered for that link's invitation in time (review round 7). Its
   *  acceptance goes through the TOKEN door, which re-reads the token hash
   *  under the row lock: a renewal that replaced the token in between makes
   *  the old link answer not_found instead of accepting the renewed row. */
  readonly lapsedLinkToken?: string | null;
  readonly workerImplied: boolean;
};

export async function resolveInvitedWorkerContext(
  nextPath: string | null,
): Promise<InvitedWorkerContext> {
  const inviteToken = inviteTokenFromNextPath(nextPath);
  if (inviteToken) {
    const [preview, record] = await Promise.all([
      readPublicInvitationPreview(inviteToken, { emitOpened: false }),
      readMyInvitationRecord(inviteToken),
    ]);
    const myDecision = record?.decision ?? null;
    // A LINK THE PERSON DECLINED (review round 16): their answer stands.
    // Nothing is resolved from it - no role is settled by it and nothing is
    // accepted in its name, live or revived.
    if (myDecision === "declined") return NO_INVITATION;
    // A LAPSED LINK (2026-12-04): the token door would only mark it expired.
    // ONLY THAT invitation may still be accepted, by id, when it is one the
    // person registered for in time (invitation_registered_in_time_v1).
    // Another invitation is never substituted for an explicit link; otherwise
    // nothing is accepted and the link's own page shows it expired.
    // A link the caller ALREADY ACCEPTED is not lapsed for them (a multi-use
    // organization link accepted before its date): it keeps its token
    // context below, so the person still joins as the worker they are and is
    // never offered a second organization of their own.
    if (myDecision !== "accepted" && preview.kind === "ok" && tokenInvitationLapsed(preview.preview)) {
      return resolveLapsedTokenInvitation(inviteToken, record?.invitationId ?? null, preview.preview);
    }
    return {
      inviteToken,
      addressedInvitationId: null,
      invitationExpiresAt: null,
      invitationType: preview.kind === "ok" ? preview.preview.invitationType : null,
      externalSourceSlug: preview.kind === "ok" ? preview.preview.externalSourceSlug : null,
      invitationCreatedAt: null,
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
  // A LINK WHOSE TOKEN CANNOT BE READ (review round 5): a sign-in or onboarding
  // that came from a specific link never falls back to "the invitation
  // addressed to me" - nothing is resolved instead.
  if (nextNamesInviteLink(nextPath)) return NO_INVITATION;
  // THE RENEWAL RESULT PAGE's sign-in (review round 14) carries no invitation
  // identity: nothing is resolved, so nothing is accepted in its place.
  if (nextIsAfterRenewal(nextPath)) return NO_INVITATION;
  return resolveAddressedInvitation();
}

const NO_INVITATION: InvitedWorkerContext = {
  inviteToken: null,
  addressedInvitationId: null,
  invitationType: null,
  externalSourceSlug: null,
  invitationCreatedAt: null,
  invitationExpiresAt: null,
  workerImplied: false,
};

type AddressedItem = Parameters<typeof addressedReferralImpliesWorker>[0] & {
  readonly id: string;
  readonly invitationType: string;
  readonly externalSourceSlug?: string | null;
  readonly createdAt?: string | null;
  readonly expiresAt?: string | null;
};

function addressedContext(addressed: AddressedItem | null): InvitedWorkerContext {
  return {
    inviteToken: null,
    addressedInvitationId: addressed?.id ?? null,
    invitationType: addressed?.invitationType ?? null,
    externalSourceSlug: addressed?.externalSourceSlug ?? null,
    invitationCreatedAt: addressed?.createdAt ?? null,
    invitationExpiresAt: addressed?.expiresAt ?? null,
    workerImplied: addressed ? addressedReferralImpliesWorker(addressed) : false,
  };
}

/** The caller's own pending invitation for their VERIFIED e-mail, without a
 *  token (`pickAddressedJoinPlatform`). */
async function resolveAddressedInvitation(): Promise<InvitedWorkerContext> {
  const mine = await listInvitationsForMe();
  return addressedContext(mine.status === "ok" ? pickAddressedJoinPlatform(mine.items) : null);
}

/** A lapsed link: the link's OWN invitation (its id, read from the signed-in
 *  preview, which carries it only for the link's addressee), when the
 *  database says the caller registered for it in time — asked for THAT id
 *  directly (`invitation_registered_in_time_v1`), never searched for in a
 *  capped list. Else no invitation at all. */
async function resolveLapsedTokenInvitation(
  token: string,
  ownId: string | null,
  preview: { readonly invitationType: string; readonly externalSourceSlug: string | null },
): Promise<InvitedWorkerContext> {
  if (ownId && (await invitationRegisteredInTime(ownId))) {
    return {
      ...addressedContext({
        id: ownId,
        invitationType: preview.invitationType,
        externalSourceSlug: preview.externalSourceSlug,
        createdAt: null,
      }),
      // Accepted BY THIS TOKEN, never by the id read from the preview (review
      // round 7): see `lapsedLinkToken`.
      lapsedLinkToken: token,
    };
  }
  return {
    inviteToken: null,
    addressedInvitationId: null,
    invitationType: preview.invitationType,
    externalSourceSlug: preview.externalSourceSlug,
    invitationCreatedAt: null,
    invitationExpiresAt: null,
    workerImplied: false,
  };
}

/** A SIGN-IN FROM A LINK (review round 13): the same decision as
 *  resolveInvitedWorkerContext makes for a lapsed link, read through the
 *  signed-in preview only (get_invitation_preview_v2, which writes nothing).
 *  The public preview counts an open (open_count) and a sign-in is not one.
 *  Its fields are set only for the link's own addressee, as the id is; a live
 *  link, an accepted one or an unreadable one resolves nothing here (its page
 *  has the button). */
async function resolveLapsedLinkAtSignIn(token: string): Promise<InvitedWorkerContext> {
  const record = await readMyInvitationRecord(token);
  if (!record?.invitationId || record.decision === "accepted" || !record.status || !record.invitationType) {
    return NO_INVITATION;
  }
  if (!tokenInvitationLapsed({ status: record.status, expiresAt: record.expiresAt ?? null })) {
    return NO_INVITATION;
  }
  return resolveLapsedTokenInvitation(token, record.invitationId, {
    invitationType: record.invitationType,
    externalSourceSlug: record.externalSourceSlug ?? null,
  });
}

/** The database's rule for ONE invitation and the signed-in caller (migration
 *  20261204070000). False on any failure: an unread answer revives nothing. */
export async function invitationRegisteredInTime(invitationId: string): Promise<boolean> {
  try {
    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC not in the generated types yet
    const { data, error } = await (supabase as any).rpc("invitation_registered_in_time_v1", {
      p_invitation_id: invitationId,
    });
    return !error && data === true;
  } catch {
    return false;
  }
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
 *     the password form). Deliberately narrow (review M1, 2026-12-01): ONLY a
 *     PARTNER referral (`externalSourceSlug` set) of type `join_platform`,
 *     ADDRESSED to the person's verified address (found through my list, never
 *     through a token: a shareable multi-use link has no addressee), and
 *     created BEFORE the account — a referral of somebody who registered on
 *     their own long before is not silently accepted. A person-to-person
 *     invite, a campaign link and every organization / team / project kind
 *     stay on their own page.
 *
 * Nothing found → `none`. Anything but accepted / already_accepted /
 * same_partner_already_accepted is a
 * failure: it is recorded as `invitation_accept_failed` (pilot_events,
 * result = error, error_code = the database's own outcome) and the next
 * sign-in retries it. Never throws — the person's onboarding or sign-in goes
 * on whatever happens here.
 */
export type InvitedAcceptance =
  | { readonly kind: "none" }
  | { readonly kind: "accepted"; readonly outcome: AcceptedOutcome }
  | { readonly kind: "failed"; readonly reason: string };

export type InvitedAcceptanceSurface = "onboarding" | "login";

/** `same_partner_already_accepted` (review round 6): the person already
 *  accepted ANOTHER referral from the same partner; this one is left as it
 *  is. Their referral is in place, so it is a success, never a failure to
 *  record and retry at every sign-in. */
type AcceptedOutcome = "accepted" | "already_accepted" | "same_partner_already_accepted";
const ACCEPTED_OUTCOMES: ReadonlySet<string> = new Set<AcceptedOutcome>([
  "accepted",
  "already_accepted",
  "same_partner_already_accepted",
]);

/** Reason codes are the database's bounded outcomes; anything else is cut to
 *  a safe identifier so a stray message can never reach the event row. */
function reasonCode(value: string): string {
  const v = value.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").slice(0, 64);
  return v.length > 0 ? v : "unknown";
}

/** May a SIGN-IN accept this invitation (review M1)? Pure; see above.
 *  `ownLapsedLink`: the invitation is a LAPSED partner referral the database
 *  already found registered in time (`invitation_registered_in_time_v1`:
 *  account and proof of the address before its date) - the sign-in link's own,
 *  or the revivable row on my list (review round 5). The database rule then
 *  decides, not the account-age comparison below (an account older than the
 *  referral may still have registered for it in time). */
export function signInMayAccept(
  invited: InvitedWorkerContext,
  accountCreatedAt: string | null | undefined,
  opts: { readonly ownLapsedLink?: boolean } = {},
): boolean {
  if (invited.inviteToken !== null || !invited.addressedInvitationId) return false;
  if (invited.invitationType !== "join_platform") return false;
  if (!invited.externalSourceSlug) return false;
  if (opts.ownLapsedLink === true) return true;
  const invitedAt = Date.parse(invited.invitationCreatedAt ?? "");
  const accountAt = Date.parse(accountCreatedAt ?? "");
  if (!Number.isFinite(invitedAt) || !Number.isFinite(accountAt)) return false;
  return accountAt > invitedAt;
}

export async function acceptInvitedInvitation(
  invited: InvitedWorkerContext,
  opts: {
    readonly locale: string;
    readonly surface: InvitedAcceptanceSurface;
    /** `login` only: the account's creation time (auth.users.created_at). */
    readonly accountCreatedAt?: string | null;
    /** `login` only: the sign-in link's own lapsed referral (signInMayAccept). */
    readonly ownLapsedLink?: boolean;
  },
): Promise<InvitedAcceptance> {
  // A lapsed link registered in time is accepted through its own TOKEN door
  // too (review round 7): accept_invitation_v2 locks the row and re-checks the
  // token hash, so a token rotated since the preview accepts nothing.
  const doorToken = invited.inviteToken ?? invited.lapsedLinkToken ?? null;
  const byToken = doorToken !== null;
  if (!byToken && !invited.addressedInvitationId) return { kind: "none" };
  if (
    opts.surface === "login" &&
    !signInMayAccept(invited, opts.accountCreatedAt, { ownLapsedLink: opts.ownLapsedLink === true })
  ) {
    return { kind: "none" };
  }
  let result: InvitedAcceptance;
  try {
    const res = byToken
      ? await acceptInvitationAction({
          token: doorToken as string,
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
      result = { kind: "accepted", outcome: res.outcome as AcceptedOutcome };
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
 * onboarding). Never through the token in `?next=` (that page keeps its own
 * accept button): only the one partner `join_platform` invitation addressed
 * to the verified address and created before the account (`signInMayAccept`).
 *
 * A SIGN-IN FROM A SPECIFIC LINK (`nextPath` names an invitation link; review
 * round 3, 2026-12-04): only THAT link's invitation is ever considered. A live
 * link is answered on its own page (nothing is accepted here); a lapsed one
 * is accepted only when it is the caller's own partner referral the database
 * finds registered in time (`resolveInvitedWorkerContext` asks for that id
 * only). Another invitation addressed to the person is never accepted in its
 * place - before, the retry ignored the link and could accept referral B for
 * a person who signed in from expired referral A.
 * Never throws.
 */
export async function retryInvitedAcceptanceAtSignIn(
  locale: string,
  accountCreatedAt: string | null | undefined,
  nextPath: string | null = null,
): Promise<InvitedAcceptance> {
  try {
    // A sign-in from the renewal result page (review round 14) accepts
    // nothing: that page carries no invitation identity, and the generic
    // retry below could otherwise accept another lapsed referral.
    if (nextIsAfterRenewal(nextPath)) return { kind: "none" };
    if (nextNamesInviteLink(nextPath)) {
      const linkToken = inviteTokenFromNextPath(nextPath);
      if (!linkToken) return { kind: "none" };
      // The signed-in read only (review round 13): a sign-in is not an open of
      // the link, so the counting public preview is not called here.
      const invited = await resolveLapsedLinkAtSignIn(linkToken);
      // Set only for the link's OWN lapsed, registered-in-time referral.
      if (invited.inviteToken !== null || !invited.addressedInvitationId) return { kind: "none" };
      return await acceptInvitedInvitation(invited, {
        locale,
        surface: "login",
        accountCreatedAt,
        ownLapsedLink: true,
      });
    }
    const invited = await resolveInvitedWorkerContext(null);
    // A REVIVABLE ROW ON MY LIST (past its date, listed only through the
    // database rule; review round 5): the database decides for THAT id
    // (invitation_registered_in_time_v1), never the client-side account-age
    // rule. A live row keeps the account-age rule (review M1).
    const lapsedAt = Date.parse(invited.invitationExpiresAt ?? "");
    const lapsed = Number.isFinite(lapsedAt) && lapsedAt <= Date.now();
    const registeredInTime =
      lapsed && invited.addressedInvitationId !== null
        ? await invitationRegisteredInTime(invited.addressedInvitationId)
        : false;
    if (lapsed && !registeredInTime) return { kind: "none" };
    return await acceptInvitedInvitation(invited, {
      locale,
      surface: "login",
      accountCreatedAt,
      ownLapsedLink: registeredInTime,
    });
  } catch {
    return { kind: "none" };
  }
}
