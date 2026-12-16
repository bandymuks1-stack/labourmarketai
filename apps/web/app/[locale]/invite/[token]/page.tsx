import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { pickInvitationProofMessages } from "@/lib/i18n/client-messages";
import { VerifyEmailPrompt } from "@/components/app/verify-email-prompt";
import { incomingInvitationsReturnPath } from "@/lib/planning/planning-model";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";

import { Link } from "@/lib/i18n/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  acceptInviteFormAction,
  acceptRegisteredInTimeFormAction,
  declineInviteFormAction,
  renewInviteFormAction,
  startInviteFormAction,
} from "@/lib/invitations/invite-page-actions";
import { readPublicInvitationPreview } from "@/lib/invitations/public-preview";
import { readClaimInvitationPreview } from "@/lib/organization-claims/claim-invitation";
import { ClaimInvitationPanel } from "@/components/app/claim-invitation-panel";
import { findExternalReferralSource } from "@/lib/invitations/external-sources";
import {
  AGENCY_CLIENT_PROPOSED_ROLE,
  declaredContextItems,
  splitWrittenProfessions,
  AFTER_RENEWAL_QUERY,
  isAgencyClientInvitation,
  maskEmail,
  STUDENT_ACCEPTED_DESTINATION,
  tokenInvitationLapsed,
} from "@/lib/invitations/model";
import { readSameSourceAccepted } from "@/lib/invitations/network";
import { invitationRegisteredInTime } from "@/lib/onboarding/invited-worker-context";
import { ReferralContextReview } from "@/components/app/referral-context-review";
import { loadReferralReviewLabels } from "@/lib/invitations/referral-review-labels";
import {
  acceptTradesFor,
  readMyProfileSnapshot,
  readMyReferralContext,
  readReviews as readReviewStates,
  settleReview,
} from "@/lib/invitations/my-referral-context";
import { formatUtcDate } from "@/lib/time/display";
// The ONE list that says "this happened and it was a placement, not a job".
import { REVIEW_NOTICE_VERSION, showsStaffReviewNotice } from "@/lib/operations/auto-review-model";
import { StaffReviewNotice } from "@/components/app/staff-review-notice";
import { PRACTICE_RELATIONSHIPS } from "@/lib/player-card/work-history-model";
import type { Metadata } from "next";
import { brandedTitle } from "@/lib/seo/metadata";

/**
 * Invitation landing page (core-network area B; universal network v1) — the
 * destination of every emailed / shared invite link.
 *
 * LOGGED OUT: the minimal preview (what kind of invitation, from whom, in
 * which capacity, until when — nothing else) and the two doors, register or
 * sign in, both carrying ?next=/{locale}/invite/{token} so the invitation
 * survives e-mail confirmation and OAuth (the existing safe-return
 * mechanism, open-redirect-guarded in lib/auth/redirect.ts). The self-start
 * path is the same door: a person who arrived with a token may still simply
 * register and use the product without accepting anything.
 *
 * LOGGED IN: the full preview (v2, with the v1 function as fallback while
 * the owner-gated migration is not applied) and accept / decline. After
 * accepting an external-source referral the person reviews, item by item,
 * what the source declared about them — declared input, never evidence.
 *
 * The token is the only capability. The page never reveals whether an
 * e-mail has an account and never renders an addressee to a stranger.
 */

export const dynamic = "force-dynamic";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

type Preview = {
  outcome: string;
  invitation_id?: string;
  invitation_type?: string;
  status?: string;
  invited_email?: string | null;
  /** Only on outcome `email_mismatch`: first character + domain, nothing else. */
  invited_email_hint?: string | null;
  invited_name?: string | null;
  proposed_role?: string | null;
  personal_message?: string | null;
  expires_at?: string;
  organization_name?: string | null;
  project_title?: string | null;
  inviter_name?: string | null;
  relationship_slug?: string | null;
  // v2 only — absent while the v1 function serves the page.
  max_uses?: number;
  use_count?: number;
  campaign_label?: string | null;
  demand_role_text?: string | null;
  demand_country?: string | null;
  external_source_slug?: string | null;
  my_decision?: string | null;
  has_declared_context?: boolean;
  declared_context?: unknown;
  context_review?: unknown;
};

