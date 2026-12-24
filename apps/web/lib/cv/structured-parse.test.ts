import { describe, expect, it } from "vitest";

import { hasAnyProposal, parseCvSections, TRAINING_TYPE_SLUG } from "./structured-parse";
import { OTHER_LANGUAGE_CVS } from "./__fixtures__/cv-other-languages";
import OTHER_LANGUAGE_EXPECTED from "./__fixtures__/cv-other-languages.expected.json";

/**
 * Structured CV parsing heuristics (Full CV System v1) — fixture-driven.
 * The parser PROPOSES only; these tests pin the honesty rules:
 *  - nothing invented (no level → null; hourly wage → no salary proposal);
 *  - deterministic (same text, same result);
 *  - bounded (caps, dedup).
 */

const LT_CV = `
Vardenis Pavardenis

Darbo patirtis
UAB Statyba — mūrininkas 2019–2022
MB Renovacija, pagalbinis darbininkas 2017–2019

Išsilavinimas
Vilniaus statybininkų rengimo centras, profesinis mokymas 2015–2017

Kalbos
Anglų B1
Rusų gimtoji

Sertifikatai
Aukštalipio pažymėjimas 2020

Atlyginimo lūkestis: 2500–3000 € per mėnesį
Galiu dirbti savaitgaliais.
`;

