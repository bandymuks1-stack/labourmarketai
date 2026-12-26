import { describe, it, expect } from "vitest";
import { classifyIntent, isExplicitJournalRequest } from "./intent-router";
import type { RoutedIntent } from "./intent-registry";

/**
 * The deterministic intent router is the always-on floor of the conversation
 * layer (LLM off). These cases pin the brief's example sentences (§2) to their
 * intents so a keyword refactor can't silently reroute them.
 */
describe("classifyIntent — brief example sentences", () => {
  const cases: Array<[string, string]> = [
    ["Šiandien dirbau nuo 8 iki 17.", "log-work"],
    ["Šiandien objekte Roterdame dirbau nuo 8 iki 17, 45 min pietūs, montavau langus.", "log-work"],
    ["Сегодня работал с 8 до 17.", "log-work"],
    ["Rask man darbą Nyderlanduose.", "find-work"],
    ["Ieškau darbo", "find-work"],
    ["find me a job", "find-work"],
    ["Parašyk šiai įmonei.", "write-employer"],
    ["Išversk žinutę į olandų kalbą.", "translate"],
    ["Kada turiu kitą susitikimą?", "calendar-view"],
    ["Primink rytoj 8 valandą paskambinti.", "reminder"],
    ["Įkelk šį CV.", "cv"],
    ["Ką dar turiu padaryti?", "next-action"],
    ["Kur sustojau?", "resume"],
  ];

  for (const [text, expected] of cases) {
    it(`"${text}" → ${expected}`, () => {
      expect(classifyIntent(text).intent).toBe(expected);
    });
  }

  it("empty / gibberish → unknown (honest fallback)", () => {
    expect(classifyIntent("").intent).toBe("unknown");
    expect(classifyIntent("   ").intent).toBe("unknown");
    expect(classifyIntent("qwerty zxcv").intent).toBe("unknown");
  });

  it("criteria readback beats find-work even when the sentence mentions search", () => {
    expect(classifyIntent("kokie kriterijai pas mane nurodyti?").intent).toBe("criteria");
    expect(classifyIntent("kokie mano paieškos kriterijai").intent).toBe("criteria");
    expect(classifyIntent("what criteria are set for my job search").intent).toBe("criteria");
    expect(classifyIntent("какие критерии у меня указаны").intent).toBe("criteria");
  });

  it("distinguishes logging work from seeking work", () => {
    // Past-tense + time span tips to log-work even though 'darbo' appears.
    expect(classifyIntent("vakar dirbau 8 valandas").intent).toBe("log-work");
    // Seeking verb tips to find-work.
    expect(classifyIntent("noriu rasti darbą Vokietijoje").intent).toBe("find-work");
  });

  it("a day + a duration in a project is recorded work, not the project list (owner 2026-10-10)", () => {
    expect(
      classifyIntent("Šiandien Oslo projekte armavome pamatus, 8 valandas").intent,
    ).toBe("log-work");
    expect(classifyIntent("Vakar projekte montavome langus 6 val.").intent).toBe("log-work");
    // the list questions keep their own door
    expect(classifyIntent("mano projektai").intent).toBe("projects");
    expect(classifyIntent("parodyk projektus").intent).toBe("projects");
  });
});

/**
 * ONE ACTIVE CONTEXT by sentence (chat-first audit 2026-08-30, gap G1): the
 * switching sentences from the audit brief reach `switch-context` in all five
 * routed locales — and the "work as X" family stays ROLE-gated so a
 * profession statement never routes here.
 */
describe("switch-context — the active context is reachable by sentence", () => {
  const cases: Array<[string, string]> = [
    ["Perjunk į Nonstop Group.", "switch-context"],
    ["Perjunk į įmonę X.", "switch-context"],
    ["perjunk mane i imone", "switch-context"], // diacritic-free
    ["Grįžk į mano asmeninį profilį.", "switch-context"],
    ["Dirbu dabar kaip darbuotojas.", "switch-context"],
    ["Switch to Nonstop Group", "switch-context"],
    ["go back to my personal space", "switch-context"],
    ["change my workspace", "switch-context"],
    ["I want to act as a company now", "switch-context"],
    ["Переключи меня на компанию Nonstop", "switch-context"],
    ["вернись в личное пространство", "switch-context"],
    ["schakel over naar mijn bedrijf", "switch-context"],
    ["terug naar mijn persoonlijke ruimte", "switch-context"],
    ["wechsle zu meiner Firma", "switch-context"],
    ["zurück zu meinem persönlichen Bereich", "switch-context"],
  ];
  for (const [text, expected] of cases) {
    it(`"${text}" → ${expected}`, () => {
      expect(classifyIntent(text).intent).toBe(expected);
    });
  }

  it("a profession statement is NOT a context switch (role-noun gate)", () => {
    // "I work as a tiler" — a fact about the person, not a workspace request.
    expect(classifyIntent("dirbu kaip plytelių klojėjas").intent).not.toBe("switch-context");
    expect(classifyIntent("I work as a tiler in Oslo").intent).not.toBe("switch-context");
    expect(classifyIntent("работаю как плиточник").intent).not.toBe("switch-context");
  });
});

/**
 * DIACRITIC-FREE TYPING (owner-acceptance §16 production finding A-12).
 * Lithuanian typed without diacritics must reach the SAME intent — on most
 * keyboards that is how people actually write.
 */
describe("diacritic folding — LT without diacritics reaches the same intent", () => {
  const pairs: ReadonlyArray<readonly [string, string]> = [
    ["Parodyk žinutes", "Parodyk zinutes"],
    ["Parodyk mano kortelę", "Parodyk mano kortele"],
    ["Kiek valandų dirbau šiandien?", "Kiek valandu dirbau siandien?"],
    ["Šiandien dirbau nuo 8 iki 17", "Siandien dirbau nuo 8 iki 17"],
    ["Kokių įgūdžių man trūksta?", "Kokiu igudziu man truksta?"],
    ["Parodyk paskutinius žurnalo įrašus", "Parodyk paskutinius zurnalo irasus"],
    ["Kokie kriterijai pas mane nurodyti?", "Kokie kriterijai pas mane nurodyti?"],
    ["Ieškau darbo", "Ieskau darbo"],
  ];
  for (const [withD, withoutD] of pairs) {
    it(`"${withoutD}" classifies like "${withD}"`, () => {
      const a = classifyIntent(withD);
      const b = classifyIntent(withoutD);
      expect(b.intent).toBe(a.intent);
      expect(a.intent).not.toBe("unknown");
    });
  }

  it("folding never turns an unrelated sentence into a false match", () => {
    expect(classifyIntent("labas").intent).toBe("unknown");
  });
});

/**
 * V9 value-intent routing — the "grandmother's cucumbers" acceptance set.
 * The audit found "kitą mėnesį trūks keturių suvirintojų" landing `unknown`;
 * these cases pin the three fixtures AND the boundaries that must not move.
 */
describe("classifyIntent — V9 value statements", () => {
  it("fixture A: a goods offer routes to offer-value", () => {
    expect(
      classifyIntent("Turiu 30 kg savo darže užaugintų agurkų ir noriu parduoti").intent,
    ).toBe("offer-value");
  });

  it("fixture B: free work capacity routes to offer-value", () => {
    expect(
      classifyIntent("Esu elektrikas ir kitą savaitę turiu dvi laisvas dienas").intent,
    ).toBe("offer-value");
  });

  it("fixture C: a shortage with an occupation routes to need-workers", () => {
    expect(
      classifyIntent("Mūsų įmonei kitą mėnesį trūks keturių suvirintojų").intent,
    ).toBe("need-workers");
  });

  it("occupation + seek-verb co-occurrence works across locales", () => {
    expect(classifyIntent("ieškome suvirintojų į Norvegiją").intent).toBe("need-workers");
    expect(classifyIntent("we need welders next month").intent).toBe("need-workers");
    expect(classifyIntent("нужны сварщики").intent).toBe("need-workers");
  });

  it("boundaries: an occupation WITHOUT a seek verb is never need-workers", () => {
    expect(classifyIntent("esu suvirintojas").intent).not.toBe("need-workers");
    expect(classifyIntent("Esu elektrikas ir kitą savaitę turiu dvi laisvas dienas").intent).not.toBe(
      "need-workers",
    );
  });

  it("boundaries: the existing routes stay put", () => {
    expect(classifyIntent("Ieškau darbo").intent).toBe("find-work");
    expect(classifyIntent("ieškau darbuotojų").intent).toBe("need-workers");
    expect(classifyIntent("Rask man darbą Nyderlanduose.").intent).toBe("find-work");
    expect(classifyIntent("Šiandien dirbau nuo 8 iki 17.").intent).toBe("log-work");
  });

  it("V10 fixtures: bare-count goods and equipment availability route to offer-value", () => {
    expect(
      classifyIntent("Pagaminome 500 medinių palečių ir norime jas parduoti.").intent,
    ).toBe("offer-value");
    expect(classifyIntent("Mūsų ekskavatorius laisvas trims dienoms.").intent).toBe(
      "offer-value",
    );
    expect(classifyIntent("Galiu versti dokumentus iš lenkų į lietuvių.").intent).not.toBe(
      "need-workers",
    );
  });

  it("diacritic-free typing reaches offer-value too", () => {
    expect(
      classifyIntent("Turiu 30 kg savo darze uzaugintu agurku ir noriu parduoti").intent,
    ).toBe("offer-value");
    expect(classifyIntent("kita savaite turiu dvi laisvas dienas").intent).toBe("offer-value");
  });
});

/**
 * `isExplicitJournalRequest` — the predicate that decides whether the chat
 * OPENS the work-log flow or answers with the clarify question.
 *
 * WHY IT IS PINNED. A real tester could not fill the Work Journal: every
 * request ("O žurnalo neužpildysi?") carries no date and no hours, so the chat
 * answered "which day and how long did you work?" — and rephrasing returned
 * the identical sentence. Chat is the journal's ONLY intake (owner audit
 * §6.1), so the journal was unreachable. These cases keep a request separated
 * from a vague mention.
 */
