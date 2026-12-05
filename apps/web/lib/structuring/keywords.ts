/**
 * Keyword dictionaries for the rule-based structuring parser. This is NOT AI
 * extraction — it is honest pattern matching. Every suggestion produced by the
 * parsers in this folder must be confirmed by the user before it becomes a
 * persisted fact (PLATFORM_DOCTRINE §7 — no fake AI claim).
 *
 * Slugs match the taxonomy in `messages/{locale}/skill-names.json` and
 * `messages/{locale}/professions.json` so the UI can render localized names
 * without duplicating copy.
 *
 * Sector awareness: every skill-hint row carries an explicit `sector`
 * (see ./sectors). Construction is one sector among many — NOT the default.
 *
 * Universal promotion (2026-07-04, owner mandate): the first-class catalogue
 * used to be construction-only — every SKILL_HINTS_LT slug was a construction
 * trade, so ONLY construction text could ever produce a catalogue skill
 * suggestion; all other professions were fenced into label-only paths. The
 * rows below now cover the whole labour market with first-class slugs
 * (transport/logistics, manufacturing, cleaning, office, IT, sales,
 * hospitality, agriculture, care, education, events), mirrored in
 * skill-names.json (all 11 locales) and the catalogue seed migration
 * 20260704120000. Construction rows are unchanged — one family among many.
 */

import type { SectorKey } from "./sectors";

export interface SkillHintRow {
  readonly slug: string;
  /** The labour-market sector this SKILL belongs to. Explicit on every row —
   *  there is no construction default. Cross-sector transferable abilities
   *  (team coordination, scheduling, QC) are tagged "other". */
  readonly sector: SectorKey;
  readonly needles: string[];
}

const asSector = (
  sector: SectorKey,
  rows: { slug: string; needles: string[] }[],
): SkillHintRow[] => rows.map((r) => ({ ...r, sector }));

/** Lowercase substrings that map a free-text mention to a canonical skill slug.
 *
 *  RU (2026-06-12): Russian needles live in the SAME rows — the matcher
 *  lowercases the haystack and does substring containment, so Cyrillic
 *  needles ride the existing mechanism (one detection path, same canonical
 *  slugs — no parallel RU table, mirroring how EN needles were added). RU
 *  needles use stems of the inflected forms a worker actually writes
 *  («укладывал плитку», «штукатурил») and avoid stems that collide with
 *  unrelated common words (e.g. «кран» also means a water tap — the crane
 *  needle is «крановщик»). */
