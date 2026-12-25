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
      ["I can work from Jan. 3, 2028", "2028-01-03"],
      ["I can work from 3 January of 2028", "2028-01-03"],
      ["galiu dirbti nuo 2028 m. sausio 3 d.", "2028-01-03"],
      ["galiu dirbti nuo 2028 m. sausio", "2028-01-01"],
      ["galiu dirbti nuo 2026 m. lapkričio", SUNDAY],
      ["galiu dirbti nuo sausio 3 dienos 2028 m.", "2028-01-03"],
      ["galiu dirbti nuo sausio mėnesio 2028", "2028-01-01"],
      // A word after the year is not a currency because it begins like one.
      ["mogę pracować od 3 stycznia 2028 Kraków", "2028-01-03"],
      ["ich kann ab 3. Januar 2028 Kranführer sein", "2028-01-03"],
      ["galiu dirbti nuo sausio 3 d. 2028 kranininku", "2028-01-03"],
      ["ik kan werken vanaf 3 januari 2028 in Krommenie", "2028-01-03"],
      ["I can work from 4 January 2019", null],
      // One year for both ends of a period.
      ["I can work from 5 January until 20 February 2028", "2028-01-05"],
      ["I can work from 5 December until 20 February 2028", "2027-12-05"],
      ["galiu dirbti nuo sausio 5 d. iki vasario 20 d. 2028", "2028-01-05"],
      ["galiu dirbti nuo sausio 5 d. iki 2028 m. kovo 20 d.", "2028-01-05"],
      ["могу работать с 5 января по 20 февраля 2028", "2028-01-05"],
      ["ik kan werken vanaf 5 januari tot en met 20 februari 2028", "2028-01-05"],
      ["ich kann ab 5. Januar bis zum 20. Februar 2028 arbeiten", "2028-01-05"],
      ["I can work from January until March 2028", "2028-01-01"],
      // A count after a dash is not a pay range.
      ["galiu dirbti nuo sausio 5 d. 2028 - 5 suvirintojai", "2028-01-05"],
    ] as const) {
      expect(parseAvailabilityStart(text, SUNDAY), text).toBe(day);
    }
    expect(parseEndDate("valid until 31 March 2028", SUNDAY, null)).toBe("2028-03-31");
    expect(parseEndDate("galioja iki kovo 31 d. 2028", SUNDAY, null)).toBe("2028-03-31");
    expect(parseEndDate("galioja iki 2028 m. kovo 31 d.", SUNDAY, null)).toBe("2028-03-31");
    expect(parseEndDate("ważne do 31 marca 2028 Kraków", SUNDAY, null)).toBe("2028-03-31");
    // An expired paper keeps its own date, as "until 2019-03-31" does.
    expect(parseEndDate("valid until 31 March 2019", SUNDAY, null)).toBe("2019-03-31");
    for (const until of ["iki 2028 m. kovo 31", "iki kovo 31 d. 2028 m.", "iki 2028 m. kovo 31 d.", "iki kovo 31 d.", "iki 31 kovo 2028"]) {
      expect(stripEndDatePhrase(`sumontuoti pastolius ${until}`, SUNDAY), until).toBe("sumontuoti pastolius");
    }
    expect(stripEndDatePhrase("sumontuoti pastolius iki kovo 31 d. 2028", SUNDAY)).toBe("sumontuoti pastolius");
    expect(parseEndDate("valid until March 31", SUNDAY, null)).toBe("2027-03-31");
  });

  it("an amount after a date is not a year", () => {
    for (const amount of [
      "2030 EUR", "2030 euros", "2030 €", "£", "2030 dollars", "2030 GBP", "2030 CZK", "2030 DKK", "2030 brutto",
      "2030 zł", "2030 złotych", "2030 kr", "2030 kronor", "2030 евро", "2030 злотых", "2030 per month", "2030 a month",
      "2030-2500 EUR", "2030/month", "2030.50", "20300",
      "2030 į rankas", "2020 į rankas", "2030 už mėnesį", "2030 val.", "2030 m2", "2030 hours", "2030 workers", "2030 masons",
      "2030 на руки", "2030 na rękę", "2030 Stunden", "2030 p/m", "2030 m²", "2030 m² plytelių", "2030 m kabelio", "2028 м2", "2025 to 2500 EUR", "2025 тыс", "2025 gryno", "2030 timmar", "2028 darbuotojų",
    ]) {
      expect(parseAvailabilityStart(`I can work from 5 January ${amount}`, SUNDAY), amount).toBe("2027-01-05");
      expect(parseAvailabilityStart(`I can work from January 5, ${amount}`, SUNDAY), amount).toBe("2027-01-05");
    }
    // A deadline followed by a count keeps its date and its title.
    for (const [text, title] of [
      ["pagaminti iki kovo 31 d. 2020 detalių", "pagaminti 2020 detalių"],
      ["deliver until 31 March 2030 bricks", "deliver 2030 bricks"],
      ["sumontuoti iki kovo 31 d. 2030 m² pastolių", "sumontuoti 2030 m² pastolių"],
    ] as const) {
      expect(parseEndDate(text, SUNDAY, null), text).toBe("2027-03-31");
      expect(stripEndDatePhrase(text, SUNDAY), text).toBe(title);
    }
    expect(mentionsStartTime("Reikia 5 suvirintojų nuo sausio 5 d. 2020 į rankas")).toBe(true);
    expect(stripEndDatePhrase("zapłacić fakturę do 31 marca 2030 zł", SUNDAY)).toBe("zapłacić fakturę 2030 zł");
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