describe("isExplicitJournalRequest — a request opens the flow", () => {
  const requests = [
    "O žurnalo neužpildysi?", // the tester's own words
    "Užpildyk darbo žurnalą",
    "Įrašyk vakarykštį darbą į žurnalą",
    "Šiandien dirbau nuo 8 iki 17, įrašyk į žurnalą",
    "užpildyk žurnalą",
    "gal gali užpildyti darbo žurnalą?",
    "noriu užpildyti darbo žurnalą",
    "pildyk žurnalą",
    "reikia užpildyti žurnalą",
    "darbo žurnalas",
    "uzpildyk zurnala", // typed without diacritics
    "fill in my work journal",
    "запиши работу в журнал",
  ];
  for (const t of requests) {
    it(`"${t}" is an explicit journal request`, () => {
      expect(isExplicitJournalRequest(t)).toBe(true);
    });
  }

  // A vague work mention is genuinely ambiguous — the product does not know
  // what is being asked, so the ONE clarify question stays correct there.
  const notRequests = [
    "dirbau",
    "šiandien dirbau",
    "Ieškau darbo",
    "labas",
    "",
    "Rask man darbą Nyderlanduose.",
  ];
  for (const t of notRequests) {
    it(`"${t}" is NOT an explicit journal request`, () => {
      expect(isExplicitJournalRequest(t)).toBe(false);
    });
  }

  // The two halves must agree: everything the predicate calls a request must
  // still ROUTE to log-work, otherwise the flow would never be reached.
  it("every explicit journal request also classifies as log-work", () => {
    for (const t of requests) {
      expect(classifyIntent(t).intent).toBe("log-work");
    }
  });
});

/**
 * The owner brief's §13 "first real workflows" — the six sentences a person is
 * expected to be able to type on day one. Three of them misrouted before this
 * suite existed:
 *
 *   "Įrašyti šiandienos darbą"   → find-work  (a JOB SEARCH for somebody
 *                                  asking to write down today's work)
 *   "Sukurk įmonės profilį"      → profile    (the person's OWN profile form
 *                                  for somebody asking to create a company)
 *   "Parodyk mano rytojaus planą"→ unknown    (nothing here read TOMORROW)
 *
 * They are pinned together because they are one defect class: the router read
 * a grammatical form nobody actually types.
 */
describe("classifyIntent — the six §13 workflow sentences", () => {
  const six: Array<[string, string]> = [
    ["Įrašyti šiandienos darbą", "log-work"],
    ["Reikia 4 suvirintojų Vokietijoje nuo rugsėjo", "need-workers"],
    ["Rask man darbą", "find-work"],
    // SEEING the CV is neither the import nor the export (owner window 11
    // §5/§30). It was `cv-export` while "show" and "download" shared one
    // rule; they no longer do, and the page reached is the same `/cv` either
    // way — only the sentence the product answers with changes.
    ["Parodyk mano CV", "cv-view"],
    ["Sukurk įmonės profilį", "create-organization"],
    ["Parodyk mano rytojaus planą", "calendar-view"],
  ];
  for (const [text, intent] of six) {
    it(`"${text}" → ${intent}`, () => {
      expect(classifyIntent(text).intent).toBe(intent);
    });
  }
});

describe("classifyIntent — create-organization", () => {
  // Every ACTIVE locale, because a person creates their organization in the
  // language they signed up in — and once without diacritics, which is how
  // most Lithuanian keyboards are actually used.
  const yes = [
    "Sukurk įmonės profilį",
    "Noriu sukurti įmonę",
    "Sukurti organizaciją",
    "Sukurk imones profili",
    "Create a company",
    "Register my business",
    "I want to set up an organisation",
    "Создать компанию",
    "Зарегистрировать организацию",
    "Bedrijf aanmaken",
    "Firma anlegen",
    "Unternehmen gründen",
    "Start a company",
    "Noriu pradėti verslą",
  ];
  for (const t of yes) {
    it(`"${t}" → create-organization`, () => {
      expect(classifyIntent(t).intent).toBe("create-organization");
    });
  }

  // A CREATE VERB is required. Naming a company is not asking to make one:
  // these must keep reaching the intents they already reached, or this rule
  // would have swallowed the whole employer side of the product.
  const no: Array<[string, string]> = [
    ["Kas vyksta mano įmonėje?", "company-overview"],
    ["Reikia darbuotojų", "need-workers"],
    ["Parodyk mano profilį", "profile"],
    ["Pridėk kalbą", "profile"],
  ];
  for (const [t, intent] of no) {
    it(`"${t}" stays ${intent}`, () => {
      expect(classifyIntent(t).intent).toBe(intent);
    });
  }

  // A first cut of this rule accepted `open` and `add` as create-verbs, which
  // turned "Open my company" into a request to create a SECOND organization
  // and "Add a person to the company" into the same — the company hub and the
  // assignment step, both hijacked by a rule meant for people who have neither.
  // These pin the narrowing: a company noun near a broad verb is not a request
  // to found one.
  const notCreation = [
    "Atidaryk įmonės puslapį",
    "Open my company",
    "Open company page",
    "Add a person to the company",
    "Pridėk Joną prie projekto",
  ];
  for (const t of notCreation) {
    it(`"${t}" is NOT create-organization`, () => {
      expect(classifyIntent(t).intent).not.toBe("create-organization");
    });
  }
});

describe("classifyIntent — tomorrow reaches the agenda", () => {
  const yes = [
    "Parodyk mano rytojaus planą",
    "Show tomorrow's schedule",
    "Что у меня завтра по расписанию",
  ];
  for (const t of yes) {
    it(`"${t}" → calendar-view`, () => {
      expect(classifyIntent(t).intent).toBe("calendar-view");
    });
  }

  // The reminder sentence also says "rytoj" and must NOT be pulled in: a
  // reminder is blocked honestly, an agenda is answered.
  it("a reminder about tomorrow is still a reminder", () => {
    expect(classifyIntent("Primink rytoj 8 valandą paskambinti.").intent).toBe(
      "reminder",
    );
  });
});

describe("classifyIntent — recording work in its other grammatical forms", () => {
  const yes = [
    "Įrašyti šiandienos darbą",
    "Record today's work",
    "Записать работу",
    "Užfiksuoti darbą",
  ];
  for (const t of yes) {
    it(`"${t}" → log-work`, () => {
      expect(classifyIntent(t).intent).toBe("log-work");
    });
  }

  // A past-tense description with no journal word is still log-work, and a
  // job search is still a job search — the new verbs must not blur either.
  it("does not swallow a job search", () => {
    expect(classifyIntent("Rask man darbą Nyderlanduose.").intent).toBe(
      "find-work",
    );
  });
});

/**
 * G8 (chat-first audit 2026-08-30): the chip surfaces, reachable by SENTENCE.
 *
 * `startEmployerCandidates` and `startProjects` were reachable ONLY via chips:
 * typing "show my candidates" ran `find-workers` — a different engine for the
 * same request — and "mano projektai" ran `open-project`, whose nameless
 * branch answers with a text list while the chip opened the real panel. Both
 * requests now route to the SAME handler their chip runs.
 */
describe("G8 — candidates and projects route to the chip handlers", () => {
  const cases: Array<[string, string]> = [
    // candidates — all five locales
    ["parodyk kandidatus", "candidates"],
    ["mano kandidatai", "candidates"],
    ["show my candidates", "candidates"],
    ["покажи кандидатов", "candidates"],
    ["toon de kandidaten", "candidates"],
    ["zeig die Kandidaten", "candidates"],
    ["wer wartet auf eine Antwort?", "candidates"],
    ["wie wacht er nog?", "candidates"],
    // projects — all five locales
    ["parodyk mano projektus", "projects"],
    ["mano projektai", "projects"],
    ["show my projects", "projects"],
    ["покажи мои проекты", "projects"],
    ["mijn projecten", "projects"],
    ["meine Projekte", "projects"],
    ["kur mano projektai?", "projects"],
  ];
  for (const [text, expected] of cases) {
    it(`"${text}" → ${expected}`, () => {
      expect(classifyIntent(text).intent).toBe(expected);
    });
  }

  it("candidate phrasing NEVER falls through to find-workers (negative control)", () => {
    for (const s of [
      "show my candidates",
      "parodyk kandidatus",
      "покажи кандидатов",
      "toon de kandidaten",
      "zeig die Kandidaten",
      "compare these candidates",
    ]) {
      expect(classifyIntent(s).intent, s).not.toBe("find-workers");
      expect(classifyIntent(s).intent, s).toBe("candidates");
    }
  });

  it("scouting and targeted project-open keep their own doors", () => {
    // The SEARCH-FOR-PEOPLE framing is still scouting…
    expect(classifyIntent("surask darbuotojų").intent).toBe("find-workers");
    expect(classifyIntent("find workers").intent).toBe("find-workers");
    expect(classifyIntent("finde passende Leute").intent).toBe("find-workers");
    expect(classifyIntent("vind geschikte mensen").intent).toBe("find-workers");
    // …and naming ONE project is still the targeted open.
    expect(classifyIntent("atidaryk šį projektą").intent).toBe("open-project");
    expect(classifyIntent("Open this project").intent).toBe("open-project");
    expect(classifyIntent("Open dit project").intent).toBe("open-project");
    expect(classifyIntent("Öffne dieses Projekt").intent).toBe("open-project");
    expect(classifyIntent("kas vyksta mano objekte?").intent).toBe("open-project");
  });
});

