import { describe, expect, it } from "vitest";

import { classifyIntent } from "@/lib/conversation/intent-router";
import { payPrefill, readPayStatement } from "@/lib/conversation/pay-statement";

/**
 * A stated pay expectation (2026-09-29): measured `unknown` on production and
 * answered with a criteria READ. It now routes to `pay-statement`, which opens
 * the ONE work-card form prefilled — the sentence itself writes nothing.
 */
const month = (min: number | null, max: number | null) => ({ kind: "pay", pay: { unit: "month", min, max } });

describe("readPayStatement", () => {
  it("reads a from–to range in the served locales", () => {
    expect(readPayStatement("Mano atlyginimo lūkestis nuo 2500 iki 3500 eurų.")).toEqual(month(2500, 3500));
    expect(readPayStatement("mano atlyginimo lukestis nuo 2 500 iki 3 500 euru")).toEqual(month(2500, 3500));
    expect(readPayStatement("My salary expectation is 2500–3500 EUR")).toEqual(month(2500, 3500));
    expect(readPayStatement("Зарплата от 2000 до 3000 евро")).toEqual(month(2000, 3000));
  });

  it("reads a floor and a ceiling", () => {
    expect(readPayStatement("Mažiausiai 3000 eurų.")).toEqual(month(3000, null));
    expect(readPayStatement("at least €3,000")).toEqual(month(3000, null));
    expect(readPayStatement("atlyginimas iki 4000 €")).toEqual(month(null, 4000));
    expect(readPayStatement("Mano atlyginimo lūkestis 2800 eurų")).toEqual(month(2800, null));
  });

  it("an hourly or daily rate keeps its unit and its cents", () => {
    const rate = (unit: "hour" | "day", min: number | null, max: number | null) => ({ kind: "pay", pay: { unit, min, max } });
    expect(readPayStatement("atlyginimas 15 €/val.")).toEqual(rate("hour", 15, null));
    expect(readPayStatement("noriu nuo 20,40 iki 50 €/val.")).toEqual(rate("hour", 20.4, 50));
    expect(readPayStatement("20,4–50,0 € per valandą")).toEqual(rate("hour", 20.4, 50));
    expect(readPayStatement("mano atlyginimas 120 eur per dieną")).toEqual(rate("day", 120, null));
    expect(readPayStatement("salary 150 eur per day")).toEqual(rate("day", 150, null));
    expect(readPayStatement("Gehalt mindestens 18,50 Euro pro Stunde")).toEqual(rate("hour", 18.5, null));
    expect(readPayStatement("зарплата от 20 € в час")).toEqual(rate("hour", 20, null));
    expect(readPayStatement("Min lön ska vara minst 25 euro i timmen")).toEqual(rate("hour", 25, null));
  });

  it("the unit may be the pay's own name", () => {
    const rate = (unit: "hour" | "day", min: number, max: number | null) => ({ kind: "pay", pay: { unit, min, max } });
    for (const [text, want] of [
      ["Čia turėjo būti valandinis 204 -500 eur", rate("hour", 204, 500)],
      ["valandinis įkainis 20,4 eur", rate("hour", 20.4, null)],
      ["my hourly rate is 25 to 30 euro", rate("hour", 25, 30)],
      ["Stundenlohn 25 Euro", rate("hour", 25, null)],
      ["uurloon 22,50 euro", rate("hour", 22.5, null)],
      ["stawka godzinowa 15 euro", rate("hour", 15, null)],
      ["почасовая оплата 20 евро", rate("hour", 20, null)],
      ["dieninis atlyginimas 150 eur", rate("day", 150, null)],
    ] as const) {
      expect(readPayStatement(text), text).toEqual(want);
      expect(classifyIntent(text).intent, text).toBe("pay-statement");
    }
    expect(readPayStatement("savaitinis atlyginimas 600 eur")).toEqual({ kind: "none" });
    expect(readPayStatement("I work daily, salary 2500 euro")).toEqual(month(2500, null));
  });

  it("before or after taxes is kept when it is said, and left open when both are", () => {
    const pay = (text: string) => {
      const r = readPayStatement(text);
      return r.kind === "pay" ? [r.pay.unit, r.pay.min, r.pay.max, r.pay.basis ?? null] : r.kind;
    };
    expect(pay("noriu 204–500 €/val. į rankas")).toEqual(["hour", 204, 500, "net"]);
    expect(pay("atlyginimas 2500 eur ant popieriaus")).toEqual(["month", 2500, null, "gross"]);
    expect(pay("зарплата 2000 евро на руки")).toEqual(["month", 2000, null, "net"]);
    expect(pay("Gehalt 3000 Euro brutto")).toEqual(["month", 3000, null, "gross"]);
    expect(pay("salary 3000 eur gross or net")).toEqual(["month", 3000, null, null]);
    expect(payPrefill(readPayStatement("20 €/val. į rankas"))).toEqual({ payUnit: "hour", salaryMin: "20", payBasis: "net" });
  });

  it("NEGATIVE: working time is not pay, and a weekly rate is asked about", () => {
    expect(readPayStatement("dirbu 8 valandas per dieną, atlyginimas 2500 eurų")).toEqual(month(2500, null));
    expect(readPayStatement("atlyginimas 600 eurų per savaitę")).toEqual({ kind: "none" });
    expect(readPayStatement("atlyginimas 5000 €/val.")).toEqual({ kind: "none" });
  });

  it("a day's pay is a day's, a year's is asked about", () => {
    const rate = (unit: "hour" | "day", min: number, max: number | null, basis?: string) => ({ kind: "pay", pay: { unit, min, max, ...(basis ? { basis } : {}) } });
    for (const [text, want] of [
      ["Wynagrodzenie 150 euro za dzień", rate("day", 150, null)],
      ["Wynagrodzenie od 120 do 150 euro za dzień netto", rate("day", 120, 150, "net")],
      ["Wynagrodzenie 25 euro za godzinę na rękę", rate("hour", 25, null, "net")],
      ["Stawka dzienna 150 euro", rate("day", 150, null)],
      ["Gehalt 150 Euro am Tag", rate("day", 150, null)],
      ["Gehalt 150 Euro täglich", rate("day", 150, null)],
      ["Mindestens 20 Euro die Stunde", rate("hour", 20, null)],
      ["Loon 150 euro dagelijks", rate("day", 150, null)],
      ["Dienos atlyginimas 150 eur", rate("day", 150, null)],
      ["at least 20 euro an hour", rate("hour", 20, null)],
    ] as const) {
      expect(readPayStatement(text), text).toEqual(want);
    }
    expect(readPayStatement("Atlyginimas 2500 eur, kasdien dirbu 8 val.")).toEqual(month(2500, null));
    for (const text of ["Salary 45000 euro per year", "Metinis atlyginimas 30000 eur", "Jahresgehalt 45000 Euro", "Зарплата 30000 евро в год"]) {
      expect(readPayStatement(text), text).toEqual({ kind: "none" });
    }
  });

  it("the end of a word is no ceiling, and hours beside a rate are no range", () => {
    const min = (text: string) => {
      const r = readPayStatement(text);
      return r.kind === "pay" ? [r.pay.unit, r.pay.min, r.pay.max] : r.kind;
    };
    expect(min("Gehalt netto 2500 Euro")).toEqual(["month", 2500, null]);
    expect(min("Atlyginimas neto 1500 eur")).toEqual(["month", 1500, null]);
    expect(min("Salaris bruto 2800 euro")).toEqual(["month", 2800, null]);
    expect(min("Dirbu nuo 8 iki 17, valandinis 15 eur")).toEqual(["hour", 15, null]);
    expect(min("Valandinis nuo 15 iki 20, geriausiai 18 eur")).toEqual(["hour", 15, 20]);
    expect(min("Set my pay to 20 euro per hour")).toEqual(["hour", 20, null]);
    expect(min("Darbo dienos atlyginimas 2500 eur per mėnesį")).toEqual(["month", 2500, null]);
    expect(min("Valandinis įkainis 20 eur, per mėnesį 3200 eur")).toEqual("none");
    expect(min("alga nuo 20,4 iki 50 eur per val.")).toEqual(["hour", 20.4, 50]);
  });

  it("NEGATIVE: a reversed range or no figure asks instead of guessing", () => {
    expect(readPayStatement("atlyginimas nuo 3500 iki 2500")).toEqual({ kind: "none" });
    expect(readPayStatement("noriu didesnio atlyginimo")).toEqual({ kind: "none" });
    expect(payPrefill({ kind: "none" })).toEqual({});
    expect(payPrefill({ kind: "pay", pay: { unit: "hour", min: 1, max: 2 } })).toEqual({ payUnit: "hour", salaryMin: "1", salaryMax: "2" });
  });
});

