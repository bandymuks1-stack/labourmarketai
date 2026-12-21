import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ForgotPasswordForm } from "@/components/app/forgot-password-form";
import { companyNeedPasswordLink } from "@/lib/staffing/company-need-auth-return";
import { Button } from "@/components/ui/Button";
import { AuthConfirmUrlScrub } from "@/components/app/auth-confirm-url-scrub";
import { authPageMetadata } from "@/lib/auth/auth-page-metadata";
import {
  CONFIRM_CSRF_FIELD,
  CONFIRM_CSRF_HEADER,
  wellFormedConfirmCsrfToken,
} from "@/lib/auth/confirm-csrf";
import {
  CONFIRM_PAGE_ERROR_PARAM,
  CONFIRM_PAGE_RATE_LIMITED,
  CONFIRM_PAGE_RETRY,
  confirmFormFields,
  parseRedirectToHint,
} from "@/lib/auth/email-confirm";
import { routing } from "@/lib/i18n/routing";
import { headersPublicOrigin } from "@/lib/mcp/public-origin";

/**
 * Landing of a password recovery token_hash link, and of a `magiclink` /
 * `email` one (GoTrue verifies a recovery token under those types too, so the
 * callback never verifies them on GET: RECOVERY_COMPATIBLE_TYPES).
 * A GET here spends NOTHING: mail scanners and link previewers prefetch GET
 * links, and a one-time token consumed by them would be a dead link for the
 * person. The single button POSTs the token and type (plus, for a magic link,
 * its `next` and closed-list `flow`) to `/[locale]/auth/callback`, which
 * verifies the token (`verifyOtp`) before opening the reset form (recovery) or
 * finishing the sign-in (magic link).
 *
 * THE TOKEN NEVER LEAVES IN A REFERER (review 2026-12-04): this page sends
 * no Referer (`referrer: "no-referrer"` here, and the same response header
 * for this path in next.config.ts, which covers the requests made before the
 * meta tag is read), and on the first client render the query is dropped from
 * the address bar (`AuthConfirmUrlScrub`); the hidden fields already hold it.
 * The form's POST then carries `Origin: null` + `Sec-Fetch-Site: same-origin`,
 * which the callback accepts as same-origin. A browser that sends no
 * Sec-Fetch-Site (Safari < 16.4) is accepted by the double-submit token: the
 * middleware set it in an httpOnly cookie and hands it here for the hidden
 * `csrf` field (lib/auth/confirm-csrf.ts).
 *
 * LOCALE FROM `rt`: a template can link one locale-neutral path; when the
 * mailed `rt` is a same-origin URL naming a known locale, the page moves to
 * that locale (a GET redirect, still spending nothing).
 */
type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const page = confirmFormFields(await searchParams) ? "confirm" : "forgotPassword";
  return { ...(await authPageMetadata(params, page)), referrer: "no-referrer" };
}

export default async function ForgotPasswordPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = await searchParams;
  // A clean visit, including a reload after the URL scrub, can only
  // request a new link. Never use an ambient session as recovery evidence.
  if (query.token_hash === undefined && query.type !== "recovery") {
    const expiredNotice = query.error === "link_expired"
      ? (await getTranslations({ locale, namespace: "auth.callback" }))("error_body")
      : null;
    const next = Object.keys(query).length === 1 && typeof query.next === "string" ? query.next : null;
    return <ForgotPasswordForm expiredNotice={expiredNotice} backHref={companyNeedPasswordLink("/auth/login", locale, next)} />;
  }
  const fields = confirmFormFields(query);
  if (!fields) redirect(`/${locale}/auth/forgot-password?error=link_expired`);

  const rt = typeof query.rt === "string" ? query.rt : null;
  const rtLocale = parseRedirectToHint(
    rt,
    headersPublicOrigin(await headers()),
    routing.locales as readonly string[],
  ).locale;
  if (rtLocale && rtLocale !== locale) {
    redirect(`/${rtLocale}/auth/forgot-password?${new URLSearchParams(fields).toString()}`);
  }

  const t = await getTranslations({ locale, namespace: "auth" });
  const csrfToken = wellFormedConfirmCsrfToken((await headers()).get(CONFIRM_CSRF_HEADER));
  const rateLimited = query[CONFIRM_PAGE_ERROR_PARAM] === CONFIRM_PAGE_RATE_LIMITED;
  const retry = query[CONFIRM_PAGE_ERROR_PARAM] === CONFIRM_PAGE_RETRY;

  return (
    <form
      data-recovery-confirm=""
      method="post"
      action={`/${locale}/auth/callback`}
      className="card-border flex flex-col gap-6 p-8"
    >
      <AuthConfirmUrlScrub />
      <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
        {t("confirm.headline")}
      </h1>
      {rateLimited ? (
        <p role="alert" className="text-sm text-state-danger" data-testid="auth-confirm-rate-limited">
          {t("errors.rateLimited")}
        </p>
      ) : null}
      {retry ? (
        <p role="alert" className="text-sm text-state-danger">
          {t("forgotPassword.error_generic")}
        </p>
      ) : null}
      {fields.map(([name, value], i) => (
        <input key={`${name}-${i}`} type="hidden" name={name} value={value} />
      ))}
      {csrfToken ? <input type="hidden" name={CONFIRM_CSRF_FIELD} value={csrfToken} /> : null}
      <Button type="submit">{t("confirm.submit_label")}</Button>
    </form>
  );
}
