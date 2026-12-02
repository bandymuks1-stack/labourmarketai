import "server-only";

/**
 * WEEKLY PERSONAL INTELLIGENCE — server read (value train 2, B1).
 *
 * Thin composition over CANONICAL reads only — this file adds no query truth
 * of its own beyond the worker's OWN journal rows in the trailing week:
 *
 *   - window arithmetic: `journalReportWindow` / `windowCreatedAtBounds`
 *     (lib/journal/journal-window-report — the one place "a week" is defined);
 *   - market state: `getWorkerJobRecommendations` (the board's own engine and
 *     counts — no second matching path, §19 basis carried whole);
 *   - worker identity: `getWorkerCoreRow` (the canonical request-cached
 *     workers-row read).
 *
 * MINIMISED SELECT: ids + created_at only. The entry text and photos are
 * never requested (journal-window privacy rule). Own-rows RLS applies — this
 * runs as the signed-in worker, never service-role.
 *
 * A failed journal read degrades to `available: false` (the deriver then
 * emits `journal_unavailable`) — a wrong count is worse than none.
 */
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getWorkerCoreRow, getWorkerSkillRows, readWorkerCoreRow } from "../data/worker-core";
import { countedOnce } from "../journal/counted-once";
import { countConfirmedEntries, type ConfirmationRow } from "../journal/review-status";
import { readWorkerEntrySkillLinks } from "../journal/entry-skill-link-read";
import { cvSkillTier } from "../cv-export/skill-tiers";
import { linksOnCvLiveEntries } from "../cv-export/cv-entries";
import { readAllPages } from "../journal/journal-list-core";
import { getWorkerJobRecommendations } from "../opportunities/recommendations";
import {
  journalReportWindow,
  windowCreatedAtBounds,
  type JournalReportWindow,
} from "../journal/journal-window-report";
import {
  deriveWeeklyPersonalIntelligence,
  type WeeklyJournalFacts,
  type WeeklyOpportunityFacts,
  type WeeklyPersonalIntelligence,
} from "./weekly-intelligence-model";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { weeklyDigestEntityId } from "@/lib/notifications/weekly-digest-emitter";

/** Same cap as the canonical window report — an honest upper bound. */
const ENTRY_READ_LIMIT = 2000;

const UNAVAILABLE_OPPORTUNITIES: WeeklyOpportunityFacts = {
  available: false,
  totalRecommendable: 0,
  seenAvailable: false,
  newCount: 0,
  appearedThisWeekCount: 0,
  boardTruncated: false,
  top: [],
};

export type WeeklyReceiptBounds = ReturnType<typeof windowCreatedAtBounds>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

type EntryLiveFlags = {
  id: string;
  deleted_at: string | null;
  superseded_by: string | null;
  correction_of: string | null;
};

export type WeeklyIntelligenceResult =
  | { readonly kind: "no-worker" }
  | { readonly kind: "ready"; readonly intelligence: WeeklyPersonalIntelligence };

