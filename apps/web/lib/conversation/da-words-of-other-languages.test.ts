import { describe, expect, it } from "vitest";

import { extractJournalSuggestions } from "@/lib/structuring/extract-journal-suggestions";
import { fragmentJournalText } from "@/lib/structuring/journal-fragmenter";
import { applyCorrection } from "@/lib/structuring/apply-correction";
import { foldText, originalIndex } from "@/lib/structuring/normalize";
import { structureValueStatement } from "@/lib/structuring/value-statement";
import { parseTimeWindow } from "@/lib/structuring/time-window";
import { pastWorkOwnWords, readPastWorkPeriod } from "./past-work-period";
import { looksDanish } from "@/lib/structuring/looks-danish";

import { classifyIntent } from "./intent-router";
import { extractWorkLog } from "./worklog-extract";
import { readLeaveStatement } from "./leave-statement";

const TODAY = "2026-12-24";

describe("leave without pay, with dates, is a leave request", () => {
  it.each([
    "Prašau atostogų be atlyginimo nuo 2027-01-04 iki 2027-01-08",
    "I want to request leave without pay from 2027-01-04 to 2027-01-08",
    "Хочу отпуск без сохранения зарплаты с 2027-01-04 по 2027-01-08",
    "Ich möchte Urlaub ohne Lohn beantragen vom 2027-01-04 bis 2027-01-08",
    "Ik wil verlof zonder loon aanvragen van 2027-01-04 tot 2027-01-08",
    "Proszę o urlop bez wynagrodzenia od 2027-01-04 do 2027-01-08",
    "Jag vill ansöka om ledighet utan lön från 2027-01-04 till 2027-01-08",
    "Jeg vil anmode om ferie uden løn fra 2027-01-04 til 2027-01-08",
  ])("%s", (sentence) => {
    expect(classifyIntent(sentence).intent).not.toBe("pay-statement");
    expect(readLeaveStatement(sentence, TODAY)).toMatchObject({
      absenceType: "unpaid", startDate: "2027-01-04", endDate: "2027-01-08",
    });
  });

  it("leave with pay is not a pay expectation either, however the date is written", () => {
    for (const s of [
      "Jeg vil anmode om ferie med løn fra 2027-01-04 til 2027-01-08",
      "Jeg vil anmode om ferie med løn fra 4. januar 2027",
      "Jeg vil anmode om ferie med løn fra 04.01.2027",
      "Jeg vil anmode om ferie uden løn fra 4. januar 2027",
      "Jeg vil anmode om ferie med løn fra 2027.01.04 til 2027.01.08",
    ]) expect(classifyIntent(s).intent, s).toBe("admin-requests");
  });

  it("a stated pay stays one", () => {
    for (const s of [
      "Min løn er 30.000 kr om måneden", "Lønforventning 3000-3500 euro", "Min lønforventning er 2000 euro fra 4. januar 2027",
      "Mano atlyginimo lūkestis nuo 2500 iki 3500 eurų", "Be patirties, alga nuo 2000 eur", "My salary expectation is 2,500 euro",
      "My salary expectation is 2050.50 EUR", "My salary expectation is 2050.10 EUR", "My salary expectation is 2050.10 per month", "My salary expectation is 2050.10",
      "My salary expectation is from 2050.10 to 2060.10", "My salary expectation is from 2030.10 to 2040.10", "Mano atlyginimo lūkestis nuo 2050.10 iki 2060.10",
      "My salary is from 2030.10 to 2040.10", "Mano atlyginimas nuo 2030.10 iki 2040.10", "Min løn er fra 2030.10 til 2040.10",
      "Mano atlyginimo lūkestis 2050.10 per mėnesį", "Min lønforventning er 2050.10 om måneden", "Mano atlyginimo lūkestis 2050.50 per mėnesį",
      "Моя зарплата 2000 евро", "Mein Gehalt 2027 euro", "Min löneförväntan är 30000 till 35000 kr",
    ]) expect(classifyIntent(s).intent, s).toBe("pay-statement");
  });
});

describe("Danish and Swedish leave whose pay is stated keeps what was stated", () => {
  it.each([
    ["Jeg vil anmode om orlov med løn fra mandag til fredag", "other"],
    ["Jeg vil anmode om orlov fra mandag til fredag", "other"],
    ["Jeg vil anmode om orlov uden løn fra mandag til fredag", "unpaid"],
    ["Jag vill ansöka om tjänstledighet med lön från måndag till fredag", "other"],
    ["Jag vill ansöka om tjänstledighet från måndag till fredag", "unpaid"],
  ])("%s → %s", (sentence, kind) => {
    expect(readLeaveStatement(sentence, TODAY)?.absenceType).toBe(kind);
  });
});

