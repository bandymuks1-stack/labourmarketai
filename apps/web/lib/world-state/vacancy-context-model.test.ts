import { describe, expect, it } from "vitest";

import type { PublicJobReading } from "@/lib/opportunities/public-job-reading";
import type { StoredPublicVacancyV1 } from "@/lib/vacancy-store/vacancy-read";
import { deriveVacancyContextModel } from "./vacancy-context-model";

/**
 * The `vacancy` entity's panel model.
 *
 * What matters here is the BOUNDARY: the stored row of an imported ad carries
 * more than its public page shows, and the panel may show only what the page
 * shows. These tests feed the model a row with every private field filled and
 * prove none of it comes out the other side.
 */

const ID = "7b1d2c3e-4f50-4a61-8b72-9c8d0e1f2a3b";

/** A stored row with EVERY field set — including the ones the page hides. */
function stored(over: Record<string, unknown> = {}): StoredPublicVacancyV1 {
  return {
    storeId: ID,
    providerKey: "arbetsformedlingen",
    externalId: "EXT-29999001",
    contentHash: "hash-PRIVATE-c0ffee",
    lifecycle: "active",
    channel: "stream",
    titleRaw: "Snickare till byggprojekt",
    descriptionRaw: "FULL-ADVERT-BODY ring Kalle 070-000 00 00",
    sourceLanguage: "sv",
    employer: {
      name: "Bygg AB",
      externalOrgId: "ORG-5560001234",
      homepage: "bygg-private-homepage.example",
    },
    location: {
      country: "SE",
      region: "Stockholms län",
      city: "Stockholm",
      lat: 59.3293,
      lng: 18.0686,
    },
    compensation: { currency: "SEK", min: 30000, max: 35000, description: "PAY-FREE-TEXT" },
    employmentForm: "permanent",
    workingTime: "full_time",
    positions: 3,
    startDate: "2027-01-10",
    publishedAt: "2026-12-01T08:00:00.000Z",
    expiresAt: "2027-01-31T00:00:00.000Z",
    capturedAt: "2026-12-01T09:00:00.000Z",
    occupationRaw: "Snickare",
    occupationConceptId: "CONCEPT-PRIVATE",
    professionSlug: "carpenter",
    skillSlugs: ["SKILL-SLUG-PRIVATE"],
    categorizationOrigin: "derived",
    requiredLanguages: ["sv"],
    applicationUrl: "arbetsformedlingen.se/platsbanken/annonser/29999001",
    attributionCode: "vacancySources.attribution.arbetsformedlingen",
    translation: null,
    translations: {},
    ...over,
  } as unknown as StoredPublicVacancyV1;
}

function ready(over: Record<string, unknown> = {}): PublicJobReading {
  return {
    kind: "ready",
    workerId: "WORKER-PRIVATE",
    matchable: true,
    match: {
      strengths: [
        { criterion: "profession", class: "weighted", outcome: "met", source: "s" },
        { criterion: "country_location", class: "weighted", outcome: "met", source: "s" },
        { criterion: "country_location", class: "weighted", outcome: "met", source: "s2" },
      ],
      blocking: [{ criterion: "language", class: "hard", outcome: "not_met", source: "s" }],
      negotiables: [],
      missingFacts: [{ criterion: "start_date", side: "worker", source: "s" }],
    },
    band: "conflict",
    whyCodes: ["language_missing"],
    adGaps: [],
    interestAvailable: true,
    interest: { status: null, handoff: null },
    alternatives: [],
    ...over,
  } as unknown as PublicJobReading;
}

const derive = (
  vacancy: StoredPublicVacancyV1,
  reading: PublicJobReading | null = null,
  extra: { readerLocale?: string; rendering?: { title: string | null; provider: string | null } | null } = {},
) =>
  deriveVacancyContextModel({
    vacancy,
    vacancyId: ID,
    readerLocale: extra.readerLocale ?? "lt",
    rendering: extra.rendering ?? null,
    reading,
  });

