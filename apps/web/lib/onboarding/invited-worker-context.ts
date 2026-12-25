import "server-only";

import {
  addressedReferralImpliesWorker,
  focusedInvitationIdFromNext,
  INCOMING_INVITATIONS_LIMIT,
  invitationImpliesWorkerContext,
  invitationJoinsExistingOrganization,
  inviteTokenFromNextPath,
  nextFocusesInvitation,
  nextIsAfterRenewal,
  nextNamesInviteLink,
  pickAddressedJoinPlatform,
  tokenInvitationLapsed,
} from "@/lib/invitations/model";
import { acceptInvitationAction, acceptInvitationByIdAction } from "@/lib/invitations/actions";
import { listInvitationsForMe, readIncomingInvitationById, readSameSourceAnswer } from "@/lib/invitations/network";
import { readMyInvitationRecord } from "@/lib/invitations/my-decision";
import { readPublicInvitationPreview, type PublicPreviewResult } from "@/lib/invitations/public-preview";
import { focusedIncomingInvitationId } from "@/lib/planning/planning-model";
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

/**
 * The link's two reads, when the caller already made them for THIS token
 * (review round 28). The public preview is the read that counts the link as
 * opened (`open_count`), so the onboarding page hands over its own reads
 * instead of making the resolver open the same link a second time.
 */
export type InviteTokenReads = {
  readonly token: string;
  readonly preview: PublicPreviewResult;
  readonly record: Awaited<ReturnType<typeof readMyInvitationRecord>>;
};

/**
 * THE SUBMIT OF A RENDERED ONBOARDING PAGE (review round 30). `completeOnboarding`
 * passes the referral id the page was rendered for (`addressed_invitation_id`;
 * null when the page showed none). Without a link, the submit then resolves
 * ONLY that row - the caller's own, still eligible (`resolveFocusedInvitation`)
 * - or nothing; it never re-runs the newest-referral picker, which could take
 * a referral B that arrived while the form showed A. Omitted (the page render
 * itself and the sign-in retry): the picker decides, as before.
 */
export type OnboardingSubmit = {
  readonly displayedAddressedId: string | null;
};

