import { describe, expect, it } from "vitest";

import {
  parseExternalWorkerReferral,
  resolveCountryIso2,
  toDeclaredContext,
} from "./external-referral-contract";
import { declaredContextItems } from "./model";

/**
 * The partner's `NONSTOP_WORKER_REFERRAL` v1 envelope, exactly as
 * `buildWorkerReferral` in the partner repository emits it (contract fixture,
 * not a live payload).
 */
function envelope(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    kind: "NONSTOP_WORKER_REFERRAL",
    leadId: "lead_7f3a9c2e",
    receivedAt: "2026-09-16T10:15:00.000Z",
    locale: "lt",
    worker: {
      subjectType: "INDIVIDUAL_WORKER",
      professions: [{ id: "tiler", raw: "plytelių klojėjas" }, { raw: "apdailininkas" }],
      sectors: ["construction", "finishing"],
      skills: ["plytelės", "glaistymas"],
      yearsClaimed: 7,
      languages: ["lt", "ru"],
      residenceCountry: "LT",
      availability: "AVAILABLE_NOW",
      destinations: ["NO", "SE"],
      mobilityScope: "EU_WIDE",
      freeText: "Dirbau 7 metus Norvegijoje.",
      contact: { name: "Jonas J.", phone: "+37060000000", email: "Jonas@Example.com" },
    },
    consent: {
      given: true,
      text: "Sutinku, kad mano duomenys būtų perduoti LabourMarket.ai platesnei paieškai.",
      version: "worker-broader-search-v1",
    },
    requests: ["WORKER_PROFILE", "OPPORTUNITY_SEARCH", "OPPORTUNITY_DELIVERY"],
    ...over,
  };
}

