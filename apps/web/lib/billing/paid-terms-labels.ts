import "server-only";

import { EU_COUNTRIES } from "@/lib/billing/sale-record-core";
import { countryOptionsForLocale } from "@/lib/location/country-options";
import { getLocale, getTranslations } from "next-intl/server";

import { CHECKOUT_WINDOW_MINUTES } from "@/lib/billing/checkout-operations-core";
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
    countries: countryOptionsForLocale(locale).filter(({ value }) => EU_COUNTRIES.has(value)),
    addVat: t("addVat"),
    billingAddress: t("billingAddress"),
    country: t("country"),
    street: t("street"),
    city: t("city"),
    postCode: t("postCode"),
    vatNumber: t("vatNumber"),
    vatHint: t("vatHint"),
    vatError: t("vatError"),
    replaceVat: t("replaceVat"),
    checkoutError: t("checkoutError"),
    changeError: t("changeError"),
    vatUnavailable: t("vatUnavailable"),
    vatCorrection: t("vatCorrection"),
    pendingDowngrade: t("pendingDowngrade"),
    scheduleUnknown: t("scheduleUnknown"),
    vatUnconfirmed: t("vatUnconfirmed"),
    vatContinue: t("vatContinue"),
    refusals: {
      live_not_enabled: t("liveNotEnabled"),
      subscription_exists: t("subscriptionExists"),
      terms_version_stale: t("termsStale"),
      billing_tax_payment_open: t("billingTaxChanged", { minutes: CHECKOUT_WINDOW_MINUTES }),
    },
  };
}
