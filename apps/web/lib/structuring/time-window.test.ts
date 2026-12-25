import { describe, expect, it } from "vitest";

import { parseStartDate, parseTimeWindow, stripEndDatePhrase } from "./time-window";

/** 2026-08-13 is a Thursday (UTC). */
const TODAY = "2026-08-13";

describe("parseTimeWindow — coarse UTC windows, honest 'none'", () => {
  it("next week is the following ISO week (Mon–Sun, UTC)", () => {
    const w = parseTimeWindow("kitą savaitę galiu dirbti", TODAY);
    expect(w).toMatchObject({
      kind: "next_week",
      startIso: "2026-08-17",
      endIso: "2026-08-23",
    });
  });

  it("carries a stated day count on the phrase window (fixture B shape)", () => {
    const w = parseTimeWindow(
      "Esu elektrikas ir kitą savaitę turiu dvi laisvas dienas",
      TODAY,
    );
    expect(w.kind).toBe("next_week");
    expect(w.days).toBe(2);
    expect(w.startIso).toBe("2026-08-17");
    expect(w.endIso).toBe("2026-08-23");
  });

  it("this week starts at this week's Monday", () => {
    const w = parseTimeWindow("šią savaitę", TODAY);
    expect(w).toMatchObject({
      kind: "this_week",
      startIso: "2026-08-10",
      endIso: "2026-08-16",
    });
  });

  it("next month spans the full following calendar month (fixture C shape)", () => {
    for (const text of [
      "kitą mėnesį trūks keturių suvirintojų",
      "next month we are short of welders",
      "в следующем месяце нужны сварщики",
    ]) {
      const w = parseTimeWindow(text, TODAY);
      expect(w.kind, text).toBe("next_month");
      expect(w.startIso).toBe("2026-09-01");
      expect(w.endIso).toBe("2026-09-30");
    }
  });

  it("December's next month crosses the year boundary", () => {
    const w = parseTimeWindow("next month", "2026-12-05");
    expect(w.startIso).toBe("2027-01-01");
    expect(w.endIso).toBe("2027-01-31");
  });

  it("a bare day count anchors at today (coarse, days_count)", () => {
    const w = parseTimeWindow("turiu 3 dienas", TODAY);
    expect(w).toMatchObject({
      kind: "days_count",
      days: 3,
      startIso: "2026-08-13",
      endIso: "2026-08-15",
    });
    expect(parseTimeWindow("five days available", TODAY).days).toBe(5);
    expect(parseTimeWindow("свободен два дня", TODAY).days).toBe(2);
  });

  it("diacritic-free typing parses identically", () => {
    expect(parseTimeWindow("kita savaite", TODAY).kind).toBe("next_week");
    expect(parseTimeWindow("sia savaite", TODAY).kind).toBe("this_week");
    expect(parseTimeWindow("kita menesi", TODAY).kind).toBe("next_month");
  });

  it("no stated window → none, never a guessed date", () => {
    for (const text of ["ieškau darbo", "parduodu agurkus", "", "ryt gal"]) {
      expect(parseTimeWindow(text, TODAY).kind, text).toBe("none");
    }
  });
});

describe("stripEndDatePhrase — the deadline is its own field, not a title tail", () => {
  it("removes the written deadline the parser read (ISO, d.m.y, month words)", () => {
    expect(stripEndDatePhrase("sumontuoti pastolius iki 2026-10-03")).toBe("sumontuoti pastolius");
    expect(stripEndDatePhrase("install scaffolding until 03.10.2026")).toBe("install scaffolding");
    expect(stripEndDatePhrase("sumontuoti pastolius iki spalio 3")).toBe("sumontuoti pastolius");
    expect(stripEndDatePhrase("sumontuoti pastolius iki 3 spalio")).toBe("sumontuoti pastolius");
    expect(stripEndDatePhrase("Gerüst montieren bis 3.10.2026")).toBe("Gerüst montieren");
  });
  it("keeps a phrase that is not a deadline the parser knows", () => {
    expect(stripEndDatePhrase("nuvežti medžiagas iki pietų")).toBe("nuvežti medžiagas iki pietų");
    expect(stripEndDatePhrase("go to site 3")).toBe("go to site 3");
    expect(stripEndDatePhrase("sumontuoti pastolius")).toBe("sumontuoti pastolius");
  });
});

