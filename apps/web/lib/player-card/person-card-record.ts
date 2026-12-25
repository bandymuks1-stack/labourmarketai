import type { ExperienceHourLine, ProfessionalExperience } from "@/lib/journal/professional-experience";
import { isValidIsoDate } from "@/lib/journal/work-date";
import type { WorkIntelligence } from "@/lib/journal/work-intelligence";

/**
 * THE BACK OF THE PERSON CARD — the professional record, from rows only.
 *
 * The same person card every viewer sees turns over to the record behind it:
 * the experience total of the ONE professional-experience reading (decision
 * 0025, `deriveProfessionalExperience`), the part of it someone other than the
 * person confirmed, the record per calendar year and per kind of work, the
 * best-evidenced skills and the latest confirmed work.
 *
 * Nothing here is a score: no rank, no position among other people, no
 * percentage. Every figure is a sum of rows the caller already may read; a
 * reading that could not be made is `null` (UNKNOWN, never zero).
 *
 * ONE LEDGER, ONE PERIOD. Every hour figure on the card is read from the one
 * hours ledger of that reading (`experience.ledger`): a line counts what is
 * left of it after the overlap-capacity check, and the confirmed figure is
 * the ledger's confirmed state. The headline, the confirmed part and the year
 * rows therefore add up to the same total. Kinds of work and skill hours are
 * given only when the work reading is all-time, like the totals beside them.
 *
 * YEARS ARE NEVER INVENTED. A record whose dates fall inside one calendar year
 * belongs to that year. Journal work is split by the work days the person
 * STATED; hours whose day was only inferred from when the entry was typed in
 * stay undated. A record that spans several years and carries no per-day
 * hours stays one row named by its span ("2023–2025"): its hours are not
 * spread over years by a guess.
 *
 * WORK WITHOUT A STATED AMOUNT IS NOT ZERO HOURS. A journal entry that states
 * no duration, or states it in days, adds nothing to the hour figures. The
 * card carries how many such entries there are (`journal`), so a total of
 * 0 h is never the only thing said about work that was recorded.
 */

export type PersonCardYear = {
  /** Stable key: "2025", "2023-2025" or "undated". */
  readonly key: string;
  readonly fromYear: number | null;
  readonly toYear: number | null;
  readonly hours: number;
  /** Of `hours`, confirmed by someone other than the person. */
  readonly confirmedHours: number;
};

export type PersonCardProfession = {
  /** The kind of work the journal carried (a profession slug or free text). */
  readonly key: string;
  readonly hours: number;
  readonly entries: number;
  readonly lastWorkedDay: string | null;
};

export type PersonCardLatestConfirmed = {
  /** The project the confirmed work was recorded on; null when it names none.
   *  An id only: whether the viewer may open that project is the page's to ask. */
  readonly projectId: string | null;
  readonly label: string | null;
  readonly organizationName: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly confirmedHours: number;
};

export type PersonCardSkillInput = {
  readonly id: string;
  readonly label: string;
  /** The skill row's standing evidence: manager record, journal work, or the person's own word. */
  readonly state: "verified" | "work" | "declared";
};

export type PersonCardSkill = PersonCardSkillInput & {
  /** Attributable journal hours on the skill over ALL time; null when the
   *  work reading covers a narrower period or holds none for the skill. */
  readonly hours: number | null;
};

/** The journal entries behind the hour figures, over ALL time — the work
 *  reading's own all-time row, whatever period tab it is focused on. */
export type PersonCardJournal = {
  readonly entries: number;
  /** Of `entries`: those that state no duration at all. */
  readonly entriesWithoutDuration: number;
  /** Work recorded in `days` units — never converted into hours. */
  readonly dayUnits: number;
};

