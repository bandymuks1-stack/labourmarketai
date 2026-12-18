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
  const recorded = (r: RecordedHours) =>
    r.kind === "unknown" ? t("unread") : r.kind === "teamLog" ? t("teamLogPerson") : r.entries === 0 ? t("noEntries") : atLeast(hours(r.hours), r.atLeast);
  const planned = (p: PlannedHours) =>
    p.kind === "unknown"
      ? t("unread")
      : p.kind === "none"
        ? t("notPlanned")
        : atLeast(
            p.hours === null
              ? t("daysNoTimes", { n: p.days })
              : p.daysWithoutTimes > 0
                ? `${hours(p.hours)} + ${t("daysNoTimes", { n: p.daysWithoutTimes })}`
                : hours(p.hours),
            p.atLeast,
          );
  return { t, hours, atLeast, day, recorded, planned };
}
