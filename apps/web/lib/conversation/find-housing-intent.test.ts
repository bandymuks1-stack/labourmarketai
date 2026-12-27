import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { rowsForSeeker } from "@/lib/marketplace/federation-model";
import { marketCategoryPath } from "@/lib/marketplace/market-model";
import { familyOfIntent, readPublicEntry } from "@/lib/marketing/public-entry";
import {
  DA_OCCUPATION_STEM_SOURCE,
  DA_TRADE_STEM_SOURCE,
  OCCUPATION_STEM_SOURCE,
  SV_OCCUPATION_STEM_SOURCE,
  SV_TRADE_STEM_SOURCE,
  TRADE_STEM_SOURCE,
} from "@/lib/structuring/role-label";

import { readHousingRequest } from "./housing-request";
import { classifyIntent } from "./intent-router";
import { INTENT_REGISTRY } from "./intent-registry";

/**
 * HOUSING BY CHAT (register row 6.22, vision §8). "Būstas brigadai" scored 2 on
 * `need-workers` through the word "brigad" and "Ieškome būsto 5 darbuotojams"
 * 4, so a company looking for beds was shown the hiring form; "Reikia kambario
 * Osle" was not understood at all. The reader knows a CLOSED list of words: a
 * message that names housing and nothing outside the list opens the market
 * search, one word outside it leaves the message to the route it had.
 */
describe("housing looked for opens the housing search", () => {
  it.each([
    // the same five requests in the seven languages
    "Būstas brigadai", "Ieškome būsto 5 darbuotojams", "Reikia kambario Osle", "Reikia buto šeimai Kaune", "Reikia būsto 2 mėnesiams",
    "Housing for my crew", "We are looking for housing for 5 workers", "I need a room in Oslo", "We need a flat for a family in Kaunas", "We need housing for 2 months",
    "Жильё для бригады", "Ищем жильё для 5 рабочих", "Нужна комната в Осло", "Нужна квартира для семьи в Вильнюсе", "Нужно жильё на 2 месяца",
    "Huisvesting voor mijn ploeg", "Wij hebben huisvesting nodig voor 5 werknemers", "Ik heb een kamer nodig in Oslo", "Wij zoeken een appartement voor een gezin in Kaunas", "Wij zoeken huisvesting voor 2 maanden",
    "Unterkunft für mein Team", "Wir suchen Unterkunft für 5 Arbeiter", "Ich brauche ein Zimmer in Oslo", "Wir brauchen eine Wohnung für eine Familie in Kaunas", "Wir brauchen eine Unterkunft für 2 Monate",
    "Zakwaterowanie dla brygady", "Szukamy zakwaterowania dla 5 pracowników", "Potrzebuję pokoju w Oslo", "Szukamy mieszkania dla rodziny w Wilnie", "Potrzebujemy zakwaterowania na 2 miesiące",
    "Boende för mitt arbetslag", "Vi söker boende för 5 arbetare", "Jag behöver ett rum i Oslo", "Vi behöver en lägenhet för en familj i Kaunas", "Vi behöver boende i 2 månader",
    // lt
    "bustas brigadai",
    "Reikia būsto",
    "Reikia pigaus kambario netoli Oslo",
    "Ieškau 2 kambarių buto Kaune",
    "Reikia dviejų kambarių buto Vilniuje",
    "Noriu išsinuomoti butą Kaune",
    "Mums reikia būsto brigadai",
    "Mūsų brigadai reikia būsto",
    "5 darbuotojams reikia būsto",
    "Reikia 5 lovų brigadai Osle",
    "Kambario reikia Osle",
    "Rask nakvynę darbininkams",
    "Parodyk būsto skelbimus",
    "Ar yra laisvų kambarių Roterdame?",
    "Kur gyventi Osle?",
    "Labas, reikia kambario Osle nuo kovo 1 d.",
    "Reikia buto arba kambario Osle",
    // en
    "Accommodation for 5 workers in Hamburg",
    "Our crew needs housing in Oslo",
    "I want to rent an apartment",
    "Where can we stay in Oslo?",
    "We need housing for our crew in Oslo from 1 March",
    "We need housing in the UK for 3 workers",
    "We need 3 rooms in Bergen for 6 people",
    "I need a room or a flat in Oslo",
    "I need a room in Stavanger",
    // ru
    "Хочу снять квартиру",
    "Где можно остановиться в Осло?",
    "Нужна квартира или комната в Осло с 1 марта",
    // nl
    "Ik zoek een kamer in Rotterdam",
    "Ik wil een kamer huren in Rotterdam",
    "Waar kunnen we slapen in Rotterdam?",
    "Ik zoek een kamer of appartement in Rotterdam",
    // de
    "Ich möchte eine Wohnung in Hamburg mieten",
    "Wo kann ich in Oslo wohnen?",
    "Wir brauchen eine Wohnung in Hamburg ab 1. März",
    "Ich bin auf der Suche nach einem Zimmer in Hamburg",
    // pl
    "Szukamy zakwaterowania dla pracowników",
    "Gdzie możemy nocować w Oslo?",
    "Szukam mieszkania lub pokoju w Oslo od 1 marca",
    // sv
    "Vi söker boende för våra anställda",
    "Var kan vi bo i Oslo?",
    // da
    "Vi søger bolig til vores medarbejdere",
    "Vi har brug for en lejlighed i København",
    "Hvor kan vi bo i Oslo?",
    "Jeg søger et værelse i Aarhus fra 1. marts",
  ])("%s", (sentence) => {
    expect(classifyIntent(sentence).intent).toBe("find-housing");
  });
});