describe("a złoty amount is PLN, never a euro minimum (review R3, 2026-11-24)", () => {
  // `foldText` folds "ł" to "l": the symbol arrives as "zl", the word form as
  // "zlot…". Neither may fall through to the bare-figure euro minimum.
  const sentences = [
    "Chcę 6000 zł miesięcznie",
    "Chcę 6000 złotych miesięcznie",
    "Oczekuję 7000 złotych netto",
    "Wynagrodzenie 5000 złoty",
    "Wynagrodzenie 5000 złote",
    "Chce 6000 zlotych miesiecznie",
    "Od 4000 do 5000 złotych",
  ];
  for (const sentence of sentences) {
    it(`"${sentence}" is other-currency and prefills nothing`, () => {
      const read = readPayStatement(sentence);
      expect(read).toEqual({ kind: "other-currency", currency: "zl" });
      expect(payPrefill(read)).toEqual({});
    });
  }

  it("NEGATIVE: a euro figure next to a Polish word is still euros", () => {
    expect(readPayStatement("Wynagrodzenie od 4000 euro")).toEqual(month(4000, null));
  });
});

describe("pay statements route to the work card, seeking keeps find-work", () => {
  it.each([
    "Mano atlyginimo lūkestis nuo 2500 iki 3500 eurų.",
    "Mažiausiai 3000 eurų.",
    "My salary expectation is 2500-3500 EUR",
    "Моя зарплата от 2000 до 3000 евро",
    "Mein Gehalt sollte 3000 Euro sein",
    "Mano atlyginimo lūkestis 20,40 €/val.",
    "Mažiausiai 20 eurų per valandą",
    "My salary expectation is 25 EUR per hour",
    "Моя зарплата от 20 € в час",
    "Mein Gehalt sollte 18,50 Euro pro Stunde sein",
  ])("%s → pay-statement", (s) => {
    expect(classifyIntent(s).intent).toBe("pay-statement");
  });

  it("NEGATIVE: a sentence that also seeks work stays a search", () => {
    expect(classifyIntent("Ieškau darbo, atlyginimas nuo 3000 eurų").intent).not.toBe("pay-statement");
  });

  // A day, a length of work or a distance named beside the pay is not its bound.
  it.each([
    ["My hourly rate is 20 EUR, from 1 January", "hour", 20, null],
    ["My hourly rate is 20 EUR from January 15", "hour", 20, null],
    ["Valandinis 20 eur, galiu nuo sausio 15 d.", "hour", 20, null],
    ["Valandinis 20 eur nuo 15 d.", "hour", 20, null],
    ["Atlyginimas 18 eur/val, nuo 2027-01-15", "hour", 18, null],
    ["Atlyginimas 20 eur/val iki 3 mėnesių", "hour", 20, null],
    ["Stundenlohn 25 Euro ab 1. März", "hour", 25, null],
    ["Почасовая 15 евро, от 1 января", "hour", 15, null],
    ["Uurloon 25 euro vanaf 1 mei", "hour", 25, null],
    ["Stawka godzinowa 100 euro od 1 marca", "hour", 100, null],
    ["My pay is 3000 euro from 2027", "month", 3000, null],
    ["Hourly rate 20 euro, from Jan 15", "hour", 20, null],
    ["Atlyginimas nuo sausio 2 500 eur", "month", 2500, null],
    ["Salary from January 2 500 euro", "month", 2500, null],
    ["Gehalt ab Januar 2 500 Euro", "month", 2500, null],
    ["Salaris vanaf januari 2 800 euro", "month", 2800, null],
    ["Atlyginimas nuo sausio 2 000 eur", "month", 2000, null],
    ["I want from 2000, ideally 2500 euro salary", "month", 2000, null],
    ["Valandinis 20 eur iki 25", "hour", 20, 25],
    ["Stundenlohn 20€ - 25", "hour", 20, 25],
    ["Stundenlohn 25 meine Vorstellung", "hour", 25, null],
    ["Hourly rate 20 mainly", "hour", 20, null],
    ["I want 25 euro per hour, up to 10 hours a day", "hour", 25, null],
    ["Hourly pay from 20 to 25 EUR, from 1 January", "hour", 20, 25],
    ["Hourly min 18, ideally 20 eur", "hour", 18, null],
    ["My hourly pay may be 20 eur", "hour", 20, null],
  ])("%s", (s, unit, min, max) => {
    expect(readPayStatement(s)).toMatchObject({ kind: "pay", pay: { unit, min, max } });
  });

  // Two figures and no word that says which one is wanted: the chat asks.
  it.each([
    "Hourly rate between 20 and 25 euro",
    "Valandinis tarp 20 ir 25 eur",
    "Valandinis dabar 15 eur, noriu 20",
    "Salary between 2000 and 2500 euro",
  ])("%s → ask", (s) => {
    expect(readPayStatement(s)).toEqual({ kind: "none" });
  });

  // Independent review of the pay unit: a rate said about something else must
  // not open the person's own pay form.
  it.each([
    ["Dirbau nuo 8 iki 17, valandinis 15 eur", "log-work"],
    ["Dirbau 8 val, atlyginimas 15 eur/val", "log-work"],
    ["Šiandien 8 valandos, valandinis įkainis 15 eur", "log-work"],
    ["8 val betonavimo, valandinis 15 eur", "log-work"],
    ["Klojau plyteles 8 val, valandinis 15 eur", "log-work"],
    ["Did 8 hours of tiling, hourly rate 20 euro", "log-work"],
    ["Heute 8 Stunden, Stundenlohn 20 Euro", "log-work"],
    ["Vandaag 8 uur, uurloon 20 euro", "log-work"],
    ["Dziś 8 godzin, stawka godzinowa 20 euro", "log-work"],
    ["Сегодня 8 часов, почасовая 15 евро", "log-work"],
    ["We're recruiting painters, pay 20 euro per hour", "need-workers"],
    ["Brigados valandinis 22 eur", "need-workers"],
    ["Darbuotojui Jonui atlyginimas 15 eur/val", "need-workers"],
    ["Dirbau 8 val, valandinis įkainis 15 eur", "log-work"],
    ["Įrašyk 8 valandas, valandinis 15 eur", "log-work"],
    ["Worked 8 hours today at hourly rate 20 euro", "log-work"],
    ["Dziś pracowałem 8 godzin, stawka godzinowa 20 euro", "log-work"],
    ["Sąskaita už 40 valandų, valandinis 20 eur", null],
    ["We are hiring 3 welders, pay 20 eur/h", "need-workers"],
    ["Ich biete Malerarbeiten an, Stundensatz 35 Euro", "offer-value"],
    ["Sukurk pasiūlymą klientui, valandinis 35 eur", null],
    ["Samdome dažytojus, atlyginimas 15 eur/val", null],
    ["Wir stellen Maler ein, Lohn 20 Euro pro Stunde", null],
    ["Klientui nustatyk valandinį įkainį 35 eur", null],
    ["Find me work, I expect 25 euro per hour", "find-work"],
    ["Find a job, I expect 25 euro per hour", "find-work"],
    ["Find candidates who expect up to 25 euro per hour", "candidates"],
    ["Show candidates expecting under 25 euro per hour", "candidates"],
    ["Candidate expects 25 euro per hour", "candidates"],
    ["Kandidatų atlyginimo lūkestis iki 20 eur/val", "candidates"],
    ["Pokaż kandydatów, oczekiwania do 25 euro za godzinę", "candidates"],
    ["Worked 8 hours as expected, rate 20 euro per hour", "log-work"],
    ["Работал дольше ожидаемого, 10 часов, 15 евро в час", "log-work"],
    ["Darbuotojo lūkestis 18 eur/val", "need-workers"],
    ["Galiu dirbti nuo pirmadienio, lūkestis 20 eur/val", "availability"],
    ["Dirbau 5 metus, mano atlyginimo lūkestis 18 eur/val", "log-work"],
  ])("NEGATIVE: %s is not the person's own pay", (s, intent) => {
    const got = classifyIntent(s).intent;
    expect(got).not.toBe("pay-statement");
    if (intent) expect(got).toBe(intent);
  });

  it.each([
    "Mano lūkestis 18 eur/val",
    "I expect 25 euro per hour",
    "Įrašyk atlyginimą 15 eur/val",
    "Wynagrodzenie 25 euro za godzinę na rękę",
    "Valandinis 204–500 eur į rankas",
  ])("%s is the person's own pay", (s) => {
    expect(classifyIntent(s).intent).toBe("pay-statement");
  });
});
