/**
 * Curated command / action registry — the ONLY data source of the dashboard
 * command finder (WAGON 3, Commercial Readiness & Human Usability Train).
 *
 * A user types a normal word ("cv", "kortelė", "žurnalas", "brigada",
 * "paklausa", "kainos", "gdpr" …) and gets a short list of links to the
 * right EXISTING surface. Design contract:
 *
 *  - Pure data + pure matching. No AI, no external search provider, no
 *    fuzzy-search dependency — deterministic in-house scoring over labels +
 *    synonyms in the viewer's active locale, with an EN fallback. Ranking
 *    (unified-text-navigation v1): exact label > label prefix > synonym
 *    exact > synonym prefix > substring > all-tokens-prefix > bounded
 *    typo tolerance (in-house Damerau-Levenshtein, distance ≤1 for tokens
 *    ≥5 chars, ≤2 for tokens ≥8 chars). Same order every time — ties keep
 *    catalogue order. Object search (dashboard-search-model) reuses the
 *    SAME text-matching truth via `queryMatchesText`.
 *  - Every route points at a REAL page that exists today. Dashboard routes
 *    are REAL_LAUNCH_SURFACE in the route truth map (or INTERNAL_ADMIN for
 *    the single audience:"admin" entry). No GATED_PREVIEW, no
 *    DUPLICATE_DRIFT, no REDIRECT_STUB, no dead route, no invented page.
 *    The guard test (lib/guards/command-finder.test.ts) enforces this
 *    against the app tree on every run.
 *  - No payment / checkout action. /pricing is the honest marketing
 *    explanation page only (payment provider stays disconnected).
 *  - Audience is a DISPLAY convenience, never a security boundary — every
 *    destination page keeps enforcing its own auth / role / superadmin
 *    gates server-side. "admin" entries surface only for admin viewers.
 *
 * WAGON 10 (shipped): the "recruiter help", "accounting help" and
 * "legal help" terms route to the REAL typed help-request panel on the
 * company workspace, where submitting creates an internal
 * customer_requests record reviewed by a human (owner lock #1 flipped
 * together with command-finder.test.ts). Ids and synonyms stayed stable;
 * labels moved from "(information)" to truthful request-action phrasing.
 *
 * Control room PR B: entries whose destination is a dashboard MODULE now
 * resolve their route through the one module registry
 * (lib/dashboard/dashboard-module-registry.ts → getModuleRoute), so the
 * finder can never drift to a different route than the control-room grid
 * and the nav. Non-module destinations (marketing/legal pages, admin,
 * anchors like the demand intake) keep their literal routes.
 */

import type { ActiveLocale } from "@/lib/i18n/config";
import { getModuleRoute } from "@/lib/dashboard/dashboard-module-registry";

export type CommandAudience = "public" | "worker" | "company" | "admin";

export type CommandEntry = {
  /** Stable id (telemetry / tests / React keys). */
  id: string;
  /** User-facing label per ACTIVE locale (lt/en/ru). */
  labels: Readonly<Record<ActiveLocale, string>>;
  /** Search terms per ACTIVE locale. Lithuanian terms matter most — they
   *  are what a worker on a site actually types. */
  synonyms: Readonly<Record<ActiveLocale, readonly string[]>>;
  /** Locale-prefix-free app route. MUST resolve to an existing page. */
  route: string;
  /**
   * Who the result is useful for. Semantics (display-only filter):
   *  - "public"  — every finder viewer (the finder ships only inside the
   *                authenticated dashboard; marketing/legal routes are
   *                additionally reachable logged-out);
   *  - "worker"  — shown when the viewer has the worker role (looking for
   *                work). A person's OWN record — journal, CV, skills,
   *                experience — is "public": it belongs to every signed-in
   *                person whatever role they hold (owner 2026-12-10);
   *  - "company" — shown when the viewer has the company or agency role;
   *  - "admin"   — shown ONLY for admin viewers (server-derived signal).
   */
  audience: CommandAudience;
};

