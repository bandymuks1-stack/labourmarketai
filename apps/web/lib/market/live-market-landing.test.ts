import { describe, expect, it } from "vitest";

import type { PublicVacancyPreview } from "@/lib/vacancy-store/public-vacancy-preview";
import {
  LANDING_VACANCY_SAMPLE_SIZE,
  isVisitorLanguage,
  landingVacancyFingerprint,
  pickLandingVacancySample,
} from "./live-market-landing";

/**
 * THE LANDING SAMPLE NEVER SHOWS TWO CARDS A VISITOR CANNOT TELL APART
 * (owner directive 2026-09-24, landing verified at 375px).
 *
 * Measured anonymously on production (375×812, 2026-09-23): the open-jobs
 * band rendered two cards reading "Sandėlio darbuotojas / Terminalarbetare /
 * Ne visa darbo diena / 10 vietos / 2026-09-23" — two different vacancies
 * that looked like one bug. The anonymous projection carries no employer,
 * place or raw title by owner directive (2026-08-24), so the card has no
 * distinguishing fact to add; the selector must instead skip a row whose
 * card would look identical to one already chosen.
 *
 * These fixtures reproduce that pair exactly, and the negative control below
 * proves the OLD selection (first four in order) would have shown it.
 */

function row(i: number, over: Partial<PublicVacancyPreview> = {}): PublicVacancyPreview {
  return {
    id: `33333333-3333-4333-8333-${String(i).padStart(12, "0")}`,
    title: null,
    professionSlug: "warehouse_worker",
    occupation: "Terminalarbetare",
    employmentForm: null,
    workingTime: "part_time",
    positions: 10,
    compensationCurrency: null,
    compensationMin: null,
    compensationMax: null,
    sourceLanguage: "sv",
    attributionCode: null,
    publishedAt: "2026-09-23T06:15:00Z",
    ...over,
  };
}

/** The production pair, then rows that each look different. */
const LOOKALIKE_PAGE: readonly PublicVacancyPreview[] = [
  row(1),
  // Same employer's second listing — a different vacancy, an identical card.
  row(2, { publishedAt: "2026-09-23T11:40:00Z" }),
  row(3, { professionSlug: "cook", occupation: "Kock", workingTime: "full_time", positions: 1 }),
  row(4, { professionSlug: "driver", occupation: "Chaufför", employmentForm: "permanent", positions: 1 }),
  row(5, { professionSlug: "teacher", occupation: "Lärare i grundskolan", positions: null }),
  row(6, { professionSlug: "cook", occupation: "Kock", workingTime: "full_time", positions: 1 }),
  row(7, { professionSlug: "electrician", occupation: "Elektriker", positions: 2 }),
];

const looks = (sample: readonly PublicVacancyPreview[]) =>
  sample.map((v) => landingVacancyFingerprint(v));