const NOTICES = new Set([
  "not_enabled",
  "already_accepted",
  // Another referral from the same partner was accepted; this one stays as
  // it is (accept_invitation_v2, migration 20261204130000, review round 6).
  "same_partner_already_accepted",
  "exhausted",
  "expired",
  "revoked",
  "declined",
  "no_worker_profile",
  "email_mismatch",
  "not_found",
  "error",
  "referral_accepted",
]);

function isMissingFunction(error: { code?: string } | null): boolean {
  return Boolean(error && (error.code === "PGRST202" || error.code === "42883"));
}

/**
 * A page reached by a capability token is never a search result. Its title
 * names the page ("Invitation") without reading the token: without one the tab
 * and a shared link carried the home page's title, for a valid invitation and
 * for one that does not exist alike.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "network.invitePage" });
  return { title: brandedTitle(t("pageTitle")), robots: { index: false, follow: false } };
}

export default async function InvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<{ notice?: string; claim?: string }>;
}) {
  const { locale, token } = await params;
  const { notice, claim: claimResult } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("network.invitePage");
  // The ONE localized relationship vocabulary — the words the CV also prints.
  const tRelationships = await getTranslations("relationshipTypes");

  const returnTo = `/${locale}/invite/${token}`;
  // A sign-in from this page comes BACK to this link (and, for a person who
  // has not finished onboarding, onboarding receives it in `?next=`): an
  // expired link must never let the sign-in land on another invitation.
  const signInHref = `/auth/login?next=${encodeURIComponent(`/${locale}/invite/${encodeURIComponent(token)}`)}`;
  // AFTER "Send a new link" (review round 13): a renewal retires THIS token,
  // so the sign-in never returns to it. It goes to the Network list (an
  // unfinished onboarding is sent on to onboarding by the dashboard), where
  // the renewed invitation is listed by id; the new link reaches the inbox.
  // The marker (review round 14) makes that sign-in accept NOTHING: without
  // an invitation identity the generic retry could accept another referral.
  const renewedSignInHref = `/auth/login?next=${encodeURIComponent(`/${locale}/dashboard/network?${AFTER_RENEWAL_QUERY}`)}`;
  const shell = (children: React.ReactNode) => (
    <main
      className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center gap-4 px-6 py-10"
      data-testid="invite-page"
    >
      {children}
    </main>
  );

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // AFTER "Send a new link" (P3): ONE answer for every outcome — renewed,
    // refused, too soon, unknown token — read without touching the
    // invitation, so the page says nothing about an address or an account.
    if (notice === "renew_requested") {
      return shell(
        <>
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("eyebrow")}
          </p>
          <p
            role="status"
            className="rounded-md border border-ink-600 bg-ink-800/40 p-4 text-sm text-text-secondary"
            data-testid="invite-renew-requested"
          >
            {t("renewRequested")}
          </p>
          <Link
            href={renewedSignInHref}
            className="inline-flex min-h-11 w-fit items-center rounded-md border border-ink-500 px-4 py-2 text-sm text-text-secondary hover:border-brand-blue hover:text-text-primary"
            data-testid="invite-renew-signin"
          >
            {t("signIn")}
          </Link>
        </>,
      );
    }
    const pub = await readPublicInvitationPreview(token);
    if (pub.kind === "not_enabled") {
      // Pre-migration behaviour: sign in first, the invitation waits.
      redirect(`/${locale}/auth/login?next=${encodeURIComponent(returnTo)}`);
    }
    if (pub.kind === "unavailable") {
      return shell(
        <p className="rounded-md border border-dashed border-ink-500 p-5 text-sm text-text-secondary">
          {t("loadError")}
        </p>,
      );
    }
    if (pub.kind === "not_found") {
      return shell(
        <>
          <h1 className="font-display text-2xl font-bold text-text-primary">
            {t("invalidTitle")}
          </h1>
          <p className="text-sm text-text-secondary">{t("invalidBody")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={signInHref}
              className="inline-flex min-h-11 w-fit items-center rounded-md border border-ink-500 px-4 py-2 text-sm text-text-secondary hover:border-brand-blue hover:text-text-primary"
              data-testid="invite-invalid-signin"
            >
              {t("signIn")}
            </Link>
            <Link
              href="/auth/signup"
              className="inline-flex min-h-11 w-fit items-center rounded-md border border-brand-blue/50 px-4 py-2 text-sm text-brand-blue hover:border-brand-blue"
              data-testid="invite-selfstart"
            >
              {t("selfStart")}
            </Link>
          </div>
        </>,
      );
    }
    const p = pub.preview;
    const closed = p.status !== "pending";
    const source = findExternalReferralSource(p.externalSourceSlug);
    // A partner referral (no inviter, no organization) past its date can be
    // renewed by the person holding the link; the database decides whether.
    const renewable =
      p.status === "expired" &&
      Boolean(p.externalSourceSlug) &&
      !p.inviterName &&
      !p.organizationName;
    return shell(
      <>
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("eyebrow")}
        </p>
        <h1 className="font-display text-2xl font-bold text-text-primary">
          {t(`titles.${p.invitationType}`)}
        </h1>
        <div className="flex flex-col gap-1 text-sm text-text-secondary">
          {p.inviterName && (
            <p data-testid="invite-inviter">{t("from", { name: p.inviterName })}</p>
          )}
          {source && (
            <p data-testid="invite-source">{t("referredVia", { source: source.displayName })}</p>
          )}
          {p.organizationName && (
            <p data-testid="invite-org">{t("organization", { name: p.organizationName })}</p>
          )}
          {p.projectTitle && (
            <p data-testid="invite-project">{t("project", { name: p.projectTitle })}</p>
          )}
          {p.campaignLabel && (
            <p data-testid="invite-campaign">{t("campaign", { label: p.campaignLabel })}</p>
          )}
          {p.relationshipSlug && (
            <p data-testid="invite-relationship">
              {t("capacity", { capacity: tRelationships(p.relationshipSlug) })}
            </p>
          )}
        </div>
        {closed ? (
          <p
            className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-secondary"
            data-testid="invite-closed"
          >
            {t(`closed.${p.status}`)}
          </p>
        ) : null}
        {closed ? (
          <div className="flex flex-wrap items-center gap-2">
            {renewable && (
              <form action={renewInviteFormAction}>
                <input type="hidden" name="token" value={token} />
                <input type="hidden" name="locale" value={locale} />
                <button
                  type="submit"
                  data-testid="invite-renew"
                  className="inline-flex min-h-11 items-center rounded-md bg-gradient-cta px-5 py-2 text-sm font-semibold text-text-on-brand transition-opacity hover:opacity-90"
                >
                  {t("renewLink")}
                </button>
              </form>
            )}
            {/* The same for every visitor of a closed link: a person who
                already has an account signs in here. Offering only a new
                account made a returning person open a second one. */}
            <Link
              href={signInHref}
              className="inline-flex min-h-11 w-fit items-center rounded-md border border-ink-500 px-4 py-2 text-sm text-text-secondary hover:border-brand-blue hover:text-text-primary"
              data-testid="invite-closed-signin"
            >
              {t("signIn")}
            </Link>
            {!renewable && (
              <Link
                href="/auth/signup"
                className="inline-flex min-h-11 w-fit items-center rounded-md border border-brand-blue/50 px-4 py-2 text-sm text-brand-blue hover:border-brand-blue"
                data-testid="invite-closed-selfstart"
              >
                {t("selfStart")}
              </Link>
            )}
          </div>
        ) : (
          <>
            <p className="text-sm text-text-secondary" data-testid="invite-anon-explainer">
              {t("anonExplainer")}
            </p>
            {/* Registering through an addressed invitation accepts it at
                signup; the person reads the review sentence BEFORE choosing
                to register (and again on the form that accepts). */}
            {showsStaffReviewNotice({
              invitationType: p.invitationType,
              relationshipSlug: p.relationshipSlug,
              organizationName: p.organizationName,
            }) && (
              <StaffReviewNotice
                text={t("reviewNotice", { organization: p.organizationName ?? "" })}
                testId="invite-anon-review-notice"
              />
            )}
            {/* A POST, not a link: the press is the funnel's `invitation_started`
                (a mail scanner renders the page but submits no form), then
                the same redirect with the invitation kept in `next`. */}
            <form action={startInviteFormAction} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="locale" value={locale} />
              <button
                type="submit"
                name="door"
                value="signup"
                className="inline-flex min-h-11 items-center rounded-md bg-gradient-cta px-5 py-2 text-sm font-semibold text-text-on-brand transition-opacity hover:opacity-90"
                data-testid="invite-register"
              >
                {t("register")}
              </button>
              <button
                type="submit"
                name="door"
                value="login"
                className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-5 py-2 text-sm text-text-secondary hover:border-brand-blue hover:text-text-primary"
                data-testid="invite-login"
              >
                {t("signIn")}
              </button>
            </form>
          </>
        )}
        {/* A closed invitation never shows a validity date next to the
            sentence that says it is closed. */}
        {!closed && (
          <p className="text-meta text-text-muted">
            {t("expiresNote", {
              date: formatUtcDate(p.expiresAt ?? undefined, locale) ?? "—",
            })}
          </p>
        )}
      </>,
    );
  }

  // SIGNED IN, AFTER "Send a new link" (FN-1.12 D2): the same ONE answer as
  // for a visitor, read without touching the invitation. The renewal retired
  // THIS token, so the next step is the Network list, where the renewed
  // invitation is listed by id and the new link reaches the inbox. The marker
  // makes that list accept nothing by itself.
  if (notice === "renew_requested") {
    return shell(
      <>
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("eyebrow")}
        </p>
        <p
          role="status"
          className="rounded-md border border-ink-600 bg-ink-800/40 p-4 text-sm text-text-secondary"
          data-testid="invite-renew-requested"
        >
          {t("renewRequested")}
        </p>
        <Link
          href={`/dashboard/network?${AFTER_RENEWAL_QUERY}`}
          className="inline-flex min-h-11 w-fit items-center rounded-md border border-ink-500 px-4 py-2 text-sm text-text-secondary hover:border-brand-blue hover:text-text-primary"
          data-testid="invite-renew-network"
        >
          {t("renewSignedIn.toNetwork")}
        </Link>
      </>,
    );
  }

  // A "take over this company" invitation has its own panel (partner registration Slice 1).
  const claim = await readClaimInvitationPreview(token);
  if (claim.kind !== "not_claim") {
    return shell(
      <ClaimInvitationPanel locale={locale} token={token} preview={claim} result={claimResult ?? null} />,
    );
  }

  // Signed in: v2 preview, v1 when v2 is not there yet.
  let { data, error } = await asAny(supabase).rpc("get_invitation_preview_v2", {
    p_token: token,
  });
  if (isMissingFunction(error)) {
    ({ data, error } = await asAny(supabase).rpc("get_invitation_preview_v1", {
      p_token: token,
    }));
  }

  if (error) {
    return shell(
      <p className="rounded-md border border-dashed border-ink-500 p-5 text-sm text-text-secondary">
        {isMissingFunction(error) ? t("notEnabled") : t("loadError")}
      </p>,
    );
  }

  const preview = (data ?? { outcome: "not_found" }) as Preview;
  // ADDRESSED TO SOMEONE ELSE (20261003151100). The invitation carries an
  // invited e-mail and the signed-in session is not it: the database refuses
  // to show or answer it. The truthful thing to say is exactly that — with
  // the masked addressee when one is known — and to offer the way forward:
  // sign in with the invited address. Nothing was accepted, declined or
  // consumed; the real invitee's link is untouched.
  if (preview.outcome === "email_mismatch") {
    return shell(
      <>
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("eyebrow")}
        </p>
        <h1 className="font-display text-2xl font-bold text-text-primary">
          {t("emailMismatch.title")}
        </h1>
        <div
          role="status"
          className="flex flex-col gap-3 rounded-md border border-state-warning/50 bg-state-warning/10 p-4 text-sm text-text-secondary"
          data-testid="invite-email-mismatch"
        >
          <p>
            {preview.invited_email_hint
              ? t("emailMismatch.body", { email: preview.invited_email_hint })
              : t("emailMismatch.bodyNoHint")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/${locale}/auth/logout`}
              className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-4 py-2 text-sm text-text-secondary hover:border-brand-blue hover:text-text-primary"
              data-testid="invite-switch-account"
            >
              {t("switchAccount")}
            </a>
            <Link
              href="/dashboard"
              className="inline-flex min-h-11 items-center rounded-md border border-brand-blue/50 px-4 py-2 text-sm text-brand-blue hover:border-brand-blue"
              data-testid="invite-mismatch-dashboard"
            >
              {t("toDashboard")}
            </Link>
          </div>
          <p className="text-meta text-text-muted">{t("emailMismatch.untouched")}</p>
        </div>
      </>,
    );
  }
  // A provider account may still need the ordinary one-time link. Keep
  // invitation details private until verified and return by ID, never by
  // placing the mailed invitation token in another email.
  if (preview.outcome === "email_unverified" && preview.invitation_id) {
    return shell(
      <NextIntlClientProvider messages={pickInvitationProofMessages(await getMessages())}>
        <VerifyEmailPrompt locale={locale} next={incomingInvitationsReturnPath(preview.invitation_id)} />
      </NextIntlClientProvider>,
    );
  }

  if (preview.outcome !== "ok") {
    return shell(
      <>
        <h1 className="font-display text-2xl font-bold text-text-primary">
          {t("invalidTitle")}
        </h1>
        <p className="text-sm text-text-secondary">{t("invalidBody")}</p>
        <Link
          href="/dashboard"
          className="inline-flex min-h-11 w-fit items-center rounded-md border border-brand-blue/50 px-4 py-2 text-sm text-brand-blue hover:border-brand-blue"
        >
          {t("toDashboard")}
        </Link>
      </>,
    );
  }

  const status = preview.status ?? "pending";
  const myDecision = preview.my_decision ?? null;
  const maxUses = preview.max_uses ?? 1;
  // PAST ITS DATE (review round 3, 2026-12-04): expired, or still pending
  // past expires_at. The token door would only mark it expired, so it is
  // closed - unless the database finds it the caller's own partner referral
  // they registered for in time (invitation_registered_in_time_v1, asked for
  // THIS id only): then the same by-id accept the Network list offers.
  const lapsed =
    myDecision !== "accepted" &&
    myDecision !== "declined" &&
    tokenInvitationLapsed({ status, expiresAt: preview.expires_at ?? null });
  const revivable =
    lapsed && preview.invitation_id ? await invitationRegisteredInTime(preview.invitation_id) : false;
  // LAPSED AND NOT REVIVABLE (FN-1.12 D2): my own partner referral (no
  // inviter, no organization) whose date passed and which the database does
  // not find registered for in time. The dead end gets the SAME renewal a
  // visitor has ("Send a new link", renewInviteFormAction): the database
  // decides whether a new link goes out, only on this press, never by itself.
  // Only for the invited address itself: a referral with no address shows to
  // any holder of the link, and a renewal mails nobody there.
  const invitedAddress = (preview.invited_email ?? "").trim().toLowerCase();
  const signedInAddress = (user.email ?? "").trim().toLowerCase();
  const addressedToMe = invitedAddress.length > 0 && invitedAddress === signedInAddress;
  const renewableSignedIn =
    lapsed &&
    !revivable &&
    Boolean(preview.external_source_slug) &&
    !preview.inviter_name &&
    !preview.organization_name &&
    addressedToMe;
  // A campaign link stays open for others after MY answer; my own answer is
  // what closes it for me.
  const closed =
    status !== "pending" || lapsed || myDecision === "accepted" || myDecision === "declined";
  const closedKey =
    myDecision === "accepted"
      ? "accepted"
      : myDecision === "declined"
        ? "declined"
        : lapsed
          ? "expired"
          : status === "accepted" && maxUses > 1
            ? "exhausted"
            : status;
  // ANSWERED BY THE SAME PARTNER (review rounds 10-11): a live referral from
  // a partner whose OTHER referral this person already accepted can only
  // answer same_partner_already_accepted. The page says so, as the incoming
  // list does, and offers no Accept. Asked for THIS invitation only
  // (readSameSourceAccepted - the same database definition as the list's
  // `same_source_accepted`), never looked up in the capped inbox.
  const answeredByPartner =
    !closed && preview.invitation_id && preview.external_source_slug
      ? await readSameSourceAccepted(preview.invitation_id)
      : false;
  const relationshipSlug = preview.relationship_slug ?? null;
  const showReviewNotice =
    !closed &&
    showsStaffReviewNotice({
      invitationType: preview.invitation_type,
      relationshipSlug,
      organizationName: preview.organization_name,
    });
  const source = findExternalReferralSource(preview.external_source_slug);
  const contextItems = declaredContextItems(preview.declared_context);
  // The trade lines of the free text are review items of their own; the
  // rest is shown as written.
  const declaredFreeText = splitWrittenProfessions(
    (preview.declared_context as { freeText?: unknown } | null)?.freeText,
  ).rest;
  const safeNotice =
    notice && NOTICES.has(notice) && !(answeredByPartner && notice === "same_partner_already_accepted")
      ? notice
      : null;
  const isDemand = preview.invitation_type === "invite_to_demand";
  // THE AGENCY'S CONNECTION INVITATION (2026-09-24). Accepting it here only
  // records the answer; the connection itself is confirmed on the partners
  // door through `accept_agency_client_connection_v1`, which requires the
  // signed-in e-mail to BE the invited one. So when the token holder signed
  // in under another address (Google, a second account), the truthful thing
  // to say is exactly that — masked addressee, switch account — instead of
  // letting them accept into a door that would then refuse them.
  const agencyClient = isAgencyClientInvitation({
    invitationType: preview.invitation_type,
    proposedRole: preview.proposed_role,
  });
  const addressedToOther =
    agencyClient && invitedAddress.length > 0 && invitedAddress !== signedInAddress;
  // Resolved here, on the server: the /invite tree ships no `network`
  // messages to the client (client-messages-allowlist).
  //
  // The profile judges "settled" only where profile writes exist: when the
  // person's own referral read is not in the database yet (migration
  // 20261201090000 not applied), a recorded decision is shown as recorded,
  // exactly as before P2 — never re-offered against a profile nothing writes.
  const [reviewLabels, referralRead, snapshotRead] = await Promise.all([
    loadReferralReviewLabels(),
    readMyReferralContext(),
    readMyProfileSnapshot(),
  ]);
  const profileSnapshot = referralRead.status === "ok" ? snapshotRead : null;

  return shell(
    <>
      <p className="font-mono text-meta uppercase tracking-label text-text-muted">
        {t("eyebrow")}
      </p>
      <h1 className="font-display text-2xl font-bold text-text-primary">
        {t(`titles.${preview.invitation_type ?? "join_platform"}`)}
      </h1>
      <div className="flex flex-col gap-1 text-sm text-text-secondary">
        {preview.inviter_name && (
          <p data-testid="invite-inviter">{t("from", { name: preview.inviter_name })}</p>
        )}
        {source && (
          <p data-testid="invite-source">{t("referredVia", { source: source.displayName })}</p>
        )}
        {preview.organization_name && (
          <p data-testid="invite-org">{t("organization", { name: preview.organization_name })}</p>
        )}
        {preview.project_title && (
          <p data-testid="invite-project">{t("project", { name: preview.project_title })}</p>
        )}
        {/* THE NEED the employer invited this person to — what they can say
            yes or no to, even with an incomplete matching profile. It is the
            employer's invitation, stated as such; no match is claimed. */}
        {preview.demand_role_text && (
          <p data-testid="invite-demand">
            {t("demand", {
              role: preview.demand_role_text,
              country: preview.demand_country ?? "—",
            })}
            <span className="ml-1 text-text-muted" data-testid="invite-demand-not-match">
              {t("demandNotMatch")}
            </span>
          </p>
        )}
        {preview.campaign_label && (
          <p data-testid="invite-campaign">{t("campaign", { label: preview.campaign_label })}</p>
        )}
        {maxUses > 1 && (
          <p data-testid="invite-seats" className="text-text-muted">
            {t("seats", { used: preview.use_count ?? 0, max: maxUses })}
          </p>
        )}
        {agencyClient ? (
          <>
            {/* The closed marker is localized here; the slug never renders. */}
            <p data-testid="invite-agency-client">{t("agencyClient")}</p>
            <p className="text-text-muted" data-testid="invite-agency-client-next">
              {t("agencyClientNext")}
            </p>
          </>
        ) : (
          preview.proposed_role && (
            <p data-testid="invite-role">{t("role", { role: preview.proposed_role })}</p>
          )
        )}
        {/* WHAT YOU ARE AGREEING TO. Acceptance creates a real, attributable
            relationship; the name is resolved through the localized
            `relationshipTypes` catalogue; the slug itself never renders. */}
        {relationshipSlug && (
          <p data-testid="invite-relationship">
            {t("capacity", { capacity: tRelationships(relationshipSlug) })}
            {(PRACTICE_RELATIONSHIPS as readonly string[]).includes(relationshipSlug) && (
              <span
                className="ml-1 text-text-muted"
                data-testid="invite-relationship-not-employment"
              >
                {t("capacityNotEmployment")}
              </span>
            )}
          </p>
        )}
        {/* WHAT A MANAGER MAY DO WITH THE WORK YOU RECORD (owner decision 1).
            The ONE sentence every accept surface shows (StaffReviewNotice);
            the accept form below carries REVIEW_NOTICE_VERSION only when it
            rendered here, so the acceptance fact records what was on screen. */}
        {showReviewNotice && (
          <StaffReviewNotice
            text={t("reviewNotice", { organization: preview.organization_name ?? "" })}
            testId="invite-review-notice"
          />
        )}
        {preview.personal_message && (
          <p className="rounded-md border border-ink-600 bg-ink-800/30 px-3 py-2 text-xs">
            &ldquo;{preview.personal_message}&rdquo;
          </p>
        )}
      </div>

      {safeNotice && (
        <p
          role="status"
          className="rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2 text-xs text-text-secondary"
          data-testid="invite-notice"
        >
          {t(`notices.${safeNotice}`)}
        </p>
      )}

      {closed && myDecision === "accepted" ? (
        // THE PERSON WHO JUST ACCEPTED (walk 2026-10-11): signing up through
        // the link accepts on onboarding completion and lands here — "this
        // invitation was already accepted" read as if someone else had taken
        // it, with no way on. Their own acceptance is a success with a door.
        <div
          role="status"
          className="flex flex-col gap-3 rounded-md border border-state-success/40 bg-state-success/10 p-4 text-sm text-text-secondary"
          data-testid="invite-accepted-by-you"
        >
          <p>
            {preview.organization_name
              ? t("acceptedByYou.withOrganization", { name: preview.organization_name })
              : t("acceptedByYou.plain")}
          </p>
          <Link
            href={
              preview.invitation_type === "join_organization" && relationshipSlug === "student"
                ? (STUDENT_ACCEPTED_DESTINATION as "/dashboard/profile")
                : "/dashboard"
            }
            className="inline-flex min-h-11 w-fit items-center rounded-md bg-gradient-cta px-5 py-2 text-sm font-semibold text-text-on-brand transition-opacity hover:opacity-90"
            data-testid="invite-accepted-continue"
          >
            {t("acceptedByYou.continue")}
          </Link>
        </div>
      ) : revivable ? (
        // A REVIVED REFERRAL is answered like a live one (review round 16):
        // Accept, or Decline through the same token door, which records the
        // decline under the same database rule (decline_invitation_v2 +
        // invitation_registered_in_time_v1). A declined row is never revived
        // or accepted afterwards.
        <div className="flex flex-wrap items-center gap-2">
          <form action={acceptRegisteredInTimeFormAction}>
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="locale" value={locale} />
            <button
              type="submit"
              data-testid="invite-accept-registered-in-time"
              className="inline-flex min-h-11 items-center rounded-md bg-gradient-cta px-5 py-2 text-sm font-semibold text-text-on-brand transition-opacity hover:opacity-90"
            >
              {t("accept")}
            </button>
          </form>
          <form action={declineInviteFormAction}>
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="locale" value={locale} />
            <button
              type="submit"
              data-testid="invite-decline-registered-in-time"
              className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-5 py-2 text-sm text-text-secondary hover:border-brand-blue hover:text-text-primary"
            >
              {t("decline")}
            </button>
          </form>
        </div>
      ) : closed ? (
        <div className="flex flex-col gap-3">
          <p
            className="rounded-md border border-dashed border-ink-500 p-4 text-sm text-text-secondary"
            data-testid="invite-closed"
          >
            {t(`closed.${closedKey}`)}
          </p>
          {renewableSignedIn && (
            <p className="text-sm text-text-secondary" data-testid="invite-renew-signed-in-hint">
              {t("renewSignedIn.hint")}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {renewableSignedIn && (
              <form action={renewInviteFormAction}>
                <input type="hidden" name="token" value={token} />
                <input type="hidden" name="locale" value={locale} />
                <button
                  type="submit"
                  data-testid="invite-renew-signed-in"
                  className="inline-flex min-h-11 items-center rounded-md bg-gradient-cta px-5 py-2 text-sm font-semibold text-text-on-brand transition-opacity hover:opacity-90"
                >
                  {t("renewLink")}
                </button>
              </form>
            )}
            <Link
              href="/dashboard"
              className="inline-flex min-h-11 w-fit items-center rounded-md border border-brand-blue/50 px-4 py-2 text-sm text-brand-blue hover:border-brand-blue"
              data-testid="invite-closed-dashboard"
            >
              {t("toDashboard")}
            </Link>
          </div>
        </div>
      ) : answeredByPartner ? (
        <div className="flex flex-col gap-3">
          <p
            role="status"
            className="rounded-md border border-ink-600 bg-ink-800/40 p-4 text-sm text-text-secondary"
            data-testid="invite-same-partner-answered"
          >
            {t("notices.same_partner_already_accepted")}
          </p>
          <Link
            href="/dashboard"
            className="inline-flex min-h-11 w-fit items-center rounded-md border border-brand-blue/50 px-4 py-2 text-sm text-brand-blue hover:border-brand-blue"
            data-testid="invite-same-partner-dashboard"
          >
            {t("toDashboard")}
          </Link>
        </div>
      ) : addressedToOther ? (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-md border border-state-warning/50 bg-state-warning/10 p-4 text-sm text-text-secondary"
          data-testid="invite-addressed-to-other"
        >
          <p>{t("addressedToOther", { email: maskEmail(invitedAddress) ?? "" })}</p>
          <a
            href={`/${locale}/auth/logout`}
            className="w-fit rounded-md border border-ink-500 px-4 py-2 text-sm text-text-secondary hover:border-brand-blue hover:text-text-primary"
            data-testid="invite-switch-account"
          >
            {t("switchAccount")}
          </a>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <form action={acceptInviteFormAction}>
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="locale" value={locale} />
            {showReviewNotice && <input type="hidden" name="reviewNotice" value={REVIEW_NOTICE_VERSION} />}
            {agencyClient && (
              <input type="hidden" name="proposedRole" value={AGENCY_CLIENT_PROPOSED_ROLE} />
            )}
            {/* Only decides where a learner lands after accepting. */}
            {relationshipSlug === "student" && (
              <input type="hidden" name="relationshipSlug" value="student" />
            )}
            <button
              type="submit"
              data-testid="invite-accept"
              className="inline-flex min-h-11 items-center rounded-md bg-gradient-cta px-5 py-2 text-sm font-semibold text-text-on-brand transition-opacity hover:opacity-90"
            >
              {isDemand ? t("interested") : t("accept")}
            </button>
          </form>
          <form action={declineInviteFormAction}>
            <input type="hidden" name="token" value={token} />
            <input type="hidden" name="locale" value={locale} />
            <button
              type="submit"
              data-testid="invite-decline"
              className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-5 py-2 text-sm text-text-secondary hover:border-brand-blue hover:text-text-primary"
            >
              {isDemand ? t("notInterested") : t("decline")}
            </button>
          </form>
        </div>
      )}

      {/* WHAT WAS DECLARED ABOUT YOU — shown only to the person who accepted,
          only for an external-source referral, and only as declared input:
          accept / reject / correct each line. Nothing here is verified; a
          confirmed line reaches the profile through the canonical writers,
          and "settled" is judged against the profile (the same rule as the
          profile's own review). */}
      {myDecision === "accepted" && preview.invitation_id && contextItems.length > 0 && (
        <ReferralContextReview
          invitationId={preview.invitation_id}
          sourceName={source?.displayName ?? preview.external_source_slug ?? ""}
          items={contextItems}
          freeText={typeof declaredFreeText === "string" ? declaredFreeText : null}
          initialReviews={settleReview(contextItems, readReviewStates(preview.context_review), profileSnapshot).settled}
          acceptTrades={acceptTradesFor(contextItems)}
          labels={reviewLabels}
        />
      )}

      {!closed && !answeredByPartner && (
        <p className="text-meta text-text-muted">
          {t("expiresNote", {
            date: formatUtcDate(preview.expires_at, locale) ?? "—",
          })}
        </p>
      )}
    </>,
  );
}
