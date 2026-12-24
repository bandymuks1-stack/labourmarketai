/**
 * Deterministic need-structuring engine (§7 — no fake AI, no external provider).
 *
 * Turns an employer's free-text need (role / description / location / notes)
 * into SUGGESTED structured, worker-board-safe fields by rule-based keyword and
 * regex matching only. It NEVER invents a confident answer: when the text is
 * unclear it returns `needsReview: true` and leaves fields null so a human
 * picks. Every output is a CLOSED-SET value (a work-categories slug, a market
 * ISO-2 country, an accommodation enum, an urgency enum, a small integer) — so
 * a suggestion can be applied to the structured columns the worker board reads
 * without ever exposing free text.
 */
import { ALL_WORK_TYPE_SLUGS } from "@/lib/taxonomy/work-categories";
import { isIsoCountry } from "@/lib/location/country-model";
import { foldText } from "./normalize";
import { DENIED_REACH_WORD_SOURCE, NOT_ONLY_SOURCE } from "./not-only";
import { digitizeWordNumbers, parseWordNumber } from "./word-numbers";
import { forLanguage, gatedLanguage, ownMatch, type GatedLanguage } from "./sentence-language";

export type StartPeriod = "flexible" | "this_week" | "urgent";
export type AccommodationOffer =
  | "provided_free"
  | "provided_paid"
  | "provided_deducted"
  | "not_provided";

export interface NeedStructureInput {
  readonly role?: string | null;
  readonly description?: string | null;
  readonly location?: string | null;
  readonly notes?: string | null;
}

export interface NeedStructureSuggestion {
  readonly workType: string | null;
  readonly country: string | null;
  /** How many workers — for teams of a stated size, the TOTAL (3 × 4 = 12). */
  readonly teamSize: number | null;
  /** Teams of a stated size: how many teams ("3 brigados po 4" → 3). Present
   *  only when the sentence states teams; absent for an ordinary count. */
  readonly teamCount?: number | null;
  /** …and how many people in each (→ 4). Present only with `teamCount`. */
  readonly perTeamSize?: number | null;
  /** Teams the sentence names but does not size, or sizes as a range — the
   *  headcount stays null and the person is ASKED, never guessed. */
  readonly teamClarification?: TeamClarification;
  readonly startPeriod: StartPeriod | null;
  readonly accommodation: AccommodationOffer | null;
  readonly confidence: "high" | "medium" | "low";
  /** Short reason codes, e.g. "work_type:welder", "country:DE", "team_size:5". */
  readonly reasons: readonly string[];
  readonly needsReview: boolean;
}

/** Work-type needles → slug. Order matters: more specific rows sit first so a
 *  "truck driver" matches transport before a bare "driver", etc. Slugs are
 *  validated against the taxonomy at module load. */
export const WORK_TYPE_RULES: { slug: string; needles: string[] }[] = [
  // Construction trades added 2026-09-04 (owner contract §9). PERSON stems
  // only — "pastolinink" (the scaffolder), never "pastol" (the scaffold): a
  // sentence about equipment must not become a workforce need.
  { slug: "scaffolder", needles: ["scaffolder", "pastolinink", "монтажник строительных лесов", "монтажник лесов", "gerustbauer", "steigerbouwer", "rusztowaniow"] },
  { slug: "concrete_worker", needles: ["concrete worker", "concreter", "betonuotoj", "бетонщик", "betonbauer", "betonwerker", "betoniarz"] },
  { slug: "plasterer", needles: ["plasterer", "tinkuotoj", "штукатур", "stuckateur", "stukadoor", "tynkarz"] },
  { slug: "steel_fixer", needles: ["steel fixer", "rebar", "armaturinink", "арматурщик", "eisenflechter", "betonstaalvlechter", "zbrojarz"] },
  { slug: "insulation_worker", needles: ["insulation worker", "insulator", "izoliuotoj", "изолировщик", "isolierer", "isolatiemonteur"] },
  // NL needles are SINGULAR stems ("lasser" also reads "lassers"): a plural-
  // only needle left "Lasser gezocht" with no occupation at all.
  { slug: "welder", needles: ["welder", "weld", "suvirin", "сварщик", "сварк", "lasser", "schweisser", "spawacz"] },
  { slug: "electrician", needles: ["electrician", "elektrik", "электрик", "elektricien", "elektryk"] },
  { slug: "plumber", needles: ["plumber", "santechnik", "сантехник", "loodgieter", "klempner", "hydraulik"] },
  { slug: "carpenter", needles: ["carpenter", "stalius", "столяр", "плотник", "timmerman", "timmerlieden", "timmerlui", "zimmerer", "zimmermann", "tischler", "schreiner", "stolarz", "ciesl"] },
  { slug: "mason", needles: ["mason", "bricklayer", "mūrinink", "murinink", "каменщик", "metselaar", "maurer", "murarz", "murarzy"] },
  { slug: "painter", needles: ["painter", "dažytoj", "dazytoj", "маляр", "schilder", "malarz", "malarzy"] },
  { slug: "tiler", needles: ["tiler", "plytel", "плиточник", "tegelzetter", "fliesenleger", "glazurnik", "plytkarz"] },
  { slug: "roofer", needles: ["roofer", "stogden", "кровельщик", "dakdekker", "dachdecker", "dekarz", "dekarzy"] },
  { slug: "crane_operator", needles: ["crane operator", "crane", "krano operat", "крановщик", "kraanmachinist", "kranfuhrer", "operator zurawia"] },
  { slug: "excavator_operator", needles: ["excavator", "ekskavator", "экскаватор"] },
  { slug: "heavy_equipment_operator", needles: ["heavy equipment", "heavy machine", "sunkiosios technik", "спецтехник"] },
  { slug: "forklift_operator", needles: ["forklift", "krautuv", "погрузчик", "heftruckchauffeur", "heftruck", "staplerfahrer", "wozek widlowy", "operator wozka"] },
  { slug: "truck_driver_ce", needles: ["ce driver", "driver ce", "vilkik", "фуры", "фура"] },
  { slug: "truck_driver_c", needles: ["truck driver", "lorry", "sunkvežim", "sunkvezim", "грузовик", "vrachtwagenchauffeur", "lkw-fahrer", "lkw fahrer", "berufskraftfahrer"] },
  { slug: "delivery_driver", needles: ["delivery driver", "delivery", "pristatym", "доставк"] },
  { slug: "courier", needles: ["courier", "kurjer", "курьер"] },
  { slug: "order_picker", needles: ["order picker", "picker", "rinkėj", "rinkej", "комплектов"] },
  { slug: "packer", needles: ["packer", "packing", "pakuotoj", "упаковщик"] },
  { slug: "warehouse_worker", needles: ["warehouse", "sandėl", "sandel", "склад", "magazijnmedewerker", "lagerist", "lagermitarbeiter", "lagerhelfer", "magazynier"] },
  { slug: "assembler", needles: ["assembler", "assembly", "surink", "сборщик", "сборк"] },
  { slug: "machine_operator", needles: ["machine operator", "cnc", "staklių operat", "stakliu operat", "оператор станк"] },
  { slug: "quality_control", needles: ["quality control", "quality inspector", "kokybės kontrol", "kokybes kontrol", "контролёр качества", "контролер качества"] },
  { slug: "production_worker", needles: ["production worker", "factory worker", "gamybos darbinink", "производственн", "productiemedewerker", "produktionsmitarbeiter", "pracownik produkcj", "pracownikow produkcj"] },
  { slug: "cook", needles: ["cook", "chef", "virėj", "virej", "повар", "kucharz", "kucharzy", "köche", "koche", "köchin", "kochin"] },
  { slug: "kitchen_helper", needles: ["kitchen helper", "kitchen porter", "virtuvės pagalb", "virtuves pagalb", "помощник повара"] },
  { slug: "dishwasher", needles: ["dishwasher", "indų plov", "indu plov", "посудомой"] },
  { slug: "waiter", needles: ["waiter", "waitress", "padavėj", "padavej", "официант", "kellner", "kelner"] },
  { slug: "housekeeper", needles: ["housekeeper", "housekeeping", "room attendant", "kambarin", "горничн"] },
  { slug: "elderly_carer", needles: ["elderly care", "elderly carer", "senior care", "pagyvenusi", "сиделк"] },
  { slug: "care_assistant", needles: ["care assistant", "caregiver", "nurse", "nursing", "slaug", "уход", "сиделк", "verzorgende", "verzorger", "pflegekraft", "pflegekrafte", "altenpfleger", "pfleger", "opiekun"] },
  { slug: "support_worker", needles: ["support worker", "pagalbos darbuotoj", "социальн"] },
  { slug: "industrial_cleaner", needles: ["industrial clean", "pramoninis valytoj", "промышленн уборщ"] },
  { slug: "cleaner", needles: ["cleaner", "cleaning", "valytoj", "valymas", "уборщик", "уборк", "schoonmaker", "reinigungskraft", "sprzatacz"] },
  { slug: "facility_worker", needles: ["facility", "patalpų prižiūr", "patalpu priziur", "обслуживан"] },
  { slug: "harvest_worker", needles: ["harvest", "picking fruit", "derliaus", "сбор урожая", "сборщик урожая"] },
  { slug: "greenhouse_worker", needles: ["greenhouse", "šiltnam", "siltnam", "теплич"] },
  { slug: "farm_worker", needles: ["farm", "agricultur", "žemės ūki", "zemes uki", "сельхоз", "ферм"] },
  { slug: "general_laborer", needles: ["laborer", "labourer", "general worker", "helper", "pagalbinis darbinink", "разнорабоч", "подсобн", "bauhelfer", "pomocnik", "pomocnikow"] },
];

/**
 * The SWEDISH occupation nouns per work type (sv activation, 2026-11-12),
 * folded ("ställningsbyggare" → `stallningsbyggar`) because the reader matches
 * the folded sentence as well as the raw one. Without them "Vi behöver 5
 * svetsare" routed to the need form and arrived there with no work type and no
 * headcount — the count is read off the recognised noun.
 *
 * Apart from `WORK_TYPE_RULES` on purpose: these are needles, matched anywhere
 * in a word, and several are other languages' words ("lagerpersonal" and
 * "produktionspersonal" are German, "kock" a surname). They join the rules
 * only for a sentence `looksSwedish` reads as Swedish — `workTypeRulesFor`.
 */
