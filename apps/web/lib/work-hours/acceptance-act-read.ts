import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { countedOnce } from "@/lib/journal/counted-once";
import { JOURNAL_LIST_MAX_PAGES } from "@/lib/journal/journal-list-core";
import { deriveIndependentReviewResult } from "@/lib/journal/review-status";
import { deriveEntryWorkTime } from "@/lib/journal/work-time";
import { readProjectEntryRows } from "@/lib/projects/project-hours";
import { getProjectManageFacts } from "@/lib/projects/responsible";
import { createClient } from "@/lib/supabase/server";
import { buildAcceptanceAct, type AcceptanceAct, type TeamActEntry } from "@/lib/work-hours/acceptance-act";
import { ReadFailed, readCrewHours, readRecordsOfEntries } from "@/lib/work-hours/crew-hours-read";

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
 * the hours file of the project's organization, the entries recorded on the
 * project in another workspace, a team's for one (the project page's own read;
 * stated, not added), and the customer recorded on the project. The caller has
 * already proven `can_manage_project`. A failed read is an error, never a shorter act.
 */
export async function readAcceptanceAct(
  projectId: string,
  range: { readonly start: string; readonly end: string },
  expectedOrganizationId?: string,
): Promise<AcceptanceActResult> {
  const supabase = await createClient();
  const organizationId = (await getProjectManageFacts(projectId))?.organizationId ?? null;
  if (organizationId === null) return { status: "error" };
  if (expectedOrganizationId !== undefined && organizationId !== expectedOrganizationId) {
    return { status: "other-workspace" };
  }

  const [hours, entries, clients] = await Promise.all([
    readCrewHours(range, organizationId),
    readProjectEntryRows(supabase, projectId, JOURNAL_LIST_MAX_PAGES),
    // Two are enough to know that the project has no single customer.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as SupabaseClient<any>).from("project_clients").select("name").eq("project_id", projectId).limit(2),
  ]);
  if (hours.status === "other-workspace") return { status: "other-workspace" };
  if (hours.status !== "ok" || entries === null) return { status: "error" };
  if (clients.error) {
    console.error("[acceptance-act] customer read failed:", clients.error.code);
    return { status: "error" };
  }

  const inPeriod = countedOnce(entries.rows)
    .filter((r) => r.engagement?.organization_id !== organizationId)
    .map((r) => ({
      // The team door's rows are opaque: no person, and a key no hour record holds.
      workerId: r.worker_id ?? null,
      correctionOf: r.correction_of ?? null,
      work: deriveEntryWorkTime({
        entryId: r.id,
        createdAt: r.created_at,
        metrics: r.journal_entry_metrics ?? [],
      }),
      review: deriveIndependentReviewResult(
        r.journal_entry_confirmations,
        r.engagement?.profile_id ?? r.subject?.profile_id ?? null,
      ),
    }))
    .filter((e) => e.work.day >= range.start && e.work.day <= range.end);
  let team: TeamActEntry[] | null = null;
  if (!entries.truncated) {
    try {
      const recordsOf = await readRecordsOfEntries(
        supabase,
        organizationId,
        inPeriod
          .filter((e) => e.workerId !== null)
          .map((e) => ({ entryId: e.work.entryId, correctionOf: e.correctionOf })),
      );
      team = inPeriod.map((e) => ({ ...e, recordIds: recordsOf.get(e.work.entryId) ?? [] }));
    } catch (e) {
      if (e instanceof ReadFailed) return { status: "error" };
      throw e;
    }
  }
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
