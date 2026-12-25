import { listKnownCities } from "@/lib/location/city-coordinates";
import { foldText } from "@/lib/structuring/normalize";
import { DA_TRADE_STEM_SOURCE, OCCUPATION_STEM_SOURCE, SV_TRADE_STEM_SOURCE, TRADE_STEM_SOURCE } from "@/lib/structuring/role-label";
import type { GatedLanguage } from "@/lib/structuring/sentence-language";
import { monthOf } from "@/lib/structuring/time-window";
import { parseWordNumber } from "@/lib/structuring/word-numbers";
import { readMapRequest } from "./map-request";

/**
 * "REIKIA KAMBARIO OSLE" / "BŪSTAS BRIGADAI" — a person or a company looks for
 * HOUSING (vision §8, register row 6.22). Pure: it says that the sentence asks
 * for housing and nothing else.
 *
 * A CLOSED VOCABULARY. The message is a request for housing only when it names
 * housing and EVERY other word of it is listed below, in one language, or is a
 * number, a month or a place the repository knows. ONE unknown word and the
 * message keeps the route it had: an occupation, a job, "and", "with", "we
 * have" and "from 20 euro" are unknown on purpose. A missed request for housing
 * is cheap, a lost worker need is not. So never add a pattern, a word ending or
 * an exception here: add a word, and never an occupation.
 *
 * PEOPLE are generic (workers, a crew, a family) and stand only where the
 * sentence says whom the housing is FOR: "for 5 workers", "5 darbuotojams". "And
 * 5 workers" is a worker need. A NUMBER counts those people, the rooms or the
 * days, or it is a date; any other number is unknown too (`REQUEST`).
 *
 * Words are FOLDED: lower case, no diacritics, `й` reads `и`; `_` joins a phrase.
 */
interface Language {
  /** Housing itself. */
  readonly housing: string;
  /** Seeks or needs. A verb that also offers ("rent") is listed in its asking phrase only. */
  readonly asks: string;
  /** Articles, sizes and qualities. */
  readonly about: string;
  /** Pronouns, courtesy, prepositions, when. */
  readonly words: string;
  /** Prepositions a place stands after, in whatever form the language gives it. */
  readonly near: string;
  /** Units of a stay or a date; the months are read by `monthOf`. */
  readonly units: string;
  /** "My", "our": only before the people. */
  readonly own: string;
  /** The word "for", and the people after it. */
  readonly whom?: string;
  readonly people?: string;
  /** People in a form that says "for" by itself: several, who may be counted, and one. */
  readonly toMany?: string;
  readonly toOne?: string;
  /** "Where can we … stay": housing without its noun, the two only together. */
  readonly where: string;
  readonly live: string;
}

const LT: Language = {
  housing: `bustas bustai busto busta bustu bustus butas butai buto buta butu butus kambarys kambariai kambario kambari
    kambariu kambarius nakvyne nakvynes nakvyniu apgyvendinimas apgyvendinimo apgyvendinima bendrabutis bendrabucio
    bendrabuti nama namelio nameli viesbucio viesbuti hostelio hosteli gyvenamosios_vietos gyvenamaja_vieta lovu`,
  asks: `reikia reikes reiketu reikalingas reikalinga reikalingi truksta ieskau ieskom ieskome iesko ieskok paieska rask
    raskite surask suraskite rasti surasti noriu norime noreciau noretume issinuomoti issinuomociau issinuomotume
    parodyk parodykite ar_yra ar_turite`,
  about: `pigaus pigu pigios pigia nebrangaus nebrangu nebrangios nebrangia mazo maza didelio dideli atskiro atskira
    laikino laikina laisvo laisvu`,
  words: `as mes man mums ar arba labas sveiki laba_diena prasau aciu gal galima galiu galime galeciau galetume skubiai
    greitai dabar siandien rytoj laikinai ilgam trumpam nuo iki po uz nuomai skelbimu skelbimus`,
  near: "prie netoli salia arti",
  units: `d m men diena dienai dienas dienu dienoms savaite savaitei savaites savaiciu savaitems menesi menesio menesiui
    menesius menesiu menesiams metai metus metu metams vasarai ziemai`,
  own: "mano musu savo",
  toMany: "darbuotojams darbininkams zmonems asmenims vaikams vyrams brigadoms komandoms",
  toOne: "darbuotojui brigadai komandai ekipai imonei seimai vaikui zmonai vyrui",
  where: "kur",
  live: "gyventi apsigyventi apsistoti sustoti nakvoti pernakvoti",
};