export const SKILL_HINTS_LT: SkillHintRow[] = [
  // ── Construction trades (the original catalogue — unchanged needles) ─────
  ...asSector("construction", [
    // "klijav" (gluing) removed — too generic; it false-matched wallpapering /
    // general gluing as tiling. Tiling stays anchored on the unambiguous stems.
    { slug: "tiling", needles: ["plytel", "плитк", "плиточ"] },
    { slug: "drywall", needles: ["gipso", "gipskart", "гипсокартон", "гкл"] },
    // Review 2026-07-04 (PR3D): the bare stem "lub" is one of the most
    // frequent POLISH words ("lub" = or, "lubię" = I like) and sits inside
    // ET "juhiluba" — anchored LT forms only (same fix class as "mūr").
    // "lubos" (nom. pl.) is safe in every covered language; "lubas" is NOT
    // (ET "lubas" = promised), so accusative rides multiword anchors.
    {
      slug: "ceiling-systems",
      needles: [
        "lubos",
        "gipso lub",
        "kabinamos lub",
        "lubų montav",
        "lubu montav",
        "montavau lubas",
        "įtempiam",
        "itempiam",
        "потолок",
        "потолк",
      ],
    },
    { slug: "partition-walls", needles: ["pertvar", "перегородк"] },
    { slug: "plastering", needles: ["tinkav", "tinkov", "штукатур"] },
    // "glaisč" — the LT 1st-person past of glaistyti ("glaisčiau sienas",
    // the commonest way a worker writes it) palatalises the stem's t → č,
    // so the bare "glaist" stem never matched it exactly; it fell to the
    // fuzzy tier and, being undeclared, stayed a candidate instead of a
    // linked skill (production walk, issue #1689).
    {
      slug: "skim-coating",
      needles: ["glaist", "glaisč", "шпаклев", "шпаклёв", "шпатлев"],
    },
    {
      slug: "painting",
      needles: ["daž", "dazym", "красил", "покраск", "маляр", "окраш"],
    },
    // "grind" is the ambiguous floor noun (laying vs washing) — a cleaning-context
    // guard in skill-recognition drops it for washed-floor phrases. "laminat" /
    // "parket" are unambiguous flooring MATERIALS (LT laminatas/parketas, EN
    // laminate, via substring) so "klojau parketą" / "dėjau laminatą" recognise
    // deterministically, not via fuzzy.
    {
      slug: "flooring",
      needles: ["grind", "laminat", "parket", "ламинат", "паркет", "напольн"],
    },
    { slug: "floor-screeding", needles: ["išlygin", "isl ygin", "стяжк"] },
    { slug: "plumbing", needles: ["santechn", "сантехник"] },
    {
      slug: "electrical-install",
      // the electrical forms, never the bare stems "elektr" / "электр" — they
      // sat inside "elektroninis paštas" / "электронная почта" (e-mail) and
      // read every office worker's mail as electrical work (#1689, 2026-09-12)
      needles: ["elektros", "elektrik", "elektrin", "elektromontaz", "elektromontaž", "elektrotechn", "электрик", "электромонтаж", "электропровод", "электрощит", "электроустанов", "электрическ", "электросет"],
    },
    {
      slug: "carpentry",
      // the carpenter's own forms, never the bare stem "stali" — it sat
      // inside "in-STALI-acija" and read every electrical installation as
      // carpentry (#1689, measured 2026-09-12)
      needles: ["stalius", "staliaus", "staliui", "staliu", "staliai", "staliams", "staliais", "medien", "столярн", "плотник", "плотниц"],
    },
    {
      slug: "insulation",
      needles: ["šiltin", "siltin", "утепл", "теплоизоляц"],
    },
    { slug: "waterproofing", needles: ["hidroizoli", "гидроизоляц"] },
    // "mūr" used to be the bare folded stem "mur" — it substring-matched
    // NL "muren" (walls), DA "muren" (the wall) and EN "murmur…" once the
    // offline packs made those languages first-class (PR3C audit). The
    // explicit LT stems below cover every real masonry form (mūrijau,
    // mūryti, mūrininkas, mūro siena) without the cross-language bleed.
    // …and RU "кладк" ⊂ "проКЛАДКа" (cable/pipe laying) plus "mūro" folds to
    // "muro" ⊂ FI "muroja" (cereal) — anchored forms only (review PR3D).
    {
      slug: "bricklaying",
      needles: [
        "mūrij",
        "mūryt",
        "mūrinink",
        "mūro darb",
        "mūro sien",
        "кладка стен",
        "кладку стен",
        "кладкой стен",
        "клал стен",
        "клали стен",
        "кирпич",
      ],
    },
    {
      slug: "concrete-pouring",
      needles: [
        "bet liej",
        "betonav",
        "бетонир",
        "заливал бетон",
        "заливка бетон",
      ],
    },
    { slug: "rebar-cutting", needles: ["armatūr", "armatur", "арматур"] },
    {
      slug: "welding-blueprint",
      needles: ["suvirin", "сварк", "сварщик", "сваривал"],
    },
    {
      slug: "scaffolding",
      needles: ["pastol", "подмост", "строительные леса", "строительных лесов"],
    },
    { slug: "demolition", needles: ["griovi", "ardym", "демонтаж", "снос "] },
    // Universal correction: "valym"/"уборк" used to live HERE on site-cleaning,
    // which routed EVERY generic cleaning sentence into a construction skill.
    // Generic cleaning now maps to cleaning-services (cleaning_facility below);
    // site-cleaning only fires on explicit construction-site wording.
    {
      slug: "site-cleaning",
      needles: [
        "statybviet valym",
        "statybvietes valym",
        "valiau statybviet",
        "уборка стройплощад",
        "уборка объекта",
        "site cleaning",
      ],
    },
    {
      slug: "site-management",
      needles: ["statyb vadov", "objekt vadov", "прораб"],
    },
    // v1 construction work recognition — additional real-journal phrases,
    // mapped to existing skill-names.json slugs (no new taxonomy).
    // Review 2026-07-04 (PR3D): "kasė" folds to bare "kase" ⊂ LV "kasē/kases"
    // (cash register) and "iškas" ⊂ FI "tiskasin" (washed dishes) — replaced
    // with fuller LT inflections that cannot sit inside those words.
    {
      slug: "earthworks",
      needles: [
        "kasiau",
        "kasim",
        "kasėme",
        "iškasiau",
        "iškasė",
        "iškasti",
        "smėl",
        "smel",
        "копал",
        "котлован",
        "транше",
        "землян",
      ],
    },
    { slug: "wallpapering", needles: ["tapet", "обои", "обоев", "поклейк"] },
    // Review 2026-07-04 (PR3D): bare "sij" ⊂ ET "nõudepesija" / LV "taisīju",
    // bare "apkal" ⊂ LV "apkalpoju" (I served) — verb/noun-anchored forms only.
    {
      slug: "timber-framing",
      needles: [
        "karkas",
        "sijų montav",
        "siju montav",
        "montavau sij",
        "dėjau sij",
        "dejau sij",
        "medinės sij",
        "medines sij",
        "gegn",
        "apkaliau",
        "apkalim",
        "каркас",
        "стропил",
      ],
    },
    { slug: "formwork", needles: ["klojin", "опалубк"] },
    { slug: "concrete-pouring", needles: ["sąram", "saram"] },
    {
      slug: "blueprint-reading",
      needles: [
        "brėžin",
        "brezin",
        "pagal projekt",
        "projekto skaitym",
        "чертеж",
        "чертёж",
        "по проекту",
      ],
    },
    {
      slug: "general-labour",
      needles: ["darbo paruoš", "darbo pasiruoš", "подсобн", "разнорабоч"],
    },
    // systemic-ux-skills-v1 — coverage gaps the recognition audit found.
    // These slugs already exist in skill-names.json but had NO needle, so a
    // worker who wrote them in the journal got nothing recognised. Needles use
    // diacritic + diacritic-free stems (the matcher folds both) and avoid
    // collisions (e.g. "šildym" heating ≠ "šiltin" insulation).
    {
      slug: "drainage",
      needles: [
        "nuotek",
        "nuotekų",
        "kanalizac",
        "lietaus vanden",
        "канализац",
        "ливнев",
        "дренаж",
      ],
    },
    {
      slug: "pipefitting",
      needles: [
        "vamzd",
        "vamzdyn",
        "трубопровод",
        "трубоукладч",
        "монтаж труб",
      ],
    },
    {
      slug: "ventilation",
      needles: ["vėdin", "vedin", "ventiliac", "вентиляц", "вентиляцион"],
    },
    {
      slug: "hvac-install",
      needles: [
        "šildymo ir vėdinim",
        "klimat",
        "kondicion",
        "климат",
        "кондицион",
      ],
    },
    {
      slug: "heating-install",
      needles: ["šildym", "sildym", "šildymo sistem", "отоплен", "отопительн"],
    },
    {
      slug: "roofing",
      needles: [
        "stog",
        "dengė stog",
        "dengėm stog",
        "perdeng stog",
        "крыш",
        "кровл",
        "кровел",
      ],
    },
    {
      slug: "sanitary-install",
      needles: [
        "santechnik prietais",
        "santechnik įreng",
        "santechnikos prietais",
        "сантехприбор",
        "санприбор",
      ],
    },
    // Furniture assembly is the carpentry-adjacent case the owner named:
    // "Montavau baldus" must resolve to furniture-fitting (assembly/carpentry),
    // never to a wall/масонry trade. Verb+noun anchored.
    {
      slug: "furniture-fitting",
      needles: [
        "bald montav",
        "montav bald",
        "montavau bald",
        "baldu montav",
        "baldų montav",
        "baldu surinkim",
        "surinkau bald",
        "surinkome bald",
        "сборка мебел",
        "собирал мебел",
        "furniture assembl",
        "assembled furniture",
      ],
    },
  ]),
  // ── Cross-sector transferable abilities (not construction-specific) ──────
  ...asSector("other", [
    {
      slug: "team-coordination",
      // NARROWED 2026-08-27. The bare stem "komand" matched every form of the
      // word, so "universiteto KOMANDINIS projektas" — a student saying they
      // took part in a team project — was recognised as team COORDINATION,
      // i.e. a leadership claim they never made. Proven in a browser E2E:
      // the student case produced `team-coordination` and not `teamwork`.
      //
      // This role is about LEADING a team (its own siblings are `vadovav`
      // and `brigad`), so it now needs a leading verb or an explicit
      // coordination phrase. Plain participation belongs to `teamwork`, and
      // over-claiming it is exactly the fabricated-skill failure doctrine §7
      // forbids.
      needles: [
        "koordinavau komand",
        "vadovavau komand",
        "komandos koordinav",
        "brigad",
        "vadovav",
        "бригад",
        "координировал команд",
      ],
    },
    { slug: "quality-control", needles: ["kokyb", "качеств"] },
    {
      slug: "work-scheduling",
      needles: [
        "grafik",
        "derin grafik",
        "tvarkarašt",
        "darbų eiliškum",
        "график",
        "расписан",
        "планир график",
      ],
    },
  ]),
  // ── Transport & logistics ─────────────────────────────────────────────────
  ...asSector("transport_logistics", [
    {
      slug: "driving",
      needles: [
        "vairav",
        "vairuoj",
        "vairuotoj",
        "водител",
        "за рулем",
        "за рулём",
        "driver",
        "driving",
      ],
    },
    {
      slug: "delivery-driving",
      needles: [
        "pristatym",
        "kurjer",
        "pristaciau siunt",
        "siuntu pristat",
        "courier",
        "delivery",
        "доставк",
        "курьер",
        "развозил",
      ],
    },
    {
      slug: "cargo-transport",
      needles: [
        "veziau krovin",
        "vežiau krovin",
        "krovinio pervez",
        "kroviniu pervez",
        "krovinių pervez",
        "перевозил груз",
        "вез груз",
        "возил груз",
        "cargo",
      ],
    },
    {
      slug: "forklift-operation",
      needles: ["krautuv", "autokrautuv", "forklift", "погрузчик", "штабел"],
    },
    {
      slug: "warehouse-operations",
      needles: [
        "sandėl",
        "sandel",
        "warehouse",
        "складск",
        "склад",
        "комплектовщик",
      ],
    },
    {
      slug: "order-picking",
      needles: [
        "rinkau uzsakym",
        "rinkau užsakym",
        "uzsakymu rink",
        "užsakymų rink",
        "surinkau uzsakym",
        "surinkau užsakym",
        "prekiu surink",
        "prekių surink",
        "uzsakymu komplekt",
        "užsakymų komplekt",
        "komplektav",
        "order pick",
        "pakavau ir etiket",
        "сборка заказ",
        "комплектац заказ",
      ],
    },
  ]),
  // ── Manufacturing & assembly ──────────────────────────────────────────────
  ...asSector("manufacturing", [
    {
      slug: "assembly-work",
      needles: [
        "surinkim",
        "surinkinėj",
        "surinkinej",
        "montavom detal",
        "detalių surink",
        "detaliu surink",
        "сборк",
        "assembly",
      ],
    },
    {
      slug: "production-line",
      needles: [
        "konvejer",
        "gamybos linij",
        "gamykl",
        "fabrik",
        "конвейер",
        "производствен",
        "цех",
        "завод",
        "production line",
        "factory",
      ],
    },
    {
      slug: "packaging",
      needles: [
        "pakav",
        "pakuoj",
        "упаков",
        "фасов",
        "packag",
        "packed",
        "etiketav",
      ],
    },
    {
      slug: "equipment-operation",
      needles: [
        "stakl",
        "станк",
        "станок",
        "mechanizm",
        "оборудован",
        "equipment operat",
      ],
    },
  ]),
  // ── Cleaning & facilities ─────────────────────────────────────────────────
  ...asSector("cleaning_facility", [
    // Generic cleaning is a first-class cleaning_facility skill — it used to
    // be swallowed by the construction site-cleaning slug (see above).
    // P1 recall repair 2026-07-19: unambiguous house-cleaning phrasings added
    // ("namų tvarkymas/valymas", "valiau namus", RU/EN equivalents). The bare
    // verb "tvarkiau" is deliberately NOT a needle — in LT it also means
    // "fixed/repaired", so "tvarkiau namus"/"tvarkiau butą" surface through the
    // AMBIGUOUS-candidate lane (lib/structuring/ambiguous-journal-candidates.ts)
    // as a confirmable clarification, never as an auto skill.
    {
      slug: "cleaning-services",
      needles: [
        "valym",
        "valiau",
        "valau",
        "valytoj",
        "siurbiau",
        "tvarkiau ofis",
        "tvarkiau biur",
        "ofiso tvark",
        "biuro tvark",
        "namu tvarkym",
        "namu valym",
        "valiau namus",
        "уборка дома",
        "убирал дом",
        "house cleaning",
        "cleaned the house",
        "уборк",
        "убира",
        "убрал",
        "уборщ",
        "клинин",
        "мыл пол",
        "помыл пол",
        "cleaning",
        "cleaned",
        "cleaner",
        "mopped",
      ],
    },
    // P1 recall repair 2026-07-19 (production incident "Ploviau mašiną - 1 h"):
    // car/vehicle washing had NO slug and NO needle — a direct skill signal was
    // silently dropped. Needles are written FOLDED (no diacritics, matching how
    // the matcher runs — same convention as "statybviet") and are verb+vehicle
    // anchored so they never collide with dishwashing ("ploviau ind"), window
    // cleaning ("ploviau lang") or auto-REPAIR ("remontavau mašin").
    {
      slug: "vehicle-cleaning",
      needles: [
        "plov masin",
        "ploviau masin",
        "ploviau automobil",
        "automobil plov",
        "masinos plovim",
        "car wash",
        "washed the car",
        "мойка машин",
        "мойка авто",
        "помыл машин",
      ],
    },
    {
      slug: "window-cleaning",
      needles: [
        "valiau lang",
        "valau lang",
        "ploviau lang",
        "langu valym",
        "langų valym",
        "мыл окн",
        "мытье окон",
        "мытьё окон",
        "window clean",
        "cleaned windows",
      ],
    },
    {
      slug: "housekeeping",
      needles: [
        "kambari viesbut",
        "kambarius viesbut",
        "viesbut kambar",
        "kambarines",
        "patalyne",
        "patalynes keit",
        "housekeep",
        "room attendant",
        "горничн",
        "уборка номер",
        "смена белья",
      ],
    },
    {
      slug: "winter-service",
      needles: [
        "valiau snieg",
        "sniego valym",
        "snieg nuo tak",
        "kasiau snieg",
        "barst drusk",
        "druska nuo led",
        "led barst",
        "snow remov",
        "snow clear",
        "gritting",
        "уборка снег",
        "чистил снег",
        "посыпал реагент",
      ],
    },
  ]),
  // ── Office & administration ───────────────────────────────────────────────
  ...asSector("office_admin", [
    {
      slug: "administration",
      needles: [
        "administrav",
        "administrac",
        "rastved",
        "raštved",
        "делопроизвод",
        "администрир",
        "office admin",
      ],
    },
    // EN "document(s)" only fuzzy-matched the LT "dokument" stem before —
    // exact needle makes it high confidence (phrase-pack audit 2026-07-04).
    {
      slug: "document-handling",
      needles: ["dokument", "document", "документ", "paperwork"],
    },
    {
      slug: "bookkeeping",
      needles: [
        "apskait",
        "buhalter",
        "saskait",
        "sąskait",
        "бухгалтер",
        "bookkeep",
        "accounting",
        "invoice",
        "заполнял счета",
        "выставлял счета",
      ],
    },
  ]),
  // ── IT & software / creative ──────────────────────────────────────────────
  ...asSector("it_software", [
    // EN past-tense forms measured missing: "programmed a website and fixed
    // bugs" recognised NOTHING (phrase-pack audit 2026-07-04).
    {
      slug: "programming",
      needles: [
        "programav",
        "programuoj",
        "kodav",
        "kodo pataisym",
        "bug fix",
        "fixed bug",
        "wrote code",
        "programmed",
        "programming",
        "coding",
        "программир",
        "писал код",
        "разработчик",
        // Owner direction "software development" (2026-12-05) is THIS slug —
        // a synonym, never a second skill. Development verbs only: "įdiegiau
        // programinę įrangą" (installed software) is IT support, not this.
        "programinės įrangos kūrim",
        "programinės įrangos kūrėj",
        "kūriau programinę",
        "software development",
        "software developer",
      ],
    },
    {
      slug: "qa-testing",
      needles: [
        "programos testav",
        "programeles testav",
        "programėlės testav",
        "aplikacijos testav",
        "qa test",
        "software testing",
        "test case",
        "тестировщик",
        "тестирование приложен",
        "тестирование по",
        // Owner directions "software testing" and "quality assurance"
        // (2026-12-05) are THIS slug. Software-anchored only: a bare
        // "kokybės užtikrinimas" / "testavau" is just as often a site QA or an
        // electrical test (quality-control / electrical-testing own those).
        // A bare "testavau aplikaciją" stays the tier-2 CANDIDATE the person
        // chooses (journal-recognition lane 4b), so it is not an exact needle.
        "programinės įrangos testav",
        "programinės įrangos kokyb",
        "parašiau testus",
        "rašiau testus",
        "automatinius testus",
        "automatiniai testai",
        "unit test",
        "integration test",
        "e2e test",
        "end-to-end test",
        "regression test",
        "automated test",
        "wrote tests",
        "software quality assurance",
        "qa engineer",
        "qa inžinier",
        "автотест",
        "регрессионн",
        "написал тесты",
      ],
    },
    // ── Owner directions 2026-12-05: technology competences ────────────────
    //
    // The IT family held four slugs, so architecture, code review and work
    // with AI agents linked no skill at all. Every row below
    // is a catalogue slug seeded by 20261205130000. Needle discipline as in
    // the transversal block: an exact hit becomes an UNVERIFIED suggestion the
    // person confirms, so each needle names the capability, not a bare noun.
    // Short leading tokens ("ai", "di", "it", "b2b") only match at the start
    // of a word (skill-recognition: START_BOUNDED), so "naujai integracijai"
    // is never an AI integration.
    {
      slug: "software-architecture",
      needles: [
        "sistemos architektūr",
        "sistemų architektūr",
        "programinės įrangos architektūr",
        "sprendimo architektūr",
        "sprendimų architektūr",
        "kodo architektūr",
        "platformos architektūr",
        "aplikacijos architektūr",
        "programos architektūr",
        "informacinės sistemos projektav",
        "it sistemos projektav",
        "it sistemų projektav",
        // BARE architecture words: kept, because "projektavau architektūrą"
        // is how the person writes it, but a context guard drops them (and
        // the plural "sistemų architektūra") unless
        // the text is about software (skill-recognition:
        // lacksRequiredContext) — a building's architecture stays a
        // building's.
        "architektūr",
        "architecture",
        "архитектур",
        "software architecture",
        // The singular, like the plural, needs software context
        // (skill-recognition: lacksRequiredContext, Codex P2 round 3).
        "system architecture",
        "systems architecture",
        "solution architecture",
        "software architect",
        "microservice",
        "mikroservis",
        "архитектура систем",
        "архитектуру систем",
        "архитектура приложен",
      ],
    },
    {
      slug: "database-design",
      needles: [
        "duomenų bazės projektav",
        "duomenų bazių projektav",
        "duomenų bazės struktūr",
        "duomenų bazės schem",
        "projektavau duomenų baz",
        "suprojektavau duomenų baz",
        "duomenų model",
        "db schem",
        "database design",
        "database schema",
        "designed the database",
        "data model",
        "schema design",
        "er diagram",
        "проектирование баз данных",
        "проектировал базу данных",
        "схема базы данных",
        "схему базы данных",
      ],
    },
    {
      slug: "code-review",
      needles: [
        "kodo peržiūr",
        "peržiūrėjau kodą",
        "peržiūrėjau pull request",
        "pull request peržiūr",
        "pull requestų peržiūr",
        "code review",
        "reviewed code",
        "reviewed the code",
        "reviewed pull request",
        "reviewed the pull request",
        "pull request review",
        "ревью кода",
        "код-ревью",
        "код ревью",
        "проверил код",
        "провел ревью",
        "провёл ревью",
      ],
    },
    {
      slug: "ai-agent-programming",
      needles: [
        // A tool name alone is not programming: these three need a verb of
        // writing or building code in the same text (skill-recognition:
        // lacksRequiredContext).
        "claude code",
        "openai codex",
        "github copilot",
        "programavau su di agent",
        "programavau su ai agent",
        "programavau su dirbtin",
        "kodavau su di agent",
        "kodavau su ai agent",
        "kodavau su chat",
        "programavau su chat",
        "programavimas su di agent",
        "programavimas su ai agent",
        "di agentais program",
        "ai agentais program",
        "ai coding agent",
        "coding agent",
        "coding with ai",
        "programmed with ai",
        "ai-assisted coding",
        "ai assisted coding",
        "agentic coding",
        "программировал с ии",
        "программирование с ии",
        "писал код с ии",
      ],
    },
    {
      slug: "ai-agent-orchestration",
      needles: [
        // AI/DI-anchored: "agentų koordinavimas" alone is just as often
        // insurance or travel agents.
        "di agentų koordinav",
        "ai agentų koordinav",
        "koordinavau di agent",
        "koordinavau ai agent",
        "valdžiau di agent",
        "valdžiau ai agent",
        "di agentų valdym",
        "ai agentų valdym",
        "di agentų orkestr",
        "ai agentų orkestr",
        "agentų orkestrav",
        "kelis di agentus",
        "kelis ai agentus",
        "kelių di agentų",
        "kelių ai agentų",
        "di agentų komand",
        "ai agentų komand",
        "užduotis di agent",
        "užduotis ai agent",
        "multi-agent",
        "multi agent",
        "agent orchestration",
        "orchestrated ai agents",
        "orchestrating ai agents",
        "coordinated ai agents",
        "coordinating ai agents",
        "managed ai agents",
        "managing ai agents",
        "ai agent coordination",
        "ai agent management",
        "координировал ии-агент",
        "координировал ии агент",
        "координация ии-агент",
        "оркестрация агентов",
        "управлял ии-агент",
      ],
    },
    {
      slug: "ai-systems-integration",
      needles: [
        // The claim "AI integracijos" (skill-claim-extractor) maps here, so a
        // confirmed claim becomes a confirmable catalogue skill.
        "ai integracij",
        "di integracij",
        "dirbtinio intelekto integr",
        "integravau dirbtin",
        "integravau ai sprendim",
        "integravau di sprendim",
        "integravau ai model",
        "integravau di model",
        "llm integr",
        // An API NAME alone ("read the OpenAI API documentation") is not an
        // integration: these five need an integration verb in the text
        // (skill-recognition: lacksRequiredContext, Codex P2 round 3).
        "llm api",
        "openai api",
        "anthropic api",
        "claude api",
        "gpt api",
        "ai integration",
        "integrated ai into",
        "integrated an ai",
        "integrated the ai",
        "integrating ai into",
        "интеграция ии",
        "интеграцию ии",
        "интегрировал ии",
        "интеграция нейросет",
        "интеграция llm",
      ],
    },
    {
      slug: "information-security",
      needles: [
        "informacijos saugum",
        "informacinių sistemų saugum",
        "kibernetinio saug",
        "kibernetinis saug",
        "kibernetinė saug",
        "kibernetinės saug",
        "kibernetinių atak",
        "it saugum",
        "duomenų saugum",
        "rls polit",
        "row level security",
        "cybersecurity",
        "cyber security",
        "information security",
        "infosec",
        "penetration test",
        "pentest",
        "vulnerability scan",
        "security vulnerabilit",
        "owasp",
        "информационной безопасност",
        "информационная безопасност",
        "кибербезопасност",
        "пентест",
        "уязвимость в код",
        "уязвимости в код",
      ],
    },
    {
      slug: "technology-project-management",
      needles: [
        "it projektų valdym",
        "it projekto valdym",
        "vadovavau it projekt",
        "valdžiau it projekt",
        "technologinių projektų valdym",
        "technologijų projektų valdym",
        "programinės įrangos projekt",
        "sprinto planav",
        "sprintų planav",
        "sprint planning",
        "sprint review",
        // Any queue has a backlog: kept only with software, sprint or ticket
        // context (skill-recognition: lacksRequiredContext).
        "backlog",
        "scrum",
        "release planning",
        "it project management",
        "software project management",
        "managed the software project",
        "managed the it project",
        "управление it-проект",
        "управление ит-проект",
        "управлял it-проект",
        "управлял ит-проект",
      ],
    },
    {
      slug: "digital-product-development",
      needles: [
        // Digital-anchored: "produkto kūrimas" alone is just as often a food
        // or a manufactured product.
        "skaitmeninio produkto",
        "skaitmeninių produktų",
        "skaitmeninį produkt",
        "saas produkt",
        "saas platform",
        "produkto roadmap",
        "paleidau programėl",
        "paleidau aplikacij",
        "paleidome programėl",
        "digital product",
        "saas product",
        "product roadmap",
        "product discovery",
        "launched the app",
        "shipped the app",
        "цифровой продукт",
        "цифрового продукта",
        "цифровых продукт",
      ],
    },
    {
      slug: "business-process-automation",
      needles: [
        // Business-process-anchored: industrial automation (PLC, lines) is
        // equipment work, not this.
        "verslo procesų automatiz",
        "procesų automatizav",
        "automatizavau proces",
        "automatizavau ataskait",
        "automatizavau sąskait",
        "automatizavau darbo eig",
        "automatizavau užsakym",
        "automatizavau dokument",
        "darbo eigų automatiz",
        "workflow automation",
        "business process automation",
        "automated the workflow",
        "automated workflows",
        "automated the reporting",
        "automated invoic",
        "n8n",
        "zapier",
        "make.com",
        "power automate",
        "автоматизация бизнес-процесс",
        "автоматизировал процесс",
        "автоматизировал отчет",
      ],
    },
    {
      slug: "it-support",
      needles: [
        "it pagalb",
        "sistem administr",
        "it support",
        "helpdesk",
        "техподдержк",
      ],
    },
    {
      slug: "web-design",
      needles: [
        "puslapio dizain",
        "web dizain",
        "web design",
        "interneto svetain",
        "internetin svetain",
        "tinklap",
        "веб-дизайн",
        "дизайн сайт",
      ],
    },
    {
      slug: "graphic-design",
      needles: [
        "logotip",
        "maketav",
        "grafik dizain",
        "grafin dizain",
        "bukleto dizain",
        "plakato dizain",
        "graphic design",
        "logo design",
        "photoshop",
        "illustrator",
        "логотип",
        "макет",
        "графическ дизайн",
      ],
    },
  ]),
  // ── Customer service & sales ──────────────────────────────────────────────
  ...asSector("retail_sales", [
    // 2026-07-04 phrase-pack audit: inflected LT "bendravAU su klientais" and
    // EN "served customers" / "communicated with clients" produced NO match —
    // the old needles assumed truncated stems. Measured gaps, not guesses
    // (runtime/audits/skill-recognition-language-coverage-audit-2026-07-04.md).
    {
      slug: "customer-service",
      needles: [
        "klient aptarnav",
        "klientų aptarnav",
        "aptarnavau klient",
        "kalbejau su klient",
        "kalbėjau su klient",
        "bendrav su klient",
        "bendravau su klient",
        "konsultavau klient",
        "klientu konsult",
        "klientų konsult",
        "customer service",
        "served customer",
        "communicated with client",
        "обслуживал клиент",
        "общался с клиент",
        "консультировал клиент",
      ],
    },
    // RU "на кассе"/"в кассе" and EN "at the till" are the forms workers write.
    {
      slug: "cashier",
      needles: [
        "kasinink",
        "prie kasos",
        "kasoje",
        "cashier",
        "at the till",
        "кассир",
        "за кассой",
        "на кассе",
        "в кассе",
      ],
    },
    {
      slug: "sales-assistant",
      needles: [
        "pardavej",
        "pardavėj",
        "pardavimo konsult",
        "sales assistant",
        "shop assistant",
        "продавец",
      ],
    },
  ]),
  // ── Hospitality & food ────────────────────────────────────────────────────
  ...asSector("hospitality_food", [
    {
      slug: "cooking",
      needles: [
        "gaminau maist",
        "maisto gamin",
        "virtuv",
        "virej",
        "virėj",
        "kepiau",
        "viriau",
        "sriub",
        "cook",
        "chef",
        "kitchen",
        "повар",
        "кухн",
        "готовил",
      ],
    },
    {
      slug: "waiting-tables",
      needles: [
        "padavej",
        "padavėj",
        "aptarnavau stal",
        "waiter",
        "waitress",
        "официант",
      ],
    },
    { slug: "bartending", needles: ["barmen", "bartend", "бармен"] },
  ]),
  // ── Agriculture & gardening ───────────────────────────────────────────────
  ...asSector("agriculture", [
    // Review 2026-07-04 (PR3D): bare "ravej" ⊂ LV "iekrāvēju" (with a
    // loader) and bare "garden" ⊂ SV "ladugården"/"gården" (å→a fold) —
    // fuller LT forms + space/suffix-anchored EN forms.
    {
      slug: "gardening",
      needles: [
        "priziurejau sod",
        "prižiūrėjau sod",
        "sodo prieziur",
        "sodo priežiūr",
        "sodininkyst",
        "sodin",
        "ravėjau",
        "ravejau",
        "ravėjim",
        "vejapjov",
        "vejos pjov",
        "pjoviau zol",
        "pjoviau žol",
        "geliu prieziur",
        "gyvatvor",
        "the garden",
        "gardening",
        "garden work",
        "gardener",
        "lawn",
        "сад",
        "газон",
        "саженц",
      ],
    },
    {
      slug: "farm-work",
      needles: [
        "zemes uki",
        "žemės ūki",
        "ukio darb",
        "ūkio darb",
        "derliaus",
        "farm work",
        "сельхоз",
        "ферм",
        "урожай",
      ],
    },
    {
      slug: "animal-care",
      needles: [
        "gyvun prieziur",
        "gyvūnų priežiūr",
        "gyvuliu prieziur",
        "gyvulių priežiūr",
        "zirgu prieziur",
        "žirgų priežiūr",
        "priziurejau zirg",
        "prižiūrėjau žirg",
        "seriau zirg",
        "šėriau žirg",
        "arklid",
        "augintin",
        "animal care",
        "за животн",
        "лошад",
        "конюшн",
      ],
    },
  ]),
  // ── Care & assistance / safety ────────────────────────────────────────────
  ...asSector("care_health", [
    // Phrase-pack audit 2026-07-04: EN "looked after an elderly man" and RU
    // "присматривал за ребёнком" (singular; the old needle only covered the
    // plural "за детьми") recognised nothing. "elderly" alone is specific.
    {
      slug: "elderly-care",
      needles: [
        "senjor",
        "senel",
        "senol",
        "slaug",
        "slaugiau",
        "elderly",
        "caregiver",
        "сиделк",
        "уход за пожил",
        "ухаживал за пожил",
        "за пожилым",
      ],
    },
    {
      slug: "childcare",
      needles: [
        "vaiku prieziur",
        "vaikų priežiūr",
        "prizurejau vaik",
        "prižiūrėjau vaik",
        "aukle",
        "auklėjau",
        "darzel",
        "daržel",
        "childcare",
        "child care",
        "looked after a child",
        "nanny",
        "няня",
        "уход за детьми",
        "присматривал за дет",
        "за ребенк",
        "за ребёнк",
      ],
    },
    {
      slug: "first-aid",
      needles: [
        "pirmoji pagalb",
        "pirmaja pagalb",
        "pirmąja pagalb",
        "pirmosios pagalbos",
        "first aid",
        "первая помощь",
        "первой помощи",
      ],
    },
  ]),
  // ── Education & languages ─────────────────────────────────────────────────
  ...asSector("education", [
    {
      slug: "teaching",
      needles: [
        "paskait",
        "seminar",
        "mokym",
        "desciau",
        "dėsčiau",
        "vedziau mokym",
        "vedžiau mokym",
        "lekci",
        "teaching",
        "преподав",
        "лекци",
      ],
    },
    {
      slug: "translation",
      needles: [
        "vertim",
        "verciau",
        "verčiau",
        "vert tekst",
        "subtitr",
        "translat",
        "перевод",
      ],
    },
  ]),
  // ── Events ────────────────────────────────────────────────────────────────
  ...asSector("other", [
    // Phrase-pack audit 2026-07-04: LT "Organizavau renginio pasiruošimą"
    // (pasiruošimas, not paruošimas) and EN "organized the preparation of an
    // event" recognised nothing — both are common real forms.
    {
      slug: "event-setup",
      needles: [
        "renginiui",
        "sventei",
        "šventei",
        "renginio paruos",
        "renginio paruoš",
        "renginio pasiruoš",
        "renginio pasiruos",
        "organizavau rengin",
        "renginiu paruos",
        "renginių paruoš",
        "ruosiau rengin",
        "ruošiau rengin",
        "ruoseme rengin",
        "ruošėme rengin",
        "inventoriaus paruos",
        "inventoriaus paruoš",
        "rinkome inventori",
        "rinkau inventori",
        "event prep",
        "event setup",
        "event organis",
        "event organiz",
        "organized an event",
        "preparation of an event",
        "мероприят",
        "инвентарь для",
      ],
    },
  ]),
  // ══ Wave-2 catalogue expansion (2026-07-04) — class-E gaps from the
  //    language-coverage audit. Every slug below is seeded by migration
  //    20260704150000 and named in all 11 locales (installation-chain guard
  //    enforces the full chain). LT/EN/RU needles only — other languages stay
  //    honestly RED until their own needle pass (audit §5 PR3). ═══════════════
  // ── Office & administration (wave 2) ──────────────────────────────────────
  ...asSector("office_admin", [
    // The measured "Dirbau su Excel" gap: needles are preposition-anchored so
    // "excel" never fires from EN "excellent".
    {
      slug: "office-software",
      needles: [
        "su excel",
        "with excel",
        "с excel",
        "в excel",
        "excel lentel",
        "spreadsheet",
        "skaiciuokl",
        "skaičiuokl",
        "экселе",
        "эксель",
        "электронн таблиц",
      ],
    },
    {
      slug: "data-entry",
      needles: [
        "suvedziau duomen",
        "suvedžiau duomen",
        "duomenu suved",
        "duomenų suved",
        "vedziau duomen",
        "vedžiau duomen",
        "data entry",
        "entered data",
        "вводил данные",
        "ввод данных",
      ],
    },
    {
      slug: "reception",
      needles: [
        "registratur",
        "registratūr",
        "reception",
        "priemiau lankytoj",
        "priėmiau lankytoj",
        "ресепшн",
        "регистратур",
        "принимал посетител",
      ],
    },
  ]),
  // ── Warehouse & logistics (wave 2) ─────────────────────────────────────────
  ...asSector("transport_logistics", [
    // Anchored on goods/codes so office document scanning never fires this.
    {
      slug: "barcode-scanning",
      needles: [
        "skenavau prek",
        "prekiu skenav",
        "prekių skenav",
        "skenavau kod",
        "barcode",
        "scanned goods",
        "scanned items",
        "сканировал товар",
        "сканировал штрих",
        "штрихкод",
        "штрих-код",
      ],
    },
    {
      slug: "pallet-handling",
      needles: ["palet", "pallet", "паллет", "поддон"],
    },
    {
      slug: "stock-taking",
      needles: [
        "inventoriz",
        "stock taking",
        "stocktak",
        "stock count",
        "инвентаризац",
      ],
    },
  ]),
  // ── Hospitality & food (wave 2) ────────────────────────────────────────────
  ...asSector("hospitality_food", [
    {
      slug: "kitchen-help",
      needles: [
        "virtuves pagalb",
        "virtuvės pagalb",
        "padejau virtuv",
        "padėjau virtuv",
        "kitchen help",
        "kitchen porter",
        "kitchen assistant",
        "помогал на кухне",
        "помощник на кухне",
        "помощник повара",
      ],
    },
    {
      slug: "dishwashing",
      needles: [
        "ploviau ind",
        "indu plovim",
        "indų plovim",
        "indaplov",
        "washed dishes",
        "washing dishes",
        "dishwash",
        "мыл посуду",
        "мытье посуды",
        "мытьё посуды",
        "посудомой",
      ],
    },
    {
      slug: "baking",
      needles: [
        "kepykl",
        "kepiau duon",
        "kepiau pyrag",
        "kepiau band",
        "baked",
        "baking",
        "пекарн",
        "выпек",
        "пек хлеб",
        "пёк хлеб",
      ],
    },
    {
      slug: "barista-work",
      needles: [
        "barist",
        "ruosiau kav",
        "ruošiau kav",
        "dariau kav",
        "made coffee",
        "prepared coffee",
        "барист",
        "варил кофе",
        "готовил кофе",
      ],
    },
  ]),
  // ── Customer service & retail (wave 2) ─────────────────────────────────────
  ...asSector("retail_sales", [
    {
      slug: "call-centre",
      needles: [
        "skambuciu centr",
        "skambučių centr",
        "call centr",
        "call center",
        "atsakinejau i skambu",
        "atsakinėjau į skambu",
        "priemiau skambu",
        "priėmiau skambu",
        "колл-центр",
        "call-центр",
        "отвечал на звонк",
        "принимал звонк",
      ],
    },
    {
      slug: "merchandising",
      needles: [
        "prekes i lentyn",
        "prekes į lentyn",
        "deliojau prek",
        "dėliojau prek",
        "isdeliojau prek",
        "išdėliojau prek",
        "merchandis",
        "stocked shelves",
        "shelf stocking",
        "выкладывал товар",
        "выкладк товар",
        "расставлял товар",
      ],
    },
  ]),
  // ── Repair & maintenance (wave 2) ──────────────────────────────────────────
  ...asSector("repair_maintenance", [
    {
      slug: "auto-repair",
      needles: [
        "automobiliu remont",
        "automobilių remont",
        "remontavau automobil",
        "remontavau masin",
        "remontavau mašin",
        "taisiau automobil",
        "taisiau masin",
        "taisiau mašin",
        "autoserv",
        "car repair",
        "repaired cars",
        "repaired the car",
        "fixed cars",
        "auto repair",
        "ремонтировал автомобил",
        "ремонтировал машин",
        "ремонт автомобил",
        "чинил машин",
        "автосервис",
        "автослесар",
        "автомехан",
      ],
    },
    {
      slug: "appliance-repair",
      needles: [
        "buitine technik",
        "buitines technik",
        "technikos remont",
        "taisiau technik",
        "taisiau saldytuv",
        "taisiau šaldytuv",
        "skalbimo masin remont",
        "skalbimo mašin remont",
        "appliance repair",
        "repaired appliance",
        "бытовой техник",
        "бытовую техник",
        "чинил холодильник",
        "ремонт стиральн",
      ],
    },
    {
      slug: "handyman-work",
      needles: [
        "smulkus remont",
        "smulkūs remont",
        "smulkius remont",
        "smulkaus remont",
        "handyman",
        "odd jobs",
        "minor repairs",
        "мелкий ремонт",
        "мелкие ремонт",
        "мастер на час",
      ],
    },
  ]),
  // ── Beauty & personal services (wave 2) ────────────────────────────────────
  ...asSector("beauty_services", [
    // RU: "стриг волос/клиент" is hair; bare "стриг" stays with gardening's
    // anchored "стриг газон" — no cross-family bleed.
    {
      slug: "hairdressing",
      needles: [
        "kirpau plauk",
        "kirpau klient",
        "kirpykl",
        "sukuosen",
        "šukuosen",
        "haircut",
        "hairdress",
        "cut hair",
        "стрижк",
        "стриг волос",
        "стриг клиент",
        "укладк волос",
        "парикмахер",
      ],
    },
    {
      slug: "barbering",
      needles: [
        "barzdaskut",
        "skutau barzd",
        "barzdos kirpim",
        "barber",
        "барбер",
        "брил бород",
        "стрижка бород",
      ],
    },
    {
      slug: "nail-care",
      needles: [
        "manikiur",
        "manikiūr",
        "pedikiur",
        "pedikiūr",
        "nagu prieziur",
        "nagų priežiūr",
        "manicure",
        "pedicure",
        "маникюр",
        "педикюр",
        "ногтев",
      ],
    },
  ]),
  // ── HR & recruitment (wave 2) ──────────────────────────────────────────────
  ...asSector("hr_recruitment", [
    // Recruiter-side anchors only: a WORKER attending an interview ("buvau
    // darbo pokalbyje") must never read as recruitment work.
    {
      slug: "recruitment",
      needles: [
        "darbuotoju atrank",
        "darbuotojų atrank",
        "ieskojau darbuotoj",
        "ieškojau darbuotoj",
        "vedziau darbo pokalb",
        "vedžiau darbo pokalb",
        "kandidatu atrank",
        "kandidatų atrank",
        "recruit",
        "interviewed candidate",
        "hiring",
        "подбор персонал",
        "подбирал персонал",
        "проводил собеседован",
        "искал сотрудник",
        "рекрут",
      ],
    },
    {
      slug: "personnel-admin",
      needles: [
        "personalo dokument",
        "personalo administrav",
        "personalo apskait",
        "personnel",
        "кадров",
        "оформлял сотрудник",
      ],
    },
  ]),
  // ── Cleaning & facilities (wave 2) ─────────────────────────────────────────
  ...asSector("cleaning_facility", [
    {
      slug: "laundry",
      needles: [
        "skalbiau",
        "skalbykl",
        "lyginau drabuz",
        "lyginau drabuž",
        "lyginau skalbin",
        "laundry",
        "ironed",
        "ironing",
        "washed clothes",
        "стирал",
        "стирк",
        "гладил бель",
        "гладил одежд",
        "прачечн",
      ],
    },
  ]),
  // ══ Class-B needle wave (2026-07-04 PR3D, offline-recognition audit §11) —
  //    installed catalogue skills that had NO needles in ANY language. Only
  //    the low-risk, obvious ones get needles (LT/EN/RU base tier); the rest
  //    stay classified "deferred" with notes in
  //    language-packs/recognition-status.ts. Construction depth per PACK
  //    language remains deferred — this wave makes the slugs recognisable at
  //    all, it does not claim 12-language coverage for them. ════════════════
  ...asSector("construction", [
    // welding sub-processes (workers name the process, not the blueprint)
    {
      slug: "arc-welding",
      needles: [
        "arc weld",
        "elektrodu suvirin",
        "elektrodais suvirin",
        // "Virinau elektrodu…" — the colloquial "virinti" (to weld) is only
        // safe WITH the electrode beside it ("virinau vandenį" is boiling).
        "virinau elektrod",
        "virinome elektrod",
        "elektrodu virin",
        "elektrodais virin",
        "дуговая сварк",
        "дуговой сварк",
        "варил электрод",
      ],
    },
    {
      slug: "mig-mag-welding",
      needles: [
        "mig weld",
        "mig/mag",
        "suvirinimas pusautomat",
        "pusautomatinis suvirin",
        "сварка полуавтомат",
        "варил полуавтомат",
      ],
    },
    {
      slug: "tig-welding",
      needles: [
        "tig weld",
        "argonu suvirin",
        "argono suvirin",
        "аргонная сварк",
        "варил аргоном",
        "аргонодуговая",
      ],
    },
    {
      slug: "gas-cutting",
      needles: ["gas cutting", "dujinis pjov", "dujinis pjaust", "газорез"],
    },
    // construction plant / machinery operation
    {
      slug: "crane-operator",
      needles: [
        "crane operator",
        "kraninink",
        "valdziau kran",
        "valdžiau kran",
        "крановщик",
      ],
    },
    {
      slug: "tower-crane",
      needles: ["tower crane", "bokstin kran", "bokštin kran", "башенн кран"],
    },
    { slug: "mobile-crane", needles: ["mobile crane", "autokran", "автокран"] },
    {
      slug: "excavator-operator",
      needles: ["excavator", "ekskavator", "экскаватор"],
    },
    {
      slug: "bulldozer-operator",
      needles: ["bulldozer", "buldozer", "бульдозер"],
    },
    {
      slug: "grader-operator",
      needles: ["grader operat", "greider", "грейдер"],
    },
    {
      slug: "loader-operator",
      needles: [
        "wheel loader",
        "frontalin krautuv",
        "ratin krautuv",
        "фронтальн погрузчик",
      ],
    },
    {
      slug: "compactor-operator",
      needles: ["plate compactor", "vibroplokst", "vibroplokšt", "виброплит"],
    },
    // masonry & tiling depth
    {
      slug: "blockwork",
      needles: [
        "blockwork",
        "block laying",
        // EN / RU sentences the UX review of 2026-10-24 typed (row 8.2): "laid a
        // block wall" and "клал стену из блоков" carried their hours as "kind
        // of work not recognised" while the LT "mūrijau blokelių sieną" read.
        "block wall",
        "blockwall",
        "laid a block",
        "laid block",
        "laying block",
        "concrete block",
        "blokeli",
        "газоблок",
        "пеноблок",
        "клал блок",
        "из блоков",
        "из блока",
        "блочную стен",
        "кладка блок",
        "кладку блок",
      ],
    },
    {
      slug: "stone-masonry",
      needles: [
        "stone masonry",
        "akmens mur",
        "akmens mūr",
        "каменная кладк",
        "каменной кладк",
      ],
    },
    {
      slug: "grouting",
      needles: ["grouting", "fugav", "затирка швов", "затирал швы"],
    },
    { slug: "mosaic-tiling", needles: ["mosaic", "mozaik", "мозаик"] },
    {
      slug: "large-format-tiling",
      needles: [
        "large format til",
        "stambiaformat",
        "didziaformat",
        "didžiaformat",
        "крупноформат",
      ],
    },
    // plaster & paint depth
    {
      slug: "decorative-plaster",
      needles: [
        "decorative plaster",
        "dekoratyvin tink",
        "декоративн штукатурк",
        "венецианк",
      ],
    },
    {
      slug: "facade-plaster",
      needles: ["facade plaster", "fasado tink", "фасадн штукатурк"],
    },
    {
      slug: "spray-painting",
      needles: [
        "spray paint",
        "purškiam",
        "purskiam",
        "краскопульт",
        "покраска распылител",
      ],
    },
    // openings / envelope
    {
      slug: "door-window-install",
      needles: [
        "door install",
        "window install",
        "fitted doors",
        "fitted windows",
        "duru montavim",
        "durų montavim",
        "langu montavim",
        "langų montavim",
        "установка дверей",
        "установка окон",
      ],
    },
    {
      slug: "glazing",
      needles: ["glazing", "stiklinim", "istiklin", "įstiklin", "остеклен"],
    },
    {
      slug: "gutter-install",
      needles: ["gutter", "lietvamzd", "latak", "водосточн", "желоб"],
    },
    {
      slug: "roof-tiling",
      needles: ["roof tile", "cerpi", "čerpi", "черепиц"],
    },
    {
      slug: "flat-roofing",
      needles: [
        "flat roof",
        "ruberoid",
        "sutapdint stog",
        "рубероид",
        "наплавляем",
      ],
    },
    {
      slug: "roof-insulation",
      needles: [
        "roof insulation",
        "stogo siltinim",
        "stogo šiltinim",
        "утепление кровли",
        "утепление крыши",
      ],
    },
    // concrete & steel depth
    {
      slug: "mortar-prep",
      needles: [
        "mixed mortar",
        "mortar mixing",
        "skiedinio ruos",
        "maisiau skiedin",
        "maišiau skiedin",
        "готовил раствор",
        "замешивал раствор",
        "мешал раствор",
      ],
    },
    {
      slug: "concrete-finishing",
      needles: [
        "concrete finishing",
        "betono lyginim",
        "затирка бетон",
        "затирал бетон",
      ],
    },
    {
      slug: "concrete-vibration",
      needles: [
        "concrete vibrat",
        "betono vibr",
        "вибрирование бетон",
        "вибрировал бетон",
        "уплотнение бетон",
      ],
    },
    {
      slug: "steel-fixing",
      needles: [
        "steel fixing",
        "risau armatur",
        "rišau armatūr",
        "вязал арматур",
        "вязка арматур",
      ],
    },
    {
      slug: "structural-steel",
      needles: ["structural steel", "metalo konstrukcij", "металлоконструкц"],
    },
    {
      slug: "precast-install",
      needles: ["precast", "gelzbeton", "gelžbeton", "жби"],
    },
    // electrical depth (all anchored — never a bare "elektr" stem)
    {
      slug: "cable-pulling",
      needles: [
        "cable pulling",
        "cable laying",
        "kabeliu klojim",
        "kabelių klojim",
        "traukiau kabel",
        "прокладка кабел",
        "прокладывал кабел",
        "тянул кабел",
      ],
    },
    {
      slug: "lighting-install",
      needles: [
        "lighting install",
        "sviestuvu montav",
        "šviestuvų montav",
        "montavau sviestuv",
        "montavau šviestuv",
        "установка светильник",
        "монтаж освещен",
      ],
    },
    {
      slug: "panel-install",
      needles: [
        "distribution board",
        "elektros skyd",
        "электрощит",
        "распределительн щит",
      ],
    },
    {
      slug: "electrical-testing",
      needles: [
        "electrical test",
        "elektros matavim",
        "varzu matavim",
        "varžų matavim",
        "электроизмерен",
        "замеры сопротивлен",
      ],
    },
    {
      slug: "low-voltage",
      needles: [
        "low voltage",
        "low-voltage",
        "silpnu srov",
        "silpnų srov",
        "слаботочн",
      ],
    },
    {
      slug: "industrial-electric",
      needles: [
        "industrial electric",
        "pramonin elektr",
        "pramones elektr",
        "pramonės elektr",
        "электрик на производстве",
      ],
    },
    // site engineering & supervision
    {
      slug: "rigging",
      needles: ["rigging", "stropav", "stropuotoj", "стропальщик", "строповк"],
    },
    {
      slug: "setting-out",
      needles: [
        "setting out",
        "nuzymej",
        "nužymėj",
        "разметк",
        "разбивка осей",
      ],
    },
    {
      slug: "surveying",
      needles: [
        "site survey",
        "land survey",
        "geodez",
        "nivelyr",
        "геодез",
        "нивелир",
      ],
    },
    // NB: never the bare stem "sąmat"→"samat" — that is the common Finnish
    // word "samat" (the same); only the fuller inflections are needles.
    {
      slug: "quantity-takeoff",
      needles: [
        "quantity takeoff",
        "quantity take-off",
        "samata",
        "samatu",
        "sąmata",
        "sąmatų",
        "сметчик",
        "составлял сметы",
      ],
    },
    {
      slug: "site-supervision",
      needles: [
        "site supervision",
        "technine prieziur",
        "techninė priežiūr",
        "технадзор",
        "техническ надзор",
      ],
    },
  ]),
  ...asSector("transport_logistics", [
    {
      slug: "manual-handling",
      needles: [
        "manual handling",
        "krovos darb",
        "krovej",
        "iskroviau",
        "iškroviau",
        "pakroviau",
        "разгружал",
        "погрузочно-разгрузочн",
      ],
    },
    {
      slug: "material-transport",
      needles: [
        "material transport",
        "medziagu transport",
        "medžiagų transport",
        "medziagu nesiojim",
        "medžiagų nešiojim",
        "подноска материал",
        "разносил материал",
      ],
    },
  ]),
  ...asSector("other", [
    {
      slug: "hand-tools",
      needles: [
        "hand tools",
        "rankiniai irank",
        "rankiniais irank",
        "rankinius irank",
        "ручной инструмент",
        "ручным инструментом",
      ],
    },
    {
      slug: "materials-management",
      needles: [
        "materials management",
        "medziagu apskait",
        "medžiagų apskait",
        "учет материал",
        "учёт материал",
      ],
    },
    {
      slug: "safety-officer",
      needles: [
        "safety officer",
        "darbu saug",
        "darbų saug",
        "saugos ir sveikatos",
        "охрана труда",
        "охране труда",
      ],
    },
  ]),
  // ── Transversal professional capabilities ─────────────────────────────────
  //
  // WHY THIS FAMILY EXISTS. Measured 2026-08-27: the catalogue held 153 skills
  // and exactly ONE of them was professional rather than occupational. Run the
  // owner's own example sentence through the recogniser before this block and
  // it produced NOTHING —
  //
  //   "Susitikau su svietimo ir politikos atstovais, pristaciau projekta ir
  //    aptariau bendradarbiavimo galimybes"
  //   → recognized: []  candidates: []  claims: []
  //     unresolved: 3 of 3 fragments
  //
  // while "Klojau plyteles ir daziau sienas" resolved cleanly to tiling +
  // painting. The engine was never the problem; the VOCABULARY was. It could
  // see trades and nothing else.
  //
  // That is the education pilot's real blocker. A student's evidence is
  // overwhelmingly projects, presentations, teamwork, volunteering and
  // competitions — not tiling. Without this family the flywheel
  // (journal → evidence → skills → Living CV → matching) runs for a
  // construction worker and returns an empty CV for a student, which is
  // exactly the "person with no experience" verdict the product exists to
  // refuse.
  //
  // `sector: "other"` is where the type doc already says cross-sector
  // transferable abilities belong — this is the existing design, populated.
  //
  // NEEDLE DISCIPLINE. An exact needle match becomes a real (unverified,
  // yellow-confidence) worker_skills row, so a loose needle manufactures a
  // capability nobody claimed. Every needle below is anchored on a PHRASE that
  // asserts the capability, never on a bare common word: `bendradarbiavimo
  // galimyb` (exploring cooperation) not `bendradarbiav` (worked with
  // colleagues); `komandinis darb` not `komand`.
  ...asSector("other", [
    {
      slug: "presenting",
      needles: [
        // Bare LT verb: "pristačiau" IS "I presented" — the object may be any
        // noun ("projektą", "rezultatus", "ataskaitą"), so anchoring on
        // "projekt" missed most real sentences.
        "pristaciau",
        "pristačiau",
        "prezentac",
        "pristatym",
        "skaidri",
        "present the project",
        "presented the project",
        "presented it to",
        "presented to the",
        "gave a presentation",
        "public speaking",
        "презентац",
        "представил проект",
      ],
    },
    {
      slug: "stakeholder-engagement",
      needles: [
        // Instrumental plural, matched on its own: LT inserts the qualifier
        // between the preposition and the noun ("su ŠVIETIMO IR POLITIKOS
        // atstovais"), so any needle spanning "su … atstov" cannot match.
        "atstovais",
        "atstovybi",
        "susitikimas su atstov",
        "suinteresuot sal",
        "suinteresuotomis sal",
        "stakeholder",
        "met with representatives",
        "met with education",
        "встретился с представител",
      ],
    },
    {
      slug: "partnership-development",
      needles: [
        "bendradarbiavimo galimyb",
        "partneryst",
        // "ieškojau partnerių" (folded: partneriu) — the owner's own phrase.
        "ieskojau partner",
        "partneriu paiesk",
        "partneriu",
        "partnership",
        "cooperation opportunit",
        "explore cooperation",
        "возможности сотрудничеств",
        "партнерств",
      ],
    },
    {
      slug: "negotiation",
      needles: [
        "deryb",
        "derejaus",
        "derėjaus",
        "negotiat",
        "переговор",
      ],
    },
    {
      slug: "project-coordination",
      needles: [
        "koordinavau projekt",
        "projekto koordinav",
        "projekto valdym",
        // the claim label "Projektų valdymas" maps here (claim → catalogue)
        "projektų valdym",
        "project coordination",
        "project management",
        "managed the project",
        "координировал проект",
        "управление проектом",
      ],
    },
    {
      slug: "report-writing",
      needles: [
        "ataskait",
        "parasiau ataskait",
        "parašiau ataskait",
        "wrote the report",
        "report writing",
        "отчет",
        "отчёт",
      ],
    },
    {
      slug: "teamwork",
      needles: [
        // The LT adjectival stem: "komandinis/komandinė/komandiniame …" is
        // the team-BASED form and always describes participation, never
        // leadership (leading is `koordinavau`/`vadovavau`, which belong to
        // team-coordination). Anchoring on "komandinis darb" alone missed
        // "komandinis PROJEKTAS", which is the exact shape a student writes.
        "komandin",
        "dirbau komandoje",
        "komandos projekt",
        "teamwork",
        "team project",
        "worked in a team",
        "команднoй работ",
        "работал в команде",
      ],
    },
    {
      slug: "research",
      needles: [
        "tyrim",
        "atlikau tyrim",
        "literaturos apzvalg",
        "literatūros apžvalg",
        "research",
        "исследован",
      ],
    },
    // ── Owner directions 2026-12-05: business competences ──────────────────
    // Same discipline as above; slugs seeded by 20261205130000. "Commercial
    // negotiations" is `negotiation` (above), never a second slug.
    {
      slug: "technical-specification",
      needles: [
        // Cross-sector: a building tender's "techninė užduotis" is the same
        // capability as a software spec, so this row is not IT-only.
        "techninė užduot",
        "techninės užduot",
        "techninių užduo",
        "techninę užduot",
        "techninė specifikacij",
        "techninės specifikacij",
        "techninių specifikacij",
        "techninę specifikacij",
        "parašiau specifikacij",
        "rašiau specifikacij",
        "paruošiau specifikacij",
        "parengiau specifikacij",
        "reikalavimų specifikacij",
        "funkcinius reikalavim",
        "funkcinių reikalavim",
        "technical specification",
        "technical spec",
        "wrote the spec",
        "wrote a spec",
        "requirements specification",
        "functional requirements",
        "техническое задание",
        "технического задания",
        "техзадани",
        "написал тз",
      ],
    },
    {
      slug: "strategic-management",
      needles: [
        "strateginis valdym",
        "strateginio valdym",
        "strateginis planav",
        "strateginio planav",
        "strategijos rengim",
        "parengiau strategij",
        "rengiau strategij",
        "kūriau strategij",
        "įmonės strategij",
        "verslo strategij",
        "strategic planning",
        "strategic management",
        "business strategy",
        "company strategy",
        "corporate strategy",
        "стратегическое управлен",
        "стратегического управлен",
        "стратегическое планирован",
        "разработал стратеги",
        "стратегию развития",
      ],
    },
    {
      slug: "business-development",
      needles: [
        "verslo plėtr",
        "verslo vystym",
        "plečiau verslą",
        "plėtojau versl",
        "naujas rinkas",
        "naujose rinkose",
        "naujų rinkų",
        "business development",
        "bizdev",
        "biz dev",
        "new market entry",
        "new markets",
        "expanded the business",
        "grew the business",
        "развитие бизнеса",
        "развитием бизнеса",
        "развивал бизнес",
        "новые рынки",
        "выход на новые рынк",
      ],
    },
    {
      slug: "b2b-sales",
      needles: [
        "b2b pardav",
        "b2b klient",
        "b2b sandor",
        "b2b deryb",
        "b2b sales",
        "b2b client",
        "b2b deal",
        "b2b customer",
        "pardaviau verslo klient",
        "pardavimai verslo klient",
        "pardavimai įmonėm",
        "pardaviau įmonėm",
        "pardavinėjau įmonėm",
        "corporate sales",
        "enterprise sales",
        "key account",
        "sold to businesses",
        "sold to companies",
        "продажи b2b",
        "b2b-продаж",
        "b2b продаж",
        "корпоративные продажи",
        "корпоративных продаж",
        "продавал компаниям",
      ],
    },
    {
      slug: "international-business",
      needles: [
        "tarptautinio verslo",
        "tarptautinis versl",
        "tarptautinį versl",
        "tarptautinė prekyb",
        "tarptautinės prekyb",
        "tarptautinius sandor",
        "tarptautinių sandor",
        "tarptautinius partner",
        "tarptautiniais partner",
        "užsienio partner",
        "užsienio rink",
        "užsienio klient",
        "užsienio tiekėj",
        "eksporto rink",
        "eksporto sandor",
        "international business",
        "international trade",
        "foreign partners",
        "foreign markets",
        "overseas clients",
        "international clients",
        "cross-border",
        "export markets",
        "международный бизнес",
        "международного бизнеса",
        "международной торговл",
        "международная торговл",
        "зарубежными партнер",
        "зарубежных партнер",
        "зарубежные рынки",
        "внешнеэкономическ",
        "экспортные рынки",
      ],
    },
    {
      slug: "cost-estimation",
      needles: [
        // "sąmata" is cross-sector: a builder's estimate is the same
        // capability as a software project's quote.
        "sąmat",
        "kainos pasiūlym",
        "kainų pasiūlym",
        "kainodar",
        "įkainav",
        "įkainoj",
        "skaičiavau kain",
        "apskaičiavau projekto kain",
        "cost estimate",
        "cost estimation",
        "project estimate",
        "estimated the cost",
        "estimated the project",
        "prepared a quote",
        "prepared the quote",
        "prepared an estimate",
        "price quote",
        "price calculation",
        "calculated the price",
        "priced the project",
        "quoted the project",
        "составил смет",
        "составлял смет",
        "сметчик",
        "сметн",
        "ценообразован",
        "рассчитал стоимост",
      ],
    },
    {
      slug: "commercial-risk-management",
      needles: [
        "komercinės rizik",
        "komercinė rizik",
        "komercinę rizik",
        "komercinių rizik",
        "finansinės rizik",
        "finansinę rizik",
        "finansinių rizik",
        "kredito rizik",
        "sandorio rizik",
        "sandorių rizik",
        "kontrahento rizik",
        "commercial risk",
        "credit risk",
        "counterparty risk",
        "contract risk",
        "business risk",
        "financial risk",
        "коммерческих риск",
        "коммерческие риск",
        "коммерческий риск",
        "финансовых риск",
        "финансовые риск",
        "кредитного риска",
        "кредитный риск",
      ],
    },
  ]),

];

