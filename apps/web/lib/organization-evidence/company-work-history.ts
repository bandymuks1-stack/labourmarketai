import { workDescription } from "./import-placeholder-text";
import type { EvidenceRecordView } from "./import-core";

/**
 * THE COMPANY'S IMPORTED WORK HISTORY, SEEN FROM THE PLACE (pure read model).
 *
 * `organization_evidence_records` held a company's real historical timesheet
 * (one record per person-day, plus period aggregates) and the only human
 * surface was a flat, session-bound record list inside the import door. This
 * folds the SAME records into the shape a person thinks in: WHERE the work
 * was, WHEN, WHO worked there, WHAT was done, HOW MANY hours.
 *
 * Nothing here is written, invented or inferred beyond the records:
 *   · a record's place is its resolved work object, else its own source label,
 *     else "no place stated" — never a guess;
 *   · hours are the records' stated hours, summed once; a PERIOD record
 *     (start–end, no single day) is counted apart and NEVER added to day
 *     hours — not in the total, not per place, not per person (never-sum
 *     rule, worker-evidence-read.ts / work-intelligence.ts);
 *   · customer / address / project are reported as PRESENT or ABSENT from the
 *     data (`PlaceScope`), so the surface can say exactly what the import did
 *     and did not carry — no fixture fills the gap.
 */

export interface PlaceObjectFacts {
  readonly id: string;
  readonly name: string;
  readonly addressLine: string | null;
  readonly city: string | null;
  readonly projectId: string | null;
  readonly archived: boolean;
}

export interface PlaceScope {
  /** A project is linked to the work object. */
  readonly hasProject: boolean;
  /** A street/city address is stored on the work object. */
  readonly hasAddress: boolean;
  /** That address as text ("street number, city"), or null. */
  readonly addressText: string | null;
  /** The project the work object belongs to — the link from a place to its
   *  project page. Null when no project is linked (never guessed). */
  readonly projectId: string | null;
}

export interface PlaceGroup {
  /** `o:<workObjectId>`, `l:<label>` or `none`. Stable, URL-safe after encode. */
  readonly key: string;
  readonly kind: "object" | "label" | "none";
  /** Display name: the object's name, else the source label. */
  readonly name: string | null;
  readonly objectId: string | null;
  readonly scope: PlaceScope;
  readonly records: readonly EvidenceRecordView[];
  /** Hours of dated (day) records. */
  readonly dayHours: number;
  /** Hours of period aggregates, kept apart. */
  readonly periodHours: number;
  readonly dayCount: number;
  /** Distinct calendar days with a day record (days between are never invented). */
  readonly recordedDays: number;
  readonly periodCount: number;
  readonly firstDate: string | null;
  readonly lastDate: string | null;
    /** Per person: hours of single days and period aggregates, NEVER summed. */
  readonly people: readonly {
    readonly id: string;
    readonly name: string | null;
    readonly dayHours: number;
    readonly periodHours: number;
  }[];
}

export interface CompanyWorkHistory {
  readonly places: readonly PlaceGroup[];
  readonly totalRecords: number;
  /** Hours of dated single-day records ONLY. Period aggregates are `periodHours`, never added in. */
  readonly dayHours: number;
  /** Hours of period aggregates (start-end, no single day), kept apart. */
  readonly periodHours: number;
  readonly peopleCount: number;
  readonly firstDate: string | null;
  readonly lastDate: string | null;
  /** Records placed on a resolved work object / only on a source label / on neither. */
  readonly byPlacement: { readonly object: number; readonly label: number; readonly none: number };
}

export function placeKeyOf(r: Pick<EvidenceRecordView, "workObjectId" | "contextLabel">): string {
  if (r.workObjectId) return `o:${r.workObjectId}`;
  const label = r.contextLabel?.trim();
  return label ? `l:${label}` : "none";
}

export const isPeriodRecord = (r: Pick<EvidenceRecordView, "activityDate" | "periodStart" | "periodEnd">) =>
  r.activityDate === null && r.periodStart !== null && r.periodEnd !== null;

function minMax(dates: readonly (string | null)[]): [string | null, string | null] {
  const ds = dates.filter((d): d is string => !!d).sort();
  return ds.length ? [ds[0]!, ds[ds.length - 1]!] : [null, null];
}

/**
 * The work a set of records describes, in the organization's OWN words: the
 * most frequent descriptions as written (whitespace folded, compared without
 * case), with how many records say each. Nothing is classified, translated or
 * merged beyond that — "what was done" is what the timesheet said.
 */
