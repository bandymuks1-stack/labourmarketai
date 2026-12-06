import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { classifyEntryRecognition } from "./recognition-tiers";
import { extractJournalSuggestions } from "./extract-journal-suggestions";
import { COMPETENCE_DIRECTION_SLUGS, CONSTRUCTION_SKILL_HINT_SLUGS } from "./keywords";
import { isStartBoundedTerm, recognizeSkills } from "./skill-recognition";
import { extractProfileSuggestions } from "./extract-profile-suggestions";
import { mapClaimLabelsToCatalogSlugs } from "../profile/claim-catalog-promotion";
import { deriveJournalRecognition } from "../journal/journal-recognition";
import {
  buildEntryDetectedSignals,
  detectedSectionState,
} from "../journal/entry-detected-signals";

/**
 * Work-Journal recognition guards — root-cause fix + maximal activity layer
 * (fix/work-journal-recognition-root-cause-v1, PR #562).
 *
 * Two contracts, both asserted against `classifyEntryRecognition` (the exact
 * signal source the journal composer renders):
 *
 *   1. MAXIMAL — every real activity in an entry surfaces as a signal (slug,
 *      capability label, or offered candidate). Multi-activity entries surface
 *      ALL their activities, not just the strongest. Nothing is auto-confirmed.
 *   2. HONEST — non-construction text NEVER pulls a construction default;
 *      status words / empty / gibberish produce nothing; a faucet ("kraną")
 *      never becomes crane operation without machinery/site context.
 *
 * "Wrong skills are worse than missing skills" — but a recognized activity kept
 * as a suggested/review-needed signal is exactly what the owner asked for.
 */

const NO_DECLARED = new Set<string>();

function signalsOf(text: string) {
  const t = classifyEntryRecognition(text, NO_DECLARED);
  return {
    tier: t.tier,
    slugs: t.autoSignalSlugs,
    labels: t.autoCapabilityLabels,
    candidates: (t.candidates ?? []).map((c) => c.slug),
    all: [
      ...t.autoSignalSlugs,
      ...t.autoCapabilityLabels,
      ...(t.candidates ?? []).map((c) => c.slug),
    ]
      .join(" | ")
      .toLowerCase(),
  };
}

/** Construction-default fingerprints forbidden on non-construction text.
 *  `montavimas` covers "Durų ir langų montavimas" (door/window installation). */
const FORBIDDEN_CONSTRUCTION =
  /carpentr|carpenter|\broofing\b|stogo|montavimas|krano operat|crane operat|signaliz|krovini signal|brėžin|brezin|blueprint|statyb vadov/i;

const FORBIDDEN_SLUGS = new Set([
  "carpentry",
  "carpenter",
  "roofing",
  "crane-operator",
  "cargo-signalling",
  "blueprint-reading",
]);

function assertNoConstruction(text: string) {
  const s = signalsOf(text);
  expect(s.all, text).not.toMatch(FORBIDDEN_CONSTRUCTION);
  for (const slug of s.slugs) expect(FORBIDDEN_SLUGS.has(slug), `${text}: ${slug}`).toBe(false);
}

describe("maximal cross-sector recognition — every activity surfaces", () => {
  const MATRIX: { text: string; expect: RegExp }[] = [
    // animal / pet care
    { text: "vedžiojau šunį", expect: /gyvūn|priežiūr/i },
    { text: "šėriau gyvūnus", expect: /gyvūn/i },
    { text: "prižiūrėjau katę", expect: /gyvūn/i },
    // maintenance / repair / devices
    { text: "keičiau skaitliuką", expect: /skaitik|skaitli/i },
    { text: "taisiau spyną", expect: /remont/i },
    { text: "montavau lentyną", expect: /remont/i },
    { text: "remontavau kraną", expect: /remont/i },
    // painting / surfaces
    { text: "dažiau tvorą", expect: /daž|tvor/i },
    { text: "dažiau sieną", expect: /daž/i },
    { text: "šlifavau paviršių", expect: /šlifav/i },
    // cleaning / housekeeping
    { text: "valiau langus", expect: /valym/i },
    { text: "tvarkiau kambarius", expect: /valym/i },
    { text: "ploviau grindis", expect: /valym/i },
    // gardening / grounds
    { text: "pjoviau žolę", expect: /sodinink|aplink/i },
    { text: "ravėjau daržą", expect: /sodinink|aplink/i },
    { text: "tvarkiau kiemą", expect: /sodinink|aplink/i },
    // cooking
    { text: "viriau sriubą", expect: /maist|virtuv/i },
    { text: "ruošiau maistą", expect: /maist/i },
    { text: "kepiau bandeles", expect: /maist|virtuv/i },
    // driving / transport
    { text: "vairavau mikroautobusą", expect: /vairav|pavež/i },
    { text: "vežiau žmones", expect: /vairav|pavež/i },
    { text: "pristačiau siuntas", expect: /delivery|pristat|vairav/i },
    // warehouse / loading
    { text: "kroviau paletes", expect: /sandėl|logist/i },
    { text: "rūšiavau prekes", expect: /sandėl|logist/i },
    { text: "dirbau sandėlyje", expect: /sandėl|logist/i },
    // care
    { text: "prižiūrėjau vaiką", expect: /vaik|slaug|priežiūr/i },
    { text: "prižiūrėjau senolį", expect: /priežiūr|globa|elderly/i },
    { text: "padėjau žmogui apsirengti", expect: /priežiūr|globa/i },
    // customer / communication
    { text: "atsakinėjau klientams", expect: /klient/i },
    { text: "priėmiau užsakymus", expect: /klient/i },
    { text: "skambinau klientams", expect: /klient/i },
    // office / documents
    { text: "pildžiau dokumentus", expect: /dokument/i },
    { text: "rūšiavau sąskaitas", expect: /apskait|dokument|sąskait/i },
    { text: "vedžiau apskaitą", expect: /apskait/i },
  ];

  for (const { text, expect: re } of MATRIX) {
    it(`recognizes "${text}" (no construction noise)`, () => {
      const s = signalsOf(text);
      expect(s.tier, text).not.toBe("manual_only"); // never silently dropped
      expect(s.all, text).toMatch(re);
      assertNoConstruction(text);
    });
  }
});

