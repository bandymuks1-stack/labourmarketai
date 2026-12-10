import { VERIFY_EMAIL_FLOW } from "@/lib/auth/email-verification";

/**
 * Email-confirmation helpers (Train A slice 1, 2026-09-02).
 *
 * PURE — no Next.js imports — so every branch is unit-testable
 * (lib/auth/email-confirm.test.ts). Consumed by the auth callback route, the
 * signup form and the login form.
 *
 * WHY THIS EXISTS. Production "Confirm email" is ON (verified live
 * 2026-09-02): `signUp` returns NO session and the person must open a link.
 * Two things then have to hold that the PKCE-only callback could not give:
 *
 *  1. CROSS-DEVICE. The default Supabase link goes through GoTrue `/verify`,
 *     which confirms the address SERVER-SIDE and then redirects to our
 *     callback with `?code=`. A PKCE code can only be exchanged by the
 *     browser that started the signup (the verifier cookie lives there). A
 *     person who signs up on a laptop and opens the mail on a phone must not
 *     see "sign-in failed" — their address IS confirmed; they only need to
 *     sign in on this device. With the `token_hash` template (see
 *     docs/human-gates/email-delivery-gate.md) the callback verifies the
 *     token itself (`verifyOtp`) and the session is created on ANY device.
 *     Neither path weakens PKCE: `verifyOtp` is GoTrue's own single-use,
 *     expiring, hashed token — no secret is stored by us.
 *
 *  2. RESUME. A pending external authorization (an assistant's
 *     `/oauth/consent?authorization_id=…`) rides the `next` param through
 *     the email round trip inside `emailRedirectTo`, sanitised by the same
 *     `getSafeReturnPath` rules as every other redirect (internal path only,
 *     no nested next, no credential-shaped keys). The `authorization_id` is
 *     an opaque pending-request id, NOT an authorization code; GoTrue binds
 *     the decision to whoever is signed in and expires the request (measured
 *     10 min), so a stale id simply fails to resolve on the consent page.
 */

/** The e-mail OTP types the callback will verify. Closed allowlist — an
 *  unknown `type` is treated as "no verification present". */
export const EMAIL_OTP_TYPES = [
  "signup",
  "email",
  "recovery",
  "email_change",
  "magiclink",
  "invite",
] as const;
export type EmailOtpType = (typeof EMAIL_OTP_TYPES)[number];

/** Marker the signup form puts on `emailRedirectTo` so the callback can tell
 *  an e-mail confirmation return from a Google return. Bounded identifier,
 *  never a secret. */
export const EMAIL_CONFIRM_FLOW = "email_confirm";

/** GoTrue token hashes are hex; keep a generous but bounded shape so a
 *  malformed value never reaches the auth server. */
const TOKEN_HASH_RE = /^[A-Za-z0-9_-]{16,256}$/;

export type EmailVerification = {
  readonly tokenHash: string;
  readonly type: EmailOtpType;
};

/** `?token_hash=…&type=signup` → verification params, or null when either
 *  half is missing/invalid. The callback only calls `verifyOtp` on a non-null
 *  result. */
export function parseEmailVerification(
  params: URLSearchParams,
): EmailVerification | null {
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  if (!tokenHash || !type) return null;
  if (!TOKEN_HASH_RE.test(tokenHash)) return null;
  if (!(EMAIL_OTP_TYPES as readonly string[]).includes(type)) return null;
  return { tokenHash, type: type as EmailOtpType };
}

/** True when the callback URL carries the marker the signup form set. */
export function isEmailConfirmFlow(params: URLSearchParams): boolean {
  return params.get("flow") === EMAIL_CONFIRM_FLOW;
}

/**
 * The `emailRedirectTo` for signup / resend. ALWAYS carries a query string
 * (`flow=email_confirm`) so a `token_hash` e-mail template can append with
 * `&`; carries `next` only when the caller had a real destination (never the
 * dashboard fallback, which would be noise in every mail).
 */
export function buildEmailConfirmRedirectTo(
  origin: string,
  locale: string,
  nextPath: string | null | undefined,
): string {
  const url = new URL(`${origin.replace(/\/$/, "")}/${locale}/auth/callback`);
  url.searchParams.set("flow", EMAIL_CONFIRM_FLOW);
  if (nextPath) url.searchParams.set("next", nextPath);
  return url.toString();
}

/**
 * A `token_hash` template cannot know the locale or the `next` the signup
 * carried, but it CAN pass `{{ .RedirectTo }}` along verbatim as `rt`. When
 * that value is a same-origin URL we lift the locale from its path and the
 * `next` from its query; anything else is ignored. Never a redirect target
 * itself — only a hint the callback validates through `getSafeReturnPath`.
 */
