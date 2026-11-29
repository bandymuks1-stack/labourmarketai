import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/lib/i18n/navigation";
import {
  matchProfessionAcrossLocales,
  professionRedirectHref,
} from "@/lib/vacancy-store/public-vacancy-profession-match";
import { readCountryParam } from "@/lib/vacancy-store/public-vacancy-country-param";
import { publisherTermsForTypedWord } from "@/lib/vacancy-store/public-vacancy-source-terms";
import { activeLocales } from "@/lib/i18n/config";
import { buttonLinkClassName } from "@/components/ui/Button";
import { buildPageMetadata, buildPageMetadataFor, resolveActiveLocale } from "@/lib/seo/metadata";
import { jobsCanonicalPath } from "@/lib/seo/jobs-canonical";
import {
  browseByProfessionHeading,
  isProfessionPageIndexable,
  knownLiveCount,
  professionPageCopy,
} from "@/lib/seo/jobs-profession-page";
import type { ActiveLocale } from "@/lib/i18n/config";
import {
  searchPublicVacancyPreviews,
  type PublicVacancyPreview,
} from "@/lib/vacancy-store/public-vacancy-preview";
import { PublicVacancyCard } from "@/components/marketing/public-vacancy-card";
import { displayLanguageName } from "@/lib/i18n/language-name";
import { TelemetryView } from "@/components/app/telemetry-view";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { createClient } from "@/lib/supabase/server";
import { hasSessionCookie } from "@/lib/supabase/session-cookie";
import {
  listSavedPublicVacancyIds,
  resolveOwnWorkerId,
} from "@/lib/opportunities/saved-opportunities";
import {
  listMemberVacancyFactsByIds,
  listPublicVacancyPreviewsByIds,
} from "@/lib/vacancy-store/vacancy-read";
import { jsonLdScript } from "@/lib/seo/json-ld";
import { buildJobsListJsonLd, PUBLIC_JOB_GENERIC_TITLE } from "@/lib/seo/public-job-json-ld";
import { MARKETING_ORIGIN } from "@/lib/domain/canonical";
import {
  PUBLIC_VACANCY_PROFESSION_SLUGS,
  readProfessionSlugParam,
} from "@/lib/vacancy-store/public-vacancy-professions";
import { PublicCompanyNeedsSection } from "@/components/marketing/public-company-needs-section";
import { listPublicCompanyNeeds } from "@/lib/opportunities/public-company-needs";

/**
 * THE PUBLIC JOB BOARD.
 *
 * 38,142 live ads existed in production with no PUBLIC surface at all. Members
 * already reach them via /dashboard/opportunities (external-vacancies.ts calls
 * searchPublicVacancies), so the gap was never wiring: `public_vacancies` grants
 * SELECT to `authenticated` only, so every anonymous visitor and every crawler
 * saw nothing and the supply produced zero acquisition. This page is that
 * missing public surface.
 *
 * It shows the ANONYMOUS PROJECTION only (owner directive §5): title, category,
 * employment form, working time, positions, publication date, and compensation
 * where genuinely supplied. Employer identity, location, the full description
 * and the application URL are member-only and are never fetched here — the
 * database function this calls cannot return them.
 */
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string; page?: string; saved?: string; profession?: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const sp = await searchParams;
  const profession = readProfessionSlugParam(sp.profession);
  const path = jobsCanonicalPath({ ...sp, profession });
  // A free-text search or the saved view is the board; so is an unknown slug.
  if (!profession || sp.q || sp.saved) return buildPageMetadataFor("jobs", locale, path);

  // THE PROFESSION PAGE (owner P0, 2026-11-12): its own title, description and
  // canonical, indexable only while it has real demand. This is the SAME read
  // the page body makes, with the same arguments, so the search's in-process
  // cache answers one of the two and the database is asked once.
  const active = resolveActiveLocale(locale);
  const read = await searchPublicVacancyPreviews({
    query: "",
    professionSlug: profession,
    page: boardPage(sp.page),
  });
  const t = await getTranslations({ locale: active, namespace: "professions" });
  const name = t.has(profession as never) ? t(profession as never) : profession;
  const copy = professionPageCopy(active, name, knownLiveCount(read));
  const metadata = buildPageMetadata({
    locale: active,
    path,
    title: copy.heading,
    description: copy.description,
  });
  // Thin or empty: people still reach it, a search engine does not list it.
  return isProfessionPageIndexable(read)
    ? metadata
    : { ...metadata, robots: { index: false, follow: true } };
}

/** The page number the board reads, from the raw `?page=`. */
function boardPage(raw: string | undefined): number {
  return Math.max(1, Number.parseInt(raw ?? "1", 10) || 1);
}

type L = Record<ActiveLocale, string>;

const H1: L = {
  en: "Open jobs",
  lt: "Laisvos darbo vietos",
  ru: "Открытые вакансии",
  nl: "Openstaande vacatures",
  de: "Offene Stellen",
  pl: "Otwarte oferty pracy",
  sv: "Lediga jobb",
};