describe("construction recognized ONLY when explicit", () => {
  const EXPLICIT: { text: string; re: RegExp }[] = [
    { text: "montavau langus", re: /carpentry|montavimas/i },
    { text: "mūrijau sieną", re: /bricklaying|mūrij/i },
    { text: "betonavau pamatą", re: /concrete|betonav/i },
    { text: "skaičiau brėžinius", re: /blueprint/i },
    { text: "valdžiau kraną statybvietėje", re: /statyb|technik/i },
  ];
  for (const { text, re } of EXPLICIT) {
    it(`"${text}" → construction signal`, () => {
      expect(signalsOf(text).all, text).toMatch(re);
    });
  }
});

describe("multi-activity entries surface ALL activities", () => {
  it("owner combined → animal + meter + fence, no construction", () => {
    const s = signalsOf(
      "vedžiojau šunį, keičiau skaitliuką ir dažiau tvorą valandą laiko",
    );
    expect(s.all).toMatch(/gyvūn/i);
    expect(s.all).toMatch(/skaitik/i);
    expect(s.all).toMatch(/daž/i);
    assertNoConstruction(
      "vedžiojau šunį, keičiau skaitliuką ir dažiau tvorą valandą laiko",
    );
  });

  it("cleaning + housekeeping + elderly care, no construction", () => {
    const text = "valiau langus, tvarkiau kambarius ir prižiūrėjau senolį";
    const s = signalsOf(text);
    expect(s.all).toMatch(/valym/i);
    expect(s.all).toMatch(/priežiūr|globa/i);
    assertNoConstruction(text);
  });

  it("driving + warehouse + delivery", () => {
    const s = signalsOf(
      "vairavau mikroautobusą, kroviau paletes ir pristačiau siuntas",
    );
    expect(s.all).toMatch(/vairav|pavež/i);
    expect(s.all).toMatch(/sandėl|logist/i);
  });
});

describe("negative guards — no wrong defaults", () => {
  it("'instaliacija' is not a carpenter and not automatically electrical (#1689, measured 2026-09-12)", () => {
    // "stali" (stalius = carpenter) sat inside "in-STALI-acija": every
    // electrical installation read as carpentry beside electrical-install.
    for (const text of [
      "4 val. montavau elektros instaliaciją",
      "Elektros instaliacijos montavimas",
      "Vandentiekio instaliacija",
    ]) {
      expect(signalsOf(text).all, text).not.toMatch(/carpentr|carpenter|stali/i);
    }
    expect(signalsOf("4 val. montavau elektros instaliaciją").slugs).toContain("electrical-install");
    // the carpenter's own forms still read as carpentry
    for (const text of ["Dirbau staliumi 5 val.", "Staliaus darbai 3 val.", "Padėjau staliui"]) {
      expect(signalsOf(text).slugs, text).toContain("carpentry");
    }
    // "instaliac" alone was an ELECTRICIAN work-direction needle: a water
    // installation is not electrical work
    expect(extractJournalSuggestions("Vandentiekio instaliacija").workDirectionSlug).toBeNull();
    expect(extractJournalSuggestions("Elektros instaliacijos montavimas").workDirectionSlug).toBe("electrician");
  });

  it("e-mail, e-commerce and an electronic signature are not electrical work (#1689, measured 2026-09-12)", () => {
    // the bare stems "elektr" / "электр" sat inside "elektroninis paštas" /
    // "электронная почта": every office worker's mail line read
    // electrical-install:exact with the electrician activity on the intake side
    for (const text of [
      "2 val. tvarkiau elektroninį paštą",
      "Atsakinėjau į elektroninius laiškus",
      "Pasirašiau elektroniniu parašu",
      "Elektroninių dokumentų archyvavimas",
      "Работал с электронной почтой 2 часа",
      "Elektriniai įrankiai: šlifavau 2 val.",
    ]) {
      expect(signalsOf(text).slugs, text).not.toContain("electrical-install");
      const s = extractJournalSuggestions(text);
      expect(s.workDirectionSlug, text).not.toBe("electrician");
      expect(s.fragments.map((f) => f.activitySlug), text).not.toContain("electrician");
    }
    // real electrical work in both languages still reads as such
    for (const text of [
      "Elektrikas keitė rozetes",
      "Montavau elektros skydą",
      "3 val. dirbau prie elektros instaliacijos",
      "Электрик 5 часов",
      "Электромонтажные работы",
    ]) {
      expect(signalsOf(text).slugs, text).toContain("electrical-install");
    }
    expect(extractJournalSuggestions("Elektros darbai").workDirectionSlug).toBe("electrician");
    expect(extractJournalSuggestions("Elektrinė instaliacija name").workDirectionSlug).toBe("electrician");
  });

  it("a trailing where-phrase after the work is context, never a second trade — measured on production 2026-09-12 (#1689)", () => {
    // "5 hours tiling in the kitchen" auto-added COOKING to a CV beside tiling
    const noKitchenTrade = [
      "5 hours tiling in the kitchen",
      "Klijavau plyteles virtuvėje",
      "Klijavau plytelę virtuvėje",
      "5 uur getegeld in de keuken",
      "клал плитку на кухне",
    ];
    for (const text of noKitchenTrade) {
      expect(signalsOf(text).slugs, text).toContain("tiling");
      expect(signalsOf(text).slugs, text).not.toContain("cooking");
      expect(extractJournalSuggestions(text).fragments.map((f) => f.activitySlug), text).not.toContain("cook");
    }
    expect(signalsOf("4 Std. gestrichen im Lager").slugs).toEqual(["painting"]);
    // a bare place is still the place's work, by design — nothing else names the work
    expect(signalsOf("Dirbau virtuvėje 5 val.").slugs).toContain("cooking");
    expect(signalsOf("5 val. virtuvėje").slugs).toContain("cooking");
    // an object that merely ENDS like a locative keeps its trade, with or without the ę
    expect(signalsOf("Dėjau plytelę").slugs).toContain("tiling");
    expect(signalsOf("Dejau plytele").slugs).toContain("tiling");
    // the head must already name work: mopping in a warehouse keeps the warehouse reading
    expect(signalsOf("Ploviau grindis sandėlyje").slugs).toContain("warehouse-operations");
    // under a header, a place-only item names no trade for the whole text either (#1711 on the card path)
    expect(signalsOf("9 val. klijavau plyteles: 5 val. virtuvėje, 4 val. vonioje").slugs).toEqual(["tiling"]);
  });

  it("lifting and tightening are not cooking or translation — the fuzzy tier's LT blocklist (#1689, measured over 49 work verbs)", () => {
    for (const text of ["2 val. kėliau prekes", "Veržiau varžtus 3 val.", "Varžtų veržimas"]) {
      expect(signalsOf(text).all, text).not.toMatch(/cooking|translation|maist|vertim/i);
    }
    // the stems themselves still read: baking is cooking, translating is translation
    expect(signalsOf("Kepiau duoną 2 val.").all).toMatch(/cooking|maist/i);
    expect(signalsOf("Verčiau dokumentus 2 val.").all).toMatch(/translation|vertim/i);
  });

  it("'kraną' as a faucet (repair) never becomes crane operation", () => {
    const s = signalsOf("remontavau kraną");
    expect(s.all).toMatch(/remont/i);
    expect(s.all).not.toMatch(/crane|krano operat|technik|statyb/i);
  });

  it("bare window/door noun (cleaning context) never resolves to installation", () => {
    for (const text of [
      "valiau langus",
      "ploviau langus muilu",
      "šluosčiau langus",
      "praviau duris ir ėjau namo",
    ]) {
      expect(signalsOf(text).all, text).not.toMatch(/montavimas|carpentr|carpenter/i);
    }
  });

  it("'Baigta' / status words never become a skill", () => {
    for (const text of ["Baigta", "Baigiau darbą", "Atlikta", "Padaryta"]) {
      const s = signalsOf(text);
      expect(s.slugs, text).toHaveLength(0);
      expect(s.labels, text).toHaveLength(0);
    }
  });

  it("empty / weak / gibberish text yields no default skills", () => {
    for (const text of ["", "   ", "asdf qwerty", "aaa"]) {
      const s = signalsOf(text);
      expect(s.tier, text).toBe("manual_only");
      expect(s.slugs, text).toHaveLength(0);
      expect(s.labels, text).toHaveLength(0);
      assertNoConstruction(text);
    }
  });

  it("legitimate installation (install verb + noun) is preserved", () => {
    for (const text of [
      "montavau duris ir langus",
      "stačiau langus visą dieną",
      "dėjau duris bute",
    ]) {
      expect(signalsOf(text).all, text).toMatch(/montav/i);
    }
  });
});

