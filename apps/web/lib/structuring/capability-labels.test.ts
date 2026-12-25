import { describe, expect, it } from "vitest";
import {
  localizeCapabilityLabel,
  CAPABILITY_LABEL_I18N,
} from "@/lib/structuring/capability-labels";
import { activeLocales } from "@/lib/i18n/config";
import { SKILL_CLAIM_LABELS } from "@/lib/profile/skill-claim-extractor";

const HANDOVER = "Darbų pristatymas klientui";

describe("localizeCapabilityLabel — client handover signal", () => {
  it("LT renders the Lithuanian label", () => {
    expect(localizeCapabilityLabel(HANDOVER, "lt")).toBe(
      "Darbų pristatymas klientui",
    );
  });
  it("EN renders 'Work handover to client'", () => {
    expect(localizeCapabilityLabel(HANDOVER, "en")).toBe(
      "Work handover to client",
    );
  });
  it("RU renders 'Передача работ клиенту'", () => {
    expect(localizeCapabilityLabel(HANDOVER, "ru")).toBe(
      "Передача работ клиенту",
    );
  });
  it("EN and RU do NOT render the Lithuanian label", () => {
    expect(localizeCapabilityLabel(HANDOVER, "en")).not.toBe(HANDOVER);
    expect(localizeCapabilityLabel(HANDOVER, "ru")).not.toBe(HANDOVER);
  });
  it("every other active locale reads its own name; one without a column reads EN, never LT", () => {
    expect(localizeCapabilityLabel(HANDOVER, "de")).toBe("Arbeitsübergabe an Kunden");
    expect(localizeCapabilityLabel(HANDOVER, "uk")).toBe("Передача робіт клієнту");
    expect(localizeCapabilityLabel(HANDOVER, "da")).toBe("Overdragelse af arbejde til kunden");
    expect(localizeCapabilityLabel(HANDOVER, "no")).toBe("Work handover to client");
    for (const loc of activeLocales.filter((l) => l !== "lt")) {
      expect(localizeCapabilityLabel(HANDOVER, loc), loc).not.toBe(HANDOVER);
    }
  });
  it("LT does not render a raw English slug (label is a human phrase)", () => {
    const lt = localizeCapabilityLabel(HANDOVER, "lt");
    expect(/^[a-z][a-z0-9-]*$/.test(lt)).toBe(false);
    expect(lt).not.toMatch(/handover|client/i);
  });
});

describe("localizeCapabilityLabel — owner-example capability signals", () => {
  // Every translated label must differ from its LT key in EN and RU, and EN/RU
  // must be non-empty (no LT leak, no blank).
  for (const [lt, { en, ru }] of Object.entries(CAPABILITY_LABEL_I18N)) {
    it(`"${lt}" has distinct, non-empty EN + RU`, () => {
      expect(localizeCapabilityLabel(lt, "en")).toBe(en);
      expect(localizeCapabilityLabel(lt, "ru")).toBe(ru);
      expect(en.trim().length).toBeGreaterThan(0);
      expect(ru.trim().length).toBeGreaterThan(0);
      expect(en).not.toBe(lt);
      expect(ru).not.toBe(lt);
      // RU label is Cyrillic (never the Latin LT label).
      expect(/[А-Яа-яЁё]/.test(ru)).toBe(true);
    });
  }
});

describe("localizeCapabilityLabel — fallback for untranslated labels", () => {
  it("falls back to the LT label (never a slug, never empty) for unknown keys", () => {
    // The person's own words are shown exactly as they wrote them.
    for (const loc of ["en", "ru", "lt"]) {
      expect(localizeCapabilityLabel("Aitvarų gamyba", loc)).toBe("Aitvarų gamyba");
    }
  });
});

describe("localizeCapabilityLabel — every storable claim has a name in every language", () => {
  it("covers the whole claim dictionary, so no reader meets a Lithuanian chip", () => {
    expect(SKILL_CLAIM_LABELS.filter((l) => !(l in CAPABILITY_LABEL_I18N))).toEqual([]);
  });

  it("no name is empty in any column", () => {
    for (const [lt, names] of Object.entries(CAPABILITY_LABEL_I18N)) {
      for (const [loc, name] of Object.entries(names)) expect(name.trim(), `${lt} ${loc}`).not.toBe("");
    }
  });

  it("a claim saved earlier in lower case is still resolved", () => {
    expect(localizeCapabilityLabel("statybos darbai", "en")).toBe("Construction work");
    expect(localizeCapabilityLabel("Statybos  darbai", "sv")).toBe("Byggarbete");
  });
});
