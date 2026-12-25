import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { withTimeout } from "@/lib/async/with-timeout";
import { evaluatePersonAddOnCheckout } from "@/lib/billing/checkout-core";
import { subscriptionBlocksCheckout } from "@/lib/billing/checkout-operations-core";
import { getPersonBillingConfig } from "@/lib/billing/config";
import {
  CONSUMER_ORDER_TEXTS,
  CONSUMER_TERMS,
  consumerOrderText,
  personAddOnPreContract,
  withdrawalDeadline,
  type ConsumerOrderText,
  type ConsumerTerms,
  type PersonAddOnPreContract,
} from "@/lib/billing/consumer-terms-core";
import { overlappingAddOns } from "@/lib/billing/person-addon-checkout";
import { readWithdrawalStatement, type WithdrawalStatement } from "@/lib/billing/person-addon-withdrawal-record";
import { isPersonAddOnKey } from "@/lib/billing/person-addons-core";
import { personAddOnPriceIdFor } from "@/lib/billing/prices";
import { getBillingProvider, type BillingProvider } from "@/lib/billing/provider";
import { readLiveOrdersOpen } from "@/lib/commercial/live-payments-flag";
import { PERSON_ADDON_CATALOGUE, type PersonAddOnProduct } from "@/lib/commercial/plan-catalogue";

/**
 * A person's add-ons on their account page (OI-197, FN-7.31): what they may
 * ORDER and what they may WITHDRAW from. Reads only.
 *
 * ORDER follows the sales switch and every gate the checkout route has: the
 * person switch, a sellable catalogue entry, a configured price, the owner's
 * live switch, and the approved consumer terms and statements in the reader's
 * language. Any one missing = no box. Today all but the price are missing.
 *
 * WITHDRAWAL is a right that outlives the sale, so it follows the person's own
 * paid rows and not the sales switch. With nothing sold there is no such row.
 * A withdrawal already stated but not finished stays shown until it is, past
 * day 14 and after the subscription has ended.
 */

/** Statuses of a contract that exists and may have been paid. */
const HELD = new Set(["active", "trialing", "past_due", "unpaid"]);
/** Ended: only a withdrawal already stated is still of interest. */
const ENDED = new Set(["cancelled", "expired"]);
const PROVIDER_READ_TIMEOUT_MS = 4_000;

interface OwnAddOnRow {
  readonly id: string;
  readonly plan_key: string;
  readonly status: string;
  readonly provider_customer_id: string | null;
  readonly provider_subscription_id: string | null;
  readonly organization_id: string | null;
  readonly origin_organization_id: string | null;
}

/** The person's OWN add-on rows under their own session (RLS). null = unreadable. */
async function readOwnAddOnRows(input: {
  supabase: SupabaseClient;
  userId: string;
  testMode: boolean;
}): Promise<readonly OwnAddOnRow[] | null> {
  try {
    const { data, error } = await input.supabase
      .from("billing_subscriptions")
      .select("id, plan_key, status, provider_customer_id, provider_subscription_id, organization_id, origin_organization_id")
      .eq("provider", "stripe")
      .eq("owner_id", input.userId)
      .eq("test_mode", input.testMode)
      .in("plan_key", PERSON_ADDON_CATALOGUE.map((a) => a.slug))
      .limit(50);
    if (error || !Array.isArray(data)) return null;
    return (data as OwnAddOnRow[]).filter(
      (r) => isPersonAddOnKey(r.plan_key) && r.organization_id === null && r.origin_organization_id === null,
    );
  } catch {
    return null;
  }
}

export interface PersonAddOnContract {
  /** billing_subscriptions.id: the only value a browser ever sees or sends. */
  readonly id: string;
  readonly planKey: string;
  readonly providerSubscriptionId: string;
  readonly providerCustomerId: string;
  /** The recorded withdrawal: null = none, undefined = could not be read. */
  readonly statement: WithdrawalStatement | null | undefined;
}

export type PersonAddOnContractsResult =
  | { readonly status: "ok"; readonly contracts: readonly PersonAddOnContract[] }
  | { readonly status: "error" };

/** Subscriptions only: every add-on is one (pinned by person-addons-core.test.ts). */
async function contractsOf(rows: readonly OwnAddOnRow[], testMode: boolean): Promise<readonly PersonAddOnContract[]> {
  const found = await Promise.all(
    rows.map(async (r): Promise<readonly PersonAddOnContract[]> => {
      const { provider_subscription_id: subscriptionId, provider_customer_id: customerId } = r;
      if (!subscriptionId?.startsWith("sub_") || !customerId || !(HELD.has(r.status) || ENDED.has(r.status))) return [];
      const statement = await readWithdrawalStatement(subscriptionId, testMode);
      if (ENDED.has(r.status) && !statement) return [];
      return [{ id: r.id, planKey: r.plan_key, providerSubscriptionId: subscriptionId, providerCustomerId: customerId, statement }];
    }),
  );
  return found.flat();
}

/** The person's own add-on contracts, for the withdrawal route. */
export async function listPersonAddOnContracts(input: {
  supabase: SupabaseClient;
  userId: string;
  testMode: boolean;
}): Promise<PersonAddOnContractsResult> {
  const rows = await readOwnAddOnRows(input);
  return rows ? { status: "ok", contracts: await contractsOf(rows, input.testMode) } : { status: "error" };
}

/** The last moment to withdraw, from the PROVIDER's own contract time (our row
 *  is reused when an add-on is bought again). null = could not be read. */
