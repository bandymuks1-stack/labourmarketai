import { weekdayIndexOf } from "@/lib/conversation/availability-day";
import { looksSwedish } from "@/lib/structuring/looks-swedish";
import { foldText } from "@/lib/structuring/normalize";

/**
 * "EVERY FRIDAY SEND MY HOURS REPORT" — the person's own recurring report,
 * said in words. Pure: this reads only what the sentence says; the schedule is
 * saved from the card, by the person, through the one schedule write
 * (`saveTimesheetSchedule`).
 *
 * The router opens the route only when the person's OWN hours report or
 * timesheet is the OBJECT of the sending verb: the verb and "my hours" stand
 * together, with nothing between them but when to send. A quantity ("40
 * hours"), somebody else's hours, an invoice for my hours, offers and a CV
 * therefore keep the route they had. Asking to stop needs no repetition;
 * asking to send does.
 *
 * Sources are FOLDED (lower case, no diacritics; `й` reads `и`), like every
 * router pattern.
 */

const L = "a-zа-яіїєґ";
const W = `(?<![${L}])`;
const E = `(?![${L}])`;
const ANY = "[\\s\\S]*";

const LT_DAY = "(?:pirm|antr|trec|ketvirt|penkt|sest|sekm)adien";
const EN_DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const RU_DAY = "(?:понедельник|вторник|сред|четверг|пятниц|суббот|воскресень)";
const NL_DAY = "(?:maan|dins|woens|donder|vrij|zater|zon)dag";
const DE_DAY = "(?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)";
const PL_DAY = "(?:poniedzial|wtor|srod|czwart|piat|sobot|niedziel)";
const SV_DAY = "(?:mandag|tisdag|onsdag|torsdag|fredag|lordag|sondag)";

/** "weekly" in "my weekly timesheet" names the document, not a repetition. */
const ADVERB = "(?!\\s+(?:work(?:ing)?\\s+)?(?:hours|time|report|work))";
const DAILY =
  `kasdien${E}|(?:kiekvien[a-z]*|kas)\\s+dien|every\\s+day${E}|daily${ADVERB}|ежедневно|кажд[а-я]*\\s+ден|elke\\s+dag|iedere\\s+dag|dagelijks${E}|jeden\\s+tag|taglich${E}|codziennie|codzien${E}|co\\s+dzien|kazdego\\s+dnia`;
/** Working days only: a repetition the schedule cannot keep. */
const WORKDAYS =
  "every\\s+(?:week|work(?:ing)?\\s*)day|(?:kiekvien[a-z]*|kas)\\s+darbo\\s+dien|кажд[а-я]*\\s+рабочи[а-я]*\\s+ден|(?:elke|iedere)\\s+werkdag|jeden\\s+(?:werktag|arbeitstag)|w\\s+dni\\s+robocze";
const MONTHLY =
  `kiekvien[a-z]*\\s+men|kas\\s+men|every\\s+month|each\\s+month|monthly${ADVERB}|ежемесячно|кажд[а-я]*\\s+месяц|elke\\s+maand${E}|iedere\\s+maand${E}|maandelijks${E}|jeden\\s+monat|monatlich${E}|co\\s+miesiac|kazdego\\s+miesiaca|comiesiecznie`;
const WEEKLY =
  `kiekvien[a-z]*\\s+(?:savait|${LT_DAY})|kas\\s*(?:savait|${LT_DAY})|${LT_DAY}iais` +
  `|every\\s+(?:week${E}|${EN_DAY})|each\\s+(?:week|${EN_DAY})|on\\s+${EN_DAY}s|weekly${ADVERB}` +
  `|еженедельно|кажд[а-я]*\\s+(?:недел|${RU_DAY})|по\\s+(?:понедельникам|вторникам|средам|четвергам|пятницам|субботам|воскресеньям)` +
  `|(?:elke|iedere)\\s+(?:week|${NL_DAY})|wekelijks${E}` +
  `|jede[nrs]?\\s+(?:woche|${DE_DAY})|wochentlich${E}|${DE_DAY}s${E}` +
  `|co\\s+(?:tydzien|${PL_DAY})|kazd[a-z]*\\s+(?:tydzien|tygodni|${PL_DAY})|cotygodniowo`;
