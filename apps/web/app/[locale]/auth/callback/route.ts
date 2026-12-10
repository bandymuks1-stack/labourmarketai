import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getSafeReturnPath } from "@/lib/auth/redirect";
import { requestPublicOrigin } from "@/lib/mcp/public-origin";
import {
  LOCALE_COOKIE_NAME,
  resolvePostLoginLocale,
} from "@/lib/auth/locale-preference";
import { readOauthTraceId } from "@/lib/auth/oauth-trace";
import { decideOauthDisplayNameRepair } from "@/lib/auth/oauth-display-name";
import {
  classifyAuthRedirectError,
  isReplayableProviderError,
  classifyExchangeFailure,
  isEmailConfirmFlow,
  parseEmailVerification,
  parseRedirectToHint,
  parseRedirectToFlow,
  classifyMissingCode,
  recoveryToken,
  confirmableToken,
  confirmFormFields,
  isRecoveryCompatibleType,
  isVerifyRateLimited,
  CONFIRM_PAGE_ERROR_PARAM,
  EMAIL_CONFIRM_FLOW,
  CONFIRM_PAGE_RATE_LIMITED,
  CONFIRM_PAGE_RETRY,
} from "@/lib/auth/email-confirm";
import {
  VERIFY_RESULT_PARAM,
  isVerifyEmailFlow,
  verifyOutcomeToParam,
  type VerifyResultParam,
} from "@/lib/auth/email-verification";
import { routing } from "@/lib/i18n/routing";
import {
  CONFIRM_CSRF_COOKIE,
  CONFIRM_CSRF_COOKIE_OPTIONS,
  CONFIRM_CSRF_FIELD,
  confirmCsrfTokensMatch,
  readCookieFromHeader,
} from "@/lib/auth/confirm-csrf";
import { toActiveLocale } from "@/lib/i18n/config";
import { retryInvitedAcceptanceAtSignIn } from "@/lib/onboarding/invited-worker-context";