export const COMMAND_REGISTRY: readonly CommandEntry[] = [
  // ── Person / worker surfaces ──────────────────────────────────────────
  {
    id: "commercial",
    route: "/dashboard/commercial",
    audience: "public",
    labels: {
      en: "Commercial (proposals, contracts)",
      lt: "Komercija (pasiūlymai, sutartys)",
      ru: "Коммерция (предложения, договоры)",
      nl: "Commercieel (offertes, contracten)",
      de: "Kommerziell (Angebote, Verträge)",
      pl: "Komercja (oferty, umowy)",
      sv: "Affärer (offerter, avtal)",
      da: "Kommercielt (tilbud, kontrakter)",
    },
    synonyms: {
      en: ["proposal", "quote", "contract", "crm", "commercial", "deal"],
      lt: ["pasiūlymas", "sutartis", "komercija", "sandoris"],
      ru: ["предложение", "договор", "коммерция", "сделка", "crm"],
      nl: ["offerte", "contract", "commercieel", "deal"],
      de: ["angebot", "vertrag", "kommerziell", "deal"],
      pl: ["oferta", "umowa", "komercja", "kontrakt", "crm"],
      sv: ["offert", "avtal", "kontrakt", "affär", "affärer", "crm", "anbud"],
      da: ["tilbud", "kontrakt", "kontrakter", "aftale", "aftaler", "crm", "bud"],
    },
  },
  {
    id: "assets",
    route: "/dashboard/assets",
    audience: "public",
    labels: {
      en: "Assets & logistics",
      lt: "Turtas ir logistika",
      ru: "Активы и логистика",
      nl: "Middelen & logistiek",
      de: "Betriebsmittel & Logistik",
      pl: "Zasoby i logistyka",
      sv: "Tillgångar och logistik",
      da: "Aktiver og logistik",
    },
    synonyms: {
      en: ["assets", "tools", "equipment", "vehicles", "logistics", "issue", "return"],
      lt: ["turtas", "įrankiai", "įranga", "transportas", "logistika"],
      ru: ["активы", "инструменты", "оборудование", "транспорт", "логистика"],
      nl: ["middelen", "gereedschap", "uitrusting", "voertuigen", "logistiek"],
      de: ["betriebsmittel", "werkzeuge", "ausrüstung", "fahrzeuge", "logistik"],
      pl: ["zasoby", "narzędzia", "sprzęt", "pojazdy", "logistyka"],
      sv: ["tillgångar", "verktyg", "utrustning", "fordon", "logistik", "utlämning", "återlämning"],
      da: ["aktiver", "værktøj", "udstyr", "køretøjer", "logistik", "udlevering", "returnering"],
    },
  },
  {
    // Work hours — the day / week / timesheet page. It had no entry, so quick
    // search answered "valandos" with "nothing found" while the page existed
    // (production audit 2026-10-22).
    id: "hours",
    route: "/dashboard/hours",
    audience: "public",
    labels: {
      en: "Work hours",
      lt: "Darbo valandos",
      ru: "Рабочие часы",
      nl: "Werkuren",
      de: "Arbeitsstunden",
      pl: "Godziny pracy",
      sv: "Arbetstid",
      da: "Arbejdstid",
    },
    synonyms: {
      en: ["hours", "work hours", "timesheet", "time tracking", "worked hours"],
      lt: ["valandos", "darbo valandos", "valandų apskaita", "darbo laikas", "tabelis", "žiniaraštis"],
      ru: ["часы", "рабочие часы", "табель", "учёт времени", "отработанные часы"],
      nl: ["uren", "werkuren", "urenregistratie", "urenstaat", "gewerkte uren"],
      de: ["stunden", "arbeitsstunden", "stundenzettel", "zeiterfassung", "arbeitszeit"],
      pl: ["godziny", "godziny pracy", "ewidencja czasu", "karta czasu pracy", "przepracowane godziny"],
      sv: ["timmar", "arbetstid", "arbetade timmar", "tidrapport", "tidrapportering", "stämpla"],
      da: ["timer", "arbejdstid", "arbejdstimer", "timeseddel", "tidsregistrering", "stempel ind"],
    },
  },
  {
    id: "absences",
    route: "/dashboard/absences",
    audience: "public",
    labels: {
      en: "Leave & absence",
      lt: "Atostogos ir nebuvimas",
      ru: "Отпуска и отсутствия",
      nl: "Verlof & afwezigheid",
      de: "Urlaub & Abwesenheit",
      pl: "Urlopy i nieobecności",
      sv: "Ledighet och frånvaro",
      da: "Ferie og fravær",
    },
    synonyms: {
      en: ["leave", "holiday", "time off", "absence", "sick leave", "vacation"],
      lt: ["atostogos", "nebuvimas", "nedarbingumas", "laisvadienis"],
      ru: ["отпуск", "отсутствие", "больничный", "выходной"],
      nl: ["verlof", "vakantie", "afwezigheid", "ziekteverlof"],
      de: ["urlaub", "abwesenheit", "krankheit", "freistellung"],
      pl: ["urlop", "nieobecność", "zwolnienie", "wolne", "chorobowe"],
      sv: ["ledighet", "semester", "frånvaro", "sjukfrånvaro", "sjuk", "ledig", "vab"],
      da: ["fravær", "ferie", "sygefravær", "syg", "fri", "orlov", "barns sygedag"],
    },
  },
  {
    id: "listings",
    route: "/dashboard/listings",
    audience: "public",
    labels: {
      en: "Marketplace listings",
      lt: "Skelbimai (ištekliai)",
      ru: "Объявления (ресурсы)",
      nl: "Marktplaats-advertenties",
      de: "Marktplatz-Anzeigen",
      pl: "Ogłoszenia (zasoby)",
      sv: "Marknadsplatsannonser",
      da: "Annoncer på markedspladsen",
    },
    synonyms: {
      en: ["marketplace", "listings", "rental", "accommodation", "housing", "premises", "vehicle", "tools", "equipment", "machinery"],
      lt: ["skelbimai", "nuoma", "būstas", "apgyvendinimas", "patalpos", "transportas", "įranga", "technika", "įrankiai"],
      ru: ["маркетплейс", "объявления", "аренда", "жильё", "помещения", "транспорт", "оборудование", "техника", "инструменты"],
      nl: ["marktplaats", "advertenties", "huur", "huisvesting", "bedrijfsruimte", "voertuig", "gereedschap", "uitrusting", "machines"],
      de: ["marktplatz", "anzeigen", "miete", "unterkunft", "räume", "fahrzeug", "werkzeuge", "ausrüstung", "maschinen"],
      pl: [
        "ogłoszenia",
        "wynajem",
        "zakwaterowanie",
        "lokal",
        "sprzęt",
        "maszyny",
      ],
      sv: [
        "marknadsplats",
        "annonser",
        "uthyrning",
        "boende",
        "bostad",
        "lokaler",
        "fordon",
        "verktyg",
        "maskiner",
      ],
      da: ["markedsplads", "annoncer", "udlejning", "bolig", "lokaler", "køretøjer", "værktøj", "maskiner"],
    },
  },
  {
    id: "profile",
    route: getModuleRoute("profile"),
    audience: "public",
    labels: {
      en: "My profile",
      lt: "Mano profilis",
      ru: "Мой профиль",
      nl: "Mijn profiel",
      de: "Mein Profil",
      pl: "Mój profil",
      sv: "Min profil",
      da: "Min profil",
    },
    synonyms: {
      en: ["profile", "my page", "identity"],
      lt: ["profilis", "mano puslapis", "anketa"],
      ru: ["профиль", "анкета", "моя страница"],
      nl: ["profiel", "mijn pagina", "mijn gegevens"],
      de: ["profil", "meine seite", "persönliche daten"],
      pl: ["profil", "moja strona", "tożsamość"],
      sv: ["profil", "min profil", "min sida", "identitet"],
      da: ["profil", "min profil", "min side", "identitet"],
    },
  },
  {
    id: "player_card",
    // Canonical professional-card home is the profile (the old /dashboard/player-card
    // route is a REDIRECT_STUB — we link the real destination directly).
    route: "/dashboard/profile",
    audience: "public",
    labels: {
      en: "Professional profile (work card)",
      lt: "Profesinė kortelė (darbo kortelė)",
      ru: "Профессиональная карточка (рабочая карточка)",
      nl: "Professionele kaart (werkkaart)",
      de: "Berufskarte (Arbeitskarte)",
      pl: "Karta zawodowa (karta pracy)",
      sv: "Yrkesprofil (arbetskort)",
      da: "Fagprofil (arbejdskort)",
    },
    synonyms: {
      en: ["professional profile", "work card", "card"],
      lt: ["kortelė", "profesinė kortelė", "darbo kortelė"],
      ru: ["карточка", "профессиональная карточка", "рабочая карточка"],
      nl: ["professionele kaart", "werkkaart", "kaart"],
      de: ["berufskarte", "arbeitskarte", "karte"],
      pl: ["karta zawodowa", "karta pracy", "karta"],
      sv: ["yrkesprofil", "arbetskort", "kort", "visitkort"],
      da: ["fagprofil", "arbejdskort", "kort", "visitkort"],
    },
  },
  {
    id: "cv",
    route: "/cv",
    audience: "public",
    labels: {
      en: "CV (print / export)",
      lt: "CV (gyvenimo aprašymas)",
      ru: "CV (резюме)",
      nl: "CV (afdrukken / exporteren)",
      de: "Lebenslauf (drucken / exportieren)",
      pl: "CV (druk / eksport)",
      sv: "CV (skriv ut / exportera)",
      da: "CV (udskriv / eksportér)",
    },
    synonyms: {
      en: ["cv", "resume", "curriculum vitae", "print cv", "create cv"],
      lt: ["cv", "gyvenimo aprašymas", "spausdinti cv", "sukurti cv"],
      ru: ["резюме", "cv", "печать резюме", "создать резюме"],
      nl: ["cv", "curriculum vitae", "cv afdrukken", "cv maken"],
      de: ["lebenslauf", "cv", "lebenslauf drucken", "lebenslauf erstellen"],
      pl: ["cv", "życiorys", "curriculum vitae", "drukuj cv", "stwórz cv"],
      sv: ["cv", "meritförteckning", "levande cv", "skriv ut cv", "skapa cv", "ladda ner cv"],
      da: ["cv", "levende cv", "udskriv cv", "lav cv", "opret cv", "download cv"],
    },
  },
  // "Pridėti patirtį" — experience lives on the profile (the journal feeds
  // it with evidence). The finder answers the owner phrase with the surface
  // where experience is actually edited — no new page invented.
  {
    id: "add_experience",
    route: getModuleRoute("profile"),
    audience: "public",
    labels: {
      en: "Add experience (profile)",
      lt: "Pridėti patirtį (profilyje)",
      ru: "Добавить опыт (в профиле)",
      nl: "Ervaring toevoegen (profiel)",
      de: "Erfahrung hinzufügen (Profil)",
      pl: "Dodaj doświadczenie (profil)",
      sv: "Lägg till erfarenhet (profil)",
      da: "Tilføj erfaring (profil)",
    },
    synonyms: {
      en: ["add experience", "experience", "work history"],
      lt: ["pridėti patirtį", "patirtis", "darbo patirtis"],
      ru: ["добавить опыт", "опыт", "опыт работы"],
      nl: ["ervaring toevoegen", "ervaring", "werkervaring"],
      de: ["erfahrung hinzufügen", "erfahrung", "berufserfahrung"],
      pl: ["dodaj doświadczenie", "doświadczenie", "historia pracy"],
      sv: ["lägg till erfarenhet", "erfarenhet", "arbetslivserfarenhet", "tidigare jobb"],
      da: ["tilføj erfaring", "erfaring", "erhvervserfaring", "tidligere job"],
    },
  },
  {
    id: "work_journal",
    route: getModuleRoute("journal"),
    audience: "public",
    labels: {
      en: "Work journal",
      lt: "Darbo žurnalas",
      ru: "Рабочий журнал",
      nl: "Werkdagboek",
      de: "Arbeitsjournal",
      pl: "Dziennik pracy",
      sv: "Arbetsjournal",
      da: "Arbejdsjournal",
    },
    synonyms: {
      en: ["journal", "diary", "log work", "record work"],
      lt: ["žurnalas", "darbo žurnalas", "užrašyti darbą", "dienynas"],
      ru: ["журнал", "дневник", "записать работу"],
      nl: ["dagboek", "werkdagboek", "logboek", "werk vastleggen"],
      de: ["journal", "arbeitsjournal", "tagebuch", "arbeit erfassen"],
      pl: ["dziennik", "dziennik pracy", "zapisz pracę", "raport dnia"],
      sv: ["arbetsjournal", "journal", "dagbok", "logga arbete", "registrera arbete"],
      da: ["arbejdsjournal", "journal", "dagbog", "arbejdsdagbog", "registrer arbejde", "log arbejde"],
    },
  },
  // Photo report = a work JOURNAL entry mode (owner clarification 2026-07-05,
  // browser-smoke finding) — NOT a separate system. The finder must answer
  // "foto ataskaita / foto report" with the journal, where the mode lives.
  {
    id: "photo_report",
    route: getModuleRoute("journal"),
    audience: "public",
    labels: {
      en: "Photo report (work journal)",
      lt: "Foto ataskaita (darbo žurnale)",
      ru: "Фотоотчёт (журнал работ)",
      nl: "Fotoverslag (werkdagboek)",
      de: "Fotobericht (Arbeitsjournal)",
      pl: "Raport zdjęciowy (dziennik pracy)",
      sv: "Fotorapport (arbetsjournal)",
      da: "Fotorapport (arbejdsjournal)",
    },
    synonyms: {
      en: ["photo report", "work photos", "photo entry"],
      lt: ["foto ataskaita", "foto report", "darbų nuotraukos", "nuotraukų ataskaita"],
      ru: ["фотоотчёт", "фото отчет", "рабочие фото"],
      nl: ["fotoverslag", "foto rapport", "werkfoto's"],
      de: ["fotobericht", "fotoreport", "arbeitsfotos"],
      pl: ["raport zdjęciowy", "zdjęcia z pracy", "wpis ze zdjęciem"],
      sv: ["fotorapport", "arbetsfoton", "bilder", "foto", "fotopost"],
      da: ["fotorapport", "arbejdsfotos", "billeder", "foto", "fotopost"],
    },
  },
  // Work gallery = the manager-side read of those SAME journal photos on the
  // project pages (WAGON 8) — one photo system, two honest surfaces.
  {
    id: "work_gallery",
    // Control room PR G: projects is now a dashboard module — every entry
    // whose destination is the projects surface resolves through the one
    // module registry (route-drift killer).
    route: getModuleRoute("projects"),
    audience: "company",
    labels: {
      en: "Work gallery (project photo reports)",
      lt: "Darbų galerija (projekto foto ataskaitos)",
      ru: "Галерея работ (фотоотчёты проекта)",
      nl: "Werkgalerij (projectfotoverslagen)",
      de: "Arbeitsgalerie (Projekt-Fotoberichte)",
      pl: "Galeria prac (raporty zdjęciowe projektów)",
      sv: "Arbetsgalleri (projektets fotorapporter)",
      da: "Arbejdsgalleri (projektets fotorapporter)",
    },
    synonyms: {
      en: ["gallery", "work gallery", "project photos"],
      lt: ["galerija", "darbų galerija", "projekto nuotraukos"],
      ru: ["галерея", "галерея работ", "фото проекта"],
      nl: ["galerij", "werkgalerij", "projectfoto's"],
      de: ["galerie", "arbeitsgalerie", "projektfotos"],
      pl: ["galeria", "galeria prac", "zdjęcia projektu"],
      sv: ["galleri", "arbetsgalleri", "projektfoton"],
      da: ["galleri", "arbejdsgalleri", "projektfotos"],
    },
  },
  {
    id: "skills",
    // Skills live on the profile (journal feeds them) — no separate page.
    route: getModuleRoute("profile"),
    audience: "public",
    labels: {
      en: "Skills",
      lt: "Įgūdžiai",
      ru: "Навыки",
      nl: "Vaardigheden",
      de: "Fähigkeiten",
      pl: "Umiejętności",
      sv: "Färdigheter",
      da: "Færdigheder",
    },
    synonyms: {
      en: ["skills", "abilities", "competences"],
      lt: ["įgūdžiai", "gebėjimai", "kompetencijos"],
      ru: ["навыки", "умения", "компетенции"],
      nl: ["vaardigheden", "skills", "competenties"],
      de: ["fähigkeiten", "kompetenzen", "qualifikationen"],
      pl: ["umiejętności", "kompetencje", "zdolności"],
      sv: ["färdigheter", "kompetenser", "kunskaper", "förmågor"],
      da: ["færdigheder", "kompetencer", "kundskaber", "evner"],
    },
  },
  {
    id: "find_work",
    route: getModuleRoute("opportunities"),
    audience: "worker",
    labels: {
      en: "Find work (opportunities)",
      lt: "Rasti darbą (galimybės)",
      ru: "Найти работу (возможности)",
      nl: "Werk vinden (kansen)",
      de: "Arbeit finden (Angebote)",
      pl: "Znajdź pracę (możliwości)",
      sv: "Hitta arbete (möjligheter)",
      da: "Find arbejde (muligheder)",
    },
    synonyms: {
      en: ["job", "work", "find work", "vacancies", "opportunities", "job opportunities"],
      lt: ["darbas", "darbo paieška", "pasiūlymai", "galimybės", "darbo galimybės"],
      ru: ["работа", "вакансии", "поиск работы", "возможности работы"],
      nl: ["werk", "baan", "vacatures", "werk zoeken", "kansen", "werkkansen"],
      de: ["arbeit", "job", "stellenangebote", "arbeit suchen", "jobangebote"],
      pl: ["praca", "znajdź pracę", "oferty pracy", "wakaty", "możliwości"],
      sv: ["jobb", "arbete", "hitta jobb", "hitta arbete", "lediga jobb", "platsannonser", "möjligheter"],
      da: ["job", "arbejde", "find job", "find arbejde", "ledige job", "jobannoncer", "muligheder"],
    },
  },
  // "Paraiškos / susidomėjimai" — the worker's expressions of interest live
  // on the opportunities board (express / withdraw / honest company-response
  // status). Links the list surface where the user picks the object —
  // object-specific actions stay on the page itself.
  {
    id: "interests",
    route: getModuleRoute("opportunities"),
    audience: "worker",
    labels: {
      en: "Applications & interests",
      lt: "Paraiškos ir susidomėjimai",
      ru: "Заявки и отклики",
      nl: "Aanmeldingen en interesses",
      de: "Bewerbungen und Interessen",
      pl: "Aplikacje i zainteresowania",
      sv: "Ansökningar och intressen",
      da: "Ansøgninger og interesser",
    },
    synonyms: {
      en: ["applications", "interests", "expressed interest", "my applications"],
      lt: ["paraiškos", "susidomėjimai", "pareikšti susidomėjimą", "mano paraiškos"],
      ru: ["заявки", "отклики", "интерес", "мои заявки"],
      nl: ["aanmeldingen", "interesses", "interesse tonen", "mijn aanmeldingen"],
      de: ["bewerbungen", "interessen", "interesse zeigen", "meine bewerbungen"],
      pl: ["aplikacje", "zainteresowania", "moje aplikacje", "zgłoszenia"],
      sv: ["ansökningar", "intressen", "intresseanmälan", "mina ansökningar", "sökt"],
      da: ["ansøgninger", "interesser", "interessetilkendegivelse", "mine ansøgninger", "søgt"],
    },
  },
  // Transport / tools / accommodation are honest work-condition fields on
  // the opportunities surface — not separate products. Linking them there
  // is the closest real answer to what the user is asking about.
  {
    id: "transport",
    route: getModuleRoute("opportunities"),
    audience: "worker",
    labels: {
      en: "Transport (work conditions)",
      lt: "Transportas (darbo sąlygos)",
      ru: "Транспорт (условия работы)",
      nl: "Vervoer (werkomstandigheden)",
      de: "Transport (Arbeitsbedingungen)",
      pl: "Transport (warunki pracy)",
      sv: "Transport (arbetsvillkor)",
      da: "Transport (arbejdsvilkår)",
    },
    synonyms: {
      en: ["transport", "travel", "commute"],
      lt: ["transportas", "kelionė", "pavėžėjimas"],
      ru: ["транспорт", "проезд"],
      nl: ["vervoer", "transport", "reizen", "woon-werkverkeer"],
      de: ["transport", "anfahrt", "fahrt", "pendeln"],
      pl: ["transport", "dojazd", "podróż"],
      sv: ["transport", "resor", "pendling", "resa till jobbet"],
      da: ["transport", "rejser", "pendling", "transport til arbejde"],
    },
  },
  {
    id: "tools",
    route: getModuleRoute("opportunities"),
    audience: "worker",
    labels: {
      en: "Tools & equipment (work conditions)",
      lt: "Įrankiai ir įranga (darbo sąlygos)",
      ru: "Инструменты и оборудование (условия работы)",
      nl: "Gereedschap en uitrusting (werkomstandigheden)",
      de: "Werkzeuge und Ausrüstung (Arbeitsbedingungen)",
      pl: "Narzędzia i sprzęt (warunki pracy)",
      sv: "Verktyg och utrustning (arbetsvillkor)",
      da: "Værktøj og udstyr (arbejdsvilkår)",
    },
    synonyms: {
      en: ["tools", "equipment"],
      lt: ["įrankiai", "įranga"],
      ru: ["инструменты", "оборудование"],
      nl: ["gereedschap", "uitrusting", "materiaal"],
      de: ["werkzeug", "werkzeuge", "ausrüstung", "geräte"],
      pl: ["narzędzia", "sprzęt"],
      sv: ["verktyg", "utrustning", "arbetsverktyg"],
      da: ["værktøj", "udstyr", "arbejdsværktøj"],
    },
  },
  {
    id: "accommodation",
    route: getModuleRoute("opportunities"),
    audience: "worker",
    labels: {
      en: "Accommodation (work conditions)",
      lt: "Apgyvendinimas (darbo sąlygos)",
      ru: "Проживание (условия работы)",
      nl: "Huisvesting (werkomstandigheden)",
      de: "Unterkunft (Arbeitsbedingungen)",
      pl: "Zakwaterowanie (warunki pracy)",
      sv: "Boende (arbetsvillkor)",
      da: "Bolig (arbejdsvilkår)",
    },
    synonyms: {
      en: ["accommodation", "housing", "lodging"],
      lt: ["apgyvendinimas", "būstas"],
      ru: ["проживание", "жильё", "жилье"],
      nl: ["huisvesting", "woning", "accommodatie", "onderdak"],
      de: ["unterkunft", "wohnung", "wohnen"],
      pl: ["zakwaterowanie", "nocleg", "mieszkanie"],
      sv: ["boende", "bostad", "logi", "övernattning"],
      da: ["bolig", "indkvartering", "logi", "overnatning"],
    },
  },

  // ── Company / organisation surfaces ───────────────────────────────────
  {
    id: "team_brigade",
    route: getModuleRoute("company"),
    audience: "company",
    labels: {
      en: "Team & brigades (company workspace)",
      lt: "Komanda ir brigados (įmonės erdvė)",
      ru: "Команда и бригады (пространство компании)",
      nl: "Team en ploegen (bedrijfsomgeving)",
      de: "Team und Kolonnen (Firmenbereich)",
      pl: "Zespół i brygady (przestrzeń firmy)",
      sv: "Team och arbetslag (företagets arbetsyta)",
      da: "Teams og sjak (virksomhedens arbejdsområde)",
    },
    synonyms: {
      en: ["team", "brigade", "crew", "company", "workers list"],
      lt: ["komanda", "brigada", "įmonė", "darbuotojų sąrašas"],
      ru: ["команда", "бригада", "компания"],
      nl: ["team", "ploeg", "brigade", "bedrijf", "medewerkerslijst"],
      de: ["team", "kolonne", "brigade", "firma", "mitarbeiterliste"],
      pl: ["zespół", "brygada", "ekipa", "firma", "lista pracowników"],
      sv: ["team", "arbetslag", "lag", "företag", "medarbetare", "personallista"],
      da: ["team", "sjak", "hold", "virksomhed", "medarbejdere", "personaleliste"],
    },
  },
  {
    id: "workforce_planning",
    // Labour Market OS P10: the workforce-planning zone inside the company
    // workspace (upcoming work vs. capacity, gaps, risk date).
    route: getModuleRoute("workforce_planning"),
    audience: "company",
    labels: {
      en: "Workforce planning",
      lt: "Darbo jėgos planavimas",
      ru: "Планирование персонала",
      nl: "Personeelsplanning",
      de: "Personalplanung",
      pl: "Planowanie kadr",
      sv: "Personalplanering",
      da: "Personaleplanlægning",
    },
    synonyms: {
      en: ["workforce", "capacity", "skill gap", "headcount", "planning zone"],
      lt: ["darbo jėga", "pajėgumas", "trūkumai", "žmonių poreikis"],
      ru: ["персонал", "мощность", "нехватка", "потребность в людях"],
      nl: ["personeel", "capaciteit", "tekort", "personeelsbehoefte"],
      de: ["personal", "kapazität", "engpass", "personalbedarf"],
      pl: ["kadry", "obsada", "luka kompetencji", "zatrudnienie", "planowanie"],
      sv: ["personalplanering", "bemanning", "kapacitet", "kompetensgap", "antal anställda", "planering"],
      da: ["personaleplanlægning", "bemanding", "kapacitet", "kompetencegab", "antal ansatte", "planlægning"],
    },
  },
  {
    id: "objects_projects",
    route: getModuleRoute("projects"),
    audience: "company",
    labels: {
      en: "Objects & projects",
      lt: "Objektai ir projektai",
      ru: "Объекты и проекты",
      nl: "Objecten en projecten",
      de: "Objekte und Projekte",
      pl: "Obiekty i projekty",
      sv: "Objekt och projekt",
      da: "Objekter og projekter",
    },
    synonyms: {
      en: ["object", "project", "projects", "site", "construction site"],
      lt: ["objektas", "projektas", "projektai", "statybvietė", "aikštelė"],
      ru: ["объект", "проект", "проекты", "стройка"],
      nl: ["object", "project", "projecten", "bouwplaats", "werf"],
      de: ["objekt", "projekt", "projekte", "baustelle"],
      pl: ["obiekt", "projekt", "projekty", "budowa", "plac budowy"],
      sv: ["objekt", "projekt", "arbetsplats", "bygge", "byggarbetsplats"],
      da: ["objekter", "projekter", "projekt", "arbejdsplads", "byggeri", "byggeplads"],
    },
  },
  // Manager journal-review inbox — the dashboard chain-actions card links it
  // (components/app/dashboard-chain-actions.tsx); folded here so the ONE
  // search also finds it (destinations folded, the card stays).
  {
    id: "review_inbox",
    route: "/dashboard/inbox",
    audience: "company",
    labels: {
      en: "Review worker entries (inbox)",
      lt: "Peržiūrėti darbuotojų įrašus (gauta)",
      ru: "Проверка записей работников (входящие)",
      nl: "Werknemersinvoer beoordelen (inbox)",
      de: "Mitarbeitereinträge prüfen (Eingang)",
      pl: "Sprawdź wpisy pracowników (skrzynka)",
      sv: "Granska medarbetarnas poster (inkorg)",
      da: "Gennemgå medarbejdernes poster (indbakke)",
    },
    synonyms: {
      en: ["inbox", "review entries", "journal review", "approve entries"],
      lt: ["gauta", "peržiūrėti įrašus", "žurnalo peržiūra", "patvirtinti įrašus"],
      ru: ["входящие", "проверить записи", "проверка журнала"],
      nl: ["inbox", "invoer beoordelen", "dagboek beoordelen"],
      de: ["eingang", "einträge prüfen", "journalprüfung"],
      pl: [
        "skrzynka",
        "sprawdź wpisy",
        "przegląd dziennika",
        "zatwierdź wpisy",
      ],
      sv: [
        "inkorg",
        "granska poster",
        "granska journal",
        "godkänn poster",
        "attestera",
      ],
      da: ["indbakke", "gennemgå poster", "gennemgå journal", "godkend poster", "attester"],
    },
  },
  // Client review queue — the counterparty of a worker's work (client /
  // customer / contracting party) decides the entries the worker submitted.
  {
    id: "client_review_queue",
    route: "/dashboard/inbox/counterparty",
    audience: "company",
    labels: {
      en: "Review work submitted to you as client",
      lt: "Peržiūrėti jums kaip užsakovui pateiktą darbą",
      ru: "Проверить работу, поданную вам как заказчику",
      nl: "Werk beoordelen dat aan u als opdrachtgever is voorgelegd",
      de: "Als Auftraggeber eingereichte Arbeit prüfen",
      pl: "Sprawdź pracę przekazaną Tobie jako zleceniodawcy",
      sv: "Granska arbete som skickats till dig som kund",
      da: "Gennemgå arbejde, der er sendt til dig som kunde",
    },
    synonyms: {
      en: ["client review", "client acceptance", "accept work", "customer review"],
      lt: ["užsakovo peržiūra", "darbo priėmimas", "priimti darbą", "kliento patvirtinimas"],
      ru: ["проверка заказчика", "принять работу", "приёмка работы"],
      nl: ["opdrachtgever beoordeling", "werk accepteren", "oplevering"],
      de: ["auftraggeber prüfung", "arbeit abnehmen", "abnahme"],
      pl: ["przegląd zleceniodawcy", "odbiór pracy", "akceptacja pracy"],
      sv: ["kundgranskning", "kundgodkännande", "godkänn arbete", "beställargranskning"],
      da: ["kundegennemgang", "kundegodkendelse", "godkend arbejde", "bygherregennemgang"],
    },
  },
  {
    id: "follow_up",
    // Follow-up chips / counters live in project operations under the
    // projects module surface.
    route: getModuleRoute("projects"),
    audience: "company",
    labels: {
      en: "Follow-up (project operations)",
      lt: "Tolesni veiksmai (projektų eiga)",
      ru: "Последующие действия (ход проектов)",
      nl: "Opvolging (projectvoortgang)",
      de: "Nachverfolgung (Projektablauf)",
      pl: "Działania następcze (operacje projektu)",
      sv: "Uppföljning (projektdrift)",
      da: "Opfølgning (projektdrift)",
    },
    synonyms: {
      en: ["follow-up", "follow up", "operations"],
      lt: ["tęsinys", "priminimai", "projektų eiga"],
      ru: ["напоминания", "операции", "ход работ"],
      nl: ["opvolging", "follow-up", "herinneringen"],
      de: ["nachverfolgung", "wiedervorlage", "erinnerungen"],
      pl: ["działania następcze", "follow-up", "operacje"],
      sv: ["uppföljning", "följ upp", "drift", "projektdrift"],
      da: ["opfølgning", "følg op", "drift", "projektdrift"],
    },
  },
  {
    id: "work_demand",
    // The structured work-need (demand) intake lives on the dashboard
    // overview for company/agency roles (DemandRequestButton section).
    route: "/dashboard",
    audience: "company",
    labels: {
      en: "Post a work need (demand)",
      lt: "Paskelbti darbo poreikį (paklausa)",
      ru: "Разместить потребность в работниках (спрос)",
      nl: "Werkbehoefte plaatsen (vraag)",
      de: "Personalbedarf veröffentlichen (Nachfrage)",
      pl: "Zgłoś zapotrzebowanie na pracowników (popyt)",
      sv: "Lägg upp ett behov (arbetskraft)",
      da: "Opret et behov (arbejdskraft)",
    },
    synonyms: {
      en: [
        "demand",
        "work need",
        "need workers",
        "hiring request",
        "company needs",
        "create a work need",
      ],
      lt: [
        "paklausa",
        "poreikis",
        "darbo poreikis",
        "įmonės poreikiai",
        "sukurti darbo poreikį",
      ],
      ru: [
        "спрос",
        "потребность",
        "заявка на работников",
        "потребности компании",
        "создать потребность",
      ],
      nl: [
        "vraag",
        "behoefte",
        "werkbehoefte",
        "personeel nodig",
        "bedrijfsbehoeften",
        "werkbehoefte aanmaken",
      ],
      de: [
        "nachfrage",
        "bedarf",
        "personalbedarf",
        "arbeiter gesucht",
        "unternehmensbedarf",
        "personalbedarf erstellen",
      ],
      pl: [
        "popyt",
        "zapotrzebowanie",
        "potrzeba pracowników",
        "potrzeby firmy",
        "zgłoś zapotrzebowanie",
      ],
      sv: [
        "behov",
        "arbetsbehov",
        "behöver personal",
        "rekryteringsbehov",
        "företagets behov",
        "skapa behov",
      ],
      da: ["behov", "personalebehov", "mangler personale", "rekrutteringsbehov", "virksomhedens behov", "opret behov"],
    },
  },
  {
    id: "find_workers",
    route: "/dashboard/company/scouting",
    audience: "company",
    labels: {
      en: "Find workers (scouting)",
      lt: "Rasti darbuotojų (atranka)",
      ru: "Найти работников (скаутинг)",
      nl: "Werknemers vinden (scouting)",
      de: "Arbeitskräfte finden (Scouting)",
      pl: "Znajdź pracowników (wyszukiwanie)",
      sv: "Hitta arbetskraft (sökning)",
      da: "Find arbejdskraft (søgning)",
    },
    synonyms: {
      en: ["find workers", "scouting", "staff", "hire", "worker search", "find a team"],
      lt: ["kandidatai", "darbuotojai", "rasti darbuotojų", "atranka", "samdyti", "darbuotojų paieška", "rasti komandą"],
      ru: ["работники", "найти работников", "подбор", "нанять", "поиск работников", "найти команду"],
      nl: ["werknemers", "personeel", "werknemers vinden", "werven", "personeel zoeken", "team vinden"],
      de: ["arbeiter", "arbeitskräfte", "personal finden", "einstellen", "personalsuche", "team finden"],
      pl: [
        "znajdź pracowników",
        "szukanie pracowników",
        "kadra",
        "zatrudnij",
        "znajdź zespół",
      ],
      sv: [
        "hitta arbetskraft",
        "hitta personal",
        "personal",
        "anställa",
        "rekrytera",
        "sök medarbetare",
        "hitta ett team",
      ],
      da: ["find arbejdskraft", "find personale", "personale", "ansætte", "rekruttere", "søg medarbejdere", "find et team"],
    },
  },
  {
    // ORGANIZATION evidence import (2026-09-07). Deliberately worded around
    // "history" and "records" rather than "company": the same route serves an
    // employer, an agency, a school and a training provider, and someone
    // looking for it will type the thing they hold, not the role they play.
    id: "import_work_history",
    route: "/dashboard/company/history#evidence-import",
    audience: "company",
    labels: {
      en: "Import work history",
      lt: "Importuoti darbo istoriją",
      ru: "Импорт истории работы",
      nl: "Werkgeschiedenis importeren",
      de: "Arbeitsgeschichte importieren",
      pl: "Importuj historię pracy",
      sv: "Importera arbetshistorik",
      da: "Importér arbejdshistorik",
    },
    synonyms: {
      en: [
        "import work history",
        "import timesheets",
        "historical records",
        "past work",
        "upload old records",
        "work evidence import",
      ],
      lt: [
        "importuoti darbo istoriją",
        "importuoti tabelius",
        "istoriniai įrašai",
        "praeities darbai",
        "įkelti senus įrašus",
        "darbo įrodymų importas",
      ],
      ru: [
        "импорт истории работы",
        "импорт табелей",
        "исторические записи",
        "прошлые работы",
        "загрузить старые записи",
        "импорт доказательств работы",
      ],
      nl: [
        "werkgeschiedenis importeren",
        "urenstaten importeren",
        "historische gegevens",
        "eerder werk",
        "oude gegevens uploaden",
        "werkbewijs importeren",
      ],
      de: [
        "arbeitsgeschichte importieren",
        "stundenzettel importieren",
        "historische aufzeichnungen",
        "frühere arbeit",
        "alte aufzeichnungen hochladen",
        "arbeitsnachweise importieren",
      ],
      pl: [
        "importuj historię pracy",
        "importuj ewidencję czasu",
        "zapisy historyczne",
        "dawne prace",
        "wgraj stare wpisy",
        "import dowodów pracy",
      ],
      sv: [
        "importera arbetshistorik",
        "importera tidrapporter",
        "historiska poster",
        "tidigare arbete",
        "ladda upp gamla poster",
        "import",
      ],
      da: ["importer arbejdshistorik", "importer timesedler", "historiske poster", "tidligere arbejde", "upload gamle poster", "import"],
    },
  },
  {
    id: "candidates",
    route: "/dashboard/candidates",
    audience: "company",
    labels: {
      en: "Candidate drafts",
      lt: "Kandidatų juodraščiai",
      ru: "Черновики кандидатов",
      nl: "Kandidaat-concepten",
      de: "Kandidaten-Entwürfe",
      pl: "Szkice kandydatów",
      sv: "Kandidatutkast",
      da: "Kandidatkladder",
    },
    synonyms: {
      en: ["candidates", "candidate pool", "drafts"],
      lt: ["kandidatų juodraščiai", "kandidatų sąrašas"],
      ru: ["кандидаты", "список кандидатов"],
      nl: ["kandidaten", "kandidatenlijst", "concepten"],
      de: ["kandidaten", "kandidatenliste", "entwürfe"],
      pl: ["kandydaci", "baza kandydatów", "szkice"],
      sv: ["kandidater", "kandidatpool", "utkast"],
      da: ["kandidater", "kandidatpulje", "kladder"],
    },
  },

  // ── Services / marketplace loop ───────────────────────────────────────
  {
    id: "services",
    route: getModuleRoute("services"),
    audience: "public",
    labels: {
      en: "Offer services",
      lt: "Siūlyti paslaugas",
      ru: "Предлагать услуги",
      nl: "Diensten aanbieden",
      de: "Dienstleistungen anbieten",
      pl: "Oferuj usługi",
      sv: "Erbjud tjänster",
      da: "Tilbyd tjenester",
    },
    synonyms: {
      en: ["services", "my services", "offer a service", "publish service"],
      lt: ["paslaugos", "mano paslaugos", "teikti paslaugą"],
      ru: ["услуги", "мои услуги", "предложить услугу"],
      nl: ["diensten", "mijn diensten", "dienst aanbieden"],
      de: ["dienstleistungen", "meine dienstleistungen", "dienstleistung anbieten", "services"],
      pl: ["usługi", "moje usługi", "zaoferuj usługę", "opublikuj usługę"],
      sv: ["tjänster", "mina tjänster", "erbjud en tjänst", "publicera tjänst"],
      da: ["tjenester", "ydelser", "mine tjenester", "tilbyd en tjeneste", "offentliggør tjeneste"],
    },
  },
  {
    id: "service_requests",
    route: getModuleRoute("service_requests"),
    audience: "public",
    labels: {
      en: "Find services & service requests",
      lt: "Paslaugų paieška ir užklausos",
      ru: "Поиск услуг и заявки",
      nl: "Diensten zoeken en aanvragen",
      de: "Dienstleistungen finden und Anfragen",
      pl: "Znajdź usługi i zapytania o usługi",
      sv: "Hitta tjänster och tjänsteförfrågningar",
      da: "Find tjenester og forespørgsler på tjenester",
    },
    synonyms: {
      en: ["service requests", "find services", "request a service"],
      lt: ["paslaugų užklausos", "rasti paslaugą", "užsakyti paslaugą"],
      ru: ["заявки на услуги", "найти услугу", "заказать услугу"],
      nl: ["dienstaanvragen", "dienst zoeken", "dienst aanvragen"],
      de: ["serviceanfragen", "dienstleistung finden", "dienstleistung anfragen"],
      pl: ["zapytania o usługi", "znajdź usługi", "zamów usługę"],
      sv: ["tjänsteförfrågningar", "hitta tjänster", "beställ en tjänst", "förfrågan"],
      da: ["serviceanmodninger", "find tjenester", "bestil en tjeneste", "forespørgsel"],
    },
  },
  // WAGON 10 SHIPPED (owner lock #1 flip, updated together with
  // command-finder.test.ts): the help terms now route to the REAL typed
  // help-request panel on the company workspace (#help), where submitting
  // creates an internal customer_requests record a human reviews. Action
  // phrasing is now truthful — a real internal request is created. The
  // platform still gives no legal/accounting advice, and no specialist is
  // auto-assigned; the panel says so.
  {
    id: "recruiter_help",
    route: getModuleRoute("company"),
    audience: "company",
    labels: {
      en: "Request recruiter / staffing help",
      lt: "Prašyti rekruterio / įdarbinimo pagalbos",
      ru: "Запросить помощь рекрутера / подбор персонала",
      nl: "Recruiter- / wervingshulp aanvragen",
      de: "Recruiter- / Personalhilfe anfordern",
      pl: "Poproś o pomoc rekrutera / agencji",
      sv: "Be om hjälp med rekrytering / bemanning",
      da: "Bed om hjælp til rekruttering / bemanding",
    },
    synonyms: {
      en: ["recruiter", "staffing help", "recruitment"],
      lt: ["rekruteris", "įdarbinimo pagalba", "personalo atranka"],
      ru: ["рекрутер", "подбор персонала", "рекрутинг"],
      nl: ["recruiter", "wervingshulp", "werving en selectie"],
      de: ["recruiter", "personalvermittlung", "personalbeschaffung"],
      pl: ["rekruter", "pomoc kadrowa", "rekrutacja"],
      sv: ["rekryterare", "rekrytering", "bemanning", "bemanningsföretag", "bemanningshjälp"],
      da: ["rekrutteringskonsulent", "rekruttering", "bemanding", "bemandingsbureau", "vikarbureau"],
    },
  },
  {
    id: "accounting_help",
    route: getModuleRoute("company"),
    audience: "company",
    labels: {
      en: "Request accounting help",
      lt: "Prašyti buhalterijos pagalbos",
      ru: "Запросить бухгалтерскую помощь",
      nl: "Boekhoudhulp aanvragen",
      de: "Buchhaltungshilfe anfordern",
      pl: "Poproś o pomoc księgową",
      sv: "Be om hjälp med redovisning",
      da: "Bed om hjælp til regnskab",
    },
    synonyms: {
      en: ["accounting", "accountant", "bookkeeping", "taxes"],
      lt: ["buhalterija", "buhalteris", "apskaita", "mokesčiai"],
      ru: ["бухгалтерия", "бухгалтер", "налоги"],
      nl: ["boekhouding", "boekhouder", "administratie", "belastingen"],
      de: ["buchhaltung", "buchhalter", "steuern"],
      pl: ["księgowość", "księgowy", "rachunkowość", "podatki"],
      sv: ["redovisning", "bokföring", "revisor", "redovisningskonsult", "skatt", "skatter"],
      da: ["regnskab", "bogføring", "revisor", "bogholder", "skat", "moms"],
    },
  },
  // Company sessions get the REAL legal/document help request (the typed
  // panel); the public "documents" entry below keeps the informational
  // documents room reachable for everyone (incl. WAGON 9 LT guidance).
  {
    id: "legal_help",
    route: getModuleRoute("company"),
    audience: "company",
    labels: {
      en: "Request legal & document help",
      lt: "Prašyti teisinės ir dokumentų pagalbos",
      ru: "Запросить юридическую и документную помощь",
      nl: "Juridische en documenthulp aanvragen",
      de: "Rechts- und Dokumentenhilfe anfordern",
      pl: "Poproś o pomoc prawną i dokumentową",
      sv: "Be om juridisk hjälp och dokumenthjälp",
      da: "Bed om juridisk hjælp og hjælp til dokumenter",
    },
    synonyms: {
      en: ["legal help", "lawyer", "jurisdiction"],
      lt: ["teisinė pagalba", "teisininkas", "jurisdikcija"],
      ru: ["юридическая помощь", "юрист", "юрисдикция"],
      nl: ["juridische hulp", "jurist", "advocaat"],
      de: ["rechtshilfe", "anwalt", "jurist"],
      pl: ["pomoc prawna", "prawnik", "jurysdykcja"],
      sv: ["juridisk hjälp", "jurist", "advokat", "juridik", "jurisdiktion"],
      da: ["juridisk hjælp", "jurist", "advokat", "jura", "jurisdiktion"],
    },
  },
  {
    id: "documents",
    route: getModuleRoute("documents"),
    audience: "public",
    labels: {
      en: "Documents",
      lt: "Dokumentai",
      ru: "Документы",
      nl: "Documenten",
      de: "Dokumente",
      pl: "Dokumenty",
      sv: "Dokument",
      da: "Dokumenter",
    },
    synonyms: {
      // PR H: the page is the document & work-proof centre — work-proof
      // language must land here too.
      en: [
        "documents",
        "my documents",
        "document records",
        "certificates",
        "work proof",
        "proof of work",
        "document centre",
        "expiring documents",
      ],
      lt: [
        "dokumentai",
        "mano dokumentai",
        "pažymos",
        "sertifikatai",
        "darbo įrodymai",
        "dokumentų centras",
        "besibaigiantys dokumentai",
      ],
      ru: [
        "документы",
        "справки",
        "сертификаты",
        "подтверждение работы",
        "центр документов",
      ],
      nl: [
        "documenten",
        "attesten",
        "certificaten",
        "werkbewijs",
        "documentencentrum",
      ],
      de: [
        "dokumente",
        "bescheinigungen",
        "zertifikate",
        "arbeitsnachweis",
        "dokumentenzentrum",
      ],
      pl: [
        "dokumenty",
        "moje dokumenty",
        "zaświadczenia",
        "certyfikaty",
        "dowód pracy",
        "potwierdzenie pracy",
        "centrum dokumentów",
        "wygasające dokumenty",
      ],
      sv: [
        "dokument",
        "mina dokument",
        "intyg",
        "certifikat",
        "arbetsbevis",
        "bevis på arbete",
        "dokumentcenter",
        "dokument som löper ut",
      ],
      da: ["dokumenter", "mine dokumenter", "beviser", "certifikater", "dokumentation for arbejde", "dokumentcenter", "dokumenter der udløber"],
    },
  },

  // ── Communication / planning / map / account ──────────────────────────
  {
    id: "messages",
    route: getModuleRoute("communication"),
    audience: "public",
    labels: {
      en: "Messages",
      lt: "Žinutės",
      ru: "Сообщения",
      nl: "Berichten",
      de: "Nachrichten",
      pl: "Wiadomości",
      sv: "Meddelanden",
      da: "Beskeder",
    },
    synonyms: {
      en: ["messages", "inbox", "chat", "communication"],
      lt: ["žinutės", "susirašinėjimas", "pokalbiai"],
      ru: ["сообщения", "чат", "переписка"],
      nl: ["berichten", "inbox", "chat", "communicatie"],
      de: ["nachrichten", "posteingang", "chat", "kommunikation"],
      pl: ["wiadomości", "skrzynka", "czat", "komunikacja"],
      sv: ["meddelanden", "inkorg", "chatt", "kommunikation", "meddelande"],
      da: ["beskeder", "indbakke", "chat", "kommunikation", "besked"],
    },
  },
  {
    // Work tasks (control room PR D) — the "my tasks" list + simple board.
    // Route resolves through the module registry so it can never drift from
    // the grid card. Degrades honestly until the D2 migration is applied.
    id: "tasks",
    route: getModuleRoute("tasks"),
    audience: "public",
    labels: {
      en: "Tasks (my work list)",
      lt: "Užduotys (mano darbų sąrašas)",
      ru: "Задачи (мой список дел)",
      nl: "Taken (mijn werklijst)",
      de: "Aufgaben (meine Arbeitsliste)",
      pl: "Zadania (moja lista pracy)",
      sv: "Uppgifter (min arbetslista)",
      da: "Opgaver (min arbejdsliste)",
    },
    synonyms: {
      en: ["tasks", "task", "todo", "to-do", "my tasks", "task board"],
      lt: ["užduotys", "užduotis", "darbų sąrašas", "mano užduotys", "lenta"],
      ru: ["задачи", "задача", "список дел", "мои задачи", "доска задач"],
      nl: ["taken", "taak", "takenlijst", "mijn taken", "takenbord"],
      de: ["aufgaben", "aufgabe", "aufgabenliste", "meine aufgaben", "aufgabenboard"],
      pl: ["zadania", "zadanie", "todo", "moje zadania", "tablica zadań"],
      sv: ["uppgifter", "uppgift", "att göra", "mina uppgifter", "uppgiftstavla", "todo"],
      da: ["opgaver", "opgave", "to do", "mine opgaver", "opgavetavle", "todo"],
    },
  },
  {
    // Operational finance records (control room PR I) — manual invoices
    // issued/received + expenses. Route resolves through the module registry
    // so it can never drift from the grid card. Degrades honestly until the
    // I2 migration is applied. NOT a payment/checkout action — the guard's
    // payment-term ban stays satisfied (records only, nothing moves money).
    id: "finance",
    route: getModuleRoute("finance"),
    audience: "public",
    labels: {
      en: "Finance records (invoices & expenses)",
      lt: "Finansų įrašai (sąskaitos ir išlaidos)",
      ru: "Финансовые записи (счета и расходы)",
      nl: "Financiële registraties (facturen & uitgaven)",
      de: "Finanzeinträge (Rechnungen & Ausgaben)",
      pl: "Zapisy finansowe (faktury i wydatki)",
      sv: "Ekonomiposter (fakturor och utgifter)",
      da: "Økonomiregistreringer (fakturaer og udgifter)",
    },
    synonyms: {
      en: ["finance", "invoices", "invoice", "expenses", "expense", "overdue"],
      lt: ["finansai", "sąskaitos", "sąskaita faktūra", "išlaidos", "vėluojančios sąskaitos"],
      ru: ["финансы", "счета", "счёт", "расходы", "просроченные счета"],
      nl: ["financiën", "facturen", "factuur", "uitgaven", "kosten"],
      de: ["finanzen", "rechnungen", "rechnung", "ausgaben", "kosten"],
      pl: ["finanse", "faktury", "faktura", "wydatki", "wydatek", "zaległe"],
      sv: ["ekonomi", "fakturor", "faktura", "utgifter", "utgift", "kostnader", "förfallna"],
      da: ["økonomi", "fakturaer", "faktura", "udgifter", "udgift", "omkostninger", "forfaldne"],
    },
  },
  {
    // Control room PR E: bookings speaks its own name; the generic
    // planning/calendar terms moved to the unified planning entry below.
    id: "bookings",
    route: getModuleRoute("bookings"),
    audience: "public",
    labels: {
      en: "Bookings",
      lt: "Rezervacijos",
      ru: "Бронирования",
      nl: "Boekingen",
      de: "Buchungen",
      pl: "Rezerwacje",
      sv: "Bokningar",
      da: "Bookinger",
    },
    synonyms: {
      en: ["bookings", "booking", "proposals", "engagements"],
      lt: ["rezervacijos", "rezervacija", "pasiūlymai dirbti"],
      ru: ["бронирования", "бронирование", "предложения работы"],
      nl: ["boekingen", "boeking", "voorstellen"],
      de: ["buchungen", "buchung", "arbeitsangebote"],
      pl: ["rezerwacje", "rezerwacja", "propozycje", "zaangażowania"],
      sv: ["bokningar", "bokning", "förslag", "uppdrag"],
      da: ["bookinger", "booking", "forslag", "opgaver"],
    },
  },
  {
    // Unified planning agenda (control room PR E) — bookings + managed
    // project date bands + task due dates in one compact agenda. Route
    // resolves through the module registry so it can never drift from the
    // grid card.
    id: "planning",
    route: getModuleRoute("planning"),
    audience: "public",
    labels: {
      en: "Planning (agenda)",
      lt: "Planavimas (dienotvarkė)",
      ru: "Планирование (расписание)",
      nl: "Planning (agenda)",
      de: "Planung (Agenda)",
      pl: "Planowanie (agenda)",
      sv: "Planering (agenda)",
      da: "Planlægning (dagsorden)",
    },
    synonyms: {
      en: ["planning", "calendar", "agenda", "schedule", "plan"],
      lt: ["planavimas", "kalendorius", "dienotvarkė", "planas", "grafikas"],
      ru: ["планирование", "календарь", "расписание", "план", "график"],
      nl: ["planning", "agenda", "kalender", "schema", "plan"],
      de: ["planung", "kalender", "terminplanung", "zeitplan", "plan"],
      pl: ["planowanie", "kalendarz", "agenda", "harmonogram", "plan"],
      sv: ["planering", "kalender", "agenda", "schema", "plan"],
      da: ["planlægning", "kalender", "agenda", "dagsorden", "vagtplan", "plan"],
    },
  },
  {
    // "Mano tinklas" (core-network area B) - organizations, relationships,
    // people/company search and the canonical invite action. Route resolves
    // through the module registry so it can never drift from the grid card.
    id: "network",
    route: getModuleRoute("network"),
    audience: "public",
    labels: {
      en: "My network (invite)",
      lt: "Mano tinklas (pakviesti)",
      ru: "Моя сеть (пригласить)",
      nl: "Mijn netwerk (uitnodigen)",
      de: "Mein Netzwerk (einladen)",
      pl: "Moja sieć (zaproszenia)",
      sv: "Mitt nätverk (bjud in)",
      da: "Mit netværk (inviter)",
    },
    synonyms: {
      en: ["network", "invite", "invitation", "team members", "partners", "people search"],
      lt: ["tinklas", "pakviesti", "kvietimas", "komandos nariai", "partneriai", "žmonių paieška"],
      ru: ["сеть", "пригласить", "приглашение", "команда", "партнеры", "поиск людей"],
      nl: ["netwerk", "uitnodigen", "uitnodiging", "teamleden", "partners", "mensen zoeken"],
      de: ["netzwerk", "einladen", "einladung", "teammitglieder", "partner", "personensuche"],
      pl: [
        "sieć",
        "zaproś",
        "zaproszenie",
        "członkowie zespołu",
        "partnerzy",
        "szukaj osób",
      ],
      sv: [
        "nätverk",
        "bjud in",
        "inbjudan",
        "teammedlemmar",
        "partner",
        "sök personer",
        "kontakter",
      ],
      da: ["netværk", "inviter", "invitation", "teammedlemmer", "partnere", "søg personer", "kontakter"],
    },
  },
  {
    id: "market_map",
    route: getModuleRoute("market_map"),
    audience: "public",
    labels: {
      en: "Market map",
      lt: "Žemėlapis",
      ru: "Карта рынка",
      nl: "Marktkaart",
      de: "Marktkarte",
      pl: "Mapa rynku",
      sv: "Marknadskarta",
      da: "Markedskort",
    },
    synonyms: {
      en: ["map", "market map"],
      lt: ["žemėlapis", "rinkos žemėlapis"],
      ru: ["карта", "карта рынка"],
      nl: ["kaart", "marktkaart", "plattegrond"],
      de: ["karte", "marktkarte", "landkarte"],
      pl: ["mapa", "mapa rynku"],
      sv: ["karta", "marknadskarta"],
      da: ["kort", "markedskort"],
    },
  },
  {
    // Unified activity centre (control room PR C) — every spine signal in
    // one place, with filters and honest read semantics. Route resolves
    // through the module registry so it can never drift from the grid card.
    id: "activity",
    route: getModuleRoute("activity"),
    audience: "public",
    labels: {
      en: "Activity centre",
      lt: "Veiklos centras",
      ru: "Центр активности",
      nl: "Activiteitencentrum",
      de: "Aktivitätszentrum",
      pl: "Centrum aktywności",
      sv: "Aktivitetscenter",
      da: "Aktivitetscenter",
    },
    synonyms: {
      en: ["activity", "notifications", "signals", "what's waiting"],
      lt: ["veikla", "pranešimai", "signalai", "kas laukia"],
      ru: ["активность", "уведомления", "сигналы", "что ждёт"],
      nl: ["activiteit", "meldingen", "signalen", "wat wacht"],
      de: ["aktivität", "benachrichtigungen", "signale", "was wartet"],
      pl: ["aktywność", "powiadomienia", "sygnały", "co czeka"],
      sv: ["aktivitet", "aviseringar", "notiser", "signaler", "vad väntar"],
      da: ["aktivitet", "notifikationer", "signaler", "hvad venter"],
    },
  },
  {
    // AI assistance centre (control room PR J) — the deterministic "what
    // needs my attention" answer, deterministic role summaries and the
    // HONEST AI-provider state (disabled in production; nothing generated).
    // Route resolves through the module registry so it can never drift from
    // the grid card. Truthful label: assistance centre, not an active AI.
    id: "assist",
    route: getModuleRoute("assist"),
    audience: "public",
    labels: {
      en: "Assistance centre (what needs my attention)",
      lt: "Pagalbos centras (kam reikia mano dėmesio)",
      ru: "Центр помощи (что требует моего внимания)",
      nl: "Assistentiecentrum (wat heeft mijn aandacht nodig)",
      de: "Assistenzzentrum (was braucht meine Aufmerksamkeit)",
      pl: "Centrum wsparcia (co wymaga mojej uwagi)",
      sv: "Assistanscenter (vad som behöver min uppmärksamhet)",
      da: "Assistentcenter (hvad der kræver min opmærksomhed)",
    },
    synonyms: {
      en: ["assist", "assistance", "ai", "attention", "summary", "overview of my data"],
      lt: ["pagalba", "asistentas", "ai", "dėmesio", "santrauka", "kas laukia manęs"],
      ru: ["помощь", "ассистент", "ai", "внимание", "сводка"],
      nl: ["assistentie", "assistent", "ai", "aandacht", "samenvatting"],
      de: ["assistenz", "assistent", "ki", "aufmerksamkeit", "zusammenfassung"],
      pl: [
        "wsparcie",
        "pomoc",
        "ai",
        "uwaga",
        "podsumowanie",
        "przegląd moich danych",
      ],
      sv: [
        "assistans",
        "hjälp",
        "ai",
        "uppmärksamhet",
        "sammanfattning",
        "översikt över mina uppgifter",
      ],
      da: ["assistance", "hjælp", "ai", "opmærksomhed", "opsummering", "oversigt over mine opgaver"],
    },
  },
  {
    // Reports hub (control room PR K) — the role-specific reports index:
    // real, basis-labelled counts over the caller's own records plus the
    // existing exports (evidence report, CV, journal CSV, finance CSV).
    // Route resolves through the module registry so it can never drift from
    // the grid card.
    id: "reports",
    route: getModuleRoute("reports"),
    audience: "public",
    labels: {
      en: "Reports (my data figures & exports)",
      lt: "Ataskaitos (mano duomenų rodikliai ir eksportai)",
      ru: "Отчёты (показатели моих данных и экспорт)",
      nl: "Rapporten (cijfers uit mijn gegevens & exports)",
      de: "Berichte (Kennzahlen aus meinen Daten & Exporte)",
      pl: "Raporty (liczby i eksporty moich danych)",
      sv: "Rapporter (mina siffror och exporter)",
      da: "Rapporter (mine tal og eksporter)",
    },
    synonyms: {
      en: ["reports", "report", "statistics", "figures", "export data"],
      lt: ["ataskaitos", "ataskaita", "statistika", "rodikliai", "eksportas"],
      ru: ["отчёты", "отчет", "статистика", "показатели", "экспорт"],
      nl: ["rapporten", "rapport", "statistieken", "cijfers", "exporteren"],
      de: ["berichte", "bericht", "statistiken", "kennzahlen", "export"],
      pl: ["raporty", "raport", "statystyki", "liczby", "eksport danych"],
      sv: ["rapporter", "rapport", "statistik", "siffror", "exportera data"],
      da: ["rapporter", "rapport", "statistik", "tal", "eksporter data"],
    },
  },
  {
    id: "account_settings",
    route: "/dashboard/account",
    audience: "public",
    labels: {
      en: "Account settings",
      lt: "Paskyros nustatymai",
      ru: "Настройки аккаунта",
      nl: "Accountinstellingen",
      de: "Kontoeinstellungen",
      pl: "Ustawienia konta",
      sv: "Kontoinställningar",
      da: "Kontoindstillinger",
    },
    synonyms: {
      en: ["account", "settings", "roles", "language"],
      lt: ["paskyra", "nustatymai", "rolės", "kalba"],
      ru: ["аккаунт", "настройки", "роли", "язык"],
      nl: ["account", "instellingen", "rollen", "taal"],
      de: ["konto", "einstellingen", "rollen", "sprache"],
      pl: ["konto", "ustawienia", "role", "język"],
      sv: ["konto", "inställningar", "roller", "språk"],
      da: ["konto", "indstillinger", "roller", "sprog"],
    },
  },
  // Connected apps (Train A slice 2, 2026-09-02) — its OWN entry so "which
  // apps have access" / "disconnect ChatGPT" resolves to the section, not to
  // the top of settings. The words below name products people actually
  // type; the surface itself knows no client by name (vendor neutrality).
  {
    id: "connected_apps",
    route: "/dashboard/account#connected-apps",
    audience: "public",
    labels: {
      en: "Connected apps",
      lt: "Prijungtos programos",
      ru: "Подключённые приложения",
      nl: "Verbonden apps",
      de: "Verbundene Apps",
      pl: "Połączone aplikacje",
      sv: "Anslutna appar",
      da: "Tilsluttede apps",
    },
    synonyms: {
      en: ["connected apps", "authorized apps", "disconnect", "revoke access", "chatgpt", "claude", "assistant access"],
      lt: ["prijungtos programos", "atjungti", "prieiga", "chatgpt", "claude", "asistento prieiga"],
      ru: ["подключённые приложения", "отключить", "доступ", "chatgpt", "claude", "доступ ассистента"],
      nl: ["verbonden apps", "loskoppelen", "toegang intrekken", "chatgpt", "claude"],
      de: ["verbundene apps", "trennen", "zugriff widerrufen", "chatgpt", "claude"],
      pl: [
        "połączone aplikacje",
        "autoryzowane aplikacje",
        "odłącz",
        "cofnij dostęp",
        "chatgpt",
        "claude",
        "dostęp asystenta",
      ],
      sv: [
        "anslutna appar",
        "auktoriserade appar",
        "koppla från",
        "återkalla åtkomst",
        "chatgpt",
        "claude",
        "assistentåtkomst",
      ],
      da: ["tilsluttede apps", "godkendte apps", "afbryd", "tilbagekald adgang", "chatgpt", "claude", "assistentadgang"],
    },
  },
  // LMC — the platform credit a person actually holds. Deliberately its OWN
  // entry rather than a synonym on `account_settings`: "kiek turiu LMC" is a
  // question about a NUMBER, and landing on the top of a settings page and
  // scrolling is not the answer. The anchor is the section itself.
  //
  // Deterministic on purpose (doctrine: rules/DB before a model). This is a
  // balance lookup; there is nothing for an LLM to interpret, and a text match
  // answers it in every locale at zero cost and zero egress.
  {
    id: "lmc_balance",
    route: "/dashboard/account#lmc",
    audience: "public",
    labels: {
      en: "My LMC credit",
      lt: "Mano LMC kreditas",
      ru: "Мой кредит LMC",
      nl: "Mijn LMC-tegoed",
      de: "Mein LMC-Guthaben",
      pl: "Moje kredyty LMC",
      sv: "Min LMC-kredit",
      da: "Min LMC-kredit",
    },
    synonyms: {
      en: [
        "lmc",
        "credit",
        "balance",
        "how much lmc",
        "lmc history",
        "top up",
        "what was charged",
      ],
      lt: [
        "lmc",
        "kreditas",
        "likutis",
        "kiek turiu lmc",
        "lmc istorija",
        "papildyti",
        "uz ka buvo nuskaiciuota",
      ],
      ru: [
        "lmc",
        "кредит",
        "баланс",
        "сколько lmc",
        "история lmc",
        "пополнить",
        "за что списали",
      ],
      nl: ["lmc", "tegoed", "saldo", "hoeveel lmc", "lmc historie", "opwaarderen"],
      de: ["lmc", "guthaben", "saldo", "wie viel lmc", "lmc historie", "aufladen"],
      pl: [
        "lmc",
        "kredyt",
        "saldo",
        "ile mam lmc",
        "historia lmc",
        "doładuj",
        "za co pobrano",
      ],
      sv: [
        "lmc",
        "kredit",
        "saldo",
        "hur mycket lmc",
        "lmc-historik",
        "fyll på",
        "vad som debiterats",
      ],
      da: ["lmc", "kredit", "saldo", "hvor meget lmc", "lmc-historik", "fyld op", "hvad er opkrævet"],
    },
  },
  // Canonical privacy CONTROL screen (consent-and-disclosure v1) — consents,
  // discoverability, disclosure ledger, export & deletion. Distinct from the
  // public /legal/privacy POLICY text below.
  {
    id: "privacy_controls",
    route: "/dashboard/privacy",
    audience: "public",
    labels: {
      en: "Privacy controls (my consents)",
      lt: "Privatumo valdymas (mano sutikimai)",
      ru: "Управление приватностью (мои согласия)",
      nl: "Privacybeheer (mijn toestemmingen)",
      de: "Datenschutz-Verwaltung (meine Einwilligungen)",
      pl: "Ustawienia prywatności (moje zgody)",
      sv: "Integritetsinställningar (mina samtycken)",
      da: "Privatlivsindstillinger (mine samtykker)",
    },
    synonyms: {
      en: ["privacy controls", "consents", "visibility", "data export", "delete account"],
      lt: ["privatumo valdymas", "sutikimai", "matomumas", "duomenų eksportas", "ištrinti paskyrą"],
      ru: ["управление приватностью", "согласия", "видимость", "экспорт данных"],
      nl: ["privacybeheer", "toestemmingen", "zichtbaarheid", "gegevensexport"],
      de: ["datenschutzverwaltung", "einwilligungen", "sichtbarkeit", "datenexport"],
      pl: [
        "ustawienia prywatności",
        "zgody",
        "widoczność",
        "eksport danych",
        "usuń konto",
      ],
      sv: [
        "integritetsinställningar",
        "samtycken",
        "synlighet",
        "dataexport",
        "radera konto",
      ],
      da: ["privatlivsindstillinger", "samtykker", "synlighed", "dataeksport", "slet konto"],
    },
  },
  // "Kontakto prašymai" — employer contact-disclosure requests live on the
  // SAME canonical privacy screen (ContactDisclosureRequests section). Links
  // the list; the user acts on each request on the page itself.
  {
    id: "contact_requests",
    route: "/dashboard/privacy",
    audience: "worker",
    labels: {
      en: "Contact requests (privacy)",
      lt: "Kontakto prašymai (privatumas)",
      ru: "Запросы контактов (приватность)",
      nl: "Contactverzoeken (privacy)",
      de: "Kontaktanfragen (Datenschutz)",
      pl: "Prośby o kontakt (prywatność)",
      sv: "Kontaktförfrågningar (integritet)",
      da: "Kontaktanmodninger (privatliv)",
    },
    synonyms: {
      en: ["contact requests", "disclosure requests", "who asked for my contact"],
      lt: ["kontakto prašymai", "atskleidimo prašymai", "kas prašė kontakto"],
      ru: ["запросы контактов", "запросы на раскрытие"],
      nl: ["contactverzoeken", "wie vroeg mijn contact"],
      de: ["kontaktanfragen", "offenlegungsanfragen"],
      pl: [
        "prośby o kontakt",
        "wnioski o udostępnienie",
        "kto prosił o mój kontakt",
      ],
      sv: [
        "kontaktförfrågningar",
        "förfrågningar om uppgifter",
        "vem bad om min kontakt",
      ],
      da: ["kontaktanmodninger", "anmodninger om oplysninger", "hvem bad om min kontakt"],
    },
  },
  // Market intelligence workspace — the ONLY command-surface module that had
  // no registry entry (bidirectional coverage guard closes this class of gap).
  {
    id: "market_intelligence",
    route: getModuleRoute("market_intelligence"),
    audience: "public",
    labels: {
      en: "Market intelligence (salary & demand signals)",
      lt: "Rinkos įžvalgos (atlyginimų ir paklausos signalai)",
      ru: "Рыночная аналитика (сигналы зарплат и спроса)",
      nl: "Marktinzichten (loon- en vraagsignalen)",
      de: "Markteinblicke (Lohn- und Nachfragesignale)",
      pl: "Analityka rynku (sygnały płac i popytu)",
      sv: "Marknadsinsikter (lön och efterfrågan)",
      da: "Markedsindsigt (løn og efterspørgsel)",
    },
    synonyms: {
      en: ["intelligence", "market signals", "salary data", "demand data"],
      lt: ["įžvalgos", "rinkos signalai", "atlyginimų duomenys", "paklausos duomenys"],
      ru: ["аналитика", "рыночные сигналы", "данные о зарплатах"],
      nl: ["inzichten", "marktsignalen", "loongegevens"],
      de: ["einblicke", "marktsignale", "lohndaten"],
      pl: ["analityka", "sygnały rynku", "dane o płacach", "dane o popycie"],
      sv: ["insikter", "marknadssignaler", "lönedata", "löner", "efterfrågedata", "lönestatistik"],
      da: ["indsigt", "markedssignaler", "løndata", "løn", "efterspørgselsdata", "lønstatistik"],
    },
  },
  // Spaces / role hub — the "Manage spaces" destination the identity card
  // links (components/app/identity-actions.tsx); folded so the ONE search
  // finds it too.
  {
    id: "spaces_start",
    route: "/dashboard/start",
    audience: "public",
    labels: {
      en: "Spaces & roles (start hub)",
      lt: "Erdvės ir rolės (pradžios centras)",
      ru: "Пространства и роли (стартовый центр)",
      nl: "Ruimtes en rollen (starthub)",
      de: "Bereiche und Rollen (Start-Hub)",
      pl: "Przestrzenie i role (start)",
      sv: "Ytor och roller (startsida)",
      da: "Områder og roller (startside)",
    },
    synonyms: {
      en: ["spaces", "manage spaces", "switch role", "start"],
      lt: ["erdvės", "valdyti erdves", "perjungti rolę", "pradžia"],
      ru: ["пространства", "управление пространствами", "сменить роль"],
      nl: ["ruimtes", "ruimtes beheren", "rol wisselen"],
      de: ["bereiche", "bereiche verwalten", "rolle wechseln"],
      pl: ["przestrzenie", "zarządzaj przestrzeniami", "zmień rolę", "start"],
      sv: ["ytor", "hantera ytor", "byt roll", "start"],
      da: ["områder", "administrer områder", "skift rolle", "start"],
    },
  },
  // Create-company lane — the identity card's honest empty-state CTA
  // (identity-actions.tsx); a real page under /dashboard/start/company.
  {
    id: "create_company",
    route: "/dashboard/start/company",
    audience: "public",
    labels: {
      en: "Create a company",
      lt: "Sukurti įmonę",
      ru: "Создать компанию",
      nl: "Bedrijf aanmaken",
      de: "Firma erstellen",
      pl: "Utwórz firmę",
      sv: "Skapa ett företag",
      da: "Opret en virksomhed",
    },
    synonyms: {
      en: ["create company", "new company", "register company"],
      lt: ["sukurti įmonę", "nauja įmonė", "registruoti įmonę"],
      ru: ["создать компанию", "новая компания", "зарегистрировать компанию"],
      nl: ["bedrijf aanmaken", "nieuw bedrijf", "bedrijf registreren"],
      de: ["firma erstellen", "neue firma", "firma registrieren"],
      pl: ["utwórz firmę", "nowa firma", "zarejestruj firmę"],
      sv: ["skapa företag", "nytt företag", "registrera företag", "starta företag"],
      da: ["opret virksomhed", "ny virksomhed", "registrer virksomhed", "opret firma", "start virksomhed"],
    },
  },
  // Dashboard overview itself — the primary-nav home tab, findable by name.
  {
    id: "overview_home",
    route: "/dashboard",
    audience: "public",
    labels: {
      en: "Overview (home)",
      lt: "Apžvalga (pradžios puslapis)",
      ru: "Обзор (главная)",
      nl: "Overzicht (home)",
      de: "Übersicht (Startseite)",
      pl: "Przegląd (strona główna)",
      sv: "Översikt (hem)",
      da: "Oversigt (hjem)",
    },
    synonyms: {
      en: ["overview", "home", "dashboard"],
      lt: ["apžvalga", "pagrindinis", "skydelis"],
      ru: ["обзор", "главная", "панель"],
      nl: ["overzicht", "home", "dashboard"],
      de: ["übersicht", "startseite", "dashboard"],
      pl: ["przegląd", "strona główna", "pulpit"],
      sv: ["översikt", "hem", "startsida", "dashboard"],
      da: ["oversigt", "hjem", "startside", "dashboard"],
    },
  },

  // ── Public marketing / legal explanations ─────────────────────────────
  {
    id: "pricing",
    // Honest pricing EXPLANATION page only — no checkout, no payment action
    // (payment provider stays disconnected; §4.1 of the train doc).
    route: "/pricing",
    audience: "public",
    labels: {
      en: "Pricing & plans",
      lt: "Kainos ir planai",
      ru: "Цены и планы",
      nl: "Prijzen en abonnementen",
      de: "Preise und Pläne",
      pl: "Cennik i plany",
      sv: "Priser och planer",
      da: "Priser og planer",
    },
    synonyms: {
      en: ["pricing", "plans", "price", "free plan"],
      lt: ["kainos", "planai", "kaina", "nemokamas planas"],
      ru: ["цены", "планы", "тарифы"],
      nl: ["prijzen", "abonnementen", "prijs", "gratis abonnement"],
      de: ["preise", "pläne", "tarife", "kostenloser plan"],
      pl: ["cennik", "plany", "cena", "darmowy plan"],
      sv: ["priser", "planer", "pris", "kostnad", "gratisplan", "gratis"],
      da: ["priser", "planer", "pris", "omkostning", "gratis plan", "gratis"],
    },
  },
  {
    id: "privacy",
    route: "/legal/privacy",
    audience: "public",
    labels: {
      en: "Privacy policy",
      lt: "Privatumo politika",
      ru: "Политика конфиденциальности",
      nl: "Privacybeleid",
      de: "Datenschutzerklärung",
      pl: "Polityka prywatności",
      sv: "Integritetspolicy",
      da: "Privatlivspolitik",
    },
    synonyms: {
      en: ["privacy", "personal data"],
      lt: ["privatumas", "asmens duomenys"],
      ru: ["конфиденциальность", "личные данные"],
      nl: ["privacy", "persoonsgegevens"],
      de: ["datenschutz", "personenbezogene daten"],
      pl: ["prywatność", "dane osobowe"],
      sv: ["integritet", "personuppgifter", "integritetspolicy"],
      da: ["privatliv", "persondata", "privatlivspolitik"],
    },
  },
  {
    id: "gdpr",
    route: "/legal/data-protection",
    audience: "public",
    labels: {
      en: "GDPR & data protection",
      lt: "BDAR ir duomenų apsauga",
      ru: "GDPR и защита данных",
      nl: "AVG en gegevensbescherming",
      de: "DSGVO und Datenschutz",
      pl: "RODO i ochrona danych",
      sv: "GDPR och dataskydd",
      da: "GDPR og databeskyttelse",
    },
    synonyms: {
      en: ["gdpr", "data protection", "data rights"],
      lt: ["bdar", "gdpr", "duomenų apsauga", "duomenų teisės"],
      ru: ["gdpr", "защита данных", "права на данные"],
      nl: ["avg", "gdpr", "gegevensbescherming", "datarechten"],
      de: ["dsgvo", "gdpr", "datenschutz", "datenrechte"],
      pl: ["rodo", "ochrona danych", "prawa do danych"],
      sv: ["gdpr", "dataskydd", "dataskyddsförordningen", "rättigheter"],
      da: ["gdpr", "databeskyttelse", "databeskyttelsesforordningen", "rettigheder"],
    },
  },
  {
    id: "about",
    route: "/about",
    audience: "public",
    labels: {
      en: "About Labour Market AI",
      lt: "Apie Labour Market AI",
      ru: "О Labour Market AI",
      nl: "Over Labour Market AI",
      de: "Über Labour Market AI",
      pl: "O Labour Market AI",
      sv: "Om Labour Market AI",
      da: "Om Labour Market AI",
    },
    synonyms: {
      en: ["about", "what is this", "how it works"],
      lt: ["apie", "kas tai", "kaip veikia"],
      ru: ["о платформе", "что это", "как работает"],
      nl: ["over", "wat is dit", "hoe werkt het"],
      de: ["über", "was ist das", "wie funktioniert es"],
      pl: ["o nas", "co to jest", "jak to działa"],
      sv: ["om", "vad är detta", "hur det fungerar", "om oss"],
      da: ["om", "hvad er det", "sådan fungerer det", "om os"],
    },
  },

  // ── Admin (surfaces ONLY for admin viewers; page enforces its own gate) ─
  {
    id: "admin_control_room",
    route: "/dashboard/admin",
    audience: "admin",
    labels: {
      en: "Admin control room",
      lt: "Administravimo pultas",
      ru: "Панель администратора",
      nl: "Beheerderspaneel",
      de: "Admin-Kontrollraum",
      pl: "Panel administratora",
      sv: "Admins kontrollrum",
      da: "Administratorens kontrolrum",
    },
    synonyms: {
      en: ["admin", "control room", "operator"],
      lt: ["administravimas", "adminas", "valdymas"],
      ru: ["админ", "администрирование"],
      nl: ["admin", "beheer", "beheerder"],
      de: ["admin", "verwaltung", "administrator"],
      pl: ["admin", "panel sterowania", "operator"],
      sv: ["admin", "kontrollrum", "operatör"],
      da: ["admin", "administrator", "kontrolrum", "operatør"],
    },
  },
  {
    // CRM / demand pipeline (control room PR F) — ONE read queue over every
    // existing demand source (requests, public intakes, leads, waitlist).
    // Read-only consolidation; statuses stay verbatim, changes stay on each
    // row's own surface.
    id: "admin_pipeline",
    route: "/dashboard/admin/pipeline",
    audience: "admin",
    labels: {
      en: "Demand pipeline (operator queue)",
      lt: "Paklausos eiga (operatoriaus eilė)",
      ru: "Воронка спроса (очередь оператора)",
      nl: "Vraagpijplijn (operatorwachtrij)",
      de: "Nachfrage-Pipeline (Operator-Warteschlange)",
      pl: "Lejek zapotrzebowania (kolejka operatora)",
      sv: "Behovspipeline (operatörskö)",
      da: "Behovspipeline (operatørkø)",
    },
    synonyms: {
      en: ["pipeline", "crm", "demand pipeline", "sales queue"],
      lt: ["eiga", "crm", "paklausos eiga", "pardavimų eilė"],
      ru: ["воронка", "crm", "очередь спроса"],
      nl: ["pijplijn", "crm", "verkooppijplijn"],
      de: ["pipeline", "crm", "vertriebspipeline"],
      pl: ["lejek", "crm", "lejek zapotrzebowania", "kolejka sprzedaży"],
      sv: ["pipeline", "crm", "behovspipeline", "säljkö"],
      da: ["pipeline", "crm", "behovspipeline", "salgskø"],
    },
  },
  {
    // Public project-cost calculator (ships together with its page in this
    // PR) — deterministic estimate over the shared lib/estimate engine;
    // public route, no account required. Resolved via the (marketing)
    // fallback in routeExists.
    id: "project_cost_calculator",
    route: "/calculators/project-cost",
    audience: "public",
    labels: {
      en: "Project cost calculator",
      lt: "Projekto kainos skaičiuoklė",
      ru: "Калькулятор стоимости проекта",
      nl: "Projectkosten-calculator",
      de: "Projektkosten-Rechner",
      pl: "Kalkulator kosztów projektu",
      sv: "Projektkostnadskalkylator",
      da: "Beregner til projektomkostninger",
    },
    synonyms: {
      en: [
        "calculator",
        "estimate project cost",
        "cost estimate",
        "workforce cost",
      ],
      lt: [
        "skaičiuoklė",
        "projekto kainos skaičiuoklė",
        "apskaičiuoti projekto kainą",
        "sąmata",
      ],
      ru: ["калькулятор", "рассчитать стоимость проекта", "смета"],
      nl: ["calculator", "projectkosten berekenen", "kostenraming"],
      de: ["rechner", "projektkosten berechnen", "kostenschätzung"],
      pl: [
        "kalkulator",
        "oszacuj koszt projektu",
        "kalkulator kosztów projektu",
        "oblicz koszt projektu",
        "kosztorys",
      ],
      sv: [
        "kalkylator",
        "räkna ut projektkostnad",
        "kostnadsberäkning",
        "kostnadskalkyl",
        "personalkostnad",
      ],
      da: ["beregner", "beregn projektomkostninger", "omkostningsberegning", "overslag", "personaleomkostninger"],
    },
  },
] as const;