describe("a worker need that mentions housing stays a worker need", () => {
  it.each([
    "Reikia 5 suvirintojų Osle, būstas suteikiamas",
    "Reikia darbuotojų su būstu",
    "Ieškome 3 mūrininkų, apgyvendinimas nemokamas",
    "Reikia pastolininkų Hamburge, būstu pasirūpinsime",
    "Būsto statyba Osle, reikia 5 mūrininkų",
    "Reikia būsto ir 12 suvirintojų",
    "Reikia žmonių ir būsto",
    "Ieškome darbuotojų, kuriems reikia būsto",
    "Reikia apgyvendinimo vadybininko",
    "We need 5 welders in Oslo, housing provided",
    "We need workers with accommodation",
    "We need housing and 5 welders",
    "Looking for welders who need housing",
    "Need a painter for my apartment",
    "Нужны 5 сварщиков, жильё предоставляем",
    "Нужно жильё и 5 сварщиков",
    "We zoeken 5 lassers, huisvesting aanwezig",
    "Wir suchen 5 Schweißer, Unterkunft wird gestellt",
    "Wir brauchen Unterkunft und 5 Schweißer",
    "Potrzebujemy 5 spawaczy, zakwaterowanie zapewnione",
    "Vi behöver 5 svetsare, boende ingår",
    // for whom the housing is, was said — the workers are still asked for
    "Reikia būsto darbuotojams ir reikia 5 suvirintojų",
    "Reikia būsto brigadai ir ieškome 3 dažytojų",
    "Ieškome būsto brigadai ir 3 dažytojų",
    "Reikia būsto brigadai, taip pat 5 suvirintojų",
    "Reikia būsto brigadai taip pat 5 suvirintojų",
    "Būsto brigadai ir 5 suvirintojų reikia",
    "Reikia 5 suvirintojų ir būsto brigadai",
    "We need housing for our crew and we need 5 welders",
    "We need housing for our crew, and we also need 5 welders",
    "We need 5 welders and housing for our crew",
    "Wir brauchen Unterkunft für unser Team und suchen 2 Schweißer",
    "Wir brauchen Unterkunft für unser Team, auch suchen wir 2 Schweißer",
    "Wir suchen 2 Schweißer und Unterkunft für unser Team",
    "Нужно жильё для бригады и нужны 5 сварщиков",
    "Нужно жильё для бригады, а также нужны 5 сварщиков",
    "Нужны 5 сварщиков и жильё для бригады",
    "Szukamy mieszkania dla ekipy i potrzebujemy 3 spawaczy",
    "Szukamy mieszkania dla ekipy, potrzebujemy też 3 spawaczy",
    "Potrzebujemy 3 spawaczy i mieszkania dla ekipy",
    "Wij zoeken huisvesting voor onze ploeg en zoeken 5 lassers",
    "Wij zoeken huisvesting voor onze ploeg, ook zoeken wij 5 lassers",
    "Wij zoeken 5 lassers en huisvesting voor onze ploeg",
    "Vi söker boende för vårt lag och behöver 5 svetsare",
    "Vi söker boende för vårt lag, vi behöver också 5 svetsare",
    "Vi behöver 5 svetsare och boende för vårt lag",
    // a stay, or a count of people, does not carry the number after the "and"
    "We need housing for 2 months and 5 welders",
    "We need rooms for 3 weeks and 4 drivers",
    "We need a flat for 2 weeks and 3 cleaners",
    "Need housing for 2 weeks and 5 welders in Oslo",
    "Wir brauchen Unterkunft für 3 Monate und 5 Schweißer",
    "Wir suchen Wohnungen für 6 Monate und 2 Klempner",
    "Wij zoeken kamers voor 6 maanden en 2 loodgieters",
    "Нужно жильё на 2 месяца и 5 сварщиков",
    "Reikia būsto 2 mėnesiams ir 5 suvirintojų",
    "We need housing for 5 welders and 3 painters",
    "Wir brauchen Unterkunft für 5 Schweißer und 3 Maler",
    "Ищем жильё для 5 сварщиков и 3 маляров",
    // the worker is for the crew, the housing is not all that is asked for
    "Reikia būsto ir virėjo brigadai",
    "Reikia būsto Osle ir virėjo brigadai",
    "Reikia būsto ir vairuotojo brigadai",
    "Reikia būsto, taip pat virėjo brigadai",
    "Ieškome būsto ir virėjo komandai",
    "Reikia būsto ir vertėjo darbuotojams",
    "Reikia buto ir buhalterio įmonei",
    "Reikia buto ir slaugės šeimai",
    // a job that has to do with housing
    "Reikia apgyvendinimo vadybininko darbuotojams",
    "Reikia bendrabučio valytojo darbuotojams",
    "Reikalinga butų nuomos vadybininkė",
    "Skubiai reikalinga butų nuomos vadybininkė Vilniuje",
    "Ieškome butų nuomos vadybininkę",
    "Ieškome butų nuomos vadybininko",
    "Reikalinga vadybininkė butų nuomai",
    "Butų nuomai reikalinga vadybininkė",
    "Reikalinga bendrabučio vadybininkė Kaune",
    "Reikalinga apgyvendinimo vadybininkė",
    "Reikalinga apgyvendinimo specialistė",
    "Ieškome apgyvendinimo specialistę",
    "Reikalinga butų dizainerė",
    "Ieškome buto Kaune ir vadybininkę",
    "Ieškome būsto brigadai ir slaugę",
    // an occupation is outside the list even where the housing is for it
    "Reikia būsto 12 suvirintojų",
    "Reikia būsto 12 suvirintojų Hamburge",
    "We need housing for 5 welders",
    "Ищем жильё для 5 сварщиков",
    "Wir brauchen Unterkunft für 5 Schweißer",
    "Wij zoeken huisvesting voor 5 lassers",
    "Szukamy mieszkania dla 5 spawaczy",
    "Vi söker boende för 5 svetsare",
    // generic people who are not said to be the ones the housing is for
    "Reikia būsto ir 5 darbuotojai",
    "Reikia būsto, 5 darbuotojai",
    "Reikia būsto 5 darbuotojų",
    "Reikia būsto ir 5 brigadai",
    "We need housing and 5 workers",
    "We need housing, 5 workers",
    "We need workers and housing",
    "Need people, housing in Oslo",
    "We are looking for 5 workers in Oslo house",
    "We need 5 for housing in Oslo",
    "We need 5 for our crew housing",
    "We are seeking for 5 workers, housing in Oslo",
    "Нужны 5 человек, жильё в Осло",
    "Wir suchen 5 Arbeiter Unterkunft",
    "Wij hebben kamers, 5 arbeiders nodig",
    "Szukamy 5 pracowników mieszkanie",
    "Vi söker personal boende",
    // with whom is not where, when or for whom
    "We need housing with welders",
    "We need a hotel in Oslo with cleaners",
    "We need housing with a cook",
    "Reikia būsto su suvirintojais",
    "Нужно жильё со сварщиком",
    "Wir brauchen Unterkunft mit Schweißern",
    "Wij zoeken huisvesting met lassers",
    "Vi söker boende med svetsare",
    "Szukamy mieszkania z kucharzem",
  ])("%s", (sentence) => {
    expect(classifyIntent(sentence).intent).toBe("need-workers");
  });
});