/**
 * G3 — FIVE-LOCALE PARITY RATCHET (chat-first audit 2026-08-30).
 *
 * nl/de are fully routed locales (complete UI catalogues), yet the router
 * understood only ~12 of the intents in German or Dutch — two-thirds of the
 * product answered fluent UI users with the generic fallback. This matrix is
 * the ratchet that keeps that from regressing: ONE natural sentence per
 * routed intent per ACTIVE locale, every one asserted against the classifier.
 *
 * `Record<RoutedIntent, …>` makes it exhaustive at COMPILE time: a future
 * intent added to the union without a five-locale row here refuses to build —
 * a new capability can never ship reachable in three languages and silently
 * unreachable in the other two.
 */
// 2026-09-20: `pl` re-joins the ratchet — Polish patterns now exist in
// lib/conversation/intent-router.ts, so every row below is real coverage.
// 2026-11-12: `sv` joins the same way — Swedish patterns sit beside the
// Polish ones in the router, one natural Swedish sentence per row. The one
// row the router alone cannot open is `product-help`: its patterns are read
// from lib/conversation/product-help-topics.ts (the help answer's own data).
// da: Danish patterns live in danish-intent-patterns.ts.
const ACTIVE_LOCALES = ["lt", "en", "ru", "nl", "de", "pl", "sv", "da"] as const;
type ActiveLocale = (typeof ACTIVE_LOCALES)[number];

