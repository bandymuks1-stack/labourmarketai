import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ personState: "disabled" as string, addOnReads: 0 }));

vi.mock("@/lib/billing/config", () => ({
  getPersonBillingConfig: () => ({ state: state.personState, testMode: true }),
}));
vi.mock("@/lib/billing/person-addons", () => ({
  readPersonAddOns: vi.fn(async () => {
    state.addOnReads += 1;
    return { addOns: new Set(), grants: new Set(), reason: "none_held" };
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));

import { NO_OPT_IN_RECORD, readTranslatedCvView } from "./cv-translation";
import { CV_TRANSLATION_GRANT } from "./cv-translation-core";
import type { TranslationProvider } from "@/lib/translation/translation-service";

const CV = {
  professionalSummary: "Plytelių klojėjas, 12 metų patirtis.",
  professionSlugs: [{ slug: null, label: "Mūrininkas" }],
  declaredClaims: [],
};
const WITH_GRANT = { addOns: new Set(["person_cv_languages"]), grants: new Set([CV_TRANSLATION_GRANT]), reason: "ok" as const };
const OPTED_IN = { id: "test", isOptedIn: async () => true };
const FAKE: TranslationProvider = {
  id: "fake",
  async translate(req) {
    return { status: "available", translatedText: `EN: ${req.text}`, provider: "fake", error: null };
  },
};

describe("translated CV view — server read (OI-197)", () => {
  beforeEach(() => {
    state.personState = "disabled";
    state.addOnReads = 0;
  });

  it("DARK: switch off refuses before any read", async () => {
    const r = await readTranslatedCvView({ profileId: "p-1", cv: CV, sourceLanguage: "lt", targetLanguage: "en" });
    expect(r).toEqual({ ok: false, reason: "person_billing_disabled" });
    expect(state.addOnReads).toBe(0);
  });

  it("no grant → no_grant (the add-on read runs under the person's identity)", async () => {
    state.personState = "stripe_test";
    const r = await readTranslatedCvView({ profileId: "p-1", cv: CV, sourceLanguage: "lt", targetLanguage: "en", optInStore: OPTED_IN });
    expect(r).toEqual({ ok: false, reason: "no_grant" });
    expect(state.addOnReads).toBe(1);
  });

  it("the default opt-in record says nobody opted in: nothing is translated", async () => {
    expect(await NO_OPT_IN_RECORD.isOptedIn("p-1")).toBe(false);
    const r = await readTranslatedCvView({
      profileId: "p-1", cv: CV, sourceLanguage: "lt", targetLanguage: "en",
      addOns: WITH_GRANT, provider: FAKE, personBillingActive: true,
    });
    expect(r).toEqual({ ok: false, reason: "not_opted_in" });
  });

  it("opted in + grant + switch → a machine-translated view beside the unchanged original", async () => {
    const r = await readTranslatedCvView({
      profileId: "p-1", cv: CV, sourceLanguage: "lt", targetLanguage: "en",
      addOns: WITH_GRANT, optInStore: OPTED_IN, provider: FAKE, personBillingActive: true,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.view.disclosure).toBe("machine_translation_of_own_cv");
    expect(r.view.segments[0]).toMatchObject({ original: CV.professionalSummary, state: "available" });
    expect(CV.professionalSummary).toBe("Plytelių klojėjas, 12 metų patirtis.");
  });

  it("without a provider under an egress grant (today) every segment keeps its original", async () => {
    const r = await readTranslatedCvView({
      profileId: "p-1", cv: CV, sourceLanguage: "lt", targetLanguage: "en",
      addOns: WITH_GRANT, optInStore: OPTED_IN, personBillingActive: true,
    });
    expect(r.ok && r.view.anyTranslated).toBe(false);
  });
});