export async function contractWithdrawalDeadline(
  provider: Pick<BillingProvider, "retrieveSubscriptionRaw">,
  providerSubscriptionId: string,
): Promise<Date | null> {
  try {
    const read = await withTimeout(
      provider.retrieveSubscriptionRaw(providerSubscriptionId), PROVIDER_READ_TIMEOUT_MS, "withdrawal-deadline",
    );
    const created = read.ok ? read.object?.created : null;
    return typeof created === "number" && Number.isFinite(created) ? withdrawalDeadline(new Date(created * 1000)) : null;
  } catch {
    return null;
  }
}

export interface PersonAddOnOrderOffer {
  readonly addOn: Pick<PersonAddOnProduct, "slug" | "labelKey">;
  readonly terms: ConsumerTerms;
  readonly text: ConsumerOrderText;
  /** One per interval that is priced and approved: month first, then year. */
  readonly options: readonly PersonAddOnPreContract[];
}

export interface WithdrawableAddOn extends Omit<PersonAddOnContract, "statement"> {
  /** null = already withdrawn, or the time could not be read; the server decides on the press. */
  readonly until: Date | null;
  /** What a stated withdrawal still waits for: its money or only its receipt. null = not stated. */
  readonly waiting: "money" | "receipt" | null;
}

export interface PersonAddOnAccount {
  readonly offers: readonly PersonAddOnOrderOffer[];
  readonly withdrawable: readonly WithdrawableAddOn[];
  /** Where the withdrawal receipt goes; "" when there is nothing to withdraw from. */
  readonly email: string;
}

/** Everything that must hold before a box may open, except what the person already holds. */
export function personAddOnOffersOpen(input: {
  readonly config: Parameters<typeof evaluatePersonAddOnCheckout>[0]["config"];
  readonly liveOrdersOpen: boolean;
  readonly locale: string;
  readonly terms: ConsumerTerms | null;
  readonly texts: Readonly<Record<string, ConsumerOrderText>>;
  readonly catalogue: readonly PersonAddOnProduct[];
  readonly priceConfigured: (slug: string, interval: "month" | "year") => boolean;
}): readonly PersonAddOnOrderOffer[] {
  if (!input.terms || !input.liveOrdersOpen) return [];
  const terms = input.terms;
  return input.catalogue.flatMap((addOn) => {
    const text = consumerOrderText({ terms, texts: input.texts, locale: input.locale, slug: addOn.slug });
    if (!text) return [];
    const options = (["month", "year"] as const).flatMap((interval) => {
      const gate = evaluatePersonAddOnCheckout({
        config: input.config, authenticated: true, addOn, priceConfigured: input.priceConfigured(addOn.slug, interval),
      });
      const contract = gate.ok ? personAddOnPreContract(addOn.slug, interval) : null;
      return contract ? [contract] : [];
    });
    return options.length > 0 ? [{ addOn: { slug: addOn.slug, labelKey: addOn.labelKey }, terms, text, options }] : [];
  });
}

export async function readPersonAddOnAccount(input: {
  supabase: SupabaseClient;
  userId: string;
  locale: string;
  /** The adapter's mode (`getPortalBillingConfig`): the caller reads nothing while it is off. */
  testMode: boolean;
  /** A paid return whose row may still be on its way: nothing is offered again. */
  justOrdered: boolean;
  terms?: ConsumerTerms | null;
  texts?: Readonly<Record<string, ConsumerOrderText>>;
  catalogue?: readonly PersonAddOnProduct[];
}): Promise<PersonAddOnAccount> {
  const rows = await readOwnAddOnRows(input);
  // Unreadable: nothing is offered, and nothing is claimed.
  if (!rows) return { offers: [], withdrawable: [], email: "" };

  const config = getPersonBillingConfig();
  const catalogue = input.catalogue ?? PERSON_ADDON_CATALOGUE;
  const terms = input.terms === undefined ? CONSUMER_TERMS : input.terms;
  const held = new Set(rows.filter((r) => subscriptionBlocksCheckout(r.status)).map((r) => r.plan_key));
  const offers = !terms || input.justOrdered
    ? []
    : personAddOnOffersOpen({
        config,
        liveOrdersOpen: await readLiveOrdersOpen(config.state),
        locale: input.locale,
        terms,
        texts: input.texts ?? CONSUMER_ORDER_TEXTS,
        catalogue,
        priceConfigured: (slug, interval) => Boolean(personAddOnPriceIdFor(slug, interval)),
      }).filter((o) => {
        const addOn = catalogue.find((a) => a.slug === o.addOn.slug)!;
        return ![addOn.slug, ...overlappingAddOns(addOn, catalogue)].some((slug) => held.has(slug));
      });

  const contracts = (await contractsOf(rows, input.testMode)).filter((c) => !c.statement?.processed);
  if (contracts.length === 0) return { offers, withdrawable: [], email: "" };
  const provider = await getBillingProvider();
  const now = Date.now();
  const withdrawable = (
    await Promise.all(
      contracts.map(async ({ statement, ...c }): Promise<readonly WithdrawableAddOn[]> => {
        if (statement) return [{ ...c, until: null, waiting: statement.refunded === undefined ? "money" : "receipt" }];
        // An unreadable record may hold a statement made in time: never hidden.
        if (statement === undefined) return [{ ...c, until: null, waiting: null }];
        const until = await contractWithdrawalDeadline(provider, c.providerSubscriptionId);
        return until && until.getTime() < now ? [] : [{ ...c, until, waiting: null }];
      }),
    )
  ).flat();
  const { data } = withdrawable.length > 0 ? await input.supabase.auth.getUser() : { data: { user: null } };
  return { offers, withdrawable, email: data.user?.email ?? "" };
}