/**
 * Window 6 (production 2026-09-06): "reikia suvirintojo nuo spalio" left the
 * start date EMPTY — only a month WITH a day was read. A bare month after
 * the from-word is the first of that month (the running month = today);
 * "rytoj" is tomorrow. Nothing else is invented.
 */
describe("a bare month after the from-word, and 'tomorrow'", () => {
  const TODAY = "2026-09-06";
  it.each([
    ["nuo spalio", "2026-10-01"],
    ["reikia suvirintojo nuo spalio", "2026-10-01"],
    ["from October", "2026-10-01"],
    ["с октября", "2026-10-01"],
    ["nuo rugsėjo", "2026-09-06"], // the running month = from now
    ["nuo sausio", "2027-01-01"], // already passed this year → next year
    ["nuo rugsėjo 15", "2026-09-15"], // a stated day still wins
    ["nuo 15 rugsėjo", "2026-09-15"],
    ["rytoj", "2026-09-07"],
    ["reikia dažytojo rytoj", "2026-09-07"],
    ["nuo rytojaus", "2026-09-07"],
    ["tomorrow morning", "2026-09-07"],
    ["завтра", "2026-09-07"],
  ])("%s → %s", (text, iso) => {
    expect(parseStartDate(text, TODAY)).toBe(iso);
    expect(parseTimeWindow(text, TODAY).startIso).toBe(iso);
  });

  it.each(["nuo pirmadienio", "nuo 8 iki 17", "spalio", "kitą mėnesį", "nuo kito mėnesio", "reikia buhalterio"])(
    "no absolute start is invented for %s",
    (text) => {
      expect(parseStartDate(text, TODAY)).toBeNull();
    },
  );

  it("'nuo kito mėnesio' is the next-month window", () => {
    const w = parseTimeWindow("reikia buhalterio nuo kito mėnesio", TODAY);
    expect(w.kind).toBe("next_month");
    expect(w.startIso).toBe("2026-10-01");
  });
});

describe("one week or month said with the article is a duration in every language", () => {
  it.each([
    ["Jeg søger 3 svejsere fra 2027-01-01 i en måned", "2027-01-30"],
    ["Jeg søger 3 svejsere fra 2027-01-01 i en uge", "2027-01-07"],
    ["Jag söker 3 svetsare från 2027-01-01 i en månad", "2027-01-30"],
    ["I need 3 welders from 2027-01-01 for a month", "2027-01-30"],
    ["Ich suche 3 Schweißer ab 2027-01-01 für einen Monat", "2027-01-30"],
    ["Ieškome 3 suvirintojų nuo 2027-01-01 vienam mėnesiui", "2027-01-30"],
    ["Ieškome 3 suvirintojų nuo 2027-01-01 vienai savaitei", "2027-01-07"],
    ["Ik zoek 3 lassers vanaf 2027-01-01 voor een maand", "2027-01-30"],
    ["Ищем 3 сварщиков с 2027-01-01 на один месяц", "2027-01-30"],
    ["Szukam 3 spawaczy od 2027-01-01 na jeden tydzień", "2027-01-07"],
  ])("%s", (said, endIso) => {
    expect(parseTimeWindow(said, "2026-12-24")).toEqual({ kind: "from_date", startIso: "2027-01-01", endIso });
  });

  it.each([
    "I need 3 welders from 2027-01-01, 500 a week",
    "Jeg søger 3 svejsere fra 2027-01-01, 5000 kr om en uge",
    "Szukam 3 spawaczy od 2027-01-01, 5000 zł na miesiąc",
  ])("a rate or \"in a week\" is none: %s", (said) => {
    expect(parseTimeWindow(said, "2026-12-24")).toEqual({ kind: "from_date", startIso: "2027-01-01" });
  });
});
