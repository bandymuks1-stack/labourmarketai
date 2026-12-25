/**
 * IS THIS SENTENCE DANISH? (pure) — the Danish twin of `looks-swedish.ts`,
 * with the same rule and for the same reason.
 *
 * The chat router and its readers are SHARED, and Danish everyday words are
 * other languages' words too: `er` is German, `mit` and `alle` German, `mine`
 * English, `tak` Polish, `vis` Dutch, `af` Dutch, `kok` Dutch, `kun` Dutch.
 * A Danish addition may never change how another language's sentence is routed
 * or read, so Danish vocabulary applies only to a sentence that IS Danish, and
 * this is the ONE place that decides it — from evidence no other served
 * language produces:
 *
 *   • æ or ø in an ordinary (lower-case) word,
 *   • a word that is not a word in lt / en / ru / de / nl / pl / sv ("jeg",
 *     "ikke", "hvad", "arbejde", "uger" …),
 *   • a word START or END only Danish has ("arbejds…", "virksomhed…",
 *     "…arbejder"), or
 *   • words that are Danish only together ("vis mit", "brug for").
 *
 * SWEDISH is the closest neighbour. A sentence that carries a plainly Swedish
 * word ("jag", "och", "inte", "från" …) is not Danish, and what the two share
 * ("i dag", "på", "har", "vi", "projektet") is no evidence here.
 *
 * NORWEGIAN shares most of these words and is not a served interface language:
 * a Norwegian sentence is read with the Danish vocabulary.
 *
 * A MISS IS SAFE, A FALSE HIT IS NOT: a short Danish input with no marker
 * ("CV", "Ja", "8 timer") is read as every other language's sentence is.
 * `lib/conversation/other-languages-unchanged-by-da.test.ts` pins that no
 * sentence of the recorded corpus of the other languages is taken for Danish.
 *
 * Reads the RAW sentence, never the diacritic-folded one.
 */

/** Whole words, lower-cased, compared against the raw sentence's tokens. A
 *  word with æ / ø is listed only for its capitalised form ("Åbn", "Søger")
 *  or for how it is typed without the letter ("soeger"). */
const DANISH_WORDS: ReadonlySet<string> = new Set([
  // pronouns, question words, particles
  "jeg", "ikke", "hvad", "hvor", "hvem", "hvilke", "hvilken", "hvilket", "hvordan", "hvornår", "hvornaar",
  "hvorfor", "hvis", "nogen", "noget", "nogle", "også", "ogsaa", "uden", "meget", "flere", "fra", "vores",
  "jeres", "deres", "denne", "disse", "dette", "intet", "andet", "hver", "hvert", "endnu", "allerede", "tilbage", "stadig", "tidligere", "bliver", "blive", "måske", "lige", "selv", "siden", "indtil", "mellem",
  // time
  "uge", "ugen", "uger", "ugers", "ugentlig", "måned", "måneden", "måneder", "maaned", "maaneder",
  "mandags", "tirsdag", "tirsdags", "lørdag", "søndag", "forgårs", "næste", "naeste", "sidste",
  "forrige",
  // work verbs
  "søger", "soeger", "behøver", "arbejder", "arbejde", "arbejdede", "arbejdet", "jobbede",
  "lavede", "opret", "oprette", "opretter", "åbn", "åbne", "åbner", "aabn", "ændr", "ændre",
  "aendr", "tilføj", "tilføje", "tilfoej", "hent", "hente", "invitere", "påmind", "paamind", "oversæt",
  "oversætte", "bekræft", "bekræfte", "bekraeft", "godkend", "godkende", "godkendt", "godkendte", "foreslå",
  "foreslået", "tilbyder", "tilbyde", "tilbyd", "sælge", "sælger", "udlejer", "udleje", "udlejes",
  "accepterer", "indsend", "indtast", "udfyld", "udfylde", "tildel", "tildele", "omdøb", "opdater", "aflys", "afslut",
  "afbryd", "annuller", "genåbn", "genoptag", "talte", "lærte", "ledede", "hjalp", "hjælp", "startede", "begyndte",
  "svejsede", "malede", "byggede", "registrer", "eksportere", "vedhæft", "tilknyt", "anmod", "udfører",
  "gemt", "slette", "fjern", "giv", "udlej", "udlån",
  // work nouns and adjectives
  "firmaet", "medarbejder", "medarbejdere", "opgaver", "opgaverne", "tilbud", "tilbuddet", "tilbuddene",
  "beskeder", "beskederne", "stillinger", "jobopslag", "erhverv", "færdighed", "færdigheder", "kompetencer",
  "løn", "lønnen", "sygeplejerske", "murere", "svejser", "svejsere", "blikkenslager", "pædagog",
  "timeseddel", "timesedler", "timesedlen", "dagbog", "dagbogen", "indlæg", "feriedage", "sygdom", "syg",
  "bolig", "indkvartering", "kørekort", "ansatte", "holdets", "blokeret", "forsinket", "forsinkede",
  "afsluttet", "påbegyndt", "nyt", "adgangskode", "adgangskoden", "mulighed", "muligheder",
  "projekter", "projekterne", "dokumenter", "erfaring", "sjak", "sjakket", "stillingen",
  "annoncer", "kontrakter", "aftale", "aftalen", "elektrikere", "forslaget",
  // what people name when they ask for a screen or a change
  "flyt", "flytte", "invitationer", "invitationen", "inviteret", "afvis", "afvist", "vælg", "dage", "navn",
  "navnet", "anmodning", "anmodninger", "rediger", "redigere", "opdateret", "søg", "skal", "forespørgsel",
  "samtale", "samtalen", "sammen", "holdet", "erfaringer", "læs", "oplysninger", "minutter",
  "regneark", "arbejd", "billede", "billedet", "billeder", "ordrer", "mennesker", "murer", "registreret",
  "oprettet", "færdig", "færdigt", "fravær", "søgekriterier", "etapen", "etaper", "nyeste", "indstillinger",
  "monteret", "installeret", "repareret", "kontrolleret", "malet", "muret", "gravet", "gulve", "gulvet", "vægge",
  "betalinger", "abonnementet", "synlighed", "fortsæt", "godkendelse", "godkendelser", "certifikater", "kopiér",
  "sendte", "timerne", "tilmeld", "deltagere",
]);