const EN: Language = {
  housing: `housing accommodation accomodation accommodations lodging lodgings room rooms flat flats apartment apartments
    house houses hostel hotel beds place_to_stay place_to_live place_to_sleep somewhere_to_stay somewhere_to_live`,
  asks: `need needs needed want wants wanted require requires required seeking seeking_for would_like i'd_like we'd_like looking_for
    look_for searching_for search_for need_for to_find find_me find_us show_me show_us want_to_rent like_to_rent
    need_to_rent looking_to_rent do_you_have is_there are_there`,
  about: `a an the some any small big large single double cheap affordable temporary furnished short-term long-term short
    long`,
  words: `i we you i_am i'm we_are we're can could help_me help_us please hi hello hey thanks thank_you or from until till
    by on within next this now today tonight tomorrow asap urgently currently`,
  near: "in near at around close_to",
  units: "day days night nights week weeks month months year years",
  own: "my our",
  whom: "for",
  people: `crew crews team teams worker workers employee employees staff workforce people person persons family child
    children kids wife husband me us myself`,
  where: "where",
  live: "stay live sleep",
};

const RU: Language = {
  housing: `жилье жилья квартира квартиру квартиры квартир комната комнату комнаты комнат общежитие общежития ночлег
    ночлега проживание проживания размещение размещения апартаменты хостел гостиница гостиницу дом`,
  asks: `нужно нужна нужен нужны надо требуется ищу ищем ищет хочу хотим снять сниму снимем арендовать наити наиди наидите
    покажи покажите есть_ли`,
  about: `недорогое недорогую недорогая недорого дешевое дешевую небольшую маленькую большую отдельную временное временную
    съемное съемную`,
  words: `я мы мне нам или привет здравствуите добрыи_день пожалуиста спасибо помоги помогите можно можем срочно сеичас
    сегодня завтра временно с до на`,
  near: "в во около возле рядом_с недалеко_от",
  units: "день дня днеи ночь ночи ночеи неделя неделю недели недель месяц месяца месяцев год года лет числа",
  own: "моеи моего моих моим нашеи нашего наших нашим своеи своих своим",
  whom: "для",
  people: `бригады команды рабочих работников сотрудников персонала людеи человек семьи ребенка детеи жены мужа себя меня
    нас`,
  toMany: "рабочим работникам сотрудникам людям",
  toOne: "бригаде команде семье",
  where: "где",
  live: "жить пожить остановиться ночевать переночевать",
};

const NL: Language = {
  housing: `huisvesting woonruimte woning woningen kamer kamers appartement appartementen accommodatie onderdak
    slaapplaats slaapplaatsen slaapplek slaapplekken logies hostel hotel huis bedden`,
  asks: `zoek zoekt zoeken gezocht op_zoek_naar nodig wil willen huren toon heb_je heeft_u hebben_jullie`,
  about: "een de het kleine grote goedkope betaalbare tijdelijke gemeubileerde",
  words: `ik wij we u ik_ben wij_zijn we_zijn kan kunnen kunt of hallo hoi graag alstublieft aub bedankt vanaf tot op per
    nu vandaag morgen dringend snel tijdelijk`,
  near: "in bij nabij rond dicht_bij in_de_buurt_van",
  units: "dag dagen nacht nachten week weken maand maanden jaar",
  own: "mijn onze ons",
  whom: "voor",
  people: `ploeg team werknemer werknemers medewerker medewerkers arbeiders personeel mensen personen persoon gezin familie
    kind kinderen vrouw mij mezelf`,
  where: "waar",
  live: "wonen slapen verblijven overnachten logeren",
};

const DE: Language = {
  housing: `unterkunft unterkunfte wohnung wohnungen zimmer wohnraum schlafplatz schlafplatze ubernachtung apartment
    apartments hotel hostel haus bleibe betten monteurzimmer monteurwohnung monteurunterkunft`,
  asks: `brauche brauchen braucht suche suchen sucht gesucht benotige benotigen benotigt auf_der_suche_nach mochte mochten
    mieten finde zeig_mir zeig_uns zeige_mir zeigen_sie_mir haben_sie habt_ihr`,
  about: `ein eine einen einem einer der die das den dem kleine kleines kleinen grosse grosses grossen gunstige gunstiges
    gunstigen billige billiges billigen moblierte mobliertes moblierten`,
  words: `ich wir ich_bin wir_sind kann konnen man oder hallo guten_tag bitte danke ab bis am vom zum sofort dringend heute
    morgen jetzt derzeit aktuell`,
  near: "in im bei nahe in_der_nahe_von",
  units: "tag tage tagen nacht nachte nachten woche wochen monat monate monaten jahr jahre jahren",
  own: "mein meine meinen meinem unser unsere unseren unserem",
  whom: "fur",
  people: `team brigade kolonne mitarbeiter arbeiter personal belegschaft leute personen person familie kind kinder frau
    mann mich uns`,
  where: "wo",
  live: "wohnen ubernachten schlafen unterkommen bleiben",
};

