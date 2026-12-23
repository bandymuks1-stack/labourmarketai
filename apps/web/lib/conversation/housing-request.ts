import { foldText } from "@/lib/structuring/normalize";

/**
 * "REIKIA KAMBARIO OSLE" / "BŪSTAS BRIGADAI" — a person or a company looks for
 * HOUSING (vision §8, register row 6.22). Pure: it says that the sentence asks
 * for housing and what else the sentence says; the search itself is the one
 * market read with the category `accommodation`.
 *
 * WHAT IS LOOKED FOR DECIDES, NOT THE WORD. "Reikia 5 suvirintojų, būstas
 * suteikiamas", "Ieškau darbo su būstu" and "Need a painter for my apartment"
 * all name housing and ask for something else. So housing must be the OBJECT:
 * directly after the seek verb (only counts, qualities and "for whom" may stand
 * between), or the headline of the message ("Housing for my crew"). What
 * follows it must begin like a place, a time, a purpose or a person. A
 * sentence missed here is acceptable; one taken from another intent is not, so
 * extend a word list, never loosen the shape.
 *
 * WHAT ELSE THE MESSAGE SAYS is handed back (`rest`): "Reikia būsto ir 12
 * suvirintojų" also asks for workers, and the router keeps that reading.
 *
 * An OFFER of housing ("Išnuomoju butą", "Unterkunft wird gestellt") is not
 * this request.
 *
 * Every source is FOLDED: lower case, no diacritics; `й` reads `и`, `ß` `ss`.
 */

type Words = {
  /** The verb whose object is looked for, first person or imperative. */
  readonly seek: string;
  /** A wish that needs its verb at the end: "möchte … mieten". */
  readonly wish?: string;
  readonly wishVerb?: string;
  /** What may stand between the verb and the housing word. */
  readonly between: string;
  /** Housing as the object of the verb. */
  readonly housing: string;
  /** A bed is furniture too: it needs a number before it or a word after it. */
  readonly bed: string;
  /** Words that name housing and nothing else: enough as a headline. */
  readonly headline: string;
  /** A room or a flat as a headline: only for people ("Zimmer für Monteure"). */
  readonly room: string;
  /** The people housing is looked for, after the headline. */
  readonly people: string;
  /** "Wanted", said after the headline: "Unterkunft gesucht". */
  readonly wanted: string;
  /** "Where can I stay", up to and including the verb. */
  readonly where: string;
  /** How what follows the housing word may begin. */
  readonly after: string;
  /** What makes the sentence about something else. */
  readonly notAbout: string;
  /** What makes a headline an offer. */
  readonly offered: string;
  readonly and: string;
  /** "for whom": an "and" after it joins people, not wishes. */
  readonly forWhom: string;
};