describe("housing said beside something else leaves that route alone", () => {
  it.each([
    ["Ieškau darbo su būstu", "find-work"],
    ["Ieškau darbo Norvegijoje, reikia būsto", "find-work"],
    ["Reikia būsto ir darbo", "find-work"],
    ["I am looking for a job with accommodation", "find-work"],
    ["Ищу работу с жильём", "find-work"],
    ["Ik zoek werk met huisvesting", "find-work"],
    ["Ich suche Arbeit mit Unterkunft", "find-work"],
    ["Szukam pracy z zakwaterowaniem", "find-work"],
    ["Jag söker jobb med boende", "find-work"],
    ["I need a flat for my family and I am looking for work", "find-work"],
    ["I am looking for work and a flat for my family", "find-work"],
    ["Ищу жильё для семьи и работу", "find-work"],
    ["Ищу комнату для себя и работу в Осло", "find-work"],
    ["Szukam mieszkania dla rodziny i pracy w Oslo", "find-work"],
    ["Reikia buto dviems žmonėms ir darbo Osle", "find-work"],
    ["Ieškau buto šeimai, taip pat darbo", "find-work"],
    ["Jag söker en lägenhet för min familj och jobb", "find-work"],
    ["Ищу квартиру под отделку", "find-work"],
    ["Ищу дом для отделки", "find-work"],
    ["I need housing with internship", "opportunities"],
    ["Ieškau kambario arti darbo", "find-work"],
    ["Ищу комнату рядом с работой", "find-work"],
    ["Reikia buto remonto", "need-service"],
    ["Нужен ремонт квартиры", "need-service"],
    ["Need someone to clean my apartment", "need-service"],
    ["Dažiau butą 6 valandas", "log-work"],
    ["Butas Kaune, dažiau sienas 8 val", "log-work"],
    ["Siūlau būstą darbininkams", "offer-value"],
    ["Noriu pasiūlyti būstą", "offer-value"],
    ["Primink surasti būstą", "reminder"],
    ["Sukurk projektą būstas brigadai", "create-project"],
    ["Pridėk užduotį: surasti būstą brigadai", "add-task"],
  ])("%s → %s", (sentence, intent) => {
    expect(classifyIntent(sentence).intent).toBe(intent);
  });

  it.each([
    "Nereikia būsto",
    "I don't need housing",
    "Мне не нужно жильё",
    "Ich brauche keine Unterkunft",
    // a job too; no rule reads these two as a job search, and none did before
    "Ich suche eine Wohnung für meine Familie und Arbeit",
    "Ik zoek een kamer voor mijn gezin en werk",
    "Išnuomoju butą",
    "Ich vermiete ein Zimmer",
    "Būstas suteikiamas nemokamai",
    "Būstas brigadai suteikiamas",
    "Įmonė suteikia darbuotojui reikalingą apgyvendinimą.",
    "Reikia kambario sienoms nudažyti",
    "I need a meeting room",
    "I need a room for a meeting",
    "I need a room painted",
    "Kur aš gyvenu?",
    "Butas Kaune",
    // building and finishing work on a flat
    "I need a house for plastering",
    "I need a flat for tiling",
    "I need a flat for insulation",
    "Suche Haus zum Dämmen",
    "Suche Haus für Fliesenarbeiten",
    "Szukam mieszkania do wykończenia",
    "Ищу квартиру для штукатурки",
    "Ik zoek een woning voor schilderwerk",
    "Jag söker ett hus för takläggning",
    "Reikia buto apdailai",
    // somebody has housing to give
    "У меня есть комната для рабочих",
    "Есть комната для рабочих в Осло",
    "We rent apartments for workers",
    "We also rent apartments for workers",
    "We find housing for workers",
    "I want to rent my apartment for workers",
    "Noriu nuomoti butą darbininkams",
    "Wir finden Unterkunft für Arbeiter",
    "In Hamburg gibt es Zimmer für Monteure",
    "In Oslo zijn er kamers voor arbeiders",
    "Hos oss finns det rum för arbetare",
    "Rooms for workers from 800 eur",
    "Zimmer für Monteure ab 20 Euro",
    "Kambariai darbuotojams nuo 300 eurų",
    "Reikia būsto? Turime kambarių",
    "Reikia būsto? Nuomojame butus",
    "I have a room for workers",
    "Wij hebben kamers voor arbeiders",
    "Mam pokój dla pracowników",
    "Vi har rum för arbetare",
    // a job that has to do with housing
    "Reikalinga bendrabučio komendantė",
    "Reikalinga bendrabučio šeimininkė",
    "Reikalinga bendrabučio vadovė",
    "We need staff for our hotel",
    "We need constructor housing",
    // a word outside the list: missed, and cheap
    "Reikia būsto Osle, 4 žmonės",
    "Man ir žmonai reikia kambario Osle",
    "Reikia būsto suvirintojams ir dažytojams",
    "My wife and I need a flat in Oslo",
    "I need a room near my work",
    "I need a cheap room in Oslo under 500 euros",
    "Нужна комната в Гамбурге",
    "Zimmer für Monteure in Hamburg",
    "Mieszkanie dla 5 spawaczy",
    "Reikia namo brigadai prie Oslo",
    "Reikia būsto brigadai ir skubiai",
    "Mums taip pat reikia būsto brigadai",
    "We also need housing for our crew",
    "We need two apartments in Oslo from January to March",
    "We need accommodation for our crew and for my family",
    "Ищу жильё для бригады 5 человек",
    "Jag och min fru söker en lägenhet i Oslo",
    "Unterkunft für 5 Schweißer gesucht",
    // how long, and nobody asks
    "Unterkunft für 3 Wochen",
    "Vi söker boende för 2 månader och 5 svetsare",
    "Szukamy mieszkania na 2 miesiące i 5 spawaczy",
    // a bed is furniture until a place, a person or a number is said
    "Reikia lovos",
  ])("%s is not a request for housing", (sentence) => {
    expect(classifyIntent(sentence).intent).not.toBe("find-housing");
  });
});