const AUTOMATIC = `automatiskai|automatically|automatisch${E}|automatycznie|автоматически`;
const REPEAT = `${DAILY}|${WORKDAYS}|${WEEKLY}|${MONTHLY}|${AUTOMATIC}`;

const SV_DAILY = "varje\\s+dag|dagligen";
const SV_MONTHLY = "varje\\s+manad|manadsvis";
const SV_WEEKLY = `varje\\s+(?:vecka|${SV_DAY})|veckovis|${SV_DAY}ar`;
const SV_REPEAT = `${SV_DAILY}|varje\\s+vardag|${SV_WEEKLY}|${SV_MONTHLY}|automatiskt`;

/** Requests and infinitives; "I send" is a statement (`STATEMENT`). */
const SEND =
  "(?:(?:is|nu|pri|per)?siu(?:sk(?:ite)?|sti|stum(?:ei|ete)?|nciam(?:a|as|os|i))|pateik(?:ti|k|ite|tum(?:ei|ete)?|iam(?:a|as|os|i))?" +
  "|send(?:ing)?|submit(?:ting)?" +
  "|отправ(?:ь|ьте|ить|ля(?:и|ите|ть|лся|лись))|присыла(?:и|ите|ть)|пришли(?:те)?|посыла(?:и|ите|ть)|подава(?:и|ите|ть)|сдава(?:и|ите|ть)" +
  "|(?:ver|op|door)?(?:stuur|sturen)|verzend(?:en)?|indienen|dien|inleveren|lever" +
  "|(?:ver|ab|ein)?schick(?:e|en)?|senden?|einreichen|einzureichen|reiche?|ubermitteln?" +
  "|wysyla(?:j|jcie|c)|wyslij|wyslac|przesyla(?:j|jcie|c)|przeslij|przeslac|sklada(?:j|c))" +
  E;
const SV_SEND = `(?:skicka|lamna)${E}`;

/** The document. The bare hours count only for sending them. */
const REPORT =
  "(?:valandu\\s+(?:ataskait|ziniarast|suvestin)|darbo\\s+(?:laiko\\s+)?(?:ataskait|ziniarast)|ziniarast|tabel(?:i|y|io|iu)" +
  "|hours\\s+(?:report|sheet|log)|time\\s?(?:sheet|card)|(?:work|time)\\s+report" +
  "|табел|отчет[а-я]*\\s+(?:о\\s+(?:моеи\\s+|проделаннои\\s+)?работе|(?:о|по)\\s+(?:рабочи[а-я]*\\s+)?час|о\\s+рабоч)" +
  "|(?:werk)?uren(?:staat|briefje|rapport|overzicht|registratie)" +
  "|(?:arbeits)?stunden(?:zettel|nachweis|bericht|ubersicht)|arbeitszeit(?:nachweis|bericht)" +
  "|ewidencj|kart[a-z]*\\s+(?:czasu\\s+)?pracy|raport[a-z]*\\s+(?:z\\s+)?(?:godzin|(?:czasu\\s+)?pracy))";
const HOURS =
  `(?:(?:darbo\\s+)?valandas|(?:darbo\\s+)?valandos|hours|часы|(?:werk)?uren|(?:arbeits)?stunden|arbeitszeit(?:en)?|godziny)${E}`;
