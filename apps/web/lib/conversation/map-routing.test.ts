/**
 * WHICH SENTENCES REACH THE MAP (FN-12.1) — and which never leave the route
 * they had.
 *
 * The rule under test: the map does not take a sentence away from a route
 * that worked before. A sentence that NAMES THE MAP may win; a sentence
 * without a map word reaches the map only when no other rule claimed it; a
 * list of projects goes to the map only when it is asked by place.
 *
 * Every sentence an independent review found on the wrong route is pinned
 * here with the route it had before the feature.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { classifyIntent } from "./intent-router";
import { readMapRequest } from "./map-request";

const WEB = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const source = (...path: string[]) => readFileSync(join(WEB, ...path), "utf8");
const route = (text: string) => classifyIntent(text).intent;

describe("a sentence that names the map", () => {
  it.each([
    "parodyk projektus žemėlapyje",
    "parodyk žemėlapyje, kur dirbu",
    "parodyk žemėlapyje, kur dabar dirba mano žmonės",
    "show projects on the map",
    "show my work on the map",
    "show demand on the map",
    "where are my people working on the map",
    "покажи проекты на карте",
    "покажи спрос на карте",
    "покажи на карте, где работают мои люди",
    "Zeig die Projekte auf der Karte",
    "Zeig die Nachfrage auf der Karte",
    "Toon projecten op de kaart",
    "Toon de vraag naar lassers op de kaart",
    "Waar werken mijn mensen nu op de kaart",
    "Pokaż projekty na mapie",
    "Pokaż zapotrzebowanie na mapie",
    "Visa projekt på kartan",
    "Parodyk rinkos žemėlapį",
    "show me the map",
  ])("%s", (text) => {
    expect(route(text)).toBe("market-map");
  });

  it("keeps the route the sentence had, for the rules about whose thing it is", () => {
    // People of an organization, asked on the map: the map answers, and the
    // question is still about an organization's people.
    expect(classifyIntent("parodyk mano darbuotojus žemėlapyje")).toMatchObject({
      intent: "market-map",
      before: "who-available",
    });
    expect(classifyIntent("parodyk projektus žemėlapyje")).toMatchObject({ intent: "market-map", before: "projects" });
    // Nothing else claimed it: there is no route before.
    expect(classifyIntent("show demand on the map").before).toBeUndefined();
    expect(classifyIntent("Parodyk rinkos žemėlapį").before).toBeUndefined();
    expect(classifyIntent("parodyk projektus").before).toBeUndefined();
  });

  it("does not take the person's card for the map", () => {
    // "Kaart", "Karte" and "карта" are the card too.
    expect(route("Ik heb een vraag over de gegevens op de kaart")).toBe("unknown");
    expect(route("Staat mijn werkervaring op de kaart?")).toBe("experiences");
    expect(route("Zeig meine Karte")).toBe("player-card");
    for (const text of [
      "Ik heb een vraag over de gegevens op de kaart",
      "Staat mijn werkervaring op de kaart?",
      "Was steht auf der Karte?",
      "Что указано на карте?",
    ]) {
      expect(route(text)).not.toBe("market-map");
    }
  });

  it("does not let a passing mention of the map take a real question over", () => {
    expect(route("am I visible on the map")).not.toBe("market-map");
    // The route each of these had, at any weight.
    expect(route("Add your country in your profile to appear on the map.")).toBe("profile");
    expect(route("Proszę dodać swój kraj w profilu, aby pojawić się na mapie.")).toBe("profile");
    expect(route("Lägg till ditt land i profilen för att synas på kartan.")).toBe("profile");
    // With nothing else understood, the mention opens the map.
    for (const text of ["show me on the map", "Your signals on the map", "Państwa sygnały na mapie"]) {
      expect(classifyIntent(text)).toMatchObject({ intent: "market-map", score: 4 });
    }
  });
});

describe("a sentence without a map word keeps the route it had", () => {
  it.each([
    // People, not "my work".
    ["kur dirba mano darbuotojai", "who-available"],
    // A verb of asking is not the market's demand.
    ["Где можно спросить про отпуск?", "admin-requests"],
    ["Wo kann ich nachfragen?", "unknown"],
    ["Gdzie popytać o pracę?", "find-work"],
    ["What documents do German employers demand?", "documents"],
    // Finding people, a schedule.
    ["Kur rasti darbuotojų, kurie dirba su plytelėmis?", "who-available"],
    ["Where do I find people who work with tiles?", "find-workers"],
    ["Where is the team work schedule?", "unknown"],
    // The organization's own needs.
    ["Jakie mamy otwarte zapotrzebowania?", "candidates"],
    ["Pokaż nasze zapotrzebowania", "candidates"],
    // Absences, the calendar, meetings.
    ["What absences are planned next month?", "absences"],
    ["Kas suplanuota mano kalendoriuje kitą mėnesį?", "calendar-view"],
    ["What meetings are planned next month?", "unknown"],
    // The demand for managers of projects: the route it had.
    ["show demand for project managers in Germany", "projects"],
    ["kokia projektų vadovų paklausa Vokietijoje", "projects"],
    // Neighbours.
    ["kur dabar dirbu", "current-work"],
    ["Parodyk mano komandą", "my-team"],
  ])("%s → %s", (text, intent) => {
    expect(route(text)).toBe(intent);
  });

  it("leaves \"where do my people work\" where it was", () => {
    // The map's projects layer spans every organization the person can read
    // and cannot be bound to the active one, so this question is not sent to
    // it without the map being named.
    for (const [text, intent] of [
      ["kur dabar dirba mano žmonės", "unknown"],
      ["where are my people working", "unknown"],
      ["kur dirba mano komanda", "my-team"],
      ["where does my team work", "my-team"],
      ["где работают мои люди", "unknown"],
      ["Wo arbeiten meine Leute", "unknown"],
      ["Waar werken mijn mensen", "unknown"],
      ["Gdzie pracują moi ludzie", "unknown"],
    ] as const) {
      expect(route(text)).toBe(intent);
    }
  });

  it("does not read a need stated, or a day ahead, as a request for the map", () => {
    expect(route("we have demand for five welders")).not.toBe("market-map");
    expect(route("kas suplanuota rytoj?")).not.toBe("market-map");
  });
});

describe("what nothing else claimed", () => {
  it.each([
    // The market's demand, asked to be shown.
    "show demand for tilers in Germany",
    "show demand in Germany",
    "kur didžiausia paklausa?",
    "parodyk paklausą Vokietijoje",
    "покажи спрос на плиточников в Германии",
    "Zeig die Nachfrage nach Fliesenlegern in Polen",
    // What is ahead, by month.
    "what is coming up next month",
    "what's planned for next month",
    "kas numatoma kitą mėnesį",
    "kas kitą mėnesį numatoma",
    "kas numatoma liepos mėnesį",
    "что запланировано на следующий месяц",
    "Was ist für nächsten Monat geplant",
    "Was steht nächsten Monat an",
    "wat is gepland voor volgende maand",
    "co jest zaplanowane na przyszły miesiąc",
  ])("%s", (text) => {
    const match = classifyIntent(text);
    expect(match.intent).toBe("market-map");
    // A fallback: read only because no rule claimed the sentence.
    expect(match.score).toBe(8);
    expect(match.before).toBeUndefined();
  });
});

describe("the list of projects", () => {
  it.each([
    "parodyk projektus Vilniuje kovo mėnesį",
    "mano projektai Vilniuje",
    "Parodyk mano projektus Vilniuje",
    "Zeig meine Projekte in Berlin",
    "покажи проекты в Италии",
    "show projects in paris",
    "parodyk projektus rygoje",
    "show projects in Berlin and Munich",
    // A where-question about a month.
    "kur mano projektai kovo mėnesį",
  ])("%s → the map, and the route before stays the list", (text) => {
    expect(classifyIntent(text)).toMatchObject({ intent: "market-map", before: "projects" });
  });

  it.each([
    // No place and no month.
    "kur mano projektai?",
    "parodyk projektus",
    "mano projektai",
    "show my projects",
    "show my projects now",
    // A month alone is still the list.
    "mano projektai kovo mėnesį",
    "show projects in March 2025",
    "parodyk baigtus projektus kovo mėnesį",
    // A person, an owner, a name that begins like a place or a month.
    "Покажи проекты Даниила",
    "Покажи проекты Германа",
    "Parodyk projektus, kuriuose dirba Gražina",
    "Parodyk Lietuvos geležinkelių projektus",
    "Покажи проекты Мартина",
    // One project, not the list.
    "Pokaż status projektu w Berlinie",
  ])("%s → the list", (text) => {
    const match = classifyIntent(text);
    expect(match.intent).toBe("projects");
    expect(match.before).toBeUndefined();
  });

  it("does not take a project mentioned in passing for a request to see the list", () => {
    // One project, in the Lithuanian locative: a work note, not a list.
    expect(route("Oslo projekte su Darbuotoju Nr. 1 armavome pamatus")).not.toBe("market-map");
  });

  it("reads the sentence the same whatever its capitals", () => {
    for (const text of ["show projects in Paris", "parodyk projektus Rygoje", "mano projektai vilniuje"]) {
      expect(route(text)).toBe(route(text.toLowerCase()));
      expect(readMapRequest(text, "2026-12-19").place).toEqual(readMapRequest(text.toLowerCase(), "2026-12-19").place);
    }
  });
});

describe("the conversation acts on the reading (source)", () => {
  const chat = source("components", "app", "conversation", "chat", "conversation-chat.tsx");

  it("opens the map only through the one rule, after the line is shown", () => {
    const handler = chat.slice(chat.indexOf("marketMap: () => {"), chat.indexOf("activityCentre: () =>"));
    expect(handler).toContain("readMapRequest(text, todayIso())");
    // One push, and it is conditional on the rule AND on no workspace map on
    // screen taking the request in place (World State, `update_map`).
    expect(handler.match(/router\.push\(/g)).toHaveLength(1);
    expect(handler.match(/showOnMap\(/g)).toHaveLength(1);
    expect(handler).toMatch(
      /if \(opensMapAtOnce\(asked, source\) && worldRef\.current\?\.showOnMap\(asked\) !== true\) \{\s*router\.push\(href as "\/dashboard"\);\s*\}/,
    );
    // The line and the chip come first, whatever the rule says.
    expect(handler.indexOf("assistant(line, [{ id: `link:${href}`")).toBeGreaterThan(-1);
    expect(handler.indexOf("assistant(line, [{ id: `link:${href}`")).toBeLessThan(handler.indexOf("opensMapAtOnce("));
  });

  it("knows a route the model proposed from one the person typed", () => {
    expect(chat).toMatch(/const source: MapRequestSource = proposedByModel \? "model" : "typed";/);
    expect(chat).toMatch(/let proposedByModel = false;/);
    // Set in the model's answer, before any of its routes is dispatched.
    const model = chat.slice(chat.indexOf("proposeUnderstandingAction({ sentence: text, locale, identity })"));
    const set = model.indexOf("proposedByModel = true;");
    expect(set).toBeGreaterThan(-1);
    expect(set).toBeLessThan(model.indexOf("dispatchIntent("));
    // Never set on the typed path.
    expect(chat.match(/proposedByModel = true;/g)).toHaveLength(1);
  });

  it("asks whose space the sentence belongs to by the route it had before the map", () => {
    expect(chat).toContain(
      'const routedBefore = routedIntent === "market-map" ? classifyIntent(sent).before : undefined;',
    );
    // Checked first, and never for a turn that continues an earlier goal.
    expect(chat).toMatch(
      /if \(!continuing && routedBefore && crossSpaceAnswered\(routedBefore\)\) return;\s*if \(crossSpaceAnswered\(intent\)\) return;/,
    );
  });
});

describe("the way back from a project (source)", () => {
  const page = source("app", "[locale]", "dashboard", "projects", "[id]", "page.tsx");
  const panel = source("components", "app", "worker-project-panel.tsx");

  it("is drawn only for a person who came from the map, in both views", () => {
    expect(page).toMatch(/const cameFrom = worldBack\(/);
    expect(page).toMatch(/const mapLink = cameFrom\s*\?[\s\S]{0,200}?: undefined;/);
    // The manager's header and the worker's panel both draw it conditionally.
    expect(page).toMatch(/\{mapLink \? \(\s*<Link\s+href=\{mapLink\.href\}/);
    expect(panel).toMatch(/\{mapLink \? \(\s*<Link\s+href=\{mapLink\.href\}/);
    expect(page).toMatch(/<WorkerProjectPanel[^>]*mapLink=\{mapLink\}/);
    // Never a link built without the carried view.
    expect(page).not.toContain("worldBackHref");
  });

  it("is carried on by the page's own area links", () => {
    const areaHref = page.slice(page.indexOf("const areaHref ="), page.indexOf("const AREA_TONES"));
    expect(areaHref).toContain("carryWorldBack(");
    expect(areaHref).toContain("cameFrom,");
    expect(areaHref).toContain("?area=");
  });
});

describe("the map leaves a place it no longer shows (source)", () => {
  const discovery = source("components", "app", "market-map", "world-discovery.tsx");
  const map = source("components", "app", "market-map", "market-map.tsx");

  it("takes the place out of the address when the view leaves it", () => {
    expect(map).toContain("onFocusLeft");
    expect(map).toMatch(/focusHeldRef\.current = null;\s*focusLeftRef\.current\?\.\(\);/);
    expect(discovery).toContain("onFocusLeft={leavePlace}");
    const leave = discovery.slice(discovery.indexOf("const leavePlace = useCallback("), discovery.indexOf("const chooseLayer"));
    expect(leave).toContain("setPlace(null);");
    expect(leave).toContain("keepInAddress(WORLD_COUNTRY_PARAM, null);");
    expect(leave).toContain("keepInAddress(WORLD_CITY_PARAM, null);");
    // The link back a project carries is built from the same state.
    expect(discovery).toMatch(/withWorldBack\(`\/dashboard\/projects\/\$\{projectId\}`, \{ layer: layerKey, time, place \}\)/);
  });

  it("reads the address against the person's own day", () => {
    expect(discovery).toMatch(/readWorldAddress\(new URLSearchParams\(window\.location\.search\), personCalendarDay\(\)\)/);
  });
});
