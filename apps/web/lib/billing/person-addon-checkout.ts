import "server-only";

import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import { admitCheckout } from "@/lib/billing/checkout-admission";
import { expiresAtUnixFromIso, type BillingScope } from "@/lib/billing/checkout-operations-core";
import {
  attachProviderSession,
  findOpenCheckoutForOtherPlan,
  markCheckoutOperationFailed,
  openCheckoutOperation,
} from "@/lib/billing/checkout-operations-store";
import {
  CONSUMER_TERMS,
  consumerPriceMatches,
  evaluateConsumerAcceptance,
  personAddOnGrossCents,
  type AddOnInterval,
  type ConsumerTerms,
} from "@/lib/billing/consumer-terms-core";
import { ensureSubjectBillingCustomer } from "@/lib/billing/customer-store";
import { checkoutMetadata } from "@/lib/billing/metadata-core";
import { recordPaidTermsAcceptance } from "@/lib/billing/paid-terms-store";
import { personAddOnPriceIdFor } from "@/lib/billing/prices";
import { getBillingProvider } from "@/lib/billing/provider";
import { personAddOnCheckoutShape } from "@/lib/billing/purchase-kind-core";
import { PERSON_ADDON_CATALOGUE, type PersonAddOnProduct } from "@/lib/commercial/plan-catalogue";

/**
 * A PERSON's add-on order (OI-197) on the shared checkout mechanism: the same
 * admission, operation identity, acceptance record, provider session and
 * webhook ledger as an organization plan. The subject is the person
 * (profiles.id): their own Stripe customer, no organization, no role, no
 * tax id, gross price.
 *
 * The caller (the checkout route) has already passed the person gate (switch,
 * sign-in, sellable add-on). Order of refusals: consumer terms → price →
 * existing purchase → identity → record → customer → session; nothing is
 * written before the first two hold, and nothing is charged before all do.
 */
export type PersonAddOnCheckoutResult =
  | { ok: true; url: string; operationId: string; reused: boolean }
  | { ok: false; status: number; reason: string };

/** One open order per person, add-on AND interval: a year never reuses a month's session. */
export function personAddOnOperationKey(slug: string, interval: AddOnInterval): string {
  return interval === "year" ? `${slug}:year` : slug;
}

/** The add-ons that give some of the same thing (a bundle and its parts): never two paid at once. */
export function overlappingAddOns(
  addOn: Pick<PersonAddOnProduct, "slug" | "grants">,
  catalogue: readonly Pick<PersonAddOnProduct, "slug" | "grants">[] = PERSON_ADDON_CATALOGUE,
): string[] {
  return catalogue
    .filter((o) => o.slug !== addOn.slug && o.grants.some((g) => addOn.grants.includes(g)))
    .map((o) => o.slug);
}

