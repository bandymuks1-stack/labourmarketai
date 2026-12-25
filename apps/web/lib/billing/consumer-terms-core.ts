/**
 * CONSUMER purchase rules for person add-ons (OI-197) — PURE core. No IO.
 *
 * A person add-on is a distance contract with a consumer (Directive
 * 2011/83/EU). Before an order the buyer gets the pre-contract information
 * with the GROSS price, accepts the consumer terms, and, because the service
 * starts at once, expressly asks for that start inside the withdrawal period
 * (Art. 7(3)). The right of withdrawal itself is never waived here: 14 days.
 *
 * SWITCHED OFF. `CONSUMER_TERMS` is null until the lawyer-approved consumer
 * text exists; every consumer order is then refused with
 * `consumer_checkout_not_offered`. Publishing the text = filling this constant
 * (slug, version, sha256, path) in the PR that publishes the page.
 */
import { personAddOnDisplayPrice } from "@/lib/commercial/person-addon-prices";
import { PLATFORM_OPERATOR } from "@/lib/legal/entity-identity";

export interface ConsumerTerms {
  readonly slug: string;
  readonly version: string;
  readonly documentSha256: string;
  readonly path: string;
}

/** The consumer terms in force. null = no consumer order is possible. */
export const CONSUMER_TERMS: ConsumerTerms | null = null as ConsumerTerms | null;

/**
 * The approved statements the order box shows in one language, beside the
 * price. They are the lawyer's text, never written in code or in the message
 * catalogues.
 */
export interface ConsumerOrderText {
  /** The CONSUMER_TERMS version these statements were approved with. */
  readonly termsVersion: string;
  /** The acceptance of the terms (checkbox). */
  readonly acceptTerms: string;
  /** The 14-day right of withdrawal and how to use it. */
  readonly withdrawalRight: string;
  /** The express request to start within the withdrawal period (checkbox). */
  readonly immediateStart: string;
  /** What the buyer gets, per add-on slug. */
  readonly products: Readonly<Record<string, string>>;
}

/** Approved order statements per page locale. Empty = the order box never opens. */
export const CONSUMER_ORDER_TEXTS: Readonly<Record<string, ConsumerOrderText>> = {};

/**
 * The approved statements for this add-on in the reader's OWN language, or null
 * when any of them is missing or belongs to another version of the terms. No
 * fallback to another language: a buyer must be able to read what they accept.
 */
export function consumerOrderText(input: {
  readonly terms: ConsumerTerms | null;
  readonly texts: Readonly<Record<string, ConsumerOrderText>>;
  readonly locale: string | null;
  readonly slug: string;
}): ConsumerOrderText | null {
  const own = (key: string | null, of: object) => key !== null && Object.prototype.hasOwnProperty.call(of, key);
  if (!input.terms || !own(input.locale, input.texts)) return null;
  const text = input.texts[input.locale!];
  if (text.termsVersion !== input.terms.version || !own(input.slug, text.products)) return null;
  const said = [text.acceptTerms, text.withdrawalRight, text.immediateStart, text.products[input.slug]];
  return said.every((v) => typeof v === "string" && v.trim().length > 0) ? text : null;
}

export type ConsumerRejectReason =
  | "consumer_checkout_not_offered"
  | "terms_not_accepted"
  | "terms_version_stale"
  | "immediate_start_required";

export type ConsumerAcceptanceVerdict =
  | { readonly ok: true; readonly terms: ConsumerTerms }
  | { readonly ok: false; readonly status: number; readonly reason: ConsumerRejectReason };