/**
 * THE CLOSED LIST, in every active language: a plain request with ONE word
 * outside the list is not a request for housing, wherever that word stands. An
 * occupation is always outside it, and the shared lists of occupations are the
 * ones the rest of the product reads.
 */
describe("one unknown word and the message keeps its route", () => {
  /** Every stem of a shared list, as plain text: the first way each one may be written. */
  const stemsOf = (source: string) =>
    source
      .replace(/\(\?:æ\|ae\)/gu, "æ")
      .replace(/-\?(?:\\s\?)?/gu, "")
      .split(/\|(?![^(]*\))/u)
      .map((stem) =>
        stem
          .replace(/\(\?<!\w+\)|\\b/gu, "")
          .replace(/\\s\+/gu, " ")
          .replace(/\((?:\?:)?([^|)]*)[^)]*\)\??/gu, "$1")
          .replace(/\[(.)[^\]]*\]/gu, "$1"),
      );
  const OCCUPATIONS = [TRADE_STEM_SOURCE, SV_TRADE_STEM_SOURCE, OCCUPATION_STEM_SOURCE, SV_OCCUPATION_STEM_SOURCE, DA_TRADE_STEM_SOURCE, DA_OCCUPATION_STEM_SOURCE].flatMap(stemsOf);

  /** A request before and after the unknown word, and the word for whom before it. */
  const PLAIN = {
    lt: { request: ["Reikia būsto", "Reikia kambario Osle", "Būstas brigadai", "Reikia būsto 2 mėnesiams"], whom: "", unknown: ["ir", "su", "turime", "darbo", "remontui", "virėjo", "slaugę", "vadybininkė", "kelneriui", "xyzė"] },
    en: { request: ["We need housing", "I need a room in Oslo", "Housing for our crew", "We need housing for 2 months"], whom: "for", unknown: ["and", "with", "have", "work", "tiling", "cook", "nurse", "waiters", "xyz"] },
    ru: { request: ["Нужно жильё", "Нужна комната в Осло", "Жильё для бригады", "Нужно жильё на 2 месяца"], whom: "для", unknown: ["и", "есть", "работу", "отделку", "повара", "няня", "официанта", "абв"] },
    nl: { request: ["Wij zoeken huisvesting", "Ik zoek een kamer in Oslo", "Huisvesting voor onze ploeg", "Wij zoeken huisvesting voor 2 maanden"], whom: "voor", unknown: ["en", "met", "werk", "schilderwerk", "kok", "ober", "xyz"] },
    de: { request: ["Wir brauchen Unterkunft", "Ich brauche ein Zimmer in Oslo", "Unterkunft für unser Team", "Wir brauchen Unterkunft für 2 Monate"], whom: "für", unknown: ["und", "mit", "haben", "Arbeit", "Umbau", "Koch", "Kellner", "xyz"] },
    pl: { request: ["Szukamy mieszkania", "Szukam pokoju w Oslo", "Mieszkanie dla ekipy", "Szukamy mieszkania na 2 miesiące"], whom: "dla", unknown: ["i", "z", "mam", "pracy", "wykończenia", "kucharza", "kelnera", "xyz"] },
    sv: { request: ["Vi söker boende", "Jag söker ett rum i Oslo", "Boende för vårt lag", "Vi söker boende i 2 månader"], whom: "för", unknown: ["och", "med", "har", "jobb", "takläggning", "kock", "servitör", "xyz"] },
    da: { request: ["Vi søger bolig", "Jeg søger et værelse i Oslo", "Bolig til vores sjak", "Vi søger bolig i 2 måneder"], whom: "til", unknown: ["og", "med", "har", "arbejde", "tagdækning", "kok", "tjener", "xyz"] },
  };

  it("reads the shared lists whole", () => {
    expect(OCCUPATIONS.length).toBeGreaterThan(200);
    expect(OCCUPATIONS).toEqual(expect.arrayContaining(["suvirin", "welder", "сварщик", "kelner", "steel fixer", "svetsar", "vadybinink", "ekonom"]));
    expect(OCCUPATIONS.filter((stem) => !/^[\p{L} ]+$/u.test(stem))).toEqual([]);
  });

  it.each(Object.entries(PLAIN))("%s", (_language, { request, whom, unknown }) => {
    const taken: string[] = [];
    for (const plain of request) {
      expect(readHousingRequest(plain), plain).not.toBeNull();
      const words = plain.split(" ");
      for (const word of [...unknown, ...OCCUPATIONS]) {
        const said = [`${plain} ${whom} ${word}`, `${plain} 5 ${word}`, `${plain} ${whom} 5 ${word}`, `${plain}, ${word}`];
        for (let at = 0; at <= words.length; at += 1) said.push([...words.slice(0, at), word, ...words.slice(at)].join(" "));
        taken.push(...said.filter((sentence) => readHousingRequest(sentence)));
      }
    }
    expect(taken).toEqual([]);
  });

  it("answers a long run of known words at once", () => {
    const started = performance.now();
    expect(readHousingRequest(`${"may 1 for a ".repeat(18)}housing need x`)).toBeNull();
    expect(readHousingRequest(`need housing ${"may 1 for a ".repeat(18)}5`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
  });
});

