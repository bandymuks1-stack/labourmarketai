/**
 * P0 work-category taxonomy — the public, sector-grouped list of work types a
 * worker can pick on intake and an employer can request in a need.
 *
 * WHY: the intake/need selects were construction-only, which made the product
 * read as a construction platform even though it positions as the whole labour
 * market. This config makes the breadth explicit: ten plain-language sectors,
 * each with a few honest work types. Construction is ONE sector among many.
 *
 * SAFETY / DOCTRINE:
 *  - Config only. No fake ESCO import, no auto-verified skills (§7) — these are
 *    plain selection labels, not a claimed skill taxonomy.
 *  - The DB stores `profession` as a free string (companyNeed / workerIntake
 *    schemas use `z.string()`), so adding slugs needs NO migration and is fully
 *    backward-compatible: every slug that already existed in the construction
 *    list is kept verbatim here.
 *  - Labels are inline (lt/en/ru/nl/de/pl) so the taxonomy stays in one place
 *    and does not fan out into 11 message catalogs. NL + DE added 2026-09-20 —
 *    they have been ACTIVE UI locales since 2026-07-11 (lib/i18n/config.ts
 *    `activeLocales`) but this file had no branch for them, so Dutch and
 *    German visitors were served LITHUANIAN sector and work-type names.
 *    PL added the same day, when PL became an active UI locale (#1810).
 *
 * Adding a sector or work type is a one-row edit here — no component change.
 */

export type WorkCategoryKey =
  | "construction"
  | "manufacturing"
  | "warehouse_logistics"
  | "transport"
  | "agriculture"
  | "cleaning_facility"
  | "hospitality_food"
  | "care_support"
  | "machinery_operators"
  | "office_business"
  | "retail_sales"
  | "it_digital"
  | "education_training"
  | "beauty_personal"
  | "other";

export interface WorkLabel {
  readonly lt: string;
  readonly en: string;
  readonly ru: string;
  /** Added 2026-09-20 — NL/DE are active UI locales; without these keys the
   *  resolver below fell through to the Lithuanian label. */
  readonly nl: string;
  readonly de: string;
  /** 2026-09-20: PL became an active UI locale (#1810); Polish visitors were
   *  served the Lithuanian fallback labels until this field existed. */
  readonly pl: string;
  /** 2026-11-12: SV became an active UI locale (Sweden, first commercial market). */
  readonly sv: string;
  /** FN-8.5: DA became an active UI locale. */
  readonly da: string;
}

export interface WorkType extends WorkLabel {
  /** Stable slug persisted as `profession`. Backward-compatible: pre-existing
   *  construction slugs are unchanged. */
  readonly slug: string;
}

export interface WorkCategory extends WorkLabel {
  readonly key: WorkCategoryKey;
  readonly types: readonly WorkType[];
}

