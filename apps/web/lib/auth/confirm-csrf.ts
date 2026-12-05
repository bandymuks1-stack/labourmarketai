/**
 * Double-submit token for the e-mail link confirm form (`/[locale]/auth/forgot-password`
 * → POST `/[locale]/auth/callback`).
 *
 * WHY (review 2026-12-04): the confirm page sends no Referer, so its POST
 * carries `Origin: null`. Current browsers add `Sec-Fetch-Site: same-origin`,
 * which the callback accepts; Safari before 16.4 sends no Sec-Fetch-Site, and
 * the person's press was refused as cross-origin. The middleware therefore
 * gives every confirm page view a fresh random token — in an httpOnly,
 * SameSite=Lax, Secure cookie AND (through a request header only the
 * middleware sets) in a hidden field. A cross-site form cannot read the cookie
 * and a cross-site POST does not carry a Lax cookie, so a matching pair can
 * only come from our own page. The token is single-use: the callback clears
 * the cookie on every POST it answers.
 *
 * Edge- and Node-safe: Web Crypto + plain string compare, no node:crypto.
 */

/** `__Host-`: Secure, path=/, no Domain — a sibling subdomain cannot plant it. */
export const CONFIRM_CSRF_COOKIE = "__Host-lm-auth-confirm";
/** The hidden form field the confirm page renders. */
export const CONFIRM_CSRF_FIELD = "csrf";
/** Request header the middleware sets for the page; an inbound one is replaced. */
export const CONFIRM_CSRF_HEADER = "x-lm-auth-confirm-csrf";
/** Ten minutes: long enough to open the mail and press, short enough to die. */
export const CONFIRM_CSRF_MAX_AGE_SECONDS = 600;

const TOKEN_RE = /^[0-9a-f]{64}$/;

/** 32 random bytes, hex. */
export function newConfirmCsrfToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A well-formed token, or null. */
export function wellFormedConfirmCsrfToken(value: string | null | undefined): string | null {
  return typeof value === "string" && TOKEN_RE.test(value) ? value : null;
}

/** Constant-time equality of two well-formed tokens; anything malformed is false. */
export function confirmCsrfTokensMatch(
  cookieToken: string | null | undefined,
  formToken: string | null | undefined,
): boolean {
  const a = wellFormedConfirmCsrfToken(cookieToken);
  const b = wellFormedConfirmCsrfToken(formToken);
  if (!a || !b) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The cookie options, one truth for set and clear. */
export const CONFIRM_CSRF_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  path: "/",
} as const;

/** `/<locale>/auth/forgot-password` (optional trailing slash) for a routed locale. */
export function isLocaleAuthConfirmPath(pathname: string, locales: readonly string[]): boolean {
  const m = /^\/([^/]+)\/auth\/forgot-password\/?$/.exec(pathname);
  return Boolean(m && locales.includes(m[1]));
}

/** The named cookie's value from a raw `Cookie` request header. */
export function readCookieFromHeader(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}