/**
 * Housing for somebody, joined to workers or to a job in any order and by any
 * joiner, is never the housing search.
 */
describe("one request, or not this one", () => {
  const SPOKEN = {
    lt: {
      housing: ["Reikia būsto brigadai", "Ieškome būsto 5 darbuotojams Osle", "Būstas brigadai", "Reikia buto dviem žmonėms", "Reikia būsto 2 mėnesiams"],
      join: [" ir ", ", ", " bei ", ", ir taip pat ", " taip pat ", " ir dar ", ". ", "/", " (", " + ", " "],
      also: ["reikia 5 suvirintojų", "virėjo brigadai", "slaugę", "vadybininkė", "5 darbuotojai", "3 dažytojų", "suvirintojų", "iki 5 suvirintojų", "samdome dažytojus", "darbo", "ieškau darbo Osle"],
    },
    en: {
      housing: ["We need housing for our crew", "Housing for our crew", "I need a flat for my family", "Accommodation needed for 5 workers", "We need housing for 2 months"],
      join: [" and ", ", ", ", and also ", " also ", " as well as ", " plus ", ". ", "/", " (", " & ", " "],
      also: ["we need 5 welders", "5 workers", "a cook for the crew", "looking for 3 painters", "welders", "up to 5 welders", "we are hiring", "work", "a job in Oslo"],
    },
    ru: {
      housing: ["Нужно жильё для бригады", "Жильё для бригады", "Ищу комнату для себя", "Ищем жильё рабочим", "Нужно жильё на 2 месяца", "Ищем жильё для 5 рабочих"],
      join: [" и ", ", ", ", а также ", " также ", " и ещё ", ". ", "/", " (", " + ", " "],
      also: ["нужны 5 сварщиков", "5 рабочих", "повара для бригады", "5 сварщиков", "от 5 сварщиков", "требуются маляры", "работу", "ищу работу в Осло"],
    },
    nl: {
      housing: ["Wij zoeken huisvesting voor onze ploeg", "Huisvesting voor mijn ploeg", "Wij hebben huisvesting nodig voor ons team", "Wij zoeken huisvesting voor 3 weken", "Wij zoeken huisvesting voor 5 werknemers"],
      join: [" en ", ", ", ", en ook ", " ook ", " evenals ", ". ", "/", " (", " + ", " "],
      also: ["zoeken 5 lassers", "5 werknemers", "een kok voor de ploeg", "5 lassers", "lassers", "tot 5 lassers", "werk", "een baan in Rotterdam"],
    },
    de: {
      housing: ["Wir brauchen Unterkunft für unser Team", "Unterkunft für mein Team", "Wir möchten eine Wohnung in Hamburg mieten", "Wir brauchen Unterkunft für 3 Wochen", "Wir brauchen Unterkunft für 5 Arbeiter"],
      join: [" und ", ", ", ", und auch ", " auch ", " sowie ", ". ", "/", " (", " + ", " "],
      also: ["suchen 2 Schweißer", "5 Arbeiter", "einen Koch für das Team", "2 Schweißer", "Schweißer", "bis zu 5 Schweißer", "Arbeit", "einen Job in Hamburg"],
    },
    pl: {
      housing: ["Szukamy mieszkania dla ekipy", "Zakwaterowanie dla brygady", "Szukam mieszkania dla rodziny", "Szukamy mieszkania na 2 miesiące", "Mieszkanie dla 5 pracowników"],
      join: [" i ", ", ", ", a także ", " także ", " oraz ", ". ", "/", " (", " + ", " "],
      also: ["potrzebujemy 3 spawaczy", "5 pracowników", "kucharza dla ekipy", "3 spawaczy", "spawaczy", "do 5 spawaczy", "szukamy 5 malarzy", "pracy", "szukam pracy w Oslo"],
    },
    sv: {
      housing: ["Vi söker boende för vårt lag", "Boende för mitt arbetslag", "Jag söker en lägenhet för min familj", "Vi söker boende för 3 veckor", "Vi söker boende för 5 arbetare"],
      join: [" och ", ", ", ", och även ", " också ", " samt ", ". ", "/", " (", " + ", " "],
      also: ["behöver 5 svetsare", "5 arbetare", "en kock för laget", "5 svetsare", "svetsare", "upp till 5 svetsare", "jobb", "ett jobb i Oslo"],
    },
    da: {
      housing: ["Vi søger bolig til vores sjak", "Bolig til mit hold", "Jeg søger en lejlighed til min familie", "Vi søger bolig i 3 uger", "Vi har brug for bolig til 5 medarbejdere"],
      join: [" og ", ", ", ", og også ", " også ", " samt ", ". ", "/", " (", " + ", " "],
      also: ["har brug for 5 svejsere", "5 medarbejdere", "en kok til holdet", "5 svejsere", "svejsere", "op til 5 svejsere", "arbejde", "et job i Oslo"],
    },
  };

  it.each(Object.entries(SPOKEN))("%s: whatever joins them and in either order", (_language, { housing, join, also }) => {
    const taken: string[] = [];
    for (const h of housing) {
      expect(readHousingRequest(h), h).not.toBeNull();
      for (const j of join) {
        for (const a of also) {
          for (const said of [`${h}${j}${a}`, `${a}${j}${h.charAt(0).toLowerCase()}${h.slice(1)}`]) {
            if (readHousingRequest(said)) taken.push(said);
          }
        }
      }
    }
    expect(taken).toEqual([]);
  });

  it("a second count needs its own word for whom", () => {
    expect(readHousingRequest("We need accommodation for 5 workers and 3 people")).toBeNull();
    expect(readHousingRequest("We need accommodation for 5 welders and 3 painters")).toBeNull();
    expect(readHousingRequest("We need accommodation for our crew and 3 painters")).toBeNull();
    expect(readHousingRequest("Нужно жильё для 5 рабочих и 3 маляра")).toBeNull();
    expect(readHousingRequest("Нужно жильё для 5 рабочих, 3 человека")).toBeNull();
    expect(readHousingRequest("We need accommodation for our crew, for 5 people")).not.toBeNull();
  });
});