const PARITY_MATRIX: Readonly<Record<RoutedIntent, Record<ActiveLocale, string>>> = {
  "log-work": {
    lt: "Šiandien dirbau nuo 8 iki 17",
    en: "Today I worked from 8 to 17",
    ru: "Сегодня работал с 8 до 17",
    nl: "Vandaag heb ik 8 uur gewerkt",
    de: "Heute habe ich von 8 bis 17 gearbeitet",
    pl: "Dzisiaj pracowałem od 8 do 17",
    sv: "Idag jobbade jag från 8 till 17",
    da: "I dag arbejdede jeg fra 8 til 17",
  },
  "find-work": {
    lt: "Rask man darbą Nyderlanduose",
    en: "Find me a job",
    ru: "Найди мне работу",
    nl: "Ik zoek werk in Nederland",
    de: "Ich suche Arbeit in Deutschland",
    pl: "Szukam pracy w Holandii",
    sv: "Jag söker jobb i Sverige",
    da: "Jeg søger job i Danmark",
  },
  "write-employer": {
    lt: "Parašyk šiai įmonei",
    en: "Write to this employer",
    ru: "Напиши работодателю",
    nl: "Schrijf naar deze werkgever",
    de: "Schreib dem Arbeitgeber",
    pl: "Napisz do tego pracodawcy",
    sv: "Skriv till den här arbetsgivaren",
    da: "Skriv til denne arbejdsgiver",
  },
  translate: {
    lt: "Išversk žinutę į olandų kalbą",
    en: "Translate this message",
    ru: "Переведи сообщение",
    nl: "Vertaal dit bericht",
    de: "Übersetze diese Nachricht",
    pl: "Przetłumacz tę wiadomość",
    sv: "Översätt det här meddelandet",
    da: "Oversæt denne besked",
  },
  "calendar-view": {
    lt: "Kada turiu kitą susitikimą?",
    en: "When is my next meeting?",
    ru: "Что у меня сегодня",
    nl: "Wanneer is mijn volgende afspraak?",
    de: "Wann ist mein nächster Termin?",
    pl: "Kiedy mam następne spotkanie?",
    sv: "När är mitt nästa möte?",
    da: "Hvornår er mit næste møde?",
  },
  reminder: {
    lt: "Primink rytoj 8 valandą paskambinti",
    en: "Remind me tomorrow",
    ru: "Напомни мне завтра",
    nl: "Herinner me er morgen aan",
    de: "Erinnere mich morgen daran",
    pl: "Przypomnij mi jutro",
    sv: "Påminn mig i morgon",
    da: "Påmind mig i morgen",
  },
  cv: {
    lt: "Įkelk mano CV",
    en: "Upload my resume",
    ru: "Загрузи моё резюме",
    nl: "Upload mijn cv",
    de: "Meinen Lebenslauf hochladen",
    pl: "Wgraj moje CV",
    sv: "Ladda upp mitt CV",
    da: "Upload mit CV",
  },
  profile: {
    lt: "Pridėk kalbą",
    en: "Update my profile",
    ru: "Покажи мой профиль",
    nl: "Voeg een taal toe aan mijn profiel",
    de: "Zeig mein Profil",
    pl: "Pokaż mój profil",
    sv: "Visa min profil",
    da: "Vis min profil",
  },
  "accept-offer": {
    lt: "Priimu pasiūlymą",
    en: "I accept the offer",
    ru: "Принимаю предложение",
    nl: "Ik accepteer het aanbod",
    de: "Ich nehme das Angebot an",
    pl: "Przyjmuję ofertę",
    sv: "Jag accepterar erbjudandet",
    da: "Jeg accepterer tilbuddet",
  },
  offers: {
    lt: "Ką man siūlo?",
    en: "Show my offers",
    ru: "Какие предложения у меня есть",
    nl: "Welke aanbiedingen heb ik?",
    de: "Zeig meine Angebote",
    pl: "Pokaż moje oferty",
    sv: "Visa mina erbjudanden",
    da: "Vis mine tilbud",
  },
  "need-workers": {
    lt: "Reikia darbuotojų",
    en: "We need workers next month",
    ru: "Нужны сварщики",
    nl: "Wij zoeken personeel",
    de: "Wir brauchen Mitarbeiter",
    pl: "Potrzebujemy pracowników na przyszły miesiąc",
    sv: "Vi behöver personal nästa månad",
    da: "Vi har brug for personale næste måned",
  },
  criteria: {
    lt: "Kokie kriterijai pas mane nurodyti?",
    en: "What are my search criteria?",
    ru: "Какие критерии у меня указаны",
    nl: "Wat zijn mijn zoekcriteria?",
    de: "Meine Suchkriterien",
    pl: "Jakie są moje kryteria wyszukiwania?",
    sv: "Vilka är mina sökkriterier?",
    da: "Hvad er mine søgekriterier?",
  },
  "next-action": {
    lt: "Ką dar turiu padaryti?",
    en: "What should I do next?",
    ru: "Что дальше?",
    nl: "Wat moet ik nog doen?",
    de: "Was soll ich als Nächstes tun?",
    pl: "Co powinienem zrobić dalej?",
    sv: "Vad ska jag göra härnäst?",
    da: "Hvad skal jeg gøre nu?",
  },
  resume: {
    lt: "Kur sustojau?",
    en: "Where did I stop?",
    ru: "На чём я остановился?",
    nl: "Waar was ik gebleven?",
    de: "Wo war ich stehengeblieben?",
    pl: "Gdzie skończyłem?",
    sv: "Var slutade jag?",
    da: "Hvor slap jeg?",
  },
  "skill-gap": {
    lt: "Kokių įgūdžių man trūksta?",
    en: "What skills am I missing?",
    ru: "Каких навыков мне не хватает?",
    nl: "Welke vaardigheden mis ik?",
    de: "Welche Fähigkeiten fehlen mir?",
    pl: "Jakich umiejętności mi brakuje?",
    sv: "Vilka färdigheter saknar jag?",
    da: "Hvilke færdigheder mangler jeg?",
  },
  "journal-recent": {
    lt: "Parodyk paskutinius žurnalo įrašus",
    en: "Show my latest journal entries",
    ru: "Покажи мой дневник",
    nl: "Toon mijn dagboek",
    de: "Zeig mein Tagebuch",
    pl: "Pokaż ostatnie wpisy w dzienniku",
    sv: "Visa mina senaste inlägg i arbetsjournalen",
    da: "Vis mine seneste indlæg i arbejdsdagbogen",
  },
  // Work intelligence by sentence (issue #1689, owner chat lines 2–7).
  "journal-skill": {
    lt: "Kiek programavau?",
    en: "Where did I use tiling?",
    ru: "Сколько я программировал?",
    nl: "Hoeveel heb ik geprogrammeerd?",
    de: "Wie viel habe ich programmiert?",
    pl: "Ile programowałem?",
    sv: "Hur mycket har jag programmerat?",
    da: "Hvor meget har jeg programmeret?",
  },
  "journal-skills-top": {
    lt: "Kokius įgūdžius naudoju daugiausia?",
    en: "Which skills do I use most?",
    ru: "Какие навыки я использую больше всего?",
    nl: "Welke vaardigheden gebruik ik het meest?",
    de: "Welche Fähigkeiten nutze ich am meisten?",
    pl: "Jakich umiejętności używam najczęściej?",
    sv: "Vilka färdigheter använder jag mest?",
    da: "Hvilke færdigheder bruger jeg mest?",
  },
  "journal-activities-top": {
    lt: "Kokia veikla užima daugiausia mano laiko šį mėnesį?",
    en: "Which activity takes most of my time this month?",
    ru: "Какая деятельность занимает больше всего времени?",
    nl: "Welke activiteit kost de meeste tijd?",
    de: "Welche Tätigkeit nimmt die meiste Zeit?",
    pl: "Która czynność zajmuje najwięcej mojego czasu?",
    sv: "Vilken aktivitet tar mest av min tid den här månaden?",
    da: "Hvilken aktivitet tager mest af min tid denne måned?",
  },
  "journal-confirmed": {
    lt: "Kas patvirtinta?",
    en: "What is confirmed?",
    ru: "Что подтверждено?",
    nl: "Wat is bevestigd?",
    de: "Was ist bestätigt?",
    pl: "Co jest potwierdzone?",
    sv: "Vad är bekräftat?",
    da: "Hvad er bekræftet?",
  },
  "journal-growth": {
    lt: "Kur yra didžiausias augimo potencialas?",
    en: "Where could I grow?",
    ru: "Где мой потенциал роста?",
    nl: "Waar kan ik groeien?",
    de: "Wo kann ich wachsen?",
    pl: "Gdzie mam największy potencjał rozwoju?",
    sv: "Var kan jag växa?",
    da: "Hvor kan jeg udvikle mig?",
  },
  figures: {
    lt: "Paruošk ataskaitą",
    en: "Show my approved hours",
    ru: "Подготовь отчёт",
    nl: "Toon mijn bevestigde uren",
    de: "Zeig meine bestätigten Stunden",
    pl: "Przygotuj raport",
    sv: "Visa mina godkända timmar",
    da: "Vis mine godkendte timer",
  },
  "open-project": {
    lt: "Atidaryk šį projektą",
    en: "Open this project",
    ru: "Открой этот проект",
    nl: "Open dit project",
    de: "Öffne dieses Projekt",
    pl: "Otwórz ten projekt",
    sv: "Öppna det här projektet",
    da: "Åbn dette projekt",
  },
  projects: {
    lt: "Mano projektai",
    en: "Show my projects",
    ru: "Покажи мои проекты",
    nl: "Mijn projecten",
    de: "Meine Projekte",
    pl: "Moje projekty",
    sv: "Mina projekt",
    da: "Mine projekter",
  },
  candidates: {
    lt: "Parodyk kandidatus",
    en: "Show my candidates",
    ru: "Покажи кандидатов",
    nl: "Toon de kandidaten",
    de: "Zeig die Kandidaten",
    pl: "Pokaż kandydatów",
    sv: "Visa kandidaterna",
    da: "Vis kandidaterne",
  },
  "find-workers": {
    lt: "Surask darbuotojų",
    en: "Find workers",
    ru: "Найди работников",
    nl: "Vind geschikte mensen",
    de: "Finde passende Leute",
    pl: "Znajdź pracowników",
    sv: "Hitta lämpliga medarbetare",
    da: "Find egnede medarbejdere",
  },
  "need-service": {
    lt: "Reikia, kad kas nors sutaisytų stogą",
    en: "Need someone to repair the roof",
    ru: "Нужен кто-нибудь, чтобы починить кран",
    nl: "Iemand nodig om het dak te repareren",
    de: "Jemand, der das Dach repariert",
    pl: "Potrzebuję kogoś do naprawy dachu",
    sv: "Behöver någon som kan laga taket",
    da: "Har brug for nogen, der kan reparere taget",
  },
  "open-conversation": {
    lt: "Atidaryk pokalbį su Jonu",
    en: "Open a conversation with Jonas",
    ru: "Открой чат с Йонасом",
    nl: "Open een gesprek met Jonas",
    de: "Öffne ein Gespräch mit Jonas",
    pl: "Napisz do Jonasa",
    sv: "Öppna en konversation med Jonas",
    da: "Åbn en samtale med Jonas",
  },
  "new-jobs": {
    lt: "Kokių naujų darbų man atsirado?",
    en: "Any new jobs for me?",
    ru: "Какие новые вакансии появились?",
    nl: "Welke nieuwe vacatures zijn er?",
    de: "Gibt es neue Jobs für mich?",
    pl: "Jakie nowe oferty pracy się pojawiły?",
    sv: "Finns det några nya jobb för mig?",
    da: "Er der nye job til mig?",
  },
  "product-help": {
    lt: "Kaip pridėti žmogų?",
    en: "How do I add a person?",
    ru: "Как добавить человека?",
    nl: "Hoe voeg ik een persoon toe?",
    de: "Wie füge ich eine Person hinzu?",
    pl: "Jak dodać osobę?",
    sv: "Hur lägger jag till en person?",
    da: "Hvordan tilføjer jeg en person?",
  },
  "find-partners": {
    lt: "Noriu rasti partnerių savo verslui",
    en: "I want to find business partners",
    ru: "Хочу найти партнёров для бизнеса",
    nl: "Ik wil zakelijke partners vinden",
    de: "Ich möchte Geschäftspartner finden",
    pl: "Chcę znaleźć partnerów biznesowych",
    sv: "Jag vill hitta affärspartner",
    da: "Jeg vil finde forretningspartnere",
  },
  "find-housing": {
    lt: "Būstas brigadai",
    en: "I need a room in Oslo",
    ru: "Ищем жильё для 5 рабочих",
    nl: "Ik zoek een kamer in Rotterdam",
    de: "Unterkunft für 5 Arbeiter gesucht",
    pl: "Szukamy zakwaterowania dla pracowników",
    sv: "Vi söker boende för våra anställda",
    da: "Vi søger bolig til vores medarbejdere",
  },
  context: {
    lt: "Ką tu apie mane žinai?",
    en: "What do you know about me?",
    ru: "Что ты знаешь обо мне?",
    nl: "Wat weet je over mij?",
    de: "Was weißt du über mich?",
    pl: "Co o mnie wiesz?",
    sv: "Vad vet du om mig?",
    da: "Hvad ved du om mig?",
  },
  capabilities: {
    lt: "Ką galiu padaryti šioje paskyroje?",
    en: "What can I do in this account?",
    ru: "Что я могу сделать в этом аккаунте?",
    nl: "Wat kan ik hier doen?",
    de: "Was kann ich hier machen?",
    pl: "Co mogę tutaj zrobić?",
    sv: "Vad kan jag göra här?",
    da: "Hvad kan jeg gøre her?",
  },
  "switch-context": {
    lt: "Perjunk į įmonę",
    en: "Switch to my company",
    ru: "Переключи меня на компанию",
    nl: "Schakel over naar mijn bedrijf",
    de: "Wechsle zu meiner Firma",
    pl: "Przełącz na moją firmę",
    sv: "Byt till mitt företag",
    da: "Skift til mit firma",
  },
  opportunities: {
    lt: "Kokias galimybes man gali pasiūlyti?",
    en: "What opportunities do I have?",
    ru: "Какие возможности у меня есть?",
    nl: "Welke mogelijkheden heb ik?",
    de: "Welche Möglichkeiten habe ich?",
    pl: "Jakie mam możliwości?",
    sv: "Vilka möjligheter har jag?",
    da: "Hvilke muligheder har jeg?",
  },
  "interest-inbox": {
    lt: "Kas susidomėjo mano poreikiu?",
    en: "Who showed interest in my demand?",
    ru: "Кто заинтересовался?",
    nl: "Wie heeft interesse in mijn aanvraag?",
    de: "Wer hat Interesse gezeigt?",
    pl: "Kto jest zainteresowany moim zapotrzebowaniem?",
    sv: "Vem har visat intresse för mitt behov?",
    da: "Hvem har vist interesse for mit behov?",
  },
  "admin-approvals": {
    lt: "Ką turiu patvirtinti?",
    en: "What do I need to approve?",
    ru: "Что мне нужно утвердить?",
    nl: "Wat wacht op mijn goedkeuring?",
    de: "Was muss ich genehmigen?",
    pl: "Co muszę zatwierdzić?",
    sv: "Vad behöver jag godkänna?",
    da: "Hvad skal jeg godkende?",
  },
  "admin-requests": {
    lt: "Noriu pateikti atostogų prašymą",
    en: "Leave request",
    ru: "Хочу подать заявление на отпуск",
    nl: "Ik wil verlof aanvragen",
    de: "Ich möchte Urlaub beantragen",
    pl: "Chcę złożyć wniosek urlopowy",
    sv: "Jag vill ansöka om semester",
    da: "Jeg vil søge om ferie",
  },
  timesheets: {
    lt: "Parodyk mano tabelį",
    en: "Open my timesheet",
    ru: "Покажи мой табель",
    nl: "Open mijn urenstaat",
    de: "Zeig meinen Stundenzettel",
    pl: "Otwórz moją ewidencję czasu pracy",
    sv: "Öppna min tidrapport",
    da: "Åbn min timeseddel",
  },
  "hours-report-schedule": {
    lt: "Kiekvieną penktadienį siųsk mano valandų ataskaitą",
    en: "Every Friday send my hours report",
    ru: "Каждую пятницу отправляй мой отчёт о работе",
    nl: "Stuur elke vrijdag mijn urenstaat",
    de: "Schicke jeden Freitag meinen Stundenzettel",
    pl: "Co piątek wysyłaj moją ewidencję czasu pracy",
    sv: "Skicka min tidrapport varje fredag",
    da: "Send min timeseddel hver fredag",
  },
  "hours-import": {
    lt: "Įkelk tabelį",
    en: "Import a timesheet",
    ru: "Загрузи табель",
    nl: "Urenstaat importeren",
    de: "Stundenzettel importieren",
    pl: "Zaimportuj ewidencję czasu pracy",
    sv: "Importera en tidrapport",
    da: "Importer en timeseddel",
  },
  "work-hours": {
    lt: "Atidaryk darbo valandas",
    en: "Open work hours",
    ru: "Открой рабочие часы",
    nl: "Open de werkuren",
    de: "Öffne die Arbeitsstunden",
    pl: "Otwórz godziny pracy",
    sv: "Öppna arbetstimmarna",
    da: "Åbn arbejdstimerne",
  },
  absences: {
    lt: "Kiek atostogų dienų man liko?",
    en: "How many holiday days do I have left?",
    ru: "Сколько дней отпуска у меня осталось?",
    nl: "Hoeveel verlofdagen heb ik nog?",
    de: "Wie viele Urlaubstage habe ich noch?",
    pl: "Ile dni urlopu mi zostało?",
    sv: "Hur många semesterdagar har jag kvar?",
    da: "Hvor mange feriedage har jeg tilbage?",
  },
  documents: {
    lt: "Parodyk mano dokumentus",
    en: "Show my documents",
    ru: "Покажи мои документы",
    nl: "Toon mijn documenten",
    de: "Zeig meine Dokumente",
    pl: "Pokaż moje dokumenty",
    sv: "Visa mina dokument",
    da: "Vis mine dokumenter",
  },
  "market-map": {
    lt: "Parodyk rinkos žemėlapį",
    en: "Show me the market map",
    ru: "Покажи карту рынка труда",
    nl: "Toon de arbeidsmarktkaart",
    de: "Öffne die Arbeitsmarktkarte",
    pl: "Pokaż mapę rynku pracy",
    sv: "Visa arbetsmarknadskartan",
    da: "Vis arbejdsmarkedskortet",
  },
  activity: {
    lt: "Parodyk pranešimus",
    en: "Show my notifications",
    ru: "Покажи уведомления",
    nl: "Toon mijn meldingen",
    de: "Zeig meine Benachrichtigungen",
    pl: "Pokaż powiadomienia",
    sv: "Visa mina aviseringar",
    da: "Vis mine notifikationer",
  },
  "my-team": {
    lt: "Parodyk mano komandą",
    en: "Show my team",
    ru: "Покажи мою команду",
    nl: "Toon mijn team",
    de: "Zeig mein Team",
    pl: "Pokaż mój zespół",
    sv: "Visa mitt team",
    da: "Vis mit team",
  },
  "messages-view": {
    lt: "Parodyk žinutes",
    en: "Show my messages",
    ru: "Покажи мои сообщения",
    nl: "Toon mijn berichten",
    de: "Zeig meine Nachrichten",
    pl: "Pokaż moje wiadomości",
    sv: "Visa mina meddelanden",
    da: "Vis mine beskeder",
  },
  invitations: {
    lt: "Mano kvietimai",
    en: "Show my invitations",
    ru: "Мои приглашения",
    nl: "Mijn uitnodigingen",
    de: "Meine Einladungen",
    pl: "Moje zaproszenia",
    sv: "Mina inbjudningar",
    da: "Mine invitationer",
  },
  "player-card": {
    lt: "Parodyk mano kortelę",
    en: "Show my card",
    ru: "Покажи мою карточку",
    nl: "Toon mijn kaart",
    de: "Zeig meine Karte",
    pl: "Pokaż moją kartę",
    sv: "Visa mitt kort",
    da: "Vis mit kort",
  },
  experiences: {
    lt: "Patirtys apie mane",
    en: "I want to leave an experience",
    ru: "Оставить отзыв о взаимодействии",
    nl: "Ik wil een ervaring achterlaten",
    de: "Eine Erfahrung hinterlassen",
    pl: "Chcę zostawić opinię o współpracy",
    sv: "Jag vill lämna ett omdöme om samarbetet",
    da: "Jeg vil give en anmeldelse af samarbejdet",
  },
  engagements: {
    lt: "Su kuo aš dirbu?",
    en: "Who do I work with?",
    ru: "Рабочие отношения",
    nl: "Met wie werk ik?",
    de: "Mit wem arbeite ich?",
    pl: "Z kim pracuję?",
    sv: "Vem arbetar jag med?",
    da: "Hvem arbejder jeg sammen med?",
  },
  "company-overview": {
    lt: "Kas vyksta mano įmonėje?",
    en: "What is happening in my company?",
    ru: "Что происходит в моей компании?",
    nl: "Wat gebeurt er in mijn bedrijf?",
    de: "Was passiert in meiner Firma?",
    pl: "Co się dzieje w mojej firmie?",
    sv: "Vad händer i mitt företag?",
    da: "Hvad sker der i mit firma?",
  },
  "create-organization": {
    lt: "Sukurk įmonės profilį",
    en: "Create a company",
    ru: "Создать компанию",
    nl: "Bedrijf aanmaken",
    de: "Firma anlegen",
    pl: "Załóż firmę",
    sv: "Skapa ett företag",
    da: "Opret et firma",
  },
  "rename-organization": {
    lt: "Pervadink šią agentūrą į Nonstop Group UAB.",
    en: "Rename my company to Nonstop Group UAB",
    ru: "Переименуй агентство в Nonstop Group UAB",
    nl: "Hernoem mijn bedrijf naar Nonstop Group",
    de: "Benenne meine Firma in Nonstop Group um",
    pl: "Zmień nazwę firmy na Nonstop Group",
    sv: "Byt namn på mitt företag till Nonstop Group",
    da: "Skift navn på mit firma til Nonstop Group",
  },
  commercial: {
    lt: "Parodyk mano sutartis",
    en: "Show my contracts",
    ru: "Покажи мои договоры",
    nl: "Toon mijn contracten",
    de: "Zeig meine Verträge",
    pl: "Pokaż moje umowy",
    sv: "Visa mina avtal",
    da: "Vis mine kontrakter",
  },
  "billing-plan": {
    lt: "Kokia mano prenumerata?",
    en: "What subscription do I have?",
    ru: "Какая у меня подписка?",
    nl: "Wat is mijn abonnement?",
    de: "Welches Abonnement habe ich?",
    pl: "Jaka jest moja subskrypcja?",
    sv: "Vilket abonnemang har jag?",
    da: "Hvilket abonnement har jeg?",
  },
  lmc: {
    lt: "Kiek turiu LMC?",
    en: "How much LMC do I have?",
    ru: "Сколько у меня LMC?",
    nl: "Hoeveel LMC heb ik?",
    de: "Wie viel LMC habe ich?",
    pl: "Ile mam LMC?",
    sv: "Hur mycket LMC har jag?",
    da: "Hvor meget LMC har jeg?",
  },
  "offer-value": {
    lt: "Turiu 30 kg agurkų ir noriu parduoti",
    en: "I want to sell 500 wooden pallets",
    ru: "Продам огурцы",
    nl: "Ik wil 30 kg komkommers verkopen",
    de: "Ich möchte 500 Paletten verkaufen",
    pl: "Chcę sprzedać 500 drewnianych palet",
    sv: "Jag vill sälja 500 träpallar",
    da: "Jeg vil sælge 500 træpaller",
  },
  // Window 6 (2026-09-06): the person names their profession — measured on
  // production, "esu programuotojas" answered nothing at all.
  "profession-statement": {
    lt: "Esu buhalteris",
    en: "I am an accountant",
    ru: "Я инженер",
    nl: "Ik ben boekhouder",
    de: "Ich bin Buchhalter",
    pl: "Jestem księgowym",
    sv: "Jag är redovisningsekonom",
    da: "Jeg er bogholder",
  },
  // Window 6 follow-up: the person states from WHEN they can work — measured
  // on production, "galiu dirbti nuo spalio 1 d." was a search with no criteria.
  availability: {
    lt: "Galiu dirbti nuo spalio 1 d.",
    en: "I am available from October",
    ru: "Могу работать с 1 октября",
    nl: "Ik kan vanaf oktober werken",
    de: "Ich kann ab Oktober arbeiten",
    pl: "Mogę pracować od października",
    sv: "Jag kan jobba från oktober",
    da: "Jeg kan arbejde fra oktober",
  },
  "current-work": {
    lt: "Kur dabar dirbu?",
    en: "Where do I work now?",
    ru: "Где я сейчас работаю?",
    nl: "Waar werk ik?",
    de: "Wo arbeite ich?",
    pl: "Gdzie teraz pracuję?",
    sv: "Var jobbar jag nu?",
    da: "Hvor arbejder jeg nu?",
  },
  "correct-work": {
    lt: "Ne 5, o 6 valandas",
    en: "Not 5 but 6 hours",
    ru: "Не 5, а 6 часов",
    nl: "Niet 5 maar 6 uur",
    de: "Nicht 5, sondern 6 Stunden",
    pl: "Nie 5, a 6 godzin",
    sv: "Inte 5 utan 6 timmar",
    da: "Ikke 5, men 6 timer",
  },
  "open-tasks": {
    lt: "Kokios užduotys dar atviros?",
    en: "Which tasks are open?",
    ru: "Какие задачи открыты?",
    nl: "Welke taken staan open?",
    de: "Welche Aufgaben sind offen?",
    pl: "Jakie zadania są otwarte?",
    sv: "Vilka uppgifter är öppna?",
    da: "Hvilke opgaver er åbne?",
  },
  "saved-opportunities": {
    lt: "Parodyk išsaugotus darbus",
    en: "Show my saved jobs",
    ru: "Покажи сохранённые вакансии",
    nl: "Mijn opgeslagen vacatures",
    de: "Meine gespeicherten Jobs",
    pl: "Pokaż zapisane oferty",
    sv: "Visa mina sparade jobb",
    da: "Vis mine gemte job",
  },
  "skill-statement": {
    lt: "Išmokau skaityti techninius brėžinius",
    en: "I learned to read blueprints",
    ru: "Я научился читать чертежи",
    nl: "Ik heb tegelwerk geleerd",
    de: "Ich habe Fliesenlegen gelernt",
    pl: "Nauczyłem się czytać rysunki",
    sv: "Jag har lärt mig läsa ritningar",
    da: "Jeg har lært at læse tegninger",
  },
  "language-statement": {
    lt: "Kalbu angliškai ir rusiškai",
    en: "I speak English and German",
    ru: "Я говорю по-английски",
    nl: "Ik spreek Engels",
    de: "Ich spreche Englisch",
    pl: "Mówię po angielsku",
    sv: "Jag talar engelska och tyska",
    da: "Jeg taler engelsk og tysk",
  },
  "pay-statement": {
    lt: "Mano atlyginimo lūkestis nuo 2500 iki 3500 eurų",
    en: "My salary expectation is 2500 to 3500 EUR",
    ru: "Моя зарплата от 2500 до 3500 евро",
    nl: "Mijn salaris minimaal 2500 euro",
    de: "Mein Gehalt mindestens 2500 Euro",
    pl: "Moje wynagrodzenie od 2500 do 3500 euro",
    sv: "Min löneförväntan är 30000 till 35000 kr",
    da: "Min lønforventning er 30000 til 35000 kr",
  },
  // ── AGENCY (real recruiter pilot, 2026-09-04) — the first row is the exact
  //    sentence the first real recruiter typed and the product did not
  //    understand. ────────────────────────────────────────────────────────────
  "invite-client": {
    lt: "Noriu pakviesti klientą",
    en: "Invite a client",
    ru: "Пригласить клиента",
    nl: "Klant uitnodigen",
    de: "Kunden einladen",
    pl: "Zaproś klienta",
    sv: "Bjud in en kund",
    da: "Inviter en kunde",
  },
  "invite-candidate": {
    lt: "Pakviesk darbuotoją į komandą",
    en: "Invite a worker to my roster",
    ru: "Пригласить работника",
    nl: "Medewerker uitnodigen",
    de: "Mitarbeiter einladen",
    pl: "Zaproś pracownika do zespołu",
    sv: "Bjud in en medarbetare till teamet",
    da: "Inviter en medarbejder til teamet",
  },
  "client-demand": {
    lt: "Parodyk kliento poreikį",
    en: "Show me the client requests",
    ru: "Запрос клиента",
    nl: "Aanvraag van de klant",
    de: "Kundenanfrage anzeigen",
    pl: "Pokaż zapotrzebowanie klienta",
    sv: "Visa kundens förfrågningar",
    da: "Vis kundens forespørgsler",
  },
  "propose-candidate": {
    lt: "Pasiūlyk kandidatą",
    en: "Propose a candidate",
    ru: "Предложить кандидата",
    nl: "Kandidaat voorstellen",
    de: "Kandidaten vorschlagen",
    pl: "Zaproponuj kandydata",
    sv: "Föreslå en kandidat",
    da: "Foreslå en kandidat",
  },
  "proposal-status": {
    lt: "Pasiūlymų būsena",
    en: "Proposal status",
    ru: "Статус предложений",
    nl: "Status van mijn voorstellen",
    de: "Stand der Vorschläge",
    pl: "Status moich propozycji",
    sv: "Status för mina förslag",
    da: "Status på mine forslag",
  },
  // ── STUDENT / INSTITUTION (route-class) ──────────────────────────────────
  "learning-compass": {
    lt: "Parodyk mano mokymosi kompasą",
    en: "Show my learning compass",
    ru: "Покажи мой учебный компас",
    nl: "Toon mijn leerkompas",
    de: "Zeig meinen Lernkompass",
    pl: "Pokaż mój kompas edukacyjny",
    sv: "Visa min lärkompass",
    da: "Vis mit læringskompas",
  },
  "invite-student": {
    lt: "Pakviesk studentą",
    en: "Invite a learner",
    ru: "Пригласить студента",
    nl: "Leerling uitnodigen",
    de: "Schüler einladen",
    pl: "Zaproś studenta",
    sv: "Bjud in en student",
    da: "Inviter en studerende",
  },
  programmes: {
    lt: "Sukurk programą",
    en: "Create a cohort",
    ru: "Создать программу",
    nl: "Nieuwe opleiding aanmaken",
    de: "Programm anlegen",
    pl: "Utwórz program",
    sv: "Skapa ett utbildningsprogram",
    da: "Opret et uddannelsesprogram",
  },
  "create-project": {
    lt: "Sukurk projektą Roterdame",
    en: "Create a new project in Rotterdam",
    ru: "Создай проект в Роттердаме",
    nl: "Nieuw project aanmaken",
    de: "Neues Projekt anlegen",
    pl: "Utwórz projekt w Rotterdamie",
    sv: "Skapa ett nytt projekt i Göteborg",
    da: "Opret et nyt projekt i Aarhus",
  },
  // SUPPLY (owner window 7 §4) — the speaker HAS people and offers them.
  // Each sentence carries both halves the rule requires: a count or a word
  // for people, and the market-facing clause that makes it an offer.
  "offer-capacity": {
    lt: "Turime 20 suvirintojų ir ieškome jiems darbo Nyderlanduose.",
    en: "We have 30 welders and we are looking for work for them.",
    ru: "Мы имеем 20 сварщиков и ищем для них работу.",
    nl: "Wij hebben 20 lassers beschikbaar.",
    de: "Wir haben 20 Schweisser verfuegbar.",
    pl: "Mamy 20 spawaczy i szukamy dla nich pracy.",
    sv: "Vi har 20 svetsare tillgängliga.",
    da: "Vi har 20 ledige svejsere.",
  },
  "offer-team": {
    lt: "Noriu pasiūlyti savo komandą",
    en: "I want to offer my team",
    ru: "Хочу предложить свою команду",
    nl: "Ik wil mijn team aanbieden",
    de: "Ich möchte unser Team anbieten",
    pl: "Chcę zaoferować swój zespół",
    sv: "Jag vill erbjuda mitt team",
    da: "Jeg vil tilbyde mit team",
  },
  "agency-invites": {
    lt: "Agentūra mane pakvietė bendradarbiauti",
    en: "An agency invited us to connect",
    ru: "Агентство пригласило нас к сотрудничеству",
    nl: "Een bureau heeft ons uitgenodigd",
    de: "Eine Agentur hat uns eingeladen",
    pl: "Agencja zaprosiła nas do współpracy",
    sv: "Ett bemanningsföretag har bjudit in oss",
    da: "Et vikarbureau har inviteret os",
  },
  "propose-booking": {
    lt: "Noriu pasiūlyti darbą kandidatui",
    en: "I want to offer the job to a worker",
    ru: "Хочу предложить работу кандидату",
    nl: "Ik wil werk aanbieden aan een kandidaat",
    de: "Ich möchte einem Kandidaten Arbeit anbieten",
    pl: "Chcę zaproponować pracę kandydatowi",
    sv: "Jag vill erbjuda jobbet till en kandidat",
    da: "Jeg vil tilbyde jobbet til en kandidat",
  },
  "agency-offers": {
    lt: "Kokius kandidatus pasiūlė agentūra?",
    en: "Which candidates did the agency offer?",
    ru: "Каких кандидатов предложило агентство?",
    nl: "Welke kandidaten heeft het bureau aangeboden?",
    de: "Welche Kandidaten hat die Agentur vorgeschlagen?",
    pl: "Jakich kandydatów zaproponowała agencja?",
    sv: "Vilka kandidater har bemanningsföretaget föreslagit?",
    da: "Hvilke kandidater har vikarbureauet foreslået?",
  },
  "add-document": {
    lt: "Turiu naują A1 pažymą iki 2027-03-31",
    en: "I have a new VCA certificate",
    ru: "Получил новое разрешение на работу",
    nl: "Ik heb een nieuwe vergunning",
    de: "Ich habe einen neuen Ausweis",
    pl: "Mam nowe zaświadczenie A1",
    sv: "Jag har ett nytt certifikat",
    da: "Jeg har et nyt certifikat",
  },
  "cv-export": {
    lt: "Atsisiųsk mano CV",
    en: "Download my CV",
    ru: "Скачай моё резюме",
    nl: "Download mijn cv",
    de: "Meinen Lebenslauf herunterladen",
    pl: "Pobierz moje CV",
    sv: "Ladda ner mitt CV",
    da: "Download mit CV",
  },
  "cv-view": {
    lt: "Noriu pamatyti savo CV",
    en: "I want to see my CV",
    ru: "Хочу посмотреть своё резюме",
    nl: "Ik wil mijn cv bekijken",
    de: "Ich möchte meinen Lebenslauf ansehen",
    pl: "Chcę zobaczyć swoje CV",
    sv: "Jag vill se mitt CV",
    da: "Jeg vil se mit CV",
  },
  "cv-choose": {
    lt: "Mano CV",
    en: "My CV",
    ru: "Моё резюме",
    nl: "Mijn cv",
    de: "Mein Lebenslauf",
    pl: "Moje CV",
    sv: "Mitt CV",
    da: "Mit CV",
  },
  // THE PHOTO SHOWN BACK (issue #1689, defect G) — the production sentence
  // that used to reach `cv-view`, and its parity forms.
  "evidence-photos": {
    lt: "Parodyk įkeltą nuotrauką ar tikrai išsisaugojo",
    en: "Show the photo I just uploaded",
    ru: "Покажи загруженное фото",
    nl: "Laat de foto zien",
    de: "Zeig das Foto",
    pl: "Pokaż wgrane zdjęcie",
    sv: "Visa fotot jag laddade upp",
    da: "Vis billedet, jeg uploadede",
  },
  "what-changed": {
    lt: "Kas pasikeitė nuo vakar?",
    en: "What changed since yesterday?",
    ru: "Что изменилось со вчера?",
    nl: "Wat is er veranderd sinds gisteren?",
    de: "Was hat sich seit gestern geändert?",
    pl: "Co się zmieniło od wczoraj?",
    sv: "Vad har ändrats sedan i går?",
    da: "Hvad er ændret siden i går?",
  },
  "add-task": {
    lt: "Pridėk užduotį projektui: sumontuoti pastolius",
    en: "Add a task to the project: erect the scaffold",
    ru: "Добавь задачу в проект: собрать леса",
    nl: "Nieuwe taak voor het project: steiger opbouwen",
    de: "Neue Aufgabe für das Projekt: Gerüst aufbauen",
    pl: "Dodaj zadanie do projektu: zmontować rusztowanie",
    sv: "Lägg till en uppgift i projektet: montera ställningen",
    da: "Tilføj en opgave til projektet: montere stilladset",
  },
  "who-available": {
    lt: "Kas laisvas šią savaitę?",
    en: "Who is available this week?",
    ru: "Кто свободен на этой неделе?",
    nl: "Wie is deze week beschikbaar?",
    de: "Wer ist diese Woche frei?",
    pl: "Kto jest dostępny w tym tygodniu?",
    sv: "Vem är ledig den här veckan?",
    da: "Hvem er ledig i denne uge?",
  },
  "stage-status": {
    lt: "Etapas pamatai baigtas",
    en: "Stage foundations is done",
    ru: "Этап фундамент завершён",
    nl: "Fase fundering afgerond",
    de: "Phase Rohbau fertig",
    pl: "Etap fundamenty zakończony",
    sv: "Etappen grundläggning är klar",
    da: "Etapen fundament er færdig",
  },
  "move-worker": {
    lt: "Perkelk Joną į projektą Vilnius",
    en: "Move John to project Riga",
    ru: "Переведи Ивана на проект Рига",
    nl: "Verplaats Jan naar project Utrecht",
    de: "Versetze Jan in das Projekt Berlin",
    pl: "Przenieś Jana do projektu Warszawa",
    sv: "Flytta Johan till projekt Malmö",
    da: "Flyt Johan til projekt Aarhus",
  },
  "task-status": {
    lt: "Užduotis sumontuoti pastolius atlikta",
    en: "Task install scaffolding is done",
    ru: "Задача смонтировать леса выполнена",
    nl: "Taak steiger opbouwen is klaar",
    de: "Aufgabe Gerüst aufbauen erledigt",
    pl: "Zadanie zmontować rusztowanie wykonane",
    sv: "Uppgiften montera ställningen är klar",
    da: "Opgaven montere stilladset er færdig",
  },
  "project-risk": {
    lt: "Kuris projektas rizikoje?",
    en: "Which project is at risk?",
    ru: "Какой проект под угрозой?",
    nl: "Welk project loopt risico?",
    de: "Welches Projekt ist gefährdet?",
    pl: "Który projekt jest zagrożony?",
    sv: "Vilket projekt är i riskzonen?",
    da: "Hvilket projekt er i risiko?",
  },
  "project-readiness": {
    lt: "Kas trūksta projektui Vilnius?",
    en: "What is missing for the project?",
    ru: "Чего не хватает проекту?",
    nl: "Is het team klaar?",
    de: "Was fehlt dem Projekt?",
    pl: "Czego brakuje projektowi?",
    sv: "Vad saknas för projektet?",
    da: "Hvad mangler der til projektet?",
  },
  "confirm-work": {
    lt: "Patvirtink Jono darbą",
    en: "Confirm John's work",
    ru: "Подтверди работу Ивана",
    nl: "Bevestig het werk van Jan",
    de: "Bestätige Jans Arbeit",
    pl: "Potwierdź pracę Jana",
    sv: "Bekräfta Johans arbete",
    da: "Bekræft Johans arbejde",
  },
  "who-verifies-work": {
    lt: "Kam pateikti atliktą darbą?",
    en: "Who can confirm my work?",
    ru: "Кто может подтвердить мою работу?",
    nl: "Wie kan mijn werk bevestigen?",
    de: "Wer kann meine Arbeit bestätigen?",
    pl: "Kto może potwierdzić moją pracę?",
    sv: "Vem kan bekräfta mitt arbete?",
    da: "Hvem kan bekræfte mit arbejde?",
  },
  "employer-visibility": {
    lt: "Kas mato mano profilį?",
    en: "Make me visible to employers",
    ru: "Кто видит мой профиль?",
    nl: "Wie ziet mijn profiel?",
    de: "Wer sieht mein Profil?",
    pl: "Kto widzi mój profil?",
    sv: "Vem ser min profil?",
    da: "Hvem ser min profil?",
  },
  // A reviewed capability door (owner order 2026-12-19): a change asked for
  // by name, prepared by the action's own draft and confirmed on the card.
  "capability-door": {
    lt: "Atšauk mano atostogas",
    en: "Withdraw our offer",
    ru: "Приостанови проект Альфа",
    nl: "Heropen de behoefte aan lassers",
    de: "Schließe den Bedarf an Schweißern",
    pl: "Wycofaj naszą ofertę",
    sv: "Jag vill avboka min semester",
    da: "Jeg vil aflyse min ferie",
  },
};

