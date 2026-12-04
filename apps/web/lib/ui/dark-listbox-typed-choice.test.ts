import { describe, expect, it } from "vitest";

import { typedChoice, valueAfterTypedFilter } from "@/components/ui/DarkListbox";
import { countryOptionsForLocale, filterCountryOptions } from "@/lib/location/country-options";

/**
 * Onboarding `country_missing`: the person typed the country into the open
 * list's filter and tapped Finish; the tap closed the list, dropped the words
 * and sent no country. Words left in the filter now count when they name
 * exactly one country, and only then.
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
    expect(filterCountryOptions(en, "Gui").length).toBeGreaterThan(1);
    expect(typedChoice(en, "Gui", filterCountryOptions)).toBeNull();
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

  it("keeps an ISO code even when other countries share its prefix", () => {
    // "DE" ranks Germany first, but Denmark also starts with "De".
    expect(filterCountryOptions(en, "DE").length).toBeGreaterThan(1);
    expect(typedChoice(en, "DE", filterCountryOptions)?.value).toBe("DE");
    expect(typedChoice(en, "de", filterCountryOptions)?.value).toBe("DE");
    expect(typedChoice(en, " lt ", filterCountryOptions)?.value).toBe("LT");
    // Two letters that are a code name that country, as Enter already does.
    expect(typedChoice(en, "Gu", filterCountryOptions)?.value).toBe("GU");
  });
});

describe("valueAfterTypedFilter — what the field holds when the panel closes", () => {
  const en = countryOptionsForLocale("en");

  it("takes the named country over an empty or earlier choice", () => {
    expect(valueAfterTypedFilter(en, "DE", "", filterCountryOptions)).toBe("DE");
    expect(valueAfterTypedFilter(en, "Germany", "LT", filterCountryOptions)).toBe("DE");
  });

  it("changes nothing when the words name the current choice or nothing was typed", () => {
    expect(valueAfterTypedFilter(en, "Lithuania", "LT", filterCountryOptions)).toBeNull();
    expect(valueAfterTypedFilter(en, "", "LT", filterCountryOptions)).toBeNull();
    expect(valueAfterTypedFilter(en, "Atlantis", "", filterCountryOptions)).toBeNull();
  });

  it("clears an earlier choice the unresolved words were typed over", () => {
    expect(valueAfterTypedFilter(en, "Atlantis", "LT", filterCountryOptions)).toBe("");
    expect(valueAfterTypedFilter(en, "Gui", "LT", filterCountryOptions)).toBe("");
  });

  it("keeps an earlier choice an ambiguous prefix still matches", () => {
    const gui = filterCountryOptions(en, "Gui");
    expect(gui.length).toBeGreaterThan(1);
    expect(valueAfterTypedFilter(en, "Gui", gui[0].value, filterCountryOptions)).toBeNull();
  });
});