/**
 * Word STARTS no other served language has. German writes "Arbeits…", Swedish
 * "arbets…", Norwegian "arbeids…"; Danish compounds put the head last, so the
 * first part is what stays recognisable.
 */
const DANISH_WORD_START_RE =
  /(?<![\p{L}\p{N}])(?:arbejds|virksomhed|uddannelse|svejs|tømrer|byggeplads|stillads|ansættelse|medarbejder|rengøring|færdighed|kompetence|lønnings|månedsløn|timeløn|underleverandør|samarbejdspartner|bemandingsfirma|vikarbureau|timeregistrer|sygeplejersk|sundhedsass|social-\s?og|lastbilchauf|kursusbevis|ferieansøg|opholdstilla|læreplads|elevplads|praktikplads|tilgængelig|tilbagekald|lønforvent|forespørg|uddannels|opgaver?ne|godkendels)\p{L}*/u;

/**
 * Word ENDS only Danish has — the HEAD of an occupation compound, which is how
 * a role is typed alone ("Lagerarbejder", "Hjemmehjælper", "Kranfører").
 */
const DANISH_WORD_END_RE =
  /\p{L}*(?:arbejde|arbejdet|arbejder|arbejdere|hjælper|hjælpere|plejerske|plejersker|fører|førere|montør|montører|chauffør|chauffører|operatør|ingeniør|lærer|mægler|sælger|tømrer|frisør|slagter|svejser|lægger|læggere|\p{L}{2}[bdfgklmnprstv]ighed)(?![\p{L}\p{N}])/u;

