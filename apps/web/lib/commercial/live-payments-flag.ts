import "server-only";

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