const LT: Words = {
  seek:
    "(reik(ia|es|etu)|truksta|reikaling(as|a|i|os)|iesk(au|om|ome|o)|(su)?rask(ite)?|ieskok(ite)?|" +
    "(padek(ite)? )?(su)?rasti|nor(iu|im|ime|eciau|etume|etumem)( (su)?rasti| (issi)?nuomo(ti|tis))?|" +
    "issinuomo(ciau|tume|tumem|ti)|(pa)?rodyk(ite)?|pasiulyk(ite)?|ar (yra|turite)|gal (yra|turite))",
  between:
    "(\\d+|man|mums|savo|kok\\S+|pig\\S+|nebrang\\S+|laisv\\S+|maz\\S+|didel\\S+|nuomojam\\S+|laikin\\S+|" +
    "tvarking\\S+|atskir\\S+|ger\\S+|artim\\S+|vien(o|a|as|viec\\S+|am)|dvi(eju|em|viec\\S+)|triju|trims|keturi\\S+|penki\\S+|" +
    "keli\\S*|kambariu|skubiai|greitai|dabar|\\S{3,}ms|brigadai|komandai|ekipai|seimai|\\S{3,}e)",
  housing:
    "(gyvenam\\S+ (viet\\S+|patalp\\S+|plot\\S+)|kambariu but(o|a|us|u|uko)|bust(o|a|as|us|u)|but(o|a|us|u|uko|as|ai)|kambar(io|i|iu|ius|ys|iai|elio|eli)|nama|nameli\\S*|" +
    "nakvyn(es|e|iu)|apgyvendinim(o|a|as)|bendrabu(cio|ti))( (nuom(ai|os)|skelbim(us|u)|pasiulym(us|u)|variant(us|u)))?",
  bed: "lov(os|a|u|as)|miegam\\S+ viet\\S+",
  headline: "bust(as|ai)|apgyvendinim(as|ai)|nakvyn(e|es)|(busto|buto|butu|kambario|kambariu) (paieska|nuoma)",
  room: "kambar(ys|iai)|but(as|ai)|nam(as|ai|elis)|lov(a|os)",
  people: "(\\d+ |\\S+ )?(brigad|komand|ekip|darbuotoj|darbinink|zmon|asmen|specialist|\\S+toj)\\S*(ms|ai|ui)",
  wanted: "reikaling(as|a|i|os)|reikia",
  where:
    "kur (galeciau |galetume |galiu |galime |galima )?(man |mums |mano \\S+ |musu \\S+ )?(\\S{3,}e )?(ap)?(gyventi|si?stoti|apsistoti|nakvoti|apsigyventi|pernakvoti)",
  after:
    "(\\d+|\\S{3,}(ms|e)|brigadai|komandai|ekipai|seimai|\\S+(tojui|ninkui)|zmogui|menesiui|savaitei|vasarai|ziemai|" +
    "prie|salia|netoli|arti|arciau|aplink|nuo|iki|su|uz|po|ant|kovo|" +
    "siandien|rytoj|dabar|skubiai|greitai|laikinai|ilgam|trumpam|prasau|aciu)",
  notAbout:
    "\\b(remont(?!inink)|suremont|valy(?!toj)|dazy(?!toj)|statyb|irang|bald|rakt|administrat|sutart|saskait|mokes|pastab|meistr)|" +
    "\\bsu darb|\\b(?!(ap)?gyventi|apsigyventi|(per)?nakvoti|apsistoti|miegoti)\\S+tis?\\b",
  offered: "suteik|duoda|nemokam|iskaiciuo|ieina|iskeltas|siul|\\byra\\b|\\bbus\\b|apmok|kain(a|avo)|sumok",
  and: "ir|bei|arba|plius",
  forWhom: "\\S{3,}(ms|toj\\S*ui)\\b|brigadai|komandai|ekipai",
};

const EN: Words = {
  seek:
    "(needs?|wants?|(would|we'd|i'd) like( to (find|rent|book))?|(look(ing)?|search(ing)?) for|seek(ing)?|" +
    "((want|need|like|trying) to )?(find|rent|book|get|show|see)( me| us)?|(is|are) there|(do you )?have you got|do you have)",
  between:
    "(\\d+|\\d+-\\S+|a|an|the|some|any|me|us|my|our|one|two|three|four|five|six|cheap\\S*|affordable|small|large|big|single|double|twin|shared|" +
    "furnished|temporary|short|long|term|short-term|long-term|nice|clean|good|suitable|available|free|new|nearby|rental|private|" +
    "bedroom|crew|worker|workers|workers'|staff|team|company|employee|workforce)",
  housing:
    "(housing|accomm?odations?|lodgings?|rooms?|flats?|apartments?|houses?|hostels?|hotels?|dorm(itor(y|ies))?s?|" +
    "(a )?(place|somewhere) to (stay|live|sleep))( (listings?|offers?|ads?|options?))?",
  bed: "beds?",
  headline: "housing|accomm?odation|lodging|somewhere to (stay|live|sleep)|place to (stay|live|sleep)",
  room: "rooms?|flats?|apartments?|houses?|beds?",
  people: "for (\\S+ ){0,3}?(workers?|crews?|teams?|employees|staff|people|persons|builders|\\S+(ers|men))",
  wanted: "wanted|needed|required",
  where: "where (can|could|should|to)( (i|we|they|my \\S+|our \\S+))? (stay|live|sleep|find)( (housing|accomm?odation|a room|rooms|a flat))?",
  after:
    "(\\d+|in|near|at|for|from|with|within|close|around|by|to (rent|stay)|until|starting|tonight|today|tomorrow|now|asap|" +
    "urgently|please|next|this|on|during|available|under|per|not far)",
  notAbout:
    "\\b(jobs?|vacanc\\w+|employment|meetings?|conference|storage|office|party|training|events?|interviews?|repair(?!er)\\w*|paint(?!er)\\w*|clean(?!er)\\w*|" +
    "renovat\\w*|install(?!er)\\w*|fix(ed|ing)?|build|built)\\b|\\bwith work\\b",
  offered: "\\b(provided|included|is|are|free of charge|covered|paid|offered|available)\\b",
  and: "and|or|plus",
  forWhom: "\\bfor\\b",
};