const PL: Language = {
  housing: `mieszkanie mieszkania mieszkan pokoj pokoju pokoje pokoi zakwaterowanie zakwaterowania nocleg noclegu noclegi
    noclegow kwatera kwatere kwatery kwater hostel hostelu hotel hotelu dom domu domek`,
  asks: `potrzebuje potrzebujemy potrzebny potrzebna potrzebne szukam szukamy poszukuje poszukujemy chce chcemy chcialbym
    chcialabym chcielibysmy wynajac znalezc znajdz znajdzcie pokaz pokazcie czy_jest czy_sa czy_macie`,
  about: `maly malego male mala duzy duzego duze tani taniego tanie tymczasowe tymczasowego umeblowane umeblowanego jakis
    jakies jakiegos`,
  words: `ja my mi nam lub albo dzien_dobry czesc prosze dziekuje moge mozemy mozna pilnie teraz dzis dzisiaj jutro
    tymczasowo od do na`,
  near: "w we kolo obok blisko przy niedaleko",
  units: "dzien dni noc noce nocy tydzien tygodnie tygodni miesiac miesiace miesiaca miesiecy rok roku lata lat",
  own: "mojego mojej moich naszego naszej naszych swojego swojej swoich",
  whom: "dla",
  people: `brygady ekipy zespolu pracownika pracownikow robotnikow personelu ludzi osob osoby rodziny dziecka dzieci zony
    meza siebie mnie nas`,
  where: "gdzie",
  live: "mieszkac zamieszkac nocowac przenocowac spac zatrzymac_sie sie_zatrzymac",
};

const SV: Language = {
  housing: `boende boenden bostad bostader lagenhet lagenheter rum sovplats sovplatser logi husrum vandrarhem hotell
    hotellrum hus stuga personalboende`,
  asks: "behover soker sokes behovs letar_efter hitta visa vill vill_ha skulle_vilja hyra har_ni",
  about: "en ett liten litet sma stor stort stora billig billigt billiga moblerad moblerat",
  words: "jag vi eller hej tack garna kan fran till den pa under per nu idag imorgon snabbt akut tillfalligt",
  near: "i nara vid",
  units: "dag dagar natt natter vecka veckor manad manader",
  own: "min mitt mina var vart vara",
  whom: "for at",
  people: `arbetslag lag team anstallda medarbetare arbetare personal folk personer person familj barn fru man mig oss`,
  where: "var_kan",
  live: "bo sova overnatta",
};

const DA: Language = {
  housing: `bolig boliger boligen lejlighed lejligheder vaerelse vaerelser vaerelset overnatning indkvartering logi husly
    soveplads sovepladser senge hostel vandrerhjem hotel hotelvaerelse hus personalebolig personaleboliger sted_at_bo
    sted_at_sove`,
  asks: `soger soges har_brug_for skal_bruge mangler leder_efter find finde vis vil onsker leje er_der`,
  about: "en et den det lille stor stort store billig billigt billige mobleret midlertidig midlertidigt",
  words: "jeg vi eller hej tak gerne venligst kan fra pa per nu i_dag i_morgen hurtigt akut hurtigst_muligt",
  near: "i ved naer taet_pa omkring",
  units: "dag dage nat naetter uge uger maned maneder ar",
  own: "min mit mine vores vor vort vore",
  whom: "til for",
  people: `sjak hold team medarbejder medarbejdere ansatte arbejder arbejdere personale folk personer person familie barn
    born kone mand mig os`,
  where: "hvor",
  live: "bo sove overnatte",
};

/** The letter each kind of word is written with; a number, a place and a stop have their own. */
const LETTERS: Readonly<Record<keyof Language, string>> = {
  housing: "H", asks: "S", about: "a", words: "w", near: "w", units: "u", own: "o",
  whom: "f", people: "P", toMany: "D", toOne: "C", where: "Q", live: "L",
};

/**
 * May the words stand together as a request? The message is read one letter a
 * word ("Reikia būsto 5 darbuotojams" is SHnD). What a number or a person may
 * belong to becomes a plain word step by step; one left over is nobody's, so
 * the message is not a request for housing.
 */
function isRequest(letters: string): boolean {
  if (!/H/u.test(letters) || !/[SPDC]/u.test(letters)) return false;
  const left = letters
    .replace(/(^|\.)oa*PS/gu, "$1S") // "Our crew needs …"
    .replace(/f[ao]*(?:n[ao]*)?P|o?(?:na*)?D|o?C/gu, "w") // "for our 5 workers", "5 darbuotojams"
    .replace(/na*H/gu, "H") // "2 small rooms"
    .replace(/n\.?u/gu, "w") // "3 months"
    .replace(/(?:n\.?)?mn?/gu, "w"); // "1 March 2027"
  return /^[aHSfuwl.]*$/u.test(left);
}