/** Housing for a crew or for workers is a company's sentence: the visitor
 *  without an account keeps the company card at sign-up. */
describe("who asks, for a visitor without an account", () => {
  it.each([
    "Būstas brigadai", "Ieškome būsto 5 darbuotojams",
    "Housing for my crew", "We need accommodation for 5 workers",
    "Жильё для бригады", "Ищем жильё для 5 рабочих",
    "Huisvesting voor mijn ploeg", "Wij hebben huisvesting nodig voor 5 werknemers",
    "Unterkunft für mein Team", "Zimmer für Arbeiter in Hamburg",
    "Zakwaterowanie dla brygady", "Mieszkanie dla 5 pracowników",
    "Boende för mitt arbetslag", "Vi söker boende för våra anställda",
    "Bolig til mit sjak", "Vi søger bolig til vores medarbejdere",
  ])("%s → the company card", (sentence) => {
    expect(readPublicEntry(sentence)).toMatchObject({ kind: "recognised", intent: "find-housing", family: "hire" });
  });

  it.each([
    "Reikia kambario Osle", "Reikia buto šeimai", "I need a flat for my family", "Ищу комнату для себя",
    "Ik zoek een kamer in Rotterdam", "Ich brauche ein Zimmer in Oslo", "Potrzebuję pokoju w Oslo", "Jag behöver ett rum i Oslo",
    "Jeg søger et værelse i Oslo",
  ])("%s → the person card", (sentence) => {
    expect(readPublicEntry(sentence)).toMatchObject({ kind: "recognised", intent: "find-housing", family: "work" });
  });
});