async function readOwnWeeklyJournalFacts(
  supabase: SupabaseClient,
  workerId: string,
  todayIso: string,
  subjectProfileId: string | null,
  completeCoverage = false,
  receiptBounds?: WeeklyReceiptBounds,
): Promise<WeeklyJournalFacts> {
  const window: JournalReportWindow = receiptBounds
    ? { key: "week", startIso: receiptBounds.gteIso.slice(0, 10), endIso: receiptBounds.ltIso.slice(0, 10) }
    : journalReportWindow("week", todayIso);
  const { gteIso, ltIso } = receiptBounds ?? windowCreatedAtBounds(window);
  const unavailable: WeeklyJournalFacts = {
    window,
    available: false,
    entryCount: 0,
    confirmedCount: 0,
    lastEntryAtIso: null,
  };
  try {
    const entriesRes = await asAny(supabase)
      .from("journal_entries")
      .select("id, created_at, correction_of", completeCoverage ? { count: "exact" } : undefined)
      .eq("worker_id", workerId)
      .gte("created_at", gteIso)
      .lt("created_at", ltIso)
      .is("superseded_by", null)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(ENTRY_READ_LIMIT);
    if (entriesRes.error || (completeCoverage && entriesRes.count !== (entriesRes.data ?? []).length)) {
      return unavailable;
    }
    // COUNTED ONCE (lib/journal/counted-once.ts): a confirmed original that
    // was corrected and resubmitted is one day of work, not two.
    const entries = countedOnce(
      (entriesRes.data ?? []) as {
        id: string;
        created_at: string | null;
        correction_of: string | null;
      }[],
    );

    let confirmedCount = 0;
    if (entries.length > 0) {
      const confRes = await asAny(supabase)
        .from("journal_entry_confirmations")
        .select("entry_id, confirmation_scope, created_at, confirmer_id", completeCoverage ? { count: "exact" } : undefined)
        .in(
          "entry_id",
          entries.map((e) => e.id),
        );
      // A failed confirmation read degrades the whole block rather than
      // silently reporting every entry as unconfirmed.
      if (confRes.error || (completeCoverage && confRes.count !== (confRes.data ?? []).length)) {
        return unavailable;
      }
      // ONE definition of "confirmed" (lib/journal/review-status.ts): the
      // latest decision is an approval by someone other than the person. The
      // old test - "has any decision row" - counted a rejection and the
      // person's own approval as confirmed.
      const byEntry = new Map<string, ConfirmationRow[]>();
      for (const c of (confRes.data ?? []) as (ConfirmationRow & {
        entry_id: string | null;
      })[]) {
        if (typeof c.entry_id !== "string") continue;
        byEntry.set(c.entry_id, [...(byEntry.get(c.entry_id) ?? []), c]);
      }
      confirmedCount = countConfirmedEntries(
        entries.map((e) => ({
          id: e.id,
          journal_entry_confirmations: byEntry.get(e.id) ?? null,
        })),
        subjectProfileId,
      );
    }

    const last = entries.length > 0 ? entries[entries.length - 1] : null;
    return {
      window,
      available: true,
      entryCount: entries.length,
      confirmedCount,
      lastEntryAtIso: last?.created_at ?? null,
    };
  } catch {
    return unavailable;
  }
}

/**
 * The signed-in worker's weekly personal intelligence. `no-worker` for
 * accounts without a worker profile — surfaces render nothing then.
 */
