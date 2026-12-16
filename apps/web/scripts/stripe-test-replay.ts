/**
 * Stripe TEST pilot, step 10 — send one already processed TEST event to the
 * local app once more, signed as Stripe signs it.
 *
 *   pnpm -C apps/web exec tsx scripts/stripe-test-replay.ts evt_…
 *
 * `stripe events resend` is made for registered endpoints; the pilot has only a
 * `stripe listen` forwarder, whose answer to a resend is not shown. This prints
 * the route's own answer. It reads STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET
 * from the terminal window it runs in, takes TEST keys only, posts to 127.0.0.1
 * only and prints neither value.
 */
import Stripe from "stripe";

const TARGET = "http://127.0.0.1:3000/api/billing/webhook";

async function main(): Promise<void> {
  const id = process.argv[2] ?? "";
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  const secret = process.env.STRIPE_WEBHOOK_SECRET ?? "";
  if (!/^evt_\w+$/.test(id)) throw new Error("name the event: evt_…");
  if (!key.startsWith("sk_test_")) throw new Error("STRIPE_SECRET_KEY is not a TEST key");
  if (!secret.startsWith("whsec_")) throw new Error("STRIPE_WEBHOOK_SECRET is not set");

  const stripe = new Stripe(key);
  const event = await stripe.events.retrieve(id);
  if (event.livemode) throw new Error("a LIVE event is never replayed");
  const payload = JSON.stringify(event);
  const res = await fetch(TARGET, {
    method: "POST",
    // The signed event stays on this machine, whatever the app answers.
    redirect: "error",
    headers: {
      "content-type": "application/json",
      "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret }),
    },
    body: payload,
  });
  console.info(`${event.type} ${id}: HTTP ${res.status} ${await res.text()}`);
  if (!res.ok) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "replay failed");
  process.exitCode = 1;
});
