import "server-only";

import { createClient } from "@/lib/supabase/server";
import { readReviewableJournalEntryIds, reviewableIdsOf } from "@/lib/journal/reviewable-count";
import { recognizeEntryDepth } from "@/lib/structuring/recognize-entry";
import { reviewerHoursOf, type ReviewerHours } from "@/lib/journal/reviewer-hours";
import { resolveWorkDay, type WorkTimeMetricRow } from "@/lib/journal/work-time";
import {
  WORKER_NAME_FIELDS,
  resolveWorkerName,
  type WorkerNameRow,
} from "@/lib/journal/worker-name";
import {
  scopeSkillsToConfirm,
  type QuickConfirmScope,
  type QuickQueueSkill,
} from "@/lib/journal/quick-confirm-model";

export type { QuickConfirmScope, QuickQueueSkill };

/**
 * One-Tap Confirm queue (S3.5) — the shared read model for the manager's
 * quick-confirm view. Reuses the SAME gated source as the inbox: the
 * SECURITY DEFINER `reviewable_journal_entry_ids` RPC (migration 0034) is
 * the only thing that decides what is reviewable. No new read scope, no
 * write here at all — confirms go through the existing RPC chain only.
 *
 * Slugs (skills / recognized works) are returned untranslated; the page
 * translates them, mirroring the inbox page's slug→JSON name pattern (§2).
 *
 * CONFIRM SCOPE (window 6): the tap verifies the skills THIS entry is linked
 * to (`journal_entry_skills`, manager-readable by its own RLS), not the
 * worker's whole declared list — see quick-confirm-model.ts for the rule.
 */

export type QuickQueueEntry = {
  id: string;
  /** Groups a person's entries: two people can share a name, and a name can be unreadable. */
  workerId: string | null;
  workerName: string;
  /** The same id only when the viewer may read that person, so the name can
   *  open their page; null when the row is hidden from the viewer. */
  readableWorkerId: string | null;
  /** The entry's organization, read under the caller's RLS. The reviewable set spans
   *  every organization the caller reviews; a screen titled with one organization needs
   *  this to tell them apart. Null: the row did not say. */
  organizationId: string | null;
  /** Its display name, for labelling a queue that spans organizations. Null: unreadable. */
  organizationName: string | null;
  /** The project the worker recorded the entry for. Null: recorded without one. */
  projectId: string | null;
  /** Its title under the caller's RLS. Null: no project, or the title is unreadable. */
  projectName: string | null;
  createdAt: string;
  /** The day the work happened — the SAME rule as the journal and the
   *  calendar (`resolveWorkDay`): the stated `work_date`, else the filing day.
   *  A reviewer confirms WORK; showing the filing day put the wrong date on
   *  the card (production walk 2026-09-28). */
  workDay: string;
  /** The stored work time the reviewer is asked to confirm. Null: none stored. */
  hours: ReviewerHours | null;
  originalText: string;
  /** Deterministic work items recognized from the text — display only. */
  recognizedSlugs: string[];
  /** Exactly the set a one-tap confirm would verify — scoped to the entry's
   *  linked skills when it has links. Shown explicitly on the card. */
  skillsToConfirm: QuickQueueSkill[];
  /** Which rule produced `skillsToConfirm` (named state, never guessed). */
  confirmScope: QuickConfirmScope;
};

type OrganizationEmbed = {
  organization_id: string | null;
  organizations: { display_name: string | null; legal_name: string | null } | null;
} | null;

function organizationOf(embed: unknown): { id: string | null; name: string | null } {
  const e = embed as OrganizationEmbed;
  return {
    id: e?.organization_id ?? null,
    name: e?.organizations?.display_name ?? e?.organizations?.legal_name ?? null,
  };
}

