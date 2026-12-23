/**
 * WHAT A PERSON EXPECTS TO EARN, with its unit. One statement at a time: a
 * month's pay lives in `workers.salary_min_eur / salary_max_eur` (whole euros),
 * an hourly or daily rate in `pay_rate_min / pay_rate_max / pay_rate_unit`
 * (migration 20261222160000; the row never holds both). Every surface that
 * shows, edits or compares the figure reads it here, so a rate is never taken
 * for a month's pay (owner, 2026-12-22).
 *
 * Pure: no IO, no React.
 */
export const STATED_PAY_UNITS = ["hour", "day", "month"] as const;
export type StatedPayUnit = (typeof STATED_PAY_UNITS)[number];

/** Before or after taxes, as the person said it (`workers.pay_basis_preference`). */
export const STATED_PAY_BASES = ["gross", "net"] as const;
export type StatedPayBasis = (typeof STATED_PAY_BASES)[number];

export interface StatedPay {
  readonly unit: StatedPayUnit;
  readonly min: number | null;
  readonly max: number | null;
  /** Absent when the person did not say. */
  readonly basis?: StatedPayBasis;
}

export interface StatedPayRow {
  readonly salary_min_eur?: number | null;
  readonly salary_max_eur?: number | null;
  readonly pay_rate_min?: number | null;
  readonly pay_rate_max?: number | null;
  readonly pay_rate_unit?: string | null;
  readonly pay_basis_preference?: string | null;
}

/** The columns a reader selects to know the pay. */
export const STATED_PAY_COLUMNS = "salary_min_eur, salary_max_eur, pay_rate_min, pay_rate_max, pay_rate_unit, pay_basis_preference";

/** The highest figure each unit takes; the save refuses more (same in SQL). */
export const STATED_PAY_CAP: Record<StatedPayUnit, number> = { hour: 1000, day: 10_000, month: 100_000 };

/** Digits after the decimal sign: a month is whole euros. */
export const statedPayDecimals = (unit: StatedPayUnit | null): 0 | 2 => (unit === "month" ? 0 : 2);

/** A figure the save accepts for this unit; none stated is accepted too. */
export const isStatedPayFigure = (n: number | null, unit: StatedPayUnit): boolean =>
  n === null || (n >= 0 && n <= STATED_PAY_CAP[unit] && Number(n.toFixed(statedPayDecimals(unit))) === n);

export const isStatedPayUnit = (raw: unknown): raw is StatedPayUnit =>
  STATED_PAY_UNITS.some((unit) => unit === raw);

export const isStatedPayBasis = (raw: unknown): raw is StatedPayBasis =>
  STATED_PAY_BASES.some((basis) => basis === raw);

const figure = (raw: number | null | undefined): number | null =>
  typeof raw === "number" && Number.isFinite(raw) ? raw : null;

/** The stated pay, or null when the person stated none. */
export function statedPayOf(row: StatedPayRow | null | undefined): StatedPay | null {
  if (!row) return null;
  const rate = row.pay_rate_unit === "hour" || row.pay_rate_unit === "day" ? row.pay_rate_unit : null;
  const basis = isStatedPayBasis(row.pay_basis_preference) ? { basis: row.pay_basis_preference } : {};
  const pay: StatedPay = rate
    ? { unit: rate, min: figure(row.pay_rate_min), max: figure(row.pay_rate_max), ...basis }
    : { unit: "month", min: figure(row.salary_min_eur), max: figure(row.salary_max_eur), ...basis };
  return pay.min === null && pay.max === null ? null : pay;
}

/** A month's lowest figure, or null: the only one a monthly offer compares with. */
export const monthlyPayMin = (pay: StatedPay | null): number | null => (pay?.unit === "month" ? pay.min : null);

/** The hourly or daily rate, or null when the pay is stated per month or not at all. */
export function payRateOf(pay: StatedPay | null): { readonly unit: "hour" | "day"; readonly min: number | null } | null {
  return pay && pay.unit !== "month" ? { unit: pay.unit, min: pay.min } : null;
}

type T = (key: string, values?: Record<string, string | number>) => string;

/** "20,40–50,00 €/val. į rankas", "nuo 2 000 €/mėn." — `tCard` is `auth.dashboard.workCard`. */
export function statedPayText(pay: StatedPay, locale: string, tCard: T): string {
  const digits = [pay.min, pay.max].some((n) => n !== null && !Number.isInteger(n)) ? 2 : 0;
  const amount = (n: number) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  const unit = `${tCard(`value.unit.${pay.unit}`)}${pay.basis ? ` ${tCard(`value.basis.${pay.basis}`)}` : ""}`;
  if (pay.min !== null && pay.max !== null)
    return pay.min === pay.max
      ? `${amount(pay.min)} ${unit}`
      : `${amount(pay.min)}–${amount(pay.max)} ${unit}`;
  return pay.min !== null
    ? tCard("value.payFrom", { min: amount(pay.min), unit })
    : tCard("value.payTo", { max: amount(pay.max as number), unit });
}
