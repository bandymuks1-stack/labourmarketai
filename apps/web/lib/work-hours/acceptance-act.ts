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

/** An entry a team of another organization recorded on the project. */
export type TeamActEntry = { readonly work: EntryWorkTime; readonly review: ReviewResult };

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
    /** Confirmed entries that state no duration: work, not "0 h". */
    readonly withoutDuration: number;
  };
};

const add = (parts: readonly Amount[]): Amount => ({
  hours: sumHours(parts.map((p) => p.hours)),
  dayUnits: sumHours(parts.map((p) => p.dayUnits)),
});

/** `team` = the teams' entries of the period; `null` = not all could be read,
 *  so what is left out is unknown. */
export function buildAcceptanceAct(
  projectId: string,
  rows: readonly CrewHoursRow[],
  team: readonly TeamActEntry[] | null,
): AcceptanceAct {
  const groups = new Map<string, { day: string; site: string | null; people: Set<string>; parts: Amount[] }>();
  const unconfirmed: Amount[] = [];
  const otherConfirmed: Amount[] = [];
  let withoutDuration = 0;

  const own = rows.filter((r) => r.projectId === projectId && r.confirmation !== "rejected");
  const dayOf = (r: CrewHoursRow) => `${r.workerId}|${r.day}`;
  const recorded = own.filter((r) => r.source === "company");
  // A journal entry beside the organization's own record of that person's day ON
  // THIS PROJECT is answered by the record. Beside a record of another project,
  // or when only the entry is confirmed, it is left out and said.
  const recordedDays = new Set(recorded.map(dayOf));
  const confirmedDays = new Set(recorded.filter((r) => r.confirmation === "approved").map(dayOf));

  for (const row of own) {
    const amount: Amount = { hours: row.hours ?? 0, dayUnits: row.dayUnits };
    if (row.confirmation !== "approved") {
      if (row.notCounted === null || !recordedDays.has(dayOf(row))) unconfirmed.push(amount);
      continue;
    }
    if (row.notCounted !== null) {
      if (!confirmedDays.has(dayOf(row))) otherConfirmed.push(amount);
      continue;
    }
    if (amount.hours <= 0 && amount.dayUnits <= 0) {
      withoutDuration += 1;
      continue;
    }
    const key = JSON.stringify([row.day, row.site]);
    const group = groups.get(key) ?? { day: row.day, site: row.site, people: new Set(), parts: [] };
    group.people.add(row.workerId);
    group.parts.push(amount);
    groups.set(key, group);
  }
  for (const { work, review } of team ?? []) {
    if (review === "rejected") continue;
    (review === "approved" ? otherConfirmed : unconfirmed).push({
      hours: work.totalHours,
      dayUnits: work.totalDayUnits,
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
      withoutDuration,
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
    else if (a.hours > 0 || a.dayUnits > 0) leftOut.push([t(`act.${key}`), "", "", ...amount(a)]);
  }
  if (withoutDuration > 0) leftOut.push([t("act.withoutDuration"), "", "", withoutDuration]);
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
