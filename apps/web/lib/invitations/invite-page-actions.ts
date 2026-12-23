"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { readHeldProfileRoles } from "@/lib/auth/profile-roles";
import { getSessionProfile } from "@/lib/auth/session-profile";
import { toActiveLocale } from "@/lib/i18n/config";
import {
  acceptInvitationAction,
  declineInvitationAction,
} from "@/lib/invitations/actions";
import {
  renewExpiredReferral,
  renewalDeps,
} from "@/lib/invitations/expired-referral-renewal";
import { clientKeyFromHeaders, rateLimit } from "@/lib/security/rate-limit";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import {
  acceptedDestination,
  agencyClientLanding,
  isAgencyClientInvitation,
} from "@/lib/invitations/model";

/**
 * NATIVE-NAV form actions for /[locale]/invite/[token] (core-network area
 * B): submit → real RPC → redirect. Success lands in the EXACT accepted
 * context (project page / dashboard); every failure lands back on the
 * invite page with an honest ?notice= outcome. No fake acceptance states.
 *
 * The locale is a FORM field interpolated into every redirect here, so it
 * is clamped to the closed active set first (`toActiveLocale`): a forged
 * `/evil.com` would otherwise become a protocol-relative Location.
 */

/**
 * The token is user-controlled (form field / URL segment) and lands inside a
 * same-origin PATH. Percent-encode it so a forged value (`/`, `..`, `?`, `#`,
 * CR/LF) can neither add path segments nor query parameters nor split the
 * Location header (G-12b). Real tokens are url-safe, so they pass unchanged.
 */
function invitePath(locale: string, token: string): string {
  return `/${locale}/invite/${encodeURIComponent(token)}`;
}

/** Login redirect that returns to the invite; `next` is encoded as ONE value. */
function loginNext(locale: string, token: string): string {
  return `/${locale}/auth/login?next=${encodeURIComponent(invitePath(locale, token))}`;
}

/**
 * Whether the signed-in person holds the `company` role — the very fact the
 * partners door gates on (`requireRoleOrRedirect(locale, "company")`).
 * `null` when the read never answered or there is no session: an unknown is
 * never narrowed into "no role" — the door's own gate then decides (it
 * retries and answers honestly).
 */
async function holdsCompanyRole(): Promise<boolean | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const roles = await readHeldProfileRoles({ supabase, userId: user.id });
  return roles.ok ? roles.value.includes("company") : null;
}

/**
 * Has the signed-in person finished onboarding? The request's one `profiles`
 * read (`getSessionProfile`). An unread row counts as NOT finished: the
 * onboarding page itself sends a finished person on to `?next=` at once, so
 * the cautious answer never strands anyone.
 */
async function finishedOnboarding(): Promise<boolean> {
  const session = await getSessionProfile();
  return Boolean(session.profile?.onboarded_at);
}

export async function acceptInviteFormAction(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "");
  const locale = toActiveLocale(String(formData.get("locale") ?? ""));
  // The invitation's stored proposed_role, echoed by the server-rendered page
  // (the accept RPC does not return it). It decides ONLY where the person
  // lands afterwards; a forged value lands them on a page whose own reads
  // are RLS-scoped, and never changes what acceptance creates.
  const proposedRole = String(formData.get("proposedRole") ?? "") || null;
  // The stored relationship, echoed the same way and for the same purpose only:
  // where the person lands (a learner: their Learning Compass).
  const relationshipSlug = String(formData.get("relationshipSlug") ?? "") || null;
  if (!token) redirect(`/${locale}/dashboard`);

  // The page puts REVIEW_NOTICE_VERSION in the form only when it showed the
  // review sentence; the action forwards nothing but that exact version.
  const reviewNotice = String(formData.get("reviewNotice") ?? "") || null;
  const result = await acceptInvitationAction({ token, locale, noticeSurface: "invite_page", reviewNotice });
  if (result.status === "not-authed") {
    redirect(loginNext(locale, token));
  }
  if (result.status === "needs-migration") {
    redirect(`${invitePath(locale, token)}?notice=not_enabled`);
  }
  if (result.status === "ok" && result.outcome === "accepted") {
    // An external-source referral carries declared context the person now
    // reviews (accept / reject / correct) — on this same page, which shows
    // it only to the person who accepted. Nothing was written to their
    // profile by accepting.
    if (result.hasDeclaredContext) {
      redirect(`${invitePath(locale, token)}?notice=referral_accepted`);
    }
    // The agency's connection invitation: the partners door is where the
    // connection is confirmed, but that door is gated on the company role.
    // A person who holds none is sent to the company-setup entry with the
    // pending connection named — never into a refusal (review round 2).
    if (
      isAgencyClientInvitation({
        invitationType: result.invitationType ?? "",
        proposedRole,
      })
    ) {
      const landing = agencyClientLanding(await holdsCompanyRole());
      redirect(`/${locale}${landing.path}?notice=${landing.notice}`);
    }
    const destination = acceptedDestination({
      invitationType: result.invitationType ?? "",
      projectId: result.projectId,
      proposedRole,
      relationshipSlug,
    });
    // The notice goes before a destination's #anchor, never after it.
    const [destinationPath, destinationHash] = destination.split("#");
    redirect(
      `/${locale}${destinationPath}?notice=invitation_accepted${destinationHash ? `#${destinationHash}` : ""}`,
    );
  }
  redirect(
    `${invitePath(locale, token)}?notice=${encodeURIComponent(
      result.status === "ok" ? result.outcome : "error",
    )}`,
  );
}