/**
 * The 17 slugs the owner's competence directions (2026-12-05) added to the
 * catalogue (migration 20261205130000). Directions an existing slug already
 * covered (software development → programming, testing / QA → qa-testing,
 * commercial negotiations → negotiation) are synonyms on those rows instead.
 * The registry stays open: this is a record of one extension, never a list
 * of what may exist.
 */
export const COMPETENCE_DIRECTION_SLUGS: ReadonlySet<string> = new Set([
  "software-architecture",
  "database-design",
  "code-review",
  "ai-agent-programming",
  "ai-agent-orchestration",
  "ai-systems-integration",
  "information-security",
  "technology-project-management",
  "digital-product-development",
  "business-process-automation",
  "technical-specification",
  "strategic-management",
  "business-development",
  "b2b-sales",
  "international-business",
  "cost-estimation",
  "commercial-risk-management",
]);

/** slug → sector for every first-class recognisable skill. When a slug appears
 *  in multiple rows they must agree (guarded by tests). */
export const SKILL_HINT_SECTORS: ReadonlyMap<string, SectorKey> = (() => {
  const m = new Map<string, SectorKey>();
  for (const row of SKILL_HINTS_LT) {
    const prev = m.get(row.slug);
    if (prev && prev !== row.sector) {
      throw new Error(
        `SKILL_HINTS_LT sector conflict for '${row.slug}': ${prev} vs ${row.sector}`,
      );
    }
    m.set(row.slug, row.sector);
  }
  return m;
})();

