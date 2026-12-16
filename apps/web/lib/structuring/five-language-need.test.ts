import { describe, expect, it } from "vitest";
import { inKnownNeedWords, isFiveLanguageNeed } from "./five-language-need";
import { countPeopleInNeed, structureNeed } from "./structure-need";

describe("a need written in Danish, Norwegian, Latvian, Estonian or Ukrainian fills the form", () => {
  it.each([
    ["vi søger 5 svejsere i København", "welder", "DK", 5],
    ["jeg trenger 2 elektrikere i Oslo", "electrician", "NO", 2],
    ["vajag 5 metinātājus Rīgā", "welder", "LV", 5],
    ["vajame 5 keevitajat Tallinnas", "welder", "EE", 5],
    ["потрібні 5 зварювальників у Варшаві", "welder", "PL", 5],
    ["har brug for 10 lagermedarbejdere", "warehouse_worker", null, 10],
    ["trenger 10 lagerarbeidere", "warehouse_worker", null, 10],
    ["vajag 10 noliktavas darbiniekus", "warehouse_worker", null, 10],
    ["vajame 10 laotöötajat", "warehouse_worker", null, 10],
    ["потрібні 10 працівників складу", "warehouse_worker", null, 10],
    ["søger 2 tømrere i Aarhus", "carpenter", "DK", 2],
    ["потрібні 3 водії вантажівок", "truck_driver_c", null, 3],
    ["vajag 4 cilvēkus", null, null, 4],
  ])("%s", (description, workType, country, teamSize) => {
    expect(structureNeed({ description })).toMatchObject({ workType, country, teamSize });
    expect(countPeopleInNeed({ description })).toBe(teamSize);
  });

  it.each([
    ["vi søger 3 murere i Danmark hurtigst muligt, bolig inkluderet", "urgent", "provided_free"],
    ["vajan 2 elektrikut Eestisse kiiresti, majutus tasuta", "urgent", "provided_free"],
    ["потрібно 3 муляри в Німеччині терміново, житло безкоштовне", "urgent", "provided_free"],
    ["мені потрібні 4 штукатури, без житла", null, "not_provided"],
    ["søker 6 renholdere i Trondheim neste uke", "this_week", null],
  ])("when and housing: %s", (description, startPeriod, accommodation) => {
    expect(structureNeed({ description })).toMatchObject({ startPeriod, accommodation });
  });

  it("years of experience are never a headcount", () => {
    for (const description of [
      "vi søger en svejser med 5 års erfaring",
      "meklējam metinātāju ar 3 gadu pieredzi, Vācijā",
      "потрібен зварювальник, 5 років досвіду",
    ]) {
      expect(structureNeed({ description }).teamSize, description).toBeNull();
    }
  });

  it("reads the fields of the form separately", () => {
    expect(structureNeed({ role: "svejser", description: "vi søger 2 svejsere", location: "Tyskland" })).toMatchObject({
      workType: "welder",
      country: "DE",
      teamSize: 2,
    });
  });

  it("another language's need is not one of the five", () => {
    for (const s of [
      "Reikia 4 suvirintojų Vokietijoje",
      "We need 3 welders in Germany",
      "Нужны 5 сварщиков в Германии",
      "Wir suchen 5 Maler in Köln",
      "Potrzebujemy 3 spawaczy w Gdańsku",
      "Wij zoeken 2 lassers",
      "Vi behöver 5 svetsare i Malmö",
    ]) {
      expect(isFiveLanguageNeed(s), s).toBe(false);
    }
  });

  it("is quiet about text it does not know", () => {
    expect(inKnownNeedWords("Green Tower")).toBe("Green Tower");
  });
});
