import { describe, expect, it, vi } from "vitest";

import { decideEntryTime, filledFromEntry, filledFromText, type EntryTime, type FilledTime } from "@/lib/journal/entry-time-decision";
import { entryTimeFragment } from "@/lib/journal/entry-time-fragment";
import { reviewTimeSuggestion } from "@/lib/journal/intake-work-time";
import { deriveEntryWorkTime } from "@/lib/journal/work-time";
import { extractJournalSuggestions } from "@/lib/structuring/extract-journal-suggestions";

// Each case reads whole sentences; a busy machine needs longer than 5 s.
vi.setConfig({ testTimeout: 60_000 });

/**
 * The composer's time field, from the sentence to the counted hours: confirmed,
 * edited or discarded, beside kept and discarded work items, with and without a
 * quantity. The same functions the composer calls, in the same order.
 */
const h = (value: number): EntryTime => ({ value, unit: "hours" });
const d = (value: number): EntryTime => ({ value, unit: "days" });

type Answers = { time?: EntryTime | "discarded"; drop?: number[]; quantity?: boolean };

function review(sentence: string): Review {
  const parsed = extractJournalSuggestions(sentence);
  const offered = reviewTimeSuggestion(sentence, "2026-12-22", parsed);
  const items = offered.fragments.length > 1 ? offered.fragments : [];
  return { items: items.map((f) => f.time && { value: f.time.value, unit: f.time.unitSlug }), filled: filledFromText(parsed, { time: offered.time, fragments: items }), quantity: parsed.quantity !== null };
}

type Review = { items: (EntryTime | null)[]; filled: FilledTime | null; quantity: boolean };

function save(from: Review, { time, drop = [], quantity = from.quantity }: Answers = {}) {
  const items = from.items.map((t, i) => ({ kept: !drop.includes(i), time: t }));
  const decision = decideEntryTime({
    time: time === "discarded" ? null : (time ?? (from.filled && { value: from.filled.value, unit: from.filled.unit })),
    filled: from.filled,
    items,
    hasQuantity: quantity,
  });
  if (!decision.ok) return { stop: [decision.time, ...decision.items] };
  const { slot, ownItem, corrected } = decision;
  const saved = items.flatMap((f, i) => (f.kept && f.time ? [corrected?.index === i ? corrected.time : f.time] : []));
  if (ownItem) {
    const own = entryTimeFragment("Darbas", ownItem.value, ownItem.unit);
    saved.push({ value: own.timeValue, unit: own.timeUnit });
  }
  const day = deriveEntryWorkTime({
    entryId: "e",
    createdAt: "2026-12-22T10:00:00Z",
    originalText: "x",
    metrics: [
      ...saved.flatMap((t, i) => [
        { metric_slug: "parsed_fragment", value_text: `${i + 1}|w`, value_numeric: null, unit_slug: null },
        { metric_slug: "fragment_time", value_text: String(i + 1), value_numeric: t.value, unit_slug: t.unit },
      ]),
      ...(slot ? [{ metric_slug: "quantity", value_text: null, value_numeric: slot.value, unit_slug: slot.unit }] : []),
    ],
  });
  return { hours: day.totalHours, days: day.totalDayUnits, setAside: day.conflict?.value ?? null, corrected: corrected?.index ?? null };
}

const counted = (hours: number, corrected: number | null = null, days = 0) => ({ hours, days, setAside: null, corrected });

describe("nothing edited, everything confirmed", () => {
  it.each<[string, number, number]>([
    ["1 dieną klijavau plyteles, 1 val. glaisčiau", 1, 1],
    ["2 dienas klijavau plyteles, 2 val. glaisčiau", 2, 2],
    ["Mūrijau 4 val, tinkavau 3 val, 20 m2", 7, 0],
    ["Mūrijau 2 val, tinkavau 2 val", 4, 0],
    ["Klijavau plyteles 1 val 30 min, glaisčiau sienas 2 val, 20 m2", 3.5, 0],
    ["9 valandas dirbau: 5 val. klijavau plyteles, 4 val. glaisčiau, 35 m2", 9, 0],
    ["Dirbau 7 valandas, sudėjau 50 vnt", 7, 0],
    ["Dirbau 15 val., iš jų 2 val. koordinavimas.", 15, 0],
    ["Dirbau nuo 8 iki 17, 30 min pertrauka", 8.5, 0],
  ])("%s", (sentence, hours, days) => {
    const from = review(sentence);
    for (const quantity of [false, true]) expect(save(from, { quantity }), String(quantity)).toEqual(counted(hours, null, days));
  });

  it("a day whose own total and items disagree is asked about, not guessed", () => {
    const from = review("Šiandien 9 val. dirbau: 5 val. klojau plyteles, 2 val. glaisčiau, 30 m²");
    expect(save(from)).toEqual({ stop: [h(9), h(7)] });
    expect(save(from, { time: h(7) })).toEqual(counted(7));
    expect(save(from, { time: "discarded" })).toEqual(counted(7));
    expect(save(from, { drop: [0, 1] })).toEqual(counted(9));
  });
});

