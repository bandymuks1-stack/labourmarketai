/**
 * THE LAST DAY A DATE FIELD CAN HOLD. Without a `max` the year of a native date
 * field takes six digits: where the year is written first (lt-LT, sv-SE) typing
 * 20270331 gives "202703-03-01". With one it takes four, and the typing moves
 * on to the month. The shared `Input` sets it; an `<input>` that styles itself
 * states it (guard: `lib/guards/date-field-year.test.ts`).
 */
export const LAST_DATE = "9999-12-31";
export const LAST_MONTH = "9999-12";

/** The default `max` of a field of this type; undefined when it holds no date. */
export function lastDateFor(type: string | undefined): string | undefined {
  if (type === "date") return LAST_DATE;
  if (type === "month") return LAST_MONTH;
  if (type === "datetime-local") return `${LAST_DATE}T23:59`;
  return undefined;
}
