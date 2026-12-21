import { describe, expect, it } from "vitest";

import { mentionsStartTime, parseAvailabilityStart, parseEndDate, parseStartDate, stripEndDatePhrase } from "./time-window";

/**
 * "FROM NEXT MONDAY" IS A START DATE (lane A, 2026-11-22): in the chat and the
 * need intake the start stayed empty. `parseStartDate` now reads a weekday
 * named with a "next" word, in all seven active languages, with the
 * availability reader's weekday stems. A bare "from Monday" stays unread:
 * "nuo pirmadienio iki penktadienio" is a working week, not a first day
 * (time-window.test.ts).
 */
// Sunday 2026-11-22: next Monday is the 23rd, next Friday the 27th.
const SUNDAY = "2026-11-22";
// Monday 2026-11-23: "from next Monday" is the 30th, never today.
const MONDAY = "2026-11-23";

describe("parseStartDate — a weekday start", () => {
  const cases: ReadonlyArray<[string, string, string]> = [
    ["en", "We need two welders from next Monday", "2026-11-23"],
    ["en", "Starting next Friday", "2026-11-27"],
    ["lt", "Reikia dviejų suvirintojų nuo kito pirmadienio", "2026-11-23"],
    ["lt", "Pradedam kitą pirmadienį", "2026-11-23"],
    ["lt", "nuo kito penktadienio", "2026-11-27"],
    ["ru", "Нужны два сварщика со следующего понедельника", "2026-11-23"],
    ["ru", "со следующей пятницы", "2026-11-27"],
    ["pl", "Potrzebujemy dwóch spawaczy od przyszłego poniedziałku", "2026-11-23"],
    ["pl", "od następnego piątku", "2026-11-27"],
    ["de", "Wir brauchen zwei Schweißer ab nächstem Montag", "2026-11-23"],
    ["de", "ab kommendem Freitag", "2026-11-27"],
    ["nl", "We zoeken twee lassers vanaf volgende maandag", "2026-11-23"],
    ["nl", "vanaf aanstaande vrijdag", "2026-11-27"],
    ["sv", "Vi behöver två svetsare från nästa måndag", "2026-11-23"],
    ["sv", "Vi behöver en snickare från och med nästa fredag", "2026-11-27"],
  ];
  for (const [lang, text, day] of cases) {
    it(`${lang}: "${text}" starts ${day}`, () => {
      expect(parseStartDate(text, SUNDAY)).toBe(day);
      expect(mentionsStartTime(text), "the recognizer sees a stated start").toBe(true);
    });
  }

  it("said on that weekday: 'from next Monday' is a week later, never today", () => {
    expect(parseStartDate("from next Monday", MONDAY)).toBe("2026-11-30");
    expect(parseStartDate("nuo kito pirmadienio", MONDAY)).toBe("2026-11-30");
  });

  it("a weekday with no next-word is not a start; other dates still win", () => {
    expect(parseStartDate("I worked on Monday", SUNDAY)).toBeNull();
    expect(parseStartDate("nuo pirmadienio", SUNDAY)).toBeNull();
    expect(parseStartDate("nuo pirmadienio iki penktadienio", SUNDAY)).toBeNull();
    expect(parseStartDate("ab Montag", SUNDAY)).toBeNull();
    expect(parseStartDate("next week", SUNDAY)).toBeNull();
    expect(parseStartDate("from 5 December", SUNDAY)).toBe("2026-12-05");
    expect(parseStartDate("nuo rytojaus", SUNDAY)).toBe("2026-11-23");
  });
});

