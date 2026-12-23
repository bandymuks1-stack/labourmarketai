import { foldText } from "@/lib/structuring/normalize";
import { OCCUPATION_STEM_SOURCE, TRADE_STEM_SOURCE } from "@/lib/structuring/role-label";

/**
 * "REIKIA KAMBARIO OSLE" / "BŪSTAS BRIGADAI" — a person or a company looks for
 * HOUSING (vision §8, register row 6.22). Pure: it says that the sentence asks
 * for housing and nothing else; the search itself is the one market read with
 * the category `accommodation`.
 *
 * WHAT IS LOOKED FOR DECIDES, NOT THE WORD. "Reikia 5 suvirintojų, būstas
 * suteikiamas", "Ieškau darbo su būstu" and "Need a painter for my apartment"
 * all name housing and ask for something else. So housing must be the OBJECT:
 * directly after the seek verb (only counts, qualities and "for whom" may stand
 * between), or the headline of the message ("Housing for my crew").
 *
 * ONE REQUEST, OR NOT THIS ONE. "Reikia būsto brigadai ir 5 suvirintojų" also
 * asks for workers and "Ищу жильё для семьи и работу" for a job. So whatever
 * stands around the housing must be a detail of it (`detail`: where, when, for
 * whom). Any other word, understood or not, leaves the whole message to the
 * route it had. When in doubt the sentence is not a request for housing: one
 * missed here is acceptable, one taken from another intent is not. Extend a
 * word list, never loosen the shape.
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
  /** What makes the sentence about something else. */
  readonly notAbout: string;
  /** What makes a headline an offer. */
  readonly offered: string;
  readonly and: string;
  /** One detail of the housing — where, when, for whom — in full. What stands
   *  around the housing consists of these and nothing else. */
  readonly detail: string;
};

/** What a number in a date, a stay or a price may count: never people. */
const UNIT =
  "(?:d|g|r|h|dien(?:a|os|u|as|oms)|savait(?:e|es|ei|ems)|savaiciu|menes(?:io|iai|iu|ius|iui|iams)|met(?:ai|us|u|ams)|" +
  "days?|nights?|weeks?|months?|years?|дня|днеи|день|ноч(?:ь|и|еи)|недел(?:я|и|ю|ь)|месяц(?:а|ев)?|года?|лет|числа|" +
  "dag(?:en)?|nacht(?:en|e)?|week|weken|maand(?:en)?|jaar|tag(?:e|en)?|wochen?|monat(?:e|en)?|jahre?n?|" +
  "dni|noc(?:y|e)?|tydzien|tygodni(?:e)?|miesiac(?:e)?|miesiecy|lat|rok|roku|dagar|natter|veck(?:a|or)|manad(?:er)?|" +
  "eur|euro|eurai|euru|eurus|евро|€|nok|sek|kr|usd|zl|" +
  "sausio|vasario|kovo|balandzio|geguzes|birzelio|liepos|rugpjucio|rugsejo|spalio|lapkricio|gruodzio|" +
  "january|february|march|april|may|june|july|august|september|october|november|december|" +
  "января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря|" +
  "januari|februari|maart|mei|juni|juli|augustus|oktober|januar|februar|marz|mai|dezember|" +
  "stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|wrzesnia|pazdziernika|listopada|grudnia|mars|maj|augusti)";
/** "kovo 1 d", "1 March", "3 months", "800 eur". */
const AMOUNT = `(?:${UNIT} )?\\d+(?: ${UNIT}){0,2}`;
/** One word, never a number. */
const WORD = "[^\\d\\s]+";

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
  notAbout:
    "\\b(remont(?!inink)|suremont|valy(?!toj)|dazy(?!toj)|statyb|irang|bald|rakt|administrat|sutart|saskait|mokes|pastab|meistr)|" +
    "\\bsu darb|\\bsuteik|\\bduoda|\\b(?!arti\\b|(ap)?gyventi|apsigyventi|(per)?nakvoti|apsistoti|miegoti)\\S+tis?\\b",
  offered: "suteik|duoda|nemokam|iskaiciuo|ieina|iskeltas|siul|\\byra\\b|\\bbus\\b|apmok|kain(a|avo)|sumok",
  and: "ir|bei|arba|plius|o|bet",
  detail:
    `(?:(?!imone )\\S{2,}[^m\\s]e|\\S*dame|kaime|(?:prie|salia|netoli|arti|arciau|aplink|su|po|ant|nuo|iki) ${WORD}(?: (?:centro|uosto|stoties|menesio))?|` +
    `(?:nuo|iki|uz|po|apie) ${AMOUNT}|siandien|rytoj|dabar|skubiai|greitai|laikinai|ilgam|trumpam|prasau|aciu|menesiui|savaitei|vasarai|ziemai|` +
    `(?:\\d+ )?(?:${WORD} )?(?!mums(?: |$))(?:\\S{2,}ms|brigadai|komandai|ekipai|seimai|imonei|zmonai|vyrui|draugui|\\S+(?:tojui|ninkui)))`,
};