describe("owner smoke P0 2026-07-02 — the exact owner entry is understood honestly", () => {
  const OWNER_TEXT =
    "Šiandien rinkome laikrodžius pasaulio lietuvių dainų šventei 5 h, " +
    "Tvarkiau ofisą – 1 h, tęsiau programavimą projekto labour market ai – 3 h";

  /** The stale construction catalogue skills the owner saw offered on this
   *  entry. NONE of them may ever come out of recognition for this text —
   *  neither as their LT display name nor as their taxonomy slug. */
  const FORBIDDEN_NAMES = [
    "Brėžinių skaitymas",
    "Durų ir langų montavimas",
    "Grindų dangos",
    "Klojinių stalystė",
    "Medinių karkasų statyba",
    "Nuotekų sistemų montavimas",
    "Santechnikos darbai",
    "Vėdinimo sistemos",
  ];
  const FORBIDDEN_OWNER_SLUGS = [
    "blueprint-reading",
    "door-window-install",
    "flooring",
    "formwork",
    "formwork-carpentry",
    "drainage",
    "plumbing",
    "timber-framing",
    "ventilation",
  ];

  it("yields programming + office-organizing + event/inventory-prep signals", () => {
    const s = signalsOf(OWNER_TEXT);
    expect(s.tier).toBe("auto_signal");
    expect(s.all).toMatch(/programav/i); // "Programavimas"
    expect(s.all).toMatch(/valym/i); // "Valymo darbai" (tvarkiau ofisą)
    expect(s.all).toMatch(/rengin|inventori/i); // "Renginių / inventoriaus paruošimas"
  });

  it("yields ZERO of the stale construction catalogue skills", () => {
    const s = signalsOf(OWNER_TEXT);
    // Universal promotion (2026-07-04): this text now yields FIRST-CLASS
    // non-construction skills (event-setup / cleaning-services / programming)
    // — but never a construction slug.
    for (const slug of s.slugs) {
      expect(
        CONSTRUCTION_SKILL_HINT_SLUGS.has(slug),
        `construction slug '${slug}' recognised from the owner's non-construction entry`,
      ).toBe(false);
    }
    for (const name of FORBIDDEN_NAMES) {
      expect(s.all, `must not surface "${name}"`).not.toContain(
        name.toLowerCase(),
      );
    }
    for (const slug of FORBIDDEN_OWNER_SLUGS) {
      expect(s.all, `must not surface slug "${slug}"`).not.toContain(slug);
    }
  });

  it("real construction text still detects construction skills", () => {
    // Existing case from the explicit-construction matrix — the honesty fix
    // must not weaken true construction recognition.
    const s = signalsOf("mūrijau sieną");
    expect(s.all).toMatch(/bricklaying|mūrij/i);
  });

  it("nonsense / unknown text yields no construction defaults", () => {
    for (const text of ["asdf qwerty", "xyzzy plugh 123", "aaa"]) {
      const s = signalsOf(text);
      expect(s.slugs, text).toHaveLength(0);
      expect(s.labels, text).toHaveLength(0);
      for (const name of FORBIDDEN_NAMES) {
        expect(s.all, `${text}: must not default to "${name}"`).not.toContain(
          name.toLowerCase(),
        );
      }
    }
  });

  it("the generic event-prep row is not hardcoded to the owner sentence", () => {
    // Other event/inventory phrasings resolve to the same generic label…
    for (const text of [
      "ruošėme salę renginiui",
      "rinkome inventorių šventei",
      "vežiau įrangą renginiui",
    ]) {
      expect(signalsOf(text).all, text).toMatch(/rengin|inventori/i);
    }
    // …and bare "rinkome" (picking mushrooms, votes, …) does NOT fire it.
    expect(signalsOf("rinkome grybus miške").all).not.toMatch(
      /rengin|inventori/i,
    );
  });
});