export const WORK_CATEGORIES: readonly WorkCategory[] = [
  {
    key: "construction",
    lt: "Statyba",
    en: "Construction",
    ru: "Строительство",
    nl: "Bouw",
    de: "Bau",
    pl: "Budownictwo",
    sv: "Bygg",
    da: "Byggeri",
    types: [
      { slug: "general_laborer", lt: "Statybos pagalbinis darbininkas", en: "General laborer", ru: "Разнорабочий", nl: "Algemeen bouwmedewerker", de: "Bauhelfer", pl: "Pracownik ogólnobudowlany", sv: "Byggarbetare", da: "Bygningsarbejder" },
      { slug: "carpenter", lt: "Stalius", en: "Carpenter", ru: "Плотник", nl: "Timmerman", de: "Zimmerer", pl: "Cieśla", sv: "Snickare", da: "Tømrer" },
      { slug: "mason", lt: "Mūrininkas", en: "Mason", ru: "Каменщик", nl: "Metselaar", de: "Maurer", pl: "Murarz", sv: "Murare", da: "Murer" },
      { slug: "electrician", lt: "Elektrikas", en: "Electrician", ru: "Электрик", nl: "Elektricien", de: "Elektriker", pl: "Elektryk", sv: "Elektriker", da: "Elektriker" },
      { slug: "plumber", lt: "Santechnikas", en: "Plumber", ru: "Сантехник", nl: "Loodgieter", de: "Klempner", pl: "Hydraulik", sv: "Rörmokare", da: "VVS-installatør" },
      { slug: "painter", lt: "Dažytojas", en: "Painter", ru: "Маляр", nl: "Schilder", de: "Maler", pl: "Malarz", sv: "Målare", da: "Maler" },
      { slug: "tiler", lt: "Plytelių klojėjas", en: "Tiler", ru: "Плиточник", nl: "Tegelzetter", de: "Fliesenleger", pl: "Glazurnik", sv: "Plattsättare", da: "Flisemurer" },
      { slug: "welder", lt: "Suvirintojas", en: "Welder", ru: "Сварщик", nl: "Lasser", de: "Schweißer", pl: "Spawacz", sv: "Svetsare", da: "Svejser" },
      { slug: "roofer", lt: "Stogdengys", en: "Roofer", ru: "Кровельщик", nl: "Dakdekker", de: "Dachdecker", pl: "Dekarz", sv: "Takläggare", da: "Tagdækker" },
      // Owner contract 2026-09-04 §9 — "I need 12 scaffolders in Rotterdam
      // from 5 October" classified as UNKNOWN because the intake could not
      // name the trade. Five construction trades employers actually ask for.
      { slug: "scaffolder", lt: "Pastolininkas", en: "Scaffolder", ru: "Монтажник строительных лесов", nl: "Steigerbouwer", de: "Gerüstbauer", pl: "Monter rusztowań", sv: "Ställningsbyggare", da: "Stilladsarbejder" },
      { slug: "concrete_worker", lt: "Betonuotojas", en: "Concrete worker", ru: "Бетонщик", nl: "Betonwerker", de: "Betonbauer", pl: "Betoniarz", sv: "Betongarbetare", da: "Betonarbejder" },
      { slug: "plasterer", lt: "Tinkuotojas", en: "Plasterer", ru: "Штукатур", nl: "Stukadoor", de: "Verputzer", pl: "Tynkarz", sv: "Putsare", da: "Pudser" },
      { slug: "steel_fixer", lt: "Armatūrininkas", en: "Steel fixer", ru: "Арматурщик", nl: "Betonstaalvlechter", de: "Eisenflechter", pl: "Zbrojarz", sv: "Armerare", da: "Armeringsarbejder" },
      { slug: "insulation_worker", lt: "Izoliuotojas", en: "Insulation worker", ru: "Изолировщик", nl: "Isolatiemonteur", de: "Isolierer", pl: "Monter izolacji", sv: "Isolerare", da: "Isolatør" },
    ],
  },
  {
    key: "manufacturing",
    lt: "Gamyba",
    en: "Manufacturing",
    ru: "Производство",
    nl: "Productie",
    de: "Produktion",
    pl: "Produkcja",
    sv: "Tillverkning",
    da: "Produktion",
    types: [
      { slug: "production_worker", lt: "Gamybos darbininkas", en: "Production worker", ru: "Производственный рабочий", nl: "Productiemedewerker", de: "Produktionsmitarbeiter", pl: "Pracownik produkcji", sv: "Produktionsmedarbetare", da: "Produktionsmedarbejder" },
      { slug: "assembler", lt: "Surinkėjas", en: "Assembler", ru: "Сборщик", nl: "Monteur", de: "Monteur", pl: "Monter", sv: "Montör", da: "Montør" },
      { slug: "machine_operator", lt: "Staklių operatorius", en: "Machine operator", ru: "Оператор станка", nl: "Machinebediener", de: "Maschinenbediener", pl: "Operator maszyn", sv: "Maskinoperatör", da: "Maskinoperatør" },
      { slug: "quality_control", lt: "Kokybės kontrolierius", en: "Quality control", ru: "Контролёр качества", nl: "Kwaliteitscontroleur", de: "Qualitätsprüfer", pl: "Kontroler jakości", sv: "Kvalitetskontroll", da: "Kvalitetskontrol" },
    ],
  },
  {
    key: "warehouse_logistics",
    lt: "Sandėliai ir logistika",
    en: "Warehouse & logistics",
    ru: "Склады и логистика",
    nl: "Magazijn en logistiek",
    de: "Lager und Logistik",
    pl: "Magazyny i logistyka",
    sv: "Lager och logistik",
    da: "Lager og logistik",
    types: [
      { slug: "warehouse_worker", lt: "Sandėlio darbininkas", en: "Warehouse worker", ru: "Складской работник", nl: "Magazijnmedewerker", de: "Lagermitarbeiter", pl: "Pracownik magazynu", sv: "Lagerarbetare", da: "Lagermedarbejder" },
      { slug: "order_picker", lt: "Prekių rinkėjas", en: "Order picker", ru: "Комплектовщик", nl: "Orderpicker", de: "Kommissionierer", pl: "Kompletator", sv: "Plockare", da: "Ordreplukker" },
      { slug: "forklift_operator", lt: "Krautuvo vairuotojas", en: "Forklift operator", ru: "Водитель погрузчика", nl: "Heftruckchauffeur", de: "Staplerfahrer", pl: "Operator wózka widłowego", sv: "Truckförare", da: "Truckfører" },
      { slug: "packer", lt: "Pakuotojas", en: "Packer", ru: "Упаковщик", nl: "Inpakker", de: "Verpacker", pl: "Pakowacz", sv: "Packare", da: "Pakker" },
    ],
  },
  {
    key: "transport",
    lt: "Transportas",
    en: "Transport",
    ru: "Транспорт",
    nl: "Transport",
    de: "Transport",
    pl: "Transport",
    sv: "Transport",
    da: "Transport",
    types: [
      { slug: "delivery_driver", lt: "Pristatymo vairuotojas", en: "Delivery driver", ru: "Водитель-курьер", nl: "Bezorger", de: "Auslieferungsfahrer", pl: "Kierowca dostawczy", sv: "Budbilsförare", da: "Varebilschauffør" },
      { slug: "truck_driver_c", lt: "Sunkvežimio vairuotojas (C)", en: "Truck driver (C)", ru: "Водитель грузовика (C)", nl: "Vrachtwagenchauffeur (C)", de: "LKW-Fahrer (C)", pl: "Kierowca ciężarówki (C)", sv: "Lastbilschaufför (C)", da: "Lastbilchauffør (C)" },
      { slug: "truck_driver_ce", lt: "Vilkiko vairuotojas (CE)", en: "Truck driver (CE)", ru: "Водитель фуры (CE)", nl: "Trekkerchauffeur (CE)", de: "Sattelzugfahrer (CE)", pl: "Kierowca ciągnika siodłowego (CE)", sv: "Lastbilschaufför (CE)", da: "Lastbilchauffør (CE)" },
      { slug: "courier", lt: "Kurjeris", en: "Courier", ru: "Курьер", nl: "Koerier", de: "Kurier", pl: "Kurier", sv: "Bud", da: "Bud" },
    ],
  },
  {
    key: "agriculture",
    lt: "Žemės ūkis",
    en: "Agriculture",
    ru: "Сельское хозяйство",
    nl: "Landbouw",
    de: "Landwirtschaft",
    pl: "Rolnictwo",
    sv: "Jordbruk",
    da: "Landbrug",
    types: [
      { slug: "farm_worker", lt: "Žemės ūkio darbininkas", en: "Farm worker", ru: "Сельхозработник", nl: "Landbouwmedewerker", de: "Landarbeiter", pl: "Pracownik rolny", sv: "Lantarbetare", da: "Landbrugsmedhjælper" },
      { slug: "harvest_worker", lt: "Derliaus rinkėjas", en: "Harvest worker", ru: "Сборщик урожая", nl: "Oogstmedewerker", de: "Erntehelfer", pl: "Zbieracz plonów", sv: "Skördearbetare", da: "Høstarbejder" },
      { slug: "greenhouse_worker", lt: "Šiltnamio darbininkas", en: "Greenhouse worker", ru: "Тепличный работник", nl: "Kasmedewerker", de: "Gewächshausarbeiter", pl: "Pracownik szklarni", sv: "Växthusarbetare", da: "Gartneriarbejder" },
    ],
  },
  {
    key: "cleaning_facility",
    lt: "Valymas ir priežiūra",
    en: "Cleaning & facilities",
    ru: "Уборка и обслуживание",
    nl: "Schoonmaak en gebouwbeheer",
    de: "Reinigung und Gebäudeservice",
    pl: "Sprzątanie i utrzymanie obiektów",
    sv: "Städ och fastighetsservice",
    da: "Rengøring og ejendomsservice",
    types: [
      { slug: "cleaner", lt: "Valytojas", en: "Cleaner", ru: "Уборщик", nl: "Schoonmaker", de: "Reinigungskraft", pl: "Sprzątacz", sv: "Lokalvårdare", da: "Rengøringsassistent" },
      { slug: "industrial_cleaner", lt: "Pramoninis valytojas", en: "Industrial cleaner", ru: "Промышленный уборщик", nl: "Industrieel schoonmaker", de: "Industriereiniger", pl: "Sprzątacz przemysłowy", sv: "Industristädare", da: "Industrirengører" },
      { slug: "facility_worker", lt: "Patalpų prižiūrėtojas", en: "Facility worker", ru: "Работник по обслуживанию", nl: "Gebouwbeheerder", de: "Hausmeister", pl: "Konserwator obiektu", sv: "Fastighetsskötare", da: "Ejendomsservicemedarbejder" },
    ],
  },
  {
    key: "hospitality_food",
    lt: "Viešbučiai ir maitinimas",
    en: "Hospitality & food",
    ru: "Гостиницы и общепит",
    nl: "Horeca",
    de: "Hotel und Gastronomie",
    pl: "Hotelarstwo i gastronomia",
    sv: "Hotell, restaurang och livsmedel",
    da: "Hotel, restaurant og fødevarer",
    types: [
      { slug: "kitchen_helper", lt: "Virtuvės pagalbininkas", en: "Kitchen helper", ru: "Помощник повара", nl: "Keukenhulp", de: "Küchenhilfe", pl: "Pomoc kuchenna", sv: "Köksbiträde", da: "Køkkenmedhjælper" },
      { slug: "cook", lt: "Virėjas", en: "Cook", ru: "Повар", nl: "Kok", de: "Koch", pl: "Kucharz", sv: "Kock", da: "Kok" },
      { slug: "waiter", lt: "Padavėjas", en: "Waiter", ru: "Официант", nl: "Kelner", de: "Kellner", pl: "Kelner", sv: "Servitör", da: "Tjener" },
      { slug: "housekeeper", lt: "Kambarinė", en: "Housekeeper", ru: "Горничная", nl: "Kamermeisje", de: "Zimmermädchen", pl: "Pokojowa", sv: "Hotellstädare", da: "Stuepige" },
      { slug: "dishwasher", lt: "Indų plovėjas", en: "Dishwasher", ru: "Посудомойщик", nl: "Afwasser", de: "Spüler", pl: "Zmywacz naczyń", sv: "Diskare", da: "Opvasker" },
    ],
  },
  {
    key: "care_support",
    lt: "Slauga ir pagalba",
    en: "Care & support",
    ru: "Уход и помощь",
    nl: "Zorg en ondersteuning",
    de: "Pflege und Betreuung",
    pl: "Opieka i wsparcie",
    sv: "Vård och omsorg",
    da: "Pleje og omsorg",
    types: [
      { slug: "care_assistant", lt: "Slaugos pagalbininkas", en: "Care assistant", ru: "Помощник по уходу", nl: "Zorgassistent", de: "Pflegehelfer", pl: "Opiekun / asystent opieki", sv: "Undersköterska", da: "Plejeassistent" },
      { slug: "support_worker", lt: "Pagalbos darbuotojas", en: "Support worker", ru: "Социальный работник", nl: "Ondersteunend medewerker", de: "Betreuungskraft", pl: "Pracownik wsparcia", sv: "Stödassistent", da: "Omsorgsmedarbejder" },
      { slug: "elderly_carer", lt: "Pagyvenusių žmonių slaugytojas", en: "Elderly carer", ru: "Сиделка", nl: "Ouderenverzorger", de: "Altenpfleger", pl: "Opiekun osób starszych", sv: "Vårdbiträde inom äldreomsorgen", da: "Ældreplejer" },
    ],
  },
  {
    key: "machinery_operators",
    lt: "Technika ir operatoriai",
    en: "Machinery & operators",
    ru: "Техника и операторы",
    nl: "Machines en machinisten",
    de: "Maschinen und Bediener",
    pl: "Maszyny i operatorzy",
    sv: "Maskiner och maskinförare",
    da: "Maskiner og maskinførere",
    types: [
      { slug: "crane_operator", lt: "Krano operatorius", en: "Crane operator", ru: "Крановщик", nl: "Kraanmachinist", de: "Kranführer", pl: "Operator dźwigu", sv: "Kranförare", da: "Kranfører" },
      { slug: "excavator_operator", lt: "Ekskavatoriaus operatorius", en: "Excavator operator", ru: "Экскаваторщик", nl: "Graafmachinist", de: "Baggerfahrer", pl: "Operator koparki", sv: "Grävmaskinist", da: "Gravemaskinefører" },
      { slug: "heavy_equipment_operator", lt: "Sunkiosios technikos operatorius", en: "Heavy equipment operator", ru: "Оператор спецтехники", nl: "Machinist zwaar materieel", de: "Baumaschinenführer", pl: "Operator maszyn ciężkich", sv: "Anläggningsmaskinförare", da: "Entreprenørmaskinfører" },
    ],
  },
  // Owner P0 2026-11-12 (premium navigation, "every sector, not one trade"):
  // five sectors the profession catalogue already had people and live ads in
  // (office, retail, IT, education, beauty) but this list filed under "other".
  // Slugs and names are the catalogue's own (messages/{locale}/professions.json).
  {
    key: "office_business",
    lt: "Biuras ir verslas",
    en: "Office & business",
    ru: "Офис и бизнес",
    nl: "Kantoor en zakelijk",
    de: "Büro und Verwaltung",
    pl: "Biuro i biznes",
    sv: "Kontor och företag",
    da: "Kontor og erhverv",
    types: [
      { slug: "office_administrator", lt: "Biuro administratorius", en: "Office administrator", ru: "Офисный администратор", nl: "Officemanager", de: "Büroadministrator", pl: "Administrator biura", sv: "Kontorsadministratör", da: "Kontoradministrator" },
      { slug: "receptionist", lt: "Registratorius", en: "Receptionist", ru: "Администратор ресепшн", nl: "Receptionist", de: "Empfangsmitarbeiter", pl: "Recepcjonista", sv: "Receptionist", da: "Receptionist" },
      { slug: "recruiter", lt: "Personalo atrankos specialistas", en: "Recruiter", ru: "Рекрутер", nl: "Recruiter", de: "Recruiter", pl: "Rekruter", sv: "Rekryterare", da: "Rekrutteringskonsulent" },
      { slug: "translator", lt: "Vertėjas", en: "Translator", ru: "Переводчик", nl: "Vertaler", de: "Übersetzer", pl: "Tłumacz", sv: "Översättare", da: "Oversætter" },
      { slug: "call_centre_agent", lt: "Skambučių centro operatorius", en: "Call centre agent", ru: "Оператор колл-центра", nl: "Callcentermedewerker", de: "Callcenter-Agent", pl: "Konsultant call center", sv: "Callcentermedarbetare", da: "Callcentermedarbejder" },
      { slug: "customer_service_specialist", lt: "Klientų aptarnavimo specialistas", en: "Customer service specialist", ru: "Специалист по обслуживанию клиентов", nl: "Klantenservicespecialist", de: "Kundenservice-Spezialist", pl: "Specjalista obsługi klienta", sv: "Kundtjänstmedarbetare", da: "Kundeservicemedarbejder" },
    ],
  },
  {
    key: "retail_sales",
    lt: "Prekyba ir pardavimai",
    en: "Retail & sales",
    ru: "Торговля и продажи",
    nl: "Detailhandel en verkoop",
    de: "Handel und Verkauf",
    pl: "Handel i sprzedaż",
    sv: "Handel och försäljning",
    da: "Handel og salg",
    types: [
      { slug: "sales_assistant", lt: "Pardavėjas konsultantas", en: "Sales assistant", ru: "Продавец-консультант", nl: "Verkoopmedewerker", de: "Verkäufer", pl: "Sprzedawca", sv: "Butikssäljare", da: "Butiksassistent" },
      { slug: "merchandiser", lt: "Prekių išdėliotojas", en: "Merchandiser", ru: "Мерчандайзер", nl: "Merchandiser", de: "Merchandiser", pl: "Merchandiser", sv: "Merchandiser", da: "Merchandiser" },
    ],
  },
  {
    key: "it_digital",
    lt: "IT ir skaitmeninės paslaugos",
    en: "IT & digital",
    ru: "IT и цифровые услуги",
    nl: "IT en digitaal",
    de: "IT und Digitales",
    pl: "IT i usługi cyfrowe",
    sv: "IT och digitala tjänster",
    da: "IT og digitale tjenester",
    types: [
      { slug: "software_developer", lt: "Programuotojas", en: "Software developer", ru: "Программист", nl: "Softwareontwikkelaar", de: "Softwareentwickler", pl: "Programista", sv: "Mjukvaruutvecklare", da: "Softwareudvikler" },
    ],
  },
  {
    key: "education_training",
    lt: "Švietimas ir mokymai",
    en: "Education & training",
    ru: "Образование и обучение",
    nl: "Onderwijs en training",
    de: "Bildung und Schulung",
    pl: "Edukacja i szkolenia",
    sv: "Utbildning och kurser",
    da: "Uddannelse og kurser",
    types: [
      { slug: "teacher", lt: "Mokytojas", en: "Teacher", ru: "Преподаватель", nl: "Leraar", de: "Lehrer", pl: "Nauczyciel", sv: "Lärare", da: "Lærer" },
    ],
  },
  {
    key: "beauty_personal",
    lt: "Grožis ir asmens priežiūra",
    en: "Beauty & personal care",
    ru: "Красота и уход",
    nl: "Schoonheid en verzorging",
    de: "Schönheit und Körperpflege",
    pl: "Uroda i pielęgnacja",
    sv: "Skönhet och personlig vård",
    da: "Skønhed og personlig pleje",
    types: [
      { slug: "hairdresser", lt: "Kirpėjas", en: "Hairdresser", ru: "Парикмахер", nl: "Kapper", de: "Friseur", pl: "Fryzjer", sv: "Frisör", da: "Frisør" },
      { slug: "barber", lt: "Barberis", en: "Barber", ru: "Барбер", nl: "Barbier", de: "Barbier", pl: "Barber", sv: "Barberare", da: "Barber" },
      { slug: "nail_technician", lt: "Manikiūrininkas", en: "Nail technician", ru: "Мастер маникюра", nl: "Nagelstylist", de: "Nageldesigner", pl: "Stylista paznokci", sv: "Nagelterapeut", da: "Negletekniker" },
    ],
  },
  {
    key: "other",
    lt: "Kiti darbai",
    en: "Other work",
    ru: "Другая работа",
    nl: "Overig werk",
    de: "Sonstige Arbeit",
    pl: "Inne prace",
    sv: "Övrigt arbete",
    da: "Andet arbejde",
    types: [
      { slug: "other_general", lt: "Kita / pagalbinis darbas", en: "Other / general work", ru: "Другая / подсобная работа", nl: "Overig / hulpwerk", de: "Sonstiges / Hilfsarbeit", pl: "Inne / prace pomocnicze", sv: "Övrigt / allmänt arbete", da: "Andet / alment arbejde" },
    ],
  },
];