const EN: Words = {
  seek:
    "(needs?|wants?|(would|we'd|i'd) like( to (find|rent|book))?|(look(ing)?|search(ing)?) for|seek(ing)?|" +
    "((want|need|like|trying) to )?(find|rent|book|get|show|see)( me| us)?|(is|are) there|(do you )?have you got|do you have)",
  between:
    "(\\d+|\\d+-\\S+|a|an|the|some|any|me|us|my|our|one|two|three|four|five|six|cheap\\S*|affordable|small|large|big|single|double|twin|shared|" +
    "furnished|temporary|short|long|term|short-term|long-term|nice|clean|good|suitable|available|free|new|nearby|rental|private|" +
    "bedroom|crew|worker|workers'|staff|team|company|employee|workforce)",
  housing:
    "(housing|accomm?odations?|lodgings?|rooms?|flats?|apartments?|houses?|hostels?|hotels?|dorm(itor(y|ies))?s?|" +
    "(a )?(place|somewhere) to (stay|live|sleep))( (listings?|offers?|ads?|options?))?",
  bed: "beds?",
  headline: "housing|accomm?odation|lodging|somewhere to (stay|live|sleep)|place to (stay|live|sleep)",
  room: "rooms?|flats?|apartments?|houses?|beds?",
  people: "for (\\S+ ){0,3}?(workers?|crews?|teams?|employees|staff|people|persons|builders|\\S+(ers|men))",
  wanted: "wanted|needed|required",
  where: "where (can|could|should|to)( (i|we|they|my \\S+|our \\S+))? (stay|live|sleep|find)( (housing|accomm?odation|a room|rooms|a flat))?",
  notAbout:
    "\\b(jobs?|vacanc\\w+|employment|meetings?|conference|storage|office|party|training|events?|interviews?|repair(?!er)\\w*|paint(?!er)\\w*|clean(?!er)\\w*|" +
    "renovat\\w*|install(?!er)\\w*|fix(ed|ing)?|build|built)\\b|\\bwith work\\b",
  offered: "\\b(provided|included|is|are|free of charge|covered|paid|offered|available)\\b",
  and: "and|or|plus|but",
  detail:
    `(?:(?:in|near|at|from|with|without|within|close to|around|by|until|till|starting|on|during|under|not far from) (?:(?:the|a) (?:${WORD} )?|(?:my|our) )?${WORD}|` +
    `(?:from|until|till|starting|on|under|within|by|for) (?:the )?${AMOUNT}|(?:next|this) (?:week|month|year|spring|summer|autumn|winter)|` +
    `to rent|nearby|tonight|today|tomorrow|now|asap|urgently|please|thanks|thank you|for (?:(?:my|our|the|a|their) )?(?:\\d+ )?${WORD}(?: of \\d+ ${WORD})?)`,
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
  notAbout: "ремонт(?!ник)|убор(?!щ)|убра|покрас|строительств|(?<!рядом )с работои|для (собран|совещан|хранен|встреч)",
  offered: "предоставл|бесплатн|включен|оплач|обеспеч|(^| )есть( |$)|дадим|дае(м|тся)",
  and: "и|или|плюс|а|но",
  detail:
    `(?:(?:во?|на|под|около|рядом со?|возле|недалеко от|со?|от|до|за|без|у) (?:(?:моеи|нашеи|моего|нашего) )?${WORD}(?: (?:центра|области))?|` +
    `(?:со?|от|до|за|на) ${AMOUNT}|срочно|сегодня|завтра|сеичас|временно|пожалуиста|спасибо|` +
    `(?:(?:моеи|нашеи|моим|нашим) )?(?:\\d+ )?(?:бригаде|команде|семье|рабочим|\\S{3,}(?:ам|ям))|для (?:(?:моеи|нашеи|моих|наших|моего|нашего) )?(?:\\d+ )?${WORD})`,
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
  notAbout: "\\b(vergader|opslag|schoonma(?!kers)|schilder(?!s\\b)|renov|verbouw|reparat)|\\b(baan|met werk|klus)\\b",
  offered: "\\b(inbegrepen|aanwezig|beschikbaar|gratis|geregeld|wordt|is|zijn|aangeboden|betaald)\\b",
  and: "en|of|plus|maar",
  detail:
    `(?:(?:in|bij|dichtbij|dicht bij|nabij|vlakbij|vanaf|tot|met|zonder|rond|op|naast|per|tijdens) (?:(?:de|het|een) (?:${WORD} )?|(?:mijn|onze|ons) )?${WORD}|` +
    `(?:vanaf|tot|op|per|voor) ${AMOUNT}|te huur|vandaag|morgen|nu|dringend|tijdelijk|graag|alstublieft|aub|` +
    `voor (?:(?:mijn|onze|ons|de|het|een) )?(?:\\d+ )?${WORD})`,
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
  notAbout:
    "reinig|putz(?!er)|streich|renov|sanier|besprech|\\blager\\b|\\b(arbeit|job|jobs|stelle|stellen)\\b|\\bzu (bauen|verkaufen)\\b",
  offered: "\\b(gestellt|gratis|kostenlos|vorhanden|inklusive|wird|werden|ist|sind|bezahlt|geboten|bereit|frei)\\b",
  and: "und|oder|plus|aber",
  detail:
    `(?:(?:in|im|am|an|bei|beim|nahe|ab|bis|mit|ohne|nah|um|auf|von|vom|zum|zur|pro) (?:(?:der|die|das|dem|den|einer?|einem) (?:${WORD} )?|(?:mein|unser)\\S* )?${WORD}|` +
    `(?:ab|bis|am|vom|von|zum|fur) (?:dem )?${AMOUNT}|zur miete|zu mieten|heute|morgen|sofort|dringend|bitte|danke|` +
    `fur (?:(?:(?:mein|unser)\\S*|die|das|den|eine?n?) )?(?:\\d+ )?${WORD})`,
};

