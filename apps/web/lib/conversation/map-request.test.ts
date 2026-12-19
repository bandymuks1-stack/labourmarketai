import { describe, expect, it } from "vitest";

import { classifyIntent } from "./intent-router";
import { isSpecificMapRequest, mapRequestHref, namesMapPlaceOrMonth, readMapRequest } from "./map-request";

/** The person's calendar day every reading below is counted from. */
const TODAY = "2026-12-19";

const read = (text: string) => readMapRequest(text, TODAY);
const href = (text: string) => mapRequestHref(read(text));
const NOTHING = { layer: null, place: null, time: null, unreadPlace: null, unreadTime: null };

describe("the sentences the map is driven with", () => {
  it.each([
    [
      "parodyk projektus Vilniuje kovo mėnesį",
      "/dashboard/market-map?layer=projects&when=2027-03&country=LT&city=Vilnius",
    ],
    ["show demand for tilers in Germany", "/dashboard/market-map?layer=demand&country=DE"],
    ["kur dabar dirba mano žmonės", "/dashboard/market-map?layer=projects&when=now"],
    ["what is coming up next month", "/dashboard/market-map?when=2027-01"],
  ])("%s", (text, expected) => {
    expect(classifyIntent(text).intent).toBe("market-map");
    expect(href(text)).toBe(expected);
    expect(read(text).unreadPlace).toBeNull();
    expect(read(text).unreadTime).toBeNull();
  });
});

describe("the layer", () => {
  it.each([
    ["parodyk projektus žemėlapyje", "projects"],
    ["show projects on the map", "projects"],
    ["покажи проекты на карте", "projects"],
    ["Zeig die Projekte auf der Karte", "projects"],
    ["parodyk žemėlapyje, kur dirbu", "work"],
    ["show my work on the map", "work"],
    ["покажи на карте, где я работаю", "work"],
    ["Zeig auf der Karte, wo ich arbeite", "work"],
    ["kur didžiausia paklausa?", "demand"],
    ["show demand on the map", "demand"],
    ["покажи спрос на карте", "demand"],
    ["Zeig die Nachfrage auf der Karte", "demand"],
    ["parodyk žemėlapyje, kur trūksta darbuotojų", "demand"],
    ["parodyk žmones žemėlapyje", "supply"],
    ["show people on the map", "supply"],
    ["kur dirba mano komanda", "projects"],
    ["where are my people working", "projects"],
  ])("%s → %s", (text, layer) => {
    expect(read(text).layer).toBe(layer);
  });

  it("is not read where none is named", () => {
    expect(read("parodyk rinkos žemėlapį").layer).toBeNull();
    expect(read("show me the map").layer).toBeNull();
    expect(read("what is coming up next month").layer).toBeNull();
  });

  it("reads Swedish words in a Swedish sentence only", () => {
    expect(read("Visa projekt på kartan i Sverige")).toMatchObject({
      layer: "projects",
      place: { country: "SE", city: null },
    });
    // "folk" is people in Swedish and a kind of music anywhere else.
    expect(read("show folk on the map").layer).toBeNull();
  });
});