/**
 * §9 CHAT-FIRST COVERAGE — the ambiguity proofs.
 *
 * Six route-class intents were added over vocabulary that six EXISTING rules
 * already read (the timesheet noun, the hour noun, the leave stems, the card
 * noun, the German Nachrichten substring). Adding coverage must never cost
 * coverage, so every sentence the older rule owns is asserted here to still
 * reach it. These are the tests that would fail first if a future widening
 * quietly stole a working intent.
 */
describe("§9 coverage never steals a sentence an existing intent already owned", () => {
  it("the timesheet AREA still wins without an import verb", () => {
    expect(classifyIntent("Parodyk mano tabelį").intent).toBe("timesheets");
    expect(classifyIntent("Open my timesheet").intent).toBe("timesheets");
    expect(classifyIntent("Покажи мой табель").intent).toBe("timesheets");
    expect(classifyIntent("Open mijn urenstaat").intent).toBe("timesheets");
    expect(classifyIntent("Zeig meinen Stundenzettel").intent).toBe("timesheets");
    // …and the SAME noun with an import verb is the import surface.
    expect(classifyIntent("Įkelk tabelį").intent).toBe("hours-import");
    expect(classifyIntent("Stundenzettel importieren").intent).toBe("hours-import");
    expect(classifyIntent("Urenstaat importeren").intent).toBe("hours-import");
  });

  it("a QUESTION about hours is still a journal read, not the hours screen", () => {
    expect(classifyIntent("Kiek valandų dirbau šiandien?").intent).toBe("journal-recent");
    expect(classifyIntent("How many hours did I work?").intent).toBe("journal-recent");
    // …and confirmed-hours phrasing is still the figures workflow.
    expect(classifyIntent("Show my approved hours").intent).toBe("figures");
    expect(classifyIntent("Zeig meine bestätigten Stunden").intent).toBe("figures");
    // …and recording work is still the work log.
    expect(classifyIntent("Šiandien dirbau nuo 8 iki 17").intent).toBe("log-work");
    expect(classifyIntent("Uren invoeren").intent).toBe("log-work");
  });

  it("FILING a leave request still opens the requests area, not the balance", () => {
    expect(classifyIntent("Noriu pateikti atostogų prašymą").intent).toBe("admin-requests");
    expect(classifyIntent("Leave request").intent).toBe("admin-requests");
    expect(classifyIntent("Хочу подать заявление на отпуск").intent).toBe("admin-requests");
    expect(classifyIntent("Ik wil verlof aanvragen").intent).toBe("admin-requests");
    expect(classifyIntent("Ich möchte Urlaub beantragen").intent).toBe("admin-requests");
  });

  it("a bare CARD is still the player card — only the market compound is the map", () => {
    expect(classifyIntent("Zeig meine Karte").intent).toBe("player-card");
    expect(classifyIntent("Toon mijn kaart").intent).toBe("player-card");
    expect(classifyIntent("Покажи мою карточку").intent).toBe("player-card");
    expect(classifyIntent("Show my card").intent).toBe("player-card");
  });

  it("de: Nachrichten is still the message thread, Benachrichtigungen is the activity centre", () => {
    // The measured trap: "Benachrichtigungen" CONTAINS "Nachrichten".
    expect(classifyIntent("Zeig meine Nachrichten").intent).toBe("messages-view");
    expect(classifyIntent("Zeig meine Benachrichtigungen").intent).toBe("activity");
    expect(classifyIntent("Toon mijn berichten").intent).toBe("messages-view");
    expect(classifyIntent("Toon mijn meldingen").intent).toBe("activity");
  });

  it("a 'what is new' question that NAMES its subject still reaches that subject", () => {
    expect(classifyIntent("Kas naujo mano įmonėje?").intent).toBe("company-overview");
    expect(classifyIntent("Kas vyksta mano objekte?").intent).toBe("open-project");
    // Only the unqualified form is the activity centre.
    expect(classifyIntent("Kas naujo?").intent).toBe("activity");
  });
});

