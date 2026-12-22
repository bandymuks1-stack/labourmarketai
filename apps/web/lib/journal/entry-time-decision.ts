/**
 * WHAT HAPPENS TO THE COMPOSER'S TIME FIELD ON SAVE. Pure.
 *
 * The field stands beside the work items, and `deriveEntryWorkTime` counts
 * either the items or the entry's own time, never both. So a time the person
 * keeps is one of three things: already in the items, a correction of the item
 * it was read from, or a figure that contradicts them. A contradiction stops
 * the save and is told; it is never stored aside in silence.
 */
import { extractJournalSuggestions } from "@/lib/structuring/extract-journal-suggestions";

export type EntryTime = { readonly value: number; readonly unit: string };

/** The time the form itself put in the field. */
export type FilledTime = EntryTime & {
  /** The work item it was read from (index among the shown items), or null:
   *  the day's total, a clock span, a break. */
  readonly source: number | null;
  /** The text itself states this time and items that do not add up to it. */
  readonly contradicts: boolean;
  /** It comes from the saved entry, not from the text. */
  readonly stored: boolean;
};

type Reading = { readonly value: number; readonly unitSlug: string };
type Item = { readonly rawPhrase: string; readonly time: Reading | null };

const minutes = (t: EntryTime): number =>
  t.unit === "hours" ? Math.round(t.value * 6000) / 100 : Math.round(t.value * 100) / 100;

/** A day has no approved length, so days are only ever compared with days. */
function same(a: EntryTime, b: EntryTime): boolean {
  if ((a.unit === "days") !== (b.unit === "days")) return false;
  return a.unit === "days" ? a.value === b.value : Math.abs(minutes(a) - minutes(b)) < 0.5;
}

const asTime = (r: Reading): EntryTime => ({ value: r.value, unit: r.unitSlug });

/** The sum of the kept items: days and the rest apart. */
export function sumOfTimes(times: readonly EntryTime[]): EntryTime[] {
  const days = times.filter((t) => t.unit === "days").reduce((n, t) => n + t.value, 0);
  const rest = times.filter((t) => t.unit !== "days").reduce((n, t) => n + minutes(t), 0);
  return [
    ...(days > 0 ? [{ value: days, unit: "days" }] : []),
    ...(rest > 0 ? [rest % 15 === 0 ? { value: rest / 60, unit: "hours" } : { value: rest, unit: "minutes" }] : []),
  ];
}

/** Where the time read from the text stands among the items of that text. */
export function filledFromText(
  parsed: {
    readonly time: Reading | null;
    readonly fragments: readonly Item[];
    readonly statedTotal: { readonly matchesFragments: boolean; readonly includesParts?: boolean } | null;
  },
  /** What the review offers (`reviewTimeSuggestion`): no breaks, a span first. */
  offered: { readonly time: Reading | null; readonly fragments: readonly Item[] },
): FilledTime | null {
  if (!offered.time) return null;
  const time = asTime(offered.time);
  const isSpan = !parsed.time || !same(asTime(parsed.time), time);
  // The first phrase that reads as this very time is the one it came from. Its
  // item may hold more ("1 val 30 min" is read as 1 h here), never less: the
  // rest of a stated day carries the words of the whole day.
  const read = isSpan
    ? undefined
    : parsed.fragments.find((f) => {
        const own = extractJournalSuggestions(f.rawPhrase).time;
        if (!f.time || !own || own.unitSlug !== time.unit || own.value !== time.value) return false;
        const item = asTime(f.time);
        return (item.unit === "days") === (time.unit === "days") && (item.unit === "days" ? item.value >= time.value : minutes(item) >= minutes(time));
      });
  const at = read ? offered.fragments.indexOf(read) : -1;
  const total = parsed.statedTotal;
  return {
    ...time,
    source: at < 0 ? null : at,
    contradicts: isSpan || (total !== null && !total.matchesFragments && total.includesParts !== true),
    stored: false,
  };
}

/** The time of a saved entry, opened for editing. */
export function filledFromEntry(time: Reading | null, items: readonly Item[]): FilledTime | null {
  if (!time) return null;
  const at = items.findIndex((f) => f.time?.unitSlug === time.unitSlug && f.time.value === time.value);
  return { ...asTime(time), source: at < 0 ? null : at, contradicts: true, stored: true };
}

export type EntryTimeDecision =
  | {
      readonly ok: true;
      /** Goes to the entry-level slot. */
      readonly slot: EntryTime | null;
      /** Is kept as the entry's own work item: a quantity has the slot. */
      readonly ownItem: EntryTime | null;
      /** Replaces the time of this item. */
      readonly corrected: { readonly index: number; readonly time: EntryTime } | null;
    }
  /** The time and the kept items (their sum) contradict each other. */
  | { readonly ok: false; readonly time: EntryTime; readonly items: readonly EntryTime[] };

export function decideEntryTime(input: {
  /** The time the person kept or wrote; null when discarded or empty. */
  readonly time: EntryTime | null;
  readonly filled: FilledTime | null;
  /** All shown items, in order; `kept` ones are saved. */
  readonly items: readonly { readonly kept: boolean; readonly time: EntryTime | null }[];
  /** A quantity takes the one entry-level slot. */
  readonly hasQuantity: boolean;
}): EntryTimeDecision {
  const { time, filled, items, hasQuantity } = input;
  const counted = { ok: true, slot: null, ownItem: null, corrected: null } as const;
  if (time === null) return counted;

  const timed = items.filter((i) => i.time !== null && i.time.value > 0);
  const kept = timed.filter((i) => i.kept).map((i) => i.time!);
  if (kept.length === 0) {
    if (!hasQuantity) return { ...counted, slot: time };
    return time.value > 0 ? { ...counted, ownItem: time } : counted;
  }

  const untouched = filled !== null && Math.abs(filled.value - time.value) < 0.00005 && filled.unit === time.unit;
  // A saved entry keeps what it holds until the person changes it.
  if (untouched && filled.stored && !hasQuantity) return { ...counted, slot: time };

  const sum = sumOfTimes(kept);
  if (sum.length === 1 && same(sum[0]!, time)) return counted;

  const source = filled?.source ?? null;
  const from = source === null ? null : (items[source] ?? null);
  if (untouched) {
    if (from ? from.kept : !filled.contradicts && kept.length === timed.length) return counted;
  } else if (from?.kept && from.time && time.value > 0) {
    return same(from.time, time) ? counted : { ...counted, corrected: { index: source!, time } };
  }
  if (kept.some((k) => same(k, time))) return counted;
  return { ok: false, time, items: sum };
}
