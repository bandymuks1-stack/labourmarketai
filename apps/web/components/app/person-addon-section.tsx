import { getLocale, getTranslations } from "next-intl/server";

import { PersonAddOnOrderBox } from "@/components/app/person-addon-order-box";
import { PersonAddOnWithdraw } from "@/components/app/person-addon-withdraw";
import type { PersonAddOnAccount } from "@/lib/billing/person-addon-account";
import { personAddOnName } from "@/lib/billing/person-addons-core";
import { formatInvoiceAmount } from "@/lib/billing/org-invoices-core";
import { getPersonAddOn } from "@/lib/commercial/plan-catalogue";
import { PLATFORM_OPERATOR } from "@/lib/legal/entity-identity";
import { dateLocale } from "@/lib/time/display";

/**
 * The person's own add-ons inside the account billing section (FN-7.31): the
 * order boxes and the withdrawal from what they bought. The section renders it
 * only when there is one of them, which is nobody while nothing is sold.
 */
export async function PersonAddOnSection({ account }: { account: PersonAddOnAccount }) {
  const [t, locale] = await Promise.all([getTranslations("personAddOns"), getLocale()]);
  const nameOf = (labelKey: string) => personAddOnName(labelKey, (key) => t(key as never));
  const day = new Intl.DateTimeFormat(dateLocale(locale), { dateStyle: "long", timeZone: "UTC" });
  const { address } = PLATFORM_OPERATOR;

  return (
    <div className="mt-2 flex flex-col gap-3" data-testid="person-addons">
      {account.withdrawable.map((c) => {
        const name = nameOf(getPersonAddOn(c.planKey)?.labelKey ?? c.planKey);
        return (
          <div key={c.id} className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-text-primary">{name}</p>
            {c.until ? (
              <p className="text-sm text-text-secondary">{t("withdraw.until", { date: day.format(c.until) })}</p>
            ) : null}
            <PersonAddOnWithdraw
              contractId={c.id}
              locale={locale}
              waiting={c.waiting}
              labels={{
                open: t("withdraw.open"),
                question: t("withdraw.question", { addOn: name, email: account.email }),
                confirm: t("withdraw.confirm"),
                keep: t("withdraw.keep"),
                retry: t("withdraw.retry"),
                done: t("withdraw.done"),
                doneNoCharge: t("withdraw.doneNoCharge"),
                pending: t("withdraw.pending"),
                receiptMissing: t("withdraw.receiptMissing"),
                over: t("withdraw.over"),
                error: t("withdraw.error"),
              }}
            />
          </div>
        );
      })}
      {account.offers.map(({ addOn, terms, text, options }) => (
        <PersonAddOnOrderBox
          key={addOn.slug}
          slug={addOn.slug}
          locale={locale}
          terms={{ version: terms.version, href: `/${locale}${terms.path}` }}
          statements={{
            product: text.products[addOn.slug],
            withdrawalRight: text.withdrawalRight,
            acceptTerms: text.acceptTerms,
            immediateStart: text.immediateStart,
          }}
          labels={{
            name: nameOf(addOn.labelKey),
            period: t("period"),
            options: options.map((o) => ({
              interval: o.interval,
              price: t(o.interval === "year" ? "perYear" : "perMonth", {
                price: formatInvoiceAmount(o.grossCents, o.currency, locale) ?? "",
              }),
            })),
            renews: t("renews"),
            seller: t("seller"),
            sellerLines: [
              PLATFORM_OPERATOR.name,
              t("companyCode", { code: PLATFORM_OPERATOR.companyCode }),
              t("vatCode", { code: PLATFORM_OPERATOR.vatCode }),
              address.street, address.city, address.country,
              PLATFORM_OPERATOR.businessEmail,
            ],
            termsLink: t("termsLink"),
            order: t("order"),
            error: t("error"),
            refusals: {
              subscription_exists: t("alreadyHeld"),
              checkout_open_for_other_plan: t("openElsewhere"),
              terms_version_stale: t("termsStale"),
            },
          }}
        />
      ))}
    </div>
  );
}
