import { getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { authPageMetadata } from "@/lib/auth/auth-page-metadata";
import { confirmFormFields } from "@/lib/auth/email-confirm";

/**
 * Landing of every token_hash auth mail (signup, magic link, recovery, …).
 * A GET here spends NOTHING: mail scanners and link previewers prefetch GET
 * links, and a one-time token consumed by them would be a dead link for the
 * person. The single button POSTs the mailed params to `/[locale]/auth/callback`,
 * which verifies the token (`verifyOtp`) and routes exactly as before.
 */
export function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  return authPageMetadata(params, "confirm");
}

export default async function AuthConfirmPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const fields = confirmFormFields(await searchParams);
  if (!fields) redirect(`/${locale}/auth/login?error=missing_code`);
  const t = await getTranslations({ locale, namespace: "auth.confirm" });

  return (
    <form
      method="post"
      action={`/${locale}/auth/callback`}
      className="card-border flex flex-col gap-6 p-8"
    >
      <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
        {t("headline")}
      </h1>
      {fields.map(([name, value], i) => (
        <input key={`${name}-${i}`} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit">{t("submit_label")}</Button>
    </form>
  );
}