describe("parseCvSections", () => {
  it("is deterministic and empty-safe", () => {
    const empty = parseCvSections("");
    expect(hasAnyProposal(empty)).toBe(false);
    expect(parseCvSections(LT_CV)).toEqual(parseCvSections(LT_CV));
  });

  it("detects work history with company markers and year ranges", () => {
    const p = parseCvSections(LT_CV);
    expect(p.workHistory.length).toBeGreaterThanOrEqual(2);
    const first = p.workHistory[0];
    expect(first.title).toContain("UAB Statyba");
    expect(first.startYear).toBe(2019);
    expect(first.endYear).toBe(2022);
    expect(first.isCurrent).toBe(false);
    expect(first.confidence).toBe("high"); // company marker + range
  });

  it("marks an open-ended range as current without inventing an end year", () => {
    const p = parseCvSections("UAB Testas — vairuotojas 2021–dabar");
    expect(p.workHistory).toHaveLength(1);
    expect(p.workHistory[0].isCurrent).toBe(true);
    expect(p.workHistory[0].endYear).toBeNull();
  });

  it("detects education with a type slug guess", () => {
    const p = parseCvSections(LT_CV);
    expect(p.education).toHaveLength(1);
    expect(p.education[0].institution).toContain("Vilniaus statybininkų");
    expect(p.education[0].educationTypeSlug).toBe("vocational");
    expect(p.education[0].startYear).toBe(2015);
  });

  it("detects languages with stated levels only — never invents a level", () => {
    const p = parseCvSections(LT_CV);
    const en = p.languages.find((l) => l.lang === "en");
    const ru = p.languages.find((l) => l.lang === "ru");
    expect(en?.level).toBe("B1");
    expect(ru?.level).toBe("native");

    const noLevel = parseCvSections("Kalbos: anglų");
    expect(noLevel.languages).toHaveLength(1);
    expect(noLevel.languages[0].level).toBeNull();
  });

  it("reads the CV the production walk uploads in P-6b", () => {
    const p = parseCvSections(
      "Darbo patirtis\nPlytelių klojėjas\nUAB QASYNTHETICB1\n2019 – 2023\nIšsilavinimas\nQA Synthetic rengimo centras, profesinis mokymas 2015–2017\nKalbos\nAnglų B2, rusų gimtoji",
    );
    expect(p.workHistory[0].title).toContain("Plytelių klojėjas");
    expect(p.education[0].institution).toContain("rengimo centras");
    expect(p.workHistory.some((w) => w.title.includes("rengimo centras"))).toBe(false);
    expect(p.languages.find((l) => l.lang === "en")?.level).toBe("B2");
    expect(p.languages.find((l) => l.lang === "ru")?.level).not.toBe("B2");
  });

  it("reads each language's level from its own part of the line (first real user's feedback 2026-11-04)", () => {
    const p = parseCvSections("KALBOS\nAnglų B2, rusų gimtoji; lenkų A1");
    expect(p.languages.find((l) => l.lang === "en")?.level).toBe("B2");
    expect(p.languages.find((l) => l.lang === "ru")?.level).toBe("native");
    // A language with no level of its own gets none — never a neighbour's.
    const bare = parseCvSections("Anglų C1, rusų");
    expect(bare.languages.find((l) => l.lang === "en")?.level).toBe("C1");
    expect(bare.languages.find((l) => l.lang === "ru")?.level).toBeNull();
    // One language per line keeps the whole line.
    expect(parseCvSections("Anglų kalba – B2").languages[0].level).toBe("B2");
  });

  it("a vocational training centre is education, not work history", () => {
    const p = parseCvSections("2012–2016 Vilniaus statybininkų rengimo centras, apdailininkas");
    expect(p.workHistory).toHaveLength(0);
    expect(p.education).toHaveLength(1);
    expect(p.education[0].startYear).toBe(2012);
    expect(p.education[0].educationTypeSlug).toBe("vocational");
  });

  describe("stacked PDF layouts (title / employer / dates on separate lines)", () => {
    const period = { start: { year: 2019, month: 3, day: null }, end: { year: 2023, month: 12, day: null } };

    it("title / employer / month-name dates", () => {
      const p = parseCvSections(
        "Darbo patirtis\nPlytelių klojėjas\nUAB Fixture Statyba\n2019 m. kovas – 2023 m. gruodis\n• Vonios kambarių apdaila\nPagalbinis darbininkas\nUAB Fixture Remontas\n2016-09 – 2019-02",
      );
      expect(p.workHistory).toHaveLength(2);
      expect(p.workHistory[0]).toMatchObject({
        title: "Plytelių klojėjas, UAB Fixture Statyba",
        ...period,
        isCurrent: false,
        confidence: "medium",
        sourceLine: "Plytelių klojėjas / UAB Fixture Statyba / 2019 m. kovas – 2023 m. gruodis",
      });
      expect(p.workHistory[1].title).toBe("Pagalbinis darbininkas, UAB Fixture Remontas");
      expect(p.workHistory[1].startYear).toBe(2016);
      // A duty bullet is not an entry.
      expect(JSON.stringify(p.workHistory)).not.toContain("Vonios");
    });

    it("the same entry in every order reads the same", () => {
      for (const cv of [
        "Work experience\nTiler\nFixture Build Ltd\nMarch 2019 – Dec 2023",
        "Work experience\nTiler\nMar 2019 – December 2023\nFixture Build Ltd",
        "Work experience\nMarch 2019 - December 2023\nTiler\nFixture Build Ltd",
        "Work experience\n03/2019 – 12/2023\nTiler, Fixture Build Ltd",
      ]) {
        const p = parseCvSections(cv);
        expect(p.workHistory, cv).toHaveLength(1);
        expect(p.workHistory[0], cv).toMatchObject({ title: "Tiler, Fixture Build Ltd", ...period });
      }
    });

    it("an entry still running stays open: no invented end", () => {
      const p = parseCvSections("Опыт работы\nСварщик\nООО Фикстура\nмарт 2020 – настоящее время");
      expect(p.workHistory[0]).toMatchObject({ startYear: 2020, endYear: null, isCurrent: true });
    });

    it("entries that open with the period keep their own lines", () => {
      const p = parseCvSections(
        "Darbo patirtis\n2019-03 – 2023-12\nPlytelių klojėjas\nUAB Alfa\n2016-09 – 2019-02\nDarbininkas\nUAB Beta",
      );
      expect(p.workHistory.map((w) => w.title)).toEqual(["Plytelių klojėjas, UAB Alfa", "Darbininkas, UAB Beta"]);
    });

    it("education: school first, program and year kept, under its heading", () => {
      const p = parseCvSections(
        "Išsilavinimas\nApdailininkas\nVilniaus statybininkų rengimo centras\n2012 – 2016\nFixture 11-oji\n2011\nFixture kolegija\nApdaila, 2016",
      );
      expect(p.workHistory).toHaveLength(0);
      expect(p.education[0]).toMatchObject({
        institution: "Vilniaus statybininkų rengimo centras",
        program: "Apdailininkas",
        startYear: 2012,
        endYear: 2016,
      });
      expect(p.education[1]).toMatchObject({ institution: "Fixture 11-oji", endYear: 2011 });
      expect(p.education[2]).toMatchObject({ institution: "Fixture kolegija", program: "Apdaila", endYear: 2016 });
    });

    it("a name above the first job, with no heading, is not part of that job", () => {
      const p = parseCvSections("Vardenis Pavardenis\nPlytelių klojėjas\n2019 – 2023");
      expect(p.workHistory).toHaveLength(1);
      expect(p.workHistory[0].title).toContain("Plytelių klojėjas");
    });

    it("never groups languages or certificates, nor reads a word as a month away from a year", () => {
      const p = parseCvSections("Kalbos\nAnglų B2\nRusų gimtoji\n2019 – 2023");
      expect(p.languages).toHaveLength(2);
      expect(p.workHistory).toHaveLength(0);
      const name = parseCvSections("Darbo patirtis\nKovas Marketing 2019 UAB Alfa");
      expect(name.workHistory[0].start).toBeNull();
    });

    it("an employer whose name holds a school word stays work under its heading", () => {
      const p = parseCvSections("Darbo patirtis\nUAB Mokyklų renovacija, dažytojas 2018–2020");
      expect(p.education).toHaveLength(0);
      expect(p.workHistory).toHaveLength(1);
    });
  });

  describe("work, training and education stay apart", () => {
    it("a line under a training heading is training, even with no school word", () => {
      const p = parseCvSections(
        "Darbo patirtis\nUAB Alfa, mūrininkas 2019–2022\nMokymai\nDarbas aukštyje, 2021\nPirmoji pagalba\n2022\nIšsilavinimas\nVilniaus kolegija, statyba 2015–2018",
      );
      expect(p.workHistory.map((w) => w.title)).toEqual(["UAB Alfa, mūrininkas"]);
      const training = p.education.filter((e) => e.educationTypeSlug === TRAINING_TYPE_SLUG);
      expect(training.map((e) => [e.institution, e.endYear])).toEqual([
        ["Darbas aukštyje", 2021],
        ["Pirmoji pagalba", 2022],
      ]);
      const school = p.education.filter((e) => e.educationTypeSlug !== TRAINING_TYPE_SLUG);
      expect(school.map((e) => e.institution)).toEqual(["Vilniaus kolegija"]);
      expect(school[0].educationTypeSlug).toBe("college");
    });

    it("the heading is recognised in every active language", () => {
      for (const heading of ["Mokymai", "Courses", "Курсы", "Cursussen", "Weiterbildung", "Szkolenia"]) {
        const p = parseCvSections(`${heading}\nFixture kvalifikacija`);
        expect(p.education[0]?.educationTypeSlug, heading).toBe(TRAINING_TYPE_SLUG);
        expect(p.unplaced, heading).toEqual([]);
      }
    });
  });

  describe("lines that became no proposal are kept for the person", () => {
    it("keeps duty bullets and free lines, without their bullet mark", () => {
      const p = parseCvSections(
        "Darbo patirtis\nPlytelių klojėjas\nUAB Alfa\n2019 – 2023\n• Vonios kambarių apdaila\nTikslus ir atsakingas darbuotojas.",
      );
      expect(p.unplaced).toEqual(["Vonios kambarių apdaila", "Tikslus ir atsakingas darbuotojas."]);
    });

    it("never a contact line, a heading, a bare date, or a line already proposed", () => {
      const p = parseCvSections(
        "Vardas@example.invalid\n+370 600 00000\nhttps://example.invalid/cv\nKalbos\nAnglų B2\n2019 – 2023\nDarbo patirtis\nUAB Alfa, mūrininkas 2019–2022",
      );
      expect(p.unplaced).toEqual([]);
    });

    it("the same line twice is offered once, and the list is bounded", () => {
      expect(parseCvSections("Tikslus darbas\nTikslus darbas").unplaced).toEqual(["Tikslus darbas"]);
      const many = Array.from({ length: 80 }, (_, i) => `Eilutė numeris ${"x".repeat(i + 1)}`).join("\n");
      expect(parseCvSections(many).unplaced).toHaveLength(40);
    });

    it("a CV with only such lines still reaches the review", () => {
      expect(hasAnyProposal(parseCvSections("Tikslus darbas"))).toBe(true);
      expect(hasAnyProposal(parseCvSections(""))).toBe(false);
    });
  });

  it("detects certificates as their own group (not work history)", () => {
    const p = parseCvSections(LT_CV);
    expect(p.certificates).toHaveLength(1);
    expect(p.certificates[0].title).toContain("Aukštalipio");
    expect(p.certificates[0].year).toBe(2020);
    expect(
      p.workHistory.some((w) => w.title.includes("Aukštalipio")),
    ).toBe(false);
  });

  it("detects a monthly salary range and availability hints", () => {
    const p = parseCvSections(LT_CV);
    expect(p.salary).not.toBeNull();
    expect(p.salary!.minEur).toBe(2500);
    expect(p.salary!.maxEur).toBe(3000);
    expect(p.availability.map((h) => h.key)).toContain("weekendShiftsOk");
  });

  it("NEVER converts an hourly wage into a monthly expectation", () => {
    const p = parseCvSections("Atlyginimo lūkestis: 15 €/val.");
    expect(p.salary).toBeNull();
  });

  it("rejects an implausible salary figure", () => {
    const p = parseCvSections("Atlyginimas: 150 € per mėnesį"); // below floor
    expect(p.salary).toBeNull();
  });

  it("caps and dedups proposals", () => {
    const many = Array.from(
      { length: 60 },
      (_, i) => `UAB Firma${i} — darbininkas ${1980 + (i % 40)}–${1981 + (i % 40)}`,
    ).join("\n");
    const p = parseCvSections(many);
    expect(p.workHistory.length).toBeLessThanOrEqual(20);

    const dup = parseCvSections(
      "UAB Statyba — mūrininkas 2019–2022\nUAB Statyba — mūrininkas 2019–2022",
    );
    expect(dup.workHistory).toHaveLength(1);
  });

  it("parses English CVs too (active-locale coverage)", () => {
    const p = parseCvSections(
      [
        "Mason at BuildCo Ltd 2018–2023",
        "University of Tartu, civil engineering bachelor 2014–2018",
        "English C1",
        "Willing to relocate.",
      ].join("\n"),
    );
    expect(p.workHistory.length + p.education.length).toBeGreaterThanOrEqual(2);
    expect(p.education[0]?.educationTypeSlug).toBe("university_bachelor");
    expect(p.languages.find((l) => l.lang === "en")?.level).toBe("C1");
    expect(p.availability.map((h) => h.key)).toContain("willingToRelocate");
  });

  // Production repro (worker E2E, 2026-07-22): a CV line using year-month
  // periods ("2021-03 - 2024-11") lost BOTH years and saved the corrupted
  // title "03 - -11 - Murininkas, …" into engagement_contexts, and the second
  // experience line (no company-form marker) produced no proposal at all.
  describe("year-month period formats", () => {
    it("parses 'YYYY-MM - YYYY-MM' ranges and keeps the title clean", () => {
      const p = parseCvSections(
        "2021-03 - 2024-11 - Murininkas, UAB Statybos testas, Vilnius",
      );
      expect(p.workHistory).toHaveLength(1);
      const w = p.workHistory[0];
      expect(w.title).toBe("Murininkas, UAB Statybos testas, Vilnius");
      expect(w.startYear).toBe(2021);
      expect(w.endYear).toBe(2024);
      // Stated month precision is preserved, not widened to bare years.
      expect(w.start).toEqual({ year: 2021, month: 3, day: null });
      expect(w.end).toEqual({ year: 2024, month: 11, day: null });
      expect(w.isCurrent).toBe(false);
      expect(w.confidence).toBe("high"); // range + company marker
    });

    it("proposes a year-month experience line even without a company marker", () => {
      const p = parseCvSections(
        "2018-05 - 2021-02 - Pagalbinis darbininkas, statybos objektai, Kaunas",
      );
      expect(p.workHistory).toHaveLength(1);
      const w = p.workHistory[0];
      expect(w.title).toBe("Pagalbinis darbininkas, statybos objektai, Kaunas");
      expect(w.startYear).toBe(2018);
      expect(w.endYear).toBe(2021);
    });

    it("parses month-first 'MM/YYYY – MM/YYYY' and dotted 'YYYY.MM' ranges", () => {
      const monthFirst = parseCvSections("03/2019 – 11/2022 Elektrikas, AB Testo energija");
      expect(monthFirst.workHistory).toHaveLength(1);
      expect(monthFirst.workHistory[0].startYear).toBe(2019);
      expect(monthFirst.workHistory[0].endYear).toBe(2022);
      expect(monthFirst.workHistory[0].start).toEqual({ year: 2019, month: 3, day: null });
      expect(monthFirst.workHistory[0].end).toEqual({ year: 2022, month: 11, day: null });
      expect(monthFirst.workHistory[0].title).toBe("Elektrikas, AB Testo energija");

      const dotted = parseCvSections("2020.06 - dabar - Suvirintojas, UAB Metalo testas");
      expect(dotted.workHistory).toHaveLength(1);
      expect(dotted.workHistory[0].startYear).toBe(2020);
      expect(dotted.workHistory[0].endYear).toBeNull();
      // Ongoing: start precision preserved, no end invented.
      expect(dotted.workHistory[0].start).toEqual({ year: 2020, month: 6, day: null });
      expect(dotted.workHistory[0].end).toBeNull();
      expect(dotted.workHistory[0].isCurrent).toBe(true);
      expect(dotted.workHistory[0].title).toBe("Suvirintojas, UAB Metalo testas");
    });

    it("keeps full-date precision (YYYY-MM-DD and DD.MM.YYYY) in the proposal", () => {
      const iso = parseCvSections(
        "2021-03-15 - 2024-11-20 - Murininkas, UAB Statybos testas, Vilnius",
      );
      expect(iso.workHistory[0].start).toEqual({ year: 2021, month: 3, day: 15 });
      expect(iso.workHistory[0].end).toEqual({ year: 2024, month: 11, day: 20 });

      const dayFirst = parseCvSections("15.03.2021 – 20.11.2024 Dažytojas, UAB Spalvos testas");
      expect(dayFirst.workHistory[0].start).toEqual({ year: 2021, month: 3, day: 15 });
      expect(dayFirst.workHistory[0].end).toEqual({ year: 2024, month: 11, day: 20 });
    });

    it("keeps bare-year ranges at year precision (month/day stay null)", () => {
      const p = parseCvSections("UAB Statyba — mūrininkas 2019–2022");
      expect(p.workHistory[0].start).toEqual({ year: 2019, month: null, day: null });
      expect(p.workHistory[0].end).toEqual({ year: 2022, month: null, day: null });
    });

    it("rejects calendar-invalid dates instead of silently normalising them", () => {
      // 2021-02-30 does not exist — the range must NOT yield dates and the
      // parser must NOT clamp it to 2021-02-28.
      const p = parseCvSections(
        "2021-02-30 - 2024-11-20 - Murininkas, UAB Statybos testas, Vilnius",
      );
      expect(p.workHistory).toHaveLength(1); // company marker still proposes it
      expect(p.workHistory[0].start ?? null).toBeNull();
      expect(p.workHistory[0].end ?? null).toBeNull();
      expect(p.workHistory[0].startYear).toBeNull();
      expect(p.workHistory[0].endYear).toBeNull();
    });

    it("keeps plain year ranges working exactly as before (regression)", () => {
      const p = parseCvSections("UAB Statyba — mūrininkas 2019–2022");
      expect(p.workHistory).toHaveLength(1);
      expect(p.workHistory[0].startYear).toBe(2019);
      expect(p.workHistory[0].endYear).toBe(2022);
      expect(p.workHistory[0].title).toBe("UAB Statyba — mūrininkas");
    });

    it("parses full-date ranges (YYYY-MM-DD and day-first DD.MM.YYYY)", () => {
      const iso = parseCvSections(
        "2021-03-15 - 2024-11-30 - Murininkas, UAB Statybos testas, Vilnius",
      );
      expect(iso.workHistory).toHaveLength(1);
      expect(iso.workHistory[0].startYear).toBe(2021);
      expect(iso.workHistory[0].endYear).toBe(2024);
      expect(iso.workHistory[0].title).toBe("Murininkas, UAB Statybos testas, Vilnius");

      const dayFirst = parseCvSections("15.03.2021 – 20.11.2024 Dažytojas, UAB Spalvos testas");
      expect(dayFirst.workHistory).toHaveLength(1);
      expect(dayFirst.workHistory[0].startYear).toBe(2021);
      expect(dayFirst.workHistory[0].endYear).toBe(2024);
      expect(dayFirst.workHistory[0].title).toBe("Dažytojas, UAB Spalvos testas");
    });

    it("never mistakes a plain 'YYYY-YYYY' range for a year-month token", () => {
      const p = parseCvSections("2019-2022 Mūrininkas, UAB Statybos testas");
      expect(p.workHistory).toHaveLength(1);
      expect(p.workHistory[0].startYear).toBe(2019);
      expect(p.workHistory[0].endYear).toBe(2022);
      expect(p.workHistory[0].title).toBe("Mūrininkas, UAB Statybos testas");
    });
  });
});