/** Max results the finder shows — owner rule "max 5 best" (unified-text-
 *  navigation v1). Keeps the list scannable on mobile. */
export const MAX_COMMAND_RESULTS = 5;

/**
 * Normalize for matching: lowercase + strip diacritics so "kortele" finds
 * "kortelė" and "zurnalas" finds "žurnalas". Pure string work — no external
 * library.
 */
export function normalizeForSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/* ── ONE text-matching truth (commands + object search) ────────────────── */

/** Split an already-normalized string into word tokens (any script). */
export function tokenizeForSearch(normalized: string): readonly string[] {
  return normalized.split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 0);
}

/** Typo budget per owner rule: distance ≤1 for tokens ≥5 chars, ≤2 for
 *  tokens ≥8 chars, 0 below (short tokens must match exactly / by prefix). */
export function typoBudget(tokenLength: number): 0 | 1 | 2 {
  if (tokenLength >= 8) return 2;
  if (tokenLength >= 5) return 1;
  return 0;
}

/**
 * Bounded Damerau-Levenshtein (optimal string alignment) edit distance.
 * In-house, deterministic, no dependency (the guard bans fuzzy libraries).
 * Returns `max + 1` as soon as the distance provably exceeds `max`.
 */
export function boundedEditDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (la === 0 || lb === 0) {
    return Math.max(la, lb) <= max ? Math.max(la, lb) : max + 1;
  }
  let prev2: number[] | null = null;
  let prev: number[] = Array.from({ length: lb + 1 }, (_, j) => j);
  for (let i = 1; i <= la; i++) {
    const cur: number[] = [i];
    let rowMin = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1] &&
        prev2 !== null
      ) {
        v = Math.min(v, prev2[j - 2] + 1); // transposition
      }
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[lb] <= max ? prev[lb] : max + 1;
}

