import "server-only";

import { z } from "zod";

import type { CapabilityCaller } from "@/lib/capabilities/contract";
import { withSessionWorkspacePointer } from "@/lib/company/active-organization";
import { daysBetween } from "./forecast-days";
import { FORECAST_MODES } from "./forecast-modes";

// Only project-level headlines. Never pass the underlying facts or internal mode
// names to the page. A malformed record must not become a shorter, plausible list.
const version = z.object({
  projectId: z.string().uuid(),
  version: z.number().int().positive(),
  computedAt: z.string().datetime({ offset: true }),
  asOf: z.string().date(),
  mode: z.enum(FORECAST_MODES),
  status: z.enum(["ok", "insufficient_data", "not_applicable"]),
  confidence: z.enum(["insufficient", "low", "medium", "high"]),
  completionDate: z.string().date().nullable(),
  // Only the stored date comparison, never internal costs or staff estimates.
  comparisonWithPrevious: z.object({
    previousVersion: z.number().int().positive(),
    completionShiftDays: z.number().int(),
  }).nullish().catch(null),
  deadlineRisk: z.enum(["on_track", "tight", "likely_miss", "overdue", "unknown"]),
});

const stored = z.object({
  kind: z.literal("forecast"),
  latest: version,
  history: z.array(version).max(19),
});

const schedule = z.object({ enabled: z.boolean(), mode: z.enum(FORECAST_MODES) });

export type SavedForecasts =
  | { state: "empty" | "unavailable" }
  | { state: "saved"; versions: z.infer<typeof version>[]; cadence: z.infer<typeof schedule> | null };

/** Requested explicitly from the manager's project page. Same user, RLS,
 * stored versions and optional cadence as the conversation and MCP read. */
export async function readSavedForecasts(
  projectId: string,
  session: Pick<CapabilityCaller, "supabase" | "userId" | "locale">,
): Promise<SavedForecasts> {
  const unavailable = { state: "unavailable" } as const;
  try {
    const { runCapability } = await import("@/lib/capabilities/registry");
    const caller: CapabilityCaller = {
      ...session,
      sessionWorkspacePointer: (await withSessionWorkspacePointer(session)).sessionWorkspacePointer,
      transport: "cookie",
      actorKind: "human",
    };
    const result = await runCapability("project.forecast.get", caller, { projectId });
    if (!result.ok || !result.data) return unavailable;
    const data = result.data;
    const matches = (id: unknown) => typeof id === "string" && id.toLowerCase() === projectId.toLowerCase();
    if (matches(data.projectId) && data.forecast === null && !("latest" in data) && !("history" in data)) {
      return { state: "empty" };
    }
    const parsed = stored.safeParse(data);
    if (!parsed.success) return unavailable;
    const versions = [parsed.data.latest, ...parsed.data.history];
    if (versions.some((v, i) => !matches(v.projectId) || (i > 0 && v.version >= versions[i - 1].version))) {
      return unavailable;
    }
    // A previous version outside the readable window cannot substantiate a
    // change. Cross-check the supplied comparison; never infer one if absent.
    for (const [i, current] of versions.entries()) {
      const prior = versions[i + 1];
      const change = current.comparisonWithPrevious;
      if (change && (
        !prior || change.previousVersion !== prior.version ||
        current.status !== "ok" || prior.status !== "ok" ||
        !prior.completionDate || !current.completionDate ||
        change.completionShiftDays !== daysBetween(prior.completionDate, current.completionDate)
      )) current.comparisonWithPrevious = null;
    }
    const cadence = schedule.safeParse(data.cadence);
    return { state: "saved", versions, cadence: cadence.success ? cadence.data : null };
  } catch {
    return unavailable;
  }
}
