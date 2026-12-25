import { describe, expect, it } from "vitest";

import { readAvailabilityDay } from "@/lib/conversation/availability-day";
import { isPlainAffirmation } from "@/lib/conversation/conversation-goal";
import { readCorrectionAsk } from "@/lib/conversation/correct-work-model";
import { guessDocumentType } from "@/lib/conversation/document-type-guess";
import { educationModeFromText } from "@/lib/conversation/education-question";
import { readRole } from "@/lib/conversation/evidence-goal";
import { readFileIntent } from "@/lib/conversation/file-subject";
import { classifyIntent } from "@/lib/conversation/intent-router";
import { parseJournalPeriodPhrase } from "@/lib/conversation/journal-period-phrase";
import { readStatedLanguages } from "@/lib/conversation/language-statement";
import { readRenameTarget } from "@/lib/conversation/organization-rename-phrase";
import { pastWorkOwnWords, readPastWorkPeriod } from "@/lib/conversation/past-work-period";
import { payPrefill, readPayStatement } from "@/lib/conversation/pay-statement";
import { readStatedProgress } from "@/lib/conversation/progress-status-phrase";
import { projectTitleFromSentence } from "@/lib/conversation/project-title-from-sentence";
import { readSkillStatement } from "@/lib/conversation/skill-statement";
import { readStatedProfessions } from "@/lib/conversation/stated-professions";
import { asksForPersonalWorkspace } from "@/lib/conversation/workspace-reference";
import { fold } from "@/lib/conversation/intent-router";
import { matchPeopleByName } from "@/lib/communication/person-name-match";
import { asksAboutAWeek } from "@/lib/planning/week-question";
import { cardModeFromText } from "@/lib/player-card/card-mode-from-text";
import { applyCorrection } from "@/lib/structuring/apply-correction";
import { extractJournalSuggestions } from "@/lib/structuring/extract-journal-suggestions";
import { readNeedHeadcount } from "@/lib/structuring/need-headcount";
import { readProfessionStatement, readRoleLabel } from "@/lib/structuring/role-label";
import { readTeamComposition, structureNeed } from "@/lib/structuring/structure-need";
import {
  parseDurationDays,
  parseEndDate,
  parseStartDate,
  parseTimeWindow,
  stripEndDatePhrase,
} from "@/lib/structuring/time-window";
import { extractQuantities, recognizeUniversal } from "@/lib/structuring/universal-recognition";
import { structureValueStatement } from "@/lib/structuring/value-statement";
import { findWordNumbers } from "@/lib/structuring/word-numbers";

/**
 * DANISH: THE ROUTER UNDERSTANDS IT — DOES THE READER? (da activation, FN-8.5)
 *
 * The same two-step journey `sv-reader-parity.test.ts` pins for Swedish: the
 * router names the intent AND the deterministic reader returns the facts, for
 * the same sentence. Controls that the other languages are untouched live in
 * `other-languages-unchanged-by-da.test.ts` and in the Swedish pin.
 *
 * Thursday 2026-11-12 is "today" throughout.
 */
const TODAY = "2026-11-12";
const intentOf = (s: string) => classifyIntent(s).intent;

describe("language-statement → readStatedLanguages", () => {
  it("reads the languages and the levels a Danish sentence names", () => {
    expect(intentOf("Jeg taler dansk og engelsk")).toBe("language-statement");
    expect(readStatedLanguages("Jeg taler dansk og engelsk")).toEqual([
      { lang: "da", level: null },
      { lang: "en", level: null },
    ]);
    expect(
      readStatedLanguages(
        "Jeg taler engelsk, russisk, litauisk, lettisk, estisk, nederlandsk, tysk, dansk, norsk, svensk, polsk",
      ).map((l) => l.lang),
    ).toEqual(["en", "ru", "lt", "lv", "et", "nl", "de", "da", "no", "sv", "pl"]);
    expect(readStatedLanguages("Jeg taler flydende dansk, engelsk B2 og lidt polsk")).toEqual([
      { lang: "da", level: null },
      { lang: "en", level: "B2" },
      { lang: "pl", level: null },
    ]);
    expect(readStatedLanguages("Dansk er mit modersmål")).toEqual([{ lang: "da", level: "native" }]);
  });
});