/** Resolve a label for a UI locale.
 *
 *  2026-09-20 locale-leak fix: NL and DE have been ACTIVE UI locales since
 *  2026-07-11, but this resolver had no branch for them, so every Dutch and
 *  German visitor was served the LITHUANIAN sector / work-type names in the
 *  worker-intake and company-need selects. (The unused closed
 *  `WorkLocale = "lt" | "en" | "ru" | "nl" | "de"` type, which had already
 *  forgotten PL, is gone.) A locale with no curated label column — e.g. one
 *  activated later — reads ENGLISH, never another reader's Lithuanian. */
function pick(label: WorkLabel, locale: string): string {
  if (locale === "lt") return label.lt;
  if (locale === "ru") return label.ru;
  if (locale === "nl") return label.nl;
  if (locale === "de") return label.de;
  if (locale === "pl") return label.pl;
  if (locale === "sv") return label.sv;
  if (locale === "da") return label.da;
  return label.en;
}

export interface WorkCategoryOptionGroup {
  readonly key: WorkCategoryKey;
  readonly sector: string;
  readonly options: readonly { readonly slug: string; readonly label: string }[];
}

/** Build locale-aware, sector-grouped options for a native <select> with
 *  <optgroup>. Used by the worker intake and company need forms. */
export function buildWorkCategoryOptions(locale: string): WorkCategoryOptionGroup[] {
  return WORK_CATEGORIES.map((c) => ({
    key: c.key,
    sector: pick(c, locale),
    options: c.types.map((t) => ({ slug: t.slug, label: pick(t, locale) })),
  }));
}

