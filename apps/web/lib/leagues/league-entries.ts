import { countedOnce } from "@/lib/journal/counted-once";
import type { JournalConfirmationRow, JournalMetricRow } from "@/lib/journal/journal-list-core";
import { deriveIndependentReviewResult } from "@/lib/journal/review-status";
import { resolveWorkerName, type WorkerNameRow } from "@/lib/journal/worker-name";
import type { LeagueMemberInput } from "@/lib/leagues/divisions";

/**
 * FROM AN ORGANIZATION'S ENTRY ROWS TO THE PEOPLE OF ITS LEAGUE. Pure.
 *
 * The same three rules every hours figure of the organization follows
 * (`journal-window-report.ts`), applied before the work model reads a row:
 *  · each correction chain once (`countedOnce`): a confirmed entry the person
 *    corrected is one day of work, not two;
 *  · "confirmed" is a decision by somebody OTHER than the person
 *    (`deriveIndependentReviewResult`): an owner approving their own entry
 *    moves no step;
 *  · the name is the one the caller could read (`resolveWorkerName`).
 * The entry text and photos are never part of the row.
 */
export type LeagueEntryRow = {
  readonly id: string;
  readonly worker_id: string | null;
  readonly created_at: string;
  readonly correction_of?: string | null;
  readonly engagement_context_id: string | null;
  readonly project_id?: string | null;
  readonly workers: WorkerNameRow;
  /** `subject:workers(profile_id)`: whose entry it is. */
  readonly subject?: { readonly profile_id: string | null } | null;
  readonly journal_entry_confirmations: readonly JournalConfirmationRow[] | null;
  readonly journal_entry_metrics?: readonly JournalMetricRow[] | null;
};

export type LeaguePeople = {
  /** One per worker with at least one live entry, by name. */
  readonly members: readonly LeagueMemberInput[];
  /** Profile id → the person's key, for joining team memberships. */
  readonly personKeyByProfileId: ReadonlyMap<string, string>;
  /** Every project the entries were written against. */
  readonly projectIds: readonly string[];
};

export function leaguePeopleFrom(rows: readonly LeagueEntryRow[]): LeaguePeople {
  const byWorker = new Map<string, { name: string; entries: LeagueMemberInput["entries"][number][] }>();
  const personKeyByProfileId = new Map<string, string>();
  const projectIds = new Set<string>();
  for (const row of countedOnce(rows)) {
    // An entry that names no worker belongs to nobody's league.
    if (!row.worker_id) continue;
    const subjectProfileId = row.subject?.profile_id ?? null;
    if (subjectProfileId) personKeyByProfileId.set(subjectProfileId, row.worker_id);
    if (row.project_id) projectIds.add(row.project_id);
    const bucket = byWorker.get(row.worker_id) ?? { name: resolveWorkerName(row.workers), entries: [] };
    bucket.entries.push({
      entryId: row.id,
      createdAt: row.created_at,
      metrics: [...(row.journal_entry_metrics ?? [])],
      engagementContextId: row.engagement_context_id ?? null,
      projectId: row.project_id ?? null,
      reviewResult: deriveIndependentReviewResult(row.journal_entry_confirmations, subjectProfileId),
      linkedSkillIds: [],
    });
    byWorker.set(row.worker_id, bucket);
  }
  const members = [...byWorker.entries()]
    .map(([personKey, b]) => ({ personKey, name: b.name, entries: b.entries }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.personKey.localeCompare(b.personKey));
  return { members, personKeyByProfileId, projectIds: [...projectIds].sort() };
}