describe("profession-statement → readProfessionStatement", () => {
  it.each([
    ["Jeg er bogholder", "Bogholder", "present"],
    ["Jeg arbejder som svejser", "Svejser", "present"],
    ["Jeg arbejder som sygeplejerske", "Sygeplejerske", "present"],
    ["Jeg er uddannet elektriker", "Elektriker", "present"],
    ["Jeg er lastbilchauffør", "Lastbilchauffør", "present"],
    ["Jeg arbejdede som tømrer", "Tømrer", "past"],
  ] as const)("%s", (sentence, label, tense) => {
    expect(intentOf(sentence)).toBe("profession-statement");
    expect(readProfessionStatement(sentence)).toMatchObject({ label, tense });
  });

  it("reads the catalogue profession, the years and several professions", () => {
    expect(readProfessionStatement("Jeg arbejder som svejser")?.professionSlug).toBe("welder");
    expect(intentOf("Jeg har arbejdet som tømrer i 5 år")).toBe("profession-statement");
    expect(readProfessionStatement("Jeg har arbejdet som tømrer i 5 år")).toMatchObject({
      label: "Tømrer",
      professionSlug: "carpenter",
      years: 5,
      tense: "past",
    });
    expect(readStatedProfessions("Jeg er svejser og elektriker").map((r) => r.professionSlug)).toEqual([
      "welder",
      "electrician",
    ]);
  });

  it("states nothing when the sentence denies it, names no occupation or speaks of somebody else", () => {
    for (const s of ["Jeg er ikke svejser", "Jeg er træt i dag", "Jeg er her", "Jeg er glad for min chef"]) {
      expect(readProfessionStatement(s), s).toBeNull();
    }
    expect(readProfessionStatement("Jeg er svejser, 28 år gammel")?.years).toBeNull();
    expect(readProfessionStatement("Jeg er svejser med 12 års erfaring")?.years).toBe(12);
  });
});

describe("need-workers / offer-capacity / offer-value → the value and need readers", () => {
  it("reads role, headcount, place and start from a Danish need", () => {
    const s = "Vi har brug for 5 svejsere i Aarhus fra 1. december i 3 uger";
    expect(intentOf(s)).toBe("need-workers");
    const v = structureValueStatement(s, TODAY);
    expect(v).toMatchObject({
      axis: "seek",
      subject: "workforce",
      headcount: 5,
      workType: "welder",
      country: "DK",
      city: "Aarhus",
    });
    expect(v.window).toMatchObject({ kind: "from_date", startIso: "2026-12-01", endIso: "2026-12-21" });
    expect(structureNeed({ description: s })).toMatchObject({ workType: "welder", country: "DK", teamSize: 5 });
  });

  it("reads a number written as a word, 'next month', one, several and a team composition", () => {
    expect(structureValueStatement("Vi søger to elektrikere i København", TODAY)).toMatchObject({
      headcount: 2,
      workType: "electrician",
    });
    expect(structureValueStatement("Vi har brug for personale næste måned", TODAY).window).toMatchObject({
      kind: "next_month",
      startIso: "2026-12-01",
    });
    expect(readNeedHeadcount("Vi har brug for en svejser")).toMatchObject({ total: 1, basis: "singular_occupation" });
    expect(readNeedHeadcount("Vi har brug for nogle svejsere")?.clarification).toBe("headcount_unclear");
    expect(readTeamComposition("Vi har brug for 3 hold på 4 personer")).toMatchObject({ status: "known", total: 12 });
  });

  it("names a profession the catalogue lacks, and never reads a job search as a need", () => {
    expect(readRoleLabel("Vi har brug for en bogholder")?.label).toBe("Bogholder");
    expect(readRoleLabel("Jeg søger job som svejser")).toBeNull();
    for (const s of ["Jeg søger job som svejser", "Jeg søger job i Danmark", "Jeg leder efter arbejde som kok"]) {
      expect(intentOf(s), s).toBe("find-work");
    }
  });

  it("reads supply, a sale, a service and a correction", () => {
    expect(intentOf("Vi har 20 ledige svejsere.")).toBe("offer-capacity");
    expect(structureValueStatement("Vi har 20 ledige svejsere.", TODAY)).toMatchObject({
      axis: "offer",
      subject: "work_capacity",
      headcount: 20,
      workType: "welder",
    });
    const sale = structureValueStatement("Jeg vil sælge 500 træpaller", TODAY);
    expect(sale).toMatchObject({
      axis: "offer",
      subject: "goods",
      subjectLabel: "træpaller",
      offerMode: "sale",
      quantity: { value: 500 },
    });
    expect(applyCorrection(sale, "Ikke 500, men 300", TODAY)?.statement.quantity?.value).toBe(300);
    expect(structureValueStatement("Har brug for nogen, der kan reparere taget", TODAY).axis).toBe("seek");
  });
});