export function parseRedirectToHint(
  rt: string | null | undefined,
  origin: string,
  knownLocales: readonly string[],
): { locale: string | null; next: string | null } {
  const none = { locale: null, next: null };
  if (!rt) return none;
  let parsed: URL;
  try {
    parsed = new URL(rt);
  } catch {
    return none;
  }
  if (parsed.origin !== origin) return none;
  const first = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
  const locale = knownLocales.includes(first) ? first : null;
  const next = parsed.searchParams.get("next");
  return { locale, next: next && next.length > 0 ? next : null };
}

/**
 * The sign-in `flow` marker our own `emailRedirectTo` carries. With a
 * `token_hash` template it arrives INSIDE `rt` ({{ .RedirectTo }}), not at the
 * top level. Read only from a same-origin `rt` and only from the closed list;
 * it chooses which existing proof door is asked, never what is proved.
 */
export function parseRedirectToFlow(rt: string | null | undefined, origin: string): string | null {
  if (!rt) return null;
  let parsed: URL;
  try {
    parsed = new URL(rt);
  } catch {
    return null;
  }
  if (parsed.origin !== origin) return null;
  const flow = parsed.searchParams.get("flow");
  return flow !== null && CONFIRM_FORM_FLOWS.includes(flow) ? flow : null;
}

/** Callback `?error=` outcomes the login form knows how to render. */
export type AuthRedirectOutcome =
  | "cancelled"
  | "link_expired"
  | "provider_error";

/**
 * GoTrue reports an expired / already-used e-mail link as
 * `error=access_denied&error_code=otp_expired` — the SAME `error` value a
 * person produces by pressing Cancel at Google. The `error_code` is what
 * tells them apart; without this a dead link read as "you cancelled".
 */
/**
 * Provider-round-trip errors that a REPLAY of an already-completed sign-in
 * produces: the OAuth state was spent by the sign-in that worked (GoTrue
 * `bad_oauth_state` — "OAuth state not found or expired"; flow_state_* for an
 * expired flow). When the browser already holds a valid session, the callback
 * sends the person on instead of reporting a failure. Any other error (a
 * cancel, a dead e-mail link) keeps its message whatever the session.
 */
export function isReplayableProviderError(errorCode: string | null): boolean {
  const code = (errorCode ?? "").toLowerCase();
  return code === "bad_oauth_state" || code === "flow_state_not_found" || code === "flow_state_expired";
}

export function classifyAuthRedirectError(input: {
  error: string | null;
  errorCode: string | null;
}): AuthRedirectOutcome {
  const code = (input.errorCode ?? "").toLowerCase();
  if (code === "otp_expired" || code === "otp_disabled") return "link_expired";
  if (input.error === "access_denied") return "cancelled";
  return "provider_error";
}

/** Exchange failures the login form renders after a failed `?code=`. */
export type ExchangeFailureOutcome = "exchange_failed" | "confirmed_sign_in";

/**
 * When the PKCE exchange fails BECAUSE THIS BROWSER HOLDS NO VERIFIER and the
 * return came from an e-mail confirmation, the address is already confirmed
 * (GoTrue confirmed it before redirecting) — the honest outcome is "signed up
 * elsewhere, sign in here", not a system fault. Any other failure keeps the
 * generic outcome. The verifier-missing signal is the auth-js error name or
 * GoTrue's own message; both are matched, neither is a secret.
 */
export function classifyExchangeFailure(
  error: { name?: string; message?: string; code?: string } | null | undefined,
  emailConfirmFlow: boolean,
): ExchangeFailureOutcome {
  if (!emailConfirmFlow || !error) return "exchange_failed";
  const name = (error.name ?? "").toLowerCase();
  const message = (error.message ?? "").toLowerCase();
  const verifierMissing =
    name === "authpkcecodeverifiermissingerror" ||
    /code verifier/.test(message) ||
    /both auth code and code verifier/.test(message);
  return verifierMissing ? "confirmed_sign_in" : "exchange_failed";
}

/** What the callback reports when it was reached with nothing to verify. */
export type MissingCodeOutcome = "missing_code" | "confirm_link_opened";

/**
 * A callback URL with no `?code=` and no `token_hash` normally means a broken
 * provider round trip. On the E-MAIL CONFIRMATION return it has an ordinary
 * cause: a RE-SENT confirmation link. The client library's `resend` carries no
 * PKCE code challenge, so the auth server confirms the address and returns
 * with the session in the URL fragment, which no server ever sees. The address
 * is then confirmed and the person only has to sign in — telling them "the
 * provider bounced back without a sign-in code" reports a fault that did not
 * happen. Nothing is granted here: the outcome only chooses the message, and
 * the copy says "most likely" because the server cannot see the proof.
 */
