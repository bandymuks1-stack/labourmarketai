import { resolveWorkDayDetail, type WorkTimeMetricRow } from "@/lib/journal/work-time";
import { isValidIsoDate } from "@/lib/journal/work-date";
import { countedOnce } from "@/lib/journal/counted-once";
import { isLiveJournalEntry, type LiveJournalEntryFlags } from "@/lib/journal/journal-list-core";

/**
 * THE ENTRIES THE VERIFIED CV MAY STAND BEHIND: live (not deleted, not
 * superseded) and counted once per correction chain. Both the employer
 * "Confirmed Work Proof" rows and the separate "accepted by the client" count
 * are read over exactly this set, so a deleted entry, a superseded entry or a
 * withdrawn original replaced by its live correction can never carry either.
 * Pure.
 */
export function cvLiveEntries<
  T extends LiveJournalEntryFlags & { id: string; correction_of?: string | null },
>(rows: readonly T[] | null | undefined): T[] {
  return countedOnce((rows ?? []).filter((e) => isLiveJournalEntry(e)));
}

/**
 * THE JOURNAL→SKILL LINKS A SKILL MAY BE "BACKED" BY: only links whose entry
 * is in `cvLiveEntries`. A skill the person removed in a correction keeps its
 * link row on the superseded entry, and a deleted entry keeps its links; neither
 * backs a skill. The Living CV and every surface that says "backed by your work"
 * (the weekly card, the opportunities page, the weekly digest) read this one
 * rule, so they cannot disagree on the same skill. Pure.
 */
export function linksOnCvLiveEntries<L extends { journal_entry_id: string }>(
  links: readonly L[],
  entries: readonly (LiveJournalEntryFlags & { id: string; correction_of?: string | null })[] | null | undefined,
): L[] {
  const counted = new Set(cvLiveEntries(entries).map((e) => e.id));
  return links.filter((l) => counted.has(l.journal_entry_id));
}

/** The confirmation timestamp and the journal's UTC save day are observations
 *  of different events. Only a valid, stated day identifies when the work happened. */
export function cvProofDates(
  metrics: readonly WorkTimeMetricRow[],
  savedAt: string | null,
  confirmedAt: string,
  presentation: "document" | "own-screen" = "document",
) {
  const resolved = resolveWorkDayDetail(metrics, savedAt ?? "");
  const entryDate = resolved.basis === "stated" && isValidIsoDate(resolved.day) ? resolved.day : null;
  const dates = { entryDate, confirmedAt };
  const savedDay = savedAt?.slice(0, 10);
  if (presentation === "own-screen" && !entryDate && savedDay && isValidIsoDate(savedDay)) {
    return { ...dates, entrySavedDay: savedDay };
  }
  return dates;
}
