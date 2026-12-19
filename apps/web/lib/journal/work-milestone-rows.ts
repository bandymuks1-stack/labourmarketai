import {
  WORK_MILESTONE_PERIODS,
  milestonesInPeriod,
  type WorkMilestone,
  type WorkMilestoneKind,
  type WorkMilestonePeriod,
  type WorkMilestoneState,
  type WorkMilestonesReading,
} from "@/lib/journal/work-milestones";
import { createUtcFormatter } from "@/lib/time/display";

/**
 * The work milestones as the rows a surface prints: one wording for the
 * person's own profile, their Living CV and an organization's view of a
 * member, so one fact never reads two ways. Pure: the caller hands in its
 * translator (`cvSections.workMilestones`), its formatters and the address of
 * the evidence THIS viewer may open; nothing is read here.
 *
 * `organization` view: the reading was built from what an organization may
 * see of a member, so a "first" is the first IN THAT ORGANIZATION'S RECORDS
 * and is worded so. The facts that would restate the viewer's own
 * organization or the skills list beside it are left out.
 */

export type WorkMilestoneView = "own" | "organization";

type Values = Record<string, string | number>;
export type MilestoneTranslator = (key: string, values?: Values) => string;

export type WorkMilestoneRow = {
  readonly key: string;
  readonly kind: WorkMilestoneKind;
  readonly state: WorkMilestoneState;
  readonly title: string;
  /** Who the work was for / who recorded it, or the ledger's exact figure. */
  readonly detail: string | null;
  readonly stateLabel: string;
  /** ISO day or null = undated. */
  readonly date: string | null;
  /** Machine-readable date at the precision the source states (day or month). */
  readonly dateTime: string | null;
  readonly dateLabel: string;
  /** Where this viewer may open the record; null = nowhere to open. */
  readonly href: string | null;
};

export type WorkMilestoneLabels = {
  readonly title: string;
  readonly periodLabel: string;
  readonly periods: Readonly<Record<WorkMilestonePeriod, string>>;
  readonly nonePeriod: string;
  /** Per period: how many undated facts stand outside it ("" when none). */
  readonly undatedCount: string;
  readonly open: string;
  /** "N more" for the folded remainder, by remainder size. */
  readonly more: Readonly<Record<number, string>>;
  readonly unknown: readonly string[];
};

/** What a surface needs to print the block: nothing left to translate. */
export type WorkMilestonesView = {
  readonly rows: readonly WorkMilestoneRow[];
  readonly byPeriod: Readonly<Record<WorkMilestonePeriod, readonly string[]>>;
  readonly labels: WorkMilestoneLabels;
};

/** Rows shown before the rest folds under one disclosure. */
export const WORK_MILESTONE_ROWS_SHOWN = 6;

/** The facts an organization's view states, each worded as "in your
 *  organization". Competences stay in that page's own skills list (its work
 *  model follows the page's period tab), and projects are not read there. */
const ORGANIZATION_VIEW_KINDS: ReadonlySet<WorkMilestoneKind> = new Set([
  "first_recorded_work",
  "first_confirmed_work",
  "confirmed_hours_reached",
]);

function titleOf(
  m: WorkMilestone,
  view: WorkMilestoneView,
  t: MilestoneTranslator,
  skillName: (slug: string) => string,
  formatHours: (hours: number) => string,
): string {
  const scoped = view === "organization" && ORGANIZATION_VIEW_KINDS.has(m.kind);
  switch (m.kind) {
    case "first_recorded_work":
      return scoped ? t("inOrganization.first_recorded_work") : t("kind.first_recorded_work");
    case "first_confirmed_work":
      return scoped ? t("inOrganization.first_confirmed_work") : t("kind.first_confirmed_work");
    case "organization_first_work":
      return m.organizationName
        ? t("kind.organization_first_work", { organization: m.organizationName })
        : t("kind.organization_first_work_unnamed");
    case "project_finished":
      return m.projectName
        ? t("kind.project_finished", { project: m.projectName })
        : t("kind.project_finished_unnamed");
    case "skill_first_recorded":
      return t("kind.skill_first_recorded", { skill: skillName(m.skillSlug ?? "") });
    case "skill_confirmed":
      return t("kind.skill_confirmed", { skill: skillName(m.skillSlug ?? "") });
    case "confirmed_hours_reached": {
      const hours = formatHours(m.hoursMark ?? 0);
      return scoped ? t("inOrganization.confirmed_hours_reached", { hours }) : t("kind.confirmed_hours_reached", { hours });
    }
  }
}

