import { describe, expect, it } from "vitest";

import { typedChoice } from "@/components/ui/DarkListbox";
import { countryOptionsForLocale, filterCountryOptions } from "@/lib/location/country-options";

/**
 * Onboarding `country_missing` (production 2026-11-22..12-03): the person typed
 * the country into the open list's filter and tapped Finish; the tap closed the
 * list, dropped the words and sent no country. Words left in the filter now
 * count when they name exactly one country — and only then.
 */
describe("typedChoice — the words left in a searchable list's filter", () => {
  const en = countryOptionsForLocale("en");
  const lt = countryOptionsForLocale("lt");

  it("keeps a fully typed country name", () => {
    expect(typedChoice(en, "Lithuania", filterCountryOptions)?.value).toBe("LT");
    expect(typedChoice(lt, "lietuva", filterCountryOptions)?.value).toBe("LT");
  });

  it("keeps a prefix that matches one country only", () => {
    const only = filterCountryOptions(en, "Lithuan");
    expect(only).toHaveLength(1);
    expect(typedChoice(en, "Lithuan", filterCountryOptions)?.value).toBe("LT");
  });

  it("never guesses between several matches", () => {
    expect(filterCountryOptions(en, "Gu").length).toBeGreaterThan(1);
    expect(typedChoice(en, "Gu", filterCountryOptions)).toBeNull();
  });

  it("an empty or unmatched filter is no answer", () => {
    expect(typedChoice(en, "", filterCountryOptions)).toBeNull();
    expect(typedChoice(en, "   ", filterCountryOptions)).toBeNull();
    expect(typedChoice(en, "Atlantis", filterCountryOptions)).toBeNull();
  });

  it("works with the default filter and skips disabled rows", () => {
    const options = [
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta", disabled: true },
    ];
    expect(typedChoice(options, "alp")?.value).toBe("a");
    expect(typedChoice(options, "beta")).toBeNull();
  });
});
