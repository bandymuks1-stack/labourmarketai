import { describe, expect, it } from "vitest";

import { extractJournalSuggestions } from "@/lib/structuring/extract-journal-suggestions";
import { fragmentJournalText } from "@/lib/structuring/journal-fragmenter";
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
    ]) expect(classifyIntent(s).intent, s).toBe("admin-requests");
  });

  it("a stated pay stays one", () => {
    for (const s of [
      "Min løn er 30.000 kr om måneden", "Lønforventning 3000-3500 euro", "Min lønforventning er 2000 euro fra 4. januar 2027",
      "Mano atlyginimo lūkestis nuo 2500 iki 3500 eurų", "Be patirties, alga nuo 2000 eur", "My salary expectation is 2,500 euro",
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
    "Replaced 2 timer.",
    "Heute eingebaut: 2 Timer",
    "Bytte 3 timer, klart",
  ])("%s", (said) => {
    expect(extractJournalSuggestions(said).time).toBeNull();
    expect(extractJournalSuggestions(said).fragments.every((f) => !f.time)).toBe(true);
    expect(fragmentJournalText(said).some((f) => f.normalized.includes("timer"))).toBe(true);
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