/** Server verdict on a consumer order. Only literal `true` counts as the request to start now. */
export function evaluateConsumerAcceptance(input: {
  readonly terms: ConsumerTerms | null;
  readonly acceptedTermsVersion?: string | null;
  readonly immediateStartRequested?: unknown;
}): ConsumerAcceptanceVerdict {
  if (!input.terms) return { ok: false, status: 403, reason: "consumer_checkout_not_offered" };
  if (!input.acceptedTermsVersion) return { ok: false, status: 400, reason: "terms_not_accepted" };
  if (input.acceptedTermsVersion !== input.terms.version) {
    return { ok: false, status: 409, reason: "terms_version_stale" };
  }
  if (input.immediateStartRequested !== true) {
    return { ok: false, status: 400, reason: "immediate_start_required" };
  }
  return { ok: true, terms: input.terms };
}

export type AddOnInterval = "month" | "year";

/** The approved gross price of an add-on for one interval; null = not sold that way. */
export function personAddOnGrossCents(slug: string, interval: AddOnInterval): number | null {
  const p = personAddOnDisplayPrice(slug);
  if (!p) return null;
  return interval === "year" ? p.yearlyCents : p.monthlyCents;
}

export const WITHDRAWAL_PERIOD_DAYS = 14;

/**
 * The last moment to withdraw: 14 days, not counting the day of the contract,
 * until the end of the last day (Regulation 1182/71 Art. 3). A period ending
 * on a Saturday or Sunday runs to Monday. UTC days; public holidays are not
 * known here, so support must read a holiday in the buyer's favour.
 */
export function withdrawalDeadline(contractAt: Date): Date {
  const d = new Date(
    Date.UTC(contractAt.getUTCFullYear(), contractAt.getUTCMonth(), contractAt.getUTCDate() + WITHDRAWAL_PERIOD_DAYS, 23, 59, 59),
  );
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

export interface PersonAddOnPreContract {
  /** The contracting seller: PLATFORM_OPERATOR only, never the IP owner. */
  readonly seller: typeof PLATFORM_OPERATOR;
  readonly slug: string;
  readonly currency: "EUR";
  /** The total the buyer pays per interval, VAT included. */
  readonly grossCents: number;
  readonly vat: "included";
  readonly interval: AddOnInterval;
  readonly renewsAutomatically: true;
  readonly withdrawalDays: number;
}

/** What must be shown right before the order button; null = there is nothing to sell. */
export function personAddOnPreContract(slug: string, interval: AddOnInterval): PersonAddOnPreContract | null {
  const grossCents = personAddOnGrossCents(slug, interval);
  if (grossCents === null) return null;
  return {
    seller: PLATFORM_OPERATOR,
    slug,
    currency: "EUR",
    grossCents,
    vat: "included",
    interval,
    renewsAutomatically: true,
    withdrawalDays: WITHDRAWAL_PERIOD_DAYS,
  };
}

/**
 * Does the configured provider price charge exactly the gross price shown?
 * Absent facts never pass. The KIND comes from the catalogue item (review of
 * #4053): a "subscription" add-on needs a recurring price of exactly that
 * interval (every 1 month / year); a "one_time" add-on needs a one-time price
 * (Stripe reports no interval for it) — a recurring price never passes for a
 * one-time item, and a one-time price never passes for a subscription.
 */
export function consumerPriceMatches(
  expected: {
    readonly grossCents: number;
    readonly interval: AddOnInterval;
    /** The catalogue item's billing; absent = "subscription" (the original rule). */
    readonly kind?: "subscription" | "one_time";
  },
  observed: {
    readonly unitAmountCents: number | null;
    readonly currency: string | null;
    readonly interval: string | null;
    readonly intervalCount: number | null;
    readonly taxBehavior: string | null;
    readonly active: boolean;
  },
): boolean {
  const basics =
    observed.active === true &&
    observed.unitAmountCents === expected.grossCents &&
    (observed.currency ?? "").toLowerCase() === "eur" &&
    observed.taxBehavior === "inclusive";
  if (!basics) return false;
  if ((expected.kind ?? "subscription") === "one_time") {
    return observed.interval === null && observed.intervalCount === null;
  }
  return observed.interval === expected.interval && observed.intervalCount === 1;
}
