/**
 * What the router's pay patterns share, as folded text. "Leave without pay
 * from 2027-01-04" names no pay and no figure: a pay word after "without" is
 * the leave's kind, and the parts of a date are not an amount.
 */
export const NOT_WITHOUT_PAY_SOURCE =
  "(?<!(?:^|\\s)(?:be|without|ohne|zonder|bez|utan|uden|без)\\s+(?:(?:darbo|any|сохранени\\S*)\\s+)?)";
// "2027-01" and "from 2027.01" are months; "2050.50", "2050.10 EUR" and "2050.10 per month" are money.
const MONTH = "(?:0?[1-9]|1[0-2])(?!\\d)";
const NO_MONEY_AFTER =
  "(?!\\s*(?:€|\\$|£|eur|kr|dkk|sek|nok|usd|gbp|pln|zl|руб|евр|/\\s*[a-zа-я]|per\\s|pro\\s|a\\s+(?:month|week)|(?:i|im|om|w|в)\\s+(?:m|м)|monat|miesi))";
const DATE_WORD =
  "(?:from|to|until|till|since|in|by|nuo|iki|von|vom|ab|bis|seit|van|vanaf|tot|od|do|fran|till|fra|til|с|со|по|до|от)";
// "Leave with pay from 2027.01" names a month; "my salary is from 2030.10 to 2040.10" names money.
const LEAVE_WORD =
  "(?:leave|vacation|holiday|time\\s+off|days?\\s+off|absence|atostog|nedarb|laisvadien|urlop|urlaub|verlof|vakantie|ferie|orlov|frava?er|fridag|semester|ledig|отпуск|отгул|выходн)";
export const PAY_FIGURE_SOURCE =
  "(?<!\\d)(?<!\\d[./-]\\d{1,2}[./-])(?<!\\d{1,2}\\.?\\s+[^\\s\\d]{3,}\\s+(?=20[2-4]\\d(?!\\d)))" +
  "(?!(?<![€$£]\\s?)20\\d{2}(?:" +
  `[/-]${MONTH}${NO_MONEY_AFTER}|\\.${MONTH}\\.\\s?\\d|(?<=${LEAVE_WORD}.*\\s${DATE_WORD}\\s+20\\d{2})\\.${MONTH}${NO_MONEY_AFTER}|\\s*m\\b))\\d{3,}`;