/** "my report" names no hours: enough to stop it, never to start it. */
const PLAIN_REPORT = `(?:ataskait|report${E}|отчет|rapport${E}|bericht${E}|raport${E})`;
const MY =
  `(?<!${W}(?:uz|su|for|with|and|ir|за|и|voor|met|en|fur|mit|und|za|z|i)\\s)${W}` +
  "(?:mano|savo|my|(?:мо|сво)(?:и|ю|е|его|их)|mijn|mein(?:e|en|er)?|moj(?:e|a|ej|ego)?|swoj(?:e|a|ej|ego)?)\\s+" +
  "(?:(?:own|work|working|worked|weekly|monthly|daily|savaites|menesio|dienos|savaitin[a-z]*|menesin[a-z]*|рабочи[а-я]*|недельн[а-я]*|gewerkte|geleisteten|gearbeiteten|przepracowane)\\s+)?";
const SV_MY = `${W}(?:min|mina|mitt)\\s+(?:arbetade\\s+)?`;
const SV_REPORT = "(?:tids?rapport|timrapport)";

/** What may stand between the verb and the report: when, and nothing else. */
const BETWEEN =
  `(?:(?:[\\s,]|'s)+(?:kas|kiekvien[a-z]*|kasdien|savait[a-z]*|dien[a-z]*|darbo\\s+dien[a-z]*|menes[a-z]*|${LT_DAY}[a-z]*|prasau|val|valanda|ryto|vakar[oe]|po|pietu` +
  `|every|each|on|week|month|day|weekday|working|${EN_DAY}s?|daily|weekly|monthly|please|at|am|pm|in|the|morning|afternoon|evening` +
  `|кажд[а-я]*|недел[а-я]*|месяц|день|рабочи[а-я]*|${RU_DAY}[а-я]*|ежедневно|еженедельно|ежемесячно|пожалуиста|в|по|час[а-я]*|утра|вечера` +
  `|elke|iedere|maand|dag|werkdag|${NL_DAY}|dagelijks|wekelijks|maandelijks|alstublieft|om|uur|avonds|middags|ochtends|morgens` +
  `|jede[nrs]?|woche|monat|tag|werktag|arbeitstag|${DE_DAY}s?|taglich|wochentlich|monatlich|bitte|um|uhr|abends|nachmittags|zu` +
  `|co|kazd[a-z]*|tydzien|tygodni[a-z]*|miesiac[a-z]*|dzien|dnia|${PL_DAY}[a-z]*|codziennie|cotygodniowo|comiesiecznie|prosze|o|w|godz|godzinie|rano|wieczorem|juz` +
  `|${AUTOMATIC}|te|\\d[\\d:.]*(?:am|pm|h)?)(?=[\\s,.]|$)\\.?)*[\\s,]+`;
const SV_BETWEEN = `(?:[\\s,]+(?:in|varje|vecka|manad|dag|vardag|${SV_DAY}(?:ar)?|dagligen|veckovis|manadsvis|automatiskt|kl|klockan|pa|morgonen|kvallen|\\d[\\d:.]*)(?=[\\s,.]|$)\\.?)*[\\s,]+`;

const SENT_ITEM = `(?:${REPORT}|${HOURS})`;
const sends = (item: string) => `(?:${W}${SEND}${BETWEEN}${MY}${item}|${MY}${item}[${L}]*${BETWEEN}(?:zu\\s+|te\\s+)?${SEND})`;
const SV_SENDS = `${W}${SV_SEND}${SV_BETWEEN}${SV_MY}(?:${SV_REPORT}|timmar${E}|arbetstid)`;

/** "Until I stop" sets no stop, and "don't forget to send" asks to send. */
const NOT_UNTIL = "(?<!(?:until|till|kol|пока|bis|tot|totdat|dopoki|az|tills)(?:\\s{1,9}[^\\s.,!?]+){0,4}\\s{1,9})";
const STOP_SENDING =
  `${NOT_UNTIL}${W}(?:nustok|perstok|liaukis|nebenoriu|nebereikia|stop${E}|cease|no\\s+longer|don['’]?t\\s+(?:want\\s+(?:you\\s+)?to\\s+)?(?:send|submit)|do\\s+not\\s+(?:want\\s+(?:you\\s+)?to\\s+)?(?:send|submit)` +
  "|перестан|прекрат|хватит|не\\s+(?:отправ|присыла|посыла|подава|сдава)|больше\\s+не" +
  "|niet\\s+(?:meer|langer)|nicht\\s+mehr|nicht\\s+langer|hor\\s+auf|przestan|nie\\s+(?:wysyla|przesyla|sklada|chce))";