describe("a timer is a device, except in a Danish sentence", () => {
  it.each([
    "Log my work today: repaired 1 timer",
    "Log my work today: replaced 1 timer at the NYT office",
    "Log my work today: fitted a lav and replaced 1 timer",
    "Repaired the mangler and replaced 1 timer",
    "Fixed the stilling basin and replaced 1 timer",
    "Replaced 2 timer.",
    "Replaced 2 timer switches",
    "Heute eingebaut: 2 Timer",
    "Bytte 3 timer, klart",
  ])("%s", (said) => {
    expect(extractJournalSuggestions(said).time).toBeNull();
    expect(extractJournalSuggestions(said).fragments.every((f) => !f.time)).toBe(true);
    expect(fragmentJournalText(said).some((f) => f.normalized.includes("timer"))).toBe(true);
  });

  it("the hours beside a device are still read", () => {
    expect(extractJournalSuggestions("Replaced 2 timer switches in 3 hours").time).toEqual({ value: 3, unitSlug: "hours" });
    expect(extractJournalSuggestions("Replaced 2 timer switches in 3 hours").fragments[0]!.time).toEqual({ value: 3, unitSlug: "hours" });
  });

  it.each([
    ["I dag svejsede jeg rør i 6 timer", 6],
    ["Murerarbejde 8 timer", 8],
    ["Monteret gulv, 5 timer", 5],
    ["Malet vægge 7,5 timer", 7.5],
    ["Jeg har arbejdet 8 timer på byggepladsen", 8],
  ])("%s", (said, value) => {
    expect(extractJournalSuggestions(said).time).toEqual({ value, unitSlug: "hours" });
  });
});

describe("every stated Danish and Swedish hour is kept", () => {
  it.each([
    ["Jeg svejsede 1 time, malede 2 timer", [1, 2]],
    ["Jeg svejsede 3 timer og malede 2 timer", [3, 2]],
    ["Jag svetsade 3 timmar och målade 2 timmar", [3, 2]],
    ["Jag svetsade 5 tim. och målade 2 tim.", [5, 2]],
    ["Jeg svejsede tre timer og malede to timer", [3, 2]],
    ["Jag svetsade tre timmar och målade två timmar", [3, 2]],
    ["Jeg svejsede 3 timer, malede 2 timer og ryddede op 1 time", [3, 2, 1]],
    ["Jeg svejsede en time, malede to timer", [1, 2]],
    ["Jeg svejsede 1.5 timer og malede 2.5 timer", [1.5, 2.5]],
    ["Jeg svejsede 1,5 timer og malede 2,5 timer", [1.5, 2.5]],
    ["Jeg arbejdede 9 timer: 5 timer svejsning, 4 timer maling", [5, 4]],
    ["Jeg arbejdede ni timer: fem timer svejsning, fire timer maling", [5, 4]],
    ["Jeg svejsede tre timer, polerede to timer", [3, 2]],
    ["Jeg svejsede tre timer og polerede to timer", [3, 2]],
    ["Jag svetsade tre timmar, polerade två timmar", [3, 2]],
    ["Jeg svejsede en time og malede to timer", [1, 2]],
    ["Jag svetsade en timme och målade två timmar", [1, 2]],
    ["Jeg svejsede en halv time", [0.5]],
    ["Jeg svejsede i en og en halv time", [1.5]],
    ["Jeg svejsede i to og en halv time", [2.5]],
    ["Jag svetsade i 6 och en halv timme", [6.5]],
    ["Jeg svejsede i halvanden time", [1.5]],
    ["Jeg svejsede på en byggeplads i 6 timer", [6]],
    ["Jeg svejsede rør og stål i seks timer", [6]],
    ["Jeg svejsede rør og stål i 6 timer", [6]],
    ["Jag svetsade rör och stål i 6 timmar", [6]],
    ["Jeg svejsede 1 time.", [1]],
  ])("%s", (said, hours) => {
    expect(extractJournalSuggestions(said).fragments.map((f) => f.time?.value)).toEqual(hours);
  });

  it.each([
    "I worked nine hours: five hours welding, four hours painting",
    "Dirbau devynias valandas: penkias valandas suvirinau, keturias valandas dažiau",
    "Jag arbetade nio timmar: fem timmar svetsning, fyra timmar målning",
  ])("a total and its parts in words are not added up: %s", (said) => {
    const read = extractJournalSuggestions(said);
    expect(read.fragments.map((f) => f.time?.value)).toEqual([5, 4]);
    expect(read.statedTotal?.value).toBe(9);
  });

  it("a part in words with its own letters splits off the total too", () => {
    const read = extractJournalSuggestions("Dirbau dešimt valandų: šešias valandas suvirinau, keturias valandas dažiau");
    expect([read.statedTotal?.value, ...read.fragments.map((f) => f.time?.value)]).toEqual([10, 6, 4]);
  });

  it.each(["Jeg arbejdede 8 timer og 30 minutter", "Jeg arbejdede otte timer og tredive minutter"])("%s: one duration", (said) => {
    expect(extractJournalSuggestions(said).fragments.map((f) => f.time)).toEqual([{ value: 510, unitSlug: "minutes" }]);
  });

  it("\"en time og tredive minutter\" is an hour and a half, \"en dag\" no duration", () => {
    expect(extractJournalSuggestions("Jeg svejsede en time og tredive minutter").fragments.map((f) => f.time)).toEqual([{ value: 90, unitSlug: "minutes" }]);
    expect(extractJournalSuggestions("En dag svejsede jeg rør").time).toBeNull();
  });
});