export async function resolveInvitedWorkerContext(
  nextPath: string | null,
  reads?: InviteTokenReads,
  submit?: OnboardingSubmit,
): Promise<InvitedWorkerContext> {
  const inviteToken = inviteTokenFromNextPath(nextPath);
  if (inviteToken) {
    // Reads made for ANOTHER token are never reused.
    const [preview, record] =
      reads && reads.token === inviteToken
        ? [reads.preview, reads.record]
        : await Promise.all([
            readPublicInvitationPreview(inviteToken, { emitOpened: false }),
            readMyInvitationRecord(inviteToken),
          ]);
    const myDecision = record?.decision ?? null;
    // A LINK THE PERSON DECLINED (review round 16): their answer stands.
    // Nothing is resolved from it - no role is settled by it and nothing is
    // accepted in its name, live or revived.
    if (myDecision === "declined") return NO_INVITATION;
    // A SECOND REFERRAL FROM A PARTNER ALREADY ANSWERED (review round 19):
    // the role and trades are never taken from it, and it is not accepted.
    if (
      await linkAnsweredBySamePartner({
        invitationType: preview.kind === "ok" ? preview.preview.invitationType : (record?.invitationType ?? null),
        externalSourceSlug:
          preview.kind === "ok" ? preview.preview.externalSourceSlug : (record?.externalSourceSlug ?? null),
        invitationId: record?.invitationId ?? null,
        myDecision,
      })
    ) {
      return NO_INVITATION;
    }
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
  // A FOCUSED INVITATION (review round 26): onboarding reached from one row of
  // the Network inbox (`invitation=<id>`, its anchor, or the incoming list
  // itself). ONLY that row may settle the role and be accepted - never the
  // generic picker, which could take a different referral B in its place.
  if (nextFocusesInvitation(nextPath)) return resolveFocusedInvitation(focusedInvitationIdFromNext(nextPath));
  // THE ROW THE PAGE SHOWED, or nothing (review round 30).
  if (submit) return resolveFocusedInvitation(focusedIncomingInvitationId(submit.displayedAddressedId?.trim() || undefined));
  return resolveAddressedInvitation();
}

/**
 * THE LINK IS A SECOND REFERRAL FROM A PARTNER THE PERSON ALREADY ANSWERED
 * (review round 19). Partner referral A was accepted; referral B from the
 * same partner arrives through its link. The doors answer B
 * `same_partner_already_accepted` and accept nothing, so onboarding must not
 * take B's role or B's declared trades either: B counts as no invitation
 * (the role question is shown; A's context, if any, is read as for anyone).
 * Asked for THIS link's id (`invitation_same_source_accepted_v1`). UNKNOWN
 * counts as answered: no id (the caller is not the link's addressee, or the
 * read failed) or no database answer settles nothing. A database without the
 * read (before migration 20261204130000, PGRST202 / 42883) is not unknown:
 * it has no same-partner rule anywhere, so the link is NOT answered there. The caller's OWN
 * accepted link is never "another" referral. Shared by the onboarding page
 * and `completeOnboarding` (through `resolveInvitedWorkerContext`).
 */
export async function linkAnsweredBySamePartner(link: {
  readonly invitationType: string | null;
  readonly externalSourceSlug: string | null;
  readonly invitationId: string | null;
  readonly myDecision: string | null;
}): Promise<boolean> {
  if (link.myDecision === "accepted") return false;
  if (link.invitationType !== "join_platform" || !link.externalSourceSlug) return false;
  const answer = await readSameSourceAnswer(link.invitationId);
  // Before the migration (review round 21) the doors have no same-partner
  // rule: a live partner link is not answered, exactly as before.
  if (answer === "function_missing") return false;
  return answer !== false;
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

/** THE ONE FOCUSED INVITATION (review round 26), or nothing. It must be on
 *  the caller's OWN list for their verified address (or, past the 50-row cap,
 *  answered by id by the same read) and pass the same eligibility as the
 *  generic pick, applied to that row alone (`pickAddressedJoinPlatform`:
 *  `join_platform`, not answered by the same partner). No id, a row that is
 *  not the caller's, an unread answer or an ineligible row → no invitation;
 *  another row is never taken instead. */
async function resolveFocusedInvitation(focusedId: string | null): Promise<InvitedWorkerContext> {
  if (!focusedId) return NO_INVITATION;
  const mine = await listInvitationsForMe();
  if (mine.status !== "ok") return NO_INVITATION;
  let row = mine.items.find((i) => i.id === focusedId) ?? null;
  if (!row && mine.items.length >= INCOMING_INVITATIONS_LIMIT) {
    const one = await readIncomingInvitationById(focusedId);
    row = one.status === "ok" && one.item && one.item.id === focusedId ? one.item : null;
  }
  if (!row) return NO_INVITATION;
  const picked = pickAddressedJoinPlatform([row], Date.now(), false);
  return picked && picked.id === focusedId ? addressedContext(picked) : NO_INVITATION;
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

/** The database's rule for ONE invitation and the signed-in caller (migration
 *  20261204130000). False on any failure: an unread answer revives nothing. */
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
 *  Never a lapsed (revived) referral: the sign-in retry leaves those to the
 *  person (review round 18). */
export function signInMayAccept(
  invited: InvitedWorkerContext,
  accountCreatedAt: string | null | undefined,
): boolean {
  if (invited.inviteToken !== null || !invited.addressedInvitationId) return false;
  if (invited.lapsedLinkToken) return false;
  if (invited.invitationType !== "join_platform") return false;
  if (!invited.externalSourceSlug) return false;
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
    !signInMayAccept(invited, opts.accountCreatedAt)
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
          // ONLY ONBOARDING MAY REVIVE (review rounds 20 and 21): the person
          // finishing onboarding accepts the row they were settled from. A
          // sign-in accepts a LIVE row only - the app's date check above can
          // be overtaken by the clock, so the database refuses a revival
          // itself (accept_invitation_by_id_v2 without p_allow_revival).
          allowRevival: opts.surface === "onboarding",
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
 * accept button): only the one LIVE partner `join_platform` invitation
 * addressed to the verified address and created before the account
 * (`signInMayAccept`).
 *
 * A SIGN-IN FROM A SPECIFIC LINK (`nextPath` names an invitation link; review
 * rounds 3 and 18): nothing is accepted here. The sign-in returns to that
 * link's page, token kept, which answers it: Accept or Decline for a live
 * link, and for a lapsed partner referral the database finds registered in
 * time (invitation_registered_in_time_v1) the same Accept or Decline. Another
 * invitation addressed to the person is never accepted in its place.
 *
 * A SIGN-IN TOWARD A FOCUSED INVITATION (`invitation=<id>` on the Network
 * page, its row anchor or the incoming list; review round 25) accepts nothing
 * either, exactly as the after-renewal marker: the person returns to that
 * focused path and answers the row there.
 *
 * A REVIVED (LAPSED) REFERRAL IS NEVER ACCEPTED AT A SIGN-IN (review round
 * 18): an onboarded person keeps the choice, on the link's page or on the
 * Network list. Accepting a revived referral without a click stays only inside
 * the invitation-driven onboarding of an account not yet onboarded
 * (`completeOnboarding`).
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
    // retry below could otherwise accept another referral.
    if (nextIsAfterRenewal(nextPath)) return { kind: "none" };
    // A sign-in from a link: its own page answers it (review round 18).
    if (nextNamesInviteLink(nextPath)) return { kind: "none" };
    // A sign-in toward ONE FOCUSED INVITATION on the Network page (review
    // round 25): `invitation=<id>` from the calendar or the incoming list, its
    // row anchor, or the incoming list itself. That page answers the row the
    // person opened; the generic retry could otherwise accept another live
    // referral in its place.
    if (nextFocusesInvitation(nextPath)) return { kind: "none" };
    const invited = await resolveInvitedWorkerContext(null);
    // A REVIVABLE ROW ON MY LIST (past its date, listed only through the
    // database rule; review round 5) is left for the person to answer
    // (review round 18). A live row keeps the account-age rule (review M1).
    const lapsedAt = Date.parse(invited.invitationExpiresAt ?? "");
    if (Number.isFinite(lapsedAt) && lapsedAt <= Date.now()) return { kind: "none" };
    return await acceptInvitedInvitation(invited, {
      locale,
      surface: "login",
      accountCreatedAt,
    });
  } catch {
    return { kind: "none" };
  }
}