/** "nesiųsk", "nebesiųsk": the verb itself says it. */
const DO_NOT_SEND = `${W}(?:ne|nebe)(?:siusk(?:ite)?|pateik(?:ite)?)${E}${BETWEEN}${MY}(?:${SENT_ITEM}|${PLAIN_REPORT})`;
const SENDING = "sending|submission|siuntim|pateikim|отправк|versand|verzending|versturen|verschicken|wysylani|wysylk";
const OF_THE = `(?:[\\s,]+(?:the|automatic|automatin[a-z]*|автоматическ[а-я]*|automatische[a-z]*|automatyczn[a-z]*|(?:${SENDING})[${L}]*|of|van|von|het|de|den|das|met))*[\\s,]+`;
const SWITCH_OFF =
  `${NOT_UNTIL}${W}(?:(?:stop|stoppe|pause|pausiere|pauzeer|disable|turn\\s+off|switch\\s+off|sustabdyk|isjunk|nutrauk|останови|приостанови|отключи|выключи|deaktivier[a-z]*|beende|zatrzymaj|wstrzymaj|wylacz)${E}${OF_THE}${MY}${REPORT}` +
  `|(?:turn|switch|zet|schakel|schalte?)\\s+${MY}${REPORT}[${L}]*\\s+(?:[^\\s]+\\s+)?(?:off|uit|stop|aus|ab)${E})`;
/** "Cancel my timesheet" is about one document; with the repetition or the
 *  sending itself it is about the schedule. */
const CANCEL = `(?=${ANY}${W}(?:${REPEAT}|${SENDING}|automat|автомат))${ANY}${W}(?:cancel|atsauk|отмени|annuleer|storniere|anuluj)${E}${OF_THE}${MY}${REPORT}`;

const SV_NOT_UNTIL = "(?<!(?:tills)(?:\\s{1,9}[^\\s.,!?]+){0,4}\\s{1,9})";
const SV_STOP =
  `(?:(?=${ANY}${SV_NOT_UNTIL}${W}(?:sluta|inte\\s+langre|skicka\\s+inte))${ANY}${W}${SV_SEND}(?:\\s+inte(?:\\s+langre)?)?${SV_BETWEEN}${SV_MY}(?:${SV_REPORT}|timmar${E}|arbetstid|rapport)` +
  `|${ANY}${SV_NOT_UNTIL}${W}(?:stang\\s+av|stoppa|pausa)\\s+(?:utskicket\\s+av\\s+)?${SV_MY}${SV_REPORT})`;

/** Not this: a question, a reminder, other people's hours, a project, an
 *  invoice, hiring, offers, a CV, recorded work, or a habit told. */
const QUESTION =
  `\\s*(?:kaip|kada|kodel|ar(?!\\s+gal)|how|when|why|what|who|which|do\\s+(?:you|i|we)|does|did|is|are|was|has|have\\s+(?:you|i)|как|когда|почему|кто|hoe|wanneer|waarom|is|wordt|worden|wie|wann|warum|wird|werden|ist|jak|kiedy|dlaczego|czy(?!\\s+moz))${E}`;