const SV_WORK_TYPE_NEEDLES: Readonly<Record<string, readonly string[]>> = {
  scaffolder: ["stallningsbyggar"],
  concrete_worker: ["betongarbetar"],
  steel_fixer: ["armerare"],
  insulation_worker: ["isolerare"],
  welder: ["svets"],
  electrician: ["elmontor", "elinstallator"],
  plumber: ["rormokar", "rorlaggar", "vvs-montor", "vvs montor"],
  carpenter: ["snickar"],
  mason: ["murare"],
  painter: ["malare"],
  tiler: ["plattsattar"],
  roofer: ["taklaggar"],
  crane_operator: ["kranforar"],
  excavator_operator: ["gravmaskin"],
  forklift_operator: ["truckforar"],
  truck_driver_c: ["lastbilschauffor", "lastbilsforar"],
  order_picker: ["orderplock"],
  warehouse_worker: ["lagerarbetar", "lagerpersonal", "lagermedarbetar"],
  machine_operator: ["maskinoperator"],
  production_worker: ["produktionsmedarbetar", "produktionspersonal", "industriarbetar"],
  cook: ["kock"],
  kitchen_helper: ["koksbitrad"],
  dishwasher: ["diskare"],
  waiter: ["servitor", "servitris"],
  elderly_carer: ["aldreomsorg", "hemtjanst"],
  care_assistant: ["underskotersk", "sjukskotersk", "vardbitrad"],
  cleaner: ["stadare", "lokalvardar"],
  general_laborer: ["hantlangar", "grovarbetar"],
};

const SV_WORK_TYPE_RULES: { slug: string; needles: string[] }[] = WORK_TYPE_RULES.map((rule) => ({
  slug: rule.slug,
  needles: [...rule.needles, ...(SV_WORK_TYPE_NEEDLES[rule.slug] ?? [])],
}));

/**
 * The DANISH occupation nouns per work type, folded, on the same terms: only
 * for a sentence `looksDanish` reads as Danish. "kok" and "tjener" are whole
 * words ("^…$"): folded, "køkken" (kitchen) opens on "kokke", and "tjener" is
 * also "earns" inside a longer word.
 */
const DA_WORK_TYPE_NEEDLES: Readonly<Record<string, readonly string[]>> = {
  scaffolder: ["stilladsarbejder", "stilladsmontor", "stilladsbygger"],
  concrete_worker: ["betonarbejder"],
  steel_fixer: ["jernbinder", "armeringsarbejder"],
  insulation_worker: ["isolator"],
  welder: ["svejs"],
  electrician: ["elmontor", "elinstallator"],
  plumber: ["blikkenslager", "vvs-montor", "vvs montor", "vvs'er"],
  carpenter: ["tomrer", "snedker"],
  mason: ["murer"],
  painter: ["maler"],
  tiler: ["fliselaegger", "flisemontor"],
  roofer: ["tagdaekker", "taekkemand"],
  crane_operator: ["kranforer"],
  excavator_operator: ["gravemaskin"],
  heavy_equipment_operator: ["maskinforer", "entreprenormaskin"],
  forklift_operator: ["truckforer", "gaffeltruck"],
  truck_driver_ce: ["ce-chauffor", "ce chauffor", "vogntog"],
  truck_driver_c: ["lastbilchauffor", "lastbilschauffor", "lastvognschauffor"],
  delivery_driver: ["varebilschauffor", "varebilchauffor"],
  courier: ["pakkebud", "cykelbud"],
  order_picker: ["ordrepluk"],
  packer: ["pakkemedarbejder"],
  warehouse_worker: ["lagerarbejder", "lagermedarbejder", "lagerpersonale"],
  assembler: ["montagearbejder", "montagemedarbejder"],
  machine_operator: ["maskinoperator"],
  quality_control: ["kvalitetskontrol"],
  production_worker: ["produktionsmedarbejder", "produktionsarbejder", "fabriksarbejder", "industriarbejder"],
  cook: ["^kok$", "^kokke$"],
  kitchen_helper: ["kokkenmedhjaelper", "kokkenhjaelp", "kokkenassistent"],
  dishwasher: ["opvasker"],
  waiter: ["^tjener$", "^tjenere$", "servitrice"],
  housekeeper: ["stuepige"],
  elderly_carer: ["aeldrepleje", "hjemmehjaelper"],
  care_assistant: ["plejehjaelper", "plejeassistent", "sygeplejersk", "sosu", "sundhedsassistent", "sundhedshjaelper"],
  cleaner: ["rengoring"],
  facility_worker: ["pedel", "vicevaert"],
  harvest_worker: ["baerplukker", "frugtplukker"],
  greenhouse_worker: ["drivhus"],
  farm_worker: ["landbrug"],
  general_laborer: ["ufaglaert", "arbejdsmand", "handlanger"],
};
/** Shared needles that are other words in Danish: "chef" is a boss, never a
 *  cook, and "farm" opens "farmaceut" (pharmacist). */
const NOT_DANISH_NEEDLES: ReadonlySet<string> = new Set(["chef", "farm"]);

const DA_WORK_TYPE_RULES: { slug: string; needles: string[] }[] = WORK_TYPE_RULES.map((rule) => ({
  slug: rule.slug,
  needles: [
    ...rule.needles.filter((n) => !NOT_DANISH_NEEDLES.has(n)),
    ...(DA_WORK_TYPE_NEEDLES[rule.slug] ?? []),
  ],
}));

const OWN_WORK_TYPE_RULES = { sv: SV_WORK_TYPE_RULES, da: DA_WORK_TYPE_RULES } as const;

/** The work-type rules for one sentence: the shared table, plus the Swedish or
 *  Danish nouns when — and only when — the sentence is in that language. */
export function workTypeRulesFor(language: GatedLanguage | null): { slug: string; needles: string[] }[] {
  return forLanguage(language, WORK_TYPE_RULES, OWN_WORK_TYPE_RULES);
}


const KNOWN_SLUGS = new Set(ALL_WORK_TYPE_SLUGS);

/** Country needles (codes, names, major cities) → ISO-2 market. */
export const COUNTRY_RULES: { code: string; needles: string[] }[] = [
  // City needles are STEMS, like the country names beside them. They were
  // nominative forms ("vilnius", "kaunas"), and Lithuanian names a place in the
  // locative — an employer writes "Vilniuje", never "Vilnius". So the one
  // country whose own language this product leads in was the one country a bare
  // city name failed to resolve. `lietuv` already caught "Lietuvoje"; the cities
  // now behave the same way. The other county seats and the RU/PL names of
  // Vilnius were absent, so "Šiauliuose", "Panevėžyje" or "в Вильнюсе" still
  // left the location empty (production 2026-10-23). Where a short stem is a
  // prefix of ordinary words ("alyt" in "analytic", "uten" = Norwegian
  // "without"), the needles are the inflected forms themselves.
  { code: "LT", needles: ["lithuania", "lietuv", "литв", "vilni", "вильн", "wiln", "kaun", "klaipėd", "klaiped", "šiaul", "siaul", "panevėž", "panevez", "alytuj", "alytus", "alytaus", "marijampol", "utenoj", "utena", "utenos", "litauen", "litouwen", "^litwa$", "^litwie$", "^litwy$", "^litwe$", "^litwę$"] },
  // "^riga" / "^ryg": a word START — "riga" is inside "brigada" / "brigade",
  // "ryga" inside the Polish "brygada". "^ryg" also reads the Lithuanian
  // locative "Rygoje", which the old nominative needle "ryga" never did.
  { code: "LV", needles: ["latvia", "latvij", "латв", "^riga", "^ryg", "^lettland$", "letland", "^lotwa$", "^lotwie$", "^lotwy$", "^łotwa$", "^łotwie$"] },
  { code: "EE", needles: ["estonia", "eston", "estij", "эстон", "tallinn", "talin", "^estland$"] },
  { code: "PL", needles: ["poland", "lenkij", "polska", "польш", "warsaw", "warszaw", "varsuv", "krak", "wroc", "vroclav", "gdansk", "gdańsk", "^polen$", "polsce"] },
  { code: "DE", needles: ["germany", "vokietij", "deutschland", "герман", "berlin", "berlyn", "hamburg", "munich", "münchen", "munchen", "miunchen", "frankfurt", "cologne", "köln", "koln", "keln", "stuttgart", "stutgart", "duitsland", "tyskland", "niemczech", "^niemcy$", "^niemiec$"] },
  { code: "NL", needles: ["netherlands", "holland", "nyderland", "niderland", "нидерланд", "голланд", "amsterdam", "rotterdam", "roterdam", "роттердам", "hague", "haag", "haga", "eindhoven", "utrecht", "^nederland$", "nederlanderna", "nederländerna", "^niederlande$", "^niederlanden$", "holandi", "^nederlandene$"] },
  { code: "DK", needles: ["denmark", "danij", "дани", "copenhagen", "kopenhag", "копенгаг", "aarhus", "danemark", "dänemark", "denemarken", "danmark", "^danii$", "kobenhavn", "københavn", "^arhus", "århus", "aalborg", "^alborg", "^odense", "esbjerg"] },
  // "osle" is the Lithuanian locative ("Osle" = in Oslo).
  { code: "NO", needles: ["norway", "norveg", "норвег", "oslo", "osle", "осло", "bergen", "берген", "trondheim", "norwegen", "noorwegen", "^norwegia$", "^norwegii$", "^norwegie$", "^norwegię$", "^norge$"] },
  { code: "SE", needles: ["sweden", "švedij", "svedij", "sverige", "швец", "stockholm", "stokholm", "gothenburg", "göteborg", "goteborg", "gioteborg", "malmö", "malmo", "malme", "schweden", "^zweden$", "szwecj"] },
  { code: "FI", needles: ["finland", "suomi", "suomij", "финлянд", "helsinki", "helsink", "espoo", "tampere", "^finnland$"] },
  // 2026-11-22: each market's name in the other active languages ("in
  // Deutschland / Duitsland / Niemczech / Tyskland"). DE/NL/PL/SV needs named
  // no market at all. ADJECTIVES are deliberately absent ("German company",
  // "Ich spreche Deutsch"): a nationality or a language is not a location.
  // Open-markets update 2026-07-17 — the six newly opened markets.
  { code: "GE", needles: ["georgia", "gruzij", "sakartvel", "грузия", "грузии", "грузию", "tbilisi", "tbilis", "batumi", "kutaisi", "rustavi"] },
  { code: "BE", needles: ["belgium", "belgij", "бельги", "brussel", "briusel", "antwerp", "belgien", "^belgie$", "^belgië$", "^belgii$", "^belgia$"] },
  { code: "FR", needles: ["france", "prancūz", "prancuz", "франц", "paris", "paryž", "paryz", "lyon", "marseille", "frankreich", "frankrijk", "francj", "frankrike", "frankrig"] },
  { code: "ES", needles: ["spain", "ispanij", "испани", "españa", "espana", "madrid", "barcelona", "valencia", "spanien", "spanje", "hiszpani"] },
  { code: "AT", needles: ["austria", "austrij", "австри", "vienna", "wien", "graz", "linz", "^osterreich$", "^österreich$", "oostenrijk", "austrii", "^ostrig$", "^østrig$"] },
  { code: "CH", needles: ["switzerland", "šveicar", "sveicar", "швейцар", "zurich", "zürich", "geneva", "genev", "basel", "^schweiz$", "zwitserland", "szwajcari"] },
  // PR-G global location model — the USA becomes a first-class market. Country
  // words + major metros only (no 50-state needle list; note "georgia" above
  // maps to the country GE, which sits earlier in this ordered rule list).
  // NB matching is substring-based, so a bare "usa" needle is unsafe
  // ("thousand" contains it) — dotted/full forms only.
  { code: "US", needles: ["u.s.", "united states", "amerik", "америк", "сша", "штаты", "new york", "los angeles", "chicago", "houston", "miami", "dallas", "phoenix", "philadelphia", "atlanta", "seattle", "boston", "denver", "washington"] },
];