describe("pickLandingVacancySample — distinct-looking rows only", () => {
  it("never picks two rows whose cards would look identical", () => {
    const sample = pickLandingVacancySample(LOOKALIKE_PAGE);
    expect(sample).toHaveLength(LANDING_VACANCY_SAMPLE_SIZE);
    expect(new Set(looks(sample)).size).toBe(sample.length);
    // The production pair: the first is kept, its look-alike is skipped, and
    // the next DIFFERENT rows fill the sample in the board's own order.
    expect(sample.map((v) => v.id.slice(-1))).toEqual(["1", "3", "4", "5"]);
  });

  it("NEGATIVE CONTROL — the pre-2026-09-24 selection showed the pair", () => {
    // What the selector used to do: slugged rows first, first four in order.
    const old = LOOKALIKE_PAGE.filter((v) => v.professionSlug).slice(0, LANDING_VACANCY_SAMPLE_SIZE);
    const seen = looks(old);
    expect(new Set(seen).size).toBeLessThan(old.length);
    expect(seen[0]).toBe(seen[1]);
  });

  it("keeps the board's order and the slugged-first preference", () => {
    const page = [
      row(1, { professionSlug: null, occupation: "Snickare" }),
      row(2, { professionSlug: "cook", occupation: "Kock" }),
      row(3, { professionSlug: null, occupation: null }),
      row(4, { professionSlug: "driver", occupation: "Chaufför" }),
    ];
    expect(pickLandingVacancySample(page).map((v) => v.id.slice(-1))).toEqual(["2", "4", "1"]);
  });

  it("is SHORTER, never padded with a look-alike, when the page has fewer distinct looks", () => {
    const page = [row(1), row(2), row(3), row(4, { professionSlug: "cook", occupation: "Kock" })];
    const sample = pickLandingVacancySample(page);
    expect(sample.map((v) => v.id.slice(-1))).toEqual(["1", "4"]);
    expect(sample.length).toBeLessThan(LANDING_VACANCY_SAMPLE_SIZE);
  });

  it("an empty page is an empty sample", () => {
    expect(pickLandingVacancySample([])).toEqual([]);
  });

  /**
   * REVIEW ROUND 2 (P2). The first fingerprint hashed the RAW `employmentForm`
   * and `workingTime`, but the card paints a chip only for the keys of its own
   * label tables (permanent / temporary / seasonal; full_time / part_time).
   * `unknown` is about half of production and `assignment` occurs too; the
   * card paints NO chip for either, so two rows differing only there were two
   * fingerprints and one look. The fingerprint now hashes what the card
   * paints, through the card's own `publicVacancyCardFacts`.
   */
  it("picks ONE of two rows that differ only in a form or time the card paints no chip for", () => {
    const forms = [row(1, { employmentForm: "unknown" }), row(2, { employmentForm: "assignment" })];
    expect(pickLandingVacancySample(forms).map((v) => v.id.slice(-1))).toEqual(["1"]);
    const times = [
      row(1, { workingTime: "unknown" }),
      row(2, { workingTime: "shift" }),
      row(3, { workingTime: null }),
    ];
    expect(pickLandingVacancySample(times).map((v) => v.id.slice(-1))).toEqual(["1"]);
  });

  it("NEGATIVE CONTROL — a fingerprint of the RAW fields told the pair apart and picked both", () => {
    const raw = (v: PublicVacancyPreview) =>
      JSON.stringify([
        v.professionSlug ?? v.occupation ?? null,
        v.occupation ?? null,
        v.employmentForm ?? null,
        v.workingTime ?? null,
        v.positions !== null && v.positions > 1 ? v.positions : null,
        v.publishedAt ? v.publishedAt.slice(0, 10) : null,
      ]);
    const a = row(1, { employmentForm: "unknown" });
    const b = row(2, { employmentForm: "assignment" });
    expect(raw(a)).not.toBe(raw(b));
    expect(landingVacancyFingerprint(a)).toBe(landingVacancyFingerprint(b));
  });
});