const RU: Words = {
  seek:
    "(нуж(на|но|ны|ен)|надо|требуется|ищ(у|ем|ет)|((помоги(те)?|хочу|хотим|хотел(а|и)? бы|нужно|надо) )?(наиди(те)?|наити|снять|арендовать)|" +
    "сниму|снимем|арендуем?|подбери(те)?|покажи(те)?|есть( ли)?)",
  between:
    "(\\d+|мне|нам|моеи|нашеи|нашим|недорог\\S+|дешев\\S+|свободн\\S+|одн\\S+|дв(е|ух\\S*)|три|четыре|пять|како\\S+|какая-\\S+|" +
    "временн\\S+|съемн\\S+|небольш\\S+|больш\\S+|отдельн\\S+|любо\\S+|срочно|бригаде|команде|рабочим|\\S{3,}(ам|ям))",
  housing:
    "((объявлени\\S+ о )?(жиль(е|я)|съемн\\S+ жиль\\S+)|комнат(а|у|ы)?|квартир(а|у|ы)?|ночлега?|проживани(е|я)|общежити(е|я)|" +
    "размещени(е|я)|апартамент\\S*|хостел\\S*|гостиниц\\S*|дом)",
  bed: "кроват(ь|и|еи)|коик(а|у|и)|коек|коико-?мест(о|а)?|спальн\\S+ мест\\S+",
  headline: "жилье|проживание|ночлег|размещение|(съем|аренда|поиск) (жилья|квартиры|комнаты)",
  room: "комнат(а|ы)|квартир(а|ы)|дом|коико-?мест(о|а)",
  people: "для (\\S+ ){0,2}?(бригад|команд|рабоч|работник|сотрудник|люде|человек|строител|специалист|\\S+щик|\\S+ник)\\S*",
  wanted: "нуж(на|но|ны|ен)|требуется",
  where:
    "где (можно |мне |нам |моеи \\S+ |нашеи \\S+ |нашим \\S+ )*(пожить|жить|остановиться|(пере)?ночевать|поселиться|разместить(ся)?)",
  after:
    "(\\d+|во?|на|для|под|около|рядом|возле|недалеко|со?|от|до|за|не|срочно|бригаде|команде|рабочим|\\S{3,}(ам|ям)|сегодня|завтра|сеичас|пожалуиста)",
  notAbout: "ремонт(?!ник)|убор(?!щ)|убра|покрас|строительств|(?<!рядом )с работои|для (собран|совещан|хранен|встреч)",
  offered: "предоставл|бесплатн|включен|оплач|обеспеч|(^| )есть( |$)|дадим|дае(м|тся)",
  and: "и|или|плюс",
  forWhom: "(^| )для |\\S{3,}(ам|ям)( |$)|бригаде|команде",
};

