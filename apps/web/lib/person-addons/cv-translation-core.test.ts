import { describe, expect, it } from "vitest";
import type { PersonAddOnGrant } from "@/lib/commercial/plan-catalogue";
import type { TranslationProvider } from "@/lib/translation/translation-service";
import {
  CV_MACHINE_TRANSLATION_DISCLOSURE,
  CV_TRANSLATION_GRANT,
  buildTranslatedCvView,
  cvTranslatableSegments,
  evaluateCvTranslationGate,
} from "./cv-translation-core";

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object") {
    for (const v of Object.values(o as object)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

const CV = deepFreeze({
  professionalSummary: "Plytelių klojėjas, 12 metų patirtis, dirbau Norvegijoje.",
  professionSlugs: [
    { slug: "tiler", label: null, isPrimary: true },
    { slug: null, label: "Mūrininkas", isPrimary: false },
  ],
  declaredClaims: [{ label: "hidroizoliacija", origin: "profile" as const }],
  tiers: { verified: ["tiling"] },
  skillPractice: { tiling: { hours: 1234 } },
});
const SNAPSHOT = JSON.stringify(CV);

const GRANT = new Set<PersonAddOnGrant>([CV_TRANSLATION_GRANT]);
const NONE = new Set<PersonAddOnGrant>();

/** A provider that "translates" by uppercasing — numbers preserved. */
const UPPER: TranslationProvider = {
  id: "fake",
  async translate(req) {
    return { status: "available", translatedText: `[en] ${req.text.toUpperCase()}`, provider: "fake", error: null };
  },
};

describe("translated CV view (OI-197, person_cv_languages)", () => {
  it("gate order: switch, grant, opt-in, language", () => {
    const base = { personBillingActive: true, grants: GRANT, optedIn: true, sourceLanguage: "lt", targetLanguage: "en" };
    expect(evaluateCvTranslationGate(base)).toEqual({ ok: true });
    expect(evaluateCvTranslationGate({ ...base, personBillingActive: false })).toEqual({ ok: false, reason: "person_billing_disabled" });
    expect(evaluateCvTranslationGate({ ...base, grants: NONE })).toEqual({ ok: false, reason: "no_grant" });
    // Holding the add-on is not consent: the opt-in is separate.
    expect(evaluateCvTranslationGate({ ...base, optedIn: false })).toEqual({ ok: false, reason: "not_opted_in" });
    expect(evaluateCvTranslationGate({ ...base, targetLanguage: "x!" })).toEqual({ ok: false, reason: "invalid_language" });
    expect(evaluateCvTranslationGate({ ...base, targetLanguage: "LT" })).toEqual({ ok: false, reason: "same_language" });
    expect(evaluateCvTranslationGate({ ...base, sourceLanguage: null })).toEqual({ ok: true });
  });

  it("only the person's own free-text words are segments; catalogue skills, figures and slugs never travel", () => {
    const segs = cvTranslatableSegments(CV);
    expect(segs.map((s) => s.key)).toEqual(["professional_summary", "profession:1", "declared_skill:0"]);
    expect(segs.map((s) => s.original).join(" ")).not.toMatch(/tiler|1234/);
  });

  it("the original CV is never altered, and every segment keeps its original beside the rendering", async () => {
    const view = await buildTranslatedCvView({
      segments: cvTranslatableSegments(CV),
      sourceLanguage: "lt",
      targetLanguage: "en",
      provider: UPPER,
    });
    expect(JSON.stringify(CV)).toBe(SNAPSHOT);
    expect(view.disclosure).toBe(CV_MACHINE_TRANSLATION_DISCLOSURE);
    expect(view.machineTranslated).toBe(true);
    expect(view.anyTranslated).toBe(true);
    expect(view.segments[0]).toMatchObject({
      original: CV.professionalSummary,
      state: "available",
    });
    expect(view.segments[0]!.translated).toContain("12");
    expect(Object.isFrozen(view)).toBe(true);
  });

  it("a rendering that lost a number is not shown: the original stands", async () => {
    const lossy: TranslationProvider = {
      id: "lossy",
      async translate(req) {
        return { status: "available", translatedText: req.text.replace(/\d+/g, "many"), provider: "lossy", error: null };
      },
    };
    const view = await buildTranslatedCvView({
      segments: cvTranslatableSegments(CV),
      sourceLanguage: "lt",
      targetLanguage: "en",
      provider: lossy,
    });
    expect(view.segments[0]).toMatchObject({ translated: null, state: "needs_review", original: CV.professionalSummary });
  });

  it("an echo is never a translation; no provider configured shows originals", async () => {
    const echo: TranslationProvider = {
      id: "echo",
      async translate(req) {
        return { status: "available", translatedText: req.text, provider: "echo", error: null };
      },
    };
    const echoed = await buildTranslatedCvView({ segments: cvTranslatableSegments(CV), sourceLanguage: "lt", targetLanguage: "en", provider: echo });
    expect(echoed.anyTranslated).toBe(false);
    const none = await buildTranslatedCvView({ segments: cvTranslatableSegments(CV), sourceLanguage: "lt", targetLanguage: "en" });
    expect(none.anyTranslated).toBe(false);
    expect(none.segments.every((s) => s.state === "unavailable" && s.translated === null)).toBe(true);
  });
});
