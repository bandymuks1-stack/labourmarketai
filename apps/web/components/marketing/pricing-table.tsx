import { getLocale, getTranslations } from "next-intl/server";
import { TrackedCta } from "@/components/app/tracked-cta";
import { PlanRequest, type PlanRequestLabels } from "@/components/marketing/plan-request";
import { Link } from "@/lib/i18n/navigation";
import { countryOptionsForLocale } from "@/lib/location/country-options";
import { isOrderPlan, ORDER_PLANS } from "@/lib/staffing/request-doors";
import { EMPLOYER_SIGNUP_NEXT } from "@/lib/marketing/employer-markets";
import { getPlans, PLAN_SLUGS } from "@/lib/marketing/plans";
import { pricingCardOpen } from "@/lib/marketing/pricing-cards-core";
import { paidOrdersOpen } from "@/lib/legal/paid-terms";
import { readLiveOrdersOpen } from "@/lib/commercial/live-payments-flag";
import { readOrderablePaidPlanKeys } from "@/lib/billing/orderable-plans";
import { PAID_ORGANIZATION_PLAN_KEYS } from "@/lib/billing/plans";
import { paidOrganizationPlanDbSlug } from "@/lib/billing/plan-change-core";
import { PRICING_READINESS_STATE } from "@/lib/billing/readiness";
import { billingTrialEnabled, getBillingConfigFor } from "@/lib/billing/config";
import { isStripeActive } from "@/lib/billing/config-core";

const FREE_SIGNUP_HREF = `/auth/signup?next=${encodeURIComponent(EMPLOYER_SIGNUP_NEXT)}`;
const CTA_LINK =
  "inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-ink-500 px-5 py-2.5 text-center text-sm font-semibold text-text-primary transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

/**
 * /pricing — the owner's LAUNCH table (approved 2026-09-05):
 *
 *   €0          for getting started            1 active position (shown only
 *                                              while activation is open —
 *                                              the limit is enforced only
 *                                              where billing is armed)
 *   €95/month   START: organizations actively     no fixed limit on active positions
 *               hiring / building teams
 *   €495 / €995 BUSINESS / PREMIUM: the same, at a larger scale
 *   Special requirements?  contact us (no public tier, no price)
 *
 * The price FIGURE is read from `plans.price_eur_monthly` (the one home a
 * price has) and rendered only once PRICING_READINESS_STATE is
 * `owner_confirmed`; nothing here hard-codes a figure. Buying happens in the
 * organization's own account (server-bound to the organization, never from a
 * public page). While a paid card cannot be ordered online its button opens an order
 * request (plan, company, contact) that reaches the operator's queue; once it can, the
 * same request stays as the second action, for paying by invoice. The free card's
 * button goes to sign-up. That online payment is closed is said once, in the hero.
 */