const INTRO: L = {
  en: "Live vacancies imported from official public employment sources. Sign in to see the employer, the location and how to apply.",
  lt: "Gyvos darbo vietos iš oficialių viešų užimtumo šaltinių. Prisijunk, kad matytum darbdavį, vietovę ir kaip kandidatuoti.",
  ru: "Актуальные вакансии из официальных публичных источников занятости. Войдите, чтобы увидеть работодателя, местоположение и способ подачи заявки.",
  nl: "Actuele vacatures uit officiële openbare arbeidsbronnen. Log in om de werkgever, de locatie en de sollicitatiewijze te zien.",
  de: "Aktuelle Stellen aus offiziellen öffentlichen Arbeitsmarktquellen. Melden Sie sich an, um Arbeitgeber, Ort und Bewerbungsweg zu sehen.",
  pl: "Aktualne oferty pracy importowane z oficjalnych publicznych źródeł zatrudnienia. Zaloguj się, aby zobaczyć pracodawcę, lokalizację i sposób aplikowania.",
  sv: "Aktuella lediga jobb från officiella offentliga arbetsmarknadskällor. Logga in för att se arbetsgivaren, platsen och hur du söker.",
};

/** The intro for someone who is ALREADY signed in. The anonymous intro above
 *  promises the employer, location and apply route "after you sign in" — said to
 *  a signed-in worker it is a false instruction (the board never reads it as
 *  such, but the sentence did). They get the same facts, one tap away. */
const INTRO_MEMBER: L = {
  en: "Live vacancies imported from official public employment sources. Open a vacancy to see the employer, the location and how to apply.",
  lt: "Gyvos darbo vietos iš oficialių viešų užimtumo šaltinių. Atidaryk skelbimą — pamatysi darbdavį, vietovę ir kaip kandidatuoti.",
  ru: "Актуальные вакансии из официальных публичных источников занятости. Откройте вакансию, чтобы увидеть работодателя, местоположение и способ подачи заявки.",
  nl: "Actuele vacatures uit officiële openbare arbeidsbronnen. Open een vacature om de werkgever, de locatie en de sollicitatiewijze te zien.",
  de: "Aktuelle Stellen aus offiziellen öffentlichen Arbeitsmarktquellen. Öffnen Sie eine Stelle, um Arbeitgeber, Ort und Bewerbungsweg zu sehen.",
  pl: "Aktualne oferty pracy importowane z oficjalnych publicznych źródeł zatrudnienia. Otwórz ofertę, aby zobaczyć pracodawcę, lokalizację i sposób aplikowania.",
  sv: "Aktuella lediga jobb från officiella offentliga arbetsmarknadskällor. Öppna en annons för att se arbetsgivaren, platsen och hur du söker.",
};

/** The anonymous search matches the OCCUPATION label (the field the card
 *  shows), never the hidden raw title — matching a hidden field would let a
 *  visitor probe for employer or city names (owner directive 2026-08-24). */
const SEARCH_LABEL: L = {
  en: "Search by occupation",
  lt: "Ieškoti pagal profesiją",
  ru: "Поиск по профессии",
  nl: "Zoeken op beroep",
  de: "Nach Beruf suchen",
  pl: "Szukaj według zawodu",
  sv: "Sök efter yrke",
};

const SEARCH_BUTTON: L = {
  en: "Search",
  lt: "Ieškoti",
  ru: "Искать",
  nl: "Zoeken",
  de: "Suchen",
  pl: "Szukaj",
  sv: "Sök",
};

const PROFESSION_LABEL: L = {
  en: "Profession",
  lt: "Profesija",
  ru: "Профессия",
  nl: "Beroep",
  de: "Beruf",
  pl: "Zawód",
  sv: "Yrke",
};

const PROFESSION_ANY: L = {
  en: "All professions",
  lt: "Visos profesijos",
  ru: "Все профессии",
  nl: "Alle beroepen",
  de: "Alle Berufe",
  pl: "Wszystkie zawody",
  sv: "Alla yrken",
};

const CLEAR_FILTER: L = {
  en: "Clear filter",
  lt: "Išvalyti filtrą",
  ru: "Сбросить фильтр",
  nl: "Filter wissen",
  de: "Filter zurücksetzen",
  pl: "Wyczyść filtr",
  sv: "Rensa filtret",
};

/* `ORIGINAL_LANGUAGE_NOTE` WAS REMOVED HERE (owner rule §1, 2026-09-27).
 *
 * It read "Profesijų pavadinimai rodomi ta kalba, kuria juos paskelbė
 * darbdavys. Filtruok pagal profesiją, kad ieškotum sava kalba." and its own
 * comment said why it existed: "rather than letting a visitor wonder why a
 * Lithuanian page lists Swedish occupation labels."
 *
 * That is a DISCLAIMER COMPENSATING FOR A CONFUSING COMPONENT, which the owner
 * banned outright — and it is now also FALSE. Since the card fix, a mapped ad
 * heads with the localized catalogue name ("Sandėlio darbuotojas") and each card
 * names its own source language on one compact line ("Skelbimo kalba: švedų ·
 * Lagerarbetare"). Verified on deployed production /lt/jobs and /lt.
 *
 * So the page-level sentence was saying something untrue about the page, to
 * excuse a confusion that no longer exists, in a paragraph nobody needed to act
 * on. Removing it loses nothing: the language is still named, per ad, where the
 * reader is actually looking.
 */

const RESULTS: L = {
  en: "vacancies found",
  lt: "rasta darbo vietų",
  ru: "найдено вакансий",
  nl: "vacatures gevonden",
  de: "Stellen gefunden",
  pl: "znalezionych ofert pracy",
  sv: "lediga jobb hittades",
};