/**
 * E-mail confirmation / OAuth callback. Supabase redirects here after the
 * user clicks the email link or finishes Google OAuth, with `?code=…` (PKCE
 * flow), OR — with the `token_hash` e-mail template — with
 * `?token_hash=…&type=signup`, which we verify ourselves (`verifyOtp`) so the
 * link works on ANY device, not only the browser that started the signup.
 * Either way a session cookie is established, then the user is routed:
 *
 *   • back to `?next=…` when the middleware attached one and it is safe,
 *   • else `/[locale]/onboarding` for users who haven't onboarded yet,
 *   • else `/[locale]/dashboard`.
 *
 * On any failure we bounce to `/[locale]/auth/login?error=…` while
 * preserving the original `next` param so the user still lands where
 * they intended after a retry. See lib/auth/email-confirm.ts for the
 * cross-device and resume reasoning (Train A slice 1).
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ locale: string }> },
) {
  const { locale: urlLocale } = await params;
  const url = new URL(request.url);
  // THE PUBLIC ORIGIN, never the request URL's own origin (2026-10-18
  // incident): behind the VPS proxy `request.url` carries the BIND host
  // (`0.0.0.0:3000`), so every redirect built from it sent a person who had
  // just confirmed their e-mail or finished Google sign-in to an unreachable
  // address — and the e-mail link's `rt` hint (locale + invitation `next`)
  // was rejected as foreign.
  const origin = requestPublicOrigin(request);
  const code = url.searchParams.get("code");
  // A `token_hash` template passes the original `emailRedirectTo` along as
  // `rt`; it is a HINT (locale + next) validated below, never a target.
  const hint = parseRedirectToHint(
    url.searchParams.get("rt"),
    origin,
    routing.locales as readonly string[],
  );
  const locale = hint.locale ?? urlLocale;
  // Recovery requires a deliberate form POST (so do magiclink / email, below).
  // A scanner can follow the GET without spending the token. Only the locale
  // survives from rt.
  if (url.searchParams.getAll("type").includes("recovery")) {
    const recoveryLocale = toActiveLocale(locale);
    const token = !url.searchParams.has("error") && recoveryToken(url.searchParams);
    return token
      ? recoveryConfirmation(origin, recoveryLocale, token)
      : expiredRecovery(origin, recoveryLocale);
  }
  const nextParam = url.searchParams.get("next") ?? hint.next;
  const verification = parseEmailVerification(url.searchParams);
  const emailConfirmFlow = isEmailConfirmFlow(url.searchParams);
  // v1 OAuth trace id (see lib/auth/oauth-trace.ts). NOT a secret; safe to
  // log and to forward to /login on failure so the user can quote it back.
  const traceId = readOauthTraceId(url);
  const loginUrl = new URL(`/${locale}/auth/login`, origin);
  if (nextParam) loginUrl.searchParams.set("next", nextParam);
  if (traceId) loginUrl.searchParams.set("trace", traceId);

  // RECOVERY-COMPATIBLE TYPES (Codex P2, PR #4007): GoTrue verifies a recovery
  // token under `magiclink` and `email` too (RECOVERY_COMPATIBLE_TYPES), and
  // the `type` is caller-supplied. So a `magiclink` / `email` token_hash link
  // is NEVER verified on GET either: it gets the same confirmation form, and
  // only that form's same-origin POST spends the token. Signup, invite and
  // email_change cannot touch a recovery token and keep their GET path.
  if (url.searchParams.getAll("type").some(isRecoveryCompatibleType)) {
    const confirmLocale = toActiveLocale(locale);
    const token = !url.searchParams.has("error") && confirmableToken(url.searchParams);
    const fields =
      token &&
      confirmFormFields({
        token_hash: token.tokenHash,
        type: token.type,
        next: nextParam ?? undefined,
        flow: url.searchParams.get("flow") ?? parseRedirectToFlow(url.searchParams.get("rt"), origin) ?? undefined,
      });
    if (!fields) {
      const expired = new URL(`/${confirmLocale}/auth/login`, origin);
      if (nextParam) expired.searchParams.set("next", nextParam);
      expired.searchParams.set("error", "link_expired");
      return NextResponse.redirect(expired, 303);
    }
    return confirmationRedirect(origin, confirmLocale, fields);
  }

  // A bounce that carries an explicit ?error= is an OUTCOME, not a missing
  // code: `error=access_denied` is the person pressing Cancel/Deny on the
  // provider's consent screen — a deliberate choice, not a system fault — so
  // it must not fall through to the "missing sign-in code" system-error copy.
  // Safe diagnostics only: `error` + `error_code` are bounded identifiers;
  // `error_description` is free-form provider text and is deliberately NOT
  // logged (same convention as never logging the full request URL).
  const providerError = url.searchParams.get("error");
  if (providerError) {
    const errorCode = url.searchParams.get("error_code");
    console.info("[auth/callback] provider returned an explicit error", {
      locale,
      trace: traceId,
      error: providerError,
      errorCode,
    });
    // ALREADY SIGNED IN: `bad_oauth_state` arrives AFTER a successful sign-in when the
    // browser replays the provider step (Back into the account chooser, a
    // restored tab) — the state was spent by the sign-in that worked. Telling
    // a signed-in person "sign-in failed" is false; they go where they were
    // going. Without a session nothing changes: the error is shown as before.
    if (isReplayableProviderError(errorCode)) {
      try {
        const supabase = await createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          return NextResponse.redirect(new URL(getSafeReturnPath(nextParam, locale), origin));
        }
      } catch {
        // No readable session: fall through to the honest error below.
      }
    }
    // `access_denied` + `otp_expired` is a dead e-mail link, not a cancel —
    // the classifier keeps the two apart (lib/auth/email-confirm.ts).
    loginUrl.searchParams.set(
      "error",
      classifyAuthRedirectError({ error: providerError, errorCode }),
    );
    return NextResponse.redirect(loginUrl);
  }

  if (!code && !verification) {
    // On the e-mail confirmation return this is what a RE-SENT link does (see
    // classifyMissingCode): the address is confirmed, the person signs in.
    const outcome = classifyMissingCode(emailConfirmFlow);
    if (outcome === "missing_code") {
      console.error("[auth/callback] missing code in callback URL", {
        locale,
        trace: traceId,
      });
    } else {
      console.info("[auth/callback] confirmation link returned without a code", {
        locale,
        trace: traceId,
      });
    }
    loginUrl.searchParams.set("error", outcome);
    return NextResponse.redirect(loginUrl);
  }

  try {
    const supabase = await createClient();
    if (verification) {
      // token_hash path: GoTrue's single-use, expiring token is verified
      // here, so the session is created in THIS browser whatever device
      // started the signup. Nothing about PKCE is bypassed — no auth code
      // is involved on this path at all.
      const { error: verifyError } = await supabase.auth.verifyOtp({
        token_hash: verification.tokenHash,
        type: verification.type,
      });
      if (verifyError) {
        console.error("[auth/callback] verifyOtp failed", {
          locale,
          trace: traceId,
          type: verification.type,
          code: verifyError.code,
          status: verifyError.status,
          name: verifyError.name,
        });
        // Expired, already used, or never valid — the login page offers a
        // fresh link; a person who already confirmed simply signs in.
        loginUrl.searchParams.set("error", "link_expired");
        return NextResponse.redirect(loginUrl);
      }
    }
    const { error: exchangeError } = verification
      ? { error: null }
      : await supabase.auth.exchangeCodeForSession(code as string);
    if (exchangeError) {
      // Surface the non-secret Supabase error identifiers so the owner can
      // tell expired/already-used codes (`invalid_grant`) apart from PKCE
      // verifier cookie issues, network blips, etc. We deliberately do NOT
      // log the auth code, tokens, cookies, or the full request URL.
      console.error("[auth/callback] exchangeCodeForSession failed", {
        locale,
        trace: traceId,
        code: exchangeError.code,
        status: exchangeError.status,
        name: exchangeError.name,
        message: exchangeError.message,
      });

      // PKCE cookie race fallback: a concurrent token_revoke / cookie
      // overwrite can make exchangeCodeForSession abort locally before
      // posting to /token even though the SDK has already established a
      // valid session via other means (refresh, cached cookie). Check
      // getSession before giving up — if a real session is present we
      // proceed, exactly like a normal success. Verified safe: getSession
      // only reads existing cookies, never trusts client input.
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session) {
        // E-mail confirmation opened on ANOTHER device: GoTrue already
        // confirmed the address before redirecting here, and this browser
        // holds no PKCE verifier → "confirmed, sign in here", not a fault.
        loginUrl.searchParams.set(
          "error",
          classifyExchangeFailure(exchangeError, emailConfirmFlow),
        );
        return NextResponse.redirect(loginUrl);
      }
      console.warn(
        "[auth/callback] exchangeCodeForSession errored but getSession is valid — proceeding (PKCE race fallback)",
        { locale, trace: traceId },
      );
    }

    return await finishSignIn(supabase, {
      origin,
      locale,
      nextParam,
      traceId,
      loginUrl,
      verifyEmailFlow: isVerifyEmailFlow(url.searchParams),
      signupProof: emailConfirmFlow || verification?.type === "signup",
      googleInvitationProof:
        !exchangeError && !verification && !emailConfirmFlow && !isVerifyEmailFlow(url.searchParams),
    });
  } catch (e) {
    // Without this the bare catch silently swallowed every unexpected error
    // (env throws, fetch failures, etc.) and the user saw `error=callback`
    // with no signal in Vercel logs. Log the error message only — never the
    // request URL (it carries the auth code).
    console.error("[auth/callback] unexpected error during exchange", {
      trace: traceId,
      ...(e instanceof Error
        ? { name: e.name, message: e.message }
        : { value: String(e) }),
    });
    loginUrl.searchParams.set("error", "callback");
    return NextResponse.redirect(loginUrl);
  }
}

type SignInContext = {
  origin: string;
  locale: string;
  nextParam: string | null;
  traceId: string | null;
  loginUrl: URL;
  /** flow=verify_email: record the progressive mailbox proof. */
  verifyEmailFlow: boolean;
  /** A signup confirmation: record the mailbox proof (owner 2026-12-01). */
  signupProof: boolean;
  /** A clean PKCE exchange that is no e-mail flow: a Google identity may
   * record the invitation receipt (main, 20261204130000). Never on the
   * exchange fallback or a token_hash / confirm-form verification. */
  googleInvitationProof?: boolean;
  /** 303 on the confirm-form POST (a 307 would re-POST); default otherwise. */
  status?: 303;
};

