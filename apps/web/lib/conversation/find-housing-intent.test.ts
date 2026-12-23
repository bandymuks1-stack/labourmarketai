import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { rowsForSeeker } from "@/lib/marketplace/federation-model";
import { marketCategoryPath } from "@/lib/marketplace/market-model";
import { familyOfIntent } from "@/lib/marketing/public-entry";

import { classifyIntent } from "./intent-router";
import { INTENT_REGISTRY } from "./intent-registry";

/**
 * HOUSING BY CHAT (register row 6.22, vision §8). "Būstas brigadai" scored 2 on
 * `need-workers` through the word "brigad" and "Ieškome būsto 5 darbuotojams"
 * 4, so a company looking for beds was shown the hiring form; "Reikia kambario
 * Osle" was not understood at all. What is LOOKED FOR decides: housing as the
 * object opens the market search, housing mentioned beside a worker need or a
 * job search leaves them alone.
 */
describe("housing looked for opens the housing search", () => {
  it.each([
    // lt
    "Būstas brigadai",
    "bustas brigadai",
    "Reikia būsto",
    "reikia kambario Osle",
    "Reikia pigaus kambario netoli Oslo",
    "Ieškau 2 kambarių buto Kaune",
    "Noriu išsinuomoti butą Kaune",
    "Mums reikia būsto brigadai",
    "5 darbuotojams reikia būsto",
    "Ieškome būsto 5 darbuotojams Osle",
    "Reikia būsto 12 suvirintojų Hamburge",
    "Reikia būsto suvirintojams ir dažytojams",
    "Reikia būsto Osle, 4 žmonės",
    "Kambario reikia Osle",
    "Rask nakvynę darbininkams",
    "Parodyk būsto skelbimus",
    "Ar yra laisvų kambarių Roterdame?",
    "Kur gyventi Osle?",
    "Labas, reikia kambario Osle nuo kovo 1 d.",
    // en
    "Housing for my crew",
    "Accommodation for 5 workers in Hamburg",
    "I need a room in Oslo",
    "We need accommodation for 5 welders and 3 painters",
    "Our crew needs housing in Oslo",
    "I want to rent an apartment",
    "Where can we stay in Oslo?",
    // ru
    "Жильё для бригады",
    "Нужна комната в Осло",
    "Ищем жильё для 5 сварщиков",
    "Хочу снять квартиру",
    "Ищу комнату рядом с работой",
    "Где можно остановиться в Осло?",
    // nl
    "Huisvesting voor mijn ploeg",
    "Ik zoek een kamer in Rotterdam",
    "Wij hebben huisvesting nodig voor 5 werknemers",
    "Ik wil een kamer huren in Rotterdam",
    "Waar kunnen we slapen in Rotterdam?",
    // de
    "Unterkunft für mein Team",
    "Unterkunft für 5 Schweißer gesucht",
    "Zimmer für Monteure in Hamburg",
    "Ich brauche ein Zimmer in Oslo",
    "Ich möchte eine Wohnung in Hamburg mieten",
    "Wo kann ich in Oslo wohnen?",
    // pl
    "Zakwaterowanie dla brygady",
    "Szukamy zakwaterowania dla pracowników",
    "Potrzebuję pokoju w Oslo",
    "Mieszkanie dla 5 spawaczy",
    "Gdzie możemy nocować w Oslo?",
    // sv
    "Boende för mitt arbetslag",
    "Jag behöver ett rum i Oslo",
    "Vi söker boende för våra anställda",
    "Var kan vi bo i Oslo?",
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
    "Išnuomoju butą",
    "Ich vermiete ein Zimmer",
    "Būstas suteikiamas nemokamai",
    "Būstas brigadai suteikiamas",
    "Reikia kambario sienoms nudažyti",
    "I need a meeting room",
    "I need a room for a meeting",
    "I need a room painted",
    "Kur aš gyvenu?",
    "Butas Kaune",
    // a bed is furniture until a place, a person or a number is said
    "Reikia lovos",
  ])("%s is not a request for housing", (sentence) => {
    expect(classifyIntent(sentence).intent).not.toBe("find-housing");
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
