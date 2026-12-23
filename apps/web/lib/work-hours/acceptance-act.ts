/**
 * WORK-ACCEPTANCE ACT — one project's CONFIRMED hours of a period, as a sheet
 * the contractor and the customer sign. Pure: no IO, no Date.now().
 *
 * A third encoding of the hours file (`crew-hours.ts`), never a new count: a
 * line is a day and a site, its hours the confirmed rows that file counts, so
 * every hour once. What is left out is said on the act, never added.
 *
 * The act leaves the organization, so it says how many people worked and not
 * who, and names no other participant of the chain (decision 0033). It states
 * recorded hours only: no price, tax or legal wording; the signature lines
 * are empty.
 */
import type { ReviewResult } from "@/lib/journal/review-status";
import type { EntryWorkTime } from "@/lib/journal/work-time";
import { exportFileSlug } from "@/lib/projects/operations-report";
import type { XlsxCell } from "@/lib/reports/xlsx-table";
import { sumHours } from "@/lib/work-hours/allocations-model";
import type { CrewHoursRow } from "@/lib/work-hours/crew-hours";

type Amount = { readonly hours: number; readonly dayUnits: number };

/** An entry recorded on the project in another workspace, a team's for one. */
export type TeamActEntry = {
  readonly work: EntryWorkTime;
  readonly review: ReviewResult;
  /** The organization's own hour records that point at the entry. */
  readonly recordIds: readonly string[];
};

export type AcceptanceActLine = Amount & {
  readonly day: string;
  /** `null` = the site could not be read; `""` = the record names none. */
  readonly site: string | null;
  readonly people: number;
};

export type AcceptanceAct = {
  readonly lines: readonly AcceptanceActLine[];
  readonly total: Amount;
  readonly leftOut: {
    readonly unconfirmed: Amount | null;
    /** Confirmed, and not added: possibly the same work as the organization's
     *  own record of that day, or recorded by a team in its own workspace. */
    readonly otherConfirmed: Amount | null;
    /** Entries, confirmed or not, that state no duration: work, not "0 h". */
    readonly withoutDuration: number | null;
  };
};

const statesAmount = (a: Amount): boolean => a.hours > 0 || a.dayUnits > 0;

const add = (parts: readonly Amount[]): Amount => ({
  hours: sumHours(parts.map((p) => p.hours)),
  dayUnits: sumHours(parts.map((p) => p.dayUnits)),
});

/** `team` = the entries of the period from other workspaces; `null` = not all
 *  could be read, so what is left out is unknown. */
export function buildAcceptanceAct(
  projectId: string,
  rows: readonly CrewHoursRow[],
  team: readonly TeamActEntry[] | null,
): AcceptanceAct {
  const groups = new Map<string, { day: string; site: string | null; people: Set<string>; parts: Amount[] }>();
  const unconfirmed: Amount[] = [];
  const otherConfirmed: Amount[] = [];
  let withoutDuration = 0;
  const leaveOut = (to: Amount[], amount: Amount) => {
    if (statesAmount(amount)) to.push(amount);
    else withoutDuration += 1;
  };

  const own = rows.filter((r) => r.projectId === projectId && r.confirmation !== "rejected");
  const dayOf = (r: CrewHoursRow) => `${r.workerId}|${r.day}`;
  const recorded = own.filter((r) => r.source === "company");
  const confirmed = recorded.filter((r) => r.confirmation === "approved");
  // A journal entry the organization's own record ON THIS PROJECT points at, or
  // one beside its record of that person's day, is answered by the record.
  // Beside a record of another project or period, or when only the entry is
  // confirmed, it is left out and said.
  const recordedDays = new Set(recorded.map(dayOf));
  const confirmedDays = new Set(confirmed.map(dayOf));
  const recordedIds = new Set(recorded.flatMap((r) => r.recordIds));
  const confirmedIds = new Set(confirmed.flatMap((r) => r.recordIds));
  const pointedAt = (e: { readonly recordIds: readonly string[] }, ids: ReadonlySet<string>) =>
    e.recordIds.some((id) => ids.has(id));

  for (const row of own) {
    const amount: Amount = { hours: row.hours ?? 0, dayUnits: row.dayUnits };
    if (row.confirmation !== "approved") {
      const answered = recordedDays.has(dayOf(row)) || pointedAt(row, recordedIds);
      if (row.notCounted === null || !answered) leaveOut(unconfirmed, amount);
      continue;
    }
    if (row.notCounted !== null) {
      const answered = confirmedDays.has(dayOf(row)) || pointedAt(row, confirmedIds);
      if (!answered) leaveOut(otherConfirmed, amount);
      continue;
    }
    if (!statesAmount(amount)) {
      withoutDuration += 1;
      continue;
    }
    const key = JSON.stringify([row.day, row.site]);
    const group = groups.get(key) ?? { day: row.day, site: row.site, people: new Set(), parts: [] };
    group.people.add(row.workerId);
    group.parts.push(amount);
    groups.set(key, group);
  }
  for (const entry of team ?? []) {
    if (entry.review === "rejected") continue;
    const approved = entry.review === "approved";
    if (pointedAt(entry, approved ? confirmedIds : recordedIds)) continue;
    leaveOut(approved ? otherConfirmed : unconfirmed, {
      hours: entry.work.totalHours,
      dayUnits: entry.work.totalDayUnits,
    });
  }

  const lines = [...groups.values()]
    .map((g) => ({ day: g.day, site: g.site, people: g.people.size, ...add(g.parts) }))
    .sort((a, b) => a.day.localeCompare(b.day) || (a.site ?? "").localeCompare(b.site ?? ""));
  return {
    lines,
    total: add(lines),
    leftOut: {
      unconfirmed: team === null ? null : add(unconfirmed),
      otherConfirmed: team === null ? null : add(otherConfirmed),
      withoutDuration: team === null ? null : withoutDuration,
    },
  };
}