export function topWorkDescriptions(
  records: readonly Pick<EvidenceRecordView, "text">[],
  limit = 3,
): { readonly text: string; readonly records: number }[] {
  const by = new Map<string, { text: string; records: number }>();
  for (const r of records) {
    // An importer placeholder is not what was done (import-placeholder-text.ts).
    const text = (workDescription(r.text) ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const key = text.toLocaleLowerCase();
    const e = by.get(key);
    if (e) e.records += 1;
    else by.set(key, { text: text.length > 140 ? `${text.slice(0, 139)}…` : text, records: 1 });
  }
  return [...by.values()].sort((a, b) => b.records - a.records || a.text.localeCompare(b.text)).slice(0, limit);
}

/** One person's documented share of a set of records (e.g. ONE project). */
export interface PersonInRecords {
  readonly personId: string;
  readonly name: string | null;
  readonly firstDate: string | null;
  readonly lastDate: string | null;
  /** Distinct calendar days with a day record. */
  readonly recordedDays: number;
  /** Stated hours on day records. */
  readonly dayHours: number;
  /** Stated hours on period aggregates — apart, never added to dayHours. */
  readonly periodHours: number;
  readonly records: number;
  readonly work: readonly { readonly text: string; readonly records: number }[];
}

/**
 * WHO worked on the place/project these records cover, WHEN, HOW MUCH and on
 * WHAT — folded from the live records only (withdrawn and superseded left
 * out), the same never-sum rule as the place fold. Documented participation:
 * it says nothing about who is assigned today.
 */
export function peopleInRecords(records: readonly EvidenceRecordView[]): PersonInRecords[] {
  const by = new Map<string, EvidenceRecordView[]>();
  for (const r of records) {
    if (r.withdrawn || r.superseded) continue;
    const arr = by.get(r.personId);
    if (arr) arr.push(r);
    else by.set(r.personId, [r]);
  }
  return [...by.entries()]
    .map(([personId, recs]) => {
      const day = recs.filter((r) => !isPeriodRecord(r));
      const per = recs.filter(isPeriodRecord);
      const [first, last] = minMax(recs.flatMap((r) => [r.activityDate, r.periodStart, r.periodEnd]));
      return {
        personId,
        name: recs.find((r) => r.personName)?.personName ?? null,
        firstDate: first,
        lastDate: last,
        recordedDays: new Set(day.map((r) => r.activityDate).filter((d): d is string => !!d)).size,
        dayHours: day.reduce((s, r) => s + (r.hours ?? 0), 0),
        periodHours: per.reduce((s, r) => s + (r.hours ?? 0), 0),
        records: recs.length,
        work: topWorkDescriptions(recs, 2),
      };
    })
    .sort((a, b) => b.dayHours - a.dayHours || b.periodHours - a.periodHours || b.records - a.records);
}

export function buildCompanyWorkHistory(
  records: readonly EvidenceRecordView[],
  objects: readonly PlaceObjectFacts[],
): CompanyWorkHistory {
  // Effective records only (decision 0025): a corrected original is replaced by
  // its correction, never counted beside it.
  const live = records.filter((r) => !r.withdrawn && !r.superseded);
  const objById = new Map(objects.map((o) => [o.id, o]));
  const buckets = new Map<string, EvidenceRecordView[]>();
  for (const r of live) {
    const k = placeKeyOf(r);
    const arr = buckets.get(k);
    if (arr) arr.push(r);
    else buckets.set(k, [r]);
  }

  const places: PlaceGroup[] = [...buckets.entries()].map(([key, recs]) => {
    const kind = key.startsWith("o:") ? "object" : key.startsWith("l:") ? "label" : "none";
    const objectId = kind === "object" ? key.slice(2) : null;
    const obj = objectId ? objById.get(objectId) : undefined;
    const name =
      kind === "object"
        ? (obj?.name ?? recs.find((r) => r.contextLabel)?.contextLabel ?? null)
        : kind === "label"
          ? key.slice(2)
          : null;
    const day = recs.filter((r) => !isPeriodRecord(r));
    const per = recs.filter(isPeriodRecord);
    const [first, last] = minMax(
      recs.flatMap((r) => [r.activityDate, r.periodStart, r.periodEnd]),
    );
    const byPerson = new Map<
      string,
      { id: string; name: string | null; dayHours: number; periodHours: number }
    >();
    for (const r of recs) {
      const p = byPerson.get(r.personId) ?? {
        id: r.personId,
        name: r.personName,
        dayHours: 0,
        periodHours: 0,
      };
      if (isPeriodRecord(r)) p.periodHours += r.hours ?? 0;
      else p.dayHours += r.hours ?? 0;
      byPerson.set(r.personId, p);
    }
    return {
      key,
      kind,
      name,
      objectId,
      scope: {
        hasProject: !!obj?.projectId,
        hasAddress: !!(obj?.addressLine || obj?.city),
        addressText: obj ? [obj.addressLine, obj.city].filter(Boolean).join(", ") || null : null,
        projectId: obj?.projectId ?? null,
      },
      records: [...recs].sort((a, b) =>
        (b.activityDate ?? b.periodStart ?? "").localeCompare(a.activityDate ?? a.periodStart ?? ""),
      ),
      dayHours: day.reduce((s, r) => s + (r.hours ?? 0), 0),
      periodHours: per.reduce((s, r) => s + (r.hours ?? 0), 0),
      dayCount: day.length,
      recordedDays: new Set(day.map((r) => r.activityDate).filter((d): d is string => !!d)).size,
      periodCount: per.length,
      firstDate: first,
      lastDate: last,
      people: [...byPerson.values()].sort(
        (a, b) => b.dayHours - a.dayHours || b.periodHours - a.periodHours,
      ),
    } satisfies PlaceGroup;
  });

  // Placed places first (most hours first); "no place stated" always last.
  places.sort((a, b) => {
    if ((a.kind === "none") !== (b.kind === "none")) return a.kind === "none" ? 1 : -1;
    return b.dayHours - a.dayHours || b.periodHours - a.periodHours;
  });

  const [first, last] = minMax(live.flatMap((r) => [r.activityDate, r.periodStart, r.periodEnd]));
  return {
    places,
    totalRecords: live.length,
    dayHours: live.filter((r) => !isPeriodRecord(r)).reduce((s, r) => s + (r.hours ?? 0), 0),
    periodHours: live.filter(isPeriodRecord).reduce((s, r) => s + (r.hours ?? 0), 0),
    peopleCount: new Set(live.map((r) => r.personId)).size,
    firstDate: first,
    lastDate: last,
    byPlacement: {
      object: live.filter((r) => r.workObjectId).length,
      label: live.filter((r) => !r.workObjectId && r.contextLabel?.trim()).length,
      none: live.filter((r) => !r.workObjectId && !r.contextLabel?.trim()).length,
    },
  };
}

/** A `?year=` value of the history page: a calendar year, or the records that
 *  state no date. */
export type HistoryYear = number | "undated";

export function parseHistoryYear(raw: unknown): HistoryYear | null {
  if (raw === "undated") return "undated";
  return typeof raw === "string" && /^\d{4}$/.test(raw) ? Number(raw) : null;
}

/** One year's records on the history page, by place. */
export function historyYearHref(year: HistoryYear, organizationId: string): string {
  return `/dashboard/company/history?year=${year}&org=${encodeURIComponent(organizationId)}#company-year-detail`;
}

/** Where the count of people in the recorded history opens: who they are. */
export function historyPeopleHref(organizationId: string): string {
  return `/dashboard/company/history?people=1&org=${encodeURIComponent(organizationId)}#company-people-detail`;
}

/** The people that count holds: whoever this organization's own records name. */
export function peopleOfHistory(places: readonly PlaceGroup[], organizationId: string): PersonInRecords[] {
  return peopleInRecords(places.flatMap((p) => p.records).filter((r) => r.organizationId === organizationId));
}

/**
 * The places of ONE year, each holding only that year's records. The year of a
 * record is the one the year timeline counts it in (its day, else the start of
 * its period), and a record another organization keeps is left out, as the
 * timeline leaves it out: a year opens exactly the records its line counts.
 */
export function placesOfYear(
  places: readonly PlaceGroup[],
  year: HistoryYear,
  organizationId: string,
): PlaceGroup[] {
  return places.flatMap((p) => {
    const records = p.records.filter((r) => {
      if (r.organizationId !== organizationId) return false;
      const y = Number((r.activityDate ?? r.periodStart ?? "x").slice(0, 4));
      return year === "undated" ? !Number.isFinite(y) : y === year;
    });
    const fold = records.length > 0 ? buildCompanyWorkHistory(records, []).places[0] : undefined;
    return fold ? [{ ...fold, name: p.name, scope: p.scope }] : [];
  });
}