const NOT_THIS =
  "(?:primin|primen|remind|напомн|напомин|erinner|herinner|przypomn|darbuotoj|komandos|brigad|employee|worker|crew|staff|team(?!\\s*(?:lead|leit))|сотрудник|работник|бригад|mitarbeiter|personeel|medewerker|werknemer|ploeg|pracownik|zespol" +
  "|proje[ck]t|проект|invoice|saskait|фактур|счет|rechnung|factuur|faktur" +
  `|offer|pasiulym|предложени|angebot|aanbod|ofert|cv${E}|resume${E}|резюме|lebenslauf|gyvenimo\\s+apras` +
  `|(?:need|reikia|suche|zoek|szukam|ищу|нужн[а-я]*)\\s+\\d|looking\\s+for|ieskau` +
  `|(?:i|we)\\s+worked|worked\\s+\\d|dirbau|dirbome|работал|отработал|gearbeitet${E}|gewerkt${E}|pracowal|przepracowal` +
  `|(?<!nicht\\s)vergessen${E}|forgot|pamirsau|забыл|vergeten|zapomnial` +
  "|to\\s+(?:me|myself|my\\s+(?:e-?mail|phone|inbox))(?![a-z])" +
  "|(?:how|kaip|как|hoe|jak)\\s+(?:to|do|can|man|siu|pateik|мне|отправ|подав|сдав|kan|moet|ik|moge|wysl|wysyl))";
/** "8 hours" is work done or wanted; "в 8 часов" is a time. */
const QUANTITY = `(?<![\\d.:]|(?:в|к|at|um|om|o)\\s)\\d+(?:[.,]\\d+)?\\s*-?(?:hours|h${E}\\s*(?:a|per)|valand(?:as|os|u)|час|stunden|uren|godzin)`;
const STATEMENT =
  "(?:(?:i|we|they)\\s+(?:(?:don['’]?t|do\\s+not|never|always|usually|already|also|often|normally|have\\s+to|had\\s+to|need\\s+to|must|should|used\\s+to)\\s+)?(?:send|submit)" +
  "|ich\\s+(?:schicke|sende|reiche|muss)|(?:schicke|sende|reiche)\\s+ich|ik\\s+(?:stuur|verstuur|dien|lever|moet)|(?:stuur|dien|lever)\\s+ik|turiu|privalau|я\\s+долж|musze)";
/** A "not" the stop rules do not read leaves the sentence where it was. */
const NEGATION =
  "(?:not(?!\\s+forget)|don['’]?t(?!\\s+forget)|never(?!\\s+forget)|ne|не(?!\\s+забу)|nie(?!\\s+zapom)|(?<!verg[a-z]*\\s(?:[a-z]+\\s)?)(?:nicht(?!\\s+vergessen)|niet(?!\\s+vergeten)))";

const NOT = `(?!${QUESTION})(?!${ANY}${W}(?:${NOT_THIS}|${STATEMENT}))(?!${ANY}${QUANTITY})`;
const STOP_SOURCE =
  `^${NOT}(?:(?=${ANY}${STOP_SENDING})${ANY}${sends(`(?:${SENT_ITEM}|${PLAIN_REPORT})`)}` +
  // de / nl say it last: "schick meinen Stundenzettel nicht mehr".
  `|(?=${ANY}(?:nicht|niet)\\s+(?:mehr|meer|langer))${ANY}${MY}${SENT_ITEM}[${L}]*\\s+(?:nicht|niet)\\s+(?:mehr|meer|langer)\\s+(?:zu\\s+)?${SEND}` +
  `|${ANY}${DO_NOT_SEND}|${ANY}${SWITCH_OFF}|${CANCEL})`;
const SEND_SOURCE = `^${NOT}(?!${ANY}${W}${NEGATION}${E})(?=${ANY}${W}(?:${REPEAT}))${ANY}${sends(SENT_ITEM)}`;