/**
 * CITY LABELS — which COUNTRY_RULES needles name a city, and how that city is
 * written back to the person (owner contract 2026-09-04 §9: "Rotterdam" must
 * not collapse into "Netherlands"). A needle absent here is a country word.
 * Display form = the city's own name; the person may edit it in the form.
 */
export const CITY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  vilni: "Vilnius", "вильн": "Vilnius", wiln: "Vilnius", kaun: "Kaunas", "klaipėd": "Klaipėda", klaiped: "Klaipėda",
  "šiaul": "Šiauliai", siaul: "Šiauliai", "panevėž": "Panevėžys", panevez: "Panevėžys",
  alytuj: "Alytus", alytus: "Alytus", alytaus: "Alytus", marijampol: "Marijampolė",
  utenoj: "Utena", utena: "Utena", utenos: "Utena",
  "^riga": "Riga", "^ryg": "Riga", tallinn: "Tallinn", talin: "Tallinn",
  warsaw: "Warszawa", warszaw: "Warszawa", varsuv: "Warszawa", krak: "Kraków", wroc: "Wrocław", vroclav: "Wrocław", gdansk: "Gdańsk", "gdańsk": "Gdańsk",
  berlin: "Berlin", berlyn: "Berlin", hamburg: "Hamburg", munich: "München", "münchen": "München", munchen: "München", miunchen: "München", frankfurt: "Frankfurt", cologne: "Köln", "köln": "Köln", koln: "Köln", keln: "Köln", stuttgart: "Stuttgart", stutgart: "Stuttgart",
  amsterdam: "Amsterdam", rotterdam: "Rotterdam", roterdam: "Rotterdam", "роттердам": "Rotterdam", hague: "Den Haag", haag: "Den Haag", haga: "Den Haag", eindhoven: "Eindhoven", utrecht: "Utrecht",
  copenhagen: "København", kopenhag: "København", "копенгаг": "København", aarhus: "Aarhus",
  kobenhavn: "København", "københavn": "København", "^arhus": "Aarhus", "århus": "Aarhus", aalborg: "Aalborg", "^alborg": "Aalborg", "^odense": "Odense", esbjerg: "Esbjerg",
  oslo: "Oslo", osle: "Oslo", bergen: "Bergen", trondheim: "Trondheim",
  stockholm: "Stockholm", stokholm: "Stockholm", gothenburg: "Göteborg", "göteborg": "Göteborg", goteborg: "Göteborg", gioteborg: "Göteborg", "malmö": "Malmö", malmo: "Malmö", malme: "Malmö",
  helsinki: "Helsinki", helsink: "Helsinki", espoo: "Espoo", tampere: "Tampere",
  tbilisi: "Tbilisi", tbilis: "Tbilisi", batumi: "Batumi", kutaisi: "Kutaisi", rustavi: "Rustavi",
  brussel: "Brussels", briusel: "Brussels", antwerp: "Antwerpen",
  paris: "Paris", "paryž": "Paris", paryz: "Paris", lyon: "Lyon", marseille: "Marseille",
  madrid: "Madrid", barcelona: "Barcelona", valencia: "Valencia",
  vienna: "Wien", wien: "Wien", graz: "Graz", linz: "Linz",
  zurich: "Zürich", "zürich": "Zürich", geneva: "Genève", genev: "Genève", basel: "Basel",
  "new york": "New York", "los angeles": "Los Angeles", chicago: "Chicago", houston: "Houston", miami: "Miami", dallas: "Dallas", phoenix: "Phoenix", philadelphia: "Philadelphia", atlanta: "Atlanta", seattle: "Seattle", boston: "Boston", denver: "Denver", washington: "Washington",
});

/** The market a folded sentence names, plus the CITY when the matching needle
 *  was a city — `null` city when the person named only the country. */
export function resolveCountryAndCity(folded: string): {
  country: string | null;
  city: string | null;
} {
  const hit = firstMatchWithNeedle(COUNTRY_RULES, folded);
  if (!hit) return { country: null, city: null };
  return { country: hit.rule.code, city: CITY_LABELS[hit.needle] ?? null };
}

function firstMatch<T extends { needles: string[] }>(
  rules: T[],
  hay: string,
): T | null {
  return firstMatchWithNeedle(rules, hay)?.rule ?? null;
}

/** Same scan, but it also reports WHICH needle matched. The count detector
 *  needs the needle itself: it is the occupation word the employer actually
 *  typed, in their own language, and a number sitting immediately before it is
 *  that occupation's headcount. */
/**
 * The SERVICE NOUN is never an occupation. Folded "paslaugas" contains the
 * care-assistant needle "slaug", and on production (2026-09-06) "noriu
 * siūlyti buhalterijos paslaugas" was echoed back as "Jūsų teigimu: Slaugos
 * pagalbininkas" — a claim the person never made. Every occupation match
 * over free text runs on the masked hay; the honest reading is the service.
 */
const SERVICE_NOUN_RE = /\bpaslaug\S*/gu;
export function maskServiceNoun(hay: string): string {
  return hay.replace(SERVICE_NOUN_RE, " ");
}

/**
 * Does the hay contain this needle? Needles are substrings ("lietuv" reads
 * "Lietuvoje"). A needle written "^riga" must START a word: "riga" sits
 * inside "brigada" / "brigade", so every brigade sentence used to resolve to
 * Latvia. A needle ending "$" must also END a word.
 */
const WORD_START_NEEDLES = new Map<string, RegExp>();
export function hayHasNeedle(hay: string, needle: string): boolean {
  // "…$" must END a word: "^nederland$" is the country, never the language
  // "Nederlands"; "^niemiec$" never the adjective "niemiecki".
  const start = needle.startsWith("^");
  const end = needle.endsWith("$");
  if (!start && !end) return hay.includes(needle);
  let re = WORD_START_NEEDLES.get(needle);
  if (!re) {
    const core = needle.slice(start ? 1 : 0, end ? -1 : undefined);
    re = new RegExp(
      `${start ? "(?:^|[^\\p{L}\\p{N}])" : ""}${escapeForRegex(core)}${end ? "(?![\\p{L}\\p{N}])" : ""}`,
      "u",
    );
    WORD_START_NEEDLES.set(needle, re);
  }
  return re.test(hay);
}

function firstMatchWithNeedle<T extends { needles: string[] }>(
  rules: T[],
  hay: string,
): { rule: T; needle: string } | null {
  for (const r of rules) {
    for (const n of r.needles) {
      if (hayHasNeedle(hay, n)) return { rule: r, needle: n };
    }
  }
  return null;
}

/** Regex-escape a needle before it is spliced into a pattern. The work-type
 *  needles are letters and spaces today, so this changes nothing — it exists so
 *  that a future needle containing a metacharacter cannot silently corrupt the
 *  count pattern into matching something else. */
function escapeForRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * How many people the need is for.
 *
 * THE BUG THIS SHAPE FIXES. The count used to be recognised in two ways, and
 * both were hand-written lists in one language:
 *
 *   - a number before an occupation noun — but the nouns were English
 *     (`welders? drivers? cleaners? cooks? pickers?`) plus four generic
 *     person-words. So "4 welders" counted and "4 suvirintojų" did not, in a
 *     Lithuanian-first product;
 *   - a number after a demand verb — but the verb list held the Russian
 *     "ищем" and not its Lithuanian equivalent "ieškome". So
 *     "Нужны 5 сварщиков" kept its 5 and "Ieškome 6 betonuotojų" lost its 6.
 *     Measured, not hypothetical: that exact asymmetry is what sent an
 *     employer to a form with the headcount silently blank.
 *
 * The engine already knows every occupation it supports, in every language it
 * supports — that is what `WORK_TYPE_RULES` is. So the multilingual case is not
 * another list to maintain: a number sitting immediately before the needle that
 * IDENTIFIED this need's occupation is that occupation's headcount, whatever
 * language the employer wrote it in. Adding an occupation or a language to the
 * taxonomy now improves counting for free, instead of requiring a matching edit
 * here that nobody remembers to make.
 *
 * It stays deliberately narrow. The derived pattern fires ONLY for the needle
 * that produced the recognised work type — not for every needle in the table —
 * so an unrelated noun that happens to be countable ("we have 3 warehouses")
 * cannot become a headcount unless the need is actually about that occupation.
 * And nothing here is asserted: `structureNeed` returns a SUGGESTION the
 * employer reviews, and the form only ever pre-fills a field the employer left
 * empty.
 */