const NL: Words = {
  seek:
    "(zoek(en|t)?|op zoek naar|vind(en)?|toon|(is|zijn) er|(heeft|hebben) (u|jullie)|heb je|(heb|hebben|heeft)(?=.* nodig( |$)))",
  wish: "(wil|willen|zou(den)? graag|kan|kunnen)( ik| we| wij)?",
  wishVerb: "huren|vinden|zoeken|boeken",
  between:
    "(\\d+|een|de|het|wat|mij|ons|mijn|onze|goedkope?|betaalbare?|kleine?|grote?|tijdelijke?|gemeubileerde?|vrije|beschikbare|" +
    "geschikte?|snel|dringend|nog|twee|drie|vier|vijf|voor \\S+( \\S+)?)",
  housing:
    "(huisvesting|woonruimtes?|woning(en)?|kamers?|appartement(en)?|accommodaties?|onderdak|slaapplaats(en)?|slaapplek(ken)?|" +
    "verblijf(plaats)?|logies|hostel|hotel|flat)",
  bed: "bed(den)?",
  headline: "huisvesting|woonruimte|accommodatie|onderdak|slaapplaats(en)?|slaapplek(ken)?|logies",
  room: "kamers?|appartement(en)?|woning(en)?|bedden",
  people: "voor (\\S+ ){0,3}?(ploeg|team|werknemers|medewerkers|arbeiders|personeel|mensen|personen|vakmensen|monteurs|\\S+ers)",
  wanted: "gezocht|gevraagd|nodig",
  where:
    "waar (kan|kunnen|kon) (ik|we|wij|mijn \\S+|onze \\S+) ((in|bij|rond) \\S+ )?(verblijven|slapen|wonen|overnachten|logeren)",
  after: "(\\d+|in|voor|bij|dichtbij|nabij|vlakbij|vanaf|tot|met|rond|op|te huur|per|vandaag|morgen|nu)",
  notAbout: "\\b(vergader|opslag|schoonma(?!kers)|schilder(?!s\\b)|renov|verbouw|reparat)|\\b(baan|met werk|klus)\\b",
  offered: "\\b(inbegrepen|aanwezig|beschikbaar|gratis|geregeld|wordt|is|zijn|aangeboden|betaald)\\b",
  and: "en|of|plus",
  forWhom: "\\bvoor\\b",
};

const DE: Words = {
  seek:
    "(brauch(e|en|t)|such(e|en|t)|benotig(e|en|t)|auf der suche nach|find(e|en|et)|zeig(e|en sie)?( mir| uns)?|gibt es|" +
    "habt ihr|haben sie)",
  wish: "(mochten?|will|wollen|wurden? gerne?|kann|konnen)( ich| wir)?",
  wishVerb: "(zu )?(mieten|finden|buchen)",
  between:
    "(\\d+|ein|eine|einen|mir|uns|mein\\S*|unser\\S*|gunstig\\S*|billig\\S*|bezahlbar\\S*|klein\\S*|gross\\S*|moblier\\S*|frei\\S*|temporar\\S*|" +
    "passend\\S*|dringend|noch|zwei|drei|vier|funf|fur \\S+( \\S+)?)",
  housing:
    "(unterkunfte?|(monteur|ferien)?wohnung(en)?|(monteur|gaste|hotel)?zimmer|wohnraum|bleibe|schlafplatze?|apartments?|" +
    "hotels?|hostels?|haus|monteurunterkunfte?)",
  bed: "bett(en)?|schlafplatze?",
  headline: "unterkunfte?|monteur(zimmer|wohnung(en)?|unterkunfte?)|schlafplatze?|wohnraum|ubernachtung(en)?",
  room: "zimmer|wohnung(en)?|betten|haus",
  people:
    "fur (\\S+ ){0,3}?(team|kolonne|mitarbeiter(innen)?|arbeiter|monteure|leute|personen|personal|handwerker|kollegen|\\S+er)",
  wanted: "gesucht|benotigt|gebraucht",
  where:
    "wo (kann|konnen|konnte|konnten) (ich|wir|man|mein\\S* \\S+|unser\\S* \\S+) ((in|bei|um) \\S+ )?(wohnen|ubernachten|schlafen|unterkommen|bleiben)",
  after:
    "(\\d+|in|im|am|an|fur|bei|beim|nahe|ab|bis|mit|nah|um|auf|von|vom|zur miete|zu mieten|pro|heute|morgen|sofort)",
  notAbout:
    "reinig|putz(?!er)|streich|renov|sanier|besprech|\\blager\\b|\\b(arbeit|job|jobs|stelle|stellen)\\b|\\bzu (bauen|verkaufen)\\b",
  offered: "\\b(gestellt|gratis|kostenlos|vorhanden|inklusive|wird|werden|ist|sind|bezahlt|geboten|bereit|frei)\\b",
  and: "und|oder|plus",
  forWhom: "\\bfur\\b",
};

