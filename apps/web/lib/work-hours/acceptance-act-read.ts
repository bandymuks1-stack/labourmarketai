import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { countedOnce } from "@/lib/journal/counted-once";
import { deriveIndependentReviewResult } from "@/lib/journal/review-status";
import { deriveEntryWorkTime } from "@/lib/journal/work-time";
import { readTeamHourRows, TEAM_HOUR_ROWS_LIMIT } from "@/lib/projects/project-hours";
import { getProjectManageFacts } from "@/lib/projects/responsible";
import { createClient } from "@/lib/supabase/server";
import { buildAcceptanceAct, type AcceptanceAct } from "@/lib/work-hours/acceptance-act";
import { readCrewHours } from "@/lib/work-hours/crew-hours-read";

export type AcceptanceActResult =
  | {
      readonly status: "ok";
      readonly act: AcceptanceAct;
      readonly contractor: string;
      readonly customer: string | null;
    }
  | { readonly status: "empty" }
  | { readonly status: "other-workspace" }
  | { readonly status: "error" };

/**
 * The reads behind one project's act, all as the signed-in manager under RLS:
 * the hours file of the project's organization, the hours teams recorded on
 * the project in their own workspace (stated, not added) and the customer
 * recorded on the project. The caller has already proven `can_manage_project`.
 * A failed read is an error, never a shorter act.
 */
export async function readAcceptanceAct(
  projectId: string,
  range: { readonly start: string; readonly end: string },
): Promise<AcceptanceActResult> {
  const supabase = await createClient();
  const organizationId = (await getProjectManageFacts(projectId))?.organizationId ?? null;
  if (organizationId === null) return { status: "error" };

  const [hours, teamRows, clients] = await Promise.all([
    readCrewHours(range, organizationId),
    readTeamHourRows(supabase, projectId),
    // Two are enough to know that the project has no single customer.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as SupabaseClient<any>).from("project_clients").select("name").eq("project_id", projectId).limit(2),
  ]);
  if (hours.status === "other-workspace") return { status: "other-workspace" };
  if (hours.status !== "ok" || teamRows === null) return { status: "error" };
  if (clients.error) {
    console.error("[acceptance-act] customer read failed:", clients.error.code);
    return { status: "error" };
  }

  const team =
    teamRows.length >= TEAM_HOUR_ROWS_LIMIT
      ? null
      : countedOnce(teamRows)
          .map((r) => ({
            work: deriveEntryWorkTime({
              entryId: r.id,
              createdAt: r.created_at,
              metrics: r.journal_entry_metrics ?? [],
            }),
            review: deriveIndependentReviewResult(r.journal_entry_confirmations, r.subject?.profile_id ?? null),
          }))
          .filter((e) => e.work.day >= range.start && e.work.day <= range.end);
  const act = buildAcceptanceAct(projectId, hours.rows, team);
  // Nothing confirmed is nothing to accept: no act of zero hours.
  if (act.lines.length === 0) return { status: "empty" };
  const names = (clients.data ?? []) as { name: string | null }[];
  return {
    status: "ok",
    act,
    contractor: hours.organizationName,
    customer: names.length === 1 ? names[0]!.name?.trim() || null : null,
  };
}