/** True when a query token matches a haystack token within the typo budget. */
function tokenWithinTypoBudget(
  queryToken: string,
  haystackToken: string,
): boolean {
  const budget = typoBudget(queryToken.length);
  if (budget === 0) return false;
  if (Math.abs(queryToken.length - haystackToken.length) > budget) return false;
  return boundedEditDistance(queryToken, haystackToken, budget) <= budget;
}

/**
 * The ONE text-matching truth shared by commands AND the object search
 * (lib/search/dashboard-search-model.ts `candidateMatches` calls this):
 * normalized substring first, then all-query-tokens matching haystack tokens
 * by prefix or bounded typo distance. Deterministic, no external library.
 */
export function queryMatchesText(
  text: string,
  normalizedQuery: string,
): boolean {
  const h = normalizeForSearch(text);
  if (h.includes(normalizedQuery)) return true;
  const queryTokens = tokenizeForSearch(normalizedQuery);
  if (queryTokens.length === 0) return false;
  const haystackTokens = tokenizeForSearch(h);
  return queryTokens.every((qt) =>
    haystackTokens.some(
      (ht) => ht.startsWith(qt) || tokenWithinTypoBudget(qt, ht),
    ),
  );
}

/* ── Deterministic ranking (unified-text-navigation v1) ────────────────── */