describe("the place", () => {
  it.each([
    ["parodyk projektus Vilniuje", { country: "LT", city: "Vilnius" }],
    ["parodyk projektus Kaune", { country: "LT", city: "Kaunas" }],
    ["show projects in Vilnius", { country: "LT", city: "Vilnius" }],
    ["Zeig meine Projekte in Berlin", { country: "DE", city: "Berlin" }],
    ["show people in Poland on the map", { country: "PL", city: null }],
    ["parodyk poreikius Vokietijoje", { country: "DE", city: null }],
    ["покажи проекты на карте в Германии", { country: "DE", city: null }],
    ["Toon projecten op de kaart in Duitsland", { country: "DE", city: null }],
    ["Pokaż projekty na mapie w Niemczech", { country: "DE", city: null }],
    ["Zeig die Nachfrage auf der Karte in Polen", { country: "PL", city: null }],
  ])("%s", (text, place) => {
    expect(read(text).place).toEqual(place);
    expect(read(text).unreadPlace).toBeNull();
  });

  it("reads any other country by its name in the language it is said in", () => {
    expect(read("parodyk projektus Italijoje").place).toEqual({ country: "IT", city: null });
    expect(read("покажи проекты в Италии").place).toEqual({ country: "IT", city: null });
    expect(read("Pokaż projekty na mapie na Ukrainie").place).toEqual({ country: "UA", city: null });
    expect(read("show projects in South Korea").place).toEqual({ country: "KR", city: null });
    expect(read("show projects in the United Kingdom").place).toEqual({ country: "GB", city: null });
    expect(read("show projects in the UK").place).toEqual({ country: "GB", city: null });
  });

  it("matches a word from its start, never a piece inside another word", () => {
    // "задание" holds "дани" (Denmark), "brigadas" holds "riga", "gražūs"
    // begins like Graz, Polish "wróć" begins like Wrocław.
    for (const text of [
      "покажи задание на карте",
      "parodyk brigadas žemėlapyje",
      "gražūs projektai žemėlapyje",
      "Wróć do mapy projektów",
    ]) {
      expect(read(text).place).toBeNull();
      expect(read(text).unreadPlace).toBeNull();
    }
  });

  it("never reads a two-letter code as a country", () => {
    // "IT" is a trade before it is Italy.
    expect(read("show demand in IT on the map")).toMatchObject({ layer: "demand", place: null, unreadPlace: "IT" });
  });
});

describe("the time", () => {
  it.each([
    ["projektai 2027 m. kovo mėnesį", "2027-03"],
    ["show projects in March 2025", "2025-03"],
    ["projects in May 2027", "2027-05"],
    ["projects 2027-03 on the map", "2027-03"],
    ["покажи проекты на карте в марте", "2027-03"],
    ["Pokaż projekty na mapie w marcu", "2027-03"],
    // No year said: the nearest such month, the coming one when equally far.
    ["show projects in June", "2027-06"],
    ["show projects in July", "2026-07"],
    ["show projects in December", "2026-12"],
    ["what is coming up next month", "2027-01"],
    ["kas numatoma kitą mėnesį", "2027-01"],
    ["what is planned this month", "2026-12"],
    ["kas buvo praeitą mėnesį", "2026-11"],
    ["kur dabar dirba mano žmonės", "now"],
    ["where are my people working today", "now"],
    ["planuojami projektai žemėlapyje", "planned"],
    ["upcoming projects on the map", "planned"],
    ["baigti projektai žemėlapyje", "past"],
    ["finished projects on the map", "past"],
  ])("%s → %s", (text, time) => {
    expect(read(text).time).toBe(time);
    expect(read(text).unreadTime).toBeNull();
  });

  it("counts next month across the year's end from the person's own day", () => {
    expect(readMapRequest("what is coming up next month", "2026-01-31").time).toBe("2026-02");
    expect(readMapRequest("what is coming up next month", "2026-12-01").time).toBe("2027-01");
    expect(readMapRequest("kas buvo praeitą mėnesį", "2026-01-15").time).toBe("2025-12");
  });

  it("does not take a short everyday word for a month", () => {
    expect(read("what may come on the map").time).toBeNull();
  });
});

describe("unknown stays unknown", () => {
  it("says back a place it could not read and opens the rest", () => {
    expect(read("parodyk projektus Šilutėje")).toEqual({ ...NOTHING, layer: "projects", unreadPlace: "Šilutėje" });
    expect(read("show projects in Narnia")).toEqual({ ...NOTHING, layer: "projects", unreadPlace: "Narnia" });
    expect(href("show projects in Narnia")).toBe("/dashboard/market-map?layer=projects");
  });

  it("chooses no country when two are named", () => {
    const asked = read("show projects in Germany and Poland");
    expect(asked.place).toBeNull();
    expect(asked.unreadPlace).toBe("Germany, Poland");
    expect(mapRequestHref(asked)).toBe("/dashboard/market-map?layer=projects");
  });

  it("says back a time the map has no choice for, and reads no phase past it", () => {
    expect(read("show projects on the map next week")).toEqual({ ...NOTHING, layer: "projects", unreadTime: "next week" });
    expect(read("projektai žemėlapyje 2025")).toEqual({ ...NOTHING, layer: "projects", unreadTime: "2025" });
    expect(read("kas numatyta rytoj žemėlapyje")).toEqual({ ...NOTHING, unreadTime: "rytoj" });
    expect(read("покажи проекты на карте на следующей неделе").unreadTime).toBe("следующей неделе");
  });

  it("is nothing for a sentence that only asks for the map", () => {
    for (const text of ["parodyk rinkos žemėlapį", "show me the map", "", "   "]) {
      expect(read(text)).toEqual(NOTHING);
      expect(isSpecificMapRequest(read(text))).toBe(false);
      expect(href(text)).toBe("/dashboard/market-map");
    }
  });

  it("is specific as soon as one thing was said, read or not", () => {
    expect(isSpecificMapRequest(read("show projects on the map"))).toBe(true);
    expect(isSpecificMapRequest(read("show the map next week"))).toBe(true);
    expect(isSpecificMapRequest(read("show the map in Narnia"))).toBe(true);
  });
});