/** Named, so a zero result is an answer about THIS filter rather than a
 *  vague nothing. {profession} is the catalogue name in the reader's locale. */
const EMPTY_FOR_PROFESSION: Record<ActiveLocale, (p: string) => string> = {
  en: (p) => `No open jobs for ${p} right now.`,
  lt: (p) => `Šiuo metu nėra laisvų darbo vietų: ${p}.`,
  ru: (p) => `Сейчас нет открытых вакансий: ${p}.`,
  nl: (p) => `Momenteel geen openstaande vacatures voor ${p}.`,
  de: (p) => `Derzeit keine offenen Stellen für ${p}.`,
  pl: (p) => `Obecnie brak otwartych ofert pracy: ${p}.`,
  sv: (p) => `Det finns inga lediga jobb för ${p} just nu.`,
};

/**
 * BOTH filters were applied, so both are named.
 *
 * The RPC ANDs the profession and the search term. Reporting only the
 * profession would state "there are no welder jobs" when the truth is "no
 * welder job also matched your words" — a false claim about the supply,
 * produced by an empty state that forgot half of what was asked. The two
 * predicates are stated together for the same reason the filtered message
 * names the profession at all.
 */
const EMPTY_FOR_PROFESSION_AND_QUERY: Record<
  ActiveLocale,
  (p: string, q: string) => string
> = {
  en: (p, q) => `No open jobs for ${p} matching “${q}” right now.`,
  lt: (p, q) => `Šiuo metu nėra laisvų darbo vietų: ${p} pagal „${q}“.`,
  ru: (p, q) => `Сейчас нет открытых вакансий: ${p} по запросу «${q}».`,
  nl: (p, q) => `Momenteel geen openstaande vacatures voor ${p} met “${q}”.`,
  de: (p, q) => `Derzeit keine offenen Stellen für ${p} mit „${q}“.`,
  pl: (p, q) => `Obecnie brak otwartych ofert pracy: ${p} dla „${q}”.`,
  sv: (p, q) => `Det finns inga lediga jobb för ${p} som matchar ”${q}” just nu.`,
};

const EMPTY: L = {
  en: "No vacancies match this search right now. Try a broader job title.",
  lt: "Pagal šią paiešką darbo vietų nerasta. Pabandyk platesnį pareigų pavadinimą.",
  ru: "По этому запросу вакансий не найдено. Попробуйте более общее название.",
  nl: "Geen vacatures voor deze zoekopdracht. Probeer een bredere functietitel.",
  de: "Keine Stellen für diese Suche. Versuchen Sie eine breitere Bezeichnung.",
  pl: "Żadna oferta pracy nie pasuje teraz do tego wyszukiwania. Spróbuj ogólniejszej nazwy stanowiska.",
  sv: "Inga lediga jobb matchar sökningen just nu. Prova en bredare yrkestitel.",
};

/**
 * A typed job word the catalogue has no profession for (`slaugytoja`,
 * `Buchhalter`): the same job as each publisher writes it, every language side
 * by side, each a normal search (lib/vacancy-store/public-vacancy-source-terms.ts).
 * An action, not a disclaimer: without it the visitor read "0 vacancies".
 */
const SAME_JOB_SEARCH: L = {
  en: "Search the same job:",
  lt: "Ieškok to paties darbo:",
  ru: "Искать ту же работу:",
  nl: "Zoek dezelfde functie:",
  de: "Dieselbe Tätigkeit suchen:",
  pl: "Szukaj tej samej pracy:",
  sv: "Sök samma yrke:",
};

/** Honest state: the feature is not switched on — NOT "there are no jobs". */
const NOT_PROVISIONED: L = {
  en: "The public job board is not enabled yet.",
  lt: "Vieša darbo skelbimų lenta dar neįjungta.",
  ru: "Публичная доска вакансий ещё не включена.",
  nl: "Het openbare vacaturebord is nog niet ingeschakeld.",
  de: "Das öffentliche Stellenboard ist noch nicht aktiviert.",
  pl: "Publiczna tablica ofert pracy nie jest jeszcze włączona.",
  sv: "Den publika jobbtavlan är inte aktiverad än.",
};

/** Honest state: the read did not answer in time — NOT "0 vacancies found",
 *  NOT an error page. Three different facts, and the person is owed the true
 *  one. The cause that produced 1,595 of these in 24 h was fixed on
 *  2026-09-08 (ledger 20260908110702); this state remains because a timeout
 *  is always possible and its SHAPE must never regress into a fake zero. */
const UNAVAILABLE: L = {
  en: "The job board did not answer in time. Please try again in a moment.",
  lt: "Darbo skelbimų lenta laiku neatsakė. Pabandyk dar kartą po akimirkos.",
  ru: "Доска вакансий не ответила вовремя. Попробуйте ещё раз через минуту.",
  nl: "Het vacaturebord antwoordde niet op tijd. Probeer het zo opnieuw.",
  de: "Das Stellenboard hat nicht rechtzeitig geantwortet. Bitte gleich noch einmal versuchen.",
  pl: "Tablica ofert pracy nie odpowiedziała na czas. Spróbuj ponownie za chwilę.",
  sv: "Jobbtavlan svarade inte i tid. Försök igen om en stund.",
};