export async function startPersonAddOnCheckout(input: {
  addOn: PersonAddOnProduct;
  user: { id: string; email?: string | null };
  interval: AddOnInterval;
  acceptedTermsVersion?: string | null;
  immediateStartRequested?: unknown;
  locale: string | null;
  testMode: boolean;
  terms?: ConsumerTerms | null;
}): Promise<PersonAddOnCheckoutResult> {
  const refuse = (status: number, reason: string) => ({ ok: false as const, status, reason });
  const { addOn, user, interval, testMode } = input;

  const verdict = evaluateConsumerAcceptance({
    terms: input.terms === undefined ? CONSUMER_TERMS : input.terms,
    acceptedTermsVersion: input.acceptedTermsVersion,
    immediateStartRequested: input.immediateStartRequested,
  });
  if (!verdict.ok) return refuse(verdict.status, verdict.reason);

  const grossCents = personAddOnGrossCents(addOn.slug, interval);
  const priceId = personAddOnPriceIdFor(addOn.slug, interval);
  if (grossCents === null || !priceId) return refuse(400, "price_not_configured");

  // The price the person saw is the price they pay: checked before any write.
  const provider = await getBillingProvider();
  const read = await provider.retrievePrice(priceId);
  if (!read.ok) return refuse(503, "checkout_unavailable");
  if (!consumerPriceMatches({ grossCents, interval }, read.price)) return refuse(503, "price_mismatch");

  const scope: BillingScope = { type: "profile", id: user.id };
  const overlapping = overlappingAddOns(addOn);
  for (const planKey of [addOn.slug, ...overlapping]) {
    const admission = await admitCheckout({ scope, planKey, testMode, provider });
    if (!admission.admit) {
      return admission.reason === "subscription_exists"
        ? refuse(409, "subscription_exists")
        : refuse(503, "checkout_unavailable");
    }
  }
  const operationKey = personAddOnOperationKey(addOn.slug, interval);
  const otherOpen = await findOpenCheckoutForOtherPlan({
    scope,
    otherPlanKeys: [addOn.slug, ...overlapping]
      .flatMap((s) => [personAddOnOperationKey(s, "month"), personAddOnOperationKey(s, "year")])
      .filter((k) => k !== operationKey),
  });
  if (otherOpen.kind === "open") return refuse(409, "checkout_open_for_other_plan");
  if (otherOpen.kind !== "none") return refuse(503, "checkout_unavailable");

  const opened = await openCheckoutOperation({
    ownerId: user.id,
    organizationId: null,
    scope,
    planKey: operationKey,
    priceId,
    testMode,
    source: "web",
  });
  if (opened.kind !== "opened" && opened.kind !== "reused") return refuse(503, "checkout_unavailable");
  const { operation } = opened;
  // A REUSED operation may already have a payable session: only the request
  // that opened it may close it, else the next click mints a second one.
  const closeOwn = async (reason: string) => {
    if (opened.kind === "opened") await markCheckoutOperationFailed(operation.id, reason);
  };

  // The evidence: which terms, and the express request to start at once.
  const recorded = await recordPaidTermsAcceptance({
    subjectType: "profile",
    organizationId: null,
    userId: user.id,
    buyerType: "consumer",
    planKey: addOn.slug,
    locale: input.locale,
    testMode,
    checkoutOperationId: operation.id,
    consumerTerms: verdict.terms,
  });
  if (recorded.kind !== "recorded") {
    await closeOwn("terms_acceptance_unavailable");
    return refuse(503, "terms_acceptance_unavailable");
  }

  // The person's OWN customer: never the payer customer an organization's
  // plan may sit on. Without it there is no order (fail closed).
  const customer = await ensureSubjectBillingCustomer({ subject: scope, payer: user, testMode });
  if (!customer.ok) {
    await closeOwn("customer_unavailable");
    return refuse(503, "checkout_unavailable");
  }

  const shape = personAddOnCheckoutShape(addOn);
  const session = await provider.createCheckoutSession({
    planKey: addOn.slug,
    priceId,
    clientReferenceId: user.id,
    customerEmail: user.email ?? null,
    providerCustomerId: customer.customerId,
    organizationId: null,
    metadata: checkoutMetadata({ planKey: addOn.slug, ownerId: user.id, purchaseKind: shape.purchaseKind }),
    idempotencyKey: operation.idempotencyKey,
    expiresAt: expiresAtUnixFromIso(operation.expiresAt),
    mode: shape.mode,
    buyerType: shape.buyerType,
    successUrl: `${CANONICAL_ORIGIN}/dashboard/account?billing=${testMode ? "test_success" : "success"}`,
    cancelUrl: `${CANONICAL_ORIGIN}/dashboard/account?billing=${testMode ? "test_cancelled" : "cancelled"}`,
  });
  if (!session.ok) {
    await closeOwn(session.reason);
    return refuse(400, session.reason);
  }
  await attachProviderSession(operation.id, session.sessionId);
  return { ok: true, url: session.url, operationId: operation.id, reused: opened.kind === "reused" };
}