describe("which sentences the map answers", () => {
  it.each([
    // The map named beside what it should show.
    "parodyk projektus žemėlapyje",
    "parodyk žemėlapyje, kur dirbu",
    "show projects on the map",
    "show my work on the map",
    "покажи проекты на карте",
    "Zeig die Projekte auf der Karte",
    "Toon projecten op de kaart",
    "Pokaż projekty na mapie",
    "Visa projekt på kartan",
    // Where the team works.
    "kur dabar dirba mano žmonės",
    "kur dirba mano komanda",
    "where are my people working",
    "где работают мои люди",
    "Wo arbeiten meine Leute",
    "Waar werken mijn mensen",
    "Gdzie pracują moi ludzie",
    // The market's demand, asked to be shown.
    "show demand for tilers in Germany",
    "kur didžiausia paklausa?",
    "покажи спрос на плиточников в Германии",
    "Zeig die Nachfrage nach Fliesenlegern in Polen",
    // What is ahead, by month.
    "what is coming up next month",
    "kas numatoma kitą mėnesį",
    "что запланировано на следующий месяц",
    // The list of projects, asked for a place or a month.
    "parodyk projektus Vilniuje kovo mėnesį",
    "mano projektai Vilniuje",
    "show projects in March 2025",
    "Zeig meine Projekte in Berlin",
    "покажи проекты в Италии",
  ])("%s", (text) => {
    expect(classifyIntent(text).intent).toBe("market-map");
  });

  it("leaves the list of projects where it was when no place or month is named", () => {
    for (const text of ["kur mano projektai?", "parodyk projektus", "mano projektai", "show my projects"]) {
      expect(classifyIntent(text).intent).toBe("projects");
      expect(namesMapPlaceOrMonth(text)).toBe(false);
    }
    // "Now" is a moment, not a month: the list still answers it.
    expect(namesMapPlaceOrMonth("show my projects now")).toBe(false);
    expect(namesMapPlaceOrMonth("mano projektai Vilniuje")).toBe(true);
    expect(namesMapPlaceOrMonth("show projects in March")).toBe(true);
  });

  it("does not take a project mentioned in passing for a request to see the list", () => {
    // One project, in the Lithuanian locative: a work note, not a list.
    expect(classifyIntent("Oslo projekte su Darbuotoju Nr. 1 armavome pamatus").intent).not.toBe("market-map");
  });

  it("leaves the neighbouring sentences with their own answers", () => {
    expect(classifyIntent("kur dabar dirbu").intent).toBe("current-work");
    expect(classifyIntent("Zeig meine Karte").intent).toBe("player-card");
    expect(classifyIntent("Parodyk mano komandą").intent).toBe("my-team");
    expect(classifyIntent("Parodyk rinkos žemėlapį").intent).toBe("market-map");
    // "On the map" beside a real question does not take the question over.
    expect(classifyIntent("am I visible on the map").intent).not.toBe("market-map");
    // A need stated is a need, not a request to see the market's.
    expect(classifyIntent("we have demand for five welders").intent).not.toBe("market-map");
    // A day or a week ahead is the person's own agenda.
    expect(classifyIntent("kas suplanuota rytoj?").intent).not.toBe("market-map");
  });
});
