import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The `vacancy` entity's loader — behaviour against the public read.
 *
 * WHAT IS PINNED. An imported public advertisement opens in the Context Panel
 * through the SAME read its public page uses, under the same visibility rules:
 *
 *   • a live ad is shown with what the page states, in real Lithuanian copy;
 *   • a closed, expired or unknown ad is "no longer on your board" — the
 *     public reader answers `not_found` for all three and so does this;
 *   • an id that cannot name a row never reaches the database;
 *   • a read that failed says so, and is never mistaken for a closed ad;
 *   • nothing outside the public set reaches the view;
 *   • the actions are the ad's two existing controls, offered only when they
 *     can do something;
 *   • the registry dispatches the `vacancy` type here.
 *
 * The copy is the real `messages/lt.json`, so the strings asserted below are
 * the strings a person reads.
 */

const WEB = process.cwd(); // apps/web when vitest runs
const lt = {
  ...(JSON.parse(readFileSync(join(WEB, "messages/lt.json"), "utf8")) as Record<string, unknown>),
  labourMarket: JSON.parse(readFileSync(join(WEB, "messages/lt/labour-market.json"), "utf8")),
};

function lookup(path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], lt);
}

const getUserMock = vi.fn();
const readVacancyMock = vi.fn();
const readingMock = vi.fn();
const storedTitlesMock = vi.fn();