describe("a Swedish CV (sv routed locale, owner order 2026-11-15)", () => {
  const SV_CV = `
Anna Andersson

Arbetslivserfarenhet
Bygg AB — snickare 2019 till 2022
Montage AB, montör 2022 – nu

Utbildning
Malmö yrkesgymnasium, gymnasieprogram 2015–2018

Språk
Svenska modersmål
Engelska B2
Tyska A2

Certifikat
Truckkort intyg 2021

Kan flytta för arbete. Har egen bil.
`;

  it("reads work history with Swedish separators and an open end", () => {
    const p = parseCvSections(SV_CV);
    expect(p.workHistory).toHaveLength(2);
    expect(p.workHistory[0].startYear).toBe(2019);
    expect(p.workHistory[0].endYear).toBe(2022);
    expect(p.workHistory[1].isCurrent).toBe(true);
    expect(p.workHistory[1].endYear).toBeNull();
  });

  it("reads Swedish language names and levels without inventing one", () => {
    const p = parseCvSections(SV_CV);
    const byLang = Object.fromEntries(p.languages.map((l) => [l.lang, l.level]));
    expect(byLang.sv).toBe("native");
    expect(byLang.en).toBe("B2");
    expect(byLang.de).toBe("A2");
  });

  it("reads education, certificates and availability", () => {
    const p = parseCvSections(SV_CV);
    expect(p.education.length).toBeGreaterThanOrEqual(1);
    expect(p.certificates.length).toBeGreaterThanOrEqual(1);
    const keys = p.availability.map((a) => a.key);
    expect(keys).toContain("willingToRelocate");
    expect(keys).toContain("hasTransport");
  });

  it("treats an hourly Swedish wage as no monthly expectation", () => {
    expect(parseCvSections("Lön: 3000 € per timme").salary).toBeNull();
  });

  it("reads a Swedish language name with a level, never a bare one", () => {
    expect(parseCvSections("Polska B1").languages).toEqual([
      { lang: "pl", level: "B1", confidence: "high", sourceLine: "Polska B1" },
    ]);
    expect(parseCvSections("Malmö, Sverige\nRyska").languages).toEqual([]);
  });

  it("types a Yrkeshögskola as vocational, a plain högskola as college", () => {
    const yh = parseCvSections("Utbildning\nYrkeshögskolan Göteborg, svetsteknik 2016–2018");
    expect(yh.education[0]?.educationTypeSlug).toBe("vocational");
    const hs = parseCvSections("Utbildning\nHögskolan i Borås, byggteknik 2016–2018");
    expect(hs.education[0]?.educationTypeSlug).toBe("college");
  });

  it("reads a weekend hint only from a statement, never from a name", () => {
    for (const line of ["Lars Helgersson, arbetsledare", "Helger Bau GmbH"]) {
      expect(parseCvSections(line).availability.map((a) => a.key), line).not.toContain(
        "weekendShiftsOk",
      );
    }
    expect(parseCvSections("Kan arbeta helger.").availability.map((a) => a.key)).toContain(
      "weekendShiftsOk",
    );
  });

  it("reads 'nu' as an open end only as a whole word", () => {
    const lt = parseCvSections("2020 – nuėjau į UAB X");
    expect(lt.workHistory.some((w) => w.isCurrent)).toBe(false);
  });
});