const SV_NOT = `(?!\\s*(?:hur|nar|varfor|vem|vad)${E})(?!${ANY}${W}(?:paminn|medarbetar|personal|anstalld|projekt|faktur|offert|erbjud|cv${E}|jobbade|arbetade\\s+\\d|glomde|jag\\s+maste))(?!${ANY}\\d\\s*timmar)`;
const SV_STOP_SOURCE = `^${SV_NOT}${SV_STOP}`;
const SV_SEND_SOURCE = `^${SV_NOT}(?!${ANY}${W}(?<!glom\\s)inte${E})(?=${ANY}${W}(?:${SV_REPEAT}))${ANY}${SV_SENDS}`;

/** The router's pattern sources (`p()` / `sv()`). */
export const HOURS_REPORT_SCHEDULE_SOURCE = `(?:${STOP_SOURCE}|${SEND_SOURCE})`;
export const SV_HOURS_REPORT_SCHEDULE_SOURCE = `(?:${SV_STOP_SOURCE}|${SV_SEND_SOURCE})`;

export type HoursReportDraft = {
  /** The sentence asks to switch the schedule off. */
  readonly stop: boolean;
  /** `null` = not said, or said in a way the schedule cannot keep; the card
   *  leaves it to the person. */
  readonly frequency: "daily" | "weekly" | "monthly" | null;
  /** ISO weekday, 1 = Monday. */
  readonly weekday: number | null;
  /** HH:MM. */
  readonly localTime: string | null;
};

/** Built on first use, like the router's own patterns. */
const built = new Map<string, RegExp>();
function re(source: string, flags = "u"): RegExp {
  let found = built.get(source);
  if (!found) built.set(source, (found = new RegExp(source, flags)));
  return found;
}
const saidIn = (q: string, source: string) => re(`${W}(?:${source})`).test(q);

/** Every two weeks, twice a week: none of daily, weekly or monthly. */
const INTERVAL =
  "kas\\s+(?:du|dvi|tris|antr|trec|\\d)|(?:du|tris)\\s+kart|every\\s+(?:two|three|four|other|second|third|\\d)|bi-?weekly|fortnight|twice" +
    "|кажд[а-я]*\\s+(?:два|две|три|втор|трет|\\d)|раз\\s+в\\s+(?:два|две|три|\\d)|дважды|два\\s+раза" +
    "|(?:elke|iedere|om\\s+de)\\s+(?:twee|drie|andere|\\d)|tweewekelijks|twee\\s*(?:keer|maal)|alle\\s+(?:zwei|drei|\\d)|jede[nrs]?\\s+(?:zweit|dritt)|zweimal|zweiwochentlich" +
    "|co\\s+(?:dwa|dwie|trzy|drug|trzeci|\\d)|dwa\\s+razy|varannan|vartannat|varje\\s+annan";
const MONTH_NAMED = `menes|month|месяц|maand${E}|monat|miesia|manad`;

const GREETING = /(?:good|gut(?:en|e)|goede[nr]?|dobry|god|labas)\s*(?:morning|afternoon|evening|night|abend|morgen|nacht|avond|middag|wieczor|kvall|eftermiddag|morgon|natt|rytas|vakaras)/gu;
const LATE = `vakar(?:o|e|ais)|po\\s*piet[a-z]*|(?:after)noon|evening|вечер(?:а|ом)|\\d\\s*(?:час[а-я]*\\s+)?дня|[a-z]*(?:avonds?|abends?|kvall(?:en)?|nachmittags?|eftermiddag(?:en)?)${E}|(?:na)?middags?${E}|wieczor|po\\s*poludniu`;
const EARLY = `ryto${E}|rytais|morning|утра${E}|утром|ochtend|morgens|(?:am|jeden)\\s+morgen|[a-z]*tagmorgen|vormittag|rano${E}|morgon`;
const NIGHT = `nakt(?:i|ies)${E}|ночи|ночью|night|nachts?${E}|nocy|natten`;
/** "Half past nine", "halb neun": not read at all rather than read wrong. */
const HALF = "half|halb|halv|puse|quarter|viertel|kwart|kvart|половин|четверть|wpol|kwadrans";
const TIME =
  `(?:${W}(at|в|к|um|om|o|kl\\.?|klockan|godz\\.?|godzinie)\\s+)?(?<![\\d.:-])(\\d{1,2})(?:([:.])([0-5]\\d))?(?!\\d|[.:-]\\d)` +
    `(?:\\s*(am|pm|h|val|valanda|час(?:а|ов)?|uhr|uur|o['’]?clock|vakaro|ryto|nakties|вечера|утра|дня|ночи|rano|wieczorem|abends|morgens|nachts)${E})?`;