export type PersonCardRecord = {
  /** null = the experience reading could not be made (UNKNOWN). */
  readonly totals: {
    readonly recordedHours: number;
    /** The lower end when same-day records may be the same work; null = precise. */
    readonly recordedMinHours: number | null;
    readonly confirmedHours: number;
  } | null;
  /** null = no work reading beside the record (nothing is said about entries). */
  readonly journal: PersonCardJournal | null;
  /** Newest first. Empty when there is nothing dated or the reading is unknown. */
  readonly years: readonly PersonCardYear[];
  /** Kinds of work over ALL time; null when the reading covers a narrower period. */
  readonly professions: readonly PersonCardProfession[] | null;
  /** All-time journal hours whose kind of work was not named. */
  readonly unnamedHours: number;
  readonly latestConfirmed: PersonCardLatestConfirmed | null;
  readonly topSkills: readonly PersonCardSkill[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const yearOf = (iso: string | null): number | null => {
  if (!iso) return null;
  const y = Number.parseInt(iso.slice(0, 4), 10);
  return Number.isFinite(y) ? y : null;
};

export const PERSON_CARD_TOP_SKILLS = 5;

export function derivePersonCardRecord(input: {
  readonly experience: ProfessionalExperience | null;
  readonly wi: WorkIntelligence | null;
  readonly skills: readonly PersonCardSkillInput[];
}): PersonCardRecord {
  const { experience, wi } = input;

  // The card never mixes periods: what the work reading says per kind of work
  // and per skill is used only when it is all-time, like the totals.
  const allTime = wi !== null && wi.focus === "all" && wi.focusRange === null;

  // ── skills: evidenced first, the person's own word not at all ────────
  const skillHours = new Map<string, number>();
  if (allTime) for (const s of wi.skills) skillHours.set(s.skillId, s.attributedHours);
  const evidenceOrder = (s: PersonCardSkillInput) => (s.state === "verified" ? 0 : 1);
  const topSkills: PersonCardSkill[] = input.skills
    .filter((s) => s.state !== "declared" && s.label.trim().length > 0)
    .map((s) => ({ ...s, hours: skillHours.has(s.id) ? (skillHours.get(s.id) as number) : null }))
    .sort((a, b) => evidenceOrder(a) - evidenceOrder(b) || (b.hours ?? -1) - (a.hours ?? -1) || a.label.localeCompare(b.label))
    .slice(0, PERSON_CARD_TOP_SKILLS);

  // ── kinds of work: only when the reading is all-time ─────────────────
  const professions: PersonCardProfession[] | null = allTime
    ? wi.activities
        .filter((a) => a.hours > 0)
        .map((a) => ({ key: a.key, hours: round2(a.hours), entries: a.entries, lastWorkedDay: a.lastWorkedDay }))
        .sort((a, b) => b.hours - a.hours || a.key.localeCompare(b.key))
    : null;
  const unnamedHours = allTime ? round2(wi.unlabelledHours) : 0;

  // ── the entries behind the hours: the reading's all-time row ─────────
  const all = wi?.periods.find((p) => p.key === "all") ?? null;
  const journal: PersonCardJournal | null = all
    ? { entries: all.entries, entriesWithoutDuration: all.entriesWithoutDuration, dayUnits: all.dayUnits }
    : null;

  if (!experience || !experience.hours) {
    return { totals: null, journal, years: [], professions, unnamedHours, latestConfirmed: null, topSkills };
  }

  // ── years and confirmation, from the one hours ledger ────────────────
  const counted = experience.lines.filter((l) => l.counted);
  const cutOf = new Map(experience.ledger.capacity.reductions.map((r) => [r.key, r.hours]));
  const stateOf = new Map(experience.ledger.lines.map((x) => [x.key, x]));
  const byYear = new Map<string, { fromYear: number | null; toYear: number | null; hours: number; confirmed: number }>();
  const add = (fromYear: number | null, toYear: number | null, hours: number, confirmed: number) => {
    if (hours <= 0 && confirmed <= 0) return;
    const key =
      fromYear === null || toYear === null ? "undated" : fromYear === toYear ? String(fromYear) : `${fromYear}-${toYear}`;
    const row = byYear.get(key) ?? {
      fromYear: key === "undated" ? null : fromYear,
      toYear: key === "undated" ? null : toYear,
      hours: 0,
      confirmed: 0,
    };
    row.hours += hours;
    row.confirmed += confirmed;
    byYear.set(key, row);
  };

  // The days a counted journal line holds: its (context, project) days that
  // no counted period of the same organization already covers (the one
  // history's rule 1). A day is a calendar day only when the person stated
  // it. null = the days do not add up to the line, so they are not known here.
  const countedPeriods = counted.filter((l) => l.source === "organization_period");
  const withinCountedPeriod = (organizationId: string | null, day: string): boolean =>
    organizationId !== null &&
    isValidIsoDate(day) &&
    countedPeriods.some(
      (p) => p.organizationId === organizationId && p.from !== null && p.to !== null && day >= p.from && day <= p.to,
    );
  const journalDaysOf = (l: ExperienceHourLine, hours: number) => {
    const row = wi?.journalAllTime.find(
      (j) => j.engagementContextId === l.engagementContextId && j.projectId === l.projectId,
    );
    if (!row) return null;
    const own = row.hoursByDay.filter((d) => !withinCountedPeriod(l.organizationId, d.day));
    if (round2(own.reduce((sum, d) => sum + d.hours, 0)) !== hours) return null;
    const stated = new Set(row.entryDays.filter((d) => d.hasStatedWorkDay).map((d) => d.day));
    return own.map((d) => ({
      year: stated.has(d.day) ? yearOf(d.day) : null,
      hours: d.hours,
      confirmedHours: d.confirmedHours,
    }));
  };

  let latest: PersonCardLatestConfirmed | null = null;
  let latestKey = "";
  for (const l of counted) {
    // What the ledger counts of the line, and what of that others confirmed.
    const hours = round2(Math.max(0, l.hours - (cutOf.get(l.key) ?? 0)));
    const confirmed = stateOf.get(l.key)?.byState.confirmed ?? 0;

    if (l.source === "journal") {
      const days = journalDaysOf(l, hours);
      if (days) for (const d of days) add(d.year, d.year, d.hours, d.confirmedHours);
      else add(null, null, hours, confirmed);
    } else {
      add(yearOf(l.from), yearOf(l.to ?? l.from), hours, confirmed);
    }

    if (confirmed > 0) {
      const at = `${l.to ?? l.from ?? ""}|${l.from ?? ""}`;
      if (latest === null || at > latestKey) {
        latestKey = at;
        latest = {
          projectId: l.projectId ?? null,
          label: l.projectName ?? l.label ?? null,
          organizationName: l.organizationName,
          from: l.from,
          to: l.to,
          confirmedHours: round2(confirmed),
        };
      }
    }
  }

  const years: PersonCardYear[] = [...byYear.entries()]
    .map(([key, r]) => ({
      key,
      fromYear: r.fromYear,
      toYear: r.toYear,
      hours: round2(r.hours),
      confirmedHours: round2(r.confirmed),
    }))
    .sort((a, b) => {
      if (a.toYear === null) return 1;
      if (b.toYear === null) return -1;
      return b.toYear - a.toYear || (b.fromYear ?? 0) - (a.fromYear ?? 0);
    });

  return {
    totals: {
      recordedHours: experience.hours.total,
      recordedMinHours: experience.hours.range?.min ?? null,
      confirmedHours: experience.ledger.byState.confirmed,
    },
    journal,
    years,
    professions,
    unnamedHours,
    latestConfirmed: latest,
    topSkills,
  };
}

/**
 * WHAT THE BACK MAY SAY, by viewer. The card never widens what a viewer can
 * read: it re-presents what the page already shows that viewer.
 *  · self — the person themselves; the person page sends them to their own
 *    profile, where their full card lives.
 *  · withheld — a viewer who found the person through the visibility consent:
 *    no record is read at all, the back says when it appears.
 *  · empty — the viewer may read the record and it holds no work yet.
 *  · unknown — the record could not be read, or not completely (a failed read,
 *    a read stopped at its ceiling, unreadable relationships): no total,
 *    never a partial one.
 *  · record — the RLS-scoped record, read completely.
 */
export type PersonCardAccess = "self" | "record" | "empty" | "unknown" | "withheld";

export function personCardAccess(input: {
  readonly viewerIsPerson: boolean;
  readonly recordReadable: boolean;
  /** The viewer's recorded-work read: ok with rows, ok without rows, or failed. */
  readonly recordedWork: "rows" | "none" | "unavailable";
  readonly wi: Pick<WorkIntelligence, "coverage"> | null;
  readonly relationshipsReadable: boolean;
}): PersonCardAccess {
  if (input.viewerIsPerson) return "self";
  if (!input.recordReadable) return "withheld";
  if (input.recordedWork === "unavailable") return "unknown";
  if (input.recordedWork === "none") return "empty";
  if (!input.wi || input.wi.coverage.truncated || !input.relationshipsReadable) return "unknown";
  return "record";
}
