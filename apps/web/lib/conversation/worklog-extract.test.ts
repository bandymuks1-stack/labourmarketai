import { describe, it, expect } from "vitest";
import { extractWorkLog } from "./worklog-extract";

const TODAY = "2026-07-24";

describe("extractWorkLog — the brief's flagship sentence", () => {
  const p = extractWorkLog(
    "Šiandien objekte Roterdame dirbau nuo 8 iki 17, 45 min. pietūs, montavau langus.",
    TODAY,
  );

  it("date resolves to today", () => {
    expect(p.date).toBe("2026-07-24");
  });
  it("time span 08:00–17:00", () => {
    expect(p.start).toBe("08:00");
    expect(p.end).toBe("17:00");
  });
  it("45-minute break", () => {
    expect(p.breakMinutes).toBe(45);
  });
  it("worked time = span − break = 8h15", () => {
    expect(p.workedMinutes).toBe(9 * 60 - 45);
    expect(p.hoursLabel).toBe("8 val. 15 min.");
  });
  it("site extracted", () => {
    expect(p.site).toMatch(/Roterdam/i);
  });
  it("notes preserve the worker's own words verbatim (the evidence)", () => {
    expect(p.notes).toContain("montavau langus");
  });
  it("has a signal (no clarifying question needed)", () => {
    expect(p.hasSignal).toBe(true);
  });
});

describe("extractWorkLog — variants + honest ambiguity", () => {
  it("yesterday shifts the date back one day", () => {
    expect(extractWorkLog("vakar dirbau 8 valandas", TODAY).date).toBe("2026-07-23");
  });

  it("explicit ISO date wins", () => {
    expect(extractWorkLog("2026-07-20 dirbau 6 val", TODAY).date).toBe("2026-07-20");
  });

  it("explicit hours without a span", () => {
    const p = extractWorkLog("dirbau 6 valandas", TODAY);
    expect(p.workedMinutes).toBe(360);
    expect(p.start).toBeNull();
  });

  it("a bare 'NN min' with no break word is NOT treated as a break", () => {
    const p = extractWorkLog("nuo 8 iki 17, 45 min kelionė", TODAY);
    expect(p.breakMinutes).toBe(0);
    expect(p.workedMinutes).toBe(9 * 60);
  });

  it("a break stated in HOURS is subtracted from the span like one stated in minutes", () => {
    const cases: Array<[string, number, number]> = [
      ["8-17 with 1 h break", 60, 8 * 60],
      ["8-17 with 30 min break", 30, 8 * 60 + 30],
      ["8-17, 1 val. pertrauka", 60, 8 * 60],
      ["nuo 8 iki 17, pertrauka 1 valanda", 60, 8 * 60],
      ["с 8 до 17, перерыв 1 час", 60, 8 * 60],
      ["с 8 до 17, 1 ч перерыв", 60, 8 * 60],
    ];
    for (const [text, breakMinutes, workedMinutes] of cases) {
      const p = extractWorkLog(text, TODAY);
      expect([text, p.breakMinutes, p.workedMinutes]).toEqual([text, breakMinutes, workedMinutes]);
    }
  });

  it("the day's own hours are never read as the break", () => {
    const p = extractWorkLog("dirbau 9 valandas, 1 val. pertrauka", TODAY);
    expect([p.breakMinutes, p.workedMinutes]).toEqual([60, 8 * 60]);
  });

  it("a word that merely contains 'break' is work, not a break", () => {
    const p = extractWorkLog("8-17, 45 min breakdown of old formwork", TODAY);
    expect([p.breakMinutes, p.workedMinutes]).toEqual([0, 9 * 60]);
  });

  it("no date/time signal → hasSignal false (flow asks one question)", () => {
    expect(extractWorkLog("montavau langus", TODAY).hasSignal).toBe(false);
  });

  it("English span parses", () => {
    const p = extractWorkLog("today from 8 to 16, installed windows", TODAY);
    expect(p.start).toBe("08:00");
    expect(p.end).toBe("16:00");
  });
});

describe("extractWorkLog — a digit run inside a code, a date or a list is not a clock span", () => {
  // Measured on production (2026-09-11): the reference token below was read
  // as 13:00–17:00 and became four worked hours on a real record.
  it("a reference token with hyphenated digit runs yields no span and no worked time", () => {
    const p = extractWorkLog("QA-S13-1789111905948 klojau plyteles", TODAY);
    expect(p.start).toBeNull();
    expect(p.end).toBeNull();
    expect(p.workedMinutes).toBeNull();
  });
  it("an ISO date is a date, never a span of its own digits", () => {
    const p = extractWorkLog("2026-09-11 klojau plyteles", TODAY);
    expect(p.date).toBe("2026-09-11");
    expect(p.start).toBeNull();
    expect(p.workedMinutes).toBeNull();
  });
  it("a three-part number list and an object code are not spans", () => {
    expect(extractWorkLog("nr. 12-13-14 patikrinau", TODAY).start).toBeNull();
    expect(extractWorkLog("Objektas A-7-12, montavau", TODAY).start).toBeNull();
  });
  it("a real span next to a date still parses", () => {
    const p = extractWorkLog("2026-09-11 dirbau 9-18", TODAY);
    expect(p.date).toBe("2026-09-11");
    expect(p.start).toBe("09:00");
    expect(p.end).toBe("18:00");
    expect(p.workedMinutes).toBe(9 * 60);
  });
  it("a dotted span still parses", () => {
    const p = extractWorkLog("dirbau nuo 7.30 iki 16.00", TODAY);
    expect(p.start).toBe("07:30");
    expect(p.end).toBe("16:00");
  });
});