/**
 * Prod walk D1 (2026-09-05, `169df06f`): two ordinary company sentences were
 * over-matched by bare weight-1 / weight-4 stems before the Gemini proposer
 * could run (the chat gate is score-blind — any non-unknown intent
 * dispatches). The fix widens the SPECIFIC rules so they outscore the bare
 * stems; the bare stems themselves are untouched, and the four boundary
 * sentences that motivated them keep their intents.
 */
describe("prod walk D1 — a company question outscores the bare site / worker stems", () => {
  it("\"kuriems mano objektams gresia problemos\" is project risk, not a work-log entry", () => {
    const m = classifyIntent("Norėčiau sužinoti, kuriems mano objektams gresia problemos");
    expect(m.intent).toBe("project-risk");
    // Was: log-work 1 (bare "objekt" site stem), project-risk 0.
    expect(m.score).toBe(11);
  });

  it("\"kurie darbuotojai nebus užimti per artimiausias dienas\" is availability, not demand intake", () => {
    const m = classifyIntent("Sužinok, kurie darbuotojai nebus užimti per artimiausias dienas");
    expect(m.intent).toBe("who-available");
    // Was: need-workers 4 (bare "darbuotoj" stem), who-available 0.
    expect(m.score).toBe(9);
  });

  it("the boundary sentences keep their intents", () => {
    // The bare site stem still tips a recorded day to the work log…
    expect(classifyIntent("Šiandien objekte Roterdame dirbau nuo 8 iki 17, 45 min pietūs, montavau langus.").intent).toBe("log-work");
    // …a "what is happening" question about the site is still the project…
    expect(classifyIntent("Kas vyksta mano objekte?").intent).toBe("open-project");
    // …and the bare worker stem still reads demand intake vs scouting.
    expect(classifyIntent("ieškau darbuotojų").intent).toBe("need-workers");
    expect(classifyIntent("surask darbuotojų").intent).toBe("find-workers");
  });
});