/** After a session was established (PKCE exchange, token_hash verification on
 * GET for signup / invite / email_change, or the confirm-form POST for a
 * magic link): the mailbox proof, OAuth name repair, locale and destination.
 * Shared by GET and POST so both end exactly alike. */
async function finishSignIn(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ctx: SignInContext,
): Promise<NextResponse> {
  const { origin, locale, nextParam, traceId, loginUrl } = ctx;
  const redirect = (target: URL) =>
    ctx.status ? NextResponse.redirect(target, ctx.status) : NextResponse.redirect(target);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    console.error("[auth/callback] getUser returned no user after exchange", {
      locale,
      trace: traceId,
    });
    loginUrl.searchParams.set("error", "no_user");
    return redirect(loginUrl);
  }

  // This is only a hint to avoid an extra call for other providers. The
  // database verifies the provider, session and address itself, and records
  // a receipt only while a matching referral is live. Never attest a cached
  // session from the exchange fallback or call the no-argument email proof.
  if (ctx.googleInvitationProof && user.identities?.some((identity) => identity.provider === "google")) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- named overload pending migration
      await (supabase as any).rpc("confirm_my_email_v1", { p_invitation_google: true });
    } catch {
      // An unavailable proof does not block login or grant eligibility.
    }
  }

  // PROGRESSIVE EMAIL PROOF (flow=verify_email): the session just minted
  // from the mailed one-time link is the evidence; the database decides
  // (confirm_my_email_v1 checks the signed `amr` claim, the pending request
  // and that the address is still the live one). A failure never blocks
  // sign-in — the person is simply still unverified and is told so.
  let verifyResult: VerifyResultParam | null = null;
  if (ctx.verifyEmailFlow) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: vData, error: vError } = await (supabase as any).rpc(
      "confirm_my_email_v1",
    );
    verifyResult = vError ? "failed" : verifyOutcomeToParam(vData?.outcome);
    console.info("[auth/callback] email proof", { trace: traceId, result: verifyResult });
  } else if (ctx.signupProof) {
    // SIGNUP CONFIRMATION = MAILBOX PROOF (owner decision 2026-12-01): the
    // person clicked the mailed signup link. Recorded through the SAME
    // database door, which accepts only a session whose signed `amr` says
    // `email/signup` — never `email_confirmed_at` alone (auto-confirmed
    // accounts carry it too). Idempotent; a failure never blocks sign-in.
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: sData, error: sError } = await (supabase as any).rpc("confirm_my_email_v1");
      console.info("[auth/callback] signup confirmation proof", {
        trace: traceId,
        result: sError ? "failed" : verifyOutcomeToParam(sData?.outcome),
      });
    } catch {
      // The person stays unverified; the progressive proof still works.
    }
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("onboarded_at, locale, full_name, email")
    .eq("id", user.id)
    .single();

  // Social OAuth identity repair (lib/auth/oauth-display-name.ts): a
  // profile whose full_name is still the onboarding e-mail-local-part
  // default gets the provider's real name on a successful callback. The
  // decision is pure and pinned by tests; the writes below are own-row RLS
  // and compare-and-set on the exact stored value, so a human edit that
  // races this callback is never overwritten. Best-effort: a write failure
  // is logged and the sign-in proceeds.
  const profileRow = profile as { full_name?: string | null; email?: string | null } | null;
  const repair = decideOauthDisplayNameRepair({
    storedFullName: profileRow?.full_name,
    profileEmail: profileRow?.email,
    userEmail: user.email,
    userMetadata: (user.user_metadata ?? {}) as Record<string, unknown>,
  });
  if (repair.repair) {
    const { error: nameRepairError } = await supabase
      .from("profiles")
      .update({ full_name: repair.providerName })
      .eq("id", user.id)
      .eq("full_name", repair.syntheticName);
    if (nameRepairError) {
      console.warn("[auth/callback] OAuth display-name repair skipped after write failure", {
        trace: traceId,
        code: nameRepairError.code,
      });
    } else {
      // Keep the worker projection aligned when it carries the same
      // synthetic value (20260805090100 backfilled it from full_name). The
      // equality guard leaves a display name the person changed elsewhere
      // untouched.
      const { error: workerNameRepairError } = await supabase
        .from("workers")
        .update({ display_name: repair.providerName })
        .eq("profile_id", user.id)
        .eq("display_name", repair.syntheticName);
      if (workerNameRepairError) {
        console.warn("[auth/callback] worker OAuth display-name repair skipped", {
          trace: traceId,
          code: workerNameRepairError.code,
        });
      }
    }
  }

  // V8 W4-B item 2: honor the ACCOUNT language on a device that carries no
  // explicit choice. Priority (pinned by lib/auth/locale-preference.test.ts):
  // NEXT_LOCALE cookie > profiles.locale > the URL locale the middleware
  // derived from Accept-Language. When the profile preference wins, the
  // cookie is set so the choice sticks for every later navigation.
  // A NOT-yet-onboarded account never gets its URL locale overridden: its
  // profiles.locale is the signup-time DB default, not a human choice (the
  // onboarding wizard records the real one at completion).
  const jar = await cookies();
  const decision = resolvePostLoginLocale({
    cookieLocale: jar.get(LOCALE_COOKIE_NAME)?.value ?? null,
    profileLocale:
      (profile as { locale?: string | null } | null)?.locale ?? null,
    urlLocale: locale,
    onboarded: Boolean(profile?.onboarded_at),
  });
  const landingLocale = decision.locale;
  const withLocaleCookie = (res: NextResponse): NextResponse => {
    if (decision.overridden) {
      res.cookies.set(LOCALE_COOKIE_NAME, landingLocale, {
        // The SAME lifetime next-intl's middleware gives this cookie
        // (routing.localeCookie) — one truth for how long a choice lives.
        maxAge:
          (routing.localeCookie as { maxAge?: number }).maxAge ??
          60 * 60 * 24 * 365,
        path: "/",
        sameSite: "lax",
      });
    }
    return res;
  };

  // If onboarding is incomplete /onboarding still wins — the user
  // cannot usefully land on /dashboard/<anything> without a profile.
  // We attach the `next` query so onboarding completion can fall
  // back to it (when that hook is wired in a future PR).
  if (!profile?.onboarded_at) {
    const onboarding = new URL(`/${landingLocale}/onboarding`, origin);
    if (nextParam) onboarding.searchParams.set("next", nextParam);
    return withLocaleCookie(redirect(onboarding));
  }

  // THE RETRY AT THE NEXT SIGN-IN (P1, 2026-11-30): an onboarded person
  // whose partner invitation is still pending — a failed accept at the
  // onboarding finish, or an address proved only now (the mailbox-proof
  // return lands here) — gets it accepted through the same server helper.
  // Only a partner join_platform referral addressed to the verified address
  // and older than the account; never throws, never blocks sign-in. A
  // sign-in from an invitation LINK considers only that link's invitation.
  await retryInvitedAcceptanceAtSignIn(landingLocale, user.created_at ?? null, nextParam ?? null);

  // A `next` value carrying its OWN locale prefix is an explicit deep link
  // and keeps it; a bare path gets the landing locale prefixed.
  const safeNext = getSafeReturnPath(nextParam, landingLocale);
  console.info("[auth/callback] success", {
    locale,
    trace: traceId,
    onboarded: !!profile?.onboarded_at,
  });
  const destination = new URL(safeNext, origin);
  if (verifyResult) destination.searchParams.set(VERIFY_RESULT_PARAM, verifyResult);
  return withLocaleCookie(redirect(destination));
}