/** Every valid work-type slug (flattened). Backward-compatible superset of the
 *  former construction-only list. */
export const ALL_WORK_TYPE_SLUGS: readonly string[] = WORK_CATEGORIES.flatMap((c) =>
  c.types.map((t) => t.slug),
);

/** Whether a slug is a known work type (for validating stored values). */
export function isWorkTypeSlug(slug: string): boolean {
  return ALL_WORK_TYPE_SLUGS.includes(slug);
}

/** The construction-sector work-type slugs (config-derived, single source). */
export const CONSTRUCTION_WORK_TYPE_SLUGS: readonly string[] =
  WORK_CATEGORIES.find((c) => c.key === "construction")?.types.map((t) => t.slug) ?? [];

/** Whether a submitted `profession` slug is a construction-sector work type.
 *  Used only to decide whether the public /company-need response shows the
 *  honest LT/PL partner-company fallback route (copy-only; no behavior change). */
export function isConstructionWorkType(slug: string | undefined | null): boolean {
  return !!slug && CONSTRUCTION_WORK_TYPE_SLUGS.includes(slug);
}

/** Tiered global country model (PR-G — global location model):
 *
 *  - `ACTIVE_MARKETS` — the ISO-3166 alpha-2 markets the platform actively
 *    serves today (Baltic + Northern Europe core, the 2026-07-17 open markets
 *    GE/BE/FR/ES/AT/CH, and the 2026-07 US market). Used as the allowed
 *    country set for structured demand intake; display names come from the
 *    `labourMarket.countryNames` i18n catalogue. The DB column behind demand
 *    intake (`customer_requests.country`) is free text — no CHECK constraint —
 *    so this list needs no migration.
 *  - `ALL_ISO_COUNTRIES` (re-exported from lib/location/country-model) — every
 *    officially assigned ISO country; the model supports all of them, nothing
 *    may assume Europe or default to Lithuania.
 */
export { ALL_ISO_COUNTRIES, isIsoCountry } from "@/lib/location/country-model";

export const ACTIVE_MARKETS = [
  "LT", "LV", "EE", "PL", "DE", "NL", "DK", "NO", "SE", "FI",
  "GE", "BE", "FR", "ES", "AT", "CH", "US",
] as const;

/** Back-compat alias — existing imports keep working; new code should prefer
 *  the explicit tier name `ACTIVE_MARKETS`. */
export const MARKET_COUNTRIES = ACTIVE_MARKETS;
export type MarketCountry = (typeof ACTIVE_MARKETS)[number];
export function isMarketCountry(code: string): code is MarketCountry {
  return (ACTIVE_MARKETS as readonly string[]).includes(code);
}

/** Locale-aware slug → label map for every work type. Used where a stored
 *  `profession` slug must be rendered (e.g. the operator candidate pool). */
export function buildWorkTypeLabelMap(locale: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of WORK_CATEGORIES) {
    for (const t of c.types) out[t.slug] = pick(t, locale);
  }
  return out;
}
