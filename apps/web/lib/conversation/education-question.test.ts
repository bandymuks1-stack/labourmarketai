import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { classifyIntent } from "@/lib/conversation/intent-router";
import { activeLocales } from "@/lib/i18n/config";
import { EDUCATION_QUESTION_KINDS, educationModeFromText, educationQuestionKind, isEducationQuestionKind } from "@/lib/conversation/education-question";

/**
 * Window 6, lane C — prod walk 2026-09-06 on ca96605b, college staff acting
 * for E2E Walker UAB (training_provider): four questions a lecturer asks
 * about students were answered as if the OWNER were a worker. These guards
 * keep the institution's questions in the institution's family (router),
 * name which question each is (pure), and keep the answers honest copy in
 * all eleven catalogs — the privacy boundary stated, never a fabricated
 * "student skills" read.
 */

const APP = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(APP, rel), "utf8");

describe("typing the institution buttons reaches the same authorised conversation flow", () => {
  it.each(activeLocales.map((locale) => [locale]))("%s uses the actual labels, including the short assignment without a group", (locale) => {
    const labels = JSON.parse(read('messages/' + locale + '.json')).conversation.chat as Record<string, string>;
    for (const [key, mode] of [
      ["chipCreateProgramme", "create"],
      ["chipCreateCohort", "cohort"],
      ["chipAssignLearner", "assign"],
    ] as const) {
      const phrase = labels[key];
      expect(classifyIntent(phrase).intent, phrase).toBe("programmes");
      expect(educationModeFromText(phrase), phrase).toBe(mode);
    }
    const invite = labels.chipInviteStudent;
    expect(classifyIntent(invite).intent, invite).toBe("invite-student");
  });

  it.each([
    ["Užregistruok mokymo programą", "create"],
    ["Noriu registruoti programą", "create"],
    ["Register a training programme", "create"],
    ["Please register a new training programme!", "create"],
    ["Please register a new programme for our college", "create"],
    ["We want to register a new cohort for our technical college", "cohort"],
    ["I work at a college and would like to register a programme for my school.", "create"],
    ["Register a new cohort", "cohort"],
    ["Register this new programme", "create"],
    ["I want to register my new programme", "create"],
    ["We run a training centre and want to register our new cohort", "cohort"],
    ["We are a group of teachers and want to register our new programme", "create"],
    ["New programme", "create"],
    ["Programm registrieren", "create"],
    ["Opleiding registreren", "create"],
    ["Зарегистрируй программу", "create"],
    ["Zarejestruj program", "create"],
    ["Zarejestrować program", "create"],
    // The institution's opening sentences (entry-institution-is-recognised).
    ["Esame mokymo įstaiga, norime registruoti mokymo programą", "create"],
    ["We are a training provider and want to register a programme", "create"],
    ["Мы учебный центр, хотим зарегистрировать программу обучения", "create"],
    ["Wij zijn een opleider en willen een opleidingsprogramma registreren", "create"],
    ["Wir sind ein Bildungsträger und möchten ein Ausbildungsprogramm registrieren", "create"],
    ["Ausbildungsprogramm registrieren", "create"],
    ["opleidingsprogramma registreren", "create"],
    ["We want to register a programme", "create"],
    ["Wij willen een opleiding registreren", "create"],
    ["We are a group of teachers and want to register a programme", "create"],
    ["We are a college and want to register a cohort", "cohort"],
    ["I work at a college and want to register a programme", "create"],
    ["We run a training centre and want to register a cohort", "cohort"],
    ["I teach at a community college and would like to register our training program.", "create"],
    ["We work for the university, and we wish to register our cohort.", "cohort"],
    ["I work at an educational institution and want to register our programme", "create"],
    ["Мы хотим зарегистрировать группу", "cohort"],
    ["We want to register a learner for a programme", "list"],
    ["Registreer een groep", "cohort"],
    ["Groep registreren", "cohort"],
    ["Załóż grupę", "cohort"],
    ["UTWORZ GRUPE", "cohort"],
    ["Przypisz ucznia do grupy", "assign"],
    ["Show registered programs", "list"],
    ["Show renewed programmes", "list"],
    ["Show programme news", "list"],
    ["Show programmes in Newcastle", "list"],
    ["Show the register of programmes", "list"],
    ["Show our programme register", "list"],
    ["Which programmes can I register for?", "list"],
    ["Register me for a training programme", "list"],
    ["Register a learner for a programme", "list"],
    ["  Please register a training programme! ", "create"],
    ["Register a programme for me?", "list"],
    ["Pokaż moje programy", "list"],
    ["Rodyk programos rezultatus", "outcomes"],
  ])("%s selects %s without creating any record", (text, mode) => {
    expect(classifyIntent(text).intent).toBe("programmes");
    expect(educationModeFromText(text)).toBe(mode);
  });

  it.each(["registruoti darbo laiką", "Assign a project", "parašyk studentui", "invite a worker"])(
    "%s does not open programme management", (text) => {
      expect(classifyIntent(text).intent).not.toBe("programmes");
    },
  );
});