describe("the answer is the ONE market search, narrowed to accommodation", () => {
  const WEB = join(__dirname, "..", "..");
  const read = (rel: string) => readFileSync(join(WEB, rel), "utf8");
  const chat = read("components/app/conversation/chat/conversation-chat.tsx");
  const handler = chat.slice(chat.indexOf("const startFindHousing"), chat.indexOf("const openConversationTarget"));

  it("is a read of the market, for a person and a company alike", () => {
    expect(INTENT_REGISTRY["find-housing"]).toMatchObject({ domain: "market", access: "read", handler: "findHousing" });
    expect(familyOfIntent("find-housing")).toBe("work");
    expect(chat).toContain("findHousing: () => startFindHousing(text)");
    expect(handler).not.toMatch(/identity|activeWorkspace|canActAsEmployer/);
  });

  it("the chat reads the shared discovery and opens its address, never a second search", () => {
    expect(handler).toContain('discoverMarketplaceListings({ category: "accommodation" })');
    expect(handler).toContain('marketCategoryPath("accommodation")');
    expect(marketCategoryPath("accommodation")).toBe("/dashboard/listings?category=accommodation");
    expect(marketCategoryPath("anything")).toBe("/dashboard/listings");
  });

  it("a visitor without an account is told housing was understood, and is not sent to job adverts", () => {
    for (const l of ["lt", "en", "ru", "nl", "de", "pl", "sv", "da", "et", "lv", "no", "uk"]) {
      const said = JSON.parse(read(`messages/${l}.json`)).landing.entry.understood["find-housing"];
      expect(said, l).toBeTypeOf("string");
    }
    expect(read("components/marketing/public-entry.tsx")).toMatch(/family === "work" && !\(.*reading\.intent === "find-housing"\)/);
  });

  it("offers come first, the named country's before the rest, and never the person's own", () => {
    const row = (id: string, direction: "offer" | "need", locationCountry: string, isMine = false) => ({ id, direction, locationCountry, isMine });
    const rows = [row("need-no", "need", "NO"), row("offer-de", "offer", "DE"), row("mine", "offer", "NO", true), row("offer-no", "offer", "NO")];
    expect(rowsForSeeker(rows, "NO").map((r) => r.id)).toEqual(["offer-no", "offer-de", "need-no"]);
    expect(rowsForSeeker(rows, null).map((r) => r.id)).toEqual(["offer-de", "offer-no", "need-no"]);
  });

  it("a failed read is said, never shown as an empty market", () => {
    expect(handler).toMatch(/res\.kind !== "ok"[\s\S]{0,80}readUnavailable/);
    expect(handler).toMatch(/\.catch\([\s\S]{0,120}readUnavailable/);
  });

  it("the page narrows the server read by a REGISTERED subject and shows the way back", () => {
    const page = read("app/[locale]/dashboard/listings/page.tsx");
    expect(page).toContain("isRegisteredSubject(query?.category) ? query.category : null");
    expect(page).toContain("discoverMarketplaceListings(category ? { category } : undefined)");
    const section = read("components/app/marketplace-listings-section.tsx");
    expect(section).toContain('data-testid="market-category-clear"');
  });

  it("the production walk publishes, finds and DELETES an accommodation listing, with no enquiry", () => {
    const walk = read("tests/e2e/prod-marketplace-goods-services.spec.ts");
    expect(walk).toContain('category: "accommodation"');
    expect(walk).toContain("/dashboard/listings?category=accommodation");
    expect(walk).toMatch(/id: HOUSING, run: deleteHousingListings/);
    expect(walk).not.toMatch(/listing-enquire-\$\{housingId\}`\)\.click/);
  });
});
