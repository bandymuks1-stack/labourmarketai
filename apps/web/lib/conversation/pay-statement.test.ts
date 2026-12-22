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
});
