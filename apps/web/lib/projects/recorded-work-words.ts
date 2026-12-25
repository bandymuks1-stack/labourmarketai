/**
 * The words for work recorded on a project (FN-2.4): hours as hours, work
 * recorded in days as days, entries that state no duration as entries. An
 * amount nobody stated is never printed as "0 h". One composition for the
 * team view (card, panel, tile) and the operations centre; each surface
 * passes its own wording for the three parts.
 */

export interface RecordedWorkAmount {
  readonly hours: number;
  readonly dayUnits: number;
  readonly entriesWithoutDuration: number;
}

export interface RecordedWorkWording {
  readonly hours: (n: number) => string;
  readonly days: (n: number) => string;
  readonly untimed: (n: number) => string;
}

/** Hours are said where an entry states them, or where there is nothing else
 *  to say (a true zero). Days and entries without a duration follow. */
export function recordedWorkWords(r: RecordedWorkAmount, w: RecordedWorkWording): string {
  const amounts = [
    ...(r.hours > 0 || (r.dayUnits === 0 && r.entriesWithoutDuration === 0) ? [w.hours(r.hours)] : []),
    ...(r.dayUnits > 0 ? [w.days(r.dayUnits)] : []),
  ];
  return [
    ...(amounts.length > 0 ? [amounts.join(" + ")] : []),
    ...(r.entriesWithoutDuration > 0 ? [w.untimed(r.entriesWithoutDuration)] : []),
  ].join(" · ");
}

/** Work is recorded and none of it states hours (so no hours figure is
 *  said): a confirmed-hours figure beside it would read as "nothing
 *  confirmed", so none is shown. */
export function recordedWithoutHours(r: RecordedWorkAmount): boolean {
  return r.hours === 0 && (r.dayUnits > 0 || r.entriesWithoutDuration > 0);
}

/** For a surface that says day records on a line of their own ("+ N d."):
 *  the same amount with the days left to that line, so the composition
 *  speaks of hours and of entries without a duration only. */
export function daysSaidApart(r: RecordedWorkAmount): RecordedWorkAmount {
  return { hours: r.hours, dayUnits: 0, entriesWithoutDuration: r.entriesWithoutDuration };
}