const PL: Words = {
  seek:
    "(potrzebuj(e|emy)|potrzebn(y|a|e|ych)|szukam(y)?|poszukuj(e|emy)|(chc(e|emy)|chcial(a)?bym|chcielibysmy) (wynajac|znalezc)|" +
    "znajdz(cie)?( mi| nam)?|pokaz(cie)?( mi| nam)?|czy (sa|jest|macie))",
  between:
    "(\\d+|mi|nam|jakiegos|jakies|tani\\S*|niedrog\\S+|woln\\S+|mal\\S+|duz\\S+|tymczasow\\S+|umeblowan\\S+|pilnie|dwoch|trzech|dwa|trzy|" +
    "dostepn\\S+|dla \\S+( \\S+)?)",
  housing:
    "((ogloszeni\\S+ )?(mieszka(nie|nia|n)|poko(j|ju|i|je|jow)|zakwaterowani(e|a)|nocleg(u|i|ow)?|kwater(a|y|e)?|stancj\\S+|" +
    "hostelu?|hotelu?|domu?|domku?))",
  bed: "lozk(o|a)|lozek|miejsc\\S* (do spania|noclegow\\S+)",
  headline: "zakwaterowanie|nocleg|noclegi|kwatera|kwatery|(wynajem|najem) (mieszkania|pokoju|pokoi)",
  room: "mieszkani(e|a)|pokoj|pokoje|dom|lozka",
  people: "dla (\\S+ ){0,3}?(brygad|ekip|zespol|pracowni|robotni|ludzi|osob|budowlanc|spawacz|monter|\\S+(arzy|aczy|erow))\\S*",
  wanted: "potrzebn(y|a|e)|poszukiwan(y|a|e)",
  where:
    "gdzie (moge|mozemy|moglibysmy|mozna|moga \\S+ \\S+) (\\S+ ){0,2}?(mieszkac|nocowac|przenocowac|spac|(sie )?zatrzymac( sie)?|zamieszkac)",
  after:
    "(\\d+|we?|dla|na|kolo|obok|blisko|przy|od|do|ze?|za|niedaleko|okolo|pilnie|teraz|dzis|dzisiaj|jutro)",
  notAbout: "sprzata(?!cz)|malowan|remont|napraw|konferenc|spotka|\\bz praca\\b|\\bdo (sprzedazy|malowania)\\b",
  offered: "zapewni|darmow|gratis|bezplat|w cenie|\\bjest\\b|\\bsa\\b|oplac|oferuj",
  and: "i|oraz|lub|plus",
  forWhom: "\\bdla\\b",
};

const SV: Words = {
  seek:
    "(behover|soker|letar efter|hitta( mig| oss)?|visa( mig| oss)?|finns det|har ni|(vill|vi vill|skulle vilja) (hyra|hitta|boka))",
  between:
    "(\\d+|ett|en|nagot|nagon|nagra|billig\\S*|ledig\\S*|mobler\\S*|litet|liten|sma|stort|stor|mig|oss|tva|tre|fyra|fem|tillfallig\\S*|snabbt|" +
    "akut|for \\S+( \\S+)?)",
  housing:
    "((personal)?boenden?|bostad(er)?|lagenhet(er)?|rum|sovplats(er)?|logi|husrum|vandrarhem|hotell(rum)?|hus|stuga)",
  bed: "sang(ar)?",
  headline: "(personal)?boende|bostad(er)?|logi|sovplats(er)?|husrum",
  room: "rum|lagenhet(er)?|sangar",
  people: "for (\\S+ ){0,3}?(arbetslag|lag|team|anstallda|medarbetare|arbetare|personal|personer|montorer|\\S+are)",
  wanted: "sokes|onskas|behovs",
  where: "var kan (jag|vi|man|min\\S* \\S+|mitt \\S+|vara \\S+|vart \\S+) ((i|vid|nara) \\S+ )?(bo|sova|overnatta)",
  after: "(\\d+|i|for|nara|vid|till|fran|med|pa|under|per|idag|imorgon|nu)",
  notAbout: "\\b(stada|stadning|mala|malning|renover|mote|konferens|forrad)|\\b(jobb|arbete)\\b",
  offered: "\\b(ingar|gratis|erbjuds|finns|ar|ordnas|betalt)\\b",
  and: "och|eller|plus",
  forWhom: "\\bfor\\b",
};

