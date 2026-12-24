/**
 * What the router's pay patterns share, as folded text. "Leave without pay
 * from 2027-01-04" names no pay and no figure: a pay word after "without" is
 * the leave's kind, and the parts of a date are not an amount.
 */
export const NOT_WITHOUT_PAY_SOURCE =
  "(?<!(?:^|\\s)(?:be|without|ohne|zonder|bez|utan|uden|без)\\s+(?:(?:darbo|any|сохранени\\S*)\\s+)?)";
export const PAY_FIGURE_SOURCE =
  "(?<!\\d)(?<!\\d[./-]\\d{1,2}[./-])(?<!\\d{1,2}\\.?\\s+[^\\s\\d]{3,}\\s+(?=20[2-4]\\d(?!\\d)))" +
  "(?!20\\d{2}(?:[./-]\\d{1,2}(?!\\d)|\\s*m\\b))\\d{3,}";