export const getWeeklyPersonalIntelligence = cache(
  async (completeJournalCoverage = false): Promise<WeeklyIntelligenceResult> => {
    const worker = await getWorkerCoreRow();
    if (!worker) return { kind: "no-worker" };

    const supabase = await createClient();
    const todayIso = (await viewerWorkToday()).todayIso;

    const [journal, recs, skillRows, linkRead, entryFlags] = await Promise.all([
      readOwnWeeklyJournalFacts(supabase, worker.id, todayIso, worker.profile_id ?? null, completeJournalCoverage),
      getWorkerJobRecommendations(),
      // Request-cached canonical worker_skills read (own rows) — carries the
      // slug identity plus verified/source provenance.
      getWorkerSkillRows(),
      // DURABLE journal→skill links (own rows). `worker_skills.source` can
      // stay 'work_journal' after the last link was removed (the source
      // reconciliation is best-effort — skill-source-apply.ts names the link
      // rows as the remaining truth), so backing is derived from the links,
      // never from the loose source value.
      readWorkerEntrySkillLinks(supabase, worker.id),
      // Which entries those links sit on may still back a skill: a link on a
      // superseded, deleted or counted-twice entry does not — the Living CV's
      // own rule (`linksOnCvLiveEntries`). Ids and flags only, no entry text.
      readAllPages<EntryLiveFlags>(() =>
        asAny(supabase)
          .from("journal_entries")
          .select("id, deleted_at, superseded_by, correction_of")
          .eq("worker_id", worker.id)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true }),
      ),
    ]);

    // A failed link or entry read is NOT an empty result: the signal becomes
    // unavailable (null → omitted), never a guess. A truncated entry read is
    // treated the same: a link on an unread entry cannot be judged.
    let journalBackedSlugs: ReadonlySet<string> | null = null;
    if (linkRead.ok && !linkRead.truncated && !entryFlags.error && !entryFlags.truncated) {
      const linkedSkillIds = new Set(
        linksOnCvLiveEntries(linkRead.rows, entryFlags.rows).map((r) => r.skill_id),
      );
      const backed = new Set<string>();
      for (const row of skillRows) {
        const slug = row.skills?.slug;
        if (typeof slug !== "string" || !slug) continue;
        // Backed = THE canonical CV tier is above "declared" (duplication
        // finding G-8 — no second reading of the row). `row.verified` is the
        // STANDING confirmation (getWorkerSkillRows → withStandingConfirmation),
        // so a withdrawn confirmation does not lift the skill; the durable
        // link is the journal support.
        if (
          cvSkillTier({
            slug,
            verified: row.verified,
            source: row.source,
            journalSupported: row.skill_id !== null && linkedSkillIds.has(row.skill_id),
          }) !== "declared"
        ) {
          backed.add(slug);
        }
      }
      journalBackedSlugs = backed;
    }

    const opportunities =
      recs.kind === "ready"
        ? {
            available: recs.boardAvailable,
            totalRecommendable: recs.totalRecommendable,
            seenAvailable: recs.seenAvailable,
            newCount: recs.newCount,
            appearedThisWeekCount: recs.appearedThisWeekCount,
            boardTruncated: recs.boardTruncated,
            top: recs.recommendations,
          }
        : UNAVAILABLE_OPPORTUNITIES;

    return {
      kind: "ready",
      intelligence: deriveWeeklyPersonalIntelligence(
        journal,
        opportunities,
        journalBackedSlugs,
      ),
    };
  },
);


export type WeeklyJournalDigestResult =
  | { readonly kind: "missing" | "unavailable" }
  | { readonly kind: "ready"; readonly intelligence: WeeklyPersonalIntelligence; readonly bounds: WeeklyReceiptBounds };

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** The historical summary's seven-day interval ends at the persisted receipt
 *  time. The cron's earlier scan instant was never stored. The hash identifies
 *  its ISO week and must agree with that receipt before it can supply a period. */
export async function getOwnWeeklyJournalDigest(
  recipientProfileId: string,
  entityId: string | string[],
): Promise<WeeklyJournalDigestResult> {
  if (typeof entityId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entityId)) {
    return { kind: "missing" };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await asAny(supabase).from("notification_events")
      .select("created_at")
      .eq("recipient_profile_id", recipientProfileId)
      .eq("event_type", "weekly_digest")
      .eq("entity_type", "weekly_digest")
      .eq("entity_id", entityId.toLowerCase())
      .eq("metadata->>focus", "journal")
      .maybeSingle();
    if (error) return { kind: "unavailable" };
    if (!data) return { kind: "missing" };
    const created = typeof data.created_at === "string" ? Date.parse(data.created_at) : NaN;
    if (!Number.isFinite(created)) return { kind: "unavailable" };
    const receipt = new Date(created).toISOString();
    const anchor = receipt.slice(0, 10);
    if (weeklyDigestEntityId(anchor) !== entityId.toLowerCase()) return { kind: "missing" };

    const ownWorker = await readWorkerCoreRow({ supabase, userId: recipientProfileId });
    if (!ownWorker.ok) return { kind: "unavailable" };
    const worker = ownWorker.value;
    if (!worker || worker.profile_id !== recipientProfileId) return { kind: "missing" };
    const bounds = { gteIso: new Date(created - SEVEN_DAYS_MS).toISOString(), ltIso: receipt };
    const journal = await readOwnWeeklyJournalFacts(supabase, worker.id, anchor, recipientProfileId, true, bounds);
    if (!journal.available) return { kind: "unavailable" };
    return { kind: "ready", intelligence: deriveWeeklyPersonalIntelligence(journal, UNAVAILABLE_OPPORTUNITIES), bounds };
  } catch {
    return { kind: "unavailable" };
  }
}