describe("a Danish CV (da routed locale, FN-8.5)", () => {
  const DA_CV = `
Mads Jensen

Erhvervserfaring
Svejser, Nordstål ApS, marts 2019 – nuværende
Lagermedarbejder, Lager A/S, 2015 til 2018

Uddannelse
Teknisk skole Aarhus, erhvervsuddannelse som svejser 2012–2015

Sprog
Dansk modersmål
Engelsk flydende
Tysk B1, polsk A2

Certifikater
Svejsecertifikat ISO 9606, 2021

Jeg kan flytte for arbejde og har egen bil.
`;

  it("reads work history with Danish separators and an open end", () => {
    const p = parseCvSections(DA_CV);
    expect(p.workHistory).toHaveLength(2);
    expect(p.workHistory[0]).toMatchObject({ startYear: 2019, isCurrent: true, endYear: null });
    expect(p.workHistory[1]).toMatchObject({ startYear: 2015, endYear: 2018 });
  });

  it("reads Danish language names, each with its own level", () => {
    const byLang = Object.fromEntries(parseCvSections(DA_CV).languages.map((l) => [l.lang, l.level]));
    expect(byLang).toMatchObject({ da: "native", de: "B1", pl: "A2" });
    expect(Object.keys(byLang).sort()).toEqual(["da", "de", "en", "pl"]);
    // A language named without a level is not a statement about the person.
    expect(parseCvSections("Hirtshals, Danmark\nTysk").languages).toEqual([]);
  });

  it("reads education, certificates and availability", () => {
    const p = parseCvSections(DA_CV);
    expect(p.education[0]?.educationTypeSlug).toBe("vocational");
    expect(p.certificates.length).toBeGreaterThanOrEqual(1);
    expect(p.availability.map((a) => a.key)).toEqual(expect.arrayContaining(["willingToRelocate", "hasTransport"]));
  });

  it("treats an hourly Danish wage as no monthly expectation", () => {
    expect(parseCvSections("Løn: 3000 € pr. time").salary).toBeNull();
  });
});