describe("availability / add-task / add-document → the date readers", () => {
  it("reads a Danish start date", () => {
    expect(parseStartDate("Jeg kan arbejde fra oktober", TODAY)).toBe("2027-10-01");
    expect(parseStartDate("Jeg kan arbejde fra den 1. december", TODAY)).toBe("2026-12-01");
    expect(parseStartDate("Jeg er ledig fra 3. marts", TODAY)).toBe("2027-03-03");
    expect(parseStartDate("Jeg kan begynde i morgen", TODAY)).toBe("2026-11-13");
  });

  it("reads a Danish end date and takes it out of the task title", () => {
    const s = "Tilføj en opgave til projektet: montere stilladset inden den 20. december";
    expect(intentOf(s)).toBe("add-task");
    expect(parseEndDate(s, TODAY, null)).toBe("2026-12-20");
    expect(stripEndDatePhrase("opgaven er at montere stilladset inden den 20. december")).toBe(
      "opgaven er at montere stilladset",
    );
    const doc = "Jeg har et nyt certifikat, som gælder til 2027-05-01";
    expect(intentOf(doc)).toBe("add-document");
    expect(parseEndDate(doc, TODAY, null)).toBe("2027-05-01");
  });

  it("reads Danish durations and coarse windows", () => {
    expect(parseDurationDays("vi skal bruge dem i 3 uger")).toBe(21);
    expect(parseDurationDays("vi skal bruge dem i to måneder")).toBe(60);
    expect(parseTimeWindow("jeg kan arbejde i næste uge", TODAY)).toMatchObject({
      kind: "next_week",
      startIso: "2026-11-16",
    });
    expect(parseTimeWindow("jeg kan arbejde i denne uge", TODAY).kind).toBe("this_week");
  });
});

describe("who-available → readAvailabilityDay", () => {
  it.each([
    ["Hvem er ledig i morgen?", "2026-11-13"],
    ["Hvem er ledig i dag?", "2026-11-12"],
    ["Hvem er ledig i overmorgen?", "2026-11-14"],
    ["Hvem er ledig på mandag?", "2026-11-16"],
    ["Hvem er ledig på fredag?", "2026-11-13"],
    ["Hvem er ledig næste torsdag?", "2026-11-19"],
  ])("%s", (sentence, day) => {
    expect(intentOf(sentence)).toBe("who-available");
    expect(readAvailabilityDay(sentence, TODAY)).toBe(day);
  });

  it("a week is not a day, and 'om morgenen' (in the morning) is not tomorrow", () => {
    expect(readAvailabilityDay("Hvem er ledig i denne uge?", TODAY)).toBeNull();
    expect(readAvailabilityDay("Hvem er ledig om morgenen?", TODAY)).toBeNull();
  });
});

describe("pay-statement → readPayStatement", () => {
  it("reads a euro expectation, and never copies kroner into the euro field", () => {
    expect(readPayStatement("Min lønforventning er 3000 til 3500 euro")).toEqual({
      kind: "pay",
      pay: { unit: "month", min: 3000, max: 3500 },
    });
    expect(readPayStatement("Jeg vil have mindst 3200 euro om måneden")).toEqual({
      kind: "pay",
      pay: { unit: "month", min: 3200, max: null },
    });
    const s = "Min lønforventning er 30000 til 35000 kr";
    expect(intentOf(s)).toBe("pay-statement");
    const pay = readPayStatement(s);
    expect(pay.kind).toBe("other-currency");
    expect(payPrefill(pay)).toEqual({});
    expect(readPayStatement("Jeg vil have mindst 32000 kroner om måneden").kind).toBe("other-currency");
    expect(readPayStatement("Jeg vil have 200 kr. i timen").kind).toBe("other-currency");
  });
});

