/**
 * Step 10 re-delivers an already processed TEST subscription update to the
 * isolated acceptance app. Run in a second pilot shell while the app listens.
 * pnpm -C apps/web exec tsx scripts/stripe-test-replay.ts <evt_id>
 */
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";

import { parsePilotOrganizations, resolveBillingConfig } from "../lib/billing/config-core";
import { resolveLocalSupabaseEnv } from "../lib/testing/local-supabase-env";

const EVENT_TYPE = "customer.subscription.updated";
const TARGET = "http://127.0.0.1:3000/api/billing/webhook";

class ReplayRefused extends Error {}

export async function replayPilotDuplicate(id: string): Promise<void> {
  const env = process.env;
  const cfg = resolveBillingConfig({
    paymentsEnabled: env.PAYMENTS_ENABLED,
    provider: env.BILLING_PROVIDER,
    mode: env.STRIPE_MODE,
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    publishableKey: env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
  });
  const pilots = parsePilotOrganizations(env.BILLING_PILOT_ORGANIZATION_IDS);
  if (!/^evt_\w+$/.test(id)) throw new ReplayRefused("Supply one Stripe event id.");
  if (env.STRIPE_MODE !== "test" || cfg.state !== "stripe_test" || !pilots?.size) {
    throw new ReplayRefused("An enabled Stripe TEST configuration and explicit pilot organizations are required.");
  }
  // Same local stack discovery and credential guard as dev:acceptance. Never load .env.local.
  const local = resolveLocalSupabaseEnv(join(__dirname, "..", "..", ".."));
  if (local.url !== "http://127.0.0.1:54321") throw new ReplayRefused("The pilot requires the local stack on port 54321.");
  const db = createClient(local.url, local.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: "error" }) },
  });
  const marker = await db.from("payment_webhook_events").select("event_id")
    .eq("provider", "stripe").eq("event_id", id).eq("event_type", EVENT_TYPE)
    .eq("test_mode", true).eq("processed", true).maybeSingle();
  if (marker.error || marker.data?.event_id !== id) {
    throw new ReplayRefused("A processed TEST subscription update with that id is required in the local ledger.");
  }

  const stripe = new Stripe(env.STRIPE_SECRET_KEY!);
  const event = await stripe.events.retrieve(id);
  if (event.id !== id || event.object !== "event" || event.type !== EVENT_TYPE || event.livemode !== false) {
    throw new ReplayRefused("Stripe did not return the requested TEST subscription update.");
  }
  const subscription = event.data.object;
  const organizationId = subscription.metadata?.organization_id;
  if (subscription.object !== "subscription" || subscription.livemode !== false || !/^sub_\w+$/.test(subscription.id)
      || !organizationId || !pilots.has(organizationId.toLowerCase())) {
    throw new ReplayRefused("The subscription must belong to a listed pilot organization.");
  }
  const customer = subscription.customer;
  // Stripe can return an id or an expanded customer. Both must match the local subscription.
  const customerId = typeof customer === "string" ? customer : customer?.object === "customer" ? customer.id : null;
  if (typeof customerId !== "string" || !/^cus_[a-zA-Z0-9]+$/.test(customerId)) {
    throw new ReplayRefused("The TEST subscription has no valid Stripe customer.");
  }
  const binding = await db.from("billing_subscriptions").select("provider_subscription_id,provider_customer_id")
    .eq("provider", "stripe").eq("test_mode", true).eq("provider_subscription_id", subscription.id)
    .eq("organization_id", organizationId).eq("provider_customer_id", customerId).maybeSingle();
  if (binding.error || binding.data?.provider_subscription_id !== subscription.id
      || binding.data.provider_customer_id !== customerId) {
    throw new ReplayRefused("The TEST subscription is not linked to that organization in the local ledger.");
  }

  const payload = JSON.stringify(event);
  const res = await fetch(TARGET, {
    method: "POST",
    // The signed event stays on this machine, whatever the app answers.
    redirect: "error",
    headers: {
      "content-type": "application/json",
      "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET! }),
    },
    body: payload,
  });
  if (res.status !== 200) throw new ReplayRefused("The local webhook did not return HTTP 200.");
  const ack: unknown = await res.json();
  if (!ack || typeof ack !== "object" || Object.keys(ack).length !== 3
      || !("ok" in ack) || ack.ok !== true || !("received" in ack) || ack.received !== true
      || !("duplicate" in ack) || ack.duplicate !== true) {
    throw new ReplayRefused("The webhook did not acknowledge a previously processed duplicate.");
  }
}

export function replayFailureMessage(error: unknown): string {
  // SDK, HTTP and CLI errors may contain credentials, request details or response bodies.
  return error instanceof ReplayRefused ? error.message : "Replay failed. Check the local stack and the TEST pilot configuration.";
}

if (require.main === module) {
  replayPilotDuplicate(process.argv[2] ?? "").then(
    () => console.info("Stripe TEST subscription update: HTTP 200, duplicate: true."),
    (error: unknown) => { console.error(replayFailureMessage(error)); process.exitCode = 1; },
  );
}
