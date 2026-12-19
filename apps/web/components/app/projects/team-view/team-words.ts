"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";

import type { PlannedHours, RecordedHours } from "@/lib/projects/team-view-model";
import { formatUtcDate } from "@/lib/time/display";

/** The words for the team view's facts: an unread figure is said as unread,
 *  a cut one as "at least", never as zero. One source for card, panel, line. */
export function useTeamWords() {
  const t = useTranslations("projectTeamView");
  const format = useFormatter();
  const locale = useLocale();
  const hours = (n: number) => t("hours", { n: format.number(n, { maximumFractionDigits: 1 }) });
  const atLeast = (value: string, cut: boolean) => (cut ? t("atLeast", { value }) : value);
  const day = (iso: string) => formatUtcDate(iso, locale, { day: "numeric", month: "short", year: "numeric" }) ?? iso;
  // "No entries" only for a read that was not cut: a cut one says "at least".
  // Entries that state no duration are said as entries, work recorded in days
  // as days: neither is ever printed as "0 h".
  const recorded = (r: RecordedHours) => {
    if (r.kind === "unknown") return t("unread");
    if (r.kind === "teamLog") return t("teamLogPerson");
    if (r.entries === 0 && !r.atLeast) return t("noEntries");
    const amounts = [
      ...(r.hours > 0 || (r.dayUnits === 0 && r.entriesWithoutDuration === 0) ? [hours(r.hours)] : []),
      ...(r.dayUnits > 0 ? [t("daysNoTimes", { n: r.dayUnits })] : []),
    ];
    const parts = [
      ...(amounts.length > 0 ? [amounts.join(" + ")] : []),
      ...(r.entriesWithoutDuration > 0 ? [t("untimed", { n: r.entriesWithoutDuration })] : []),
    ];
    return atLeast(parts.join(" · "), r.atLeast);
  };
  /** The confirmed part of recorded hours; nothing where no entry states hours. */
  const confirmedOf = (r: RecordedHours) =>
    r.kind === "known" && r.hours > 0 ? t("confirmed", { value: hours(r.confirmedHours) }) : null;
  /** Days and their daily window exactly as the plan states them. */
  const daysWindow = (w: { readonly days: number; readonly from: string; readonly to: string }) =>
    t("daysWindow", { n: w.days, from: w.from, to: w.to });
  // Hours only where a shift pattern names the working days; the rest stays
  // days with their stated window, or days without times. Never one total.
  const planned = (p: PlannedHours) => {
    if (p.kind === "unknown") return t("unread");
    if (p.kind === "none") return t("notPlanned");
    const parts = [
      ...(p.hours !== null ? [hours(p.hours)] : []),
      ...p.windows.map(daysWindow),
      ...(p.daysWithoutTimes > 0 ? [t("daysNoTimes", { n: p.daysWithoutTimes })] : []),
    ];
    return atLeast(parts.length > 0 ? parts.join(" + ") : t("daysNoTimes", { n: p.days }), p.atLeast);
  };
  return { t, hours, atLeast, day, recorded, confirmedOf, planned, daysWindow };
}