function detailOf(
  m: WorkMilestone,
  view: WorkMilestoneView,
  t: MilestoneTranslator,
  formatHours: (hours: number) => string,
): string | null {
  if (m.kind === "confirmed_hours_reached") {
    return m.confirmedHours !== null ? t("confirmedTotal", { hours: formatHours(m.confirmedHours) }) : null;
  }
  // The organization is in the title already, and it is the viewer's own in
  // an organization's view.
  if (m.kind === "organization_first_work" || view === "organization") return null;
  return m.organizationName;
}

export function buildWorkMilestonesView(
  reading: WorkMilestonesReading,
  opts: {
    readonly view: WorkMilestoneView;
    readonly t: MilestoneTranslator;
    /** The catalogue name of a skill slug (the slug's own words when none). */
    readonly skillName: (slug: string) => string;
    readonly formatDay: (iso: string, precision: "day" | "month") => string;
    readonly formatHours: (hours: number) => string;
    readonly hrefFor: (m: WorkMilestone) => string | null;
  },
): WorkMilestonesView {
  const { view, t } = opts;
  const shown = (m: WorkMilestone) => view === "own" || ORGANIZATION_VIEW_KINDS.has(m.kind);
  const rows: WorkMilestoneRow[] = reading.milestones.filter(shown).map((m) => ({
    key: m.key,
    kind: m.kind,
    state: m.state,
    title: titleOf(m, view, t, opts.skillName, opts.formatHours),
    detail: detailOf(m, view, t, opts.formatHours),
    stateLabel: t(`state.${m.state}`),
    date: m.date,
    dateTime: m.date ? (m.datePrecision === "month" ? m.date.slice(0, 7) : m.date) : null,
    dateLabel: m.date ? opts.formatDay(m.date, m.datePrecision ?? "day") : t("undated"),
    href: opts.hrefFor(m),
  }));

  const keys = new Set(rows.map((r) => r.key));
  const byPeriod = {} as Record<WorkMilestonePeriod, readonly string[]>;
  for (const period of WORK_MILESTONE_PERIODS) {
    const inPeriod = milestonesInPeriod(reading, period);
    byPeriod[period] = [...inPeriod.dated, ...inPeriod.undated].map((m) => m.key).filter((k) => keys.has(k));
  }
  // An undated fact belongs to no period: counted apart there, never dropped.
  const undatedOutside = rows.filter((r) => r.date === null).length;

  const more: Record<number, string> = {};
  for (const period of WORK_MILESTONE_PERIODS) {
    const rest = byPeriod[period].length - WORK_MILESTONE_ROWS_SHOWN;
    if (rest > 0) more[rest] = t("more", { count: rest });
  }

  const unknown: string[] = [];
  if (reading.unknown.olderEntries) unknown.push(t("unknown.olderEntries"));
  if (reading.unknown.organizationRecords) unknown.push(t("unknown.organizationRecords"));
  if (reading.unknown.organizations) unknown.push(t("unknown.organizations"));
  // Finished projects are read for the person's own surfaces only.
  if (reading.unknown.projects && view === "own") unknown.push(t("unknown.projects"));

  return {
    rows,
    byPeriod,
    labels: {
      title: t("title"),
      periodLabel: t("periodLabel"),
      periods: {
        this_year: t("period.this_year"),
        last_365_days: t("period.last_365_days"),
        all: t("period.all"),
      },
      nonePeriod: t("nonePeriod"),
      undatedCount: undatedOutside > 0 ? t("undatedCount", { count: undatedOutside }) : "",
      open: t("open"),
      more,
      unknown,
    },
  };
}

/** Whether the block has anything to print: a list, a note about an unread
 *  part, or (no view at all) the sentence that the history was not read. */
export function workMilestonesHaveContent(view: WorkMilestonesView | null): boolean {
  return view === null || view.rows.length > 0 || view.labels.unknown.length > 0;
}

/** UTC day or month of an ISO day, in the reader's locale. */
export function milestoneDayFormatter(locale: string): (iso: string, precision: "day" | "month") => string {
  const day = createUtcFormatter(locale, { year: "numeric", month: "short", day: "numeric" });
  const month = createUtcFormatter(locale, { year: "numeric", month: "long" });
  return (iso, precision) => (precision === "month" ? month(iso) : day(iso)) ?? iso;
}
