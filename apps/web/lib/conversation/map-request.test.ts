import { describe, expect, it } from "vitest";

import { classifyIntent } from "./intent-router";
import {
  isSpecificMapRequest,
  mapPlaceAndMonthSaid,
  mapRequestHref,
  opensMapAtOnce,
  readMapRequest,
} from "./map-request";

/** The person's calendar day every reading below is counted from. */
const TODAY = "2026-12-19";

const read = (text: string) => readMapRequest(text, TODAY);
const href = (text: string) => mapRequestHref(read(text));
const NOTHING = { layer: null, place: null, placeName: null, time: null, unreadPlace: null, unreadTime: null };

describe("the sentences the map is driven with", () => {
  it.each([
    [
      "parodyk projektus Vilniuje kovo mėnesį",
      "/dashboard/market-map?layer=projects&when=2027-03&country=LT&city=vilnius",
    ],
    ["show demand for tilers in Germany", "/dashboard/market-map?layer=demand&country=DE"],
    ["parodyk žemėlapyje, kur dabar dirba mano žmonės", "/dashboard/market-map?layer=projects&when=now"],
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
    // "Mano darbuotojai" are people, not "mano darbas".
    ["parodyk mano darbuotojus žemėlapyje", "supply"],
    ["mano darbuotojai žemėlapyje", "supply"],
    ["kur dirba mano darbuotojai", "projects"],
    ["parodyk mano darbą žemėlapyje", "work"],
    ["kur mano darbai žemėlapyje", "work"],
    // The demand is asked first: managers of projects are not the projects.
    ["show demand for project managers in Germany", "demand"],
    ["kokia projektų vadovų paklausa Vokietijoje", "demand"],
    ["kur dirba mano komanda", "projects"],
    ["where are my people working", "projects"],
  ])("%s → %s", (text, layer) => {
    expect(read(text).layer).toBe(layer);
  });

  it("reads the demand by its noun, never by a verb of asking", () => {
    for (const text of [
      "Где можно спросить про отпуск?",
      "Wo kann ich nachfragen?",
      "Gdzie popytać o pracę?",
      "What documents do German employers demand?",
      "Ik heb een vraag over de gegevens op de kaart",
    ]) {
      expect(read(text).layer).not.toBe("demand");
    }
    for (const text of ["покажи спрос на карте", "где спрос на сварщиков", "Toon de vraag naar lassers op de kaart"]) {
      expect(read(text).layer).toBe("demand");
    }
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
    ["parodyk projektus Vilniuje", { country: "LT", city: "vilnius" }],
    ["parodyk projektus Kaune", { country: "LT", city: "kaunas" }],
    ["show projects in Vilnius", { country: "LT", city: "vilnius" }],
    ["Zeig meine Projekte in Berlin", { country: "DE", city: "berlin" }],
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

  it("writes the city back as the person's language names it", () => {
    expect(read("parodyk projektus Vilniuje").placeName).toBe("Vilnius");
    expect(read("show projects in munich").placeName).toBe("München");
    expect(read("parodyk poreikius Vokietijoje").placeName).toBeNull();
  });

  it("reads a place the same in any capitals", () => {
    for (const [lower, upper] of [
      ["show projects in vilnius", "show projects in Vilnius"],
      ["show projects in paris", "show projects in Paris"],
      ["parodyk projektus rygoje", "parodyk projektus Rygoje"],
      ["show demand in germany", "show demand in Germany"],
      ["покажи проекты в италии", "покажи проекты в Италии"],
    ]) {
      expect(read(lower).place).not.toBeNull();
      expect(read(lower)).toEqual(read(upper));
      expect(classifyIntent(lower).intent).toBe(classifyIntent(upper).intent);
    }
  });

  it("takes a name for a place only where a sentence puts a place", () => {
    // A person, an owner, a month-like name: none stands where a place stands.
    for (const text of [
      "Покажи проекты Даниила",
      "Покажи проекты Германа",
      "Parodyk projektus, kuriuose dirba Gražina",
      "Parodyk Lietuvos geležinkelių projektus",
      "Покажи проекты Мартина",
    ]) {
      expect(read(text)).toEqual({ ...NOTHING, layer: "projects" });
      expect(mapPlaceAndMonthSaid(text)).toEqual({ place: false, month: false });
    }
  });

  it("keeps the country and chooses no city when two cities of it are named", () => {
    expect(read("show projects in Berlin and Munich")).toEqual({
      ...NOTHING,
      layer: "projects",
      place: { country: "DE", city: null },
    });
    expect(read("parodyk projektus Vilniuje ir Kaune").place).toEqual({ country: "LT", city: null });
  });

  it("reads a country written as its letters, and never a trade's letters", () => {
    expect(read("show demand in the US").place).toEqual({ country: "US", city: null });
    expect(read("show demand in DE").place).toEqual({ country: "DE", city: null });
    expect(read("show projects in the UK").place).toEqual({ country: "GB", city: null });
    // "IT" is a trade before it is Italy: no place, and nothing to say back.
    expect(read("show demand in IT on the map")).toEqual({ ...NOTHING, layer: "demand" });
    // Small words are never a country's letters.
    expect(read("show projects in it").place).toBeNull();
    expect(read("show projects in de kaart").place).toBeNull();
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
    // No year said and no direction: the nearest such month, the coming one
    // when equally far.
    ["show projects in June", "2027-06"],
    ["show projects in July", "2026-07"],
    ["show projects in December", "2026-12"],
    // A direction said: what is planned is ahead, what is over is behind.
    ["kas numatoma liepos mėnesį", "2027-07"],
    ["what is planned in July", "2027-07"],
    ["planned projects in November on the map", "2027-11"],
    ["parodyk baigtus projektus kovo mėnesį", "2026-03"],
    ["finished projects in March on the map", "2026-03"],
    ["where did I work in March", "2026-03"],
    ["what was planned in December", "2026-12"],
    // A date names its month.
    ["show projects for 2027-03-15", "2027-03"],
    ["projektai žemėlapyje 2026-11-02", "2026-11"],
    ["покажи проекты на карте в мае", "2027-05"],
    ["покажи проекты на карте за май 2026", "2026-05"],
    ["Waar werken mijn mensen nu op de kaart", "now"],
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

  it("reads Dutch \"nu\" in a Dutch sentence only", () => {
    expect(read("Toon projecten nu op de kaart").time).toBe("now");
    // Lithuanian "nu" is a filler.
    expect(read("nu, parodyk projektus žemėlapyje").time).toBeNull();
  });

  it("does not take a person for a month", () => {
    expect(read("Покажи проекты Мартина на карте").time).toBeNull();
    expect(read("Покажи проекты Марта на карте").time).toBeNull();
    expect(read("покажи проекты на карте в марте").time).toBe("2027-03");
  });
});

describe("unknown stays unknown", () => {
  it("says back a place it could not read and opens the rest", () => {
    expect(read("parodyk projektus Šilutėje")).toEqual({ ...NOTHING, layer: "projects", unreadPlace: "Šilutėje" });
    expect(read("show projects in Narnia")).toEqual({ ...NOTHING, layer: "projects", unreadPlace: "Narnia" });
    expect(href("show projects in Narnia")).toBe("/dashboard/market-map?layer=projects");
    // Capitals decide nothing here either.
    expect(read("show projects in narnia").unreadPlace).toBe("narnia");
    expect(read("parodyk projektus šilutėje").unreadPlace).toBe("šilutėje");
  });

  it("says back no word that is not a place somebody asked about", () => {
    for (const text of [
      "Zeig Projekte in Vollzeit auf der Karte",
      "Zeig die Leute in Urlaub auf der Karte",
      "show projects in progress on the map",
      "parodyk projektus rinkoje žemėlapyje",
    ]) {
      expect(read(text).unreadPlace).toBeNull();
    }
    // A sentence about neither the map nor a layer says nothing back at all.
    expect(read("Wer ist in Elternurlaub?")).toEqual(NOTHING);
    expect(read("I am in Narnia")).toEqual(NOTHING);
  });

  it("says back a month the time layer does not offer", () => {
    expect(read("show projects in March 2090 on the map")).toEqual({
      ...NOTHING,
      layer: "projects",
      unreadTime: "March 2090",
    });
    expect(read("projects 2090-03 on the map").unreadTime).toBe("2090-03");
    expect(read("projects 2021-12-01 on the map").unreadTime).toBe("2021-12-01");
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

describe("when the map opens by itself", () => {
  it("opens at once for a typed request read in full", () => {
    expect(opensMapAtOnce(read("parodyk projektus Vilniuje kovo mėnesį"), "typed")).toBe(true);
    expect(opensMapAtOnce(read("show demand on the map"), "typed")).toBe(true);
  });

  it("waits when a word was said back, so the line can be read", () => {
    expect(opensMapAtOnce(read("show projects in Narnia"), "typed")).toBe(false);
    expect(opensMapAtOnce(read("show projects on the map next week"), "typed")).toBe(false);
    expect(opensMapAtOnce(read("show projects in Germany and Poland"), "typed")).toBe(false);
  });

  it("offers and never follows what the model proposed", () => {
    expect(opensMapAtOnce(read("parodyk projektus Vilniuje kovo mėnesį"), "model")).toBe(false);
    expect(opensMapAtOnce(read("show demand on the map"), "model")).toBe(false);
  });

  it("does not open for a sentence that asks for the map and nothing more", () => {
    expect(opensMapAtOnce(read("show me the map"), "typed")).toBe(false);
  });
});

describe("a place and a month said, for the list of projects", () => {
  it("counts a place only where a sentence puts one", () => {
    expect(mapPlaceAndMonthSaid("mano projektai Vilniuje")).toEqual({ place: true, month: false });
    expect(mapPlaceAndMonthSaid("show projects in Germany")).toEqual({ place: true, month: false });
    expect(mapPlaceAndMonthSaid("show my projects")).toEqual({ place: false, month: false });
    // The country's own name beside the list is an owner as often as a place.
    expect(mapPlaceAndMonthSaid("Lietuva projektai")).toEqual({ place: false, month: false });
  });

  it("counts a month only when it is said as a month", () => {
    expect(mapPlaceAndMonthSaid("mano projektai kovo mėnesį")).toEqual({ place: false, month: true });
    expect(mapPlaceAndMonthSaid("show projects in March")).toEqual({ place: false, month: true });
    expect(mapPlaceAndMonthSaid("projects 2027-03")).toEqual({ place: false, month: true });
    expect(mapPlaceAndMonthSaid("show my projects next month")).toEqual({ place: false, month: true });
    // "Now" is a moment, not a month.
    expect(mapPlaceAndMonthSaid("show my projects now")).toEqual({ place: false, month: false });
  });
});