/**
 * `?country=` IS NOT A FILTER YET (owner 2026-11-09). The search has no country
 * argument until the RED country filter is applied, so a link to
 * `/jobs?country=NO` must not look like the Norwegian jobs: the page says it is
 * showing every country. See lib/vacancy-store/public-vacancy-country-param.ts.
 */
const COUNTRY_NOT_FILTERED: Record<ActiveLocale, (country: string | null) => string> = {
  en: (c) => `${c ? `Filtering by country (${c}) is` : "Filtering by country is"} not available yet. Showing jobs from all countries.`,
  lt: (c) => `${c ? `Filtras pagal šalį (${c})` : "Filtras pagal šalį"} dar neveikia. Rodomi visų šalių darbo skelbimai.`,
  ru: (c) => `${c ? `Фильтр по стране (${c})` : "Фильтр по стране"} пока недоступен. Показаны вакансии из всех стран.`,
  nl: (c) => `${c ? `Filteren op land (${c})` : "Filteren op land"} is nog niet beschikbaar. Vacatures uit alle landen worden getoond.`,
  de: (c) => `${c ? `Der Länderfilter (${c})` : "Der Länderfilter"} ist noch nicht verfügbar. Angezeigt werden Stellen aus allen Ländern.`,
  pl: (c) => `${c ? `Filtr według kraju (${c})` : "Filtr według kraju"} nie jest jeszcze dostępny. Pokazujemy oferty ze wszystkich krajów.`,
  sv: (c) => `${c ? `Filtrering efter land (${c})` : "Filtrering efter land"} är inte tillgänglig än. Jobb från alla länder visas.`,
};

const SAVED_TAB: L = {
  en: "Saved",
  lt: "Išsaugoti",
  ru: "Сохранённые",
  nl: "Bewaard",
  de: "Gemerkt",
  pl: "Zapisane",
  sv: "Sparade",
};

const ALL_TAB: L = {
  en: "All jobs",
  lt: "Visos darbo vietos",
  ru: "Все вакансии",
  nl: "Alle vacatures",
  de: "Alle Stellen",
  pl: "Wszystkie oferty pracy",
  sv: "Alla jobb",
};

/** The saved list is a PRIVATE bookmark list: nobody but this worker ever sees
 *  it, and saving tells no employer anything. Say so, so it is not read as an
 *  application or an expression of interest. */
const SAVED_NOTE: L = {
  en: "Your private bookmarks. Only you can see this list — saving tells the employer nothing.",
  lt: "Tavo privatūs žymekliai. Šį sąrašą matai tik tu — išsaugojimas darbdaviui nieko nepraneša.",
  ru: "Ваши личные закладки. Этот список видите только вы — сохранение ничего не сообщает работодателю.",
  nl: "Je privé-bladwijzers. Alleen jij ziet deze lijst — bewaren laat de werkgever niets weten.",
  de: "Ihre privaten Lesezeichen. Nur Sie sehen diese Liste — das Merken teilt dem Arbeitgeber nichts mit.",
  pl: "Twoje prywatne zakładki. Tylko Ty widzisz tę listę — zapisanie nic nie mówi pracodawcy.",
  sv: "Dina privata bokmärken. Bara du ser den här listan – att spara säger ingenting till arbetsgivaren.",
};

const SAVED_EMPTY: L = {
  en: "You have not saved any job yet. Open a job and use Save to keep it here.",
  lt: "Kol kas neišsaugojai nė vienos darbo vietos. Atidaryk skelbimą ir paspausk „Išsaugoti“.",
  ru: "Вы ещё ничего не сохранили. Откройте вакансию и нажмите «Сохранить».",
  nl: "Je hebt nog niets bewaard. Open een vacature en gebruik Bewaren.",
  de: "Sie haben noch nichts gemerkt. Öffnen Sie eine Stelle und nutzen Sie Merken.",
  pl: "Nie masz jeszcze zapisanej żadnej oferty pracy. Otwórz ofertę i użyj „Zapisz”.",
  sv: "Du har inte sparat något jobb än. Öppna ett jobb och tryck på ”Spara jobbet” så hamnar det här.",
};

/** The anonymous card's honest line where the member facts would be (owner
 *  P0-3, 2026-11-03): they exist, they open after sign-in (directive 2026-08-24). */
const LOCKED_FACTS: L = {
  en: "Employer and location: after sign-in",
  lt: "Darbdavys ir vieta: prisijungus",
  ru: "Работодатель и место: после входа",
  nl: "Werkgever en locatie: na inloggen",
  de: "Arbeitgeber und Ort: nach der Anmeldung",
  pl: "Pracodawca i miejsce: po zalogowaniu",
  sv: "Arbetsgivare och plats: efter inloggning",
};

/** Saved ads can expire or be withdrawn without removing their bookmarks. */
const SAVED_ALL_CLOSED: L = {
  en: "The saved jobs are no longer available.",
  lt: "Išsaugoti darbo skelbimai nebeprieinami.",
  ru: "Сохранённые вакансии больше недоступны.",
  nl: "De bewaarde vacatures zijn niet meer beschikbaar.",
  de: "Die gemerkten Stellen sind nicht mehr verfügbar.",
  pl: "Zapisane oferty nie są już dostępne.",
  sv: "De sparade jobben är inte längre tillgängliga.",
};

