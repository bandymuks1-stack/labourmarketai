import "server-only";

import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import { admitCheckout } from "@/lib/billing/checkout-admission";
import { expiresAtUnixFromIso, type BillingScope } from "@/lib/billing/checkout-operations-core";
import {
  attachProviderSession,
  expireCheckoutOperationBySession,
  markCheckoutOperationSending,
  openPersonAddOnCheckoutOperation,
  releaseUnsentCheckoutOperation,
} from "@/lib/billing/checkout-operations-store";
import {
  CONSUMER_ORDER_TEXTS,
  CONSUMER_TERMS,
  consumerOrderText,
  consumerPriceMatches,
  evaluateConsumerAcceptance,
  personAddOnGrossCents,
  type AddOnInterval,
  type ConsumerOrderText,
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
  texts?: Readonly<Record<string, ConsumerOrderText>>;
}): Promise<PersonAddOnCheckoutResult> {
  const refuse = (status: number, reason: string) => ({ ok: false as const, status, reason });
  const { addOn, user, interval, testMode } = input;

  const verdict = evaluateConsumerAcceptance({
    terms: input.terms === undefined ? CONSUMER_TERMS : input.terms,
    acceptedTermsVersion: input.acceptedTermsVersion,
    immediateStartRequested: input.immediateStartRequested,
  });
  if (!verdict.ok) return refuse(verdict.status, verdict.reason);
  // The buyer could not have read approved statements that do not exist in the
  // language of their page: the same rule that keeps the order box closed.
  const texts = input.texts ?? CONSUMER_ORDER_TEXTS;
  if (!consumerOrderText({ terms: verdict.terms, texts, locale: input.locale, slug: addOn.slug })) {
    return refuse(403, "consumer_checkout_not_offered");
  }

  const grossCents = personAddOnGrossCents(addOn.slug, interval);
  const priceId = personAddOnPriceIdFor(addOn.slug, interval);
  if (grossCents === null || !priceId) return refuse(400, "price_not_configured");

  // The price the person saw is the price they pay: checked before any write.
  const provider = await getBillingProvider();
  const read = await provider.retrievePrice(priceId);
  if (!read.ok) return refuse(503, "checkout_unavailable");
  if (!consumerPriceMatches({ grossCents, interval, kind: addOn.billing }, read.price)) return refuse(503, "price_mismatch");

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
  // ONE atomic step (review of #4053): the live-purchase re-check, the
  // overlapping-session check and the insert happen under one database lock,
  // so two concurrent orders (month + year, a bundle + its part) can never
  // both get a payable session.
  const open = () =>
    openPersonAddOnCheckoutOperation({
      ownerId: user.id,
      planKey: operationKey,
      conflictingPlanKeys: [addOn.slug, ...overlapping]
        .flatMap((s) => [personAddOnOperationKey(s, "month"), personAddOnOperationKey(s, "year")])
        .filter((k) => k !== operationKey),
      productKeys: [addOn.slug, ...overlapping],
      priceId,
      testMode,
      source: "web",
    });
  let opened = await open();
  // An operation (this key's own, or an overlapping one) past its local
  // window: only STRIPE knows whether its session was paid (the webhook can
  // be late). It is released only when Stripe says expired; any other
  // answer, no answer, or no session id to ask about keeps it blocking.
  // Bounded: its own operation plus every overlapping one (a bundle overlaps
  // two parts, each with a month and a year key); every call re-checks all.
  for (let round = 0; opened.kind === "held-expired" && round < 6; round++) {
    const sessionId = opened.operation.providerSessionId;
    if (!sessionId || !provider.resumeCheckoutSession) return refuse(503, "checkout_unavailable");
    const stripe = await provider.resumeCheckoutSession(sessionId);
    if (stripe.ok && stripe.state === "complete") return refuse(409, "subscription_exists");
    if (!stripe.ok || stripe.state !== "expired") return refuse(503, "checkout_unavailable");
    if ((await expireCheckoutOperationBySession(sessionId)) !== "ok") return refuse(503, "checkout_unavailable");
    opened = await open();
  }
  if (opened.kind === "held-expired") return refuse(503, "checkout_unavailable");
  if (opened.kind === "subscription-exists") return refuse(409, "subscription_exists");
  if (opened.kind === "conflict") return refuse(409, "checkout_open_for_other_plan");
  if (opened.kind !== "opened" && opened.kind !== "reused") return refuse(503, "checkout_unavailable");
  const { operation } = opened;
  // Review of #4053. A failure BEFORE the Stripe request releases the
  // operation only if it was provably never sent: one conditional statement
  // (no session id, no request stamp), so a concurrent request that already
  // stamped it keeps it. Once stamped (right before the request), nothing
  // releases it: the session may exist at Stripe, a concurrent reuser may
  // hold its URL. It stays open (recoverable): the next click reuses it with
  // the SAME idempotency key, and Stripe answers with the same session.
  const releaseUnsent = (reason: string) => releaseUnsentCheckoutOperation(operation.id, reason);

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
    await releaseUnsent("terms_acceptance_unavailable");
    return refuse(503, "terms_acceptance_unavailable");
  }

  // The person's OWN customer: never the payer customer an organization's
  // plan may sit on. Without it there is no order (fail closed).
  const customer = await ensureSubjectBillingCustomer({ subject: scope, payer: user, testMode });
  if (!customer.ok) {
    await releaseUnsent("customer_unavailable");
    return refuse(503, "checkout_unavailable");
  }

  // "Possibly sent" from here on. If the operation was released meanwhile
  // (never sent, by another request), no session is requested on it.
  if (!(await markCheckoutOperationSending(operation.id))) return refuse(503, "checkout_unavailable");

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
    return refuse(400, session.reason);
  }
  await attachProviderSession(operation.id, session.sessionId);
  return { ok: true, url: session.url, operationId: operation.id, reused: opened.kind === "reused" };
}