describe("correct-work → readCorrectionAsk", () => {
  it("reads the corrected hours and the corrected day", () => {
    expect(intentOf("Ikke 5, men 6 timer")).toBe("correct-work");
    expect(readCorrectionAsk("Ikke 5, men 6 timer")).toEqual({ kind: "hours", from: 5, to: 6 });
    expect(readCorrectionAsk("Ikke 5 timer, men 6,5")).toEqual({ kind: "hours", from: 5, to: 6.5 });
    expect(readCorrectionAsk("Det var i går")).toEqual({ kind: "day", day: "yesterday" });
    expect(readCorrectionAsk("Det var i forgårs")).toEqual({ kind: "day", day: "day-before" });
  });
});

describe("skill-statement, rename-organization, past work", () => {
  it("reads the skill in the person's own words", () => {
    expect(intentOf("Jeg har lært at læse tegninger")).toBe("skill-statement");
    expect(readSkillStatement("Jeg har lært at læse tegninger")?.phrase).toBe("læse tegninger");
    expect(readSkillStatement("I dag arbejdede jeg 8 timer")).toBeNull();
  });

  it("reads the new company name", () => {
    expect(intentOf("Skift navn på mit firma til Nonstop Group")).toBe("rename-organization");
    expect(readRenameTarget("Skift navn på mit firma til Nonstop Group")).toBe("Nonstop Group");
    expect(readRenameTarget("Omdøb virksomheden til Nordisk Byg ApS")).toBe("Nordisk Byg ApS");
  });

  it("reads a work-history period instead of opening today's journal", () => {
    const s = "2019–2022 arbejdede jeg i firmaet X i Tyskland";
    expect(intentOf(s)).toBe("profession-statement");
    expect(readPastWorkPeriod(s, 2026)).toEqual({ startYear: 2019, endYear: 2022, isCurrent: false });
    expect(pastWorkOwnWords(s)).toBe("i firmaet X i Tyskland");
    expect(readPastWorkPeriod("Jeg har arbejdet hos Skanska fra 2020 til nu", 2026)).toEqual({
      startYear: 2020,
      endYear: null,
      isCurrent: true,
    });
    expect(intentOf("2026-11-10 arbejdede jeg 5 timer")).toBe("log-work");
    expect(readPastWorkPeriod("2026-11-10 arbejdede jeg 5 timer", 2026)).toBeNull();
  });
});

describe("journal questions → the period, week and skill readers", () => {
  it("reads the period a Danish journal question names", () => {
    const s = "Hvilken aktivitet tager mest af min tid denne måned?";
    expect(intentOf(s)).toBe("journal-activities-top");
    expect(parseJournalPeriodPhrase(s)).toBe("month");
    expect(parseJournalPeriodPhrase("Hvad lavede jeg i sidste uge?")).toBe("week");
    expect(parseJournalPeriodPhrase("Hvad har jeg lavet i dag?")).toBe("today");
    expect(parseJournalPeriodPhrase("Hvad lavede jeg i går?")).toBe("yesterday");
    expect(parseJournalPeriodPhrase("Hvor meget har jeg arbejdet i år?")).toBe("year");
    expect(asksAboutAWeek("Hvad lavede jeg i denne uge?")).toBe(true);
  });

  it("reads the skill and the hours", () => {
    expect(intentOf("Hvor meget har jeg svejset?")).toBe("journal-skill");
    expect(extractJournalSuggestions("Hvor meget har jeg svejset?").skillSlugs).toContain("welding-blueprint");
    expect(extractJournalSuggestions("Hvor meget har jeg programmeret?").skillSlugs).toContain("programming");
    expect(intentOf("I dag svejsede jeg rør i 6 timer")).toBe("log-work");
    const read = extractJournalSuggestions("I dag svejsede jeg rør i 6 timer");
    expect(read.time).toEqual({ value: 6, unitSlug: "hours" });
    expect(read.skillSlugs).toContain("welding-blueprint");
  });
});