/** A number directly followed by a word for PEOPLE. */
const PEOPLE_COUNT_RE =
  /\b(\d{1,4})\s*(?:x\s*)?(?:workers?|people|staff|persons?|men|crew(?!s)|welders?|drivers?|cleaners?|cooks?|pickers?|laborers?|labourers?|darbuotoj\w*|žmon\w*|zmon\w*|asmen\w*|darbinink\w*|работник\w*|человек|рабоч[а-яё]*(?![а-яё])(?!\s+(?:дн|день|час|смен|недел))|сотрудник\w*|люд\w*|pracownik\w*|pracownic\w*|robotnik\w*|os[oó]b\w*|mitarbeiter\w*|arbeiter\w*|leute|werknemers?|medewerkers?|arbeiders?|mensen|personen|hands\b|ludzi)/i;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_PEOPLE_COUNT_RE =
  /\b(\d{1,4})\s*(?:x\s*)?(?:workers?|people|staff|persons?|men|crew(?!s)|welders?|drivers?|cleaners?|cooks?|pickers?|laborers?|labourers?|darbuotoj\w*|žmon\w*|zmon\w*|asmen\w*|darbinink\w*|работник\w*|человек|рабоч[а-яё]*(?![а-яё])(?!\s+(?:дн|день|час|смен|недел))|сотрудник\w*|люд\w*|pracownik\w*|pracownic\w*|robotnik\w*|os[oó]b\w*|mitarbeiter\w*|arbeiter\w*|leute|werknemers?|medewerkers?|arbeiders?|mensen|personen|hands\b|ludzi|personer|medarbetare|arbetare|anst[äa]llda)/i;

/** Danish. No bare `men`: it is the Danish "but" ("vi er 5, men …"). */
const DA_PEOPLE_COUNT_RE =
  /\b(\d{1,4})\s*(?:x\s*)?(?:workers?|people|staff|persons?|welders?|drivers?|cleaners?|personer|medarbejdere?|arbejdere|ansatte|mennesker|h(?:æ|ae)nder|mand\b|m(?:æ|ae)nd\b|folk\b)/i;
const OWN_PEOPLE_COUNT_RE = { sv: SV_PEOPLE_COUNT_RE, da: DA_PEOPLE_COUNT_RE } as const;

/** Demand verbs. "ieškau/ieškome" (LT) and "ищу" (RU) were the missing
 *  halves of pairs whose other half was already here; DE/PL/NL the same
 *  verbs the value-statement reader already knows. */
const DEMAND_VERB_COUNT_RE =
  /(?:need|require|looking for|we are looking for|reikia|reikalinga|reikalingi|ieškome|ieskome|ieškau|ieskau|нужно|нужны|требуется|требуются|ищем|ищу|brauche|brauchen|ben[öo]tige|ben[öo]tigen|suchen|zoeken|potrzebuj[eę]|potrzebujemy|szukamy)\s+(?:about\s+|apie\s+|около\s+)?(\d{1,4})\b/i;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_DEMAND_VERB_COUNT_RE =
  /(?:need|require|looking for|we are looking for|reikia|reikalinga|reikalingi|ieškome|ieskome|ieškau|ieskau|нужно|нужны|требуется|требуются|ищем|ищу|brauche|brauchen|ben[öo]tige|ben[öo]tigen|suchen|zoeken|potrzebuj[eę]|potrzebujemy|szukamy|beh[öo]ver|s[öo]ker)\s+(?:about\s+|apie\s+|около\s+|cirka\s+|ungef[äa]r\s+)?(\d{1,4})\b/i;
const DA_DEMAND_VERB_COUNT_RE =
  /(?:need|looking for|mangler|s[øo]ger|beh[øo]ver|har brug for|skal bruge|leder efter|(?:ø|o)nsker|ans(?:æ|ae)tter)\s+(?:ca\.?\s+|cirka\s+|omkring\s+|mindst\s+)?(\d{1,4})\b/i;
const OWN_DEMAND_VERB_COUNT_RE = { sv: SV_DEMAND_VERB_COUNT_RE, da: DA_DEMAND_VERB_COUNT_RE } as const;

/**
 * Words that make the number before them a MEASURE, never a headcount:
 * time (years, months, weeks, days, hours), money and percent, in every
 * active locale. "Need 3 years experience", "Reikia 3 metų patirties",
 * "dvejiems metams suvirintojo", "15 eur/val.", "40 val. per savaitę",
 * "2500 eur bruto", "на 2 года", "für 6 Monate", "na 6 miesięcy", "voor 2
 * jaar". Tested on the lowercased AND the folded token. The bare token "men"
 * is NOT here: in English it counts people ("3 men"); the Lithuanian month
 * abbreviation is matched in its written form "mėn".
 */
const COUNT_UNIT_WORD_RE =
  /^(?:years?|yrs?|metų|metu|metai|metus|metams|met|m|months?|mėn\p{L}*|mėnes\p{L}*|menes\p{L}*|weeks?|savait\p{L}*|days?|dien\p{L}*|d|hours?|hrs?|h|val\p{L}*|eur\p{L}*|euro|€|nok|sek|dkk|pln|usd|zl|zł|лет|год\p{L}*|месяц\p{L}*|мес|недел\p{L}*|дн\p{L}*|день|час\p{L}*|евро|руб\p{L}*|jahre?n?|monate?n?|monat|wochen?|tage?n?|stunden?|std|lata?|rok\p{L}*|miesi\p{L}*|tygodn\p{L}*|dni|godzin\p{L}*|jaar|jaren|maand\p{L}*|weken|dagen|uur|uren|%|km)$/u;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_COUNT_UNIT_WORD_RE =
  /^(?:years?|yrs?|metų|metu|metai|metus|metams|met|m|months?|mėn\p{L}*|mėnes\p{L}*|menes\p{L}*|weeks?|savait\p{L}*|days?|dien\p{L}*|d|hours?|hrs?|h|val\p{L}*|eur\p{L}*|euro|€|nok|sek|dkk|pln|usd|zl|zł|лет|год\p{L}*|месяц\p{L}*|мес|недел\p{L}*|дн\p{L}*|день|час\p{L}*|евро|руб\p{L}*|jahre?n?|monate?n?|monat|wochen?|tage?n?|stunden?|std|lata?|rok\p{L}*|miesi\p{L}*|tygodn\p{L}*|dni|godzin\p{L}*|jaar|jaren|maand\p{L}*|weken|dagen|uur|uren|år|månad\p{L}*|manad\p{L}*|veck(?:a|or|ors|an)|dag|dagar|dagars|timm\p{L}*|tim|kr|kronor|%|km)$/u;
const DA_COUNT_UNIT_WORD_RE =
  /^(?:years?|months?|weeks?|days?|hours?|hrs?|h|t|d|m|eur|euro|€|nok|sek|dkk|pln|usd|kr|kroner|års?|måned\p{L}*|maaned\p{L}*|mdr|ugen?|ugers?|dag|dage|dages|time|timer|timers|km|kg|%|procent)$/u;
const OWN_COUNT_UNIT_WORD_RE = { sv: SV_COUNT_UNIT_WORD_RE, da: DA_COUNT_UNIT_WORD_RE } as const;

/** "5 рабочих дней", "5 working days", "5 darbo dienų" — a duration whose
 *  first word is not itself a unit. Read on what directly follows a number. */
export const WORKING_TIME_AHEAD_RE =
  /^\s*(?:рабоч[а-яё]*\s+(?:дн|день|час|смен|недел)|working\s+(?:days?|hours?|weeks?)|business\s+days?|darbo\s+(?:dien|val|savait)|robocz\p{L}*\s+(?:dni|godzin)|werkdag|arbeitstag)/iu;

/** Is this one token a unit of time, money or percent (see COUNT_UNIT_WORD_RE)? */
export function isCountUnitWord(token: string | null | undefined, language: GatedLanguage | null = null): boolean {
  if (!token) return false;
  const lower = token.toLowerCase();
  // `language` — the gated language of the SENTENCE the token came from; the
  // Swedish and Danish units ("år", "tim", "kr", "dag") are other languages' words.
  const re = forLanguage(language, COUNT_UNIT_WORD_RE, OWN_COUNT_UNIT_WORD_RE);
  return re.test(lower) || re.test(foldText(lower));
}

/** The first word of `rest` ("" when none) — what directly follows a number. */
function firstWordOf(rest: string): string {
  return rest.match(/^\s*(?:\+\s*)?([^\s\d.,;:!?()/]+)/u)?.[1] ?? "";
}

/**
 * TEAMS of a stated size — "3 brigadų po 4 žmones", "3 crews of 4 people",
 * "3 бригады по 4 человека", "3 Teams zu 4", "3 brygady po 4 osoby", "3
 * ploegen van 4". The need is 3 teams AND 3 × 4 = 12 workers: the total is
 * the headcount (`teamSize`), and the composition rides beside it
 * (`teamCount`, `perTeamSize`). Neither number alone is ever the headcount.
 */
export interface TeamComposition {
  readonly teams: number;
  readonly perTeam: number;
}

/** Why a team statement cannot be turned into a headcount without asking:
 *  a RANGE of teams ("3–4 brigados"), a range of people per team ("po 3–4"),
 *  or teams with no size at all ("reikia brigados", "2 crews"). */
export type TeamClarification =
  | "team_count_range"
  | "per_team_range"
  | "team_size_missing"
  | "team_count_missing";

export type TeamCompositionReading =
  | { readonly status: "known"; readonly teams: number; readonly perTeam: number; readonly total: number }
  | { readonly status: "unclear"; readonly clarification: TeamClarification; readonly teams: number | null };

// Team nouns, folded, all six locales. The foreman ("brigadininkas",
// "бригадир", "brygadzista") is a PERSON, not a team, and is excluded.
const TEAM_NOUN =
  "(?:brigad(?!inink)\\p{L}*|crews?|brigades?|gangs?|teams?|бригад(?!ир)\\p{L}*|звен\\p{L}*|команд\\p{L}*|kolonnen?|trupps?|brigaden?|brygad(?!zist)\\p{L}*|ekip\\p{L}*|ploeg(?:en)?)";
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_TEAM_NOUN =
  "(?:brigad(?!inink)\\p{L}*|crews?|brigades?|gangs?|teams?|бригад(?!ир)\\p{L}*|звен\\p{L}*|команд\\p{L}*|kolonnen?|trupps?|brigaden?|brygad(?!zist)\\p{L}*|ekip\\p{L}*|ploeg(?:en)?|arbetslag(?:et|en)?|lag(?:et|en)?)";
