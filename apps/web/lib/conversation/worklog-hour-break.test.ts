import { describe, expect, it } from "vitest";
import { extractWorkLog } from "./worklog-extract";

const read = (said: string) => {
  const log = extractWorkLog(said, "2026-12-24");
  return [log.breakMinutes, log.workedMinutes];
};

describe("whole hours of break said in words are taken off the day", () => {
  it.each([
    "Dirbau nuo 7 iki 16, valandos pertrauka",
    "Dirbau nuo 7 iki 16 su valandos pertrauka",
    "Dirbau nuo 7 iki 16, vienos valandos pietų pertrauka",
    "Dirbau nuo 7 iki 16, pertrauka valanda",
    "I worked from 7 to 16 with an hour break",
    "I worked from 7 to 16 with an hour's lunch",
    "I worked from 7 to 16, one hour unpaid break",
    "I worked from 7 to 16, one-hour lunch break",
    "I worked from 7 to 16, lunch for an hour.",
    "Работал с 7 до 16, часовой перерыв",
    "Работал с 7 до 16, перерыв один час",
    "Ich arbeitete von 7 bis 16, eine Stunde Pause",
    "Pracowałem od 7 do 16, godzina przerwy",
    "Ik werkte van 7 tot 16, een uur pauze",
    "Jag svetsade från 7 till 16 med en timmes rast",
    "Jeg svejsede fra 7 til 16 med en times frokost",
    "Jeg svejsede fra 7 til 16, frokost i en time",
  ])("%s", (said) => {
    expect(read(said)).toEqual([60, 480]);
  });

  it.each([
    ["Dirbau nuo 7 iki 16, pusantros valandos pertrauka", [90, 450]],
    ["Ich arbeitete von 7 bis 16, anderthalb Stunden Pause", [90, 450]],
    ["I worked from 7 to 16 with a two hour break", [120, 420]],
    ["I worked from 7 to 16, one and a half hour break", [90, 450]],
    ["I worked from 7 to 16, half an hour break", [30, 510]],
    ["Dirbau nuo 7 iki 16, pusės valandos pertrauka", [30, 510]],
    ["Dirbau nuo 7 iki 16, 1 val. pertrauka", [60, 480]],
    ["I worked from 7 to 16 without an hour break", [0, 540]],
    ["I worked from 7 to 16, no hour break", [0, 540]],
    ["I worked from 7 to 16, no half an hour break", [0, 540]],
    ["I worked from 7 to 16, the one hour break was not taken", [0, 540]],
    ["Dirbau nuo 7 iki 16 be valandos pertraukos", [0, 540]],
    ["Jeg svejsede fra 7 til 16 uden en times frokost", [0, 540]],
    ["I worked from 7 to 16, an hour before lunch cleaned", [0, 540]],
    ["I worked from 7 to 16, after lunch an hour of cleaning", [0, 540]],
    ["Dirbau nuo 7 iki 16, po pietų valandą valiau", [0, 540]],
    ["Dirbau nuo 7 iki 16, valandą prieš pietus valiau", [0, 540]],
    ["Dirbau nuo 7 iki 16, po pietų valandą.", [0, 540]],
    ["Dirbau nuo 7 iki 16, pertrauka buvo valanda", [60, 480]],
    ["I worked from 7 to 16 with two one hour breaks", [120, 420]],
    ["I worked from 7 to 16, an hour break in the morning and half an hour lunch", [90, 450]],
    ["Jeg arbejdede fra 7 til 16, hver time pause", [0, 540]],
    ["Dirbau nuo 7 iki 16, per valandą pertrauką sutvarkiau įrankius", [0, 540]],
    ["Paruošiau pietus per valandą, dirbau nuo 7 iki 16", [0, 540]],
    ["Worked 8 hours lunch included", [0, 480]],
    ["I worked three hours lunch included", [0, 180]],
    ["I worked 9 hours with a break of 1 hour included", [60, 480]],
    ["I worked 9 hours, 1 hour lunch included", [60, 480]],
    ["I worked nine hours, one hour lunch included", [60, 480]],
    ["I worked two hours lunch shift", [0, 120]],
    ["Jeg arbejdede tre timer frokostvagt", [0, 180]],
    ["Jeg arbejdede fra 7 til 16 med to timers pause", [120, 420]],
    ["I worked from 7 to 16, one hour lunch included", [60, 480]],
    ["I worked from 7 to 20, break 5 hours", [300, 480]],
    ["I worked from 7 to 16, a quarter hour break", [0, 540]],
    ["I worked from 7 to 16, a quarter of an hour break", [0, 540]],
    ["I worked from 7 to 16 and had a one hour break", [60, 480]],
    ["Dirbau nuo 7 iki 16, turėjau valandos pertrauką", [60, 480]],
  ])("%s", (said, expected) => {
    expect(read(said)).toEqual(expected);
  });
});