describe("owner smoke follow-up 2026-07-02 — RENDER-TIME detected section for existing entries", () => {
  // The entry card computes detected signals at render time from the saved
  // text via `buildEntryDetectedSignals` (same pure pipeline as the composer —
  // no DB write). These tests drive the EXACT helper the journal page calls,
  // with the owner's real stale construction profile declared.
  const ROOT = join(__dirname, "..", "..");
  const skillNamesLT = JSON.parse(
    readFileSync(join(ROOT, "messages/lt/skill-names.json"), "utf8"),
  ) as Record<string, string>;

  const OWNER_TEXT =
    "Šiandien rinkome laikrodžius pasaulio lietuvių dainų šventei 5 h, " +
    "Tvarkiau ofisą – 1 h, tęsiau programavimą projekto labour market ai – 3 h";

  /** The owner's 8 stale construction profile skills, declared — exactly the
   *  catalogue that must NEVER surface in the detected section for this text. */
  const OWNER_PROFILE = [
    ["s1", "blueprint-reading"],
    ["s2", "door-window-install"],
    ["s3", "flooring"],
    ["s4", "formwork-carpentry"],
    ["s5", "drainage"],
    ["s6", "plumbing"],
    ["s7", "timber-framing"],
    ["s8", "ventilation"],
  ].map(([id, slug]) => ({ id, slug, name: skillNamesLT[slug] ?? slug }));

  function detectedOf(
    text: string,
    declared: { id: string; slug: string; name: string }[] = OWNER_PROFILE,
  ) {
    return buildEntryDetectedSignals({
      text,
      locale: "lt",
      declaredSkills: declared,
      skillNameOf: (slug) => skillNamesLT[slug] ?? null,
    });
  }

  it("owner sentence → Section A yields programming + cleaning + event/inventory prep", () => {
    const d = detectedOf(OWNER_TEXT);
    const all = [...d.skills.map((s) => s.name), ...d.labels].join(" | ");
    expect(all).toMatch(/programav/i); // "Programavimas"
    expect(all).toMatch(/valym/i); // "Valymo darbai"
    expect(all).toMatch(/rengin|inventori/i); // "Renginių / inventoriaus paruošimas"
  });

  it("a skill-slug activity key never reaches the card as a raw label; the skill shows as a skill (#1689)", () => {
    for (const text of ["5 hours tiling", "5 uur getegeld", "5 Std. Fliesen verlegt"]) {
      const d = detectedOf(text, []);
      expect(d.labels, text).not.toContain("tiling");
      expect(d.recognizedSlugs.has("tiling"), text).toBe(true);
      expect(d.labels.join(" | ") + d.skills.map((s) => s.name).join(" | "), text).toContain(skillNamesLT["tiling"]);
    }
  });

  it("a capability label that rewords a skill already on the card is one signal, not two (#1689)", () => {
    // "Glaisčiau sienas" → skill skim-coating ("Sienų glaistymas") + the activity
    // label "Sienų glaistymas / lyginimas" — one name contains the other
    const declared = [{ id: "s1", slug: "skim-coating", name: skillNamesLT["skim-coating"] }];
    const d = detectedOf("Glaisčiau sienas 4 val.", declared);
    expect(d.skills.map((s) => s.name)).toEqual([skillNamesLT["skim-coating"]]);
    expect(d.labels.some((l) => l.toLowerCase().includes("glaist"))).toBe(false);
    // a label that names something ELSE still shows
    const other = detectedOf("Glaisčiau sienas 4 val. ir vedžiojau šunį", declared);
    expect(other.labels.join(" | ")).toMatch(/gyvūn|priežiūr/i);
  });

  it("owner sentence → NONE of the 8 declared construction skills in Section A", () => {
    const d = detectedOf(OWNER_TEXT);
    // No declared construction skill is offered as detected/linkable…
    expect(d.skills).toHaveLength(0);
    // …and no construction name/slug appears among the labels either.
    const all = [...d.skills.map((s) => s.name), ...d.labels]
      .join(" | ")
      .toLowerCase();
    for (const { name, slug } of OWNER_PROFILE) {
      expect(all, `must not surface "${name}"`).not.toContain(name.toLowerCase());
      expect(all, `must not surface slug "${slug}"`).not.toContain(slug);
    }
  });

  it("nonsense text → EMPTY Section A (honest empty state, nothing invented)", () => {
    for (const text of ["asdf qwerty", "xyzzy plugh 123", "aaa", "", "   "]) {
      const d = detectedOf(text);
      expect(d.skills, text).toHaveLength(0);
      expect(d.labels, text).toHaveLength(0);
    }
  });

  it("construction text still detects construction skills at render time", () => {
    // Declared construction skill → offered as a LINKABLE detected skill.
    const declared = detectedOf("mūrijau sieną", [
      { id: "b1", slug: "bricklaying", name: skillNamesLT["bricklaying"] },
    ]);
    expect(declared.skills.map((s) => s.name)).toContain("Mūrijimas");
    // Undeclared construction skill → surfaces as a display-only label
    // (suggestion), never dropped and never auto-attached.
    const undeclared = detectedOf("mūrijau sieną", []);
    expect(undeclared.skills).toHaveLength(0);
    expect(undeclared.labels.join(" | ")).toMatch(/mūrij/i);
  });

  it("recognizedSlugs still feed the stale-link classifier from the same pass", () => {
    const d = detectedOf("Klijavau plyteles ir glaisčiau sienas 8 h");
    expect([...d.recognizedSlugs]).toContain("tiling");
  });
});

