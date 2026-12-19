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
  const recorded = (r: RecordedHours) =>
    r.kind === "unknown"
      ? t("unread")
      : r.kind === "teamLog"
        ? t("teamLogPerson")
        : r.entries === 0 && !r.atLeast
          ? t("noEntries")
          : atLeast(hours(r.hours), r.atLeast);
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
  return { t, hours, atLeast, day, recorded, planned, daysWindow };
}