// The generic "team"/"команда" ("our team", "the command") only counts when a
// number and a size are both stated; a bare mention never asks for a size.
const STRICT_TEAM_NOUN =
  "(?:brigad(?!inink)\\p{L}*|crews?|brigades?|gangs?|бригад(?!ир)\\p{L}*|звен\\p{L}*|kolonnen?|trupps?|brigaden?|brygad(?!zist)\\p{L}*|ekip\\p{L}*|ploeg(?:en)?)";
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_STRICT_TEAM_NOUN =
  "(?:brigad(?!inink)\\p{L}*|crews?|brigades?|gangs?|бригад(?!ир)\\p{L}*|звен\\p{L}*|kolonnen?|trupps?|brigaden?|brygad(?!zist)\\p{L}*|ekip\\p{L}*|ploeg(?:en)?|arbetslag(?:et|en)?)";
/** "po" (lt, pl), "of" (en), "по" (ru), "zu/mit/je/à" (de), "van" (nl) —
 *  and "a team OF n": "iš" (lt), "из" (ru), "aus" (de), "z" (pl), "uit" (nl). */
const PER_TEAM_WORD = "(?:po|of|по|zu|mit|je|a|van|is|из|aus|z|uit)";
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_PER_TEAM_WORD = "(?:po|of|по|zu|mit|je|a|van|is|из|aus|z|uit|med|om(?!\\s+\\d{1,3}\\s*(?:uur|u(?![\\p{L}])|[:.]\\d)))";
/** Danish teams: "3 hold på 4", "2 sjak med 5 mand", "3 teams á 4". A bare
 *  "hold" is also "keep" / "hold", so only a stated number makes it a team. */
const DA_TEAM_NOUN = "(?:crews?|teams?|teamet|(?:arbejds)?hold(?:et|ene)?|sjak(?:ket|kene)?)";
const DA_STRICT_TEAM_NOUN = "(?:crews?|arbejdshold(?:et|ene)?|sjak(?:ket|kene)?)";
const DA_PER_TEAM_WORD = "(?:pa|med|a|af|of)";
const EDGE = "(?:^|[^\\p{L}\\p{N}])";
const COUNT = "(\\d{1,3}|\\p{L}+)";
const RANGE = "(\\d{1,3})\\s*[-–—]\\s*(\\d{1,3})";

const TEAM_COUNT_RANGE_RE = new RegExp(`${EDGE}${RANGE}\\s+${TEAM_NOUN}`, "u");
const SV_TEAM_COUNT_RANGE_RE = new RegExp(`${EDGE}${RANGE}\\s+${SV_TEAM_NOUN}`, "u");
const OWN_TEAM_COUNT_RANGE_RE = {
  sv: SV_TEAM_COUNT_RANGE_RE,
  da: new RegExp(`${EDGE}${RANGE}\\s+${DA_TEAM_NOUN}`, "u"),
} as const;
const PER_TEAM_RANGE_RE = new RegExp(`${TEAM_NOUN}\\s+${PER_TEAM_WORD}\\s+${RANGE}`, "u");
const SV_PER_TEAM_RANGE_RE = new RegExp(`${SV_TEAM_NOUN}\\s+${SV_PER_TEAM_WORD}\\s+${RANGE}`, "u");
const OWN_PER_TEAM_RANGE_RE = {
  sv: SV_PER_TEAM_RANGE_RE,
  da: new RegExp(`${DA_TEAM_NOUN}\\s+${DA_PER_TEAM_WORD}\\s+${RANGE}`, "u"),
} as const;
const KNOWN_RE = new RegExp(
  `${EDGE}(?:${COUNT}\\s+)?(${TEAM_NOUN})\\s+${PER_TEAM_WORD}\\s+(\\d{1,3})(?!\\d|\\s*[-–—]\\s*\\d)`,
  "u",
);
const SV_KNOWN_RE = new RegExp(
  `${EDGE}(?:${COUNT}\\s+)?(${SV_TEAM_NOUN})\\s+${SV_PER_TEAM_WORD}\\s+(\\d{1,3})(?!\\d|\\s*[-–—]\\s*\\d)`,
  "u",
);
const OWN_KNOWN_RE = {
  sv: SV_KNOWN_RE,
  da: new RegExp(
    `${EDGE}(?:${COUNT}\\s+)?(${DA_TEAM_NOUN})\\s+${DA_PER_TEAM_WORD}\\s+(\\d{1,3})(?!\\d|\\s*[-–—]\\s*\\d)`,
    "u",
  ),
} as const;
/** A team noun in the SINGULAR — "brigada iš 4", "бригада из 4", "eine Kolonne
 *  aus 4": one team of that size even with no count word before it. */
const SINGULAR_TEAM_TOKEN = /^(?:brigada|brigados|crew|team|gang|brigade|бригада|бригаду|kolonne|trupp|brygada|brygady|brygade|ekipa|ekipy|ekipe|ploeg)$/u;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_SINGULAR_TEAM_TOKEN = /^(?:brigada|brigados|crew|team|gang|brigade|бригада|бригаду|kolonne|trupp|brygada|brygady|brygade|ekipa|ekipy|ekipe|ploeg|arbetslag|lag)$/u;
const OWN_SINGULAR_TEAM_TOKEN = {
  sv: SV_SINGULAR_TEAM_TOKEN,
  da: /^(?:crew|team|teamet|hold|holdet|arbejdshold|sjak|sjakket)$/u,
} as const;

const STRICT_TEAM_TOKEN = new RegExp(`^${STRICT_TEAM_NOUN}$`, "u");
const OWN_STRICT_TEAM_TOKEN = {
  sv: new RegExp(`^${SV_STRICT_TEAM_NOUN}$`, "u"),
  da: new RegExp(`^${DA_STRICT_TEAM_NOUN}$`, "u"),
} as const;
/** A verb that REQUESTS what follows it ("reikia brigados", "need a crew"). */
const TEAM_REQUEST_VERB =
  /^(?:reikia|reikalinga|reikalingos|reikalingi|ieskome|ieskau|need|needs|needed|hiring|seeking|require|нужна|нужны|нужен|нужно|требуется|требуются|ищем|ищу|suchen|brauchen|benotigen|szukamy|potrzebujemy|poszukujemy|zatrudnimy|zoeken|zoekt)$/u;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_TEAM_REQUEST_VERB =
  /^(?:reikia|reikalinga|reikalingos|reikalingi|ieskome|ieskau|need|needs|needed|hiring|seeking|require|нужна|нужны|нужен|нужно|требуется|требуются|ищем|ищу|suchen|brauchen|benotigen|szukamy|potrzebujemy|poszukujemy|zatrudnimy|zoeken|zoekt|behover|soker|anstaller)$/u;
const OWN_TEAM_REQUEST_VERB = {
  sv: SV_TEAM_REQUEST_VERB,
  da: /^(?:need|needs|hiring|mangler|soger|behover|ansaetter|onsker|bruge)$/u,
} as const;
/** …or one that follows the noun ("Kolonne gesucht", "ploeg gezocht"). */
const TEAM_REQUEST_AFTER =
  /^(?:gesucht|gezocht|wanted|needed|nodig|reikalinga|reikalingos|требуется|нужна|potrzebna|potrzebne|poszukiwana)$/u;
/** Danish "Sjak søges". */
const OWN_TEAM_REQUEST_AFTER = { sv: TEAM_REQUEST_AFTER, da: /^(?:soges|onskes|wanted|needed)$/u } as const;
/** A team noun after a possessive or determiner is CONTEXT, not a request:
 *  "to join our crew", "į mūsų brigadą", "в нашу бригаду", "in unsere
 *  Kolonne", "do naszej brygady", "in onze ploeg". */
const TEAM_CONTEXT_BEFORE =
  /^(?:our|my|your|their|the|this|musu|mano|jusu|savo|ju|sia|нашу|нашей|наша|наш|нашим|нашу|мою|свою|эту|unsere|unserem|unserer|unser|meine|ihre|die|der|den|nasza|naszej|naszą|moja|swojej|onze|ons|mijn|jullie|de|het)$/u;
// A team LEADER is one person, not a team: "brigados vadovo", "crew leader",
// "kierownika brygady", "руководитель бригады" never ask for a team size.
const LEADER_AFTER = /^(?:vadov\p{L}*|leader|lead|chief|manager|foreman|kierownik\p{L}*)$/u;
const LEADER_BEFORE = /^(?:kierownik\p{L}*|руководител\p{L}*|начальник\p{L}*|leader|lead|manager|vadov\p{L}*)$/u;

/** One team, said with an article or the numeral "one". */
const ONE_TEAM_WORD = /^(?:a|an|one|ein|eine|einen|een|jedna|jedne|jedno|одна|одну|одной|viena|vienos|vieną)$/u;
// sv twin — used only for a sentence `looksSwedish` reads as Swedish.
const SV_ONE_TEAM_WORD = /^(?:a|an|one|ein|eine|einen|een|jedna|jedne|jedno|одна|одну|одной|viena|vienos|vieną|ett)$/u;
const OWN_ONE_TEAM_WORD = { sv: SV_ONE_TEAM_WORD, da: /^(?:et|en|een|one|a|an)$/u } as const;

/**
 * A team REQUESTED without a size — "reikia brigados", "Need 2 crews", "Нужна
 * бригада", "Wir suchen eine Kolonne", "Szukamy brygady", "We zoeken een
 * ploeg". A team noun used as context ("join our crew") is not one, nor is
 * "5 crew" (five crew members — people, not teams).
 */
function requestedTeamWithoutSize(folded: string, language: GatedLanguage | null): { teams: number | null } | null {
  const tokens = folded.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    if (!forLanguage(language, STRICT_TEAM_TOKEN, OWN_STRICT_TEAM_TOKEN).test(tokens[i])) continue;
    const prev = tokens[i - 1];
    const prev2 = tokens[i - 2];
    const next = tokens[i + 1];
    if ((next && LEADER_AFTER.test(next)) || (prev && LEADER_BEFORE.test(prev))) continue;
    if (prev && TEAM_CONTEXT_BEFORE.test(prev)) continue;
    const count = countWord(prev, language);
    const requestVerb = forLanguage(language, TEAM_REQUEST_VERB, OWN_TEAM_REQUEST_VERB);
    if (tokens[i] === "crew" && count !== null && count > 1) continue;
    const requested =
      count !== null ||
      (prev !== undefined && requestVerb.test(prev)) ||
      (prev2 !== undefined && requestVerb.test(prev2) && count !== null) ||
      (next !== undefined && forLanguage(language, TEAM_REQUEST_AFTER, OWN_TEAM_REQUEST_AFTER).test(next));
    if (requested) return { teams: count };
  }
  return null;
}