/** The construction-trade slug set, derived from the explicit sector tags.
 *  Tests use this (NOT "everything in SKILL_HINTS_LT") to assert that
 *  non-construction text never yields a construction skill. */
export const CONSTRUCTION_SKILL_HINT_SLUGS: ReadonlySet<string> = new Set(
  SKILL_HINTS_LT.filter((r) => r.sector === "construction").map((r) => r.slug),
);

/** Lowercase substrings that map a free-text mention to a profession slug.
 *  RU needles ride the same rows (see SKILL_HINTS_LT note). Construction
 *  professions are one family among many — universal rows sit below them.
 *  `notWhen`: substrings that, when present, mean the row's needle is part of
 *  ANOTHER occupation's compound — the row does not match (no guess). */
export const PROFESSION_HINTS_LT: { slug: string; needles: string[]; notWhen?: string[] }[] = [
  // Swedish needles (2026-08-14, worker-acquisition readiness loop) target the
  // Arbetsförmedlingen OCCUPATION LABELS — a closed publisher vocabulary —
  // and were derived from the measured production label distribution, never
  // guessed. Needle safety rule learned the hard way: never add a needle that
  // is an everyday word in ANY covered language ("chef" = Swedish for
  // manager, "driver" = Swedish verb "runs"); vacancy categorization now
  // only ever sees occupation label + title, but these rows also serve
  // free-text demand intake, where a stray everyday word would mistag.
  { slug: "tiler", needles: ["plytel", "плитк", "плиточ", "plattsättare"] },
  { slug: "drywaller", needles: ["gipso", "gipskart", "гипсокартон", "гкл"] },
  {
    slug: "painter",
    needles: ["daž", "dazym", "красил", "покраск", "маляр", "målare"],
  },
  {
    slug: "plumber",
    needles: ["santechn", "сантехник", "rörmokare", "vvs-montör"],
  },
  { slug: "electrician", needles: ["elektros", "elektrik", "elektrine instaliac", "elektrinė instaliac", "elektromontaz", "elektromontaž", "elektrotechn", "электрик", "электромонтаж", "электропровод", "электрощит", "электроустанов", "электрическ", "электросет"] },
  {
    slug: "carpenter",
    needles: [
      "stalius", "staliaus", "staliui", "staliu", "staliai", "staliams", "staliais",
      "medien",
      "плотник",
      "столяр",
      "snickare",
      "träarbetare",
    ],
  },
  // EN "bricklayer" maps to the CANONICAL mason slug (LT "Mūrininkas" IS the
  // bricklayer trade) — deliberately not a second profession slug (§2).
  {
    slug: "mason",
    needles: [
      "mūrij",
      "mūryt",
      "mūrinink",
      "mūro darb",
      "mūro sien",
      "каменщик",
      "кладка стен",
      "кладку стен",
      "кирпич",
      "bricklay",
      "murare",
    ],
  },
  { slug: "concrete_worker", needles: ["beton", "бетон"] },
  {
    slug: "welder",
    needles: ["suvirin", "сварк", "сварщик", "сваривал", "svetsare"],
  },
  {
    slug: "rebar_worker",
    needles: ["armatūr", "armatur", "арматур", "armerare"],
  },
  {
    slug: "roofer",
    needles: ["stog", "крыш", "кровл", "кровел", "takläggare", "takmontör"],
  },
  { slug: "foreman", needles: ["brigadin", "vadovav", "бригадир"] },
  { slug: "site_manager", needles: ["statyb vadov", "objekt vadov", "прораб"] },
  {
    slug: "general_laborer",
    needles: [
      "bendr darb",
      "pagalbin",
      "разнорабоч",
      "подсобн",
      "grovarbetare",
      "anläggningsarbetare",
    ],
  },
  // RU: «кран» alone also means a water tap (plumbing) — only the
  // unambiguous operator/profession forms are needles.
  {
    slug: "crane_operator",
    needles: ["kran", "крановщик", "башенный кран", "башенного крана"],
  },
  {
    slug: "heavy_equipment_operator",
    needles: [
      "ekskavator",
      "buldoz",
      "krautuv",
      "экскаватор",
      "бульдозер",
      "погрузчик",
      "maskinförare",
      "grävmaskinist",
      "hjullastarförare",
      "anläggningsförare",
    ],
  },
  // ── Universal professions (2026-07-04 promotion) ─────────────────────────
  {
    slug: "driver",
    needles: [
      "vairuotoj",
      "vairav",
      "водител",
      "driver",
      "chaufför",
      "taxiförare",
      "distributionsförare",
      "budbilsförare",
      "lastbilsförare",
      "bussförare",
    ],
  },
  {
    slug: "cleaner",
    needles: [
      "valytoj",
      "уборщи",
      "cleaner",
      "städare",
      "städerska",
      "lokalvårdare",
    ],
  },
  // "chef" was REMOVED as a cook needle 2026-08-14: in Swedish it means
  // MANAGER ("enhetschef", "din närmaste chef"), and it had mistagged
  // hundreds of Swedish nurse/retail/manager ads as cooks (measured in
  // production). Only unambiguous cook forms remain.
  {
    slug: "cook",
    needles: [
      "virej",
      "virėj",
      "повар",
      "kock",
      "chef de partie",
      "sous chef",
      "souschef",
      "kökschef",
      "head chef",
    ],
  },
  {
    slug: "waiter",
    needles: [
      "padavej",
      "padavėj",
      "официант",
      "waiter",
      "servitör",
      "servitris",
    ],
  },
  {
    slug: "warehouse_worker",
    needles: [
      "sandelinink",
      "sandėlinink",
      "комплектовщик",
      "складск",
      // 2026-09-17 production walk: a RU worker wrote "Я кладовщик" and the
      // profession stayed unrecognised (LT-only lexicon for the noun); same
      // for the EN / DE / NL titles. The profession hint is a PROPOSAL the
      // person confirms — never a silent assignment.
      "кладовщик",
      "кладовщиц",
      "warehouse worker",
      "warehouse operative",
      "warehouse assistant",
      "lagerist",
      "lagermitarbeiter",
      "lagerarbeiter",
      "magazijnmedewerker",
      "lagerarbetare",
      "lagermedarbetare",
      "terminalarbetare",
      "truckförare",
    ],
  },
  {
    slug: "software_developer",
    needles: [
      "programuotoj",
      // "programinės įrangos kūrėjas" — the formal LT title an employer
      // writes ("Reikia programinės įrangos kūrėjo", production 2026-09-06
      // opened the need form with the role empty). Same profession.
      "programinės įrangos",
      "programines irangos",
      "разработчик",
      "программист",
      "developer",
      "systemutvecklare",
      "mjukvaruutvecklare",
      "programmerare",
    ],
  },
  {
    slug: "office_administrator",
    needles: ["administrator", "администратор"],
    // "administrator" inside an IT compound is a different occupation:
    // production /lt/jobs 2026-10-25 headed NAV "Systemadministrator" ads
    // "Biuro administratorius". The catalogue has no IT-operations
    // profession, so these stay unrecognized rather than mislabelled.
    notWhen: [
      "systemadministrat",
      "system administrat",
      "sysadmin",
      "systemadministratör",
      "nettverksadministrat",
      "netzwerkadministrat",
      "network administrat",
      "nätverksadministrat",
      "netwerkbeheer",
      "databaseadministrat",
      "datenbankadministrat",
      "database administrat",
      "databasadministrat",
      "it-administrat",
      "it administrat",
      "системный администратор",
      "системного администратора",
      "администратор баз",
      "сетевой администратор",
      "sistemų administrat",
      "sistemu administrat",
      "tinklo administrat",
      "duomenų bazių administrat",
      "administrator systemów",
      "administrator sieci",
      "administrator baz",
    ],
  },
  {
    slug: "gardener",
    needles: [
      "sodinink",
      "садовник",
      "gardener",
      "trädgårdsarbetare",
      "trädgårdsmästare",
    ],
  },
  {
    slug: "translator",
    needles: ["vertej", "vertėj", "переводчик", "translator", "översättare"],
  },
  {
    slug: "teacher",
    needles: [
      "mokytoj",
      "destytoj",
      "dėstytoj",
      "преподавател",
      "учител",
      "teacher",
      "lärare",
      "fritidspedagog",
    ],
  },
  {
    slug: "caregiver",
    needles: [
      "slaugytoj",
      "сиделк",
      "caregiver",
      "undersköterska",
      "personlig assistent",
      "vårdbiträde",
      "vårdare",
      "hemtjänst",
      "barnskötare",
      "barnvakt",
      "stödassistent",
    ],
  },
  {
    slug: "furniture_assembler",
    needles: [
      "baldu montuotoj",
      "baldų montuotoj",
      "baldu surinkėj",
      "baldu surinkej",
      "сборщик мебел",
      "furniture assembler",
      "möbelmontör",
      "inredningsmontör",
    ],
  },
  // ── Wave-2 professions (2026-07-04 catalogue expansion) ──────────────────
  {
    slug: "receptionist",
    needles: ["registrator", "receptionist", "ресепшн", "регистратор"],
  },
  {
    slug: "kitchen_helper",
    needles: [
      "virtuves pagalbinink",
      "virtuvės pagalbinink",
      "kitchen helper",
      "kitchen porter",
      "помощник повара",
      "помощник на кухне",
      "köksbiträde",
      "restaurangbiträde",
    ],
  },
  { slug: "barista", needles: ["barist", "барист"] },
  {
    slug: "baker",
    needles: ["kepej", "kepėj", "baker", "пекар", "bagare", "pizzabagare"],
  },
  {
    slug: "call_centre_agent",
    needles: [
      "skambuciu centro operator",
      "skambučių centro operator",
      "call centre agent",
      "call center agent",
      "оператор колл",
      "оператор call",
    ],
  },
  {
    slug: "merchandiser",
    needles: ["merchandiser", "мерчандайзер", "мерчендайзер"],
  },
  {
    slug: "auto_mechanic",
    needles: [
      // The bare "mechanikas" is how a workshop owner says it ("autoservisui
      // reikia 2 mechanikų", real-user walk 2026-09-06); this is the only
      // mechanic profession in the catalogue, and every hit is a suggestion
      // the person confirms, never a persisted fact.
      "mechanik",
      "mechanic",
      "механик",
      "automechanik",
      "autosaltkalv",
      "autošaltkalv",
      "auto mechanic",
      "car mechanic",
      "автомеханик",
      "автослесар",
      "bilmekaniker",
      "personbilsmekaniker",
      "fordonsmekaniker",
      "lastbilsmekaniker",
      // ── MEASURED GAP, production 2026-09-27 ──────────────────────────────
      // 30 049 of 53 392 active imported ads carry no `profession_slug`. Almost
      // all of that is the CATALOGUE not holding the profession (nurse, doctor,
      // physiotherapist, social worker, accountant, project manager — none is a
      // slug), and those rows must stay unmapped. But the vehicle-mechanic
      // family was a LEXICON gap on a profession the catalogue already has, so
      // it is recovered here and nowhere else.
      //
      // `hjulmekaniker` (447 ads) — the SSYK label is
      // "Däckmontör/Däck- och hjulmekaniker", which names itself a wheel
      // MECHANIC; the four needles above already map the same `*mekaniker`
      // family to this slug.
      // `däckmontör` (172 further ads labelled with the short form only) — the
      // compound label above proves the two names are ONE occupation.
      // `bussmekaniker` (13 ads) — same family as `lastbilsmekaniker`.
      //
      // DELIBERATELY NOT ADDED, because each is a different trade or has no
      // slug, and an invented mapping would be worse than an honest gap:
      // `Underhållsmekaniker` / `Maskinmekaniker` (industrial maintenance, not
      // automotive), `Fordonsmontör` / `Elektronikmontör` / `Montör
      // träprodukter` (factory ASSEMBLY, not repair), `Elmontör`,
      // `Kylmontör`, `Ventilationsmontör`, `Industrirörmontör` (separate
      // trades the catalogue does not carry). Ambiguous rows stay unmapped.
      "hjulmekaniker",
      "däckmontör",
      "dackmontor",
      "bussmekaniker",
    ],
  },
  {
    slug: "handyman",
    needles: ["handyman", "мастер на час", "smulkaus remonto meistr"],
  },
  {
    slug: "hairdresser",
    needles: ["kirpej", "kirpėj", "hairdresser", "парикмахер", "frisör"],
  },
  { slug: "barber", needles: ["barzdaskut", "barber", "барбер"] },
  {
    slug: "nail_technician",
    needles: [
      "manikiurinink",
      "manikiūrinink",
      "nail technician",
      "мастер маникюр",
    ],
  },
  {
    slug: "recruiter",
    needles: [
      "personalo atrankos specialist",
      "recruiter",
      "рекрутер",
      "rekryterare",
    ],
  },
  {
    slug: "laundry_worker",
    needles: [
      "skalbej",
      "skalbėj",
      "skalbyklos darbuotoj",
      "laundry worker",
      "работник прачечн",
    ],
  },
  // ── Swedish-label coverage rows (2026-08-14) — slugs were already seeded
  //    in public.professions + all 12 locale catalogs but had NO needle row,
  //    so they were unreachable in every language. ─────────────────────────
  {
    slug: "sales_assistant",
    needles: [
      "butikssäljare",
      "butiksbiträde",
      "butiksmedarbetare",
      "pardavej",
      "pardavėj",
      "продавец",
      "sales assistant",
      "shop assistant",
    ],
  },
  {
    slug: "customer_service_specialist",
    needles: [
      "kundtjänstmedarbetare",
      "kundtjänst",
      "klientu aptarnavimo specialist",
      "klientų aptarnavimo specialist",
      "customer service",
      "специалист по обслуживанию клиентов",
    ],
  },
  {
    slug: "production_worker",
    needles: [
      "cnc-operatör",
      "fms-operatör",
      "maskinoperatör",
      "processoperatör",
      "produktionsarbetare",
      "montör metallprodukter",
      "gamybos darbuotoj",
      "оператор станк",
      "production operator",
      "machine operator",
    ],
  },
];

