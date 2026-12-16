import "server-only";

import { getLocale, getTranslations } from "next-intl/server";

import { PAID_SERVICES_TERMS } from "@/lib/billing/paid-terms-core";
import { isPaidTermsPublished } from "@/lib/legal/paid-terms";
import type { PaidTermsConsentLabels } from "@/components/marketing/test-checkout-button";

/**
 * The two checkout declarations' copy (OI-188), resolved on the server for
 * the client checkout button — the namespace never reaches the client
 * message tree.
 */
export async function paidTermsConsentLabels(): Promise<PaidTermsConsentLabels> {
  const [t, locale] = await Promise.all([getTranslations("paidTermsConsent"), getLocale()]);
  return {
    locale,
    // localePrefix "always": the terms page lives under the reader's locale.
    // null while the text is not published: never a link to a 404.
    termsHref: isPaidTermsPublished() ? `/${locale}${PAID_SERVICES_TERMS.path}` : null,
    terms: t("terms", { version: PAID_SERVICES_TERMS.version }),
    termsLink: t("termsLink"),
    business: t("business"),
    required: t("required"),
  };
}