function expiredRecovery(origin: string, locale: string) {
  return NextResponse.redirect(new URL(`/${locale}/auth/forgot-password?error=link_expired`, origin), 303);
}

function recoveryConfirmation(origin: string, locale: string, token: string, notice?: string) {
  return confirmationRedirect(origin, locale, [["token_hash", token], ["type", "recovery"]], notice);
}

/** The scanner-safe confirm form (the forgot-password page renders it from
 * these exact query fields). A GET to it spends nothing. */
function confirmationRedirect(
  origin: string,
  locale: string,
  fields: ReadonlyArray<readonly [string, string]>,
  notice?: string,
) {
  const target = new URL(`/${locale}/auth/forgot-password`, origin);
  for (const [name, value] of fields) target.searchParams.append(name, value);
  if (notice) target.searchParams.set(CONFIRM_PAGE_ERROR_PARAM, notice);
  return NextResponse.redirect(target, {
    status: 303,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}

/** Only the confirm form posts here. Its GET already selected the locale.
 * Recovery never runs signup, Google, invitation or fallback-session logic;
 * a `magiclink` / `email` token (recovery-compatible, so it was never verified
 * on GET) ends in the shared post-sign-in logic. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ locale: string }> },
) {
  const { locale } = await params;
  return clearConfirmCsrf(await confirmPost(request, toActiveLocale(locale)));
}

async function confirmPost(request: Request, locale: string): Promise<NextResponse> {
  const origin = requestPublicOrigin(request);
  const form = await request.formData().catch(() => null);
  const formToken = form?.get(CONFIRM_CSRF_FIELD);
  if (!isSameOriginPost(request, origin, typeof formToken === "string" ? formToken : null)) {
    return NextResponse.redirect(new URL(`/${locale}/auth/login?error=callback`, origin), 303);
  }
  const confirmable = form && !form.has("error") ? confirmableToken(form) : null;
  if (form && confirmable && confirmable.type !== "recovery") {
    return emailLinkPost(form, origin, locale, confirmable.tokenHash, confirmable.type);
  }
  const token = form && !form.has("error") && recoveryToken(form);
  if (!token) return expiredRecovery(origin, locale);
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: token, type: "recovery" });
    if (!error && data?.session) {
      return NextResponse.redirect(new URL(`/${locale}/auth/reset-password`, origin), 303);
    }
    if (isVerifyRateLimited(error)) {
      return recoveryConfirmation(origin, locale, token, CONFIRM_PAGE_RATE_LIMITED);
    }
    if (error?.code === "otp_expired" || error?.code === "otp_disabled") {
      return expiredRecovery(origin, locale);
    }
  } catch {
    // Do not log credentials or label a transport failure as an expired link.
  }
  return recoveryConfirmation(origin, locale, token, CONFIRM_PAGE_RETRY);
}

/**
 * The confirm-form POST of a `magiclink` / `email` token_hash link (same-origin
 * already checked). Verifies with the link's own type, then lands exactly where
 * the GET used to: the shared post-sign-in logic, with 303s.
 *
 * RESIDUAL (documented in PR #4007): after `verifyOtp` (POST /verify, amr
 * `otp` for every type) a recovery token relabelled `magiclink` / `email`
 * cannot be told from a real magic link, so it lands on the post-sign-in
 * destination with a full session. That needs the same deliberate,
 * same-origin confirmation as recovery — the same class as the acknowledged
 * "full session after confirmation" limit. A link labelled `recovery` always
 * opens the reset form.
 */
async function emailLinkPost(
  form: FormData,
  origin: string,
  locale: string,
  tokenHash: string,
  type: "magiclink" | "email",
): Promise<NextResponse> {
  const rawNext = form.get("next");
  const rawFlow = form.get("flow");
  const fields = confirmFormFields({
    token_hash: tokenHash,
    type,
    next: typeof rawNext === "string" ? rawNext : undefined,
    flow: typeof rawFlow === "string" ? rawFlow : undefined,
  });
  if (!fields) return expiredRecovery(origin, locale);
  const nextParam = fields.find(([name]) => name === "next")?.[1] ?? null;
  const flow = fields.find(([name]) => name === "flow")?.[1] ?? null;
  const loginUrl = new URL(`/${locale}/auth/login`, origin);
  if (nextParam) loginUrl.searchParams.set("next", nextParam);
  try {
    const supabase = await createClient();
    let verifyError: { status?: number; code?: string; name?: string } | null = null;
    try {
      ({ error: verifyError } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type }));
    } catch {
      // Transport failure: the token was not spent; let the person retry.
      return confirmationRedirect(origin, locale, fields, CONFIRM_PAGE_RETRY);
    }
    if (verifyError) {
      if (isVerifyRateLimited(verifyError)) {
        return confirmationRedirect(origin, locale, fields, CONFIRM_PAGE_RATE_LIMITED);
      }
      console.error("[auth/callback] verifyOtp failed", {
        locale,
        trace: null,
        type,
        code: verifyError.code,
        status: verifyError.status,
        name: verifyError.name,
      });
      loginUrl.searchParams.set("error", "link_expired");
      return NextResponse.redirect(loginUrl, 303);
    }
    return await finishSignIn(supabase, {
      origin,
      locale,
      nextParam,
      traceId: null,
      loginUrl,
      verifyEmailFlow: isVerifyEmailFlow(new URLSearchParams(flow ? { flow } : {})),
      signupProof: flow === EMAIL_CONFIRM_FLOW,
      status: 303,
    });
  } catch (e) {
    console.error("[auth/callback] unexpected error after email link confirmation", {
      trace: null,
      ...(e instanceof Error ? { name: e.name, message: e.message } : { value: String(e) }),
    });
    loginUrl.searchParams.set("error", "callback");
    return NextResponse.redirect(loginUrl, 303);
  }
}

