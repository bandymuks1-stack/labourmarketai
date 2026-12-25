import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import * as query from "@/lib/auth/use-url-query";
import { LoginForm } from "@/components/app/login-form";
import { ResetPasswordForm } from "@/components/app/reset-password-form";

vi.mock("next-intl", () => ({
  useLocale: () => "lt",
  useTranslations: () => (key: string) => key,
}));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a", useRouter: () => ({}) }));
vi.mock("@/components/app/google-button", () => {
  function ProviderButton({ disabled, label }: { disabled?: boolean; label: string }) {
    return createElement("button", { type: "button", disabled }, label);
  }
  return { GoogleButton: ProviderButton, LinkedInButton: ProviderButton, FacebookButton: ProviderButton };
});
vi.mock("@/components/app/auth-legal-notice", () => ({ AuthLegalNotice: () => null }));
vi.mock("@/components/app/in-app-browser-notice", () => ({ InAppBrowserNotice: () => null }));
vi.mock("@/lib/invitations/signup-accept-action", () => ({}));
vi.mock("@/lib/supabase/client", () => ({}));

/**
 * Speed P0 (2026-11-12). The login page arrived with NO form in its HTML: the
 * form called `useSearchParams()`, which makes Next leave a component out of a
 * prerendered page. Mobile lab: the form painted at 6.9 s and pushed the
 * consent banner down (layout shift 0.154). After: 2.2 s and 0.
 */
describe("the login form is part of the server HTML", () => {
  const root = join(__dirname, "..", "..");
  const form = readFileSync(join(root, "components", "app", "login-form.tsx"), "utf8");
  const page = readFileSync(join(root, "app", "[locale]", "auth", "login", "page.tsx"), "utf8");
  const submitTag = /<button[^>]*\stype="submit"[^>]*>/;

  it("renders the POST form and waits for the URL before enabling sign-in or sign-up", () => {
    const providers = { linkedinEnabled: true, facebookEnabled: true };
    const html = renderToStaticMarkup(createElement<typeof providers>(LoginForm, providers));
    expect(html).toMatch(/<form[^>]*method="post"/);
    expect(html).toContain('type="email"');
    expect(html).toContain('type="password"');
    expect(html.match(submitTag)?.[0]).toContain(' disabled=""');
    for (const label of ["google_label", "continueWithLinkedIn", "continueWithFacebook"]) {
      expect(html).toContain('<button type="button" disabled="">' + label + "</button>");
    }
    expect(html).toContain("signup_link");
    expect(html).not.toContain("/auth/signup");
    // Password recovery is a plain link: it opens on a slow connection and
    // without JavaScript. The return path joins it once the address is read.
    // One link, by the password field (design-public-12): the second block repeated it.
    expect(html).toMatch(/<a[^>]*href="[^"]*\/auth\/forgot-password"[^>]*>forgot_password<\/a>/);
    expect(html.match(/\/auth\/forgot-password/g)).toHaveLength(1);
  });

  it("the form does not call useSearchParams()", () => {
    expect(form).not.toMatch(/import \{[^}]*useSearchParams[^}]*\} from "next\/navigation"/);
    expect(form).toContain("= useUrlQuery();");
  });

  it("the page renders the form directly, with no empty Suspense fallback", () => {
    expect(page).not.toContain("fallback={null}");
    expect(page).toContain("<LoginForm");
    expect(page).toContain("export const revalidate = 300;");
  });

  it.each([
    ["", "/auth/signup"],
    ["?next=%2Fdashboard%2Fjournal%3Fview%3Dweek", "/auth/signup?next=%2Flt%2Fdashboard%2Fjournal%3Fview%3Dweek"],
    ["?next=https%3A%2F%2Fexample.org", "/auth/signup?next=%2Flt%2Fdashboard"],
    // Invitation context: the link's own page and a focused Network invitation.
    ["?next=%2Flt%2Finvite%2Ftok_abc123", "/auth/signup?next=%2Flt%2Finvite%2Ftok_abc123"],
    ["?next=%2Flt%2Fdashboard%2Fnetwork%3Finvite%3Dtok_abc123", "/auth/signup?next=%2Flt%2Fdashboard%2Fnetwork%3Finvite%3Dtok_abc123"],
  ])("enables the sanitized sign-up target after reading %j", (search, href) => {
    const snapshot = vi.spyOn(query, "useUrlQuery").mockReturnValue({
      searchParams: new URLSearchParams(search),
      ready: true,
    });
    try {
      const html = renderToStaticMarkup(createElement(LoginForm));
      expect(html).toContain('href="' + href + '"');
      const submit = html.match(submitTag)?.[0];
      expect(submit).toBeDefined();
      expect(submit).not.toContain(' disabled=""');
      expect(html).toContain('<button type="button">google_label</button>');
    } finally {
      snapshot.mockRestore();
    }
  });

  it("text typed before React attaches is kept, not wiped by the query re-render", () => {
    expect(form).toContain("useTypedEarly([emailRef, setEmail], [passwordRef, setPassword]);");
    expect(form).toContain("ref={emailRef}");
    expect(form).toContain("ref={passwordRef}");
    const hook = readFileSync(join(root, "lib", "auth", "use-typed-early.ts"), "utf8");
    expect(hook, "before the browser paints and before any re-render").toContain("useLayoutEffect(() => {");
    expect(hook).toContain("const typed = field.current?.value;");
  });

  it("sign-up keeps early text the same way: one mechanism, no copy of it", () => {
    const signup = readFileSync(join(root, "components", "app", "signup-form.tsx"), "utf8");
    expect(signup).toContain("useTypedEarly([emailRef, setEmail], [passwordRef, setPassword], [confirmRef, setConfirm]);");
    for (const ref of ["emailRef", "passwordRef", "confirmRef"]) expect(signup).toContain(`ref={${ref}}`);
    for (const src of [form, signup]) expect(src).not.toContain("useLayoutEffect");
  });

  it("reset-password has no field to fill before React attaches (it checks the link first)", () => {
    // If its fields ever join the server HTML, they need useTypedEarly too.
    const html = renderToStaticMarkup(createElement(ResetPasswordForm));
    expect(html).toContain('role="status"');
    expect(html).not.toContain("<input");
  });

  it("the return path still goes through the open-redirect check", () => {
    expect(form).toContain("getSafeReturnPath(nextParam, locale)");
  });
});