/** Higher-level work directions surfaced as a separate suggestion bucket. */
export const WORK_DIRECTION_HINTS_LT: { slug: string; needles: string[] }[] = [
  { slug: "tiler", needles: ["vidaus apdail", "apdail", "отделочн", "отделк"] },
  // Real-world audit: "konstruk" (konstrukcijas = generic structures/components)
  // mislabels crane/steel/timber work as a concrete worker — e.g. "valdžiau
  // kraną, kėliau konstrukcijas" → concrete_worker. Concrete work is named by
  // explicit concreting words, not by "structures". Keep the unambiguous ones.
  {
    slug: "concrete_worker",
    needles: ["betonav", "betonuot", "бетонные работ", "монолитн"],
  },
  {
    slug: "electrician",
    // "instaliac" alone read a water or gas installation as electrical work
    // (#1689, measured 2026-09-12) — the electrical forms only
    needles: ["elektros darb", "elektros instaliac", "elektrine instaliac", "elektrinė instaliac", "электромонтаж"],
  },
  { slug: "plumber", needles: ["santechnik darb", "сантехнические работ"] },
  {
    slug: "carpenter",
    needles: ["medienos darb", "stalystės", "столярные работ"],
  },
];

/** Cross-domain per-fragment activity lexicon (not just construction).
 *
 *  Each row carries:
 *  - `slug`: maps to professions.json when the activity has a canonical entry
 *    (e.g. roofer, driver, cleaner). May be `null` when the activity is honest
 *    day-work the taxonomy doesn't model yet — the UI shows the LT `label`
 *    directly as a review-only free-text suggestion (no fake taxonomy
 *    invention, no auto-verified skill — see §7 of the doctrine).
 *  - `label`: short LT human-readable name for the work direction.
 *  - `needles`: lowercase substrings that trigger the match per fragment.
 *
 *  Universal promotion (2026-07-04): non-construction activities that used to
 *  be slug-less now resolve to the universal professions seeded in
 *  professions.json / migration 20260704120000 — first-class, same mechanism
 *  as the construction trades.
 *
 *  Ordering matters — earlier entries win for ambiguous fragments. */
