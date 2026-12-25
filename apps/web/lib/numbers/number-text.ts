/**
 * THE ONE READER OF A TYPED NUMBER. Every field where a person types an amount,
 * hours, a rate or a count reads it here, in the browser and on the server.
 *
 * Why it exists (2026-12-22): Chromium drops the comma a person types into
 * `<input type="number">` and calls the result valid, so "20,4" was stored as
 * 204. A comma is the decimal sign in most of Europe, so it is never read as a
 * thousands separator that multiplies the figure. A text that cannot be read
 * with certainty is refused (`null`), never guessed at and never cut short.
 *
 *   "7,5" and "7.5"             -> "7.5"
 *   "1 250,50"                  -> "1250.50"   (spaces group thousands)
 *   "1.250,50" and "1,250.50"   -> "1250.50"   (the last sign is the decimal one)
 *   "1,250", "1.250"            -> null        (1.25 to one person, 1250 to another)
 *   "0,125" and "1250,125"      -> read        (no thousands are written that way)
 *   "1,250,000", "12 50", "8h"  -> null
 *
 * Pure: no IO, no DOM.
 */

/**
 * Most digits kept after the decimal sign: `0` a whole number, `2` money, hours
 * and percent. `3` is only for a figure whose three digits are certain to be
 * decimals (a dinar amount, a percent). `"any"` has no limit and refuses the
 * doubtful "1,250".
 */
export type NumberDecimals = 0 | 1 | 2 | 3 | "any";

/** One sign and three digits after a whole part of one to three digits: "1,250". */
const MAYBE_THOUSANDS = /^-?(?!0+[.,])\d{1,3}[.,]\d{3}$/;

/** The same number written with a decimal point and no grouping, or `null`. */
export function normalizeNumberText(raw: string): string | null {
  const m = /^(-?)([\d\s.,]+)$/.exec(raw.trim());
  if (!m) return null;
  const body = m[2]!;
  const at = Math.max(body.lastIndexOf(","), body.lastIndexOf("."));
  const whole = at < 0 ? body : body.slice(0, at);
  const fraction = at < 0 ? "" : body.slice(at + 1);
  if (!/^\d*$/.test(fraction) || (whole === "" && fraction === "")) return null;
  // The whole part may be grouped by ONE sign, in threes, and that sign can
  // never be the decimal one: "1,250,000" stays unread rather than guessed.
  const group = /[\s.,]/.exec(whole)?.[0];
  if (group !== undefined) {
    if (group === body[at]) return null;
    const parts = whole.split(/\s/.test(group) ? /\s/ : group);
    if (!/^\d{1,3}$/.test(parts[0]!) || parts.slice(1).some((p) => !/^\d{3}$/.test(p))) return null;
  }
  const digits = whole.replace(/\D/g, "").replace(/^0+(?=\d)/, "") || "0";
  return `${m[1]}${digits}${fraction ? `.${fraction}` : ""}`;
}

/**
 * The canonical text of a number with at most `decimals` digits after the
 * decimal sign, or `null`. More digits are refused, never rounded away. A whole
 * number refuses every decimal sign followed by a digit: "1.000" workers is a
 * thousand to one person and one to another.
 */
export function readNumberText(raw: string, decimals: NumberDecimals): string | null {
  const text = normalizeNumberText(raw);
  if (text === null) return null;
  if (decimals === "any" && MAYBE_THOUSANDS.test(raw.trim())) return null;
  const digits = text.split(".")[1]?.length ?? 0;
  return decimals !== "any" && digits > decimals ? null : text;
}

/** The typed number, or `null` for an empty or unreadable text. */
export function parseTypedNumber(raw: unknown, decimals: NumberDecimals = "any"): number | null {
  const text = readNumberText(String(raw ?? ""), decimals);
  if (text === null) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** A whole number (people, days, years), or `null`. */
export function parseTypedInteger(raw: unknown): number | null {
  return parseTypedNumber(raw, 0);
}

/**
 * A STORED number as the text of a field or a form post. The reader above gets
 * the same number back: a stored 1.125 is written "1.1250", because "1.125"
 * would be refused as doubtful.
 */
export function writeNumberText(n: number): string {
  if (!Number.isFinite(n)) return "";
  const text = String(n);
  return MAYBE_THOUSANDS.test(text) ? `${text}0` : text;
}

/** What a number field accepts. */
export type NumberRule = {
  readonly decimals: NumberDecimals;
  readonly min?: number;
  readonly max?: number;
};

/** `true` when the text is empty, or a readable number within the rule. */
export function fitsNumberRule(raw: string, { decimals, min, max }: NumberRule): boolean {
  if (raw.trim() === "") return true;
  const n = parseTypedNumber(raw, decimals);
  return n !== null && (min === undefined || n >= min) && (max === undefined || n <= max);
}

/** The usual limit of a field, or none when the stored number is already finer. */
export function decimalsToHold(stored: string, usual: NumberDecimals): NumberDecimals {
  return stored !== "" && readNumberText(stored, usual) === null ? "any" : usual;
}

/**
 * The text of a field after a key. A digit typed after a lone "0" replaces it;
 * every other zero stays, because "105" may be on its way to "205" through "05".
 */
export function afterKey(previous: string, next: string): string {
  return previous === "0" ? next.replace(/^0(?=\d$)/, "") : next;
}
