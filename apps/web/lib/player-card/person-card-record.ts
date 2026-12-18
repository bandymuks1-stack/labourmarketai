import type { ProfessionalExperience } from "@/lib/journal/professional-experience";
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
 * YEARS ARE NEVER INVENTED. A record whose dates fall inside one calendar year
 * belongs to that year. Journal work is split by its own work days. A record
 * that spans several years and carries no per-day hours stays one row named
 * by its span ("2023–2025"): its hours are not spread over years by a guess.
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
  /** Attributable journal hours on the skill, when the work reading has them. */
  readonly hours: number | null;
};

export type PersonCardRecord = {
  /** null = the experience reading could not be made (UNKNOWN). */
  readonly totals: { readonly recordedHours: number; readonly confirmedHours: number } | null;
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

  // ── skills: evidenced first, the person's own word not at all ────────
  const skillHours = new Map<string, number>();
  for (const s of wi?.skills ?? []) skillHours.set(s.skillId, s.attributedHours);
  const evidenceOrder = (s: PersonCardSkillInput) => (s.state === "verified" ? 0 : 1);
  const topSkills: PersonCardSkill[] = input.skills
    .filter((s) => s.state !== "declared" && s.label.trim().length > 0)
    .map((s) => ({ ...s, hours: skillHours.has(s.id) ? (skillHours.get(s.id) as number) : null }))
    .sort((a, b) => evidenceOrder(a) - evidenceOrder(b) || (b.hours ?? -1) - (a.hours ?? -1) || a.label.localeCompare(b.label))
    .slice(0, PERSON_CARD_TOP_SKILLS);

  // ── kinds of work: only when the reading is all-time ─────────────────
  const allTime = wi !== null && wi.focus === "all" && wi.focusRange === null;
  const professions: PersonCardProfession[] | null = allTime
    ? wi.activities
        .filter((a) => a.hours > 0)
        .map((a) => ({ key: a.key, hours: round2(a.hours), entries: a.entries, lastWorkedDay: a.lastWorkedDay }))
        .sort((a, b) => b.hours - a.hours || a.key.localeCompare(b.key))
    : null;
  const unnamedHours = allTime ? round2(wi.unlabelledHours) : 0;

  if (!experience || !experience.hours) {
    return { totals: null, years: [], professions, unnamedHours, latestConfirmed: null, topSkills };
  }

  // ── years and confirmation over the counted lines ────────────────────
  const counted = experience.lines.filter((l) => l.counted);
  const keys = new Set(experience.lines.map((l) => l.key));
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

  let confirmedTotal = 0;
  let latest: PersonCardLatestConfirmed | null = null;
  let latestKey = "";
  for (const l of counted) {
    const confirmed = l.source === "journal" ? l.confirmedHours : (l.attestedHours ?? 0);
    confirmedTotal += confirmed;

    // A counted journal line with no set-aside sibling holds every work day
    // of its (context, project): its own days split it by year exactly.
    const journalDays =
      l.source === "journal" && wi && l.key.endsWith("|c") && !keys.has(`${l.key.slice(0, -2)}|p`)
        ? (wi.journalAllTime.find(
            (j) => j.engagementContextId === l.engagementContextId && j.projectId === l.projectId,
          )?.hoursByDay ?? null)
        : null;
    if (journalDays && journalDays.length > 0) {
      for (const d of journalDays) {
        const y = yearOf(d.day);
        add(y, y, d.hours, d.confirmedHours);
      }
    } else {
      add(yearOf(l.from), yearOf(l.to ?? l.from), l.hours, confirmed);
    }

    if (confirmed > 0) {
      const at = `${l.to ?? l.from ?? ""}|${l.from ?? ""}`;
      if (latest === null || at > latestKey) {
        latestKey = at;
        latest = {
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
    totals: { recordedHours: experience.hours.total, confirmedHours: round2(confirmedTotal) },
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