/** Words that are Danish only TOGETHER: each half is somebody else's word. */
const DANISH_PAIRS: readonly RegExp[] = [
  // Ordinary Dutch, German or English words alone (nl "opgaven", "mandag" — a man-day; de "ledige", "Annonce"; en "dine", "giver").
  /(?<![\p{L}\p{N}])(?:på|fra|til|hver|om|senest)\s+mandag(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:min|ny|denne|opret|slet)\s+annonce(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])ledige\s+(?:job|stillinger|pladser|medarbejdere|boliger|folk)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])opgaven\s+(?:er\s+(?:klar|lavet|blokeret|afsluttet)|blev)(?![\p{L}\p{N}])/u,
  // Rare English words alone: a lav (lavatory), a mangler (laundry), a sprog, stilling, mange; nl "slet".
  /(?<![\p{L}\p{N}])lav\s+(?:en|et|den|det|mit|min|mine|vores|ny|nyt|nye|om|alle|cv)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])slet\s+(?:den|det|mit|min|mine|vores|alle|(?:en\s+|et\s+)?(?:opgave|annonce|projekt|dokument|besked|indlæg|billede|profil|konto)\p{L}*)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:vi|der|stadig)\s+mangler(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])mangler\s+(?:\d|en|et|to|tre|fire|fem|vi|du|der|folk|arbejd|noget|nogen|stadig)/u,
  /(?<![\p{L}\p{N}])(?:mine|andre|flere|to|tre|\d|talte|hvilke|alle)\s+sprog(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:en|ny|min|denne|fast|ledig|til|som|åben)\s+stilling(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:mange\s+(?:timer|dage|år|folk|penge|tak|job|projekter|ansatte)|så\s+mange|for\s+mange)(?![\p{L}\p{N}])/u,
  // en "laver" (seaweed), "inviter" (who invites), "samlet" (a young salmon), "Nye".
  /(?<![\p{L}\p{N}])(?:(?:vi|du|der|hvad)\s+laver|laver\s+(?:du|vi|en|et|jeg|mad))(?![\p{L}\p{N}])/u,
  /^\s*inviter\s+\p{L}/u,
  /(?<![\p{L}\p{N}])(?:samlet\s+(?:tid|antal|beløb|pris|arbejdstid|løn)|(?:har|er|blev)\s+samlet)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:(?:de|mine|nogle|alle|se|vis)\s+nye|nye\s+(?:job|folk|stillinger|beskeder|opgaver|tilbud|kunder|kolleger|projekter))(?![\p{L}\p{N}])/u,
  // lt "kursus" (courses), de "Kursus"; pl "eksporter" (an exporter); sv "30-årig man".
  /(?<![\p{L}\p{N}])(?:et|på|mit|nyt|dette)\s+kursus(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])eksporter\s+(?:min|mine|mit|alle|til|timer|data|cv|listen|rapporten)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])årig\s+(?:mand|kvinde|erfaring)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])vis\s+(?:mig|mine|mit|min|vores|alle|os|projekt|projekter|projekterne|projektet|holdet|kortet|dagbogen)(?![\p{L}\p{N}])/u,
  // "vi har" / "vi vil" are Swedish too, "wir" keeps German out.
  /(?<![\p{L}\p{N}])vi\s+(?:skal|er)(?![\p{L}\p{N}])/u,
  // "kan du" / "har vi" are Swedish too.
  /(?<![\p{L}\p{N}])(?:skal|er)\s+(?:du|vi)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:som|der)\s+hedder(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])her\s+(?:er|kommer)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:den|det)\s+her(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])i\s+(?:morgen|aften|overmorgen|forgårs|øjeblikket)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])til\s+(?:salg|leje|mit|min|mine|vores)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:sidder|kørt)\s+fast(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])skift\s+(?:navn|til)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:har\s+)?brug\s+for(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])(?:nej|ja|mange)\s+tak(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])tak\s+for(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])mindst\s+\d[\d\s.]*\s*(?:kr|kroner|dkk)(?![\p{L}\p{N}])/u,
  // The possessive beside a noun that is itself Danish-shaped.
  /(?<![\p{L}\p{N}])(?:mit|mine)\s+(?:cv|kort|hold|projekt|projekter|timer|kurser|navn|job|certifikater|elever|studerende)(?![\p{L}\p{N}])/u,
  /(?<![\p{L}\p{N}])min\s+(?:kalender|historik|konto|ferie)\s*(?:$|[?.!]|for\b|er\b)/u,
];

/** Plainly Swedish: the sentence is Swedish whatever it shares with Danish. */
const NOT_DANISH_RE =
  /(?<![\p{L}\p{N}])(?:jag|och|inte|är|från|till|för|ett|också|vad|hur|vem|när|här|där|söker|behöver|jobbar|arbetar|timmar|vecka|veckan|veckor|företag|företaget|nästa|måndag|lördag|söndag|morgon|någon|något|några|vår|vårt|våra)(?![\p{L}\p{N}])/u;

/** Danish writes æ and ø, never ä or ö: an ordinary lower-case or sentence-first
 *  word with them ("öppna samtalen"), or the Swedish order "Visa …". */
const SWEDISH_AS_TYPED_RE = /(?<![\p{L}\p{N}])\p{Ll}*[äö]\p{Ll}*(?![\p{L}\p{N}])|(?:^|[.!?]\s+)(?:Ö\p{Ll}+|[Vv]isa(?=\s+\p{Ll}))/u;

/** Conjunction read as typed: "OG" in capitals is an Austrian legal form. */
const LOWERCASE_OG_RE = /(?<![\p{L}\p{N}])og(?![\p{L}\p{N}])/u;

/** A word of ordinary lower-case letters holding æ or ø ("køre", "træ"). */
const LOWERCASE_AE_OE_RE = /(?<![\p{L}\p{N}])\p{Ll}*[æø]\p{Ll}*(?![\p{L}\p{N}])/u;

const TOKEN_RE = /[\p{L}\p{N}]+/gu;

export function looksDanish(text: string | null | undefined): boolean {
  const raw = (text ?? "").normalize("NFC");
  if (raw.trim() === "") return false;
  const lower = raw.toLowerCase();
  if (NOT_DANISH_RE.test(lower) || SWEDISH_AS_TYPED_RE.test(raw)) return false;
  // RAW, not lower-cased: "Søren" and "Ærø" keep their capital and are names.
  if (LOWERCASE_AE_OE_RE.test(raw) || LOWERCASE_OG_RE.test(raw)) return true;
  const allCaps = !/\p{Ll}/u.test(raw);
  for (const [word] of raw.matchAll(TOKEN_RE)) {
    // "the NYT office": capitals inside an ordinary sentence are an abbreviation.
    if (!allCaps && /^\p{Lu}{2,}$/u.test(word)) continue;
    if (DANISH_WORDS.has(word.toLowerCase())) return true;
  }
  return (
    DANISH_WORD_START_RE.test(lower) ||
    DANISH_WORD_END_RE.test(lower) ||
    DANISH_PAIRS.some((re) => re.test(lower))
  );
}
