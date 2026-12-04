import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  enterTarget,
  focusLeftList,
  foldLabel,
  typedChoice,
  valueAfterTypedFilter,
} from "@/components/ui/DarkListbox";
import { countryOptionsForLocale, exactCountryOption, filterCountryOptions } from "@/lib/location/country-options";
import { activeLocales } from "@/lib/i18n/config";
import { countryCodesNamingWords, countryNameKey } from "@/lib/location/country-model";

/**
 * Onboarding `country_missing`: the person typed the country into the open
 * list's filter and tapped Finish; the tap closed the list, dropped the words
 * and sent no country. Words left in the filter now count on a tap away when
 * they are a country's name or the one country left, and only then; a code or
 * an alias counts only on Enter.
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

  it("keeps a full name typed in any case", () => {
    expect(typedChoice(en, "GERMANY", filterCountryOptions)?.value).toBe("DE");
    expect(typedChoice(en, " germany ", filterCountryOptions)?.value).toBe("DE");
  });

  it("a tap away never turns a code, an alias or a short prefix into a country", () => {
    for (const typed of ["Ne", "Es", "Gu", "UK", "DE", "de", "lt"]) {
      expect(typedChoice(en, typed, filterCountryOptions)).toBeNull();
    }
  });
});

describe("enterTarget — Enter is the deliberate choice, codes included", () => {
  const en = countryOptionsForLocale("en");

  it("Enter on \"DE\" takes Germany, though Denmark also starts with \"De\"", () => {
    const visible = filterCountryOptions(en, "DE");
    expect(visible.length).toBeGreaterThan(1);
    expect(enterTarget(visible, -1, "DE")?.value).toBe("DE");
  });

  it("takes the arrowed-to row, and nothing with an empty filter and no row", () => {
    const visible = filterCountryOptions(en, "Gui");
    expect(enterTarget(visible, 1, "Gui")).toBe(visible[1]);
    expect(enterTarget(en, -1, "  ")).toBeUndefined();
  });
});

describe("valueAfterTypedFilter — what the field holds when the panel closes", () => {
  const en = countryOptionsForLocale("en");

  it("takes the named country over an empty or earlier choice", () => {
    expect(valueAfterTypedFilter(en, "Germany", "", filterCountryOptions)).toBe("DE");
    expect(valueAfterTypedFilter(en, "Germany", "LT", filterCountryOptions)).toBe("DE");
  });

  it("leaves an empty value empty for a code or a short prefix, so onboarding asks", () => {
    for (const typed of ["Ne", "Es", "Gu", "UK"]) {
      expect(valueAfterTypedFilter(en, typed, "", filterCountryOptions)).toBeNull();
    }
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

  it("a code of ANOTHER country typed over the choice clears it on a tap away", () => {
    // Denmark preselected, the person types "DE" (Germany's code) and taps away.
    expect(valueAfterTypedFilter(en, "DE", "DK", filterCountryOptions)).toBe("");
    expect(valueAfterTypedFilter(en, "de", "DK", filterCountryOptions)).toBe("");
  });

  it("a prefix of the current choice keeps it", () => {
    expect(valueAfterTypedFilter(en, "Den", "DK", filterCountryOptions)).toBeNull();
  });

  it("Enter on \"DE\" with Denmark selected still takes Germany", () => {
    expect(enterTarget(filterCountryOptions(en, "DE"), -1, "DE")?.value).toBe("DE");
  });

  it("a prefix that ranks another row first clears an earlier choice", () => {
    const gui = filterCountryOptions(en, "Gui");
    expect(valueAfterTypedFilter(en, "Gui", gui[1].value, filterCountryOptions)).toBe("");
  });

  it("keeps an earlier choice an ambiguous prefix ranks first", () => {
    const gui = filterCountryOptions(en, "Gui");
    expect(gui.length).toBeGreaterThan(1);
    expect(valueAfterTypedFilter(en, "Gui", gui[0].value, filterCountryOptions)).toBeNull();
  });
});

describe("two letters are a code: only Enter turns them into a country", () => {
  const en = countryOptionsForLocale("en");

  it("\"QA\" + a tap away is no answer, though Qatar is the only label containing it", () => {
    expect(typedChoice(en, "QA", filterCountryOptions)).toBeNull();
    expect(typedChoice(en, "qa", filterCountryOptions)).toBeNull();
    expect(valueAfterTypedFilter(en, "QA", "", filterCountryOptions)).toBeNull();
  });

  it("\"QA\" + Enter takes Qatar; three letters on a tap away do too", () => {
    expect(enterTarget(filterCountryOptions(en, "QA"), -1, "QA")?.value).toBe("QA");
    expect(typedChoice(en, "Qat", filterCountryOptions)?.value).toBe("QA");
  });
});

describe("a tap away keeps the one row the search shows, whatever its label says", () => {
  const lt = countryOptionsForLocale("lt");

  it("lt: \"Germany\" shows only Vokietija, and a tap away keeps it", () => {
    const visible = filterCountryOptions(lt, "Germany");
    expect(visible.map((o) => o.value)).toEqual(["DE"]);
    expect(foldLabel(visible[0].label)).not.toContain("germany");
    expect(typedChoice(lt, "Germany", filterCountryOptions)?.value).toBe("DE");
    expect(valueAfterTypedFilter(lt, "Germany", "", filterCountryOptions)).toBe("DE");
  });

  it("lt: \"Vok\" keeps Vokietija", () => {
    expect(typedChoice(lt, "Vok", filterCountryOptions)?.value).toBe("DE");
    expect(valueAfterTypedFilter(lt, "Vok", "", filterCountryOptions)).toBe("DE");
  });

  it("lt: \"Ne\" is two letters, so a tap away leaves the field empty", () => {
    expect(typedChoice(lt, "Ne", filterCountryOptions)).toBeNull();
    expect(valueAfterTypedFilter(lt, "Ne", "", filterCountryOptions)).toBeNull();
  });
});

describe("focusLeftList — Tab out of the open list applies the typed words", () => {
  const inside = { id: "inside" } as unknown as EventTarget;
  const outside = { id: "finish" } as unknown as EventTarget;
  const root = { contains: (n: Node | null) => n === (inside as unknown as Node) };

  it("focus moving to an element outside the list (Finish) is leaving", () => {
    expect(focusLeftList(root, outside)).toBe(true);
  });

  it("focus moving to a row inside the list, or a press with no focus target, is not", () => {
    expect(focusLeftList(root, inside)).toBe(false);
    expect(focusLeftList(root, null)).toBe(false);
    expect(focusLeftList(null, outside)).toBe(false);
  });

  it("a keyboard user typing \"Germany\" over Denmark and tabbing to Finish submits Germany", () => {
    expect(focusLeftList(root, outside)).toBe(true);
    expect(valueAfterTypedFilter(en(), "Germany", "DK", filterCountryOptions)).toBe("DE");
  });

  it("the component runs the same leave logic on blur as on an outside press", () => {
    const src = readFileSync(resolve(__dirname, "../../components/ui/DarkListbox.tsx"), "utf8");
    expect(src).toMatch(/onBlur=\{\(e\) => \{\s*if \(open && focusLeftList\(rootRef\.current, e\.relatedTarget\)\) leavePanel\(\);/);
    expect(src).toMatch(/function leavePanel\(\) \{\s*const next = searchable \? valueAfterTypedFilter\(options, query, value, filter, exactMatch\)/);
  });

  function en() {
    return countryOptionsForLocale("en");
  }
});

describe("the typed words are folded exactly as the country search folds them", () => {
  it("\"Cote d'Ivoire\" (straight apostrophe, no accent) is kept on a tap away", () => {
    const en = countryOptionsForLocale("en");
    const civ = en.find((o) => o.value === "CI");
    expect(civ).toBeDefined();
    expect(filterCountryOptions(en, "Cote d'Ivoire").map((o) => o.value)).toContain("CI");
    expect(typedChoice(en, "Cote d'Ivoire", filterCountryOptions)?.value).toBe("CI");
    expect(typedChoice(en, "cote d ivoire", filterCountryOptions)?.value).toBe("CI");
    expect(valueAfterTypedFilter(en, "Cote d'Ivoire", "", filterCountryOptions)).toBe("CI");
  });

  it("foldLabel equals the country search's fold for every country label", () => {
    for (const locale of ["en", "lt", "de", "fr", "pl"]) {
      for (const o of countryOptionsForLocale(locale)) {
        expect(foldLabel(o.label)).toBe(countryNameKey(o.label));
      }
    }
    expect(foldLabel(" Guinea-Bissau ")).toBe(countryNameKey(" Guinea-Bissau "));
  });
});

describe("words that are exactly one country's name or alias are kept on a tap away", () => {
  const lt = countryOptionsForLocale("lt");
  const en = countryOptionsForLocale("en");

  it("lt: \"Niger\" (Niger's name in another language) keeps Niger, though Nigerija also matches", () => {
    const visible = filterCountryOptions(lt, "Niger").map((o) => o.value);
    expect(visible).toEqual(expect.arrayContaining(["NE", "NG"]));
    expect(typedChoice(lt, "Niger", filterCountryOptions, exactCountryOption)?.value).toBe("NE");
    expect(valueAfterTypedFilter(lt, "Niger", "", filterCountryOptions, exactCountryOption)).toBe("NE");
    expect(valueAfterTypedFilter(lt, "niger", "NG", filterCountryOptions, exactCountryOption)).toBe("NE");
  });

  it("lt: \"Nige\" is no country's name: a tap away leaves the field empty", () => {
    expect(typedChoice(lt, "Nige", filterCountryOptions, exactCountryOption)).toBeNull();
    expect(valueAfterTypedFilter(lt, "Nige", "", filterCountryOptions, exactCountryOption)).toBeNull();
  });

  it("two-letter codes still need Enter, even with the exact rule", () => {
    for (const typed of ["DE", "de", "lt", "UK", "QA", "Ne"]) {
      expect(typedChoice(en, typed, filterCountryOptions, exactCountryOption)).toBeNull();
    }
  });

  it("en: \"Congo\" names two countries, so a tap away leaves the field empty", () => {
    const visible = filterCountryOptions(en, "Congo").map((o) => o.value);
    expect(visible).toEqual(expect.arrayContaining(["CG", "CD"]));
    expect(typedChoice(en, "Congo", filterCountryOptions, exactCountryOption)).toBeNull();
    expect(typedChoice(en, "congo", filterCountryOptions, exactCountryOption)).toBeNull();
    expect(valueAfterTypedFilter(en, "Congo", "", filterCountryOptions, exactCountryOption)).toBeNull();
  });

  it("lt: \"Congo\" is no answer either, though only one Lithuanian label contains it", () => {
    expect(typedChoice(lt, "Congo", filterCountryOptions, exactCountryOption)).toBeNull();
    expect(typedChoice(lt, "congo", filterCountryOptions, exactCountryOption)).toBeNull();
    expect(valueAfterTypedFilter(lt, "Congo", "", filterCountryOptions, exactCountryOption)).toBeNull();
    expect(exactCountryOption(lt, "Congo")).toBe("ambiguous");
    expect(countryCodesNamingWords("Congo")).toEqual(expect.arrayContaining(["CG", "CD"]));
  });

  it("the ambiguity is language-independent: every locale's answer is the same", () => {
    for (const locale of activeLocales) {
      const opts = countryOptionsForLocale(locale);
      expect(typedChoice(opts, "Congo", filterCountryOptions, exactCountryOption)).toBeNull();
      expect(typedChoice(opts, "Niger", filterCountryOptions, exactCountryOption)?.value).toBe("NE");
      expect(typedChoice(opts, "Germany", filterCountryOptions, exactCountryOption)?.value).toBe("DE");
      expect(typedChoice(opts, "Vokietija", filterCountryOptions, exactCountryOption)?.value).toBe("DE");
    }
  });

  it("lt: \"Vokietija\" and \"Germany\" keep Germany with the exact rule", () => {
    expect(typedChoice(lt, "Vokietija", filterCountryOptions, exactCountryOption)?.value).toBe("DE");
    expect(typedChoice(lt, "Germany", filterCountryOptions, exactCountryOption)?.value).toBe("DE");
    expect(countryCodesNamingWords("Niger")).toEqual(["NE"]);
  });

  it("en: \"Germany\" still keeps Germany with the exact rule", () => {
    expect(typedChoice(en, "Germany", filterCountryOptions, exactCountryOption)?.value).toBe("DE");
    expect(valueAfterTypedFilter(en, "Germany", "", filterCountryOptions, exactCountryOption)).toBe("DE");
  });

  it("two rows with the same exact label are no answer", () => {
    const options = [
      { value: "a", label: "Same" },
      { value: "b", label: "Same" },
    ];
    expect(typedChoice(options, "same")).toBeNull();
  });

  it("without the exact rule the generic listbox still never guesses", () => {
    expect(typedChoice(lt, "Niger", filterCountryOptions)).toBeNull();
  });

  it("onboarding passes the country exact rule to the listbox", () => {
    const src = readFileSync(resolve(__dirname, "../../components/app/onboarding-wizard.tsx"), "utf8");
    expect(src).toMatch(/filter=\{filterCountryOptions\}\s*exactMatch=\{exactCountryOption\}/);
  });
});