describe("owner smoke follow-up 2026-07-02 — profile catalogue collapsed, detected section first", () => {
  const ROOT = join(__dirname, "..", "..");
  const links = readFileSync(
    join(ROOT, "components/app/journal-entry-skill-links.tsx"),
    "utf8",
  );

  it("the manual profile-skill picker is COLLAPSED by default", () => {
    expect(links).toContain("const [picker, setPicker] = useState(false)");
  });

  it("the profile catalogue renders ONLY inside the opened picker state", () => {
    // The catalogue map over availableSkills lives inside the `{picker && (`
    // gated section — with the #579 pickerHint — never unconditionally.
    const gate = links.indexOf("{picker && (");
    expect(gate).toBeGreaterThan(-1);
    const catalogue = links.search(
      /availableSkills\s*\n\s*\.filter\(\(s\) => !selected\.has\(s\.id\)\)/,
    );
    expect(catalogue).toBeGreaterThan(gate);
    const hint = links.indexOf('t("pickerHint")');
    expect(hint).toBeGreaterThan(gate);
    expect(hint).toBeLessThan(catalogue);
  });

  it("the detected section renders BEFORE the picker section", () => {
    // Main card layout: linked chips → detected (Section A) → picker toggle →
    // picker (Section B). lastIndexOf skips the zero-profile-skills early
    // return, which also renders the detected section.
    const detectedAt = links.lastIndexOf("entry-skill-detected-${entryId}");
    const toggleAt = links.indexOf("entry-skill-picker-toggle-${entryId}");
    const pickerAt = links.indexOf("entry-skill-picker-${entryId}");
    expect(detectedAt).toBeGreaterThan(-1);
    expect(toggleAt).toBeGreaterThan(detectedAt);
    expect(pickerAt).toBeGreaterThan(toggleAt);
  });

  it("Section A has an honest empty state and never substitutes the catalogue", () => {
    expect(links).toMatch(/t\("detectedEmpty"\)/);
    expect(links).toMatch(/t\("detectedHeading"\)/);
    // Empty state is the ternary alternative of the detected chips — the
    // catalogue (picker) is a separate, still-collapsed section.
    expect(links).toMatch(/hasDetected \? \(/);
  });

  it("detected chips are never auto-attached (display-only labels + explicit toggle)", () => {
    // Labels render as plain <span>, not buttons; linkable detected skills
    // reuse the existing explicit chip toggle (worker click → persist).
    expect(links).toMatch(/entry-skill-detected-label-\$\{entryId\}/);
    const labelBlock = links.slice(
      links.lastIndexOf("entry-skill-detected-label-${entryId}") - 400,
      links.lastIndexOf("entry-skill-detected-label-${entryId}"),
    );
    expect(labelBlock).toContain("<span");
    expect(labelBlock).not.toContain("onClick");
  });

  it("section i18n exists in lt/en/ru with the agreed collapse-button copy", () => {
    for (const [loc, linkMore] of [
      ["lt", "Pasirinkti iš mano profilio įgūdžių"],
      ["en", "Choose from my profile skills"],
      ["ru", "Выбрать из навыков моего профиля"],
    ] as const) {
      const messages = JSON.parse(
        readFileSync(join(ROOT, `messages/${loc}.json`), "utf8"),
      ) as { journalSkillLinks: Record<string, string> };
      expect(messages.journalSkillLinks.linkMore).toBe(linkMore);
      expect(messages.journalSkillLinks.detectedHeading).toBeTruthy();
      expect(messages.journalSkillLinks.detectedEmpty).toBeTruthy();
    }
  });
});

describe("production walk 2026-09-12 (#1689) — a fully linked entry never reads as unrecognized", () => {
  // Measured on build 5e5c2aaf with the QA worker: four of six entry cards —
  // tiling entries whose pipeline rows read `fragment_skill 1|tiling` and whose
  // linked chip sat right above — said "Iš šio įrašo teksto įgūdžių atpažinti
  // nepavyko". The recognized skills were merely filtered out of Section A
  // because they were already linked. ONE pure rule now decides the section's
  // sentence; the component reads it.
  const ROOT = join(__dirname, "..", "..");
  const links = readFileSync(
    join(ROOT, "components/app/journal-entry-skill-links.tsx"),
    "utf8",
  );
  const tiling = { id: "s-tiling", name: "Plytelių klojimas" };
  const skim = { id: "s-skim", name: "Sienų glaistymas" };

  it("recognized + all already linked → all_linked (never 'none')", () => {
    expect(
      detectedSectionState({
        detectedSkills: [tiling],
        detectedLabels: ["Plytelių klojimas"],
        selectedIds: new Set([tiling.id]),
        linkedNames: new Set([tiling.name]),
      }),
    ).toBe("all_linked");
  });

  it("recognized and NOT yet linked → chips (a declared skill or a label)", () => {
    expect(
      detectedSectionState({
        detectedSkills: [tiling, skim],
        detectedLabels: [],
        selectedIds: new Set([tiling.id]),
        linkedNames: new Set([tiling.name]),
      }),
    ).toBe("chips");
    expect(
      detectedSectionState({
        detectedSkills: [],
        detectedLabels: ["Sandėlio / logistikos darbai"],
        selectedIds: new Set(),
        linkedNames: new Set(),
      }),
    ).toBe("chips");
  });

  it("nothing recognized → none, even when a manual link exists above", () => {
    expect(
      detectedSectionState({
        detectedSkills: [],
        detectedLabels: [],
        selectedIds: new Set([tiling.id]),
        linkedNames: new Set([tiling.name]),
      }),
    ).toBe("none");
  });

  it("a label that only duplicates a chip about to render is not a second chip", () => {
    // Detected label == the name of a detected declared skill (unlinked): the
    // skill chip renders, the label is dropped — still "chips", counted once.
    expect(
      detectedSectionState({
        detectedSkills: [skim],
        detectedLabels: [skim.name],
        selectedIds: new Set(),
        linkedNames: new Set(),
      }),
    ).toBe("chips");
  });

  it("a candidate of the entry (pending or just decided) is recognition content → chips, never a sentence (#1689)", () => {
    // The rows carry their own result ("✓ Pridėta" / "Atmesta"); Section A
    // must not say "nothing recognized" or "already linked above" under them.
    expect(
      detectedSectionState({
        detectedSkills: [],
        detectedLabels: [],
        selectedIds: new Set(),
        linkedNames: new Set(),
        candidateNames: new Set(["Programinės įrangos testavimas"]),
      }),
    ).toBe("chips");
    // A display-only label that names the candidate IS the candidate.
    expect(
      detectedSectionState({
        detectedSkills: [],
        detectedLabels: ["Programinės įrangos testavimas"],
        selectedIds: new Set(),
        linkedNames: new Set(),
        candidateNames: new Set(["Programinės įrangos testavimas"]),
      }),
    ).toBe("chips");
    // No candidates → the three-way rule is unchanged.
    expect(
      detectedSectionState({
        detectedSkills: [],
        detectedLabels: [],
        selectedIds: new Set(),
        linkedNames: new Set(),
        candidateNames: new Set(),
      }),
    ).toBe("none");
  });

  it("the component reads the ONE rule and renders the truthful sentence in both branches", () => {
    expect(links).toContain("detectedSectionState({");
    expect(links).toContain("candidateNames,");
    // the candidate rows render in BOTH branches, through the shared row
    expect(links.match(/\{candidateRows\}/g)?.length).toBe(2);
    expect(links).toContain('from "@/components/app/journal-entry-candidate-decision"');
    expect(links).toMatch(/const hasDetected = detectedState === "chips"/);
    // Both the no-declared-skills branch and the main branch carry the
    // three-way sentence; `detectedEmpty` is never the only alternative.
    const linkedOccurrences = links.match(
      /entry-skill-detected-linked-\$\{entryId\}/g,
    );
    expect(linkedOccurrences?.length).toBe(2);
    expect(links.match(/t\("detectedAllLinked"\)/g)?.length).toBe(2);
  });

  it("the sentence exists in every catalogue that carries the namespace", () => {
    for (const loc of ["lt", "en", "ru", "nl", "de", "pl", "sv"]) {
      const messages = JSON.parse(
        readFileSync(join(ROOT, `messages/${loc}.json`), "utf8"),
      ) as { journalSkillLinks: Record<string, string> };
      expect(messages.journalSkillLinks.detectedAllLinked).toBeTruthy();
      expect(messages.journalSkillLinks.detectedAllLinked).not.toBe(
        messages.journalSkillLinks.detectedEmpty,
      );
    }
  });
});

describe("owner smoke P0 2026-07-02 — picker close control is not a skill chip", () => {
  // Component-level guard (static source + copy check, same style as
  // lib/guards/journal-card-clarity.test.ts): the "Susieti įgūdį" picker's
  // close control must not render inside the skill-chip <ul>, and its label
  // must never be the status word "Baigta" (the owner read it as a suggested
  // skill chip).
  const ROOT = join(__dirname, "..", "..");
  const links = readFileSync(
    join(ROOT, "components/app/journal-entry-skill-links.tsx"),
    "utf8",
  );

  it("renders the picker toggle OUTSIDE the chips <ul>", () => {
    // The clean-chips list block: from its testid to its closing </ul>.
    const listStart = links.indexOf("entry-skill-links-${entryId}");
    expect(listStart).toBeGreaterThan(-1);
    const listEnd = links.indexOf("</ul>", listStart);
    expect(listEnd).toBeGreaterThan(-1);
    const chipList = links.slice(listStart, listEnd);
    expect(chipList).not.toContain("entry-skill-picker-toggle");
    // The toggle exists, after the chip list, and is not chip-styled.
    const toggleAt = links.indexOf("entry-skill-picker-toggle");
    expect(toggleAt).toBeGreaterThan(listEnd);
    const toggleBlock = links.slice(
      links.lastIndexOf("<button", toggleAt),
      links.indexOf("</button>", toggleAt),
    );
    expect(toggleBlock).not.toContain("rounded-full");
  });

  it("the manual picker is labelled as the worker's own profile skills", () => {
    expect(links).toMatch(/t\("pickerHint"\)/);
  });

  it("linkDone copy is a close action, never the status word 'Baigta'", () => {
    for (const [loc, expected] of [
      ["lt", "Uždaryti sąrašą"],
      ["en", "Close list"],
      ["ru", "Закрыть список"],
    ] as const) {
      const messages = JSON.parse(
        readFileSync(join(ROOT, `messages/${loc}.json`), "utf8"),
      ) as { journalSkillLinks: Record<string, string> };
      expect(messages.journalSkillLinks.linkDone).toBe(expected);
      expect(messages.journalSkillLinks.linkDone).not.toBe("Baigta");
      expect(messages.journalSkillLinks.pickerHint).toBeTruthy();
    }
  });
});

/**
 * OWNER COMPETENCE DIRECTIONS 2026-12-05 — the registry extension, through the
 * ONE recogniser, with realistic LT/EN sentences per direction and negative
 * controls. Precision first: a building's architecture, physical work and
 * ordinary words that merely end in "-ai" must never become these skills.
 * Recognition is a SUGGESTION the person confirms (doctrine §7) — never an
 * assignment.
 */
describe("owner competence directions 2026-12-05 — recognised from real activity", () => {
  const slugsOf = (text: string): string[] => recognizeSkills(text, 12).map((s) => s.slug);
  const firm = (text: string): string[] =>
    recognizeSkills(text, 12)
      .filter((s) => s.via !== "fuzzy")
      .map((s) => s.slug);

  const POSITIVE: ReadonlyArray<[string, readonly string[]]> = [
    // software development → programming (existing slug, synonym)
    ["Užsiėmiau programinės įrangos kūrimu", ["programming"]],
    ["Worked on software development for the booking module", ["programming"]],
    // architecture / systems design
    ["Suprojektavau sistemos architektūrą naujam aplikacijos moduliui", ["software-architecture"]],
    ["Projektavau architektūrą ir dirbau su DI agentais prie kodo", ["software-architecture"]],
    ["Designed the system architecture for the payments backend", ["software-architecture"]],
    // database design
    ["Suprojektavau duomenų bazės schemą ir lentelių ryšius", ["database-design"]],
    ["Designed the database schema for invoices", ["database-design"]],
    // AI-agent programming
    ["Programavau su DI agentais, naudojau Claude Code", ["ai-agent-programming"]],
    ["Kodavau programą su chat gpt ir claude code", ["ai-agent-programming"]],
    ["Built the feature with a coding agent and reviewed its output", ["ai-agent-programming"]],
    // AI-agent coordination
    ["Koordinavau kelis DI agentus ir paskirsčiau jiems užduotis", ["ai-agent-orchestration"]],
    ["Coordinated AI agents working on three branches", ["ai-agent-orchestration"]],
    // AI systems integration
    ["Diegiau AI integracijas klientų aptarnavimui", ["ai-systems-integration"]],
    ["Integrated the AI model into the support inbox via the OpenAI API", ["ai-systems-integration"]],
    // technical specification
    ["Parašiau techninę užduotį naujam moduliui", ["technical-specification"]],
    ["Wrote the spec and the functional requirements for the release", ["technical-specification"]],
    // code review
    ["Atlikau kodo peržiūrą ir peržiūrėjau pull request", ["code-review"]],
    ["Did a code review of two pull requests", ["code-review"]],
    // testing / QA → qa-testing (existing slug, synonym)
    ["Parašiau testus ir paleidau e2e testus", ["qa-testing"]],
    ["Wrote unit tests and fixed a regression test", ["qa-testing"]],
    // information security
    ["Tvarkiau IT saugumo spragas ir RLS politikas", ["information-security"]],
    ["Ran a penetration test and fixed security vulnerabilities", ["information-security"]],
    // technology project management
    ["Vedžiau sprinto planavimą ir tvarkiau backlog", ["technology-project-management"]],
    ["Handled IT project management for the CRM rollout", ["technology-project-management"]],
    // digital product development
    ["Kūriau skaitmeninio produkto planą ir paleidau programėlę", ["digital-product-development"]],
    ["Owned the product roadmap of our digital product", ["digital-product-development"]],
    // business process automation
    ["Automatizavau sąskaitų išrašymą per n8n", ["business-process-automation"]],
    ["Set up workflow automation for onboarding in Zapier", ["business-process-automation"]],
    // strategic management
    ["Parengiau įmonės strategiją kitiems metams", ["strategic-management"]],
    ["Led strategic planning for the next year", ["strategic-management"]],
    // business development
    ["Rūpinausi verslo plėtra Latvijoje", ["business-development"]],
    ["Worked on business development in the Nordics", ["business-development"]],
    // B2B sales + commercial negotiation (negotiation stays the existing slug)
    ["Vedžiau B2B derybas su tiekėju dėl kainų", ["b2b-sales", "negotiation"]],
    ["Closed two B2B sales deals and negotiated payment terms", ["b2b-sales", "negotiation"]],
    // international business
    ["Organizavau tarptautinio verslo sandorius su užsienio partneriais", ["international-business"]],
    ["Set up international trade with foreign partners", ["international-business"]],
    // estimates & pricing
    ["Paruošiau sąmatą ir kainos pasiūlymą klientui", ["cost-estimation"]],
    ["Prepared a quote and a cost estimate for the project", ["cost-estimation"]],
    // commercial risk
    ["Vertinau komercinę riziką ir kredito riziką prieš sandorį", ["commercial-risk-management"]],
    ["Assessed counterparty risk before signing", ["commercial-risk-management"]],
  ];

  for (const [text, expected] of POSITIVE) {
    it(`"${text}" → ${expected.join(" + ")}`, () => {
      const got = firm(text);
      for (const slug of expected) expect(got, text).toContain(slug);
    });
  }

  const NEGATIVE: ReadonlyArray<[string, readonly string[]]> = [
    // construction architecture keeps its construction meaning
    ["Aptarėme pastato architektūrą su architektu objekte", ["software-architecture"]],
    ["Studied the architecture of the old church facade", ["software-architecture"]],
    ["Projektavau vėdinimo sistemą biurui", ["software-architecture", "database-design"]],
    // physical work never reads as these competences
    ["Klojau plyteles vonioje ir glaisčiau sienas", [...COMPETENCE_DIRECTION_SLUGS]],
    ["Krausčiau paletes sandėlyje ir vairavau krautuvą", [...COMPETENCE_DIRECTION_SLUGS]],
    // a word ending in "-ai" is not "AI"; "user diagram" is not an ER diagram
    ["Naujai integracijai paruošiau vamzdžius", ["ai-systems-integration"]],
    ["Sketched a user diagram for the leaflet", ["database-design"]],
    // a plain AI tool mention is tool use, not agent coordination or integration
    ["Paklausiau ChatGPT, kaip parašyti laišką", ["ai-agent-orchestration", "ai-systems-integration"]],
    // insurance / travel agents are not AI agents
    ["Koordinavau draudimo agentų susitikimus", ["ai-agent-orchestration"]],
    // industrial automation is equipment work, not business process automation
    ["Prižiūrėjau gamybos linijos automatiką", ["business-process-automation"]],
    // sour cream is not an estimate
    ["Купил сметану и хлеб", ["cost-estimation"]],
    // Codex P2 2026-12-05: a tool name alone is not programming, a backlog
    // alone is any queue, a building's systems architecture is a building's
    ["Installed GitHub Copilot for a colleague", ["ai-agent-programming"]],
    ["Įdiegiau Claude Code kolegai", ["ai-agent-programming"]],
    ["Cleared the backlog of invoices", ["technology-project-management"]],
    ["Sutvarkiau sąskaitų backlog", ["technology-project-management"]],
    ["Projektavau pastato vėdinimo sistemų architektūrą", ["software-architecture"]],
    ["Designed the systems architecture of the building's HVAC", ["software-architecture"]],
    // Codex P2 round 3: the SINGULAR without software context is a building's too
    ["Designed the system architecture of the building's HVAC", ["software-architecture"]],
    ["Suprojektavau pastato vėdinimo sistemos architektūrą", ["software-architecture"]],
    // ...an API name alone is reading, not integrating
    ["Read the OpenAI API documentation", ["ai-systems-integration"]],
    ["Studied the Claude API pricing page", ["ai-systems-integration"]],
    // ...a bare "implemented" is not coding: a policy is not code
    ["Implemented a new leave policy and installed Copilot for the team", ["ai-agent-programming"]],
    ["Implemented a new leave policy … installed GitHub Copilot", ["ai-agent-programming"]],
    ["Implemented a new approval process and installed GitHub Copilot", ["ai-agent-programming"]],
    ["Built an approval process and installed GitHub Copilot", ["ai-agent-programming"]],
    ["Connected with a client. Read the OpenAI API documentation", ["ai-systems-integration"]],
    ["Read the Claude API documentation; connected with a client", ["ai-systems-integration"]],
  ];

  // ...and with the context they need, the same words still count.
  const WITH_CONTEXT: ReadonlyArray<[string, string]> = [
    ["Wrote the code for the export with GitHub Copilot", "ai-agent-programming"],
    ["Programavau su Claude Code naują modulį", "ai-agent-programming"],
    ["Groomed the sprint backlog and the Jira tickets", "technology-project-management"],
    ["Tvarkiau programinės įrangos backlog", "technology-project-management"],
    ["Projektavau informacinės sistemos sistemų architektūrą su duomenų baze", "software-architecture"],
    ["Designed the system architecture of the SaaS backend", "software-architecture"],
    ["Connected the OpenAI API with our CRM", "ai-systems-integration"],
    ["Integravau OpenAI API į klientų aptarnavimą", "ai-systems-integration"],
    ["Implemented the export feature with GitHub Copilot", "ai-agent-programming"],
    ["Implemented two apps with GitHub Copilot", "ai-agent-programming"],
    ["Implemented web applications with Claude Code", "ai-agent-programming"],
    ["Read the notes. Connected our CRM with the OpenAI API", "ai-systems-integration"],
    ["Read the Claude API docs. Integrated the OpenAI API into our CRM", "ai-systems-integration"],
  ];
  for (const [text, slug] of WITH_CONTEXT) {
    it(`with its context: "${text}" → ${slug}`, () => {
      expect(firm(text), text).toContain(slug);
    });
  }

  for (const [text, forbidden] of NEGATIVE) {
    it(`negative control: "${text}"`, () => {
      const got = slugsOf(text);
      for (const slug of forbidden) expect(got, `${text} → ${slug}`).not.toContain(slug);
    });
  }

  it("a rejected weak reading never competes: warehouse work and a backlog keeps warehouse-operations (Codex P2 round 3)", () => {
    const got = firm("Worked in a warehouse and cleared the backlog");
    expect(got).toContain("warehouse-operations");
    expect(got).not.toContain("technology-project-management");
  });

  it("the start-bounded rule covers only the new short tokens; German 'im lager' inside 'beim' keeps matching (Codex P3 round 3)", () => {
    expect(firm("Ich arbeite beim Lager und kommissioniere Waren")).toContain("warehouse-operations");
    expect(isStartBoundedTerm("warehouse-operations", "im lager")).toBe(false);
    expect(isStartBoundedTerm("it-support", "it support")).toBe(false);
    expect(isStartBoundedTerm("ai-systems-integration", "ai integracij")).toBe(true);
    expect(isStartBoundedTerm("database-design", "er diagram")).toBe(true);
    expect(isStartBoundedTerm("b2b-sales", "b2b pardav")).toBe(true);
    expect(isStartBoundedTerm("information-security", "it saugum")).toBe(true);
    expect(isStartBoundedTerm("database-design", "data model")).toBe(false);
    // still: a word ending in "-ai" is not "AI"
    expect(slugsOf("Naujai integracijai paruošiau vamzdžius")).not.toContain("ai-systems-integration");
  });

  it("a confirmed claim label reaches its catalogue skill (claim → catalogue promotion)", () => {
    const map = mapClaimLabelsToCatalogSlugs(["AI integracijos", "Derybos", "Projektų valdymas"]);
    expect(map.get("AI integracijos")).toContain("ai-systems-integration");
    expect(map.get("Derybos")).toContain("negotiation");
    expect(map.get("Projektų valdymas")).toContain("project-coordination");
  });

  it("the profile extractor applies the same building-architecture rule", () => {
    expect(extractProfileSuggestions("Studijavau pastatų architektūrą").skillSlugs).not.toContain(
      "software-architecture",
    );
    expect(
      extractProfileSuggestions("Kuriu sistemos architektūrą ir duomenų bazės schemas").skillSlugs,
    ).toEqual(expect.arrayContaining(["software-architecture", "database-design"]));
  });

  it("the profile extractor reads text without diacritics like the journal recogniser (Codex P3)", () => {
    expect(extractProfileSuggestions("Projektavau duomenu bazes schema").skillSlugs).toContain("database-design");
    expect(extractProfileSuggestions("Kuriu sistemos architektura ir duomenu bazes schemas").skillSlugs).toEqual(
      expect.arrayContaining(["software-architecture", "database-design"]),
    );
    expect(extractProfileSuggestions("Atlikau kodo perziura").skillSlugs).toContain("code-review");
    // the same context rules: no software, no software architecture
    expect(extractProfileSuggestions("Projektavau pastato vedinimo sistemu architektura").skillSlugs).not.toContain(
      "software-architecture",
    );
  });
});

describe("open registry — an unmatched professional phrase is never dropped", () => {
  const derive = (text: string) =>
    deriveJournalRecognition(text, {
      declaredSlugs: new Set(),
      entryRejections: { slugs: new Set(), claimLabels: new Set() },
    });

  it("a competence nobody seeded yet lands in the unresolved lane, not nowhere", () => {
    const r = derive("Atlikau kvantinių algoritmų auditą reguliuotojui");
    expect(r.coverage.silentlyLostFragmentCount).toBe(0);
    const surfaced =
      r.recognizedSkills.length + r.candidates.length + r.claims.length + r.unresolvedFragments.length;
    expect(surfaced).toBeGreaterThan(0);
    // honest: nothing is invented for it
    expect(r.recognizedSkills.map((s) => s.slug)).toEqual([]);
    expect(r.unresolvedFragments.map((u) => u.text).join(" ")).toMatch(/kvantini/i);
  });

  it("a mixed entry keeps both the recognised direction and the unknown phrase", () => {
    const r = derive("Peržiūrėjau kodą. Atlikau kvantinių algoritmų auditą");
    expect(r.coverage.silentlyLostFragmentCount).toBe(0);
    expect(r.recognizedSkills.map((s) => s.slug)).toContain("code-review");
    expect(r.unresolvedFragments.map((u) => u.text).join(" ")).toMatch(/kvantini/i);
  });
});