describe("a letter that folds to two never shifts the cut of the original text", () => {
  it("maps a folded index back", () => {
    const raw = "Ikke 500 træpaller, men 300";
    expect(raw.slice(originalIndex(raw, foldText(raw).indexOf("300")))).toBe("300");
    expect(originalIndex("abc", 2)).toBe(2);
    expect(originalIndex("", 0)).toBe(0);
  });

  it.each([
    ["Ikke 500 træpaller, men 300", "300"],
    ["Ikke 500 træpaller fra Ærø, men 300", "300"],
  ])("%s", (said, next) => {
    const prev = structureValueStatement("Jeg vil sælge 500 træpaller", "2026-12-24")!;
    expect(applyCorrection(prev, said, "2026-12-24")?.changes).toEqual([{ field: "quantity", previous: "500", next }]);
  });

  it("the journal fragmenter cuts a German sentence with ß on the word", () => {
    expect(fragmentJournalText("Großes Maß gestrichen: painted walls and cleaned floors").map((f) => f.text)).toContain("cleaned floors");
    expect(fragmentJournalText("Straße painted walls and cleaned floors").map((f) => f.text)).toEqual(["Straße painted walls", "cleaned floors"]);
  });
});

describe("a Lithuanian, Polish or Swedish word is not Danish evidence", () => {
  it.each(["Apmokėsime kursus", "Kursus apmokame", "Eksporter mebli", "Visa samtalen", "Öppna invitationen", "30-årig man"])("%s", (said) => {
    expect(looksDanish(said)).toBe(false);
  });

  it.each(["Jeg tager et kursus", "Eksporter mine timer", "Vis samtalen", "Betal med Visa på siden", "Jeg arbejder i Köln", "30-årig mand"])("%s is Danish", (said) => {
    expect(looksDanish(said)).toBe(true);
  });

  it("a Lithuanian need that pays for courses keeps its end date", () => {
    expect(parseTimeWindow("Ieškome 3 darbuotojų nuo 2027-01-01 dviem mėnesiams, apmokėsime kursus", "2026-12-24")).toEqual({ kind: "from_date", startIso: "2027-01-01", endIso: "2027-03-01" });
  });
});

describe("two years named are not the time between them", () => {
  it.each([
    ["Jeg arbejdede som svejser i 2019 og 2022", 2019, "som svejser i 2019 og 2022"],
    ["Jeg arbejdede som svejser mellem 2019 og 2022", 2022, "som svejser"],
    ["Jeg arbejdede som svejser fra 2019 til 2022", 2022, "som svejser"],
  ])("%s", (said, endYear, words) => {
    expect(readPastWorkPeriod(said, 2026)).toEqual({ startYear: 2019, endYear, isCurrent: false });
    expect(pastWorkOwnWords(said)).toBe(words);
  });
});

describe("an English word ending like a Danish one is no Danish", () => {
  it("weight is not hours", () => {
    const said = "Log my work today: weighed 3 t of steel";
    expect(looksDanish(said)).toBe(false);
    expect(extractWorkLog(said, TODAY)?.workedMinutes ?? null).toBeNull();
  });
  it("weighed, sighed, sleighed; a Danish noun still counts", () => {
    for (const s of ["We weighed it", "He sighed", "Outweighed by far"]) expect(looksDanish(s), s).toBe(false);
    for (const s of ["Arbejdsmulighed", "Myndighed", "Færdighed", "Lejlighed"]) expect(looksDanish(s), s).toBe(true);
  });
});
