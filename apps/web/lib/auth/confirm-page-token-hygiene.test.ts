import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ForgotPasswordPage from "@/app/[locale]/auth/forgot-password/page";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-lm-auth-confirm-csrf": "ab".repeat(32) }),
}));
vi.mock("@/lib/mcp/public-origin", () => ({ headersPublicOrigin: () => "https://labourmarket.ai" }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getTranslations: async ({ namespace }: { namespace: string }) => (key: string) => namespace + "." + key,
}));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(path); } }));
vi.mock("next-intl", () => ({
  useLocale: () => "lt",
  useTranslations: (namespace: string) => (key: string) => namespace + "." + key,
}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
const { createClient } = vi.hoisted(() => ({
  createClient: vi.fn(() => ({ auth: {
    getSession: vi.fn(async () => ({ data: { session: { user: { id: "unrelated" } } } })),
    resetPasswordForEmail: vi.fn(),
  } })),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient }));

/**
 * Review 2026-12-04 (Codex P2/P3): `/[locale]/auth/forgot-password` holds a live
 * one-time `token_hash` in its URL. It must not leave in a Referer, must not
 * stay in the address bar, must not be measured, and the page follows the
 * locale a same-origin `rt` names.
 */
const WEB = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
const PAGE = read("app/[locale]/auth/forgot-password/page.tsx");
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
    expect(PAGE).toContain('data-recovery-confirm=""');
    expect(BEACON).toContain('if (document.querySelector("[data-recovery-confirm]")) return;');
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
    expect(PAGE).toMatch(/if \(rtLocale && rtLocale !== locale\) \{\s*redirect\(`\/\$\{rtLocale\}\/auth\/forgot-password\?/);
  });
});

describe("recovery pages render the intended action", () => {
  const params = Promise.resolve({ locale: "lt" });
  const token_hash = "cd".repeat(32);
  const link = { token_hash, type: "recovery" };

  it("only the ordinary request form's login link can carry the bounded public need", async () => {
    const base = "/lt/company-need";
    const safe = `${base}?number_of_workers=8&engagement=subcontracting&from=companies_need_subcontracting`;
    const next = `${safe}&description=private-note&expected_duration=private-duration&token=private-value`;
    const render = async (query: Record<string, string | string[] | undefined>) =>
      renderToStaticMarkup(await ForgotPasswordPage({ params, searchParams: Promise.resolve(query) }));
    const ordinary = await render({ next });
    expect(ordinary).toContain(`href="/auth/login?next=${encodeURIComponent(safe)}"`);
    expect(ordinary).not.toContain("private-");
    for (const query of [
      { next, error: "link_expired" }, { next: [next, next] }, { next: "/lt/invite/private-value" },
      { next: "/en/company-need" }, { next: "//example.invalid" }, { next: `${base}#private-fragment` },
    ]) {
      expect(await render(query)).toContain('href="/auth/login"');
    }
    for (const workers of ["1000", "1001", "100000"]) {
      const bounded = base + "?number_of_workers=" + workers;
      const back = await render({ next: bounded + "&description=private-note&token=private-value" });
      expect(back).toContain('href="/auth/login?next=' + encodeURIComponent(bounded) + '"');
      expect(back).not.toContain("private-");
    }
    const invalid = await render({ next: `${base}?number_of_workers=100001&engagement=unknown&from=private-id` });
    expect(invalid).toContain(`href="/auth/login?next=${encodeURIComponent(base)}"`);
    const confirm = await render({ ...link, next });
    expect(confirm).not.toMatch(/company-need|private-|name="next"/);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("a direct link can change only to a known local locale and carries no signup intent", async () => {
    const searchParams = Promise.resolve({ ...link, rt: "https://labourmarket.ai/en/auth/reset-password?next=/invite" });
    await expect(ForgotPasswordPage({ params, searchParams })).rejects.toThrow(
      `/en/auth/forgot-password?token_hash=${token_hash}&type=recovery`,
    );
  });

  it("renders a native POST with just the recovery fields and the server's own token", async () => {
    const searchParams = Promise.resolve({
      ...link, next: "/signup", csrf: "query-value", rt: "https://other.example/en", error: "retry",
    });
    const html = renderToStaticMarkup(await ForgotPasswordPage({ params, searchParams }));
    expect(html).toContain('action="/lt/auth/callback"');
    expect(html).toContain('method="post"');
    expect(html).toContain(`name="token_hash" value="${token_hash}"`);
    expect(html).toContain('name="type" value="recovery"');
    expect(html).toContain(`name="csrf" value="${"ab".repeat(32)}"`);
    expect(html).toContain("auth.forgotPassword.error_generic");
    expect(html).not.toMatch(/signup|query-value|other\.example/);
  });

  it("a clean reload shows only the ordinary request form without an automatic send", async () => {
    const form = await ForgotPasswordPage({ params, searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(form);
    expect(html).toContain('type="email"');
    expect(html).not.toMatch(/type="password"|token_hash|data-recovery-confirm/);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("a mixed recovery and PKCE link never renders a confirmation form", async () => {
    const searchParams = Promise.resolve({ ...link, code: "unrelated" });
    await expect(ForgotPasswordPage({ params, searchParams })).rejects.toThrow(
      "/lt/auth/forgot-password?error=link_expired",
    );
  });

  it("explains a dead recovery link only when the callback returned that outcome", async () => {
    for (const error of ["link_expired", "other", undefined]) {
      const form = await ForgotPasswordPage({ params, searchParams: Promise.resolve({ error }) });
      expect(renderToStaticMarkup(form).includes("auth.callback.error_body")).toBe(error === "link_expired");
    }
  });
});