export const ACTIVITY_HINTS_LT: {
  slug: string | null;
  label: string;
  needles: string[];
  /** Sector this activity belongs to. Construction is one sector among many;
   *  there is no construction default. Defaults to "other" when omitted. */
  sector?: SectorKey;
}[] = [
  // ── Specific-before-generic ────────────────────────────────────────────
  // Order matters: the activity matcher picks the FIRST row whose needle
  // appears in the fragment, so narrower carpentry/structural variants of
  // a "stog…" / generic phrase must sit ABOVE the wider entries below.
  {
    // "Stogo karkasas" — roof framing (carpentry-side, not the membrane).
    // Kept distinct from generic "Stogo dengimas" because the worker is
    // building the timber structure, not laying the cover.
    slug: "carpenter",
    label: "Stogo karkaso darbai",
    needles: [
      "stogo karkas",
      "stog karkas",
      "karkas stog",
      "каркас крыши",
      "стропильн",
    ],
  },
  {
    // Door + window INSTALLATION. Needles are VERB-ANCHORED on purpose: a bare
    // "langus"/"durų" noun must NOT resolve to installation, because a window
    // is just as often CLEANED ("valiau langus") or replaced in a non-trade
    // context. Installation only fires when an install verb (statyti / dėti /
    // montuoti) sits with the noun. This is the owner's door/window-default fix.
    slug: "carpenter",
    label: "Durų ir langų montavimas",
    needles: [
      "stačiau duris",
      "stačiau langus",
      "staciau duris",
      "staciau langus",
      "dėjau duris",
      "dėjau langus",
      "dejau duris",
      "dejau langus",
      "montav duris",
      "montav langus",
      "montavau duris",
      "montavau langus",
      "durų montav",
      "langų montav",
      "duru montav",
      "langu montav",
      "duris ir langus montav",
      "duru ir langu montav",
      "ставил двери",
      "ставил окна",
      "монтаж дверей",
      "монтаж окон",
    ],
  },
  {
    // Project preparation / design — not a trade slug; surface as label-only
    // so the worker can confirm it without the platform pretending there's
    // a verified "project_manager" skill behind it.
    slug: null,
    label: "Projekto rengimas",
    needles: [
      "projekt reng",
      "rengiau projekt",
      "projekto rengim",
      "rengiu projekt",
      "projekt parengim",
      "готовил проект",
      "разрабатывал проект",
      "разработка проекта",
    ],
  },
  // ── Wave-2 specific activities (2026-07-04) — placed in the specific-
  //    before-generic zone so e.g. "padėjau virtuvėje" resolves to the
  //    kitchen HELPER, not the cook, and car repair never falls into
  //    construction "remont" ambiguity. ────────────────────────────────────
  {
    slug: "auto_mechanic",
    sector: "repair_maintenance",
    label: "Automobilių remontas",
    needles: [
      "remontavau automobil",
      "taisiau automobil",
      "automobiliu remont",
      "automobilių remont",
      "autoserv",
      "car repair",
      "repaired cars",
      "ремонтировал машин",
      "ремонтировал автомобил",
      "ремонт автомобил",
      "автосервис",
    ],
  },
  {
    slug: "hairdresser",
    sector: "beauty_services",
    label: "Kirpėjo darbas",
    needles: [
      "kirpau plauk",
      "kirpykl",
      "haircut",
      "hairdress",
      "стрижк",
      "стриг волос",
      "парикмахер",
    ],
  },
  {
    slug: "kitchen_helper",
    sector: "hospitality_food",
    label: "Virtuvės pagalbininko darbas",
    needles: [
      "padejau virtuv",
      "padėjau virtuv",
      "ploviau ind",
      "indu plovim",
      "indų plovim",
      "washed dishes",
      "kitchen help",
      "kitchen porter",
      "мыл посуду",
      "помощник на кухне",
    ],
  },
  {
    slug: "laundry_worker",
    sector: "cleaning_facility",
    label: "Skalbimas ir lyginimas",
    needles: [
      "skalbiau",
      "skalbykl",
      "lyginau drabuz",
      "lyginau drabuž",
      "laundry",
      "стирал",
      "гладил бель",
    ],
  },
  {
    slug: "receptionist",
    sector: "office_admin",
    label: "Registratūros darbas",
    needles: [
      "registratur",
      "registratūr",
      "reception desk",
      "ресепшн",
      "регистратур",
    ],
  },
  // ── Non-construction day-work (v3) ────────────────────────────────────
  // Each row uses explicit LT inflected forms — substring matches on short
  // roots like `tikr` / `darb` would false-match dozens of unrelated words.
  {
    // App / software testing. QA is honest software work but NOT the same
    // profession as a developer — label-only until a QA profession exists.
    slug: null,
    sector: "it_software",
    label: "Programėlės / programinės įrangos testavimas",
    needles: [
      "programėlės patikrinim",
      "programėlės testav",
      "programos patikrinim",
      "programos testav",
      "programinės įrangos patikrinim",
      "programinės įrangos testav",
      "atlikau patikrinim",
      "qa testav",
      "app testing",
      "тестировал приложени",
      "тестировал программ",
      "software testing",
    ],
  },
  {
    // Programming / software fixes — distinct from testing.
    slug: "software_developer",
    sector: "it_software",
    label: "Programavimas / kodo pataisymai",
    needles: [
      "programavau",
      "programuoju",
      "kodav",
      "programavimo darb",
      "kodo pataisym",
      "pataisymus",
      "pataisymai",
      "bug fix",
      "coding",
      "programming",
      "программировал",
      "писал код",
      "исправлял баг",
      "правил код",
    ],
  },
  {
    // Wall plastering / smoothing — distinct from generic plastering because
    // the LT verb `glaistyti` (skim-coating) is the common worker form. We
    // also surface a profession slug (`plasterer` is absent, so `skim-coating`
    // skill or null) — null is the safe pick to avoid a fake profession.
    slug: null,
    label: "Sienų glaistymas / lyginimas",
    needles: [
      "glaiščiau sien",
      "glaisčiau sien",
      "glaistau sien",
      "glaistyti sien",
      "glaist sienas",
      "lygin sien",
      "wall plaster",
      "wall smoothing",
      "skim coat",
      "шпаклевал стен",
      "шпатлевал стен",
      "штукатурил стен",
      "выравнивал стен",
    ],
  },
  {
    // Horse / animal care.
    slug: "farm_worker",
    sector: "agriculture",
    label: "Žirgų / gyvulių priežiūra",
    needles: [
      "prižiūrėjau žirg",
      "žirgų priežiūr",
      "žirg priežiūr",
      "šėriau žirg",
      "valiau arklid",
      "gyvulių priežiūr",
      "horse care",
      "ухаживал за лошад",
      "конюшн",
      "кормил лошад",
      "за животными",
      "stable",
    ],
  },
  {
    // Lecturing / teaching. Captures `dėsčiau paskaitą`, `vedžiau seminarą`.
    slug: "teacher",
    sector: "education",
    label: "Paskaitos / mokymai",
    needles: [
      "dėsčiau paskait",
      "skaiciau paskait",
      "skaitė paskait",
      "vedžiau paskait",
      "vedžiau seminar",
      "vedžiau mokymus",
      "vedžiau mokymai",
      "paskaitos",
      "paskaitą",
      "lectured",
      "teaching session",
      "workshop facilitation",
      "читал лекци",
      "вел семинар",
      "вёл семинар",
      "проводил занятия",
      "лекци",
    ],
  },
  // ── Construction trades ────────────────────────────────────────────────
  {
    slug: "roofer",
    sector: "construction",
    label: "Stogo dengimas",
    needles: ["stog", "dengiau stog", "dengti stog", "крыш", "кровл", "кровел"],
  },
  {
    slug: "tiler",
    label: "Plytelių klojimas",
    needles: ["plytel", "плитк", "плиточ"],
  },
  {
    slug: "drywaller",
    label: "Gipso kartono montavimas",
    needles: ["gipso", "gipskart", "гипсокартон", "гкл"],
  },
  {
    slug: "painter",
    label: "Dažymas",
    needles: ["daž", "dazym", "красил", "покраск", "маляр"],
  },
  { slug: "plumber", label: "Santechnika", needles: ["santechn", "сантехник"] },
  {
    slug: "electrician",
    label: "Elektra",
    needles: ["elektros", "elektrik", "elektrine instaliac", "elektrinė instaliac", "elektromontaz", "elektromontaž", "elektrotechn", "электрик", "электромонтаж", "электропровод", "электрощит", "электроустанов", "электрическ", "электросет"],
  },
  {
    slug: "carpenter",
    label: "Staliaus darbai",
    needles: ["stalius", "staliaus", "staliui", "staliu", "staliai", "staliams", "staliais", "medien", "столярн", "плотник", "плотниц"],
  },
  {
    slug: "mason",
    label: "Mūrijimas",
    needles: [
      "mūrij",
      "mūryt",
      "mūrinink",
      "mūro darb",
      "mūro sien",
      "кладка стен",
      "кладку стен",
      "кирпич",
      "каменщик",
    ],
  },
  {
    slug: "concrete_worker",
    label: "Betonavimas",
    needles: ["beton liej", "betonav", "бетонир", "заливал бетон", "бетонщик"],
  },
  {
    slug: "welder",
    label: "Suvirinimas",
    needles: ["suvirin", "сварк", "сварщик", "сваривал"],
  },
  {
    slug: "rebar_worker",
    label: "Armatūros darbai",
    needles: ["armatūr", "armatur", "арматур"],
  },
  // Driving / ride-hailing — first-class driver profession since 2026-07-04.
  {
    slug: "driver",
    sector: "transport_logistics",
    label: "Pavežėjimas / vairavimas",
    needles: [
      "pavežėj",
      "pavezej",
      "pavežti",
      "pavezti",
      "vežiau",
      "veziau",
      "vairav",
      "ride-hail",
      "driver",
      "driving",
      "возил",
      "отвозил",
      "развозил",
      "перевозил",
      "водител",
      "таксовал",
    ],
  },
  {
    slug: "sales_assistant",
    sector: "retail_sales",
    label: "Kasininko / parduotuvės darbas",
    needles: [
      "kasinink",
      "kasoje",
      "kasa ",
      "parduotuv",
      "cashier",
      "retail",
      "store ",
      "кассир",
      "за кассой",
      "в кассе",
      "магазин",
    ],
  },
  {
    slug: "customer_service_specialist",
    sector: "retail_sales",
    label: "Klientų aptarnavimas",
    needles: [
      "klient aptarn",
      "aptarnav",
      "kalbejau su klient",
      "kalbėjau su klient",
      "обслуживал клиент",
      "обслуживание клиент",
    ],
  },
  // ── Further non-construction sectors (v4) — first-class since 2026-07-04. ─
  {
    slug: "cook",
    sector: "hospitality_food",
    label: "Maisto gaminimas / virtuvė",
    needles: [
      "gaminau maist",
      "gaminau piet",
      "gaminau vakar",
      "maisto gamin",
      "virėj",
      "virtuvėj",
      "virtuvej",
      // Real-world audit: bare cooking verbs the dictionary missed (#21
      // "Gaminau pietus, kepiau ir viriau sriubą"). Safe — these stems are
      // cooking-specific (welding is "suvirinau", not "viriau").
      "kepiau",
      "viriau",
      "išviriau",
      "isviriau",
      "sriub",
      "cooking",
      "kitchen",
      "chef",
      "готовил еду",
      "готовил обед",
      "на кухне",
      "повар",
    ],
  },
  {
    slug: "caregiver",
    sector: "care_health",
    label: "Slauga / vaikų priežiūra",
    needles: [
      "slaug",
      "pacient",
      "prižiūrėjau vaik",
      "prizurejau vaik",
      "vaikų priežiūr",
      "vaiku prieziur",
      "childcare",
      "caregiv",
      "nursing",
      "ухаживал за",
      "сиделк",
      "медсестр",
      "присматривал за дет",
      "нянч",
      "за пациент",
    ],
  },
  {
    slug: "office_administrator",
    sector: "office_admin",
    label: "Biuro / administracinis darbas",
    needles: [
      "dokument tvark",
      "administrac",
      "biuro darb",
      "sąskaitų",
      "saskaitu",
      "buhalter",
      "pildziau dokument",
      "pildžiau dokument",
      "office admin",
      "paperwork",
      "оформлял документ",
      "бухгалтер",
      "офисн",
      "делопроизводств",
    ],
  },
  {
    slug: "cleaner",
    sector: "cleaning_facility",
    label: "Valymo darbai",
    needles: [
      "valymo darb",
      "valiau patalp",
      "valytoj",
      // Real-world audit: exact floor-WASHING phrases are cleaning work, not
      // floor-laying. Mapping them here gives an honest cleaning signal while
      // the flooring slug is suppressed in skill-recognition. Both diacritic
      // and plain spellings (detectActivity matches raw lowercased text).
      "ploviau grind",
      "išploviau grind",
      "isploviau grind",
      "nuploviau grind",
      "valiau grind",
      "valau grind",
      "šveičiau grind",
      "sveiciau grind",
      "siurbiau grind",
      // Window WASHING is cleaning work (not window installation). Anchored on
      // a cleaning verb + "lang…" so it never collides with the verb-anchored
      // "Durų ir langų montavimas" install row above.
      "valiau lang",
      "valau lang",
      "ploviau lang",
      "išploviau lang",
      "isploviau lang",
      "nuploviau lang",
      "langų valym",
      "langu valym",
      // Office/bureau TIDYING ("tvarkiau ofisą / biurą") is cleaning-side
      // facility upkeep, not admin paperwork — anchored on the office noun so
      // a bare "tvarkiau" never fires (same shape as "tvarkiau kambar" in the
      // capability dictionary and "tvarkiau kiem" for grounds upkeep).
      "tvarkiau ofis",
      "ofiso tvark",
      "ofisą tvark",
      "ofisa tvark",
      "tvarkiau biur",
      "biuro tvark",
      "biurą tvark",
      "biura tvark",
      "washed the floor",
      "mopped the floor",
      "cleaned the floor",
      "washed the window",
      "cleaned the window",
      "cleaned windows",
      "cleaning",
      "cleaner",
      "убирал",
      "уборк",
      "уборщ",
      "мыл полы",
      "помыл пол",
      "вымыл пол",
    ],
  },
  {
    slug: "warehouse_worker",
    sector: "transport_logistics",
    label: "Sandėlio / logistikos darbai",
    needles: [
      "sandėl",
      "sandel",
      "krovini",
      "pakrov",
      "warehouse",
      "logistics",
      "склад",
      "грузил",
      "погрузк",
      "разгру",
      "логистик",
    ],
  },
  {
    // Furniture assembly — the owner-named carpentry/manufacturing-adjacent
    // case ("Montavau baldus"). Verb+noun anchored (same shape as the
    // furniture-fitting skill needles) and placed ABOVE the generic
    // production row so "surinkau baldus" resolves to the furniture
    // profession, not the factory one.
    slug: "furniture_assembler",
    sector: "manufacturing",
    label: "Baldų surinkimas / montavimas",
    needles: [
      "montavau bald",
      "montav bald",
      "bald montav",
      "baldu montav",
      "baldų montav",
      "surinkau bald",
      "surinkome bald",
      "baldu surinkim",
      "baldų surinkim",
      "furniture assembl",
      "assembled furniture",
      "сборка мебел",
      "собирал мебел",
    ],
  },
  {
    // Factory / production-line / assembly day-work — first-class
    // production_worker profession since 2026-07-04. Needles use specific
    // stems so they do not collide with cooking ("gaminau maistą") or
    // unrelated words.
    slug: "production_worker",
    sector: "manufacturing",
    label: "Gamybos / surinkimo darbai",
    needles: [
      "surink",
      "konvejer",
      "gamykl",
      "fabrik",
      "gamybos lin",
      "assembly",
      "production line",
      "factory",
      "сборк",
      "конвейер",
      "производств",
      "завод",
      "цех",
    ],
  },
  {
    // Event / inventory preparation day-work — GENERIC, not tied to any one
    // item or event. First-class event_organizer profession since 2026-07-04.
    // Needles are either dative event nouns ("renginiui" / "šventei" = doing
    // work FOR an event) or multi-word prep/inventory anchors — bare "rinkome"
    // (picked/gathered) is deliberately NOT a needle because it also means
    // picking mushrooms, votes, etc. Placed last so trade-specific rows keep
    // winning.
    slug: "event_organizer",
    sector: "other",
    label: "Renginių / inventoriaus paruošimas",
    needles: [
      "renginiui",
      "šventei",
      "sventei",
      "renginio paruoš",
      "renginio paruos",
      "renginių paruoš",
      "renginiu paruos",
      "ruošiau rengin",
      "ruosiau rengin",
      "ruošėme rengin",
      "ruoseme rengin",
      "ruošėmės rengin",
      "ruosemes rengin",
      "šventės paruoš",
      "sventes paruos",
      "inventoriaus paruoš",
      "inventoriaus paruos",
      "rinkome inventori",
      "rinkau inventori",
      "inventorių rink",
      "inventoriu rink",
      "event prep",
      "prepared for the event",
      "подготовка мероприят",
      "готовил к мероприят",
      "к мероприятию",
      "инвентарь для мероприят",
    ],
  },
  // Gardening / grounds upkeep — first-class gardener profession.
  {
    slug: "gardener",
    sector: "agriculture",
    label: "Sodininkystė / aplinkos tvarkymas",
    needles: [
      "prižiūrėjau sod",
      "prizurejau sod",
      "priziurejau sod",
      "sodo priežiūr",
      "sodo prieziur",
      "sodinau",
      "pasodinau",
      "ravėjau",
      "ravejau",
      "pjoviau žol",
      "pjoviau zol",
      "vejapjov",
      "gyvatvor",
      "tvarkiau kiem",
      "garden",
      "lawn",
      "ухаживал за сад",
      "стриг газон",
      "косил трав",
      "сажал",
    ],
  },
  // ── Partner search (issue #1689, the owner's own day) ────────────────────
  // "5 val. programavau, 2 val. testavau, 2 val. ieškojau partnerių": the
  // programming phrase was recognised, the other two timed phrases were not.
  // Label-only (slug null): the hours get a kind of work; the matching
  // `partnership-development` SKILL needle offers the link. A bare
  // "testavau" deliberately gets NO activity row: the recognition tiers
  // treat any activity label as a confident signal, and "Testavau
  // aplikaciją" must stay a qa-testing CANDIDATE the person chooses
  // (recognition-tiers.test.ts) — its hours are counted, honestly unlabelled.
  // Placed last so every specific row keeps winning.
  {
    slug: null,
    sector: "other",
    label: "Partnerių paieška / bendradarbiavimas",
    needles: [
      "partneri",
      "partneryst",
      "partnership",
      "partners",
      "bendradarbiavimo galimyb",
      "партнер",
      "сотрудничеств",
    ],
  },
];