describe("G3 — every routed intent is reachable in all five active locales", () => {
  for (const [intent, sentences] of Object.entries(PARITY_MATRIX) as Array<
    [RoutedIntent, Record<ActiveLocale, string>]
  >) {
    for (const locale of ACTIVE_LOCALES) {
      it(`${intent} [${locale}]: "${sentences[locale]}"`, () => {
        expect(classifyIntent(sentences[locale]).intent).toBe(intent);
      });
    }
  }
});

/**
 * Prod walk OPS (2026-09-06, `273bf208`): two of the owner's own §31
 * operations sentences reached the WRONG SIDE of the product. Neither hit the
 * generic fallback, so nothing in the suite could see it — both were answered
 * confidently, and wrongly, by a bare noun stem.
 *
 * Both are the same inversion the supply defect was: a question about OTHER
 * people, or about the company's work, answered as a personal action by the
 * asker.
 */
describe("prod walk OPS — a company's coordination question is not a personal action", () => {
  it('"Kas rytoj dirba objekte X?" asks who is on site, not for the asker\'s own hours', () => {
    const m = classifyIntent("Kas rytoj dirba objekte X?");
    // Was: log-work 1 (bare "objekt" site stem) → the company was asked
    // "Kurią dieną ir kiek laiko dirbai?" — its own work record.
    expect(m.intent).toBe("who-available");
    expect(m.score).toBe(9);
  });

  it('"Kokie darbai vėluoja?" is a delay question, not a job hunt', () => {
    const m = classifyIntent("Kokie darbai vėluoja?");
    // Was: find-work 2 (plural "darbai") → "Darbo paieška yra tavo asmeninis
    // veiksmas — persijunk į asmeninę erdvę."
    expect(m.intent).toBe("project-risk");
    expect(m.score).toBe(11);
  });

  it("the same two questions route the same way in the other launch languages", () => {
    expect(classifyIntent("Who works on site tomorrow?").intent).toBe("who-available");
    expect(classifyIntent("Wer arbeitet morgen auf der Baustelle?").intent).toBe("who-available");
    expect(classifyIntent("Wie werkt er morgen op de bouwplaats?").intent).toBe("who-available");
    expect(classifyIntent("Кто работает завтра на объекте?").intent).toBe("who-available");
    expect(classifyIntent("Which tasks are late?").intent).toBe("project-risk");
    expect(classifyIntent("Welche Arbeiten sind verzögert?").intent).toBe("project-risk");
    expect(classifyIntent("Какие работы отстают?").intent).toBe("project-risk");
  });

  it("neither new rule steals the sentence it must not take", () => {
    // A PAST-TENSE day is still a work-log entry — the new verb group is
    // present/future only, so "dirbau"/"dirbome"/"worked" never reach it.
    expect(classifyIntent("Šiandien 8 valandas montavome pastolius objekte X.").intent).toBe("log-work");
    expect(classifyIntent("Šiandien dirbau nuo 8 iki 17.").intent).toBe("log-work");
    expect(classifyIntent("Vakar dirbome objekte Roterdame.").intent).toBe("log-work");
    // A real job search is still a job search — the delay rule carries no
    // seeking verb, and the who-rule needs a which-word before the verb.
    expect(classifyIntent("Ieškau darbo").intent).toBe("find-work");
    expect(classifyIntent("Rask man darbą Nyderlanduose.").intent).toBe("find-work");
    expect(classifyIntent("Surask man tinkamus darbus").intent).toBe("find-work");
    // And the availability question the D1 walk fixed is untouched.
    expect(classifyIntent("Sužinok, kurie darbuotojai nebus užimti per artimiausias dienas").intent).toBe("who-available");
  });
});