/** Does the sentence state a count of PEOPLE ("Need 2 welders", "reikia 3
 *  darbuotojų")? Then that count is the headcount, whatever team it joins. */
function statesPeopleCount(text: string, language: GatedLanguage | null): boolean {
  const lower = text.toLowerCase();
  const wt = recognisedWorkType(lower, language);
  return detectPeopleCount(wt.hay, wt.needle, language) !== null;
}

/** A digit or a written number ("dvi", "trys", "three", "a") — null otherwise. */
function countWord(token: string | undefined, language: GatedLanguage | null): number | null {
  if (!token) return null;
  if (/^\d{1,3}$/.test(token)) return Number.parseInt(token, 10);
  if (forLanguage(language, ONE_TEAM_WORD, OWN_ONE_TEAM_WORD).test(token)) return 1;
  return parseWordNumber(token, language);
}

/** Teams stated in the sentence — known (teams × size) or needing a question. */
export function readTeamComposition(
  text: string | null | undefined,
  /** The sentence's gated language. Pass it when `text` is no longer the
   *  sentence as typed (lower-cased, joined): the language reads capitals. */
  language: GatedLanguage | null = gatedLanguage(text),
): TeamCompositionReading | null {
  const folded = foldText(text ?? "");
  if (!folded) return null;
  // Swedish team words ("lag", "arbetslag", "om", "med") count in a Swedish
  // sentence only: `lag` is an English noun and the Dutch "lagen" (layers), and
  // changed the headcount of "We need 5 welders, there is a lag of 2 weeks"
  // (review finding 5).
  if (forLanguage(language, TEAM_COUNT_RANGE_RE, OWN_TEAM_COUNT_RANGE_RE).test(folded)) {
    return { status: "unclear", clarification: "team_count_range", teams: null };
  }
  const knownRe = forLanguage(language, KNOWN_RE, OWN_KNOWN_RE);
  let known = folded.match(knownRe);
  if (!known) {
    // "2 hold på fire svejsere", "2 crews of four": a written size counts beside
    // a stated number of teams ("our team is one of the best" states neither).
    const written = digitizeWordNumbers(folded, language).match(knownRe);
    if (written && countWord(written[1], language) !== null && Number.parseInt(written[3], 10) > 1) known = written;
  }
  if (known) {
    const perTeam = Number.parseInt(known[3], 10);
    // No count word, but a SINGULAR team noun: "brigada iš 4" is one team.
    const teams =
      countWord(known[1], language) ??
      (forLanguage(language, SINGULAR_TEAM_TOKEN, OWN_SINGULAR_TEAM_TOKEN).test(known[2]) && !/^(?:reikalingos|reikalingi|нужны|требуются|potrzebne)$/u.test(known[1] ?? "")
        ? 1
        : null);
    if (teams !== null && teams >= 1 && teams <= 100 && perTeam >= 1 && perTeam <= 100) {
      return { status: "known", teams, perTeam, total: teams * perTeam };
    }
    // "brigadų po 4": the size is stated, how many teams is not — unless the
    // sentence counts the people itself, OUTSIDE the team phrase (the "4
    // žmones" of "po 4 žmones" is the size per team, not a headcount).
    const outside = `${folded.slice(0, known.index)} ${folded.slice((known.index ?? 0) + known[0].length)}`;
    if (perTeam >= 1 && perTeam <= 100 && teams === null && !statesPeopleCount(outside, language)) {
      return { status: "unclear", clarification: "team_count_missing", teams: null };
    }
  }
  const perRange = folded.match(forLanguage(language, PER_TEAM_RANGE_RE, OWN_PER_TEAM_RANGE_RE));
  if (perRange) {
    // "3 brigados po 3–4": the teams are known, the size per team is not.
    const before = folded.slice(0, perRange.index).trim().split(/[^\p{L}\p{N}]+/u).pop();
    return { status: "unclear", clarification: "per_team_range", teams: countWord(before, language) };
  }
  // A team requested with no size asks for the size — but an explicit count
  // of people ("Need 2 welders to join a crew") is the headcount already.
  const missing = requestedTeamWithoutSize(folded, language);
  if (missing && !statesPeopleCount(text ?? "", language)) {
    return { status: "unclear", clarification: "team_size_missing", teams: missing.teams };
  }
  return null;
}

/** The KNOWN composition only (teams × size), or null. */
export function detectTeamComposition(
  text: string | null | undefined,
  language: GatedLanguage | null = gatedLanguage(text),
): TeamComposition | null {
  const r = readTeamComposition(text, language);
  return r?.status === "known" ? { teams: r.teams, perTeam: r.perTeam } : null;
}

function adjacentOccupationCountRe(occupationNeedle: string): RegExp {
  // Immediately adjacent only (one optional space, one optional "x"), so the
  // number has to be counting THIS occupation rather than merely appearing
  // somewhere in the same sentence as it.
  // A whole-word needle ("^kok$") carries its own edges — see `hayHasNeedle`.
  const word = occupationNeedle.replace(/^\^|\$$/gu, "");
  return new RegExp(`\\b(\\d{1,4})\\s*(?:x\\s*)?${escapeForRegex(word)}`, "i");
}

function countFrom(m: RegExpMatchArray | null): number | null {
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n >= 1 && n <= 1000 ? n : null;
}

/** A number that provably counts PEOPLE: followed by a person word or by the
 *  recognised occupation's own noun ("2 mūrininkų", "3 darbuotojų"). */
function detectPeopleCount(rawHay: string, occupationNeedle: string | null, language: GatedLanguage | null): number | null {
  const hay = digitizeWordNumbers(rawHay, language);
  return (
    countFrom(hay.match(forLanguage(language, PEOPLE_COUNT_RE, OWN_PEOPLE_COUNT_RE))) ??
    (occupationNeedle ? countFrom(hay.match(adjacentOccupationCountRe(occupationNeedle))) : null)
  );
}

function detectTeamSize(rawHay: string, occupationNeedle: string | null, language: GatedLanguage | null): number | null {
  // "пять рабочих", "five workers", "penkių darbuotojų" — the same counts as
  // "5 рабочих": number words become digits first (owner P1 2026-11-22).
  const hay = digitizeWordNumbers(rawHay, language);
  // A number directly tied to people/workers, OR right after a "need" verb —
  // unless what follows it is a unit (years, months, hours, money): "Need 3
  // years experience" is not three people.
  const people = countFrom(hay.match(forLanguage(language, PEOPLE_COUNT_RE, OWN_PEOPLE_COUNT_RE)));
  if (people !== null) return people;
  const verb = hay.match(forLanguage(language, DEMAND_VERB_COUNT_RE, OWN_DEMAND_VERB_COUNT_RE));
  if (verb && verb.index !== undefined) {
    const rest = hay.slice(verb.index + verb[0].length);
    const next = firstWordOf(rest);
    const n = isCountUnitWord(next, language) || WORKING_TIME_AHEAD_RE.test(rest) ? null : countFrom(verb);
    if (n !== null) return n;
  }
  return occupationNeedle ? countFrom(hay.match(adjacentOccupationCountRe(occupationNeedle))) : null;
}

const OWN_URGENT_RE = {
  sv: /\b(akut|omg[åa]ende|snarast|br[åa]dskande)/i,
  da: /\b(akut|omg[åa]ende|hurtigst muligt|straks|haster)/i,
} as const;
const OWN_THIS_WEEK_RE = {
  sv: /\b(den h[äa]r veckan|denna vecka|n[äa]sta vecka)/i,
  da: /\b(den her uge|denne uge|n(?:æ|ae)ste uge)/i,
} as const;
const OWN_FLEXIBLE_RE = {
  sv: /\b(n[äa]sta m[åa]nad|flexibel|flexibelt)/i,
  da: /\b(n(?:æ|ae)ste m(?:å|aa)ned|fleksibel|fleksibelt|n[åa]r som helst)/i,
} as const;
const OWN_ACCOMMODATION_RE = {
  sv: /(boende|bostad|\blogi\b)/i,
  da: /(bolig|indkvartering|overnatning|\blogi\b|husly)/i,
} as const;
const OWN_NO_ACCOMMODATION_RE = {
  // "inte gratis utan mot betalning": the housing is there, its price is denied.
  sv: /\b(?:utan|inget|ingen|inte)\s+(?:\S+\s+){0,2}(?:boende|bostad|logi\b)|(?:boende|bostad|\blogi)\S*\s+(?:\S+\s+){0,2}inte\b(?!\s+(?:bara|endast|gratis|fri|betala|av\b))/i,
  da: /\b(?:uden|ingen|ikke)\s+(?:\S+\s+){0,2}(?:bolig|indkvartering|overnatning|logi|husly)|(?:bolig|indkvartering|overnatning|logi|husly)\s+(?:\S+\s+){0,2}ikke\b(?!\s+(?:kun|bare|gratis|fri|betal|af\b|fra\b|tr(?:æ|ae)k|frat))/i,
} as const;

function detectStartPeriod(hay: string, language: GatedLanguage | null): StartPeriod | null {
  if (/\b(urgent|urgently|asap|immediately|right away|skub\w*|nedels\w*|срочн\w*|как можно скор)/i.test(hay))
    return "urgent";
  if (ownMatch(language, OWN_URGENT_RE, hay)) return "urgent";
  if (/\b(this week|within days|next week|šią savait|sia savait|kitą savait|kita savait|на этой недел|на следующей недел)/i.test(hay))
    return "this_week";
  if (ownMatch(language, OWN_THIS_WEEK_RE, hay)) return "this_week";
  if (/\b(next month|in a month|flexible|any time|anytime|lankst\w*|kitą mėn|kita men|через месяц|гибк\w*|со следующего месяца)/i.test(hay))
    return "flexible";
  if (ownMatch(language, OWN_FLEXIBLE_RE, hay)) return "flexible";
  return null;
}