export type AcceptanceActFacts = {
  readonly projectTitle: string;
  readonly contractor: string;
  /** `null` = no single customer is recorded: the line stays empty. */
  readonly customer: string | null;
  readonly range: { readonly start: string; readonly end: string };
};

const LINE = "______________________________";

/** The act as one sheet. `t` reads `reports.org.hours`. */
export function acceptanceActSheet(
  act: AcceptanceAct,
  facts: AcceptanceActFacts,
  t: (key: string) => string,
): {
  readonly header: readonly string[];
  readonly rows: readonly (readonly XlsxCell[])[];
  readonly columnWidths: readonly number[];
  readonly boldRows: readonly number[];
} {
  const unknown = t("file.unknown");
  const rows: XlsxCell[][] = [];
  const boldRows: number[] = [];
  // The title is sheet row 1, so the row pushed now is `length + 1`.
  const push = (row: XlsxCell[], bold = false) => {
    rows.push(row);
    if (bold) boldRows.push(rows.length + 1);
  };
  const amount = (a: Amount): XlsxCell[] => [a.hours > 0 ? a.hours : "", a.dayUnits > 0 ? a.dayUnits : ""];

  push([t("file.columns.project"), facts.projectTitle]);
  push([t("act.contractor"), facts.contractor]);
  push([t("act.customer"), facts.customer ?? LINE]);
  push([t("act.period"), `${facts.range.start} – ${facts.range.end}`]);
  push([]);
  push(
    [
      t("file.columns.date"),
      t("file.columns.site"),
      t("act.people"),
      t("file.columns.hours"),
      t("file.columns.days"),
    ],
    true,
  );
  for (const l of act.lines) push([l.day, l.site ?? unknown, l.people, ...amount(l)]);
  push([t("act.total"), "", "", ...amount(act.total)], true);

  const { unconfirmed, otherConfirmed, withoutDuration } = act.leftOut;
  const leftOut: XlsxCell[][] = [];
  for (const [key, a] of [["unconfirmed", unconfirmed], ["otherConfirmed", otherConfirmed]] as const) {
    if (a === null) leftOut.push([t(`act.${key}`), "", "", unknown]);
    else if (statesAmount(a)) leftOut.push([t(`act.${key}`), "", "", ...amount(a)]);
  }
  // A number of entries, so it stands in the words and never under the hours.
  if (withoutDuration !== 0) leftOut.push([`${t("act.withoutDuration")}: ${withoutDuration ?? unknown}`]);
  if (leftOut.length > 0) {
    push([]);
    push([t("act.leftOut")], true);
    for (const row of leftOut) push(row);
  }

  for (const party of ["contractor", "customer"] as const) {
    push([]);
    push([t(`act.${party}`)], true);
    for (const field of ["name", "signature", "signedOn"] as const) push([t(`act.${field}`), LINE]);
  }
  return { header: [t("act.title")], rows, columnWidths: [40, 32, 22, 12, 12], boldRows };
}

export function acceptanceActFilename(facts: AcceptanceActFacts): string {
  return `${["work-acceptance-act", exportFileSlug(facts.projectTitle), facts.range.start, facts.range.end]
    .filter(Boolean)
    .join("-")}.xlsx`;
}