const SCORE_LABEL_EXACT = 100;
const SCORE_LABEL_PREFIX = 80;
const SCORE_SYNONYM_EXACT = 70;
const SCORE_SYNONYM_PREFIX = 60;
const SCORE_SUBSTRING = 40;
const SCORE_TOKEN_PREFIX = 30;
const SCORE_TOKEN_FUZZY = 20;

/**
 * Score one entry against a normalized query — the single ranking
 * choke-point. 0 = no match. Higher = shown first. Exact label > label
 * prefix > synonym exact > synonym prefix > substring > all-tokens-prefix >
 * bounded typo tolerance. EN label/synonyms participate at synonym rank
 * when the viewer locale is not EN (the EN fallback).
 */
export function scoreCommandEntry(
  entry: CommandEntry,
  normalizedQuery: string,
  locale: ActiveLocale,
): number {
  const q = normalizedQuery;
  const label = normalizeForSearch(entry.labels[locale]);
  const synonyms: string[] = entry.synonyms[locale].map(normalizeForSearch);
  if (locale !== "en") {
    // EN fallback — a viewer on lt/ru/nl/de can always type the English term.
    synonyms.push(
      normalizeForSearch(entry.labels.en),
      ...entry.synonyms.en.map(normalizeForSearch),
    );
  }
  if (label === q) return SCORE_LABEL_EXACT;
  if (label.startsWith(q)) return SCORE_LABEL_PREFIX;
  if (synonyms.some((s) => s === q)) return SCORE_SYNONYM_EXACT;
  if (synonyms.some((s) => s.startsWith(q))) return SCORE_SYNONYM_PREFIX;
  const haystacks = [label, ...synonyms];
  if (haystacks.some((h) => h.includes(q))) return SCORE_SUBSTRING;
  const queryTokens = tokenizeForSearch(q);
  if (queryTokens.length === 0) return 0;
  const haystackTokens = Array.from(
    new Set(haystacks.flatMap((h) => tokenizeForSearch(h))),
  );
  if (
    queryTokens.every((qt) => haystackTokens.some((ht) => ht.startsWith(qt)))
  ) {
    return SCORE_TOKEN_PREFIX;
  }
  if (
    queryTokens.every((qt) =>
      haystackTokens.some(
        (ht) => ht.startsWith(qt) || tokenWithinTypoBudget(qt, ht),
      ),
    )
  ) {
    return SCORE_TOKEN_FUZZY;
  }
  return 0;
}

/**
 * Deterministic scored match over the registry in the viewer's locale (+ EN
 * fallback), restricted to the allowed audiences. Empty / whitespace query
 * → no results (the finder shows nothing until the user types). Ties keep
 * catalogue order (stable explicit-index sort), capped at
 * MAX_COMMAND_RESULTS — the "max 5 best" owner rule.
 */
export function matchCommands(
  query: string,
  locale: ActiveLocale,
  allowedAudiences: ReadonlySet<CommandAudience>,
): readonly CommandEntry[] {
  const q = normalizeForSearch(query);
  if (q.length === 0) return [];
  const scored: { entry: CommandEntry; score: number; index: number }[] = [];
  COMMAND_REGISTRY.forEach((entry, index) => {
    if (!allowedAudiences.has(entry.audience)) return;
    const score = scoreCommandEntry(entry, q, locale);
    if (score > 0) scored.push({ entry, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, MAX_COMMAND_RESULTS).map((s) => s.entry);
}