/** Built on first use: this module is in every chat page's bundle. */
function once(build: () => RegExp): () => RegExp {
  let rx: RegExp | null = null;
  return () => (rx ??= build());
}
const HOUSING_DEDUCTED_RE = /deduct|withheld|išskaič|isskaic|atskait|nuskait|удерж|вычет|вычит/iu;
const OWN_HOUSING_DEDUCTED_RE = {
  sv: /(?<!\p{L})(?:dras|avdras|avdrag)(?!\p{L})/iu,
  da: /(?:fra)?tr(?:æ|ae)k(?:kes|ker|ke)?(?!\p{L})|modregn/iu,
} as const;
/** Said right after "and" or a comma it belongs to the housing: "paid by us and deducted from wages". */
const DEDUCTED_APPENDED_RE =
  /(?:\s(?:and|but|ir|bet|и|но|og|men|och)|,)\s+(?=(?:(?:then|later|is|it\s+is|v[ėe]liau|po\s+to|потом|затем|derefter|sedan|den|det)\s+)?(?:deduct|withheld|išskaič|isskaic|atskait|nuskait|удерж|вычит|(?:fra)?tr(?:æ|ae)kkes|modregn|dras(?!\p{L})|avdras))/giu;
const HOUSING_NOT_DEDUCTED_RE = once(() => new RegExp(
  String.raw`(?<!\p{L})(?:(?:not|isn['’]?t|never|without|no|не|inte|ikke)${NOT_ONLY_SOURCE}\s+(?:${DENIED_REACH_WORD_SOURCE}\s+)?(?:deduct|withheld|удерж|вычит|dras|avdras|(?:fra)?tr(?:æ|ae)kkes|modregn)|(?:dras|avdras)\s+inte|tr(?:æ|ae)kkes\s+ikke|ne(?:išskaič|isskaic|atskait|nuskait)|не\s*удерж|nothing\s+deduct)`,
  "giu",
));
/** Free, or somebody else than the worker pays. */
const HOUSING_FREE_RE =
  /nemokam|apmokam|бесплатн|(?<!\p{L})(?:free|gratis|fri(?:tt)?|kostnadsfri\p{L}*)(?!\p{L})|paid\s+(?:for\s+)?by\s+(?:us|(?:the\s+)?(?:employer|company|client))|(?:employer|company|client)[\s-]paid|оплачива\p{L}*|betala[rs]?\s+av\s+(?:oss|företaget|arbetsgivaren)|(?:betales|betalt)\s+af\s+(?:os|firmaet|virksomheden|arbejdsgiveren)/iu;
/** The worker pays, whichever word for "paid" is used: "darbuotojo apmokamas". */
const WORKER_PAYS = [
  String.raw`darbuotoj(?:o|ų|u)\s+(?:ap)?mokam\p{L}*`,
  String.raw`(?:apmok|susimok|apsimok|mok)(?:a|ės|ėtų)\s+(?:pats|patys|darbuotoj(?:as|ai))`,
  String.raw`darbuotoj(?:as|ai)\s+(?:pats\s+|patys\s+)?(?:apmok|susimok|apsimok|mok)(?:a|ės|ėtų)`,
  String.raw`darbuotoj(?:o|ų|u)\s+(?:l[ėe][šs]omis|s[ąa]skaita)`,
  String.raw`paid\s+(?:for\s+)?by\s+(?:the\s+)?(?:workers?|employees?|you)`,
  String.raw`(?:workers?|employees?|you)\s+(?:must\s+|will\s+)?pays?`,
  String.raw`at\s+(?:the\s+)?(?:workers?|employees?)['’]?s?\s+(?:own\s+)?(?:cost|expense)`,
  String.raw`(?:работник(?:ом|ами|и)?|сотрудник(?:ом|ами|и)?)\s+оплачива\p{L}*`,
  String.raw`оплачива\p{L}*\s+(?:сам(?:им|ими|и)?\s+)?(?:работник(?:ом|ами|и)?|сотрудник(?:ом|ами|и)?)`,
  String.raw`за\s+сч[её]т\s+(?:работник|сотрудник)(?:а|ов)`,
  String.raw`betala[rs]?\s+av\s+(?:dig|arbetar(?:en|na)|den\s+anställde|de\s+anställda)`,
  String.raw`betal(?:es|t)\s+af\s+(?:dig|den\s+ansatte|de\s+ansatte|medarbejder(?:en|ne))`,
  String.raw`(?:den\s+anställde|de\s+anställda|arbetar(?:en|na)|den\s+ansatte|de\s+ansatte|medarbejder(?:en|ne))\s+betala?e?r`,
].join("|");
const WORKER_PAYS_RE = once(() => new RegExp(`(?<!\\p{L})(?:${WORKER_PAYS})(?!\\p{L})`, "iu"));
/** "housing, paid by the worker": said on its own it belongs to what precedes it. */
const WORKER_PAYS_APPENDED_RE = once(() => new RegExp(`(?:,|\\s(?:and|but|ir|bet|и|но|og|men|och)\\s)\\s*(?=(?:the\\s+)?(?:${WORKER_PAYS})\\s*(?:$|,))`, "giu"));
/** Somebody pays a part: no single term says that, so the person picks it. "100% free" is the
 *  whole, "not 100%" and "up to 100%" are not. "Half a year" is how long, "half board" is meals. */