describe("vacancy panel model — the public set, and nothing else", () => {
  it("carries exactly the fields the member side of the public page states", () => {
    const model = derive(stored(), ready());
    expect(Object.keys(model).sort()).toEqual(
      [
        "applicationUrl",
        "attributionCode",
        "city",
        "comparison",
        "country",
        "employerName",
        "employmentForm",
        "interest",
        "language",
        "payCurrency",
        "payMax",
        "payMin",
        "positions",
        "publishedAt",
        "region",
        "sourceLanguage",
        "text",
        "title",
        "titleLanguage",
        "titleOriginal",
        "vacancyId",
        "workingTime",
      ].sort(),
    );
    expect(model).toMatchObject({
      vacancyId: ID,
      title: "Snickare till byggprojekt",
      employerName: "Bygg AB",
      city: "Stockholm",
      region: "Stockholms län",
      country: "SE",
      payCurrency: "SEK",
      payMin: 30000,
      payMax: 35000,
      employmentForm: "permanent",
      workingTime: "full_time",
      positions: 3,
      publishedAt: "2026-12-01T08:00:00.000Z",
      applicationUrl: "arbetsformedlingen.se/platsbanken/annonser/29999001",
      attributionCode: "vacancySources.attribution.arbetsformedlingen",
    });
  });

  it("carries the publisher's own text, exactly as the public reader returned it", () => {
    // The member side of the public page prints this text, and for an ad with
    // no application address it is the only place that says how to apply.
    expect(derive(stored(), ready()).text).toBe("FULL-ADVERT-BODY ring Kalle 070-000 00 00");
    const emailOnly = derive(
      stored({ applicationUrl: null, descriptionRaw: "\n  Ansök via e-post till jobb@bygg.example\n" }),
    );
    expect(emailOnly.applicationUrl).toBeNull();
    expect(emailOnly.text).toBe("Ansök via e-post till jobb@bygg.example");
    // An ad with no text has none — never an empty section.
    expect(derive(stored({ descriptionRaw: "   " })).text).toBeNull();
  });

  it("the text is the publisher's words, never a stored rendering", () => {
    const model = derive(stored(), null, {
      rendering: {
        title: "Stalius statybų projektui",
        provider: "p",
        description: "RENDERED-BODY",
      } as { title: string; provider: string },
    });
    expect(model.title).toBe("Stalius statybų projektui");
    expect(model.text).toBe("FULL-ADVERT-BODY ring Kalle 070-000 00 00");
    expect(JSON.stringify(model)).not.toContain("RENDERED-BODY");
  });

  it("lets nothing private through — no ids, no coordinates, no stored extras", () => {
    const serialized = JSON.stringify(derive(stored(), ready()));
    for (const secret of [
      "bygg-private-homepage.example", // employer homepage
      "ORG-5560001234", // employer registry id
      "59.3293", // lat
      "18.0686", // lng
      "PAY-FREE-TEXT", // the free-text pay description
      "hash-PRIVATE-c0ffee", // content hash
      "EXT-29999001", // the publisher's own ad id
      "CONCEPT-PRIVATE",
      "SKILL-SLUG-PRIVATE",
      "WORKER-PRIVATE", // the reader's own worker id stays server-side too
      "2027-01-31", // expiry
      "2027-01-10", // start date — the public page does not print it
    ]) {
      expect(serialized, `leaked: ${secret}`).not.toContain(secret);
    }
  });

  it("keeps an unstated fact unknown — never zero, never a default", () => {
    const model = derive(
      stored({
        employer: { name: "  ", externalOrgId: null, homepage: null },
        location: { country: "", region: null, city: null, lat: null, lng: null },
        compensation: { currency: null, min: null, max: null, description: null },
        employmentForm: "unknown",
        workingTime: "unknown",
        positions: null,
        applicationUrl: null,
      }),
    );
    expect(model.employerName).toBeNull();
    expect(model.city).toBeNull();
    expect(model.region).toBeNull();
    expect(model.country).toBeNull();
    expect(model.payCurrency).toBeNull();
    expect(model.payMin).toBeNull();
    expect(model.payMax).toBeNull();
    expect(model.employmentForm).toBeNull();
    expect(model.workingTime).toBeNull();
    expect(model.positions).toBeNull();
    // No published address = no route at all, never a synthesised one.
    expect(model.applicationUrl).toBeNull();
  });
});