describe("extractWorkLog — the context slot (issue #1689, re-audit line 0): the object, place, project or client the work was for", () => {
  it("the owner's sentence: the dotted name after the work verb is the context, the colon is not part of it", () => {
    const p = extractWorkLog(
      "Šiandien 9 valandas dirbau LabourMarket.ai: 5 val. programavau, 2 val. testavau, 2 val. ieškojau partnerių.",
      TODAY,
    );
    expect(p.site).toBe("LabourMarket.ai");
    // the time reading is untouched by the context reading
    expect(p.workedMinutes).toBe(9 * 60);
    expect(p.date).toBe(TODAY);
  });

  it("a place noun followed by a name — warehouse, project, company — in five languages", () => {
    expect(extractWorkLog("Iškroviau 36 paletes sandėlyje Kaune", TODAY).site).toBe("Kaune");
    expect(extractWorkLog("projekte LabourMarket.ai programavau 5 val.", TODAY).site).toBe("LabourMarket.ai");
    expect(extractWorkLog("Šiandien įmonėje UAB Statyba klojau plyteles 6 val.", TODAY).site).toBe("UAB Statyba");
    expect(extractWorkLog("Worked 8 hours at the warehouse Rimi today", TODAY).site).toBe("Rimi");
    expect(extractWorkLog("Сегодня работал 8 часов на складе Maxima", TODAY).site).toBe("Maxima");
    expect(extractWorkLog("Vandaag 8 uur gewerkt in het magazijn Bol", TODAY).site).toBe("Bol");
    expect(extractWorkLog("Heute 8 Stunden im Lager Bosch gearbeitet", TODAY).site).toBe("Bosch");
  });

  it("a name right after the work verb — 'dirbau Kaune', 'worked at Acme', 'работал в Maxima', 'gewerkt bij Bol', 'gearbeitet bei Bosch'", () => {
    expect(extractWorkLog("Vakar dirbau Kaune nuo 8 iki 17", TODAY).site).toBe("Kaune");
    expect(extractWorkLog("worked at Acme Corp from 8 to 17", TODAY).site).toBe("Acme Corp");
    expect(extractWorkLog("работал в Maxima с 8 до 17", TODAY).site).toBe("Maxima");
    expect(extractWorkLog("gewerkt bij Bol van 8 tot 17", TODAY).site).toBe("Bol");
    expect(extractWorkLog("gearbeitet bei Bosch von 8 bis 17", TODAY).site).toBe("Bosch");
  });

  it("a place noun followed by a verb, a number or a lower-case word names NO context — the person is not handed a guess", () => {
    expect(extractWorkLog("sandėlyje iškroviau 36 paletes", TODAY).site).toBeNull();
    expect(extractWorkLog("dirbau 8 valandas", TODAY).site).toBeNull();
    expect(extractWorkLog("dirbau nuo 8 iki 17, montavau langus", TODAY).site).toBeNull();
    expect(extractWorkLog("worked for 8 hours at home", TODAY).site).toBeNull();
  });

  it("the explicit 'objekte X' reading still wins, and the words stay verbatim in the evidence", () => {
    const p = extractWorkLog("Šiandien objekte Roterdame dirbau Kaune nuo 8 iki 17", TODAY);
    expect(p.site).toBe("Roterdame");
    expect(p.notes).toContain("dirbau Kaune");
  });

  it("a named context is work content: the flow no longer asks what was done", () => {
    expect(extractWorkLog("dirbau LabourMarket.ai", TODAY).site).toBe("LabourMarket.ai");
  });
});

describe("relative days in Polish, and the day before yesterday in every language", () => {
  const TODAY = "2026-10-11";
  it.each([
    ["Wczoraj malowałem ściany w hali przez 6 godzin.", "2026-10-10"],
    ["Dzisiaj spawałem 8 godzin.", "2026-10-11"],
    ["Przedwczoraj pracowałem 7 godzin.", "2026-10-09"],
    ["Užvakar dirbau 8 valandas.", "2026-10-09"],
    ["Позавчера работал 8 часов.", "2026-10-09"],
    ["Vorgestern habe ich 8 Stunden gearbeitet.", "2026-10-09"],
    ["Eergisteren 8 uur gewerkt.", "2026-10-09"],
    ["The day before yesterday I worked 8 hours.", "2026-10-09"],
    ["Vakar dirbau 8 valandas.", "2026-10-10"],
    ["Вчера работал 8 часов.", "2026-10-10"],
  ])("%s → %s", (text, day) => {
    expect(extractWorkLog(text, TODAY).date).toBe(day);
  });
});