/** English aliases for the activity lexicon. The matcher in the extractor
 *  lowercases the haystack so adding EN substrings to `needles` is enough
 *  for bilingual entries — kept here for clarity. */
export const ACTIVITY_HINTS_EN: typeof ACTIVITY_HINTS_LT = [
  {
    slug: "roofer",
    label: "Roofing",
    needles: ["roof", "roofing", "covering roof"],
  },
  {
    slug: "driver",
    label: "Driver / ride-hailing",
    needles: ["driver", "driving", "ride-hail", "transport"],
  },
  {
    slug: "sales_assistant",
    label: "Cashier / retail",
    needles: ["cashier", "store", "retail", "shop"],
  },
];

/**
 * DECLARED TRADE FIELDS ONLY (Nonstop referral P2, 2026-12-01) — English and
 * French trade nouns and partner codes, read ONLY where a person or a partner
 * filled in a trade field (`resolveDeclaredProfession`), together with
 * PROFESSION_HINTS_LT. Deliberately NOT part of PROFESSION_HINTS_LT: that
 * lexicon also reads vacancy titles and free prose, where these substrings
 * misfire ("tekstiler"/"ventiler" → tiler, the company "Carpenter" in a
 * Swedish title, French "collaborer"/"élaborer" → laborer). A partner code is
 * read with `_` folded to a space (`site_labourer` → "site labourer").
 * Absent on purpose: scaffolder, installer, finishing worker (no registry
 * trade; "finishing" spans plasterer, painter and tiler) and "tiler" (the
 * partner's `tiler` is a registry code and resolves directly).
 */
export const DECLARED_TRADE_HINTS: { slug: string; needles: string[]; notWhen?: string[] }[] = [
  { slug: "general_laborer", needles: ["labourer", "laborer", "groundwork"], notWhen: ["elaborer", "collaborer"] },
  { slug: "heavy_equipment_operator", needles: ["excavator"] },
  { slug: "carpenter", needles: ["carpenter"] },
  { slug: "rebar_worker", needles: ["reinforcement worker", "rebar", "steel fixer"] },
  { slug: "production_worker", needles: ["industrial worker", "factory worker", "production worker"] },
  { slug: "electrician", needles: ["electrician", "electricien"] },
  { slug: "welder", needles: ["welder"] },
  { slug: "plumber", needles: ["plumber"] },
  { slug: "drywaller", needles: ["drywall"] },
  { slug: "roofer", needles: ["roofer"] },
];