describe("vacancy panel model — whose words the title is", () => {
  it("a foreign ad with no stored rendering stays in the publisher's words, named as such", () => {
    const model = derive(stored());
    expect(model.language).toBe("original");
    expect(model.sourceLanguage).toBe("sv");
    expect(model.title).toBe("Snickare till byggprojekt");
    expect(model.titleOriginal).toBeNull();
    expect(model.titleLanguage).toBe("sv");
  });

  it("a stored rendering is presented, with the publisher's title kept beside it", () => {
    const model = derive(stored(), null, {
      rendering: { title: "Stalius statybų projektui", provider: "p" },
    });
    expect(model.language).toBe("rendered");
    expect(model.title).toBe("Stalius statybų projektui");
    expect(model.titleOriginal).toBe("Snickare till byggprojekt");
    expect(model.titleLanguage).toBe("lt");
  });

  it("an ad already in the reader's language is never called a translation", () => {
    const model = derive(stored(), null, {
      readerLocale: "sv",
      rendering: { title: "should never be used", provider: "p" },
    });
    expect(model.language).toBe("own");
    expect(model.title).toBe("Snickare till byggprojekt");
    expect(model.titleOriginal).toBeNull();
  });

  it("an unknown source language is left alone — no guessed language", () => {
    const model = derive(stored({ sourceLanguage: "" }), null, {
      rendering: { title: "should never be used", provider: "p" },
    });
    expect(model.language).toBe("own");
    expect(model.sourceLanguage).toBeNull();
    expect(model.title).toBe("Snickare till byggprojekt");
  });
});

describe("vacancy panel model — the person's reading", () => {
  it("no reading at all says nothing about fit and offers no interest control", () => {
    const model = derive(stored(), null);
    expect(model.comparison).toEqual({ kind: "not_compared" });
    expect(model.interest).toEqual({ offered: false, status: null, handoff: null });
  });

  it("no worker profile points at the profile, never at a verdict", () => {
    const model = derive(stored(), { kind: "no_worker" });
    expect(model.comparison).toEqual({ kind: "profile_needed" });
    expect(model.interest.offered).toBe(false);
  });

  it("a profile the engine cannot compare yet is 'profile needed', not 'no fit'", () => {
    const model = derive(stored(), ready({ matchable: false }));
    expect(model.comparison).toEqual({ kind: "profile_needed" });
  });

  it("an assessed reading is the engine's band and codes — met and failed criteria, no score", () => {
    const model = derive(stored(), ready());
    expect(model.comparison).toEqual({
      kind: "assessed",
      band: "conflict",
      whyCodes: ["language_missing"],
      // Deduplicated; a fact nobody stated (`start_date`) is NOT a failure.
      metCriteria: ["profession", "country_location"],
      unmetCriteria: ["language"],
    });
    expect(JSON.stringify(model.comparison)).not.toMatch(/score|pct|percent/i);
  });

  it("interest is offered only when the store admits a public ad", () => {
    expect(derive(stored(), ready({ interestAvailable: false })).interest.offered).toBe(false);
    const model = derive(
      stored(),
      ready({
        interest: {
          status: "interested",
          handoff: { status: "queued", outreachState: "ineligible_too_new", consentGiven: false },
        },
      }),
    );
    expect(model.interest).toEqual({
      offered: true,
      status: "interested",
      handoff: { status: "queued", outreachState: "ineligible_too_new", consentGiven: false },
    });
  });
});
