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
 * The block has two parts. `rows`: first recorded work, first confirmed
 * work, finished projects, steps of confirmed work (and each organization's
 * first work, where the surface asks for it). `competences`: ONE row per
 * competence, holding when it was first recorded in work and whether another
 * party confirmed it, each in its own evidence state — folded under one
 * disclosure so a long skill list never buries the rest.
 *
 * `organization` view: the reading was built from one organization's own
 * records of a member, so a "first" is the first IN THAT ORGANIZATION and is
 * worded so. Other organizations, projects and competences are left out.
 */

export type WorkMilestoneView = "own" | "organization";

type Values = Record<string, string | number>;
export type MilestoneTranslator = (key: string, values?: Values) => string;

export type WorkMilestoneRow = {
  readonly key: string;
  readonly kind: WorkMilestoneKind;
  readonly state: WorkMilestoneState;
  readonly title: string;
  /** Who the work was for, where the title does not already say it. */
  readonly detail: string | null;
  readonly stateLabel: string;
  /** ISO day or null = undated. */
  readonly date: string | null;
  /** Machine-readable date at the precision the source states (day or month). */
  readonly dateTime: string | null;
  /** The date as printed, or the words for "no date stated"; null = the fact
   *  carries no day by its nature (a finished project: a planned end is not
   *  the day it was finished), so nothing is printed for it. */
  readonly dateLabel: string | null;
  /** Where this viewer may open the record; null = nowhere to open. */
  readonly href: string | null;
};

/** One fact about a competence, in the state of the record behind it. */
export type WorkCompetenceFact = {
  readonly state: WorkMilestoneState;
  readonly label: string;
  /** The state in words; null when the label itself already says it. */
  readonly stateLabel: string | null;
  readonly date: string | null;
  readonly dateTime: string | null;
  /** The date as printed, or the words for "no date stated"; null = the fact
   *  carries no day by its nature (a standing confirmation). */
  readonly dateLabel: string | null;
};

export type WorkCompetenceRow = {
  /** The competence's slug. */
  readonly key: string;
  readonly title: string;
  /** The day it was first recorded in work, when every such record states one. */
  readonly date: string | null;
  readonly facts: readonly WorkCompetenceFact[];
  readonly href: string | null;
};

export type WorkMilestoneLabels = {
  readonly title: string;
  readonly periodLabel: string;
  readonly periods: Readonly<Record<WorkMilestonePeriod, string>>;
  /** "N more" for the folded remainder, by remainder size. */
  readonly more: Readonly<Record<number, string>>;
  /** The competence disclosure's heading, by the number of competences in it. */
  readonly competences: Readonly<Record<number, string>>;
  readonly unknown: readonly string[];
};

/** What a surface needs to print the block: nothing left to translate. */
export type WorkMilestonesView = {
  readonly rows: readonly WorkMilestoneRow[];
  readonly competences: readonly WorkCompetenceRow[];
  /** Row keys, then competence keys, each period shows. */
  readonly byPeriod: Readonly<Record<WorkMilestonePeriod, readonly string[]>>;
  readonly competencesByPeriod: Readonly<Record<WorkMilestonePeriod, readonly string[]>>;
  /**
   * The periods worth switching to: all time, and a shorter period only when
   * it holds something and lists something different from the longer one. A
   * switch to an empty or identical list is never offered, so no period ever
   * needs a sentence saying it is empty. One period = no switch.
   */
  readonly periodsOffered: readonly WorkMilestonePeriod[];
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
const COMPETENCE_KINDS: ReadonlySet<WorkMilestoneKind> = new Set(["skill_first_recorded", "skill_confirmed"]);

/**
 * Where the person opens the record behind one of their OWN work milestones:
 * the journal day, the Living CV's history or projects, their skills, or the
 * hours by state. One address book for the profile and the Living CV.
 */
export function ownWorkMilestoneHref(m: WorkMilestone): string {
  switch (m.evidence.kind) {
    case "journal":
      return m.evidence.day ? `/dashboard/journal?date=${m.evidence.day}` : "/dashboard/journal";
    case "organization_history":
      return "/cv?tab=experience";
    case "project":
      return "/cv?tab=projects#cv-projects";
    case "skill":
      return "/dashboard/profile?tab=skills";
    case "hours_ledger":
      return "/dashboard/work-in-numbers";
  }
}

function titleOf(
  m: WorkMilestone,
  view: WorkMilestoneView,
  t: MilestoneTranslator,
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
    case "confirmed_hours_reached": {
      const hours = formatHours(m.hoursMark ?? 0);
      return scoped ? t("inOrganization.confirmed_hours_reached", { hours }) : t("kind.confirmed_hours_reached", { hours });
    }
    // Competences are printed as their own rows (`competenceRows`).
    case "skill_first_recorded":
    case "skill_confirmed":
      return "";
  }
}