const LANGUAGES: readonly Words[] = [LT, EN, RU, NL, DE, PL, SV];

/** Compiled on first use. `\b` knows ASCII letters only, so the Russian lists
 *  never use it. */
const cache = new Map<string, RegExp>();
function re(source: string): RegExp {
  let made = cache.get(source);
  if (!made) {
    made = new RegExp(source, "u");
    cache.set(source, made);
  }
  return made;
}

const GREETING =
  "^(labas|laba diena|sveik(i|as|a)|hi|hello|hey|привет|здравствуите|добрыи день|hallo|hoi|goedendag|guten tag|dzien dobry|czesc|hej|prasau|please|пожалуиста|bitte|prosze)( |$)";

/** Up to four words before the verb ("Mūsų brigadai", "Our crew", "Ich"),
 *  never one that denies, asks why, or already names what is looked for. */
const OPENING = "((?:\\S+ ){0,4}?)";
const OPENING_IS_NOT =
  "(^| )(ne|nebe|not|don't|dont|never|no longer|не|больше|niet|nicht|kein\\S*|nie|inte|" +
  "ar|kad|kur(ie|iems|iam|iai|is)|kodel|kas|jei|jeigu|who|which|that|why|when|if|кто|котор\\S+|если|почему|die|wie|waarom|wenn|weil|warum|wer|" +
  "ktor\\S+|kto|jesli|dlaczego|som|om|varfor|vem|" +
  "darb(o|a|as)|job|jobs|work|hire|hiring|работ(а|у|ы)|werk|baan|arbeit|stelle|prac(a|e|y)|jobb|arbete|" +
  // another command with housing inside it: a reminder, a task, a message
  "primink\\S*|pridek\\S*|sukurk\\S*|parasyk\\S*|irasyk\\S*|remind|add|create|write|tell|напомни\\S*|добав\\S+|созда\\S+|напиши\\S*|" +
  "herinner\\S*|voeg|maak|schrijf|erinner\\S*|erstell\\S*|schreib\\S*|fug\\S*|przypomnij|dodaj|utworz|napisz|paminn\\S*|lagg|skapa|skriv|" +
  "iesk\\S+|reikia|need|looking|seeking|ищ\\S+|нуж\\S+|zoek\\S*|such\\S*|brauch\\S*|szuka\\S*|potrzebuj\\S*|soker|behover)( |$)";

/** "…, 4 žmonės" says how many will live there, not who is to be hired. */
const HOW_MANY =
  "^\\d+ (zmones|asmenys|vyrai|people|persons|men|человека?|людеи|personen|leute|mensen|osoby|osob|personer|manniskor)( |$)";

/** "… ir darbo": a job is asked for too, and no router rule reads two words. */
const JOB_TOO = "^(a |ein\\S* |een |ett )?(darbo|job|work|работ[ауы]|werk|baan|arbeit|prac[yae]|jobb|arbete)( |$)";

export interface HousingRequest {
  /** The verb that asked, or "" for a headline ("Būstas brigadai"). */
  readonly seek: string;
  /** What the message says besides the housing it asks for. */
  readonly rest: readonly string[];
}

/** What follows the housing word: `null` = the sentence is about something
 *  else, otherwise what it also asks for. */
function readAfter(w: Words, tail: string): string[] | null {
  let said = tail.trim();
  const rest: string[] = [];
  const and = re(`(^| )(?:${w.and}) `).exec(said);
  if (and) {
    const before = said.slice(0, and.index).trim();
    // "for welders and painters" is still about who will live there.
    if (!re(w.forWhom).test(before)) {
      rest.push(said.slice(and.index + and[0].length).trim());
      said = before;
    }
  }
  if (said === "") return rest;
  if (!re(`^${w.after}(?= |$)`).test(said)) return null;
  if (re(w.notAbout).test(said)) return null;
  return rest;
}

