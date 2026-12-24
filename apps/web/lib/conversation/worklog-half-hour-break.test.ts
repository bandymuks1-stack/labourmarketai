import { describe, expect, it } from "vitest";
import { extractWorkLog } from "./worklog-extract";

const read = (said: string) => {
  const log = extractWorkLog(said, "2026-12-24");
  return [log.breakMinutes, log.workedMinutes];
};

describe("half an hour of break said in words is taken off the day", () => {
  it.each([
    "Dirbau nuo 7 iki 15, pusvalandžio pertrauka",
    "Dirbau nuo 7 iki 15 su pusvalandžio pertrauka",
    "Dirbau nuo 7 iki 15, pietų pertrauka pusvalandis",
    "Dirbau nuo 7 iki 15, pusės valandos pertrauka",
    "I worked from 7 to 15 with half an hour break",
    "I worked from 7 to 15, half-hour lunch break",
    "Работал с 7 до 15, полчаса перерыв",
    "Ich arbeitete von 7 bis 15, halbe Stunde Pause",
    "Pracowałem od 7 do 15, pół godziny przerwy",
    "Ik werkte van 7 tot 15, half uur pauze",
    "Jag svetsade från 7 till 15, en halvtimmes rast",
    "Fra 7 til 15 svejsede jeg, en halv times pause",
    "Fra 7 til 15 svejsede jeg med en halv time pause",
  ])("%s", (said) => {
    expect(read(said)).toEqual([30, 450]);
  });

  it.each([
    ["Dirbau nuo 7 iki 15, 1 val. pertrauka", [60, 420]],
    ["I worked from 7 to 15, 30 minutes break", [30, 450]],
    ["Dirbau nuo 7 iki 15, pusvalandį kroviau paletes", [0, 480]],
    ["I worked from 7 to 15, half an hour of cleaning", [0, 480]],
    ["Dirbau nuo 7 iki 15", [0, 480]],
    ["I worked from 7 to 15, cleaned for half an hour before lunch", [0, 480]],
    ["I worked from 7 to 15, after lunch half an hour of cleaning", [0, 480]],
    ["Dirbau nuo 7 iki 15, po pietų pusvalandį valiau", [0, 480]],
    ["I worked from 7 to 15, finished lunch half an hour ago", [0, 480]],
    ["Dirbau nuo 7 iki 15, pertrauka pusvalandžiu vėliau", [0, 480]],
    ["I worked from 7 to 15, lunch half an hour.", [30, 450]],
    ["Dirbau nuo 7 iki 15, pusvalandį prieš pietus valiau", [0, 480]],
    ["Fra 7 til 15 svejsede jeg, gjorde rent en halv time efter frokost", [0, 480]],
    ["Ich arbeitete von 7 bis 15, nach der Pause halbe Stunde gefegt", [0, 480]],
    ["Dirbau nuo 7 iki 15, pusvalandžio pietų pertrauka", [30, 450]],
    ["I worked from 7 to 15, half an hour unpaid break", [30, 450]],
    ["I worked from 7 to 15; I did not take a one-and-a-half-hour break", [0, 480]],
    ["I worked from 7 to 15; I did not take a one and a half hour break", [0, 480]],
    ["I worked from 7 to 15 without two and a half hour breaks", [0, 480]],
    ["I worked from 7 to 15; half an hour break was not taken", [0, 480]],
    ["I worked from 7 to 15, the half-hour break wasn't taken", [0, 480]],
    ["I worked from 7 to 15, half an hour break was not paid", [30, 450]],
    ["I worked from 7 to 15, half an hour break and did not leave early", [30, 450]],
    ["Ich arbeitete von 7 bis 15, halbe Stunde Pause nicht bezahlt", [30, 450]],
    ["I worked from 7 to 15, no overtime but half an hour break", [30, 450]],
    ["I worked from 7 to 15, not only a half hour break but also a walk", [30, 450]],
  ])("%s", (said, expected) => {
    expect(read(said)).toEqual(expected);
  });

  it.each([
    "I worked from 7 to 15, no half hour break",
    "I worked from 7 to 15 without a half hour break",
    "I worked from 7 to 15, I did not take a half hour break",
    "Dirbau nuo 7 iki 15 be pusvalandžio pertraukos",
    "Dirbau nuo 7 iki 15, pusvalandžio pertraukos nebuvo",
    "Работал с 7 до 15 без получасового перерыва",
    "Ich arbeitete von 7 bis 15, keine halbe Stunde Pause",
    "Pracowałem od 7 do 15 bez półgodzinnej przerwy",
    "Ik werkte van 7 tot 15 zonder half uur pauze",
    "Jag svetsade från 7 till 15 utan halvtimmes rast",
    "Fra 7 til 15 svejsede jeg uden en halv times pause",
  ])("a denied break is not taken off: %s", (said) => {
    expect(read(said)).toEqual([0, 480]);
  });

  it("\"inte en timme utan en halvtimmes rast\" states half an hour", () => {
    expect(read("Jag svetsade från 7 till 15, inte en timme utan en halvtimmes rast")[0]).toBe(30);
  });

  it.each([
    ["I worked from 7 to 15, one and a half hour break", 90],
    ["I worked from 7 to 15, a one-and-a-half-hour break", 90],
    ["I worked from 7 to 17, two and a half hour break", 150],
    ["Fra 7 til 15 svejsede jeg, en og en halv times pause", 90],
    ["Jag svetsade från 7 till 15, en och en halv timmes rast", 90],
    ["I worked from 7 to 15 and a half hour break", 30],
    ["I worked from 7 to 15 with two half-hour breaks", 60],
    ["I worked from 7 to 15 with 2 half-hour breaks", 60],
    ["Dirbau nuo 7 iki 15, dvi pusvalandžio pertraukos", 60],
    ["Fra 7 til 15 svejsede jeg, to halve times pauser", 60],
    ["I worked from 7 to 15, half an hour break in the morning and half an hour break in the afternoon", 60],
    ["Dirbau nuo 7 iki 15, pusvalandžio pertrauka ryte ir pusvalandžio pertrauka po pietų", 60],
    ["I worked from 18 to 2 half hour break", 30],
    ["I worked from 18 to 2 and a half hour break", 30],
    ["I worked 18-2 and a half hour break", 30],
    ["I worked 18:00-02:00 and a half hour break", 30],
    ["Jag jobbade från 18 till 2 och en halvtimmes rast", 30],
  ])("whole hours before the half are counted: %s", (said, minutes) => {
    expect(read(said)[0]).toBe(minutes);
  });
});