describe("external worker referral contract v1", () => {
  it("accepts the partner's envelope exactly as it emits it", () => {
    const r = parseExternalWorkerReferral(envelope());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.envelope.leadId).toBe("lead_7f3a9c2e");
    // The address is normalised for the invitation's addressee.
    expect(r.envelope.worker.contact.email).toBe("jonas@example.com");
  });

  it("NO CONSENT, NO ENVELOPE — given:false, missing text/version, absent consent", () => {
    for (const bad of [
      { consent: { given: false, text: "x", version: "worker-broader-search-v1" } },
      { consent: { given: true, text: "", version: "worker-broader-search-v1" } },
      { consent: { given: true, text: "x", version: "" } },
      { consent: undefined },
    ]) {
      const r = parseExternalWorkerReferral(envelope(bad));
      expect(r.ok, JSON.stringify(bad)).toBe(false);
      if (!r.ok) expect(r.issues.some((i) => i.startsWith("consent"))).toBe(true);
    }
  });

  it("consent cannot be inferred from anything else: a flag on the worker is refused as unknown", () => {
    const e = envelope({ consent: undefined });
    (e.worker as Record<string, unknown>).reach = "NONSTOP_AND_MARKET";
    const r = parseExternalWorkerReferral(e);
    expect(r.ok).toBe(false);
  });

  it("is STRICT: an unknown top-level or worker key is refused, so 'verified' has nowhere to travel", () => {
    expect(parseExternalWorkerReferral(envelope({ verified: true })).ok).toBe(false);
    const e = envelope();
    (e.worker as Record<string, unknown>).verified = true;
    expect(parseExternalWorkerReferral(e).ok).toBe(false);
    const f = envelope();
    (f.worker as Record<string, unknown>).profileId = "00000000-0000-0000-0000-000000000000";
    expect(parseExternalWorkerReferral(f).ok).toBe(false);
  });

  it("refuses an unknown kind, a wrong version and an unbounded reference", () => {
    expect(parseExternalWorkerReferral(envelope({ kind: "OTHER_PARTNER_THING" })).ok).toBe(false);
    expect(parseExternalWorkerReferral(envelope({ v: 2 })).ok).toBe(false);
    expect(parseExternalWorkerReferral(envelope({ leadId: "x".repeat(121) })).ok).toBe(false);
    expect(parseExternalWorkerReferral(envelope({ leadId: "" })).ok).toBe(false);
  });

  it("a country NAME is a residence, not a refusal (lead_4735a23a, 2026-09-22: \"Vietnam\" was refused and a consenting worker's referral was lost)", () => {
    const w = (residenceCountry: unknown) => ({ ...(envelope().worker as Record<string, unknown>), residenceCountry });
    for (const [typed, iso] of [["Vietnam", "VN"], ["vietnam", "VN"], ["Viet Nam", "VN"], ["Việt Nam", "VN"], ["Vietnamas", "VN"], ["Вьетнам", "VN"], ["VN", "VN"], ["vn", "VN"], ["Lithuania", "LT"], ["Ireland", "IE"], ["Saudi Arabia", "SA"], ["Polska", "PL"], ["Deutschland", "DE"], ["Oman", "OM"], ["Albania", "AL"], ["Bangladesh", "BD"], ["India", "IN"], ["Tunisia", "TN"], ["USA", "US"]] as const) {
      const r = parseExternalWorkerReferral(envelope({ worker: w(typed) }));
      expect(r.ok, typed).toBe(true);
      if (r.ok) expect(r.envelope.worker.residenceCountry, typed).toBe(iso);
    }
    // Not a country: the field is dropped, the consent is kept, nothing is guessed.
    for (const typed of ["Hanoi", "Europe", "somewhere in the Gulf", "ZZ", "x".repeat(80)]) {
      const r = parseExternalWorkerReferral(envelope({ worker: w(typed) }));
      expect(r.ok, typed).toBe(true);
      if (r.ok) {
        expect(r.envelope.worker.residenceCountry, typed).toBeUndefined();
        expect(toDeclaredContext(r.envelope)).not.toHaveProperty("residenceCountry");
      }
    }
    // Still bounded: an empty string or an essay is a schema refusal, as before.
    expect(parseExternalWorkerReferral(envelope({ worker: w("") })).ok).toBe(false);
    expect(parseExternalWorkerReferral(envelope({ worker: w("x".repeat(81)) })).ok).toBe(false);
    expect(resolveCountryIso2("Vietnam")).toBe("VN");
    expect(resolveCountryIso2("Viet Nam")).toBe("VN");
    expect(resolveCountryIso2("")).toBeNull();
  });

  it("destinations accept names or codes; an unresolvable wish is dropped from the LIST, the person is kept", () => {
    const w = (destinations: unknown) => ({ ...(envelope().worker as Record<string, unknown>), destinations });
    const r = parseExternalWorkerReferral(envelope({ worker: w(["Norway", "se", "Vietnam", "Mars", "NO"]) }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.envelope.worker.destinations).toEqual(["NO", "SE", "VN"]);
    // Malformed entries are still a schema refusal: empty string, an essay, a non-string.
    expect(parseExternalWorkerReferral(envelope({ worker: w([""]) })).ok).toBe(false);
    expect(parseExternalWorkerReferral(envelope({ worker: w(["x".repeat(81)]) })).ok).toBe(false);
    expect(parseExternalWorkerReferral(envelope({ worker: w([42]) })).ok).toBe(false);
    expect(parseExternalWorkerReferral(envelope({ worker: w("NO") })).ok).toBe(false);
  });

  it("issues name paths and codes only — never the values a person typed", () => {
    const r = parseExternalWorkerReferral(envelope({ leadId: "" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.join("\n")).not.toContain("Jonas");
    expect(r.issues.join("\n")).not.toContain("Norvegijoje");
  });

  it("EU_WIDE stays a scope on arrival — never materialised into member states", () => {
    const r = parseExternalWorkerReferral(envelope());
    if (!r.ok) throw new Error("fixture must parse");
    const ctx = toDeclaredContext(r.envelope);
    expect(ctx.mobilityScope).toBe("EU_WIDE");
    expect(ctx.destinations).toEqual(["NO", "SE"]);
  });

  it("declared context carries what was declared and DROPS the contact (no phone, no e-mail stored as context)", () => {
    const r = parseExternalWorkerReferral(envelope());
    if (!r.ok) throw new Error("fixture must parse");
    const ctx = toDeclaredContext(r.envelope) as unknown as Record<string, unknown>;
    expect(ctx).not.toHaveProperty("contact");
    expect(JSON.stringify(ctx)).not.toContain("+37060000000");
    expect(JSON.stringify(ctx)).not.toContain("jonas@example.com");
    expect(ctx.professions).toEqual([{ id: "tiler", raw: "plytelių klojėjas" }, { raw: "apdailininkas" }]);
    // Nothing in the stored shape can be read as a verification.
    expect(JSON.stringify(ctx).toLowerCase()).not.toContain("verif");
  });

  it("the declared context flattens into reviewable items the person can answer one by one", () => {
    const r = parseExternalWorkerReferral(envelope());
    if (!r.ok) throw new Error("fixture must parse");
    const items = declaredContextItems(toDeclaredContext(r.envelope));
    expect(items.map((i) => i.key)).toEqual([
      "professions:0",
      "professions:1",
      "sectors:0",
      "sectors:1",
      "skills:0",
      "skills:1",
      // Owner 2026-12-02: years and residence are review lines of their own.
      "experience:0",
      "languages:0",
      "languages:1",
      "residence:0",
      "destinations:0",
      "destinations:1",
    ]);
    // The partner's code travels with the item so the server can resolve it
    // against the registry and its aliases (Nonstop referral P2).
    expect(items[0]).toEqual({ key: "professions:0", group: "professions", label: "plytelių klojėjas", code: "tiler" });
    // A malformed stored blob renders as nothing to review, never as a crash.
    expect(declaredContextItems(null)).toEqual([]);
    expect(declaredContextItems("garbage")).toEqual([]);
    expect(declaredContextItems({ professions: "not-a-list" })).toEqual([]);
  });
});


describe("residence, city, readiness and right-to-work stay separate facts (2026-10-13, lead_db65f2db)", () => {
  const withWorker = (over: Record<string, unknown>) =>
    envelope({ worker: { ...(envelope().worker as Record<string, unknown>), ...over } });

  it('"City, Country" in the residence field becomes the country AND the city — the country is no longer lost', () => {
    for (const raw of ["Istanbul, Turkey", "Turkey / Istanbul", "Istanbul (Türkiye)", "Istanbul - TR", "Istanbul–TR"]) {
      const r = parseExternalWorkerReferral(withWorker({ residenceCountry: raw }));
      expect(r.ok, raw).toBe(true);
      if (!r.ok) continue;
      expect(r.envelope.worker.residenceCountry, raw).toBe("TR");
      expect(r.envelope.worker.city, raw).toBe("Istanbul");
    }
  });

  it.each([
    ["Aix-en-Provence—France", "FR", "Aix-en-Provence"],
    ["TR– Istanbul", "TR", "Istanbul"],
    ["Istanbul —TR", "TR", "Istanbul"],
    ["Guinea-Bissau", "GW", undefined],
    ["Guinea–Bissau", "GW", undefined],
    ["Aix-en-Provence", undefined, undefined],
    ["Utrecht–Zuid—NL", "NL", "Utrecht–Zuid"],
    ["Bissau—Guinea–Bissau", "GW", "Bissau"],
    ["Utrecht–Zuid—NL, DE", undefined, undefined],
    ["TR–Istanbul—DE", undefined, undefined],
    ["Istanbul–TR–DE", undefined, undefined],
    ["Utrecht–Zuid, NL", "NL", "Utrecht–Zuid"],
    ["Port–au–Prince", undefined, undefined],
    ["Port–au–Prince, Haiti", "HT", "Port–au–Prince"],
    ["Port–au–Prince—Haiti", "HT", "Port–au–Prince"],
    ["Haiti—Port–au–Prince", "HT", "Port–au–Prince"],
    ["Saint–Jean–de–Luz", undefined, undefined],
    ["Saint–Jean–de–Luz, France", "FR", "Saint–Jean–de–Luz"],
    ["France—Saint–Jean–de–Luz", "FR", "Saint–Jean–de–Luz"],
    ["Port-au-Prince, Haiti", "HT", "Port-au-Prince"],
    ["HT–Port–au–Prince—FR", undefined, undefined],
    ["Equatorial–Guinea–Bissau", undefined, undefined],
    ["Guinea–Bissau—Port–au–Prince", "GW", "Port–au–Prince"],
    ["Al–Khobar", undefined, undefined],
    ["Al–Khobar, Saudi Arabia", "SA", "Al–Khobar"],
    ["Au–Haidhausen, Germany", "DE", "Au–Haidhausen"],
    ["Al–Ain, United Arab Emirates", "AE", "Al–Ain"],
    ["Ried–Au", undefined, undefined],
    ["Germany—Ried–Au", "DE", "Ried–Au"],
    ["Al–SA", "SA", "Al"],
    ["DE—Au", "DE", "Au"],
    ["sa, Al–Khobar", "SA", "Al–Khobar"],
    ["Istanbul – tr", "TR", "Istanbul"],
    ["Istanbul–tr", undefined, undefined],
    ["tr–Istanbul", undefined, undefined],
    ["Luxembourg–Ville, Luxembourg", "LU", "Luxembourg–Ville"],
    ["Luxembourg, Luxembourg–Ville", "LU", "Luxembourg–Ville"],
    ["Mexico–City, Mexico", "MX", "Mexico–City"],
    ["Mexico, Mexico–City", "MX", "Mexico–City"],
    ["LU / Ville–Luxembourg", "LU", "Ville–Luxembourg"],
    ["Ville–Luxembourg, lu", "LU", "Ville–Luxembourg"],
    ["Mexico–Beach", undefined, undefined],
    ["Ville–Luxembourg", undefined, undefined],
    ["Mexico–Beach, United States", "US", "Mexico–Beach"],
    ["Mexico–Beach—United States", "US", "Mexico–Beach"],
    ["Mexico–Beach—Mexico", "MX", "Mexico–Beach"],
    ["Luxembourg—Ville–Luxembourg", "LU", "Ville–Luxembourg"],
    ["Germany—France, Belgium", undefined, undefined],
    ["Belgium, Germany–France", undefined, undefined],
    ["Berlin—Germany, DE", "DE", "Berlin"],
    ["DE, NL—Utrecht–Zuid", undefined, undefined],
    ["Luxembourg–Ville—DE, Luxembourg", undefined, undefined],
  ])("keeps country and city distinct in %s", (raw, country, city) => {
    const r = parseExternalWorkerReferral(withWorker({ residenceCountry: raw }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.envelope.worker.residenceCountry).toBe(country);
    expect(r.envelope.worker.city).toBe(city);
  });

  it("an explicit city wins; a value with no country (or two) gives no country and no invented city", () => {
    const explicit = parseExternalWorkerReferral(withWorker({ residenceCountry: "Istanbul, Turkey", city: "Esenyurt" }));
    expect(explicit.ok && explicit.envelope.worker.city).toBe("Esenyurt");
    for (const raw of ["Esenyurt district", "Turkey, Germany", "TR–DE"]) {
      const r = parseExternalWorkerReferral(withWorker({ residenceCountry: raw }));
      expect(r.ok, raw).toBe(true);
      if (!r.ok) continue;
      expect(r.envelope.worker.residenceCountry, raw).toBeUndefined();
      expect(r.envelope.worker.city, raw).toBeUndefined();
    }
  });

  it("the bounds stay: an over-long residence is still refused, by path, never by value", () => {
    const r = parseExternalWorkerReferral(withWorker({ residenceCountry: "x".repeat(81) }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues).toEqual(["worker.residenceCountry: too_big"]);
  });

  it("readiness (availability) and the declared work situation travel as two fields; accommodation as a condition", () => {
    const r = parseExternalWorkerReferral(
      withWorker({ availability: "AVAILABLE_NOW", workStatus: "OTHER", accommodationNeed: "NEEDED", residenceCountry: "Istanbul, Turkey" }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ctx = toDeclaredContext(r.envelope);
    expect(ctx.availability).toBe("AVAILABLE_NOW");
    expect(ctx.workStatus).toBe("OTHER");
    expect(ctx.accommodationNeed).toBe("NEEDED");
    expect(ctx.residenceCountry).toBe("TR");
    expect(ctx.city).toBe("Istanbul");
    // Unknown values are refused — the vocabulary is closed, and nothing can say "verified".
    expect(parseExternalWorkerReferral(withWorker({ workStatus: "VERIFIED_RIGHT_TO_WORK" })).ok).toBe(false);
    expect(parseExternalWorkerReferral(withWorker({ accommodationNeed: "maybe" })).ok).toBe(false);
  });

  it("an envelope without the new fields means exactly what it meant before", () => {
    const r = parseExternalWorkerReferral(envelope());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ctx = toDeclaredContext(r.envelope);
    expect(ctx.residenceCountry).toBe("LT");
    expect("city" in ctx || "workStatus" in ctx || "accommodationNeed" in ctx).toBe(false);
  });
});