describe("Swedish work sentences are read, not only routed (sv active, 2026-11-12)", () => {
  const TODAY = "2026-11-12";
  it("hours and a relative day", () => {
    const p = extractWorkLog("Jag jobbade 8 timmar igår", TODAY);
    expect(p.workedMinutes).toBe(480);
    expect(p.date).toBe("2026-11-11");
    expect(p.hasSignal).toBe(true);
  });
  it("a clock span with från … till, and a break", () => {
    const p = extractWorkLog("Jag arbetade från 8 till 17, 30 min rast", TODAY);
    expect(p.start).toBe("08:00");
    expect(p.end).toBe("17:00");
    expect(p.breakMinutes).toBe(30);
    expect(p.workedMinutes).toBe(510);
  });
  it.each([
    ["Idag svetsade jag 7,5 timmar.", "2026-11-12", 450],
    ["I dag målade jag 6 tim.", "2026-11-12", 360],
    ["I går jobbade jag 8 timmar.", "2026-11-11", 480],
    ["I förrgår arbetade jag 9 timmar.", "2026-11-10", 540],
  ])("%s", (text, day, minutes) => {
    const p = extractWorkLog(text, TODAY);
    expect(p.date).toBe(day);
    expect(p.workedMinutes).toBe(minutes);
  });
  it("a split shift joined by och adds up", () => {
    expect(extractWorkLog("8-12 och 13-17", TODAY).workedMinutes).toBe(480);
  });
  it("Swedish words do not disturb other languages", () => {
    // Dutch "dag" and German "Tag" are not Swedish "i dag"; "8 time" is not hours.
    expect(extractWorkLog("Hele dag gewerkt, 8 uur.", TODAY).date).toBe(TODAY);
    expect(extractWorkLog("Gisteren 8 uur gewerkt.", TODAY).date).toBe("2026-11-11");
    expect(extractWorkLog("Yesterday I worked 8 hours.", TODAY).workedMinutes).toBe(480);
  });
});


describe("duration preview ignores numbers inside reference codes", () => {
  it.each(["AB15hours", "ref_5hr", "AB3val.", "AB3.5hours"])("%s alone is not work time", (reference) => {
    expect(extractWorkLog(`Inspected ${reference}`, TODAY).workedMinutes).toBeNull();
  });
  it("reads a real duration after the reference instead of its suffix", () => {
    expect(extractWorkLog("Inspected AB15hours, worked 3 hours", TODAY).workedMinutes).toBe(180);
  });
  it("applies the same boundary in Swedish", () => {
    expect(extractWorkLog("Jag arbetade vid AB5tim, 3 timmar", TODAY).workedMinutes).toBe(180);
  });
});

describe("extractWorkLog — Danish, Norwegian, Latvian, Estonian, Ukrainian", () => {
  const TUESDAY = "2026-12-15";
  it.each([
    ["i dag arbejdede jeg 8 timer", "2026-12-15", 480],
    ["i går jobbet jeg 7,5 timer", "2026-12-14", 450],
    ["jobbet fredag 8 timer", "2026-12-11", 480],
    ["sidste mandag arbejdede jeg 6 timer", "2026-12-14", 360],
    ["šodien strādāju 8 stundas", "2026-12-15", 480],
    ["vakar strādāju no 8 līdz 17", "2026-12-14", 540],
    ["piektdien strādāju 9 stundas, mūrēju sienu", "2026-12-11", 540],
    ["täna töötasin 8 tundi", "2026-12-15", 480],
    ["eile töötasin 8st 17ni", "2026-12-14", 540],
    ["reedel töötasin 6 tundi", "2026-12-11", 360],
    ["сьогодні працював 8 годин", "2026-12-15", 480],
    ["вчора працював 6 годин", "2026-12-14", 360],
    ["позавчора працював 4 години", "2026-12-13", 240],
    ["у п'ятницю працювала з 8 до 17, обід 30 хв", "2026-12-11", 510],
  ])("%s", (sentence, date, workedMinutes) => {
    const p = extractWorkLog(sentence, TUESDAY);
    expect(p).toMatchObject({ date, workedMinutes, hasSignal: true });
    // The person's own words are what is kept.
    expect(p.notes).toBe(sentence);
  });

  it("keeps the task in the person's words and reads no task out of a break", () => {
    expect(extractWorkLog("piektdien strādāju 9 stundas, mūrēju sienu", TUESDAY).task).toBe("mūrēju sienu");
    expect(extractWorkLog("у п'ятницю працювала з 8 до 17, обід 30 хв", TUESDAY).task).toBeNull();
  });

  it("touches no sentence that does not say one of the five languages' past verb", () => {
    expect(extractWorkLog("8 timer", TUESDAY).workedMinutes).toBeNull();
    expect(extractWorkLog("no 8 workers", TUESDAY).start).toBeNull();
  });
});
