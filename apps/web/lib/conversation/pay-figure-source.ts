/**
 * What the router's pay patterns share, as folded text. "Leave without pay
 * from 2027-01-04" names no pay and no figure: a pay word after "without" is
 * the leave's kind, and the parts of a date are not an amount.
 */
export const NOT_WITHOUT_PAY_SOURCE =
  "(?<!(?:^|\\s)(?:be|without|ohne|zonder|bez|utan|uden|без)\\s+(?:(?:darbo|any|сохранени\\S*)\\s+)?)";
// "2027.01" is a month, "2050.50" and "2050.10 EUR" are money.
const MONEY_AFTER = "(?!\\s*(?:€|\\$|£|(?:eur|kr|dkk|sek|nok|usd|gbp|pln|zl|руб|евр)))";
export const PAY_FIGURE_SOURCE =
  "(?<!\\d)(?<!\\d[./-]\\d{1,2}[./-])(?<!\\d{1,2}\\.?\\s+[^\\s\\d]{3,}\\s+(?=20[2-4]\\d(?!\\d)))" +
  `(?!(?<![€$£]\\s?)20\\d{2}(?:[./-](?:0?[1-9]|1[0-2])(?!\\d)${MONEY_AFTER}|\\s*m\\b))\\d{3,}`;