describe("landingVacancyFingerprint — exactly what the anonymous card paints", () => {
  const base = row(1);

  it("differs on every fact the card renders", () => {
    const f = landingVacancyFingerprint(base);
    for (const over of [
      { professionSlug: "cook" },
      { occupation: "Lagerarbetare" },
      { employmentForm: "temporary" },
      { workingTime: "full_time" },
      { positions: 3 },
      { publishedAt: "2026-09-22T23:59:00Z" },
    ] satisfies Partial<PublicVacancyPreview>[]) {
      expect(landingVacancyFingerprint(row(1, over)), JSON.stringify(over)).not.toBe(f);
    }
  });

  it("ignores what the card does NOT render — the id, the time of day, compensation, one position", () => {
    const f = landingVacancyFingerprint(base);
    expect(landingVacancyFingerprint(row(2))).toBe(f);
    expect(landingVacancyFingerprint(row(1, { publishedAt: "2026-09-23T23:59:59Z" }))).toBe(f);
    expect(
      landingVacancyFingerprint(
        row(1, { compensationCurrency: "SEK", compensationMin: 30000, compensationMax: 34000 }),
      ),
    ).toBe(f);
    // The card prints the positions chip only above one, so 1 and null look alike.
    expect(landingVacancyFingerprint(row(1, { positions: 1 }))).toBe(
      landingVacancyFingerprint(row(1, { positions: null })),
    );
    // …and a form or time the card has no label for paints no chip, like null.
    for (const over of [
      { employmentForm: "unknown" },
      { employmentForm: "assignment" },
      { workingTime: "unknown" },
      { workingTime: "shift" },
    ] satisfies Partial<PublicVacancyPreview>[]) {
      const blank = { employmentForm: null, workingTime: null, ...over };
      expect(landingVacancyFingerprint(row(1, blank)), JSON.stringify(over)).toBe(
        landingVacancyFingerprint(row(1, { employmentForm: null, workingTime: null })),
      );
    }
  });

  it("differs on every form and time the card HAS a label for", () => {
    const forms = ["permanent", "temporary", "seasonal", null].map((employmentForm) =>
      landingVacancyFingerprint(row(1, { employmentForm })),
    );
    expect(new Set(forms).size).toBe(forms.length);
    const times = ["full_time", "part_time", null].map((workingTime) =>
      landingVacancyFingerprint(row(1, { workingTime })),
    );
    expect(new Set(times).size).toBe(times.length);
  });

  it("the published DAY is the card's UTC day, whatever offset the timestamp carries", () => {
    // The card prints the UTC calendar day (lib/time/display); a `+02:00`
    // timestamp before midnight UTC is the previous day on the card.
    expect(landingVacancyFingerprint(row(1, { publishedAt: "2026-09-23T01:15:00+02:00" }))).toBe(
      landingVacancyFingerprint(row(1, { publishedAt: "2026-09-22T23:15:00Z" })),
    );
    expect(landingVacancyFingerprint(row(1, { publishedAt: "2026-09-23T01:15:00+02:00" }))).not.toBe(
      landingVacancyFingerprint(row(1, { publishedAt: "2026-09-23T06:15:00Z" })),
    );
  });

  it("a row heading with its occupation (no slug) is distinct from a slugged row of the same occupation", () => {
    // The card heads the slugged row with the profession name in the reader's
    // language and the unslugged row with the publisher's occupation words.
    expect(landingVacancyFingerprint(row(1, { professionSlug: null }))).not.toBe(
      landingVacancyFingerprint(base),
    );
  });

  it("an advert in another language than the visitor's paints no occupation line, so it does not tell two rows apart", () => {
    // Owner rule 2026-12-20: the card shows no second line in the publisher's
    // words under a localized heading, only the language chip. Two such rows
    // that differ only in that line look alike to that visitor, and only one
    // is picked.
    const other = row(1, { occupation: "Lagerarbetare" });
    expect(landingVacancyFingerprint(other, "lt")).toBe(landingVacancyFingerprint(base, "lt"));
    // NEGATIVE CONTROL: in the visitor's own language the line is painted.
    expect(landingVacancyFingerprint(other, "sv")).not.toBe(landingVacancyFingerprint(base, "sv"));
    // A row with no slug heads with its occupation, which still tells them apart.
    expect(
      landingVacancyFingerprint(row(1, { professionSlug: null, occupation: "Lagerarbetare" }), "lt"),
    ).not.toBe(landingVacancyFingerprint(row(1, { professionSlug: null }), "lt"));    // An occupation the catalogue leaves out heads the card itself, slug or
    // not, so it tells two rows apart too (`publicJobCatalogueName`).
    expect(
      landingVacancyFingerprint(row(1, { professionSlug: "driver", occupation: "Specialistofficer" }), "lt"),
    ).not.toBe(landingVacancyFingerprint(row(1, { professionSlug: "driver", occupation: "Doktorand" }), "lt"));
  });

  it("the language chip is the card's: one per language, read the card's way", () => {
    // The card and this fingerprint share one predicate, so "SV", "sv_SE" and
    // "sv-SE" are all the Swedish chip, and Norwegian is another chip.
    const sv = landingVacancyFingerprint(base, "lt");
    for (const sourceLanguage of ["SV", "sv_SE", "sv-SE"]) {
      expect(landingVacancyFingerprint(row(1, { sourceLanguage }), "lt"), sourceLanguage).toBe(sv);
    }
    expect(landingVacancyFingerprint(row(1, { sourceLanguage: "no" }), "lt")).not.toBe(sv);
    // NEGATIVE CONTROL: no visitor language, no chip.
    expect(landingVacancyFingerprint(row(1, { sourceLanguage: "no" }))).toBe(landingVacancyFingerprint(base));
  });
});