export function classifyMissingCode(emailConfirmFlow: boolean): MissingCodeOutcome {
  return emailConfirmFlow ? "confirm_link_opened" : "missing_code";
}

/** Seconds a person must wait before asking for another confirmation mail —
 *  mirrors GoTrue's default per-address e-mail rate limit so the UI never
 *  offers an action the server would refuse. */
export const RESEND_COOLDOWN_SECONDS = 60;

/**
 * Types whose GoTrue verification can SPEND A RECOVERY TOKEN (supabase/auth
 * internal/api/verify.go `verifyTokenHash`, read 2026-12-07): `recovery` and
 * `magiclink` both look up the recovery token, and `email` looks up the
 * confirmation OR the recovery token. The `type` in a link is caller-supplied,
 * so a recovery link relabelled `magiclink` / `email` verifies just the same.
 * Every one of these therefore needs the deliberate confirmation POST; none is
 * ever verified on GET (Codex P2, PR #4007).
 */
export const RECOVERY_COMPATIBLE_TYPES = ["recovery", "magiclink", "email"] as const;
export type RecoveryCompatibleType = (typeof RECOVERY_COMPATIBLE_TYPES)[number];

export function isRecoveryCompatibleType(type: unknown): type is RecoveryCompatibleType {
  return typeof type === "string" && (RECOVERY_COMPATIBLE_TYPES as readonly string[]).includes(type);
}

/** The confirm form carries exactly one token and one recovery-compatible
 * type, and never a PKCE `code`. Ambiguous or malformed values never reach Auth. */
export function confirmableToken(
  params: URLSearchParams | FormData,
): { tokenHash: string; type: RecoveryCompatibleType } | null {
  if (params.has("code")) return null;
  const hashes = params.getAll("token_hash");
  const types = params.getAll("type");
  if (hashes.length !== 1 || types.length !== 1) return null;
  const [hash] = hashes;
  const [type] = types;
  if (typeof hash !== "string" || !isRecoveryCompatibleType(type)) return null;
  const tokenHash = parseEmailVerification(new URLSearchParams({ token_hash: hash, type }))?.tokenHash;
  return tokenHash ? { tokenHash, type } : null;
}

/** The recovery form carries exactly one token and one type. Ignore unrelated
 * signup / invitation hints. Ambiguous or malformed values never reach Auth. */
export function recoveryToken(params: URLSearchParams | FormData): string | null {
  const token = confirmableToken(params);
  return token?.type === "recovery" ? token.tokenHash : null;
}

/** Sign-in flow markers a magic-link / email confirm form may carry on. */
const CONFIRM_FORM_FLOWS: readonly string[] = [EMAIL_CONFIRM_FLOW, VERIFY_EMAIL_FLOW];
const MAX_CONFIRM_NEXT_LENGTH = 2048;

/** Hidden fields of the confirm form. Recovery carries the token and type
 * only. A `magiclink` / `email` link also carries its `next` (validated again
 * by `getSafeReturnPath` after verification) and a closed-list `flow`, so the
 * POST lands where the GET would have. Never `rt`, `csrf` or `error`. */
export function confirmFormFields(
  query: Record<string, string | string[] | undefined>,
): Array<[string, string]> | null {
  if (query.code !== undefined) return null;
  const { token_hash, type, next, flow } = query;
  if (typeof token_hash !== "string" || typeof type !== "string") return null;
  const token = confirmableToken(new URLSearchParams({ token_hash, type }));
  if (!token) return null;
  const fields: Array<[string, string]> = [["token_hash", token.tokenHash], ["type", token.type]];
  if (token.type === "recovery") return fields;
  if (typeof next === "string" && next.length > 0 && next.length <= MAX_CONFIRM_NEXT_LENGTH) {
    fields.push(["next", next]);
  }
  if (typeof flow === "string" && CONFIRM_FORM_FLOWS.includes(flow)) fields.push(["flow", flow]);
  return fields;
}

/** The confirm page's notice param; separate rate limits from temporary failures. */
export const CONFIRM_PAGE_ERROR_PARAM = "error";
export const CONFIRM_PAGE_RATE_LIMITED = "rate_limited";
export const CONFIRM_PAGE_RETRY = "retry";

/**
 * GoTrue refused the verification for TOO MANY REQUESTS (HTTP 429,
 * `over_request_rate_limit`). The token was not looked at, so it is still
 * valid: the person goes back to the confirm page to press the button again
 * shortly — never to the "link expired" path, which would send them for a
 * new mail they do not need.
 */
export function isVerifyRateLimited(
  error: { status?: number; code?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return error.status === 429 || error.code === "over_request_rate_limit";
}
