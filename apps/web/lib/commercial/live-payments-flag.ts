import "server-only";

import { cache } from "react";

import { withTimeout } from "@/lib/async/with-timeout";
import type { BillingProviderState } from "@/lib/billing/config-core";
import { createAdminClient } from "@/lib/supabase/admin";

/** G-8. Opening a LIVE checkout requires the owner's separate database
 * decision. Only a literal true permits the order. */
export async function readLivePaymentsEnabled(): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient().rpc("lmc_flag_enabled", {
      p_key: "live_payments_enabled",
    });
    return !error && data === true;
  } catch {
    return false;
  }
}

/** A page never waits longer than this for the switch; no answer = closed. */
const PAGE_READ_TIMEOUT_MS = 1_500;

/**
 * Whether the ORDER BUTTONS may be shown under this adapter state: under the
 * live adapter only while the owner's switch is on, so a button never leads to
 * a `live_not_enabled` refusal. No read under any other state, one read per
 * request, bounded, closed when unanswered. Display only: the checkout and
 * plan-change routes read the switch themselves.
 */
export const readLiveOrdersOpen = cache(async function readLiveOrdersOpen(
  state: BillingProviderState,
): Promise<boolean> {
  if (state !== "stripe_live") return true;
  return withTimeout(readLivePaymentsEnabled(), PAGE_READ_TIMEOUT_MS, "live-payments-switch").catch(() => false);
});