function readLanguage(w: Words, head: string): HousingRequest | null {
  const between = `(?:${w.between} ){0,4}?`;

  const seeks = re(`^${OPENING}(${w.seek}) (${between})(${w.housing}|(?<bed>${w.bed}))(?<tail> .*)?$`).exec(head);
  if (seeks && !re(OPENING_IS_NOT).test(seeks[1])) {
    const tail = (seeks.groups?.tail ?? "").replace(/ nodig(?= |$)/u, "");
    const bareBed = seeks.groups?.bed !== undefined && tail.trim() === "" && !/\d/u.test(head);
    const rest = bareBed ? null : readAfter(w, tail);
    if (rest) return { seek: seeks[2], rest };
  }

  // "Ich möchte in Oslo ein Zimmer mieten", "Ik wil een kamer huren in Utrecht".
  if (w.wish && w.wishVerb) {
    const wish = re(
      `^${OPENING}(${w.wish}) (?:in \\S+ )?${between}(?:${w.housing})(?<tail> .*)$`,
    ).exec(head);
    const verb = re(` (?:${w.wishVerb})(?= |$)`);
    const tail = wish?.groups?.tail;
    if (wish && tail && verb.test(tail) && !re(OPENING_IS_NOT).test(wish[1])) {
      const rest = readAfter(w, tail.replace(verb, ""));
      if (rest) return { seek: wish[2], rest };
    }
  }

  // The housing first, the verb after it: "Kambario reikia Osle",
  // "Unterkunft für 5 Schweißer gesucht", "Жильё нужно срочно".
  const wanted = re(`^${between}(?:${w.housing}|${w.bed})(?<mid> .*?)? (${w.wanted}|${w.seek})(?<tail> .*)?$`).exec(head);
  if (wanted) {
    const rest = readAfter(w, `${wanted.groups?.mid ?? ""}${wanted.groups?.tail ?? ""}`);
    if (rest) return { seek: "", rest };
  }

  // The headline: "Būstas brigadai", "Housing for my crew", "Zimmer für Monteure".
  const headline =
    re(`^${between}(?:${w.headline})(?<tail> .*)?$`).exec(head) ??
    re(`^${between}(?:${w.room})(?<tail> ${w.people}(?: .*)?)$`).exec(head);
  if (headline) {
    const tail = headline.groups?.tail ?? "";
    const rest = re(w.offered).test(tail) ? null : readAfter(w, tail);
    if (rest) return { seek: "", rest };
  }

  const where = re(`^(?:${w.where})(?<tail> .*)?$`).exec(head);
  if (where) {
    const rest = readAfter(w, where.groups?.tail ?? "");
    if (rest) return { seek: "", rest };
  }
  return null;
}

/** Longer than any request for a room: a pasted text keeps the route it had. */
const MAX_LENGTH = 240;

/** Does the message ask for housing? `null` = it does not. */
export function readHousingRequest(sentence: string): HousingRequest | null {
  const text = (sentence ?? "").trim();
  if (text === "" || text.length > MAX_LENGTH) return null;
  const clauses = foldText(text)
    .split(/[,;:!?\n]+|\.(?=\s|$)|\s[-–—]\s/u)
    .map((clause) => clause.replace(/[„“”"«»()]/gu, " ").replace(/’/gu, "'").replace(/\s+/gu, " ").trim())
    .filter((clause) => clause !== "");
  let [head = "", ...others] = clauses;
  const bare = head.replace(re(GREETING), "").trim();
  if (bare !== "") head = bare;
  else [head = "", ...others] = others;
  if (head === "") return null;

  for (const words of LANGUAGES) {
    const said = readLanguage(words, head);
    if (!said) continue;
    const rest = [...said.rest, ...others].filter((clause) => clause !== "" && !re(HOW_MANY).test(clause));
    return rest.some((clause) => re(JOB_TOO).test(clause)) ? null : { seek: said.seek, rest };
  }
  return null;
}