describe("parseAvailabilityStart — the person says from which day they can work", () => {
  const cases: ReadonlyArray<[string, string, string]> = [
    ["en", "I can work from Monday", "2026-11-23"],
    ["lt", "galiu dirbti nuo pirmadienio", "2026-11-23"],
    ["ru", "могу работать с понедельника", "2026-11-23"],
    ["pl", "mogę pracować od poniedziałku", "2026-11-23"],
    ["de", "ich kann ab Montag arbeiten", "2026-11-23"],
    ["nl", "ik kan werken vanaf vrijdag", "2026-11-27"],
    ["sv", "Jag kan jobba från måndag", "2026-11-23"],
    ["en", "I can work from Monday until 5 December", "2026-11-23"],
    ["en", "I can work from 5 December", "2026-12-05"],
  ];
  for (const [lang, text, day] of cases) {
    it(`${lang}: "${text}" starts ${day}`, () => expect(parseAvailabilityStart(text, SUNDAY)).toBe(day));
  }

  it("a calendar day named after the weekday is the day, not the next such weekday", () => {
    for (const [text, day] of [
      ["I can work from Monday 4 January", "2027-01-04"],
      ["I can work from Monday, the 4th of January", "2027-01-04"],
      ["I can work from Monday January 4", "2027-01-04"],
      ["galiu dirbti nuo pirmadienio, sausio 4 d.", "2027-01-04"],
      ["mogę pracować od poniedziałku 4 stycznia", "2027-01-04"],
      ["ich kann ab Montag, dem 4. Januar arbeiten", "2027-01-04"],
      ["Jag kan jobba från måndag den 4 januari", "2027-01-04"],
      // An hour is not a day: the weekday stays.
      ["galiu dirbti nuo pirmadienio 8 val.", "2026-11-23"],
      ["I can work from Monday 8 am", "2026-11-23"],
    ] as const) {
      expect(parseAvailabilityStart(text, SUNDAY), text).toBe(day);
    }
  });

  it("a stated year is kept, and never replaced by another one", () => {
    for (const [text, day] of [
      ["I can work from Monday, 3 January 2028", "2028-01-03"],
      ["I can work from Monday January 3rd, 2028", "2028-01-03"],
      ["galiu dirbti nuo pirmadienio, 2028 m. sausio 3 d.", "2028-01-03"],
      ["galiu dirbti nuo pirmadienio, sausio 3 d., 2028", "2028-01-03"],
      ["ich kann ab Montag, dem 3. Januar 2028 arbeiten", "2028-01-03"],
      ["могу работать с понедельника 3 января 2028", "2028-01-03"],
      ["I can work from 3 January 2028", "2028-01-03"],
      ["I can work from January 3, 2028", "2028-01-03"],
      ["I can work from March 2028", "2028-03-01"],
      ["I can work from November 2026", SUNDAY],
      ["I can work from November 2027", "2027-11-01"],
      ["I can work from Monday 4 January 2021", null],
      ["I can work from 4 January 2021", null],
      // An amount is not a year.
      ["I can work from 5 December 2030 EUR a month", "2026-12-05"],
    ] as const) {
      expect(parseAvailabilityStart(text, SUNDAY), text).toBe(day);
    }
    expect(parseEndDate("valid until 31 March 2028", SUNDAY, null)).toBe("2028-03-31");
    expect(parseEndDate("galioja iki kovo 31 d. 2028", SUNDAY, null)).toBe("2028-03-31");
    expect(stripEndDatePhrase("sumontuoti pastolius iki kovo 31 d. 2028")).toBe("sumontuoti pastolius");
    expect(parseEndDate("valid until March 31", SUNDAY, null)).toBe("2027-03-31");
  });

  it("said on that weekday it is the next one, a week later", () => {
    expect(parseAvailabilityStart("I can work from Monday", MONDAY)).toBe("2026-11-30");
  });

  it("a working week is never read as a first day", () => {
    for (const text of [
      "I can work from Monday to Friday",
      "I can work from Monday - Friday",
      "galiu dirbti nuo pirmadienio iki penktadienio",
      "могу работать с понедельника по пятницу",
      "mogę pracować od poniedziałku do piątku",
      "ik kan werken vanaf maandag tot en met vrijdag",
      "ich kann ab Montag bis Freitag arbeiten",
      "Jag kan jobba från måndag till fredag",
    ]) {
      expect(parseAvailabilityStart(text, SUNDAY), text).toBeNull();
    }
    expect(parseAvailabilityStart("I can work on Monday", SUNDAY)).toBeNull();
    expect(parseAvailabilityStart("I can work", SUNDAY)).toBeNull();
  });
});
