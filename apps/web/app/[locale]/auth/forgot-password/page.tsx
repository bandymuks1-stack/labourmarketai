import { authPageMetadata } from "@/lib/auth/auth-page-metadata";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ForgotPasswordForm } from "@/components/app/forgot-password-form";

export function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  return authPageMetadata(params, "forgotPassword");
}

export default async function ForgotPasswordPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A dead password-reset link lands here (auth/callback): say so above the
  // form that sends a new one. Existing copy, no new strings.
  const { error } = await searchParams;
  const expiredNotice =
    error === "link_expired"
      ? (await getTranslations({ locale, namespace: "auth.resetPassword" }))("invalid_body")
      : null;
  return <ForgotPasswordForm expiredNotice={expiredNotice} />;
}