const PL: Words = {
  seek:
    "(potrzebuj(e|emy)|potrzebn(y|a|e|ych)|szukam(y)?|poszukuj(e|emy)|(chc(e|emy)|chcial(a)?bym|chcielibysmy) (wynajac|znalezc)|" +
    "znajdz(cie)?( mi| nam)?|pokaz(cie)?( mi| nam)?|czy (sa|jest|macie))",
  between:
    "(\\d+|mi|nam|jakiegos|jakies|tani\\S*|niedrog\\S+|woln\\S+|mal(?:e|y|a|ego|ych|ej)|duz\\S+|tymczasow\\S+|umeblowan\\S+|pilnie|dwoch|trzech|dwa|trzy|" +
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
  notAbout: "sprzata(?!cz)|malowan|remont|napraw|konferenc|spotka|\\bz praca\\b|\\bdo (sprzedazy|malowania)\\b",
  offered: "zapewni|darmow|gratis|bezplat|w cenie|\\bjest\\b|\\bsa\\b|oplac|oferuj",
  and: "i|oraz|lub|albo|plus|a|ale",
  detail:
    `(?:(?:we?|na|kolo|obok|blisko|przy|od|do|ze?|bez|niedaleko|okolo|za) (?:(?:moj|nasz)\\S* )?${WORD}(?: centrum)?|` +
    `(?:od|do|na|za) ${AMOUNT}|pilnie|teraz|dzis|dzisiaj|jutro|prosze|dziekuje|` +
    `dla (?:(?:moj|nasz)\\S* )?(?:\\d+ )?${WORD})`,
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
  notAbout: "\\b(stada(?!re)|stadning|mala(?!re)|malning|renover|mote|konferens|forrad)|\\b(jobb|arbete)\\b",
  offered: "\\b(ingar|gratis|erbjuds|finns|ar|ordnas|betalt)\\b",
  and: "och|eller|plus|men",
  detail:
    `(?:(?:i|nara|vid|till|fran|med|utan|pa|under|per|hos|runt) (?:(?:min|mitt|mina|var|vart|vara|en|ett) )?${WORD}|` +
    `(?:fran|till|i|under|for) (?:den )?${AMOUNT}|idag|imorgon|nu|snabbt|akut|tack|garna|` +
    `for (?:(?:min|mitt|mina|var|vart|vara|en|ett) )?(?:\\d+ )?${WORD})`,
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

/** Up to six words before the verb ("Mūsų brigadai", "Our crew", "Ich"). */
const OPENING = "(?<opening>(?:\\S+ ){0,6}?)";
/** Who speaks, and how a request is begun. Anybody else named before the verb
 *  ("5 welders also …", "Samdome suvirintojus ir …") is another matter. */
const SPEAKER =
  "(?:as|mes|man|mums|savo|esame|siuo metu|taip pat|gal|ar|galit\\S*|galetum\\S*|padek\\S*|" +
  "i|i'm|im|am|we|we're|are|currently|also|urgently|just|can you|could you|help me|help us|hi|hello|" +
  "я|мы|мне|нам|сеичас|также|еще|помоги(?:те)?|можете|" +
  "ik|wij|ben|zijn|momenteel|ook|kunt u|kun je|help mij|" +
  "ich|wir|bin|sind|derzeit|aktuell|auch|konnen sie|kannst du|bitte|" +
  "ja|jestem|jestesmy|obecnie|takze|tez|rowniez|czy mozecie|czy mozesz|pomoz\\S*|" +
  "jag|vi|ar|just nu|ocksa|kan ni|kan du|hjalp mig|" +
  "(?:mano|musu|my|our|моя|мои|наша|наш|mijn|onze|ons|(?:mein|unser)\\S*|moja|moj|nasz\\S*|min|mitt|var|vart|vara) [^\\d\\s]+)";
/** "Man ir žmonai", "My wife and I": two who will live there. */
const TOGETHER =
  "(?:(?:man|mums) ir (?:mano )?[^\\d\\s]+|my [^\\d\\s]+ and i|(?:мне|нам) и (?:моеи|моему|моим) [^\\d\\s]+|" +
  "ik en mijn [^\\d\\s]+|ich und mein\\S* [^\\d\\s]+|ja i (?:moj|moja) [^\\d\\s]+|jag och min [^\\d\\s]+)";

/** "…, 4 žmonės" says how many will live there, not who is to be hired. */
const HOW_MANY =
  "\\d+ (?:zmones|asmenys|vyrai|people|persons|men|человека?|людеи|personen|leute|mensen|osoby|osob|personer|manniskor)";

/** Another request: a second wish, a hiring, a job. Whole words, any language. */
const JOB =
  "(?:darb(?:o|a|as|us|u|ui|ams)|jobs?|work|работ(?:а|у|ы|е|ои)?|werk|baan|banen|arbeit|stellen?|prac(?:a|e|y)|jobb(?:et)?|arbete(?:t)?)";
const ASKS_AGAIN =
  `(?:${JOB}|reik\\S*|iesk\\S*|truks\\S*|rask\\S*|rasti|nor(?:i|e)\\S*|(?:pa)?samd\\S*|idarb\\S*|dirb\\S*|vakans\\S*|` +
  "need\\S*|want\\S*|look(?:ing|s)?|search\\S*|seek\\S*|hir(?:e|es|ing)|recruit\\S*|require\\S*|employ|employment|vacanc\\S*|" +
  "нуж(?:на|но|ны|ен)|надо|требу\\S*|ищ\\S*|наи(?:ти|ди|дите|дем|му|мем)|наня\\S*|наним\\S*|хо(?:чу|тим|тел\\S*)|работать|ваканс\\S*|подработ\\S*|" +
  "zoek\\S*|nodig|gezocht|willen|wil|aannemen|inhuren|werken|vacature\\S*|klus|" +
  "such(?:e|en|t)|brauch\\S*|benotig\\S*|gesucht|wollen|mochte\\S*|einstellen|arbeiten|arbeitsplatz\\S*|" +
  "potrzeb\\S*|szuka\\S*|poszuk\\S*|chce\\S*|zatrudni\\S*|pracowac|etat\\S*|" +
  "behov\\S*|soker|soka|sokes|letar|vill|anstall(?:a|er)|arbeta)";
/** "Close to my work" is a place, not a job looked for. */
const NEAR_WORK =
  "(?:prie|salia|netoli|arti|arciau|near|close to|next to|рядом с|около|возле|недалеко от|bij|dichtbij|nabij|vlakbij|nahe|bei|an|blisko|kolo|obok|przy|nara|vid)" +
  ` (?:(?:mano|savo|musu|my|our|the|моеи|нашеи|mijn|ons|onze|het|(?:mein|unser)\\S*|der|moj\\S*|nasz\\S*|min|mitt|vart) )?${JOB}`;

/** "Also", said between two wishes, in the seven languages. */
const ALSO =
  "[&+/]|taip pat|irgi|dar|also|too|as well(?: as)?|along with|in addition(?: to)?|besides|then|" +
  "также|тоже|еще|ook|tevens|evenals|alsook|alsmede|nog|auch|ausserdem|sowie|zusatzlich|noch|" +
  "takze|tez|rowniez|jeszcze|ocksa|samt|dessutom|aven";

/** The people the housing is for: a crew or workers, so a company asks. The
 *  occupations are the shared lists, whole words apart from their ending. */
const CREW =
  "(?:^| )(?:brigad|komand(?:ai|os|a)(?: |$)|ekip|darbuotoj|darbinink|\\S+(?:toj|inink)(?:ams|u|ui)(?: |$)|" +
  "crews?(?: |$)|workers?(?:'|s'| |$)|workforce|teams?(?: |$)|staff(?: |$)|employees?(?: |$)|builders?(?: |$)|бригад|команд|рабоч|работник|сотрудник|строител|" +
  "ploeg|werknemers|medewerkers|arbeiders|vakmensen|personeel|kolonne|mitarbeiter|arbeiter|handwerker|personal|" +
  "brygad|zespol|pracowni[kc]|robotni[kc]|budowlanc|arbetslag|lag(?: |$)|anstallda|medarbetare|arbetare|montor|svetsar|" +
  `(?:${foldText(TRADE_STEM_SOURCE)}|${OCCUPATION_STEM_SOURCE})(?!\\S*(?:ing|gelegenheit|nische)(?: |$)))`;

export interface HousingRequest {
  /** It is looked for a crew or for workers: the one who asks is a company. */
  readonly forCrew: boolean;
}

/** Another wish, or a word that makes the part about something else. */
function isAnotherMatter(w: Words, part: string): boolean {
  const place = re(`(?:^| )${NEAR_WORK}(?= |$)`);
  return re(w.notAbout).test(part) || re(`(?:^| )${ASKS_AGAIN}(?: |$)`).test(part.replace(place, ""));
}

/** Nothing but details of the housing, or the housing named again
 *  ("… or a flat in Oslo"). */
function isDetail(w: Words, part: string): boolean {
  const details = `(?:${w.detail})(?: (?:${w.detail}))*`;
  return re(`^(?:(?:${w.between} ){0,3}?(?:${w.housing}|${w.bed})(?: ${details})?|${details})$`).test(part);
}

/** "for 5 welders and 3 painters": one count continues the other. */
const COUNTS_ON = `^((?:.* )?(?:for|voor|fur|dla) \\d+ ${WORD}) (?:and|en|und|i|och) \\d+ ${WORD}(?= (?:in|i|w) |$)`;
const COUNTS_ON_RU = `^((?:.* )?для \\d+ ${WORD}) и \\d+ ${WORD}(?:ов|ев|еи|их|ых)(?= в |$)`;

/** Does a stretch of the message speak of that housing alone? Every part that
 *  an "and" or an "also" makes of it is read by itself. */
function onlyHousing(w: Words, said: string): boolean {
  if (isAnotherMatter(w, said)) return false;
  const joined = said.trim().replace(re(COUNTS_ON), "$1").replace(re(COUNTS_ON_RU), "$1");
  return ` ${joined}`
    .split(re(`(?: (?:${w.and}|${ALSO}))+(?= |$)`))
    .map((part) => part.trim())
    .every((part) => part === "" || isDetail(w, part));
}

/** May the message begin like this before its verb? */
function opens(w: Words, opening: string): boolean {
  if (opening === "") return true;
  return !isAnotherMatter(w, opening) && re(`^(?:(?:${TOGETHER}|${SPEAKER}|${w.detail}) )+$`).test(opening);
}

/** Is `head`, the first clause, a request for housing and nothing else? */
function readLanguage(w: Words, head: string): boolean {
  const between = `(?:${w.between} ){0,4}?`;

  const seeks = re(`^${OPENING}(?:${w.seek}) ${between}(${w.housing}|(?<bed>${w.bed}))(?<tail> .*)?$`).exec(head);
  if (seeks && opens(w, seeks.groups?.opening ?? "")) {
    const tail = (seeks.groups?.tail ?? "").replace(/ nodig(?= |$)/u, "");
    const bareBed = seeks.groups?.bed !== undefined && tail.trim() === "" && !/\d/u.test(head);
    // "Reikia būsto 12 suvirintojų": the genitive right after says whose.
    // When somebody is already named, the count is of others.
    const named = re("(^| )(brigadai|komandai|ekipai|seimai|\\S{5,}ms) ").test(head.slice(0, head.length - tail.length));
    const whose = w === LT && !named ? tail.replace(re("^ \\d+ [^\\d\\s]+u(?= |$)"), "") : tail;
    if (!bareBed && onlyHousing(w, whose)) return true;
  }

  // "Ich möchte in Oslo ein Zimmer mieten", "Ik wil een kamer huren in Utrecht".
  if (w.wish && w.wishVerb) {
    const wish = re(
      `^${OPENING}(?:${w.wish}) (?:in \\S+ )?${between}(?:${w.housing})(?<tail> .*)$`,
    ).exec(head);
    const verb = re(` (?:${w.wishVerb})(?= |$)`);
    const tail = wish?.groups?.tail;
    if (wish && tail && verb.test(tail) && opens(w, wish.groups?.opening ?? "") && onlyHousing(w, tail.replace(verb, ""))) return true;
  }

  // The housing first, the verb after it: "Kambario reikia Osle",
  // "Unterkunft für 5 Schweißer gesucht", "Жильё нужно срочно".
  const wanted = re(`^${between}(?:${w.housing}|${w.bed})(?<mid> .*?)? (?:${w.wanted}|${w.seek})(?<tail> .*)?$`).exec(head);
  if (wanted && onlyHousing(w, wanted.groups?.mid ?? "") && onlyHousing(w, wanted.groups?.tail ?? "")) return true;

  // The headline: "Būstas brigadai", "Housing for my crew", "Zimmer für Monteure".
  const headline =
    re(`^${between}(?:${w.headline})(?<tail> .*)?$`).exec(head) ??
    re(`^${between}(?:${w.room})(?<tail> ${w.people}(?: .*)?)$`).exec(head);
  if (headline) {
    const tail = headline.groups?.tail ?? "";
    if (!re(w.offered).test(tail) && onlyHousing(w, tail)) return true;
  }

  const where = re(`^(?:${w.where})(?<tail> .*)?$`).exec(head);
  return where !== null && onlyHousing(w, where.groups?.tail ?? "");
}

/** Longer than any request for a room: a pasted text keeps the route it had. */
const MAX_LENGTH = 240;

/** Does the message ask for housing? `null` = it does not. */
export function readHousingRequest(sentence: string): HousingRequest | null {
  const text = (sentence ?? "").trim();
  if (text === "" || text.length > MAX_LENGTH) return null;
  const clauses = foldText(text)
    .replace(re(`(\\d)\\. (?=${UNIT}(?: |$))`), "$1 ") // "ab 1. März"
    .split(/[,;:!?\n]+|\.(?=\s|$)|\s[-–—]\s/u)
    .map((clause) => clause.replace(/[„“”"«»()]/gu, " ").replace(/’/gu, "'").replace(/[&+]/gu, " $& ").replace(/\s+/gu, " ").trim())
    .filter((clause) => clause !== "");
  let [head = "", ...others] = clauses;
  const bare = head.replace(re(GREETING), "").trim();
  if (bare !== "") head = bare;
  else [head = "", ...others] = others;
  if (head === "") return null;

  // The clauses after the first are parts like any other: a detail, or a doubt.
  const w = LANGUAGES.find((words) => readLanguage(words, head));
  if (!w || !others.every((clause) => re(`^${HOW_MANY}(?: ${w.detail})*$`).test(clause) || onlyHousing(w, clause))) return null;
  return { forCrew: re(CREW).test(foldText(text)) };
}