describe("Swedish never changes another language's reading (review #3389 P2-1)", () => {
  // Expected outputs were generated by main 8f13c5d0's parser, before the
  // Swedish lexicon existed. The Polish CV carries "Polska" in its address and
  // in an employer name; the German one has an employer called "Helger".
  for (const [lang, text] of Object.entries(OTHER_LANGUAGE_CVS)) {
    it(`${lang}: identical to main`, () => {
      expect(parseCvSections(text)).toEqual(
        (OTHER_LANGUAGE_EXPECTED as Record<string, unknown>)[lang],
      );
    });
  }
});

describe("any spoken language a CV names is proposed, never guessed", () => {
  const langs = (text: string) => parseCvSections(text).languages.map((l) => [l.lang, l.level]);

  it("a language outside the platform's interface languages, by its name in another language", () => {
    expect(langs("Turkų kalba – B1")).toEqual([["tr", "B1"]]);
    expect(langs("Türkçe B2")).toEqual([["tr", "B2"]]);
    expect(langs("Arabic: native")).toEqual([["ar", "native"]]);
    expect(langs("English C1, Turkish B2")).toEqual([
      ["en", "C1"],
      ["tr", "B2"],
    ]);
  });

  it("a name that contains another language's name is not that language", () => {
    expect(langs("белорусский B2")).toEqual([["be", "B2"]]);
    expect(langs("Belarussisch B2")).toEqual([["be", "B2"]]);
  });

  it("without a level it is proposed only under a languages heading, the level left to the person", () => {
    expect(langs("Languages\nTurkish\nEnglish")).toEqual([
      ["tr", null],
      ["en", null],
    ]);
    expect(langs("Cook, Turkish restaurant")).toEqual([]);
  });
});