export async function fetchQuickReviewQueue(): Promise<QuickQueueEntry[]> {
  const supabase = await createClient();

  // Gated reviewable set: the ONE `reviewable_journal_entry_ids` read, shared
  // with the decisions count in the same render (request-scoped, see
  // reviewable-count.ts), parsed by the shared `reviewableIdsOf`. `[]`: none
  // wait, or the RPC is not installed here (an honest empty queue). Null: the
  // read FAILED — thrown like the entries read below, never returned as
  // "nothing to review" (SEP-7; duplication audit ORG-7: this read used to drop
  // its error and answer an empty queue while the inbox said "could not load").
  const reviewableIds = reviewableIdsOf(await readReviewableJournalEntryIds());
  if (reviewableIds === null) {
    throw new Error("review_queue_unavailable:reviewable_ids");
  }
  if (reviewableIds.length === 0) return [];

  // LEFT join on workers, never !inner (walk 2026-10-11): a learner's
  // workers row is hidden from their institution by least privilege
  // (can_view_worker: student grants no worker visibility), so an inner join
  // dropped every student entry the institution may read AND review. The
  // name falls back to NO_READABLE_NAME; the entry itself stays reviewable.
  const { data: rows, error: rowsError } = await supabase
    .from("journal_entries")
    .select(
      `id, original_text, created_at, worker_id, project_id, workers(${WORKER_NAME_FIELDS}), engagement_contexts(organization_id, organizations(display_name, legal_name))`,
    )
    .in("id", reviewableIds)
    .order("created_at", { ascending: true });
  // FAILED ≠ EMPTY (SEP-7). A read that failed is thrown, never returned as
  // "nothing to review": the quick inbox names the state, and the chat and
  // the opening brief already catch a thrown read and say nothing rather than
  // invent an empty queue.
  if (rowsError) {
    throw new Error(`review_queue_unavailable:${rowsError.code ?? "unknown"}`);
  }
  const entries = rows ?? [];
  if (entries.length === 0) return [];

  const workerIds = [
    ...new Set(entries.map((r) => r.worker_id).filter(Boolean)),
  ] as string[];
  const entryIds = entries.map((r) => r.id);
  const projectIds = [...new Set(entries.map((r) => r.project_id).filter(Boolean))] as string[];

  // THE FOUR FOLLOW-UP READS IN ONE ROUND TRIP (perf 2026-12-02). Each needs
  // only the entries read above (their workers, ids and projects), never
  // another's answer; they ran one after another, four sequential waves on
  // every company home and quick inbox (production: ~1.8 s of the owner
  // home's 3.4 s read window). Same reads, same bounds, same failure states.
  const [wsRes, linkRes, wdRes, prRes] = await Promise.all([
    workerIds.length > 0
      ? supabase
          .from("worker_skills")
          .select("worker_id, skill_id, verified, skills(slug)")
          .in("worker_id", workerIds)
      : null,
    // The entry ↔ skill links (bounded to the reviewable ids; RLS lets the
    // manager of the entry's organization read them).
    supabase
      .from("journal_entry_skills")
      .select("journal_entry_id, skill_id")
      .in("journal_entry_id", entryIds),
    // Stated work days and hours, one bounded read.
    supabase
      .from("journal_entry_metrics")
      .select("entry_id, metric_slug, value_text, value_numeric, unit_slug, created_at")
      .in("entry_id", entryIds),
    // The entries' project titles, one bounded read under the caller's RLS.
    projectIds.length > 0
      ? supabase.from("projects").select("id, title").in("id", projectIds)
      : null,
  ]);

  // Declared-unverified skills per worker — the candidate set. A failed read
  // is a NAMED state (`skillsUnavailable`), never an empty list pretending
  // the worker has nothing to confirm.
  const skillsByWorker = new Map<string, QuickQueueSkill[]>();
  let skillsUnavailable = false;
  if (wsRes !== null) {
    if (wsRes.error) {
      skillsUnavailable = true;
    } else {
      for (const r of wsRes.data ?? []) {
        const slug = (r.skills as { slug: string | null } | null)?.slug;
        if (!r.worker_id || !r.skill_id || !slug) continue;
        if (r.verified === true) continue; // already verified — nothing to confirm
        const list = skillsByWorker.get(r.worker_id) ?? [];
        list.push({ id: r.skill_id, slug });
        skillsByWorker.set(r.worker_id, list);
      }
    }
  }

  // A failed links read means "links unknown" → the per-worker fallback
  // applies, still fully listed.
  let linksByEntry: Map<string, Set<string>> | null = new Map();
  if (linkRes.error) {
    linksByEntry = null;
  } else {
    for (const l of linkRes.data ?? []) {
      if (!l.journal_entry_id || !l.skill_id) continue;
      const set = linksByEntry.get(l.journal_entry_id) ?? new Set<string>();
      set.add(l.skill_id);
      linksByEntry.set(l.journal_entry_id, set);
    }
  }

  // Unreadable metrics → the filing day, the same fallback `resolveWorkDay`
  // applies to an entry with no stated day, and no hours line: the reviewer
  // reads the text, no number is made up.
  const metricRows = new Map<string, WorkTimeMetricRow[]>();
  for (const m of (wdRes.data ?? []) as (WorkTimeMetricRow & { entry_id: string })[]) {
    const list = metricRows.get(m.entry_id) ?? [];
    list.push(m);
    metricRows.set(m.entry_id, list);
  }

  // A failed or refused project read leaves the titles unknown (null); the
  // queue itself is never withheld for a label.
  const projectTitles = new Map<string, string | null>();
  for (const p of prRes?.data ?? []) projectTitles.set(p.id, p.title ?? null);

  return entries.map((r) => {
    const workerName = resolveWorkerName(r.workers as WorkerNameRow);
    const depth = recognizeEntryDepth(r.original_text ?? "");
    const scoped = scopeSkillsToConfirm({
      linkedSkillIds: linksByEntry === null ? null : (linksByEntry.get(r.id) ?? new Set()),
      workerUnverified: skillsUnavailable
        ? null
        : r.worker_id
          ? (skillsByWorker.get(r.worker_id) ?? [])
          : [],
    });
    return {
      id: r.id,
      workerId: r.worker_id ?? null,
      workerName,
      readableWorkerId: r.worker_id && r.workers ? r.worker_id : null,
      organizationId: organizationOf(r.engagement_contexts).id,
      organizationName: organizationOf(r.engagement_contexts).name,
      projectId: r.project_id ?? null,
      projectName: r.project_id ? (projectTitles.get(r.project_id) ?? null) : null,
      createdAt: r.created_at,
      workDay: resolveWorkDay(metricRows.get(r.id) ?? [], r.created_at),
      hours: reviewerHoursOf({ id: r.id, createdAt: r.created_at, metrics: metricRows.get(r.id) ?? [] }),
      originalText: r.original_text ?? "",
      recognizedSlugs: depth.works.map((w) => w.slug),
      skillsToConfirm: scoped.skills,
      confirmScope: scoped.scope,
    };
  });
}