/** Accepted when ANY holds:
 *   • `Origin` is our public origin (every current browser's form POST);
 *   • `Origin: null` (the page's no-referrer policy) AND
 *     `Sec-Fetch-Site: same-origin`;
 *   • the double-submit pair matches — the httpOnly SameSite=Lax cookie the
 *     middleware set on the confirm page equals the hidden `csrf` field
 *     (constant-time). This is the path for Safari < 16.4, which sends
 *     `Origin: null` and no Sec-Fetch-Site. A cross-site POST carries no Lax
 *     cookie and cannot read it, so it can never present a pair.
 *  A foreign `Origin` is refused even with a matching pair.
 *
 *  WHAT THIS DOES NOT STOP: a page elsewhere cannot post the form, but anyone
 *  can send a person a link minted for ANOTHER account (theirs). Pressing
 *  Continue, or opening a signup link, then signs the person into that
 *  account. The token is opaque until it is spent, so the page cannot name the
 *  account first. Inherent to e-mailed links; signup links on `main` too. */
function isSameOriginPost(request: Request, origin: string, formToken: string | null): boolean {
  const o = request.headers.get("origin");
  if (o && o !== "null") return o === origin;
  if (request.headers.get("sec-fetch-site") === "same-origin") return true;
  const cookieToken = readCookieFromHeader(request.headers.get("cookie"), CONFIRM_CSRF_COOKIE);
  return confirmCsrfTokensMatch(cookieToken, formToken);
}

/** Single use: the confirm-page token cookie is cleared on every POST answer. */
function clearConfirmCsrf(res: NextResponse): NextResponse {
  res.cookies.set(CONFIRM_CSRF_COOKIE, "", { ...CONFIRM_CSRF_COOKIE_OPTIONS, maxAge: 0 });
  return res;
}