export async function PricingTable() {
  const t = await getTranslations("pricing");
  const locale = await getLocale();
  const billing = getBillingConfigFor(null);
  // rows: null if Supabase unreachable in preview
  const [rows, liveOrdersOpen] = await Promise.all([getPlans(), readLiveOrdersOpen(billing.state)]);
  const confirmed = PRICING_READINESS_STATE === "owner_confirmed";
  const billingOn = isStripeActive(billing);
  const trialOn = billingTrialEnabled();
  const cardClass = "flex flex-col card-border p-6";
  // OI-189: every plan with an active, priced row is SHOWN, so the cards match
  // the intro's "four plans". The ORDER link needs more — price slot set,
  // billing armed, table confirmed — and is absent otherwise (deny by default).
  const tr = await getTranslations("landing.requestDoors");
  const requestLabels: PlanRequestLabels = {
    company: (await getTranslations("companyNeed"))("companyName"),
    email: tr("email"),
    phone: tr("phone"),
    optional: tr("optional"),
    country: tr("country"),
    countryChoose: tr("countryChoose"),
    send: tr("send"),
    sending: tr("sending"),
    receivedTitle: tr("receivedTitle"),
    receivedBody: tr("receivedBody"),
    invalid: tr("invalid"),
    limited: tr("limited"),
    unavailable: tr("unavailable"),
    close: (await getTranslations("waitlist"))("close"),
    signUp: t("ctaCreateAccount"),
  };
  const requestNotice = tr.rich("notice", {
    privacy: (chunks) => (
      <Link href="/legal/privacy" className="underline hover:text-text-primary">
        {chunks}
      </Link>
    ),
  });
  const countries = countryOptionsForLocale(locale).map((o) => ({ code: o.value, label: o.label }));
  const orderable = new Set(
    (liveOrdersOpen && paidOrdersOpen(billing) ? await readOrderablePaidPlanKeys() : [])
      .filter((k) => (PAID_ORGANIZATION_PLAN_KEYS as readonly string[]).includes(k))
      .map((k) => paidOrganizationPlanDbSlug(k)),
  );

  return (
    <section className="mx-auto grid max-w-container gap-6 px-6 pb-16 sm:px-12 lg:grid-cols-3">
      {PLAN_SLUGS.map((slug) => {
        const row = rows?.find((r) => r.slug === slug);
        // The plans table carries a name in LT and EN only. Every other locale
        // reads its own catalog name — a German reader was shown the English
        // DB name although `pricing.plans.<slug>.name` exists in German.
        const dbName =
          locale === "lt" ? row?.name_lt : locale === "en" ? row?.name_en : undefined;
        const name = dbName ?? t(`plans.${slug}.name`);
        // The free card's "1 active position" is enforced only where billing
        // is armed (open-needs-gate is permissive otherwise), so while online
        // activation is closed the card lists what a free organization really
        // gets today (owner approval 2026-11-12 (b)).
        const closedKey = `plans.${slug}.featuresClosed`;
        const features = (
          !(billingOn && confirmed) && t.has(closedKey as never)
            ? t.raw(closedKey as never)
            : t.raw(`plans.${slug}.features`)
        ) as string[];
        const open = pricingCardOpen({ slug, billingOn, confirmed, orderableSlugs: orderable });
        const price = confirmed && typeof row?.price_eur_monthly === "number" ? row.price_eur_monthly : null;

        return (
          <div key={slug} className={cardClass} data-testid={`pricing-plan-${slug}`} data-open={open ? "true" : "false"}>
            <p className="font-mono text-meta uppercase tracking-label text-text-muted">
              {name}
            </p>
            <p className="mt-2 text-sm text-text-secondary">
              {t(`plans.${slug}.tagline`)}
            </p>
            {/* Price slot: the DB figure (plans.price_eur_monthly) once the owner
                confirmed the table; otherwise the readiness copy and nothing
                else — never a fabricated placeholder. */}
            {price !== null ? (
              <p
                className="mt-5 font-display text-3xl font-bold tracking-tightest text-text-primary"
                data-testid={`pricing-price-${slug}`}
              >
                {price === 0 ? t("priceFree") : t("pricePerMonth", { price })}
              </p>
            ) : null}
            {/* Confirmed and closed: the line says only "without VAT", so a card with no
                payable figure (the free plan, an unread price) has nothing to say. */}
            {confirmed && !open && !price ? null : (
            <p
              className={price !== null ? "mt-2 text-meta leading-snug text-text-muted" : "mt-5 text-sm font-semibold leading-snug text-text-primary"}
              data-testid={`pricing-price-state-${slug}`}
              data-state={PRICING_READINESS_STATE}
            >
              {/* Confirmed prices while online payment is closed must not say
                  "activation happens in your organization account" (owner P0
                  2026-11-10): the closed state has its own sentence. */}
              {confirmed && !open
                ? t("priceState.owner_confirmed_closed")
                : t(`priceState.${PRICING_READINESS_STATE}` as never)}
            </p>
            )}

            <p className="mt-6 font-mono text-meta uppercase tracking-label text-text-muted">
              {t("featuresLabel")}
            </p>
            <ul className="mt-3 flex flex-1 flex-col gap-2 text-sm text-text-secondary">
              {features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <span
                    aria-hidden
                    className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-blue"
                  />
                  {f}
                </li>
              ))}
            </ul>

            {/* The 14-day trial is mentioned only where it is truly offered:
                the trial switched on, the paid card, billing armed and the table confirmed. */}
            {trialOn && billingOn && confirmed && open && price !== null && price > 0 ? (
              <p className="mt-3 text-meta leading-snug text-text-muted" data-testid={`pricing-trial-${slug}`}>
                {t("trialNote")}
              </p>
            ) : null}

            <div className="mt-6">
              {open ? (
                <TrackedCta
                  href={isOrderPlan(slug) ? `/dashboard/account?plan=${ORDER_PLANS[slug]}` : "/dashboard/account"}
                  ctaId={`pricing_plan_${slug}`}
                  className={CTA_LINK}
                  data-testid={`pricing-cta-${slug}`}
                >
                  {price === 0 ? t("ctaStartFree") : t("ctaSubscribe")}
                </TrackedCta>
              ) : isOrderPlan(slug) ? (
                <PlanRequest
                  plan={slug}
                  trigger={t("ctaOrder", { plan: name })}
                  labels={requestLabels}
                  countries={countries}
                  notice={requestNotice}
                  signUpHref={FREE_SIGNUP_HREF}
                />
              ) : (
                <TrackedCta
                  href={FREE_SIGNUP_HREF}
                  ctaId="pricing_plan_free_signup"
                  audience="companies"
                  className={CTA_LINK}
                  data-testid={`pricing-signup-${slug}`}
                >
                  {t("ctaCreateAccount")}
                </TrackedCta>
              )}
              {open && isOrderPlan(slug) ? (
                <div className="mt-2">
                  <PlanRequest
                    plan={slug}
                    trigger={t("ctaInvoice")}
                    secondary
                    labels={requestLabels}
                    countries={countries}
                    notice={requestNotice}
                    signUpHref={FREE_SIGNUP_HREF}
                  />
                </div>
              ) : null}
            </div>
          </div>
        );
      })}

      {/* Above the paid ceiling there is no automatic public tier — a
          conversation. Reuses the existing organization-need intake. */}
      <div className={`${cardClass} border-dashed`} data-testid="pricing-plan-individual">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("individual.name")}
        </p>
        <p className="mt-2 text-sm text-text-secondary">{t("individual.tagline")}</p>
        <p className="mt-5 text-sm font-semibold leading-snug text-text-primary">
          {t("individual.question")}
        </p>
        <p className="mt-3 flex-1 text-sm text-text-secondary">{t("individual.body")}</p>
        <div className="mt-6">
          <TrackedCta
            href="/company-need"
            ctaId="pricing_individual_need"
            audience="companies"
            className={CTA_LINK}
            data-testid="pricing-cta-individual"
          >
            {t("individual.cta")}
          </TrackedCta>
        </div>
      </div>
    </section>
  );
}
