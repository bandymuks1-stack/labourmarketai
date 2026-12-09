import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getPersonBillingConfig } from "@/lib/billing/config";
import { readPersonAddOns } from "@/lib/billing/person-addons";
import type { PersonAddOns } from "@/lib/billing/person-addons-core";
import { utcMonthWindow } from "@/lib/ai/runtime/monthly-cost-cap";
import {
  PERSON_METERED_AI_TASKS,
  assessPersonAiAllowance,
  isPersonMeteredAiTask,
  resolvePersonAiAllowanceFigures,
  sumPersonMeteredCents,
  type PersonAiAllowance,
  type PersonAiAllowanceFigures,
} from "@/lib/billing/person-ai-allowance-core";

/**
 * PER-PERSON AI ALLOWANCE — the server read (OI-197). See
 * person-ai-allowance-core.ts for the rules.
 *
 * DARK BY DEFAULT. With `BILLING_PERSON_ENABLED` off, or the owner's allowance
 * figures still open (today), NOTHING is read — no ledger query, no add-on
 * query — and the answer is `enforced: false, allowed: true`.
 *
 * The spend is read from the existing ledger through its existing read
 * handle (`usageLedgerReadClient`, service role: `usage_cost_events` is
 * admin-read only). The query is keyed to the person ONLY — `profile_id`,
 * no organization (`organization_id IS NULL`), the metered task codes, this
 * UTC month, and never a `rejected` row.
 */

type LedgerPage = PromiseLike<{
  data: Array<{ cost: Record<string, unknown> | null; status?: string | null; feature_code?: string | null; organization_id?: string | null }> | null;
  error: { message?: string } | null;
}>;

export interface PersonSpendDb {
  from(table: string): {
    select(cols: string): {
      eq(col: string, v: string): {
        eq(col: string, v: string): {
          is(col: string, v: null): {
            in(col: string, v: readonly string[]): {
              neq(col: string, v: string): {
                gte(col: string, v: string): {
                  lt(col: string, v: string): {
                    order(col: string, opts: { ascending: boolean }): {
                      range(from: number, to: number): LedgerPage;
                    };
                  };
                };
              };
            };
          };
        };
      };
    };
  };
}

const PAGE_ROWS = 1000;

/** This UTC month's metered spend of ONE person's own runs, in EUR cents; null when unreadable. */
export async function readPersonMonthMeteredCents(
  profileId: string,
  db?: PersonSpendDb,
  now: Date = new Date(),
): Promise<number | null> {
  try {
    const client =
      db ??
      ((await (await import("@/lib/usage/usage-cost-store")).usageLedgerReadClient()) as PersonSpendDb);
    const { startIso, endIso } = utcMonthWindow(now);
    let cents = 0;
    for (let page = 0; ; page += 1) {
      const from = page * PAGE_ROWS;
      const { data, error } = await client
        .from("usage_cost_events")
        .select("cost,status,feature_code,organization_id")
        .eq("event_type", "usage")
        .eq("profile_id", profileId)
        // A run inside an organization workspace is the organization's cost.
        .is("organization_id", null)
        .in("feature_code", PERSON_METERED_AI_TASKS)
        .neq("status", "rejected")
        .gte("occurred_at", startIso)
        .lt("occurred_at", endIso)
        .order("event_id", { ascending: true })
        .range(from, from + PAGE_ROWS - 1);
      if (error) {
        console.warn("[ai/person-allowance] person spend unavailable — failing open", {
          message: (error.message ?? "unknown").slice(0, 200),
        });
        return null;
      }
      const rows = data ?? [];
      // The pure sum re-applies every filter (belt and braces).
      cents += sumPersonMeteredCents(rows);
      if (rows.length < PAGE_ROWS) return cents;
    }
  } catch (err) {
    console.warn("[ai/person-allowance] person spend unavailable — failing open", {
      message: (err instanceof Error ? err.message : "unknown").slice(0, 200),
    });
    return null;
  }
}

function personBillingActiveNow(): boolean {
  const config = getPersonBillingConfig();
  return config.state === "stripe_test" || config.state === "stripe_live";
}

/**
 * The person's allowance right now. `profileId` must be the SESSION person
 * (the add-on read runs under the person's own RLS).
 */
export async function readPersonAiAllowance(
  profileId: string,
  opts: {
    /** The person's add-ons when the caller already holds them (effective entitlements). */
    readonly addOns?: PersonAddOns;
    readonly db?: PersonSpendDb;
    readonly now?: Date;
    /** Test seam: the owner figures (default: the catalogue, open today). */
    readonly figures?: PersonAiAllowanceFigures | null;
    /** Test seam: the person switch (default: BILLING_PERSON_ENABLED). */
    readonly personBillingActive?: boolean;
  } = {},
): Promise<PersonAiAllowance> {
  const personBillingActive = opts.personBillingActive ?? personBillingActiveNow();
  const figures = opts.figures === undefined ? resolvePersonAiAllowanceFigures() : opts.figures;
  const noGrants = new Set<never>();
  // Dark: switch off or figures open → no IO at all.
  if (!personBillingActive || figures === null) {
    return assessPersonAiAllowance({ personBillingActive, figures, grants: noGrants, usedCents: null });
  }
  let grants: PersonAddOns["grants"] = opts.addOns?.grants ?? noGrants;
  if (!opts.addOns) {
    try {
      const { createClient } = await import("@/lib/supabase/server");
      const { createAdminClient } = await import("@/lib/supabase/admin");
      const reader = (await createClient()) as unknown as SupabaseClient;
      const addOns = await readPersonAddOns(reader, profileId, {
        disputeReader: () => createAdminClient() as unknown as SupabaseClient,
      });
      grants = addOns.grants;
    } catch {
      // No add-on read → the free base allowance (never less).
      grants = noGrants;
    }
  }
  const usedCents = await readPersonMonthMeteredCents(profileId, opts.db, opts.now);
  return assessPersonAiAllowance({ personBillingActive, figures, grants, usedCents });
}

/**
 * The allowance for ONE AI run, for the server wrapper (run-agent-server.ts):
 * undefined — the meter does not apply — unless the task is metered, the run
 * is the person's own (no organization attribution) and the meter is live.
 */
export async function personAiAllowanceForRun(
  profileId: string,
  taskType: string,
  organizationId: string | null,
): Promise<PersonAiAllowance | undefined> {
  if (!isPersonMeteredAiTask(taskType)) return undefined;
  if (organizationId) return undefined;
  if (!personBillingActiveNow() || resolvePersonAiAllowanceFigures() === null) return undefined;
  return readPersonAiAllowance(profileId);
}