/**
 * ADVERTS IN THE VISITOR'S LANGUAGE COME FIRST (owner decision 2026-11-15).
 *
 * The owner saw only Swedish adverts on the landing and decided: the
 * visitor's language first, then the other suitable adverts — a sort
 * priority, NEVER a filter; suitable offers from other EU countries are never
 * hidden because of their language.
 */
describe("pickLandingVacancySample — the visitor's language first, never a filter", () => {
  const mixed = [
    row(1, { professionSlug: "cook", occupation: "Kock" }),
    row(2, { professionSlug: "driver", occupation: "Chaufför", employmentForm: "permanent", positions: 1 }),
    row(3, { professionSlug: "electrician", occupation: "Elektrikas", sourceLanguage: "lt", positions: 2 }),
    row(4, { professionSlug: "teacher", occupation: "Lärare", positions: null }),
    row(5, { professionSlug: null, occupation: "Suvirintojas", sourceLanguage: "lt-LT", positions: 3 }),
    row(6, { professionSlug: "cleaner", occupation: "Städare", positions: 4 }),
  ];
  const ids = (sample: readonly PublicVacancyPreview[]) => sample.map((v) => v.id.slice(-1));

  it("puts the visitor's own-language adverts first, slugged first among them", () => {
    expect(ids(pickLandingVacancySample(mixed, "lt"))).toEqual(["3", "5", "1", "2"]);
  });

  it("fills the rest with adverts in other languages — they are never dropped for their language", () => {
    const sample = pickLandingVacancySample(mixed, "lt");
    expect(sample.filter((v) => !isVisitorLanguage(v.sourceLanguage, "lt"))).toHaveLength(2);
    // An English visitor has no English advert on this page: the sample is the
    // board's own selection, exactly as without a language.
    expect(ids(pickLandingVacancySample(mixed, "en"))).toEqual(ids(pickLandingVacancySample(mixed)));
    expect(pickLandingVacancySample(mixed, "en")).toHaveLength(LANDING_VACANCY_SAMPLE_SIZE);
  });

  it("keeps the board's order inside each language group", () => {
    const sv = pickLandingVacancySample(mixed, "sv");
    expect(ids(sv)).toEqual(["1", "2", "4", "6"]);
  });

  it("still skips a look-alike; the language chip tells a foreign advert from the visitor's own", () => {
    // Two foreign adverts in the same language with the same face: one only,
    // whatever spelling the language code arrives in.
    const same = [row(1, { occupation: null }), row(2, { occupation: null, sourceLanguage: "SV" })];
    expect(ids(pickLandingVacancySample(same, "lt"))).toEqual(["1"]);
    // The visitor's own advert carries no chip and a foreign one does, so
    // these two DO look different (owner rule 2026-12-20, review of #4142).
    const differ = [row(1, { occupation: null }), row(2, { sourceLanguage: "lt", occupation: null })];
    expect(ids(pickLandingVacancySample(differ, "lt"))).toEqual(["2", "1"]);
  });

  it("reads a regional code as its language, and nothing as no language", () => {
    expect(isVisitorLanguage("sv-SE", "sv")).toBe(true);
    expect(isVisitorLanguage("SV", "sv")).toBe(true);
    expect(isVisitorLanguage("lt", "lv")).toBe(false);
    expect(isVisitorLanguage(null, "lt")).toBe(false);
  });
});
