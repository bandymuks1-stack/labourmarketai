import { describe, expect, it } from "vitest";
import { detectHeaderLanguage, mapHeaderRow } from "./parse-tabular";
import { extractSourceTimeCues, periodWordsIn } from "./time-semantics";

describe("a Danish or Swedish hour table is read by its own headers", () => {
  it.each([
    ["da", ["Medarbejder", "Byggeplads", "Dato", "Timer", "Beskrivelse"]],
    ["sv", ["Medarbetare", "Arbetsplats", "Datum", "Timmar", "Beskrivning"]],
    ["sv", ["Anställd", "Plats", "Datum", "Arbetstimmar", "Utfört arbete"]],
  ])("%s %j", (language, headers) => {
    expect(mapHeaderRow(headers)).toEqual({ personLabel: 0, projectLabel: 1, workDate: 2, hours: 3, workText: 4 });
    expect(detectHeaderLanguage(headers)).toBe(language);
  });

  it("reads a period from … to", () => {
    expect(mapHeaderRow(["Navn", "Fra", "Til", "Timer"])).toEqual({ personLabel: 0, periodStart: 1, periodEnd: 2, hours: 3 });
    expect(mapHeaderRow(["Namn", "Från", "Till", "Timmar"])).toEqual({ personLabel: 0, periodStart: 1, periodEnd: 2, hours: 3 });
  });

  it("keeps the language of the other tables", () => {
    expect(detectHeaderLanguage(["Medewerker", "Locatie", "Datum", "Uren"])).toBe("nl");
    expect(detectHeaderLanguage(["Mitarbeiter", "Baustelle", "Datum", "Stunden"])).toBe("de");
    expect(detectHeaderLanguage(["Darbuotojas", "Objektas", "Data", "Valandos"])).toBe("lt");
    expect(detectHeaderLanguage(["Datum"])).toBeNull();
  });

  it("reads the period a figure stands for", () => {
    for (const text of ["37 timer om ugen", "40 timmar i veckan", "40 timmar per vecka"]) {
      expect(JSON.stringify(extractSourceTimeCues(text)), text).toContain('"week"');
    }
    expect(periodWordsIn("3 måneder")).toBe("maneder");
    expect(periodWordsIn("dirbo ar nedirbo")).toBeNull();
  });
});