/**
 * Owner program 2026-09-23 (CASE 3/4) — "Pervadink šią agentūrą į Nonstop
 * Group UAB." scored 0 on every rule in all six locales, so the owner's rename
 * request fell through to the not-understood answer. Measured before this
 * rule: every sentence in the positive list below classified `unknown`, 0.
 */
describe("rename-organization — a rename sentence reaches the rename door", () => {
  const POSITIVE: ReadonlyArray<string> = [
    // The owner's two production sentences, verbatim.
    "Pas mane yra agentūra be pavadinimo. Pervadink ją Nonstop Group UAB.",
    "Pervadink šią agentūrą į Nonstop Group UAB.",
    // lt
    "pakeisk įmonės pavadinimą",
    "Noriu pakeisti agentūros pavadinimą",
    "Agentūros pavadinimas: Nonstop Group UAB",
    "pakeisk pavadinimą į Nonstop Group UAB",
    "pervadink agentura i Nonstop Group UAB", // typed without diacritics
    // en
    "rename my company to Nonstop Group UAB",
    "change organization name",
    "Change the agency name to Nonstop Group",
    "change the name of our organisation to Nonstop",
    "change the name to Nonstop Group",
    // ru
    "Переименуй агентство в Nonstop Group UAB",
    "Смени название компании на Nonstop Group",
    "Измени название на Nonstop Group",
    // nl
    "Hernoem mijn bedrijf naar Nonstop Group",
    "Wijzig de bedrijfsnaam naar Nonstop Group",
    "Verander de naam van het bureau in Nonstop Group",
    // de
    "Benenne meine Firma in Nonstop Group um",
    "Firma umbenennen",
    "Ändere den Firmennamen zu Nonstop Group",
    "Namen der Firma ändern",
    // pl
    "Zmień nazwę firmy na Nonstop Group",
    "Przemianuj agencję na Nonstop Group",
    "Zmień nazwę na Nonstop Group",
  ];

  for (const s of POSITIVE) {
    it(`"${s}" → rename-organization, score 9 (above every noun-only org rule)`, () => {
      const m = classifyIntent(s);
      expect(m.intent).toBe("rename-organization");
      // Pinned: one verb+noun pattern fires. A drop below the 6 of
      // `company-overview` / `create-organization` would let a stray org
      // noun win; a jump means a second pattern started double-counting.
      expect(m.score).toBe(9);
    });
  }

  it("NEGATIVE CONTROLS — neither the person's own record nor a bare name is renamed", () => {
    // The person's profile, CV and journal are not the organization.
    expect(classifyIntent("pakeisk mano profilį").intent).toBe("profile");
    expect(classifyIntent("change my CV").intent).not.toBe("rename-organization");
    expect(classifyIntent("pakeisk darbo žurnalo įrašą").intent).not.toBe("rename-organization");
    // A bare name is a REFERENCE (utterance-understanding), never a command.
    expect(classifyIntent("Nonstop Group UAB").intent).toBe("unknown");
    // A question about the name changes nothing.
    expect(classifyIntent("Koks mano įmonės pavadinimas?").intent).not.toBe("rename-organization");
    // A project is not an organization.
    expect(classifyIntent("pakeisk projekto pavadinimą į Stogas").intent).not.toBe("rename-organization");
    // "confirm" must never supply the organization noun `firm`.
    expect(classifyIntent("confirm the name").intent).not.toBe("rename-organization");
  });

  it("NEGATIVE CONTROLS — the PERSON's own name is not the organization's (adversarial review, #1848)", () => {
    // Measured before the fix: every sentence here classified
    // `rename-organization` at 9 through the bare "name to X" forms, because
    // they accepted the first-person singular possessive. A person without an
    // organization heard "you have no organization whose name you could
    // change"; an owner got the org form prefilled with their own name.
    for (const s of [
      "change my name to Jonas",
      "Change my name to Jonas",
      "update my name to Jonas",
      "set my name to Jonas",
      "wijzig mijn naam naar Jan",
      "verander mijn naam in Jan",
      "ändere meinen Namen zu Hans",
      "Ändere meinen Namen auf Hans",
      // The person's name in the locales whose org-name noun is distinct.
      "pakeisk mano vardą į Jonas",
      "Смени моё имя на Иван",
      "Zmień moje imię na Jan",
    ]) {
      expect(classifyIntent(s).intent, s).not.toBe("rename-organization");
    }
    // The organization's name, with the possessive bound to an ORG noun, is
    // still the rename — the fix narrowed the bare form, not the capability.
    for (const s of [
      "change my company name to Nonstop",
      "wijzig de naam van mijn bedrijf naar Nonstop",
      "Ändere den Namen meiner Firma zu Nonstop",
      "change our name to Nonstop",
      "wijzig onze naam naar Nonstop",
      "ändere unseren Namen zu Nonstop",
    ]) {
      expect(classifyIntent(s).intent, s).toBe("rename-organization");
    }
  });

  it("the neighbouring organization rules keep their sentences", () => {
    expect(classifyIntent("Sukurk įmonės profilį").intent).toBe("create-organization");
    expect(classifyIntent("Perjunk į įmonę Nonstop").intent).toBe("switch-context");
    expect(classifyIntent("change my workspace").intent).toBe("switch-context");
    expect(classifyIntent("Kas vyksta mano įmonėje?").intent).toBe("company-overview");
  });
});

describe("a question about the needs we already have reviews them; a new need still opens the form", () => {
  it.each([
    "Kiek darbuotojų poreikių šiuo metu turime atvirų?",
    "kokie mūsų poreikiai dabar?",
    "parodyk mūsų atvirus poreikius",
    "how many open needs do we have?",
    "сколько у нас открытых заявок?",
    "wie viele offene Anfragen haben wir?",
    "hoeveel openstaande aanvragen hebben we?",
    "ile mamy otwartych zapotrzebowań?",
  ])("%s → candidates", (text) => {
    expect(classifyIntent(text).intent).toBe("candidates");
  });
  it.each([
    "reikia darbuotojų",
    "reikia 3 mūrininkų kitai savaitei",
    "darbuotojų poreikis: 5 suvirintojai Norvegijoje",
    "we need welders next month",
  ])("%s → need-workers", (text) => {
    expect(classifyIntent(text).intent).toBe("need-workers");
  });
});

describe("a person's own bookings reach the offers answer in every active language", () => {
  // Local chat probe 2026-11-18: "Show my upcoming bookings" got the AI-off
  // reply, because `\bbooking\b` refused the plural and only Swedish had its
  // own word. The employer's "book a worker" stays with propose-booking.
  it.each([
    "Show my upcoming bookings",
    "Show my bookings",
    "my booking",
    "Rodyk mano rezervacijas",
    "Meine Buchungen",
    "mijn boekingen",
    "moje rezerwacje",
    "мои бронирования",
    "Visa mina bokningar",
  ])("%s → offers", (text) => {
    expect(classifyIntent(text).intent).toBe("offers");
  });

  it("an employer booking a worker is still propose-booking", () => {
    expect(classifyIntent("I want to book a worker").intent).toBe("propose-booking");
  });
});
