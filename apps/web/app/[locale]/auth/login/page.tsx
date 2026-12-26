import { authPageMetadata } from "@/lib/auth/auth-page-metadata";
import { setRequestLocale } from "next-intl/server";
import { LoginForm } from "@/components/app/login-form";
import { getEnabledProviders } from "@/lib/auth/enabled-providers";
import { companyNeedPasswordLink } from "@/lib/staffing/company-need-auth-return";

/** Keep the provider settings on their five-minute cache. The recovery
 *  link in the initial HTML is specific to this request. */
export const revalidate = 300;

/** Login page. The form is in the server HTML: it reads `?next=…` through
 *  `useUrlQuery` (lib/auth/use-url-query.ts), which does not make Next drop
 *  the component from the prerender the way `useSearchParams()` did.
 *
 *  Provider flags are fetched HERE (server) from the auth server's own
 *  settings endpoint and passed down as plain booleans — the client form
 *  never guesses which providers exist (§18: never advertise a sign-in
 *  button the auth server cannot complete). */
export function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  return authPageMetadata(params, "login");
}

export default async function LoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  // A native click can precede hydration. Pass only the bounded public choices
  // accepted by the recovery page, never the original query or a free-text draft.
  const next = Object.keys(query).length === 1 && typeof query.next === "string" ? query.next : null;
  const initialForgotHref = companyNeedPasswordLink("/auth/forgot-password", locale, next);
  const providers = await getEnabledProviders();
  return (
    <LoginForm
      initialForgotHref={initialForgotHref}
      linkedinEnabled={providers.linkedin_oidc}
      facebookEnabled={providers.facebook}
    />
  );
}
