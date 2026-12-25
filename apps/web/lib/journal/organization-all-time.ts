import { isValidIsoDate } from "@/lib/journal/work-date";
import { spanHoldsAnyDay } from "@/lib/organization-evidence/hours-counted-once";
import type {
  WorkIntelligence,
  WorkIntelligenceOrganizationPeriodRecord,
} from "@/lib/journal/work-intelligence";

/**
 * ALL-TIME WORK THE ORGANIZATIONS RECORDED ABOUT THE PERSON — day records AND
 * period records, one figure (owner correction 2026-10-09, #2169).
 *
 * A period record ("800 h, 2025-06-01 → 2025-11-30" from an imported
 * document) stays out of every day/week/month/year sum: it has no days, and
 * splitting it would invent a distribution (owner rule 2026-09-23). But
 * "all time" contains every span by definition, so an all-time total that
 * leaves it out under-states the person's recorded work — on the Living CV
 * the 800 h counted nowhere.
 *
 * Recognition depends ONLY on the canonical record (dates, hours, provenance).
 * No invoice, payment, settlement or counterparty confirmation is consulted
 * or required. What is stated stays separate from what is confirmed: this is
 * RECORDED work; `approvedHours` (day records only) remains its own fact.
 *
 * Double counting is refused, not guessed: a period record whose span holds a
 * day record of the SAME organization may be a summary of those days, so it is
 * listed (`overlapping`) and not added to `totalHours`.
 *
 * `null` = the organization ledger could not be read (UNKNOWN, never zero).
 */
export type OrganizationAllTime = {
  /** Sum of day records, all time (the model's `organizationRecords.all`). */
  readonly dayHours: number;
  readonly days: number;
  /** Sum of period records counted into `totalHours`. */
  readonly periodHours: number;
  readonly periodRecords: number;
  /** Period records not added because a same-organization day record lies in their span. */
  readonly overlapping: readonly WorkIntelligenceOrganizationPeriodRecord[];
  /** dayHours + periodHours — the person's all-time organization-recorded work. */
  readonly totalHours: number;
  readonly importedHours: number;
  readonly approvedHours: number;
  /** Earliest and latest day covered by any counted record, ISO; null when none. */
  readonly from: string | null;
  readonly to: string | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A stated day after the history's end is a plan, not work done. An impossible date is no plan. */
export const isPlannedDay = (day: string, historyEndIso: string): boolean =>
  isValidIsoDate(day) && day > historyEndIso;

/** An aggregate has no daily breakdown. Keep it in the source ledger until
 *  neither bound extends beyond the inclusive history end. */
export function periodExtendsBeyondHistory(
  period: Pick<WorkIntelligenceOrganizationPeriodRecord, "periodStart" | "periodEnd">,
  historyEndIso: string,
): boolean {
  return isPlannedDay(period.periodEnd, historyEndIso) || isPlannedDay(period.periodStart, historyEndIso);
}

/** The owner can see why a recorded period total is not counted yet.
 * A future plan or an unreadable ledger does not establish work in progress. */
export function hasOpenRecordedPeriod(wi: WorkIntelligence | null): boolean {
  if (!wi?.organizationRecords?.some((p) => p.key === "all") || !isValidIsoDate(wi.historyEndIso)) return false;
  return (wi.organizationPeriodRecords ?? []).some((period) =>
    Number.isFinite(period.hours) && period.hours > 0 &&
    isValidIsoDate(period.periodStart) && period.periodStart <= wi.historyEndIso &&
    isPlannedDay(period.periodEnd, wi.historyEndIso),
  );
}

export function organizationAllTime(wi: WorkIntelligence | null): OrganizationAllTime | null {
  const all = wi?.organizationRecords?.find((p) => p.key === "all") ?? null;
  if (!wi || !all) return null;
  // The same rule as the person's experience: what has not come yet is a plan.
  const notYet = (day: string) => isPlannedDay(day, wi.historyEndIso);
  const periods = (wi.organizationPeriodRecords ?? []).filter((p) => !periodExtendsBeyondHistory(p, wi.historyEndIso));
  const dayRecords = (wi.organizationDayRecords ?? wi.organizationContextRecords ?? []).filter(
    (r) => r.status !== "rejected" && Number.isFinite(r.hours) && r.hours > 0,
  );

  let periodHours = 0;
  let periodRecords = 0;
  let from: string | null = null;
  let to: string | null = null;
  const widen = (a: string, b: string) => {
    if (from === null || a < from) from = a;
    if (to === null || b > to) to = b;
  };
  for (const r of dayRecords) if (!notYet(r.workDate)) widen(r.workDate, r.workDate);

  const overlapping: WorkIntelligenceOrganizationPeriodRecord[] = [];
  for (const p of periods) {
    const overlaps = spanHoldsAnyDay(
      p.periodStart,
      p.periodEnd,
      dayRecords.filter((d) => d.organizationId === p.organizationId).map((d) => d.workDate),
    );
    if (overlaps) {
      overlapping.push(p);
      continue;
    }
    periodHours += p.hours;
    periodRecords += 1;
    widen(p.periodStart, p.periodEnd);
  }

  return {
    dayHours: all.hours,
    days: all.daysWorked,
    periodHours: round2(periodHours),
    periodRecords,
    overlapping,
    totalHours: round2(all.hours + periodHours),
    importedHours: round2(all.importedHours + periodHours),
    approvedHours: all.approvedHours,
    from,
    to,
  };
}

/**
 * The organization-recorded hours of all time that NO journal figure already
 * holds — the line the Work Intelligence "all time" tile names beside the
 * journal hours (#2169, 2026-10-15: the tile read "25.58 h" while the person's
 * 800 h imported period counted only in a box further down).
 *
 * Day records that describe a live journal entry (`linkedHours`) are the SAME
 * work the journal tile already counts, so they are left out; everything else
 * the all-time rule counts (other day records + non-overlapping periods) is
 * the remainder. Shown beside the journal figure, never added into it.
 * `null` = the ledger could not be read (UNKNOWN, never zero).
 */
export function organizationHoursBeyondJournal(wi: WorkIntelligence | null): number | null {
  const allTime = organizationAllTime(wi);
  if (!allTime) return null;
  const linked = wi?.organizationRecords?.find((p) => p.key === "all")?.linkedHours ?? 0;
  return Math.max(0, round2(allTime.totalHours - linked));
}
