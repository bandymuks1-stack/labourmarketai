import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { isAuthConfirmPath } from "@/lib/telemetry/web-vitals";

/**
 * Review 2026-12-04 (Codex P2/P3): `/[locale]/auth/confirm` holds a live
 * one-time `token_hash` in its URL. It must not leave in a Referer, must not
 * stay in the address bar, must not be measured, and the page follows the
 * locale a same-origin `rt` names.
 */
const WEB = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
const PAGE = read("app/[locale]/auth/confirm/page.tsx");
const SCRUB = read("components/app/auth-confirm-url-scrub.tsx");
const BEACON = read("components/app/web-vitals-beacon.tsx");

describe("confirm page: the token never leaves in a Referer or stays in the URL", () => {
  it("its metadata sets referrer no-referrer", () => {
    expect(PAGE).toMatch(/referrer: "no-referrer"/);
  });
  it("the first client render drops the query from the address bar; the hidden fields already hold it", () => {
    expect(PAGE).toContain("<AuthConfirmUrlScrub />");
    expect(PAGE).toMatch(/<input key=\{`\$\{name\}-\$\{i\}`\} type="hidden" name=\{name\} value=\{value\} \/>/);
    expect(SCRUB).toContain('"use client"');
    expect(SCRUB).toContain('window.history.replaceState(window.history.state, "", window.location.pathname)');
  });
  it("no page-speed sample is taken there", () => {
    expect(BEACON).toContain("if (isAuthConfirmPath(window.location.pathname)) return;");
    expect(isAuthConfirmPath("/lt/auth/confirm")).toBe(true);
    expect(isAuthConfirmPath("/en/auth/confirm/")).toBe(true);
    expect(isAuthConfirmPath("/lt/auth/login")).toBe(false);
    expect(isAuthConfirmPath("/lt/dashboard/auth/confirm-x")).toBe(false);
  });
});

describe("confirm page: rate-limit notice and locale from rt", () => {
  it("shows the existing rate-limited notice on ?error=rate_limited", () => {
    expect(PAGE).toContain("query[CONFIRM_PAGE_ERROR_PARAM] === CONFIRM_PAGE_RATE_LIMITED");
    expect(PAGE).toContain('{t("errors.rateLimited")}');
    expect(PAGE).toContain('role="alert"');
  });
  it("moves to the locale a same-origin rt names (validated by parseRedirectToHint on the public origin)", () => {
    expect(PAGE).toContain("parseRedirectToHint(");
    expect(PAGE).toContain("headersPublicOrigin(await headers())");
    expect(PAGE).toMatch(/if \(rtLocale && rtLocale !== locale\) \{\s*redirect\(`\/\$\{rtLocale\}\/auth\/confirm\?/);
  });
});