describe("the time field is edited", () => {
  const two = review("Mūrijau 4 val, tinkavau 3 val, 20 m2");
  const total = review("9 valandas dirbau: 5 val. klijavau plyteles, 4 val. glaisčiau, 35 m2");
  const long = review("Klijavau plyteles 1 val 30 min, glaisčiau sienas 2 val, 20 m2");

  it.each([true, false])("quantity %s: it corrects the item it was read from", (quantity) => {
    expect(save(two, { time: h(5), quantity })).toEqual(counted(8, 0));
    expect(save(two, { time: { value: 270, unit: "minutes" }, quantity })).toEqual(counted(7.5, 0));
    expect(save(two, { time: d(4), quantity })).toEqual(counted(3, 0, 4));
    expect(save(long, { time: h(2), quantity })).toEqual(counted(4, 0));
  });

  it.each([true, false])("quantity %s: a time the items already hold is no contradiction", (quantity) => {
    expect(save(long, { time: h(1.5), quantity })).toEqual(counted(3.5));
    expect(save(two, { time: h(7), quantity })).toEqual(counted(7)); // the sum
    expect(save(total, { time: { value: 540, unit: "minutes" }, quantity })).toEqual(counted(9));
  });

  it.each([true, false])("quantity %s: a changed total is told, and every answer to it saves", (quantity) => {
    expect(save(total, { time: h(8), quantity })).toEqual({ stop: [h(8), h(9)] });
    expect(save(total, { time: h(4), quantity })).toEqual({ stop: [h(4), h(9)] }); // as long as one item
    expect(save(total, { time: h(9), quantity })).toEqual(counted(9));
    expect(save(total, { time: "discarded", quantity })).toEqual(counted(9));
    expect(save(total, { time: h(8), drop: [0, 1], quantity })).toEqual(counted(8));
  });

  it("equal durations: the item that was read is the one corrected", () => {
    const equal = review("Mūrijau 2 val, tinkavau 2 val, 20 m2");
    expect(save(equal, { time: h(3) })).toEqual(counted(5, 0));
    // It was discarded: the other one is not touched in its place.
    expect(save(equal, { time: h(3), drop: [0] })).toEqual({ stop: [h(3), h(2)] });
    // "1 val" is read from the first phrase, though the second is 1 h exactly.
    const later = review("Klijavau plyteles 1 val 30 min, glaisčiau sienas 1 val, 20 m2");
    expect(save(later, { time: h(2) })).toEqual(counted(3, 0));
    const days = review("2 dienas klijavau plyteles, 2 val. glaisčiau");
    expect(save(days, { time: h(3) })).toEqual(counted(3, 1, 2));
  });
});

describe("the item the time was read from is discarded", () => {
  const two = review("Mūrijau 4 val, tinkavau 3 val, 20 m2");
  it.each([true, false])("quantity %s", (quantity) => {
    expect(save(two, { drop: [0], quantity })).toEqual({ stop: [h(4), h(3)] });
    expect(save(two, { drop: [0], time: h(5), quantity })).toEqual({ stop: [h(5), h(3)] });
    expect(save(two, { drop: [0], time: h(0), quantity })).toEqual({ stop: [h(0), h(3)] });
    expect(save(two, { drop: [0], time: h(3), quantity })).toEqual(counted(3));
    expect(save(two, { drop: [0], time: "discarded", quantity })).toEqual(counted(3));
    expect(save(two, { drop: [0, 1], quantity })).toEqual(counted(4));
    expect(save(two, { drop: [1], quantity })).toEqual(counted(4));
  });
});

describe("a saved entry opened for editing", () => {
  const entry = (time: EntryTime, items: EntryTime[]) => ({
    items,
    filled: filledFromEntry({ value: time.value, unitSlug: time.unit }, items.map((t) => ({ rawPhrase: "w", time: { value: t.value, unitSlug: t.unit } }))),
    quantity: false,
  });

  it("only its text is edited: it holds what it held", () => {
    expect(save(entry(d(1), [d(1), h(1)]))).toMatchObject({ hours: 1, days: 1, corrected: null });
    expect(save(entry(h(1), [d(1), h(1)]))).toMatchObject({ hours: 1, days: 1, corrected: null });
    expect(save(entry(h(9), [h(5), h(2)]))).toEqual({ hours: 7, days: 0, setAside: 9, corrected: null });
    expect(save(entry(h(7.25), []))).toEqual(counted(7.25));
  });

  it("its time is edited, or a quantity takes the slot", () => {
    expect(save(entry(h(1), [d(1), h(1)]), { time: h(2) })).toEqual(counted(2, 1, 1));
    expect(save(entry(d(1), [d(1), h(1)]), { quantity: true })).toEqual(counted(1, null, 1));
    expect(save(entry(h(9), [h(5), h(2)]), { quantity: true })).toEqual({ stop: [h(9), h(7)] });
    expect(save(entry(h(9), [h(5), h(2)]), { time: h(8) })).toEqual({ stop: [h(8), h(7)] });
    expect(save(entry(h(8), []), { quantity: true })).toEqual(counted(8));
  });
});