const GATED: ReadonlyMap<Language, GatedLanguage> = new Map([[SV, "sv"], [DA, "da"]]);

const VOCABULARIES = [LT, EN, RU, NL, DE, PL, SV, DA].map((language) => {
  const list = (words: string) => words.split(/\s+/u).filter(Boolean).map((word) => word.replace(/_/gu, " "));
  const kinds = new Map(
    Object.entries(LETTERS).flatMap(([kind, letter]) => list(language[kind as keyof Language] ?? "").map((word) => [word, letter] as const)),
  );
  return { kinds, near: new Set(list(language.near)), gated: GATED.get(language) ?? null };
});

const CITIES = new Set(listKnownCities().map((city) => foldText(city.label)));
/** Compiled on first use, like the patterns of the router that imports this. */
let occupation: RegExp | undefined;

/** A place only as the map reads it: its own name, the Lithuanian locative, or any form after "in". */
function isPlace(word: string, afterNear: boolean): boolean {
  const folded = foldText(word);
  occupation ??= new RegExp(`^(?:${foldText(TRADE_STEM_SOURCE)}|${OCCUPATION_STEM_SOURCE}|${SV_TRADE_STEM_SOURCE}|${DA_TRADE_STEM_SOURCE})`, "u");
  if (occupation.test(folded)) return false; // "kelner" begins like Köln
  return CITIES.has(folded) || readMapRequest(afterNear ? `in ${word}` : word, "2026-01-01").place !== null;
}

/** A crew or workers, among the people above: the one who asks is a company. */
const CREW =
  /^(brigad|komand|ekip|darb|imon|crew|team|worker|employee|staff|workforce|бригад|команд|рабоч|работник|сотрудник|персонал|ploeg|werknemer|medewerker|arbeider|person(al|eel|elu)$|kolonne|mitarbeiter|arbeiter|belegschaft|brygad|zespol|pracowni|robotni|arbetslag|lag$|anstallda|medarbetare|arbetare|sjak$|hold$|medarbejder|arbejder|ansatte|personale$)/u;

export interface HousingRequest {
  /** It is looked for a crew or for workers: the one who asks is a company. */
  readonly forCrew: boolean;
}

/** Longer than any request for a room: a pasted text keeps the route it had. */
const MAX_LENGTH = 240;

/** Does the message ask for housing? `null` = it does not. */
export function readHousingRequest(sentence: string): HousingRequest | null {
  const text = (sentence ?? "").trim();
  if (text === "" || text.length > MAX_LENGTH) return null;
  const said = text.replace(/’/gu, "'").replace(/[,.;:!?()"„“”«»\n]|\s[-–—](?=\s)/gu, " . ").trim().split(/\s+/u);
  // Dutch parts its verb: "wij hebben huisvesting nodig" needs, "wij hebben huisvesting" offers.
  const needs = said.some((word) => foldText(word) === "nodig");
  const raw = needs ? said.filter((word) => !/^(heb|heeft|hebben)$/iu.test(word)) : said;
  const folded = raw.map(foldText);

  for (const { kinds, near, gated } of VOCABULARIES) {
    const parts: { word: string; raw: string; letter?: string }[] = [];
    for (let i = 0; i < raw.length; ) {
      let size = 4;
      while (size > 1 && !kinds.has(folded.slice(i, i + size).join(" "))) size -= 1;
      const word = folded.slice(i, i + size).join(" ");
      parts.push({ word, raw: raw[i], letter: kinds.get(word) });
      i += size;
    }
    if (!parts.some(({ letter }) => letter === "H" || letter === "L")) continue;

    let afterNear = false;
    for (const part of parts) {
      const { word } = part;
      part.letter ??=
        word === "." ? "."
        : /^\d+$/u.test(word) || Number.isInteger(parseWordNumber(word, gated)) ? "n"
        : monthOf(word, gated) !== null ? "m"
        : isPlace(part.raw, afterNear) ? "l"
        : undefined;
      if (!part.letter) break;
      afterNear = near.has(word) || (afterNear && part.letter === "a");
    }
    if (parts.some(({ letter }) => !letter)) continue;

    const letters = parts.map(({ letter }) => letter).join("");
    if (isRequest(letters.replace(/Q(.*)L/u, "S$1H").replace("Q", "w"))) {
      return { forCrew: parts.some(({ letter, word }) => /[PDC]/u.test(letter ?? "") && CREW.test(word)) };
    }
  }
  return null;
}