describe("the router keeps a lecturer's questions about students in the institution's family", () => {
  it.each([
    "kokių įgūdžių trūksta mano studentams?",
    "kurie studentai tinka šiam darbdaviui?",
    "kur mano studentai gali atlikti praktiką?",
    "rodyk programos rezultatus",
    "kokie mano studentų rezultatai?",
    "what skills are my students missing?",
    "which students fit this employer?",
    "where can my students do an internship?",
    "show programme outcomes",
    "welche Schüler passen zu diesem Arbeitgeber?",
    "waar kunnen mijn leerlingen stage lopen?",
    "какие результаты у моих студентов?",
  ])("%s → programmes", (text) => {
    expect(classifyIntent(text).intent, text).toBe("programmes");
  });

  it("a worker's own sentences are untouched (no 'my students' → the worker's answers stay)", () => {
    expect(classifyIntent("kur galiu atlikti praktiką?").intent).not.toBe("programmes");
    expect(classifyIntent("kokių įgūdžių man trūksta?").intent).not.toBe("programmes");
    expect(classifyIntent("ką man mokytis?").intent).toBe("learning-compass");
  });
});

describe("the pure question reader names WHICH question it is", () => {
  it.each([
    ["rodyk programos rezultatus", "outcomes"],
    ["kokie mano studentų rezultatai?", "outcomes"],
    ["kokių įgūdžių trūksta mano studentams?", "students-skills"],
    ["what skills are my students missing?", "students-skills"],
    ["kurie studentai tinka šiam darbdaviui?", "students-fit"],
    ["which students fit this employer?", "students-fit"],
    ["kur mano studentai gali atlikti praktiką?", "students-practice"],
    ["waar kunnen mijn leerlingen stage lopen?", "students-practice"],
  ])("%s → %s", (text, kind) => {
    expect(educationQuestionKind(text)).toBe(kind);
  });

  it("the institution's COMMANDS are not questions (the existing modes keep working)", () => {
    for (const cmd of ["sukurk programą", "noriu pridėti studijų programą", "sukurk grupę Automechanikai 2026", "priskirk studentą grupei", "rodyk programas"]) {
      expect(educationQuestionKind(cmd), cmd).toBeNull();
    }
  });

  it("the kind guard accepts exactly the four kinds", () => {
    for (const k of EDUCATION_QUESTION_KINDS) expect(isEducationQuestionKind(k)).toBe(true);
    expect(isEducationQuestionKind("list")).toBe(false);
    expect(isEducationQuestionKind("create")).toBe(false);
  });
});