const SAVED_BADGE: L = {
  en: "Saved",
  lt: "Išsaugota",
  ru: "Сохранено",
  nl: "Bewaard",
  de: "Gemerkt",
  pl: "Zapisano",
  sv: "Sparad",
};

const PREV: L = {
  en: "Previous",
  lt: "Ankstesnis",
  ru: "Назад",
  nl: "Vorige",
  de: "Zurück",
  pl: "Poprzednia",
  sv: "Föregående",
};

const NEXT: L = {
  en: "Next",
  lt: "Kitas",
  ru: "Далее",
  nl: "Volgende",
  de: "Weiter",
  pl: "Następna",
  sv: "Nästa",
};

export default async function JobsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    page?: string;
    saved?: string;
    profession?: string;
    country?: string;
  }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const active = resolveActiveLocale(locale);
  const sp = await searchParams;

  const query = typeof sp.q === "string" ? sp.q.slice(0, 120) : "";
  // Closed set: an unknown slug becomes "no filter" rather than reaching the
  // SQL function as free text.
  const profession = readProfessionSlugParam(sp.profession);
  // Read only to SAY it is not applied: the search takes no country yet.
  const countryParam = readCountryParam(sp.country);
  // The ONE registry — slug → name in the reader's language. 17,145 browsable
  // ads carry a slug the categorizer derived, so this is how a worker searches
  // Swedish supply in Lithuanian without knowing a word of Swedish.
  const tProfession = await getTranslations("professions");
  const localizedProfessionName = (slug: string | null): string | null =>
    slug && tProfession.has(slug as never) ? tProfession(slug as never) : null;
  const professionName = (slug: string): string => localizedProfessionName(slug) ?? slug;
  // THE AD'S OWN LANGUAGE, named only when it is not the reader's — the SAME
  // condition and the SAME copy `/jobs/[id]` already uses, so the board and the
  // detail page say one thing (owner §6, 2026-09-27). Nothing is translated and
  // nothing leaves the platform; this is the honest fallback that stops a
  // Swedish occupation standing on the card as an unexplained second title.
  const tRoot = await getTranslations();
  const sourceLanguageLabel = (code: string | null): string | undefined =>
    code && code.slice(0, 2) !== active
      ? tRoot("vacancySources.language.originalIn", {
          language: displayLanguageName(code, active),
        })
      : undefined;
  const professionOptions = PUBLIC_VACANCY_PROFESSION_SLUGS.map((slug) => ({
    slug,
    label: professionName(slug),
  })).sort((a, b) => a.label.localeCompare(b.label, active));
  // A typed word that IS a catalogue profession in the reader's language
  // ("valytojas") would otherwise search Swedish publisher labels and report a
  // false zero. Resolve it through the same slug filter, in the URL, so reload,
  // share and "clear filter" all behave as for a picked profession.
  // The other active catalogues are tried only when the reader's own finds
  // nothing ("welder" on the Lithuanian board) — see matchProfessionAcrossLocales.
  if (!profession && query && sp.saved !== "1") {
    const others = await Promise.all(
      activeLocales
        .filter((l) => l !== active)
        .map(async (locale) => {
          const t = await getTranslations({ locale, namespace: "professions" });
          return PUBLIC_VACANCY_PROFESSION_SLUGS.map((slug) => ({
            slug,
            label: t.has(slug as never) ? t(slug as never) : slug,
          }));
        }),
    );
    const mapped = matchProfessionAcrossLocales(query, professionOptions, others);
    if (mapped) redirect({ href: professionRedirectHref(mapped, sp.page), locale: active });
  }
  const page = boardPage(sp.page);
  const wantsSaved = sp.saved === "1";

  // ── THE RETURN PATH ────────────────────────────────────────────────────────
  // A bookmark a worker cannot get back to is not a bookmark. Saving lives on
  // /jobs/[id]; this is where the saved ads are READ back, on the same board,
  // in the same card — one list, not a second product surface.
  //
  // The whole block is skipped for a caller with no session cookie, so the
  // anonymous board (and every crawler hit) still costs exactly one query and
  // never touches the auth server.
  const signedIn = await hasSessionCookie();
  const supabase = signedIn ? await createClient() : null;
  const runBoardSearch = () =>
    searchPublicVacancyPreviews({
      query,
      professionSlug: profession,
      page,
    });
  // The board's read needs nothing from the session, so a signed-in person does
  // not wait for their bookmarks before it starts (2026-11-04: on a first search
  // the two together took 1.1 s in sequence before the search's own 1.1 s). The
  // saved view never replaces a failed bookmark read with unrelated search results.
  // Owner principle C (2026-11-12): needs of companies that are NOT verified and
  // that the company itself chose to "Publish publicly", admitted by the
  // database's one rule and labelled "Company not confirmed". Verified
  // companies' needs are not listed here (their visibility is unchanged).
  // First page of the board only, never the personal saved view.
  const showCompanyNeeds = !wantsSaved && page === 1;
  const [member, earlyBoardSearch, companyNeeds] = await Promise.all([
    (async () => {
      const u = supabase ? (await supabase.auth.getUser()).data.user : null;
      const id = supabase && u ? await resolveOwnWorkerId(supabase, u.id) : null;
      const saved =
        supabase && id
          ? await listSavedPublicVacancyIds(supabase, id)
          : { vacancyIds: new Set<string>(), available: false };
      return { user: u, mySaved: saved, hasWorkerProfile: id !== null };
    })(),
    wantsSaved ? null : runBoardSearch(),
    showCompanyNeeds ? listPublicCompanyNeeds({ query }, supabase ?? undefined) : null,
  ]);
  const { user, mySaved, hasWorkerProfile } = member;

  // Saved view: the worker's own ids, resolved to previews through the member
  // read path under their OWN client. Expired/withdrawn bookmarks drop out
  // there, so this list can never show a job the board itself refuses to show.
  let savedPreviews: readonly PublicVacancyPreview[] = [];
  // A failed resolve is NOT "you saved nothing": it renders the board's own
  // "did not answer" line instead of the empty-state copy.
  const showSaved = wantsSaved && hasWorkerProfile;
  let savedReadFailed = showSaved && !mySaved.available;
  if (showSaved && mySaved.available && supabase) {
    try {
      const r = await listPublicVacancyPreviewsByIds(
        supabase,
        [...mySaved.vacancyIds],
        new Date().toISOString(),
      );
      if (r.status === "ok") savedPreviews = r.previews;
      else savedReadFailed = true;
    } catch {
      savedReadFailed = true;
    }
  }
  // The tab counts what the saved view can actually show. Off that view the
  // raw bookmark count stands (resolving every bookmark on each board render
  // would add a query for every visitor); on it, closed ads drop out of the
  // number exactly as they drop out of the list.
  const savedTabCount =
    showSaved && !savedReadFailed ? savedPreviews.length : mySaved.vacancyIds.size;

  const result = showSaved
    ? { status: "ok" as const, vacancies: [], totalCount: 0, hasMore: false }
    : (earlyBoardSearch ?? (await runBoardSearch()));

  // The same job in the publishers' own words, when the typed word has no
  // catalogue profession. Empty for every other search.
  const publisherTerms =
    !profession && query && !wantsSaved ? publisherTermsForTypedWord(query) : [];

  const pageHref = (p: number) => {
    const qs = new URLSearchParams();
    if (query) qs.set("q", query);
    // Dropping the filter on page 2 would silently widen the result set under
    // the reader — the same bug class as a search box that forgets its term.
    if (profession) qs.set("profession", profession);
    if (p > 1) qs.set("page", String(p));
    const s = qs.toString();
    return s ? `/jobs?${s}` : "/jobs";
  };

  // MEMBER FACTS (owner P0-3, 2026-11-03): a signed-in person's card shows who
  // publishes the ad and where the work is. Read under their OWN client for
  // exactly the rows this page shows; an anonymous visitor costs no extra read.
  const shownIds = [
    ...savedPreviews.map((v) => v.id),
    ...(result.status === "ok" ? result.vacancies.map((v) => v.id) : []),
  ];
  const memberFacts =
    supabase && user && shownIds.length > 0
      ? await listMemberVacancyFactsByIds(supabase, shownIds)
      : null;
  const regionName = (() => {
    try {
      return new Intl.DisplayNames([active], { type: "region" });
    } catch {
      return null;
    }
  })();
  const cardFacts = (id: string) => {
    if (!memberFacts) return undefined;
    const f = memberFacts.get(id);
    if (!f) return null;
    const country = f.country ? (regionName?.of(f.country.toUpperCase()) ?? f.country) : null;
    const place = [f.city ?? f.region, country].filter(Boolean).join(", ") || null;
    return { employer: f.employerName, place, attributionCode: f.attributionCode, hasApplicationUrl: Boolean(f.applicationUrl) };
  };
  const lockedFactsLabel = user ? undefined : LOCKED_FACTS[active];

  // A PAGE PAST THE END IS NOT AN EMPTY BOARD (2026-10-08 walk). The count
  // rides on the page's own rows, so `?page=9999` read "0 vacancies found"
  // over 50,000 live ads. An empty page beyond the first goes back to the
  // first page of the SAME search, which tells the truth about the count.
  if (!showSaved && result.status === "ok" && result.vacancies.length === 0 && page > 1) {
    redirect({ href: pageHref(1), locale: active });
  }

  // The profession version of the board: its own heading and scope line, the
  // same ones its <head> carries. A free-text search inside a profession is a
  // search result, not that page.
  const professionCopy =
    profession && !query && !showSaved
      ? professionPageCopy(
          active,
          professionName(profession),
          result.status === "ok" ? result.totalCount : null,
        )
      : null;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      {/* Anonymous-safe structured data (owner 2026-10-14 §8; port of #1433):
          a CollectionPage/ItemList of positions by occupation label, built
          ONLY from the anonymous preview shape — employer, location, title,
          source and links cannot appear (guard: lib/seo/public-job-json-ld.test.ts).
          Never on the personal "saved" view. No JobPosting by design. */}
      {!showSaved && result.status === "ok" && result.vacancies.length > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: jsonLdScript(
              buildJobsListJsonLd({
                origin: MARKETING_ORIGIN,
                locale: active,
                name: professionCopy?.heading ?? H1[active],
                description: professionCopy?.description ?? INTRO[active],
                path: professionCopy ? pageHref(1) : undefined,
                previews: result.vacancies,
                genericTitle: PUBLIC_JOB_GENERIC_TITLE[active],
                localizedName: (vacancy) => localizedProfessionName(vacancy.professionSlug),
              }),
            ),
          }}
        />
      )}
      {/* FUNNEL (acquisition loop P0): JOB_IMPRESSION — one board render per
          tab session, with how many ads it showed. An `unavailable` read
          (the search did not answer in time) is `success:false` with a zero
          count, never "zero jobs": the two are different facts and the
          owner's question is where visitors leave. */}
      <TelemetryView
        event={FUNNEL_EVENTS.jobBoardViewed}
        metadata={{
          surface: showSaved ? "public_jobs_saved" : profession ? "public_jobs_profession" : "public_jobs",
          role_context: user ? "member" : "anonymous",
          success: !savedReadFailed && result.status !== "unavailable",
          candidate_count: showSaved ? savedPreviews.length : result.vacancies.length,
        }}
      />
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
        {professionCopy?.heading ?? H1[active]}
      </h1>
      <p className="mt-3 max-w-2xl text-sm text-text-muted sm:text-base">
        {(user ? INTRO_MEMBER : INTRO)[active]}
      </p>
      {professionCopy && (
        <p
          data-testid="public-jobs-profession-scope"
          className="mt-2 max-w-2xl text-sm text-text-muted"
        >
          {professionCopy.scopeNote}{" "}
          <Link href="/jobs" className="underline underline-offset-4">
            {professionCopy.allJobsLink}
          </Link>
        </p>
      )}

      {/* A PLAIN GET FORM, no client JS. The board is the crawler-facing
          surface and the first thing a worker with a poor connection loads;
          every filter state is therefore a real URL that can be linked,
          shared and indexed. */}
      <form action={`/${active}/jobs`} method="get" data-testid="public-jobs-search" className="mt-6 flex flex-wrap gap-2">
        <label htmlFor="q" className="sr-only">
          {SEARCH_LABEL[active]}
        </label>
        <input
          id="q"
          name="q"
          type="search"
          defaultValue={query}
          placeholder={SEARCH_LABEL[active]}
          maxLength={120}
          className="min-w-0 basis-full rounded-md border border-border-subtle bg-surface-1 px-3 py-2 text-sm sm:flex-1 sm:basis-0"
        />
        {/* THE FILTER THAT LETS A WORKER SEARCH IN THEIR OWN LANGUAGE. The
            free-text box matches the publisher's own words, so on a supply
            that is 100% Swedish it only answers Swedish. The slug does not
            care what language the ad is in. */}
        <label htmlFor="profession" className="sr-only">
          {PROFESSION_LABEL[active]}
        </label>
        <select
          id="profession"
          name="profession"
          defaultValue={profession ?? ""}
          className="min-w-0 flex-1 rounded-md border border-border-subtle bg-surface-1 px-3 py-2 text-sm sm:flex-none"
        >
          <option value="">{PROFESSION_ANY[active]}</option>
          {professionOptions.map((o) => (
            <option key={o.slug} value={o.slug}>
              {o.label}
            </option>
          ))}
        </select>
        <button type="submit" className={buttonLinkClassName("primary")}>
          {SEARCH_BUTTON[active]}
        </button>
      </form>

      {/* Only the worker's own saved view. Keep its navigation on read failure
          so the worker can return to all jobs; never show a false zero count. */}
      {(mySaved.available || showSaved) && (
        <nav data-testid="public-jobs-tabs" className="mt-6 flex flex-wrap gap-2 text-sm">
          <Link
            href="/jobs"
            aria-current={showSaved ? undefined : "page"}
            className={
              showSaved
                ? "rounded-full border px-3 py-1 text-text-muted"
                : "rounded-full border border-text-primary px-3 py-1 font-medium"
            }
          >
            {ALL_TAB[active]}
          </Link>
          <Link
            href="/jobs?saved=1"
            aria-current={showSaved ? "page" : undefined}
            className={
              showSaved
                ? "rounded-full border border-text-primary px-3 py-1 font-medium"
                : "rounded-full border px-3 py-1 text-text-muted"
            }
          >
            {SAVED_TAB[active]}{!savedReadFailed && ` (${savedTabCount})`}
          </Link>
        </nav>
      )}

      {countryParam.requested && !showSaved && (
        <p
          role="note"
          data-testid="public-jobs-country-not-filtered"
          className="mt-6 rounded-md border border-dashed p-4 text-sm text-text-muted"
        >
          {COUNTRY_NOT_FILTERED[active](
            countryParam.code ? (regionName?.of(countryParam.code) ?? countryParam.code) : null,
          )}
        </p>
      )}

      {showSaved ? (
        <>
          <p className="mt-6 text-sm text-text-muted">
            {SAVED_NOTE[active]}
          </p>
          {savedReadFailed ? (
            <p
              role="status"
              data-testid="public-jobs-saved-unavailable"
              className="mt-8 rounded-md border border-dashed p-6 text-sm text-text-muted"
            >
              {UNAVAILABLE[active]}
            </p>
          ) : savedPreviews.length === 0 ? (
            <p
              data-testid="public-jobs-saved-empty"
              className="mt-8 rounded-md border border-dashed p-6 text-sm text-text-muted"
            >
              {mySaved.vacancyIds.size > 0 ? SAVED_ALL_CLOSED[active] : SAVED_EMPTY[active]}
            </p>
          ) : (
            <ul data-testid="public-jobs-saved-list" className="mt-6 space-y-3">
              {savedPreviews.map((v) => (
                <li key={v.id}>
                  <PublicVacancyCard
                    vacancy={v}
                    locale={active}
                    headingFallback={localizedProfessionName(v.professionSlug) ?? undefined}
                    genericTitle={PUBLIC_JOB_GENERIC_TITLE[active]}
                    sourceLanguageLabel={sourceLanguageLabel(v.sourceLanguage)}
                    memberFacts={cardFacts(v.id)}
                    lockedFactsLabel={lockedFactsLabel}
                    savedLabel={SAVED_BADGE[active]}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      ) : result.status === "not_provisioned" ? (
        <p className="mt-10 rounded-md border border-dashed p-6 text-sm text-text-muted">
          {NOT_PROVISIONED[active]}
        </p>
      ) : result.status === "unavailable" ? (
        <p
          role="status"
          data-testid="public-jobs-unavailable"
          className="mt-10 rounded-md border border-dashed p-6 text-sm text-text-muted"
        >
          {UNAVAILABLE[active]}
        </p>
      ) : (
        <>
          {companyNeeds?.status === "ok" ? (
            <PublicCompanyNeedsSection needs={companyNeeds.needs} signedIn={user !== null} locale={active} />
          ) : null}

          {/* role="status": a search is a full navigation, so the result count
              is the one thing a screen reader must hear after it lands. */}
          <p role="status" data-testid="public-jobs-count" className="mt-6 text-sm text-text-muted">
            {new Intl.NumberFormat(active).format(result.totalCount)} {RESULTS[active]}
          </p>
          {publisherTerms.length > 0 && (
            <p
              data-testid="public-jobs-same-job-search"
              className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-text-secondary"
            >
              <span>{SAME_JOB_SEARCH[active]}</span>
              {publisherTerms.map((t) => (
                <Link
                  key={`${t.language}:${t.term}`}
                  href={`/jobs?q=${encodeURIComponent(t.term)}`}
                  className="inline-block py-1.5 underline underline-offset-4 hover:text-text-primary"
                >
                  <span lang={t.language}>{t.term}</span> ({displayLanguageName(t.language, active)})
                </Link>
              ))}
            </p>
          )}

          {result.vacancies.length === 0 ? (
            <div data-testid="public-jobs-empty" className="mt-8 rounded-md border border-dashed p-6 text-sm text-text-muted">
              {/* A zero result NAMES the filter that produced it. Ten catalogue
                  professions have no live ad today, and "nothing found" without
                  saying what was asked reads as "the board is broken". */}
              <p>
                {profession && query
                  ? EMPTY_FOR_PROFESSION_AND_QUERY[active](
                      professionName(profession),
                      query,
                    )
                  : profession
                    ? EMPTY_FOR_PROFESSION[active](professionName(profession))
                    : EMPTY[active]}
              </p>
              {profession && (
                <Link
                  href={query ? `/jobs?q=${encodeURIComponent(query)}` : "/jobs"}
                  className="mt-3 inline-block underline underline-offset-4"
                >
                  {CLEAR_FILTER[active]}
                </Link>
              )}
            </div>
          ) : (
            <ul data-testid="public-jobs-list" className="mt-6 space-y-3">
              {result.vacancies.map((v) => (
                <li key={v.id}>
                  <PublicVacancyCard
                    vacancy={v}
                    locale={active}
                    headingFallback={localizedProfessionName(v.professionSlug) ?? undefined}
                    genericTitle={PUBLIC_JOB_GENERIC_TITLE[active]}
                    sourceLanguageLabel={sourceLanguageLabel(v.sourceLanguage)}
                    memberFacts={cardFacts(v.id)}
                    lockedFactsLabel={lockedFactsLabel}
                    savedLabel={
                      mySaved.vacancyIds.has(v.id)
                        ? SAVED_BADGE[active]
                        : undefined
                    }
                  />
                </li>
              ))}
            </ul>
          )}

          {(page > 1 || result.hasMore) && (
            <nav data-testid="public-jobs-pager" className="mt-8 flex items-center justify-between gap-3">
              {page > 1 ? (
                <Link
                  href={pageHref(page - 1)}
                  className={buttonLinkClassName("secondary")}
                >
                  ← {PREV[active]}
                </Link>
              ) : (
                <span />
              )}
              {result.hasMore && (
                <Link
                  href={pageHref(page + 1)}
                  className={buttonLinkClassName("secondary")}
                >
                  {NEXT[active]} →
                </Link>
              )}
            </nav>
          )}
        </>
      )}

      {/* EVERY PROFESSION IS ONE PLAIN LINK AWAY. The filter above is a select
          inside a form, which a crawler does not submit, so without these
          links no profession page could be found from the board. */}
      {!showSaved && (
        <nav
          aria-labelledby="jobs-by-profession"
          data-testid="public-jobs-by-profession"
          className="mt-12 border-t border-border-subtle pt-8"
        >
          <h2 id="jobs-by-profession" className="text-lg font-semibold tracking-tight">
            {browseByProfessionHeading(active)}
          </h2>
          <ul className="mt-3 flex flex-wrap gap-x-4 text-sm">
            {professionOptions.map((o) => (
              <li key={o.slug}>
                <Link
                  href={`/jobs?profession=${o.slug}`}
                  aria-current={o.slug === profession && !query ? "page" : undefined}
                  className="inline-block py-1.5 text-text-muted underline underline-offset-4 hover:text-text-primary"
                >
                  {o.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}