vi.mock("next-intl/server", () => ({
  getLocale: vi.fn(async () => "lt"),
  getTranslations: vi.fn(async (ns?: string) => {
    const full = (key: string) => (ns ? `${ns}.${key}` : key);
    const t = (key: string, values?: Record<string, string | number>) => {
      const raw = lookup(full(key));
      // A key that is not real copy comes back as the key, so a missing
      // string fails an assertion instead of passing as text.
      if (typeof raw !== "string") return full(key);
      return raw.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`));
    };
    (t as unknown as { has: (k: string) => boolean }).has = (key: string) =>
      typeof lookup(full(key)) === "string";
    return t;
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: getUserMock } })),
}));

vi.mock("@/lib/vacancy-store/vacancy-read", () => ({
  getPublicVacancyById: (...args: unknown[]) => readVacancyMock(...args),
}));

vi.mock("@/lib/opportunities/public-job-reading", () => ({
  readPublicJobForMember: (...args: unknown[]) => readingMock(...args),
}));

vi.mock("@/lib/vacancy-store/vacancy-translation-read", () => ({
  storedVacancyTitles: (...args: unknown[]) => storedTitlesMock(...args),
}));

// The chip builder is the REAL one (the public card's own); only the card's
// navigation helper, which cannot load outside Next, is stubbed.
vi.mock("@/lib/i18n/navigation", () => ({ Link: () => null }));

// The sibling resolvers are not under test here; stubbing them keeps the
// registry import from pulling the whole marketplace graph.
vi.mock("@/lib/world-state/job-context-server", () => ({ resolveJobContext: vi.fn() }));
vi.mock("@/lib/world-state/project-context-server", () => ({ resolveProjectContext: vi.fn() }));
vi.mock("@/lib/world-state/person-context-server", () => ({ resolvePersonContext: vi.fn() }));
vi.mock("@/lib/world-state/need-context-server", () => ({ resolveNeedContext: vi.fn() }));

const { resolveVacancyContext } = await import("./vacancy-context-server");
const { resolveEntityContext, REGISTERED_ENTITY_TYPES } = await import("./resolvers");

const ID = "7b1d2c3e-4f50-4a61-8b72-9c8d0e1f2a3b";
const AD_URL = "arbetsformedlingen.se/platsbanken/annonser/29999001";

function stored(over: Record<string, unknown> = {}) {
  return {
    storeId: ID,
    providerKey: "arbetsformedlingen",
    externalId: "EXT-29999001",
    contentHash: "hash-PRIVATE-c0ffee",
    titleRaw: "Snickare till byggprojekt",
    descriptionRaw: "FULL-ADVERT-BODY ring Kalle 070-000 00 00",
    sourceLanguage: "sv",
    employer: {
      name: "Bygg AB",
      externalOrgId: "ORG-5560001234",
      homepage: "bygg-private-homepage.example",
    },
    location: { country: "SE", region: "Stockholms län", city: "Stockholm", lat: 59.3293, lng: 18.0686 },
    compensation: { currency: "SEK", min: 30000, max: 35000, description: "PAY-FREE-TEXT" },
    employmentForm: "permanent",
    workingTime: "full_time",
    positions: 3,
    startDate: null,
    publishedAt: "2026-12-01T08:00:00.000Z",
    expiresAt: null,
    professionSlug: "carpenter",
    skillSlugs: ["SKILL-SLUG-PRIVATE"],
    requiredLanguages: [],
    applicationUrl: AD_URL,
    attributionCode: "vacancySources.attribution.arbetsformedlingen",
    translations: {},
    ...over,
  };
}

function ready(over: Record<string, unknown> = {}) {
  return {
    kind: "ready",
    workerId: "WORKER-PRIVATE",
    matchable: true,
    match: {
      strengths: [{ criterion: "profession", class: "weighted", outcome: "met", source: "s" }],
      blocking: [{ criterion: "language", class: "hard", outcome: "not_met", source: "s" }],
      negotiables: [],
      missingFacts: [],
    },
    band: "conflict",
    whyCodes: ["language_missing"],
    adGaps: [],
    interestAvailable: true,
    interest: { status: null, handoff: null },
    alternatives: [],
    ...over,
  };
}

async function open(id: string = ID) {
  const res = await resolveVacancyContext(id);
  if (res.kind !== "context") throw new Error(`expected a view, got: ${res.reason}`);
  return res.view;
}

beforeEach(() => {
  getUserMock.mockReset().mockResolvedValue({ data: { user: { id: "user-1" } } });
  readVacancyMock.mockReset().mockResolvedValue({ status: "ok", vacancy: stored() });
  readingMock.mockReset().mockResolvedValue(ready());
  storedTitlesMock.mockReset().mockReturnValue(new Map());
});

describe("a live imported ad opens with what its public page states", () => {
  it("reads through the public reader, with the caller's own client and the selected id", async () => {
    await open();
    expect(readVacancyMock).toHaveBeenCalledTimes(1);
    const [client, id] = readVacancyMock.mock.calls[0];
    expect(id).toBe(ID);
    // The caller's own client — RLS is what authorises the row.
    expect((client as { auth: { getUser: unknown } }).auth.getUser).toBe(getUserMock);
    // …and the person's reading is the public page's own call, for that user.
    expect(readingMock).toHaveBeenCalledWith(client, "user-1", expect.objectContaining({ storeId: ID }));
  });

  it("shows title, employer, place, pay, terms, publication date and source — in Lithuanian", async () => {
    const view = await open();
    expect(view.ref).toEqual({ type: "vacancy", id: ID });
    expect(view.title).toBe("Snickare till byggprojekt");
    expect(view.titleLanguage).toBe("sv");
    expect(view.badge).toBeNull();
    expect(view.facts).toEqual([
      { label: "Darbdavys", value: "Bygg AB" },
      { label: "Vieta", value: "Stockholm, Stockholms län, Švedija" },
      { label: "Atlygis kaip paskelbta", value: expect.stringMatching(/^30.000–35.000 SEK$/) },
      // Each published term under its own label — a working time is never
      // stated as an employment form.
      { label: "Įdarbinimo forma", value: "Neterminuota" },
      { label: "Pamainos ir valandos", value: "Visa darbo diena" },
      { label: "Žmonių", value: "3" },
    ]);
    expect(view.history).toEqual([
      { text: expect.stringMatching(/^Paskelbta .*2026/), at: null },
    ]);
    // The source is credited on every view; a foreign ad names its language.
    expect(view.contactNote).toBe(
      [
        "Šaltinis: Arbetsförmedlingen (JobTech Development). Skelbimo turinys priklauso jį paskelbusiam darbdaviui.",
        "Skelbimo kalba: švedų",
      ].join("\n"),
    );
    expect(view.related).toEqual([]);
  });

  it("states the engine's reading — band, its reason, met and failed criteria — and no score", async () => {
    const view = await open();
    expect(view.description).toBe("Nesuderinama · reikalaujama kalba, kurios nenurodėte");
    expect(view.requirements).toEqual([
      { label: "Profesija", met: true },
      { label: "Kalba", met: false },
    ]);
    expect(view.recommendations).toEqual([]);
    expect(JSON.stringify(view)).not.toMatch(/\d\s?%/);
  });

  it("offers the ad's two existing controls: 'I want this job' and the original advertisement", async () => {
    const view = await open();
    expect(view.actions.map((a) => a.kind)).toEqual(["vacancy_interest", "source_advertisement"]);
    const [interest, original] = view.actions;
    if (interest.kind !== "vacancy_interest" || original.kind !== "source_advertisement") {
      throw new Error("unexpected action kinds");
    }
    expect(interest.vacancyId).toBe(ID);
    expect(interest.initialStatus).toBeNull();
    expect(interest.initialHandoff).toBeNull();
    expect(interest.labels.express).toBe("Noriu šio darbo");
    expect(interest.labels.scopeNote).toBe(
      "Tai ne paraiška, darbdaviui žinutė nesiunčiama. Kandidatuojama ir toliau per originalų skelbimą.",
    );
    // Every stable ineligibility code has words — a map, never a function.
    expect(Object.keys(interest.labels.handoffIneligible).sort()).toEqual(
      [
        "employer_not_identifiable",
        "interest_not_active",
        "not_public_vacancy",
        "publication_date_unusable",
        "vacancy_not_live",
        "worker_not_matchable",
      ].sort(),
    );
    for (const words of Object.values(interest.labels)) {
      if (typeof words === "string") expect(words).not.toMatch(/^opportunities\./);
    }
    expect(original).toEqual({
      kind: "source_advertisement",
      url: AD_URL,
      openLabel: "Atidaryti originalų skelbimą",
      noticeText: "Kandidatavimas tęsiamas kitame portale — originaliame skelbime.",
      continueLabel: "Tęsti",
      dismissLabel: "Atšaukti",
    });
  });

  it("never hands the chat a chip that navigates out of the workspace", async () => {
    readingMock.mockResolvedValue({ kind: "no_worker" });
    const view = await open();
    const chips = [
      ...view.recommendations.map((r) => r.chipId),
      ...view.actions.flatMap((a) => (a.kind === "chip" ? [a.chipId] : [])),
    ];
    for (const chip of chips) expect(String(chip)).not.toMatch(/^link:/);
    // …and nothing in the view is an internal address of the public page.
    expect(JSON.stringify(view)).not.toContain("/jobs/");
  });
});

describe("the view is limited to the public set", () => {
  it("carries the publisher's own text, in its own language, as the job page prints it", async () => {
    const view = await open();
    expect(view.text).toEqual({ body: "FULL-ADVERT-BODY ring Kalle 070-000 00 00", language: "sv" });
  });

  it("an ad with no application address still says what the job is and how to apply", async () => {
    // The reviewer's case: an e-mail-only application. No original
    // advertisement to open, so the text is the only route to the job.
    readVacancyMock.mockResolvedValue({
      status: "ok",
      vacancy: stored({
        applicationUrl: null,
        descriptionRaw: "Snickare sökes.\nAnsök via e-post: jobb@bygg.example",
      }),
    });
    const view = await open();
    expect(view.actions.map((a) => a.kind)).toEqual(["vacancy_interest"]);
    expect(view.text).toEqual({
      body: "Snickare sökes.\nAnsök via e-post: jobb@bygg.example",
      language: "sv",
    });
  });

  it("an ad without text has no text section — never an empty one", async () => {
    readVacancyMock.mockResolvedValue({ status: "ok", vacancy: stored({ descriptionRaw: "" }) });
    expect((await open()).text).toBeNull();
  });

  it("lets nothing private through, whatever the stored row carries", async () => {
    const serialized = JSON.stringify(await open());
    for (const secret of [
      "bygg-private-homepage.example",
      "ORG-5560001234",
      "59.3293",
      "18.0686",
      "PAY-FREE-TEXT",
      "hash-PRIVATE-c0ffee",
      "EXT-29999001",
      "SKILL-SLUG-PRIVATE",
      "WORKER-PRIVATE",
    ]) {
      expect(serialized, `leaked: ${secret}`).not.toContain(secret);
    }
    // The ONLY address in the view is the publisher's own application address.
    expect(serialized.match(/[a-z0-9-]+\.(se|example|no|com)\b/gi) ?? []).toEqual([
      "arbetsformedlingen.se",
    ]);
  });

  it("says 'not stated' for what the publisher left out — never zero, never a guess", async () => {
    readVacancyMock.mockResolvedValue({
      status: "ok",
      vacancy: stored({
        employer: { name: null, externalOrgId: null, homepage: null },
        location: { country: "", region: null, city: null, lat: null, lng: null },
        compensation: { currency: null, min: null, max: null, description: null },
        employmentForm: "unknown",
        workingTime: "unknown",
        positions: null,
        applicationUrl: null,
      }),
    });
    const view = await open();
    expect(view.facts).toEqual([
      { label: "Darbdavys", value: "Nenurodyta", unknown: true },
      { label: "Vieta", value: "Nenurodyta", unknown: true },
      { label: "Atlygis kaip paskelbta", value: "Nenurodyta", unknown: true },
    ]);
    for (const f of view.facts) expect(f.value).not.toMatch(/^0\b/);
    // No published address: no exit control, and the note says why.
    expect(view.actions.map((a) => a.kind)).toEqual(["vacancy_interest"]);
    expect(view.contactNote).toContain("Šaltinis nepaskelbė šio skelbimo kandidatavimo adreso.");
  });

  it("a working time stated alone is not labelled as an employment form", async () => {
    readVacancyMock.mockResolvedValue({
      status: "ok",
      vacancy: stored({ employmentForm: "unknown", workingTime: "full_time" }),
    });
    const view = await open();
    expect(view.facts.map((f) => f.label)).not.toContain("Įdarbinimo forma");
    expect(view.facts).toContainEqual({ label: "Pamainos ir valandos", value: "Visa darbo diena" });
  });

  it("a single position is not printed, exactly as on the public page", async () => {
    readVacancyMock.mockResolvedValue({ status: "ok", vacancy: stored({ positions: 1 }) });
    const view = await open();
    expect(view.facts.map((f) => f.label)).not.toContain("Žmonių");
  });
});

describe("the automatic-translation note appears only where it applies", () => {
  it("a stored rendering is shown with the original title and the automatic-translation note", async () => {
    storedTitlesMock.mockReturnValue(
      new Map([[ID, { status: "available", title: "Stalius statybų projektui", provider: "p" }]]),
    );
    const view = await open();
    expect(storedTitlesMock).toHaveBeenCalledWith([expect.objectContaining({ storeId: ID })], "lt");
    expect(view.title).toBe("Stalius statybų projektui");
    expect(view.titleLanguage).toBe("lt");
    expect(view.facts).toContainEqual({
      label: "Originalus pavadinimas",
      value: "Snickare till byggprojekt",
    });
    expect(view.contactNote).toContain("Išversta iš švedų k.");
    expect(view.contactNote).toContain(
      "Automatinis vertimas. Skaičiai, valiuta, datos ir pavadinimai — kaip originale; originalas lieka faktas.",
    );
    expect(view.contactNote).not.toContain("Skelbimo kalba:");
  });

  it("an ad in the reader's own language carries no language line at all", async () => {
    readVacancyMock.mockResolvedValue({ status: "ok", vacancy: stored({ sourceLanguage: "lt" }) });
    const view = await open();
    expect(view.contactNote).toBe(
      "Šaltinis: Arbetsförmedlingen (JobTech Development). Skelbimo turinys priklauso jį paskelbusiam darbdaviui.",
    );
  });

  it("an unknown source is credited with the generic public-source line, never left uncredited", async () => {
    readVacancyMock.mockResolvedValue({
      status: "ok",
      vacancy: stored({ attributionCode: "vacancySources.attribution.some_future_source" }),
    });
    const view = await open();
    expect(view.contactNote.split("\n")[0]).toBe(
      "Paskelbta valstybinėje užimtumo tarnyboje. Rodome čia, kad rastumėte — tai nėra labourmarket.ai skelbimas.",
    );
  });
});

describe("the person's own state on the ad", () => {
  it("a recorded interest travels to the control and into the history", async () => {
    const handoff = { status: "queued", outreachState: "ineligible_too_new", consentGiven: true };
    readingMock.mockResolvedValue(ready({ interest: { status: "interested", handoff } }));
    const view = await open();
    const interest = view.actions[0];
    if (interest.kind !== "vacancy_interest") throw new Error("expected the interest control");
    expect(interest.initialStatus).toBe("interested");
    expect(interest.initialHandoff).toEqual(handoff);
    expect(view.history.map((h) => h.text)).toContain("Pareiškėte susidomėjimą.");
  });

  it("no worker profile: no verdict, no dead interest button — the profile is the next step", async () => {
    readingMock.mockResolvedValue({ kind: "no_worker" });
    const view = await open();
    expect(view.description).toBeNull();
    expect(view.requirements).toEqual([]);
    expect(view.actions.map((a) => a.kind)).toEqual(["source_advertisement"]);
    expect(view.recommendations).toEqual([
      {
        text: "Jūsų profilis dar per plonas, kad būtų galima tinkamai palyginti.",
        basis: "Iš jūsų profilio būsenos.",
        chipId: "profile",
      },
    ]);
  });

  it("an interest store that does not admit public ads yields no interest control", async () => {
    readingMock.mockResolvedValue(ready({ interestAvailable: false }));
    const view = await open();
    expect(view.actions.map((a) => a.kind)).toEqual(["source_advertisement"]);
  });

  it("a reading that failed leaves the ad on its own facts — no verdict is guessed", async () => {
    readingMock.mockRejectedValue(new Error("boom"));
    const view = await open();
    expect(view.title).toBe("Snickare till byggprojekt");
    expect(view.description).toBeNull();
    expect(view.requirements).toEqual([]);
    expect(view.recommendations).toEqual([]);
    expect(view.actions.map((a) => a.kind)).toEqual(["source_advertisement"]);
  });
});

describe("closed, expired and unknown ads — handled the way the public reader handles them", () => {
  const GONE = "Šito jūsų sąraše nebėra. Jis uždarytas arba jums nebematomas.";
  const UNREADABLE = "Šito dabar nepavyko perskaityti.";

  it("a closed or expired ad (the reader answers not_found) is 'no longer on your board'", async () => {
    readVacancyMock.mockResolvedValue({ status: "not_found" });
    expect(await resolveVacancyContext(ID)).toEqual({ kind: "unavailable", reason: GONE });
    // Nothing about the person is read for an ad that is not there.
    expect(readingMock).not.toHaveBeenCalled();
  });

  it("an id that cannot name a row never reaches the database", async () => {
    for (const bad of ["", "42", "arbetsformedlingen:29999001", "../jobs/1", `${ID}'; --`]) {
      expect(await resolveVacancyContext(bad)).toEqual({ kind: "unavailable", reason: GONE });
    }
    expect(readVacancyMock).not.toHaveBeenCalled();
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it("a read error is stated as a failed read, never as a closed ad", async () => {
    readVacancyMock.mockRejectedValue(new Error("vacancy_get_by_id_failed:57014"));
    expect(await resolveVacancyContext(ID)).toEqual({ kind: "unavailable", reason: UNREADABLE });
  });

  it("an unprovisioned store is a failed read too", async () => {
    readVacancyMock.mockResolvedValue({ status: "not_provisioned" });
    expect(await resolveVacancyContext(ID)).toEqual({ kind: "unavailable", reason: UNREADABLE });
  });

  it("without a signed-in reader there is no member projection and no read", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });
    expect(await resolveVacancyContext(ID)).toEqual({ kind: "unavailable", reason: UNREADABLE });
    expect(readVacancyMock).not.toHaveBeenCalled();
  });
});

describe("the registry opens a vacancy through this loader", () => {
  it("the type is registered and allowlisted", () => {
    expect(REGISTERED_ENTITY_TYPES).toContain("vacancy");
  });

  it("a `vacancy` selection resolves to the ad's view — the address never enters into it", async () => {
    const res = await resolveEntityContext({ type: "vacancy", id: ID }, "unknown-type");
    expect(res.kind).toBe("context");
    if (res.kind !== "context") return;
    expect(res.view.ref).toEqual({ type: "vacancy", id: ID });
    expect(res.view.title).toBe("Snickare till byggprojekt");
  });

  it("an unregistered type still degrades honestly", async () => {
    expect(await resolveEntityContext({ type: "advert", id: ID }, "unknown-type")).toEqual({
      kind: "unavailable",
      reason: "unknown-type",
    });
    expect(readVacancyMock).not.toHaveBeenCalled();
  });
});