/**
 * The hour as it was meant, or `null`. "5 вечера" is 17:00; a bare "at 5" may
 * be either, so it is left to the person, never read as 5 in the morning.
 */
function hourMeant(raw: string, suffix: string | undefined, q: string): number | null {
  const hour = Number(raw);
  if (hour > 23) return null;
  if (suffix === "pm") return hour < 12 ? hour + 12 : hour;
  if (suffix === "am") return hour === 12 ? 0 : hour;
  if (hour === 0 || hour > 12 || raw.startsWith("0")) return hour;
  const parts = [LATE, EARLY, NIGHT].map((part) => saidIn(q, part));
  if (parts.filter(Boolean).length > 1) return null;
  const [late, early, night] = parts;
  if (late) return hour === 12 ? 12 : hour + 12;
  if (early) return hour === 12 ? null : hour;
  // Midnight belongs to two days; the person says which.
  if (night) return hour === 12 ? null : hour >= 9 ? hour + 12 : hour;
  return hour >= 7 ? hour : null;
}

/** The one time said; two different ones, or one unclear, are left unread. */
function timeSaid(sentence: string): string | null {
  const q = sentence.replace(GREETING, " ").replace(/([ap])\.\s?m\b\.?/gu, "$1m");
  if (saidIn(q, HALF)) return null;
  const times = new Set<string | null>();
  for (const [, before, hour, separator, minutes, suffix] of q.matchAll(re(TIME, "gu"))) {
    if (!before && !suffix && separator !== ":") continue;
    const meant = hourMeant(hour, suffix, q);
    times.add(meant === null ? null : `${String(meant).padStart(2, "0")}:${minutes ?? "00"}`);
  }
  return times.size === 1 ? [...times][0] : null;
}

/** What the sentence says about the schedule. Anything said twice differently
 *  ("every Monday and Friday") or not offered ("every two weeks") is `null`. */
export function readHoursReportSchedule(sentence: string): HoursReportDraft {
  const q = foldText(sentence ?? "");
  const swedish = looksSwedish(sentence ?? "");
  const days = new Set<number>();
  for (const word of q.split(/[^\p{L}]+/u)) {
    const dow = word ? weekdayIndexOf(word, swedish) : null;
    if (dow !== null) days.add(dow + 1);
  }
  const has = (source: string, sv: string) => saidIn(q, source) || (swedish && saidIn(q, sv));
  const frequencies = new Set<"daily" | "weekly" | "monthly">();
  if (has(DAILY, SV_DAILY)) frequencies.add("daily");
  if (days.size > 0 || has(WEEKLY, SV_WEEKLY)) frequencies.add("weekly");
  if (has(MONTHLY, SV_MONTHLY) || (days.size > 0 && saidIn(q, MONTH_NAMED))) frequencies.add("monthly");
  const readable =
    frequencies.size === 1 && days.size < 2 && !saidIn(q, INTERVAL) && !has(WORKDAYS, "varje\\s+vardag");
  const frequency = readable ? [...frequencies][0] : null;
  return {
    stop: re(STOP_SOURCE).test(q) || (swedish && re(SV_STOP_SOURCE).test(q)),
    frequency,
    weekday: frequency === "weekly" ? ([...days][0] ?? null) : null,
    localTime: timeSaid(q),
  };
}