describe("only the institution's own wish opens the programme editor", () => {
  it.each([
    "We do not want to register a programme",
    "We don't want to register a programme",
    "Show providers who want to register a programme",
    "We know providers who want to register a programme",
    "Nenorime registruoti mokymo programą",
    "Rodyk įstaigas, kurios nori registruoti programą",
    "Мы не хотим зарегистрировать программу",
    "Wij willen geen opleiding registreren",
    "Wir möchten kein Programm registrieren",
    "Ich weiß, sie wollen ein Programm registrieren",
    "I reject the claim we want to register a programme",
    "I work at a college and do not want to register a programme",
    "We run a training centre and they want to register a cohort",
    "I work at a college where lecturers want to register a programme",
    "I work at a college and the dean says we want to register a programme",
    "We run a survey of providers who want to register a cohort",
    "Do we run a training centre and want to register a cohort?",
    "I work at a college and want to register a programme?",
    "I work at a college and do not want to register a new programme",
    "We don't want to register our new training programme",
    "We run a training centre and they want to register a new cohort",
    "I reject the claim we want to register a new programme",
    "Can I register a new programme?",
    "Register a learner for a new programme",
    "We are not registering a new programme",
    "Show the newly registered programmes",
    "Show the new programme registrations",
    "Who registers a new programme for our college?",
    "I do not want to register a cohort for our training centre",
    "Please register a learner for a new programme for our college",
    "Ar noriu registruoti programą",
  ])("%s does not", (text) => {
    expect(educationModeFromText(text)).toBe("list");
  });
});

describe("the answer adapter reads only what the institution may read", () => {
  const ADAPTER = read("lib/conversation/education-answers.ts");
  it("outcomes come from the k-anonymous read; privacy questions read nothing about students", () => {
    expect(ADAPTER).toContain("readInstitutionLearnerOutcomes");
    expect(ADAPTER).toContain("OUTCOMES_K_ANONYMITY_FLOOR");
    expect(ADAPTER).not.toMatch(/from\("(workers|worker_skills|journal_entries|worker_documents)"\)/);
    expect(ADAPTER).toContain('t("eduStudentsPrivacy")');
    expect(ADAPTER).toContain('t("eduPracticeHow")');
  });
  it("the chat routes a question kind to the adapter before any programmes read", () => {
    const CHAT = read("components/app/conversation/chat/conversation-chat.tsx");
    // The mode reader moved out of the chat component into this module on
    // 2026-11-12 (it gained Swedish and became unit-testable). The invariant —
    // a question kind is returned BEFORE create / cohort / assign / list — is
    // asserted at its source, and the chat is asserted to call that one reader.
    const MODE = read("lib/conversation/education-question.ts");
    expect(MODE).toMatch(/const question = questionKind\(q, language\);\s*if \(question\) return question;/);
    expect(CHAT).toMatch(/educationModeFromText,[\s\S]{0,200}from "@\/lib\/conversation\/education-question"/);
    expect(CHAT).not.toMatch(/function educationModeFromText/);
    expect(CHAT).toMatch(/if \(isEducationQuestionKind\(mode\)\) \{[\s\S]{0,800}loadEducationAnswerForChat\(mode\)/);
  });
});

describe("copy exists in all 11 catalogs (no [EN] debt)", () => {
  const LOCALES = ["lt", "en", "ru", "nl", "de", "da", "et", "lv", "no", "pl", "sv"];
  const KEYS = ["eduOutcomesConnected", "eduOutcomesUnavailable", "eduStudentsPrivacy", "eduPracticeHow"];
  it.each(LOCALES)("%s carries every institution-answer key as real copy", (locale) => {
    const chat = JSON.parse(read(`messages/${locale}.json`)).conversation.chat as Record<string, string>;
    for (const k of KEYS) {
      expect(typeof chat[k], `${locale}.conversation.chat.${k}`).toBe("string");
      expect(chat[k].length, `${locale}.conversation.chat.${k}`).toBeGreaterThan(3);
      expect(chat[k], `${locale}.conversation.chat.${k}`).not.toMatch(/\[EN\]/);
    }
    expect(chat.eduOutcomesConnected).toContain("{count}");
    // Doctrine §18: the word "demo" never reaches product copy.
    for (const k of KEYS) expect(chat[k].toLowerCase()).not.toContain("demo");
  });
});
