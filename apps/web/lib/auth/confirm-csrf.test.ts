import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  CONFIRM_CSRF_COOKIE,
  CONFIRM_CSRF_COOKIE_OPTIONS,
  CONFIRM_CSRF_MAX_AGE_SECONDS,
  confirmCsrfTokensMatch,
  isLocaleAuthConfirmPath,
  newConfirmCsrfToken,
  readCookieFromHeader,
  wellFormedConfirmCsrfToken,
} from "./confirm-csrf";

describe("confirm-page double-submit token", () => {
  it("a fresh 256-bit hex token per call", () => {
    const a = newConfirmCsrfToken();
    const b = newConfirmCsrfToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    expect(wellFormedConfirmCsrfToken(a)).toBe(a);
  });

  it("matches only two identical well-formed tokens", () => {
    const t = newConfirmCsrfToken();
    expect(confirmCsrfTokensMatch(t, t)).toBe(true);
    expect(confirmCsrfTokensMatch(t, newConfirmCsrfToken())).toBe(false);
    expect(confirmCsrfTokensMatch(t, null)).toBe(false);
    expect(confirmCsrfTokensMatch(null, t)).toBe(false);
    expect(confirmCsrfTokensMatch("", "")).toBe(false);
    expect(confirmCsrfTokensMatch("abc", "abc")).toBe(false);
    expect(confirmCsrfTokensMatch(t.toUpperCase(), t.toUpperCase())).toBe(false);
  });

  it("the cookie is __Host-, httpOnly, Secure, SameSite=Lax, path /, ten minutes", () => {
    expect(CONFIRM_CSRF_COOKIE.startsWith("__Host-")).toBe(true);
    expect(CONFIRM_CSRF_COOKIE_OPTIONS).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    expect(CONFIRM_CSRF_MAX_AGE_SECONDS).toBe(600);
  });

  it("recognises only /<routed locale>/auth/forgot-password", () => {
    const locales = ["lt", "en"];
    expect(isLocaleAuthConfirmPath("/lt/auth/forgot-password", locales)).toBe(true);
    expect(isLocaleAuthConfirmPath("/en/auth/forgot-password/", locales)).toBe(true);
    expect(isLocaleAuthConfirmPath("/auth/forgot-password", locales)).toBe(false);
    expect(isLocaleAuthConfirmPath("/xx/auth/forgot-password", locales)).toBe(false);
    expect(isLocaleAuthConfirmPath("/lt/auth/forgot-password/x", locales)).toBe(false);
    expect(isLocaleAuthConfirmPath("/lt/auth/callback", locales)).toBe(false);
  });

  it("reads one named cookie from a Cookie header", () => {
    expect(readCookieFromHeader("a=1; __Host-lm-auth-confirm=xyz; b=2", CONFIRM_CSRF_COOKIE)).toBe("xyz");
    expect(readCookieFromHeader("a=1", CONFIRM_CSRF_COOKIE)).toBeNull();
    expect(readCookieFromHeader(null, CONFIRM_CSRF_COOKIE)).toBeNull();
    expect(readCookieFromHeader("x__Host-lm-auth-confirm=no", CONFIRM_CSRF_COOKIE)).toBeNull();
  });
});

describe("wiring: the middleware sets the pair, the page renders the field", () => {
  const WEB = join(__dirname, "..", "..");
  const MW = readFileSync(join(WEB, "middleware.ts"), "utf8");
  const PAGE = readFileSync(join(WEB, "app/[locale]/auth/forgot-password/page.tsx"), "utf8");

  it("middleware: GET of the confirm path only, header replaced, cookie on the non-redirect response", () => {
    expect(MW).toMatch(/function confirmCsrfTokenFor\(request: NextRequest\): string \| null \{\s*if \(request\.method !== "GET"\) return null;/);
    expect(MW).toContain('if (!request.nextUrl.searchParams.has("token_hash")) return null;');
    expect(MW).toContain('intlResponse.headers.set("Cache-Control", "private, no-store")');
    expect(MW).toContain('intlResponse.headers.set("Referrer-Policy", "no-referrer")');
    expect(MW).toContain("headers.set(CONFIRM_CSRF_HEADER, token)");
    expect(MW).toMatch(/if \(confirmCsrfToken\) request = withConfirmCsrfHeader\(request, confirmCsrfToken\);\s*const intlResponse = intl\(withGateHeaders\(request\)\);/);
    expect(MW).toMatch(/intlResponse\.cookies\.set\(CONFIRM_CSRF_COOKIE, confirmCsrfToken, \{\s*\.\.\.CONFIRM_CSRF_COOKIE_OPTIONS,\s*maxAge: CONFIRM_CSRF_MAX_AGE_SECONDS,/);
  });

  it("page: the hidden csrf field carries the middleware's token, validated", () => {
    expect(PAGE).toContain("wellFormedConfirmCsrfToken((await headers()).get(CONFIRM_CSRF_HEADER))");
    expect(PAGE).toContain('<input type="hidden" name={CONFIRM_CSRF_FIELD} value={csrfToken} />');
  });
});