/**
 * ACCEPT A LAPSED LINK THE PERSON REGISTERED FOR IN TIME (review round 3,
 * 2026-12-04). The page offers it only when `invitation_registered_in_time_v1`
 * is true for the signed-in caller and THIS link's invitation. The form
 * carries the TOKEN only, and the accept goes through the TOKEN door
 * (`acceptInvitationAction` -> accept_invitation_v2), which locks the row,
 * re-reads its CURRENT token hash and runs the same registered-in-time
 * revival under its locks (review round 6). The id is never resolved from the
 * token first: a renewal that replaced the token in between would otherwise
 * let the old link accept the renewed invitation; now the old link answers
 * not_found and accepts nothing.
 */
export async function acceptRegisteredInTimeFormAction(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "");
  const locale = toActiveLocale(String(formData.get("locale") ?? ""));
  if (!token) redirect(`/${locale}/dashboard`);
  const result = await acceptInvitationAction({ token, locale, noticeSurface: "invite_page" });
  if (result.status === "not-authed") {
    redirect(loginNext(locale, token));
  }
  if (result.status === "needs-migration") {
    redirect(`${invitePath(locale, token)}?notice=not_enabled`);
  }
  if (result.status === "ok" && result.outcome === "accepted") {
    // A person who has not finished onboarding continues it WITH this
    // invitation's context, exactly as the live link carries it (`?next=` the
    // invite link): onboarding finds the accepted referral through the token,
    // so the role question stays answered and the partner's declared trades
    // are offered (review round 4 - the dashboard redirect lost both and the
    // role picker came back).
    if (!(await finishedOnboarding())) {
      redirect(`/${locale}/onboarding?next=${encodeURIComponent(invitePath(locale, token))}`);
    }
    if (result.hasDeclaredContext) {
      redirect(`${invitePath(locale, token)}?notice=referral_accepted`);
    }
    redirect(`/${locale}${acceptedDestination({ invitationType: "join_platform" })}?notice=invitation_accepted`);
  }
  redirect(
    `${invitePath(locale, token)}?notice=${encodeURIComponent(
      result.status === "ok" ? result.outcome : "error",
    )}`,
  );
}

export async function declineInviteFormAction(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "");
  const locale = toActiveLocale(String(formData.get("locale") ?? ""));
  if (!token) redirect(`/${locale}/dashboard`);

  const result = await declineInvitationAction({ token });
  if (result.status === "not-authed") {
    redirect(loginNext(locale, token));
  }
  redirect(
    `${invitePath(locale, token)}?notice=${encodeURIComponent(
      result.status === "ok" ? result.outcome : "error",
    )}`,
  );
}

/**
 * P6.1 (2026-11-30): THE PERSON PRESSED "Register" or "Sign in" on the
 * logged-out invite page. The landing's server render already records
 * `invitation_opened` — and a mail scanner's prefetch renders it too. A scanner
 * GETs links; it does not submit forms. This POST is therefore the funnel's
 * `invitation_started`: a human action, recorded server-side exactly like the
 * opened event (same pipe, no token, no id, no address), then the SAME
 * redirect the two links made, with the invitation kept in `next`.
 */
export async function startInviteFormAction(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "");
  const locale = toActiveLocale(String(formData.get("locale") ?? ""));
  const door = String(formData.get("door") ?? "") === "login" ? "login" : "signup";
  if (!token) redirect(`/${locale}/auth/${door}`);
  emitServerFunnelEvent(FUNNEL_EVENTS.invitationStarted, {
    source: "invitations",
    route: "/invite",
    metadata: { surface: "invite_page", step: door, success: true },
  });
  redirect(`/${locale}/auth/${door}?next=${encodeURIComponent(invitePath(locale, token))}`);
}

/** A brake on one client hammering the button; the database's own limits
 *  (once per 24 h, three per row) are the real ones. */
const RENEW_RATE = { name: "invite-renew", limit: 5, windowMs: 60 * 60 * 1000 } as const;

/**
 * P3 (2026-11-30): "Send a new link" on an EXPIRED partner invitation. The
 * mail goes only to the invited address (the database's), at most once per
 * 24 h and three times per row; the old link stops working. Whatever happened
 * — renewed, refused, rate-limited, unknown token — the person lands on the
 * SAME notice, so the page says nothing about an address or an account.
 * The renewal itself runs AFTER the response (owner B, 2026-12-01): a mailed
 * renewal is slower than a refusal, and the response time must not tell the
 * holder of the link (a partner too) whether the address has an account.
 */
export async function renewInviteFormAction(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "");
  const locale = toActiveLocale(String(formData.get("locale") ?? ""));
  const done = `${invitePath(locale, token)}?notice=renew_requested`;
  if (!token) redirect(`/${locale}/auth/signup`);
  const limited = rateLimit({ ...RENEW_RATE, key: clientKeyFromHeaders(await headers()) }).limited;
  if (!limited) {
    after(async () => {
      try {
        await renewExpiredReferral({ token, locale }, renewalDeps());
      } catch {
        // Nothing about the outcome reaches the page.
      }
    });
  }
  redirect(done);
}