describe("task-status / stage-status → readStatedProgress", () => {
  it("a blocked or started Danish task is not written down as done", () => {
    expect(intentOf("Opgaven montere stilladset er færdig")).toBe("task-status");
    expect(readStatedProgress("Opgaven montere stilladset er færdig", "task")).toBe("done");
    expect(readStatedProgress("Opgaven montere stilladset er blokeret", "task")).toBe("blocked");
    expect(readStatedProgress("Opgaven montere stilladset er påbegyndt", "task")).toBe("in_progress");
    expect(intentOf("Etapen fundament er færdig")).toBe("stage-status");
    expect(readStatedProgress("Etapen fundament er færdig", "stage")).toBe("done");
    expect(readStatedProgress("Etapen fundament er gået i stå", "stage")).toBe("blocked");
  });

  it("a sentence that states no state, a denial and a question read as none", () => {
    expect(readStatedProgress("Kan du forklare etapen fundament", "stage")).toBeNull();
    expect(readStatedProgress("Er etapen fundament færdig?", "stage")).toBeNull();
    expect(readStatedProgress("Etapen fundament er ikke færdig", "stage")).not.toBe("done");
  });
});

describe("documents and files", () => {
  it.each([
    ["Jeg har et nyt certifikat", "professional_certificate"],
    ["Jeg har et nyt pas", "id_document"],
    ["Jeg har fået arbejdstilladelse", "work_permit"],
    ["Jeg har en ny opholdstilladelse", "residence_permit"],
    ["Jeg har en ny ansættelseskontrakt", "employment_contract"],
    ["Jeg har et nyt truckkort", "professional_certificate"],
  ])("%s", (sentence, slug) => {
    expect(guessDocumentType(sentence)).toBe(slug);
  });

  it("'passer' is not a passport", () => {
    expect(guessDocumentType("Det passer mig fint, og jeg er klar")).toBeNull();
  });

  it("a file handed over in Danish is read before the intent path; a question about one is not", () => {
    expect(readFileIntent("Upload mit CV, det ligger her")).toMatchObject({ subject: "self", kind: "cv" });
    expect(readFileIntent("Her er 30 kandidaters CV'er")?.subject).toBe("many_people");
    expect(readFileIntent("Her er kandidatens certifikat")?.subject).toBe("another_person");
    expect(readFileIntent("Vis mit CV")).toBeNull();
    expect(readFileIntent("Vis billedet, jeg uploadede")).toBeNull();
  });
});

describe("the smaller readers", () => {
  it("player card, programmes, personal workspace, project title, a person's name", () => {
    expect(intentOf("Vis mit kort")).toBe("player-card");
    expect(cardModeFromText("Vis historikken for mit kort")).toBe("history");
    expect(cardModeFromText("Vis mine færdigheder på kortet")).toBe("skills");
    expect(educationModeFromText("Opret et uddannelsesprogram")).toBe("create");
    expect(educationModeFromText("Tilføj en studerende til programmet")).toBe("assign");
    expect(asksForPersonalWorkspace("Skift til min personlige konto", fold)).toBe(true);
    expect(asksForPersonalWorkspace("Skift til mit firma", fold)).toBe(false);
    expect(structureValueStatement("Opret et nyt projekt i Aarhus", TODAY).city).toBe("Aarhus");
    expect(projectTitleFromSentence("Opret et projekt, der hedder Havnetårnet")).toBe("Havnetårnet");
    expect(
      matchPeopleByName("Åbn en samtale med Jonas", [
        { name: "Jonas Berg", item: "jonas" },
        { name: "Medina Ali", item: "medina" },
      ]),
    ).toEqual(["jonas"]);
  });

  it("a plain yes, and a role in a piece of work", () => {
    expect(isPlainAffirmation("ja tak")).toBe(true);
    expect(isPlainAffirmation("nej")).toBe(false);
    expect(readRole("Jeg gjorde det selv")).toBe("performed");
    expect(readRole("Jeg ledede holdet")).toBe("led");
    expect(readRole("Jeg hjalp til")).toBe("assisted");
  });

  it("reads the Danish number words", () => {
    expect(findWordNumbers("vi har brug for tyve svejsere", "da").map((n) => n.value)).toEqual([20]);
  });

  it("a one-letter unit never takes the start of a Danish word", () => {
    expect(extractQuantities("Vi mangler 3 tømrere")).toEqual([]);
    expect(extractQuantities("Vi har 3 t sand")).toHaveLength(1);
    expect(structureValueStatement("Vi mangler 3 tømrere", "2026-12-24")).toMatchObject({ headcount: 3, quantity: null });
    expect(recognizeUniversal("Monterede 10 døre").signals.durations).toEqual([]);
  });

  it("the landing's own Danish example opens the hiring path", () => {
    expect(intentOf("Jeg mangler arbejdstagere")).toBe("need-workers");
  });
});