const HOUSING_PARTLY_RE =
  /(?<![\d.,])(?:(?!100(?:[.,]0+)?\s?[%p])\d+(?:[.,]\d+)?|(?<=(?:(?<!\p{L})(?:not|isn['’]?t|up\s+to|ne|n[ėe]ra|iki|не|до|inte|upp\s+till|ikke|op\s+til)\s+|\d\s?[-–]\s?))100(?:[.,]0+)?)\s?(?:%|percent|proc)|(?<!\p{L})(?:half|partly|partially|partial|part\s+of(?=\s+(?:the\s+|your\s+|its\s+)?(?:accommodation|housing|lodging|costs?|rent|price|expenses?|it)(?!\p{L}))|i[šs]\s+dalies|dalin\p{L}*|dal[įi]|pus(?:[ęe]|iau)|частичн\p{L}*|половин\p{L}*|del(?:vis|vist)|halvdel\p{L}*|hälften|halva)(?!\p{L})(?![\s-]+(?:board|(?:(?:an?|the|of|af|av)\s+){0,2}(?:years?|months?|weeks?|days?|met(?:ų|us|u)|m[ėe]nes\p{L}*|savait\p{L}*|dien\p{L}*|год\p{L}*|месяц\p{L}*|недел\p{L}*|дн\p{L}|срок\p{L}*|år(?:et)?|månad\p{L}*|måned\p{L}*|veckan?|ugen?|dagen?))(?![\p{L}'’]))/iu;
/** "not free", "not paid by the employer", "neapmokamas": the free reading is denied. */
/** After a list that names the housing: "housing and meals paid by the worker". */
const WORKER_PAYS_LIST_RE = once(() => new RegExp(`(?<!\\p{L})(?:${WORKER_PAYS})\\s*$`, "iu"));
const HOUSING_NOT_FREE_RE = once(() => new RegExp(
  String.raw`(?<!\p{L})(?:(?:not|isn['’]?t|never|ne|n[ėe]ra|не|inte|ikke)${NOT_ONLY_SOURCE}\s+(?:${DENIED_REACH_WORD_SOURCE}\s+){0,2}(?:nemokam|apmokam|бесплатн|оплачива|paid\s+(?:for\s+)?by|(?:employer|company|client)[\s-]paid|(?:free|gratis|fri(?:tt)?)(?!\p{L})|a[vf]\s+(?:oss|os|företaget|arbetsgivaren|firmaet|virksomheden|arbejdsgiveren))|nemoka\s+(?:darbdav|įmon)|neapmok|(?:darbdav|įmon)\p{L}*\s+nemoka(?!\p{L}))`,
  "iu",
));
/** "not paid by the worker": then the employer does. */
const WORKER_DENIED_RE =
  /(?<!\p{L})(?:not\s+paid\s+(?:for\s+)?by\s+(?:the\s+)?(?:workers?|employees?|you)|ne\s+darbuotoj(?:o|ų)\s+apmokam|не\s+(?:за\s+сч[её]т\s+)?(?:работник|сотрудник)|inte\s+av\s+(?:dig|arbetar|den\s+anställde|de\s+anställda)|ikke\s+af\s+(?:dig|den\s+ansatte|de\s+ansatte|medarbejder))/iu;
/** Beside the housing word itself: "paid accommodation", "mokamas būstas". */
const HOUSING_PAID_RE = /(?<!\p{L})(?:(?:un)?paid|mokam(?:as|a|ą|o|i|u|ų|am)|платн\p{L}*)(?!\p{L})/iu;
/** After a list that names the housing: "housing and meals at own cost". */
const HOUSING_CHARGED_RE =
  /(?<!\p{L})(?:for\s+a\s+(?:fee|charge)|at\s+(?:\p{L}+\s+)?own\s+(?:cost|expense)|u[žz]\s+mokest\p{L}*|savo\s+(?:l[ėe][šs]omis|s[ąa]skaita)|за\s+плату|за\s+свой\s+сч[её]т)(?!\p{L})/iu;
const OWN_HOUSING_CHARGED_RE = {
  sv: /mot\s+(?:betalning|hyra|avgift)|egen\s+bekostnad|egen\s+räkning/iu,
  da: /mod\s+(?:betaling|leje|husleje|gebyr)|egenbetaling|egen\s+regning|betal(?:es|t)\s+af\s+(?:dig|den\s+ansatte|medarbejder\p{L}*|svejser\p{L}*)/iu,
} as const;
/** "housing, rent 300 EUR", "bolig, husleje 2500 kr". */
const HOUSING_RENT_RE = /(?<!\p{L})(?:rent|nuom(?:a|os)|kaina|аренда|hyran?|huslejen?|leje)(?!\p{L})[^\d.;!?]{0,15}\d/iu;
const HOUSING_WORD_RE = /accommodation|housing|lodging|apgyvendin|b[ūu]st|жиль|прожив|общежит/iu;

/** Who pays for the housing the need offers: read in the sentence that names
 *  it, a bare "paid" only in the housing clause ("paid weekly, housing"). */
function housingTerms(hay: string, language: GatedLanguage | null): AccommodationOffer | "partly" | null {
  const names = (part: string) => HOUSING_WORD_RE.test(part) || ownMatch(language, OWN_ACCOMMODATION_RE, part);
  for (const sentence of hay.split(/[;!?\n]|\.(?!\d)/u).filter(names)) {
    const clauses = sentence.replace(DEDUCTED_APPENDED_RE, " ").replace(WORKER_PAYS_APPENDED_RE(), " ").split(",").filter(names);
    // "free transport and paid accommodation": only the part that names the housing.
    const own = clauses.flatMap((c) => c.split(/\s(?:and|or|plus|but|while|whereas|ir|bei|bet|tačiau|o|og|men|mens|och|samt|medan|и|но|а|including|incl\.?|inkl\.?|inklusive|įskaitant|включая|(?:with|su|med|с)(?=\s+(?:free|gratis|fri|nemokam|бесплатн)))\s/u)).filter(names);
    // A denied deduction is taken out, so it never cancels another one of the sentence.
    const isDeducted = (c: string) => {
      const said = c.replace(HOUSING_NOT_DEDUCTED_RE(), " ");
      return HOUSING_DEDUCTED_RE.test(said) || ownMatch(language, OWN_HOUSING_DEDUCTED_RE, said);
    };
    if (own.some(isDeducted)) return "provided_deducted";
    if (own.some((c) => HOUSING_PARTLY_RE.test(c))) return "partly";
    if (own.some((c) => WORKER_DENIED_RE.test(c))) return "provided_free";
    const notFree = own.some((c) => HOUSING_NOT_FREE_RE().test(c) || WORKER_PAYS_RE().test(c));
    if (!notFree && own.some((c) => HOUSING_FREE_RE.test(c))) return "provided_free";
    if (isDeducted(sentence)) return "provided_deducted";
    if (notFree || own.some((c) => HOUSING_PAID_RE.test(c)) || clauses.some((c) => HOUSING_CHARGED_RE.test(c) || WORKER_PAYS_LIST_RE().test(c) || ownMatch(language, OWN_HOUSING_CHARGED_RE, c)) || HOUSING_RENT_RE.test(sentence) || /accommodation.{0,12}paid(?!\s+(?:weekly|monthly|hourly|by|for))/iu.test(sentence)) return "provided_paid";
  }
  return null;
}

/** The housing itself is denied; "no experience needed, housing provided" is not. */
const NO_HOUSING_RE = once(() => new RegExp(
  [
    String.raw`(?<!\p{L})(?:no|without)\s+(?:[^\s,.;]+\s+){0,2}(?:accommodation|housing|lodging)`,
    String.raw`(?:accommodation|housing|lodging)\s*[:–-]?\s*(?:is\s+|are\s+)?(?:no(?!\p{L})(?!\s+(?:charge|cost|fee|deduct|rent))|not\s+(?:provided|included|offered|available)(?!\s+(?:for\s+)?free))`,
    String.raw`(?:do\s+not|don['’]?t|cannot|can['’]?t)\s+(?:provide|offer|include)\s+(?:[^\s,.;]+\s+)?(?:accommodation|housing|lodging)`,
    String.raw`(?<!\p{L})be\s+(?:[^\s,.;]+\s+)?(?:apgyvendin|b[ūu]sto)`,
    String.raw`(?:apgyvendinim|b[ūu]st)\p{L}*\s+(?:n[ėe]ra(?!\s+(?:nemokam|apmokam|mokam))|nesuteik|neteik|nesi[ūu]l|ne[įi]skai[čc]iuot|neduod)`,
    String.raw`(?:nesuteik|neteik|nesi[ūu]lo|neduoda)\p{L}*\s+(?:[^\s,.;]+\s+)?(?:apgyvendin|b[ūu]st)`,
    String.raw`без\s+(?:[^\s,.;]+\s+)?(?:жиль|прожив|общежит)`,
    String.raw`(?:жиль|прожив|общежит)\p{L}*\s+(?:нет(?!\p{L})|не\s+предостав)`,
    String.raw`не\s+предоставл\p{L}*\s+(?:жиль|прожив|общежит)`,
  ].join("|"),
  "iu",
));

function detectAccommodation(hay: string, language: GatedLanguage | null): AccommodationOffer | null {
  const hasAcc =
    /(accommodation|housing|lodging|apgyvendin\w*|būst\w*|bust\w*|жиль|прожив\w*|общежит)/i.test(hay) ||
    ownMatch(language, OWN_ACCOMMODATION_RE, hay);
  if (!hasAcc) return null;
  if (NO_HOUSING_RE().test(hay)) return "not_provided";
  if (ownMatch(language, OWN_NO_ACCOMMODATION_RE, hay)) return "not_provided";
  const terms = housingTerms(hay, language);
  if (terms === "partly") return null;
  if (terms) return terms;
  // Plain "with accommodation" / "housing provided" → treated as provided (free).
  return "provided_free";
}

const normNeedText = (s: string | null | undefined) => (s ?? "").toLowerCase();

/** Role + description + notes, lowercased — the hay the work type and the
 *  counts are read from. */
/** The need's gated language, read from the fields AS TYPED. */
function needLanguage(input: NeedStructureInput): GatedLanguage | null {
  return gatedLanguage(`${input.role ?? ""} ${input.description ?? ""} ${input.notes ?? ""}`);
}

function needRoleHay(input: NeedStructureInput): string {
  return `${normNeedText(input.role)} ${normNeedText(input.description)} ${normNeedText(input.notes)}`.trim();
}

/** The recognised work type and the needle that identified it. The service
 *  noun is masked first: "buhalterijos paslaugos" must not read as a care
 *  assistant because "paslaug" contains the needle "slaug". */
function recognisedWorkType(roleHay: string, language: GatedLanguage | null): {
  workType: string | null;
  needle: string | null;
  /** The hay the needle was found in — the counter must read the same one. */
  hay: string;
} {
  // Lowercased first (the needles carry their diacritic spellings), then
  // FOLDED: "Schweißer" only meets the needle "schweisser" once ß is ss.
  const rules = workTypeRulesFor(language);
  const wtHit = firstMatchWithNeedle(rules, maskServiceNoun(roleHay));
  if (wtHit && KNOWN_SLUGS.has(wtHit.rule.slug)) {
    return { workType: wtHit.rule.slug, needle: wtHit.needle, hay: roleHay };
  }
  const foldedHay = foldText(roleHay);
  const foldedHit = firstMatchWithNeedle(rules, maskServiceNoun(foldedHay));
  if (foldedHit && KNOWN_SLUGS.has(foldedHit.rule.slug)) {
    return { workType: foldedHit.rule.slug, needle: foldedHit.needle, hay: foldedHay };
  }
  return { workType: null, needle: null, hay: roleHay };
}

/**
 * How many PEOPLE the need provably counts — a number followed by a person
 * word or by the recognised occupation's noun ("2 mūrininkų", "reikia 3
 * darbuotojų", "4 welders"). Stricter than `teamSize`, which also accepts a
 * bare number after a demand verb ("reikia 3, ..."): a reader that turns the
 * count into a claim (the recognizer's "scope" field) needs the noun.
 */
export function countPeopleInNeed(input: NeedStructureInput): number | null {
  const roleHay = needRoleHay(input);
  const language = needLanguage(input);
  // "3 brigadų po 4 žmones" is 3 × 4 = 12 people — never 3 or 4. Teams the
  // sentence does not size leave the count unknown.
  const teams = readTeamComposition(roleHay, language);
  if (teams) return teams.status === "known" ? teams.total : null;
  const wt = recognisedWorkType(roleHay, language);
  return detectPeopleCount(wt.hay, wt.needle, language);
}

export function structureNeed(input: NeedStructureInput): NeedStructureSuggestion {
  const reasons: string[] = [];
  // Role + description + notes drive the work type; location is weighted first
  // for the country. Free text is read here ONLY to derive closed-set values —
  // none of it is ever returned.
  const roleHay = needRoleHay(input);
  const locHay = `${normNeedText(input.location)} ${roleHay}`.trim();

  // Swedish vocabulary applies to a Swedish need only — read from the text AS
  // TYPED, before it is lower-cased into the hay.
  const language = needLanguage(input);

  const { workType, needle: occupationNeedle, hay: workTypeHay } = recognisedWorkType(roleHay, language);
  if (workType) reasons.push(`work_type:${workType}`);

  const cc = firstMatch(COUNTRY_RULES, locHay);
  const country = cc && isIsoCountry(cc.code) ? cc.code : null;
  if (country) reasons.push(`country:${country}`);

  // Only the needle of a RECOGNISED work type is handed to the counter — an
  // unrecognised occupation must not silently lend its noun to a headcount.
  // Teams of a stated size ("3 brigadų po 4 žmones") are 3 teams AND 12
  // workers: the total is the team size, the composition rides beside it.
  // Teams with no size, or a range, leave the count null and ASK.
  const teams = readTeamComposition(roleHay, language);
  if (teams?.status === "known") reasons.push(`team_composition:${teams.teams}x${teams.perTeam}`);
  if (teams?.status === "unclear") reasons.push(`team_clarification:${teams.clarification}`);
  const teamSize = teams
    ? teams.status === "known"
      ? teams.total
      : null
    : detectTeamSize(workTypeHay, occupationNeedle, language);
  if (teamSize != null) reasons.push(`team_size:${teamSize}`);

  const startPeriod = detectStartPeriod(roleHay, language);
  if (startPeriod) reasons.push(`start_period:${startPeriod}`);

  const accommodation = detectAccommodation(roleHay, language);
  if (accommodation) reasons.push(`accommodation:${accommodation}`);

  // Confidence is driven by the two identity fields (work type + country).
  let confidence: NeedStructureSuggestion["confidence"];
  if (workType && country) confidence = "high";
  else if (workType || country) confidence = "medium";
  else confidence = "low";

  // Never guess boldly: if we couldn't even identify the work type, or nothing
  // confident matched, flag it for human review.
  const needsReview = workType === null || confidence === "low" || teams?.status === "unclear";

  return {
    workType,
    country,
    teamSize,
    // Optional keys are only PRESENT when teams were stated, so every
    // existing reader (and every exact-shape assertion) sees the same object.
    ...(teams?.status === "known" ? { teamCount: teams.teams, perTeamSize: teams.perTeam } : {}),
    ...(teams?.status === "unclear"
      ? { teamCount: teams.teams, perTeamSize: null, teamClarification: teams.clarification }
      : {}),
    startPeriod,
    accommodation,
    confidence,
    reasons,
    needsReview,
  };
}