function detailOf(m: WorkMilestone, view: WorkMilestoneView): string | null {
  // A step of confirmed work is its step alone: the exact confirmed figure is
  // the hours ledger's, shown once where the hours are.
  if (m.kind === "confirmed_hours_reached") return null;
  // The organization is in the title already, and it is the viewer's own in
  // an organization's view.
  if (m.kind === "organization_first_work" || view === "organization") return null;
  return m.organizationName;
}

/** One row per competence: first recorded in work, and confirmed, together. */
function competenceRows(
  milestones: readonly WorkMilestone[],
  opts: {
    readonly t: MilestoneTranslator;
    readonly skillName: (slug: string) => string;
    readonly formatDay: (iso: string, precision: "day" | "month") => string;
    readonly hrefFor: (m: WorkMilestone) => string | null;
  },
): WorkCompetenceRow[] {
  const { t } = opts;
  const bySlug = new Map<string, { first?: WorkMilestone; confirmed?: WorkMilestone }>();
  for (const m of milestones) {
    if (!COMPETENCE_KINDS.has(m.kind) || !m.skillSlug) continue;
    const entry = bySlug.get(m.skillSlug) ?? {};
    if (m.kind === "skill_first_recorded") entry.first = m;
    else entry.confirmed = m;
    bySlug.set(m.skillSlug, entry);
  }
  const rows = [...bySlug.entries()].map(([slug, { first, confirmed }]): WorkCompetenceRow => {
    const facts: WorkCompetenceFact[] = [];
    if (first) {
      facts.push({
        state: first.state,
        label: t("competence.firstRecorded"),
        stateLabel: t(`state.${first.state}`),
        date: first.date,
        dateTime: first.date,
        dateLabel: first.date ? opts.formatDay(first.date, "day") : t("undated"),
      });
    }
    if (confirmed) {
      facts.push({
        state: confirmed.state,
        label: t("competence.confirmed"),
        stateLabel: null,
        date: null,
        dateTime: null,
        dateLabel: null,
      });
    }
    const title = opts.skillName(slug);
    return {
      key: slug,
      title,
      date: first?.date ?? null,
      facts,
      href: opts.hrefFor((confirmed ?? first) as WorkMilestone),
    };
  });
  // Dated newest first, then the undated ones by name.
  return rows.sort((x, y) => {
    if (x.date !== null && y.date !== null && x.date !== y.date) return x.date < y.date ? 1 : -1;
    if ((x.date === null) !== (y.date === null)) return x.date === null ? 1 : -1;
    return x.title.localeCompare(y.title) || x.key.localeCompare(y.key);
  });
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
    /**
     * Whether to list each organization's first work. False where the same
     * screen already shows every organization with its dates (the Living
     * CV's experience block): one fact is then not stated twice. Own view only.
     */
    readonly organizations?: boolean;
  },
): WorkMilestonesView {
  const { view, t } = opts;
  const shown = (m: WorkMilestone) => {
    if (COMPETENCE_KINDS.has(m.kind)) return false;
    if (view === "organization") return ORGANIZATION_VIEW_KINDS.has(m.kind);
    return m.kind !== "organization_first_work" || opts.organizations !== false;
  };
  const rows: WorkMilestoneRow[] = reading.milestones.filter(shown).map((m) => ({
    key: m.key,
    kind: m.kind,
    state: m.state,
    title: titleOf(m, view, t, opts.formatHours),
    detail: detailOf(m, view),
    stateLabel: t(`state.${m.state}`),
    date: m.date,
    dateTime: m.date ? (m.datePrecision === "month" ? m.date.slice(0, 7) : m.date) : null,
    dateLabel: m.date
      ? opts.formatDay(m.date, m.datePrecision ?? "day")
      : m.kind === "project_finished"
        ? null
        : t("undated"),
    href: opts.hrefFor(m),
  }));
  const competences = view === "own" ? competenceRows(reading.milestones, opts) : [];

  const keys = new Set(rows.map((r) => r.key));
  const byPeriod = {} as Record<WorkMilestonePeriod, readonly string[]>;
  const competencesByPeriod = {} as Record<WorkMilestonePeriod, readonly string[]>;
  const more: Record<number, string> = {};
  const competenceHeadings: Record<number, string> = {};
  for (const period of WORK_MILESTONE_PERIODS) {
    const inPeriod = milestonesInPeriod(reading, period);
    byPeriod[period] = [...inPeriod.dated, ...inPeriod.undated].map((m) => m.key).filter((k) => keys.has(k));
    const start = period === "this_year" ? reading.yearStartIso : reading.last365DaysStartIso;
    competencesByPeriod[period] = competences
      .filter((c) => period === "all" || (c.date !== null && c.date >= start && c.date <= reading.asOfIso))
      .map((c) => c.key);
    const rest = byPeriod[period].length - WORK_MILESTONE_ROWS_SHOWN;
    if (rest > 0) more[rest] = t("more", { count: rest });
    const count = competencesByPeriod[period].length;
    if (count > 0) competenceHeadings[count] = t("competences", { count });
  }
  // All time always; a shorter period only when it holds something and its
  // list is not the same as all time's or a shorter period's already offered.
  const listed = (p: WorkMilestonePeriod) => [...byPeriod[p], ...competencesByPeriod[p].map((k) => `competence:${k}`)].join("\n");
  const seen = new Set<string>([listed("all")]);
  const periodsOffered: WorkMilestonePeriod[] = [];
  for (const period of WORK_MILESTONE_PERIODS) {
    const list = listed(period);
    if (period !== "all" && (list === "" || seen.has(list))) continue;
    seen.add(list);
    periodsOffered.push(period);
  }

  const unknown: string[] = [];
  if (reading.unknown.olderEntries) unknown.push(t("unknown.olderEntries"));
  if (reading.unknown.organizationRecords) unknown.push(t("unknown.organizationRecords"));
  if (reading.unknown.organizations) unknown.push(t("unknown.organizations"));
  // Finished projects and competences are read for the person's own surfaces only.
  if (view === "own") {
    if (reading.unknown.projects) unknown.push(t("unknown.projects"));
    // Older entries not read is said above; this is the links alone.
    if (reading.unknown.skills && !reading.unknown.olderEntries) unknown.push(t("unknown.skills"));
  }

  return {
    rows,
    competences,
    byPeriod,
    competencesByPeriod,
    periodsOffered,
    labels: {
      title: t("title"),
      periodLabel: t("periodLabel"),
      periods: {
        this_year: t("period.this_year"),
        last_365_days: t("period.last_365_days"),
        all: t("period.all"),
      },
      more,
      competences: competenceHeadings,
      unknown,
    },
  };
}

/** Whether the view states at least one fact (a row or a competence). */
export function workMilestonesHaveFacts(view: WorkMilestonesView | null): boolean {
  return view !== null && (view.rows.length > 0 || view.competences.length > 0);
}

/** Whether the block has anything to print: a fact, a note about an unread
 *  part, or (no view at all) the sentence that the history was not read. */
export function workMilestonesHaveContent(view: WorkMilestonesView | null): boolean {
  return view === null || workMilestonesHaveFacts(view) || view.labels.unknown.length > 0;
}

/** UTC day or month of an ISO day, in the reader's locale. */
export function milestoneDayFormatter(locale: string): (iso: string, precision: "day" | "month") => string {
  const day = createUtcFormatter(locale, { year: "numeric", month: "short", day: "numeric" });
  const month = createUtcFormatter(locale, { year: "numeric", month: "long" });
  return (iso, precision) => (precision === "month" ? month(iso) : day(iso)) ?? iso;
}
