import { weekdayIndexOf } from "@/lib/conversation/availability-day";
import { gatedLanguage, type GatedLanguage } from "@/lib/structuring/sentence-language";
import { foldText } from "@/lib/structuring/normalize";

/**
 * "EVERY FRIDAY SEND MY HOURS REPORT" — the person's own recurring report,
 * said in words. Pure: this reads only what the sentence says; the schedule is
 * saved from the card, by the person, through the one schedule write
 * (`saveTimesheetSchedule`).
 *
 * THE MESSAGE AS A WHOLE is one short request in a shape written below, from
 * its first word to its last: an optional polite opening, when to send, the
 * sending verb, the person's OWN hours report or timesheet, when to send, an
 * optional thank-you — and the same for stopping. One word more ("Add a task:",
 * "I start at 7:00", "to me") and the message keeps the route it had. A
 * sentence missed here is acceptable; one taken from another intent is not, so
 * extend a shape, never search inside a sentence.
 *
 * Because nothing else fits in the shape, every time, weekday and part of the
 * day in it is said about the sending.
 *
 * Sources are FOLDED (lower case, no diacritics; `й` reads `и`), like every
 * router pattern.
 */

/** The words of one language. A space is any white space; `~` is the gap where
 *  "when" may be said. */
type Words = {
  readonly hello: string;
  /** "Can you …": the only opening that may end with a question mark. */
  readonly ask: string;
  readonly please: string;
  readonly thanks: string;
  readonly daily: string;
  readonly weekly: string;
  readonly monthly: string;
  readonly automatic: string;
  /** "on Friday", beside a repetition. */
  readonly weekday: string;
  /** "afternoon", right after the weekday. */
  readonly part: string;
  /** What must stand before a bare hour ("at 8"); Lithuanian has no such word. */
  readonly at: string;
  /** The word for "o'clock" that also means "hours" ("8 часов", "8 uur",
   *  "8 val."): it never makes a number a time. */
  readonly hour: string;
  /** What makes a number a time by itself ("8 am", "17 Uhr", "6 vakaro"). */
  readonly clock: string;
  /** "in the evening", right after the hour. */
  readonly partOfHour: string;
  readonly send: string;
  /** The verb after the object: "mijn uren versturen". */
  readonly sendLast: string;
  /** The verb's own particle: "dien mijn uren in". */
  readonly particle?: string;
  readonly my: string;
  /** The report by name: something that is sent. */
  readonly report: string;
  /** The timesheet. It is also where time is recorded, so only a sending verb
   *  makes it a report. The bare hours count only for sending them, too. */
  readonly sheet: string;
  readonly hours: string;
  /** "my report" names no hours: enough to stop a repetition, no more. */
  readonly plain: string;
  /** "Stop sending": `{it}` is what is sent, `{report}` the report by name. */
  readonly stop: readonly string[];
  /** "Don't send" is about the schedule only beside a repetition. */
  readonly stopRepeated: readonly string[];
};

const LT_DAY = "(pirm|antr|treci|ketvirt|penkt|sest|sekm)adien";
const EN_DAY = "(mon|tues|wednes|thurs|fri|satur|sun)day";
const RU_DAY = "(понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)";
const NL_DAY = "(maan|dins|woens|donder|vrij|zater|zon)dag";
const DE_DAY = "(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)";
const PL_DAY = "(poniedzialek|wtorek|srode|czwartek|piatek|sobote|niedziele)";
const SV_DAY = "(man|tis|ons|tors|fre|lor|son)dag";

const LT: Words = {
  hello: "labas|sveik(i|as|a)?|laba diena",
  ask: "(ar |gal )?gal(i|ite|etum|etumet|etumete)",
  please: "prasau|prasom",
  thanks: "aciu|dekui",
  daily: "kasdien|(kas|kiekviena) diena",
  weekly: `(kas|kiekviena) (savaite|${LT_DAY}i)|${LT_DAY}iais`,
  monthly: "(kas|kiekviena) menesi",
  automatic: "automatiskai",
  weekday: `${LT_DAY}i`,
  part: "ryta|ryte|vakara|vakare|po pietu",
  at: "",
  hour: "val\\.?",
  clock: "(val\\.? )?(ryto|vakaro)",
  partOfHour: "",
  send: "(is|nu)?siusk(ite)?|(is|nu)?siusti|pateik(ite|ti)?",
  sendLast: "(is|nu)?siusk(ite)?|(is|nu)?siusti|pateik(ite|ti)?",
  my: "(mano|savo)",
  report:
    "((darbo )?valandu (ataskait(a|os)|suvestin(e|es))|darbo (laiko )?ataskait(a|os))",
  sheet: "(((valandu|darbo( laiko)?) )?(ziniarast(i|is)|ziniarascio)|tabel(i|is|io))",
  hours: "(darbo )?valand(as|os|u)",
  plain: "ataskait(a|os)",
  stop: [
    "(nustok(ite)?|perstok(ite)?|liaukis)~(siusti|pateikti|siuntus)~{it}",
    "nebe(siusk|pateik)(ite)?~{it}",
    "nebenoriu~(siusti|pateikti)~{it}",
    "nebenoriu,? kad~butu (siunciam|pateikiam)(a|as|os)~{it}",
    "(sustabdyk|isjunk|nutrauk|atsauk)(ite)? (automatini )?{it} (siuntima|pateikima)",
    "(sustabdyk|isjunk|nutrauk)(ite)? (automatin(e|i) )?{report}",
  ],
  stopRepeated: ["ne(siusk|pateik)(ite)?~{it}"],
};

const EN: Words = {
  hello: "hi|hello|hey",
  ask: "(can|could|would) you",
  please: "please",
  thanks: "thanks|thank you",
  daily: "(every|each) day|daily",
  weekly: `(every|each) (week|${EN_DAY})|weekly|(on )?${EN_DAY}s`,
  monthly: "(every|each) month|monthly",
  automatic: "automatically",
  weekday: `on ${EN_DAY}`,
  part: "morning|afternoon|evening",
  at: "at",
  hour: "",
  clock: "am|pm|[ap]\\.\\s?m\\.?|o['’]?clock",
  partOfHour: "in the (morning|afternoon|evening)",
  send: "send( in)?|submit",
  sendLast: "",
  my: "my( own)?",
  report: "((work(ing)? )?hours|work|time) report",
  sheet: "((work(ing)? )?hours (sheet|log)|time\\s?(sheet|card))",
  hours: "(work(ing)? )?hours",
  plain: "report",
  stop: [
    "(stop|cease|cancel)~(sending|submitting)~{it}",
    "i no longer want (you )?to~(send|submit)~{it}",
    "(don['’]?t|do not)~(send|submit)~{it}~any\\s?more",
    "(stop|pause|disable|turn off|switch off) (the sending of {it}|{report})",
    "(turn|switch) {report} off",
  ],
  stopRepeated: ["(don['’]?t|do not) (want (you )?to )?(send|submit)~{it}", "cancel {report}"],
};

const RU: Words = {
  hello: "привет|здравствуи(те)?|добрыи день",
  ask: "(можешь|можете|мог бы( ты)?|могли бы( вы)?)",
  please: "пожалуиста",
  thanks: "спасибо",
  daily: "каждыи день|ежедневно",
  weekly: `кажд(ую|ыи|ое) (неделю|${RU_DAY})|еженедельно|по (понедельникам|вторникам|средам|четвергам|пятницам|субботам|воскресеньям)`,
  monthly: "каждыи месяц|ежемесячно",
  automatic: "автоматически",
  weekday: `во? ${RU_DAY}`,
  part: "утром|днем|вечером",
  at: "в",
  hour: "час(а|ов)?",
  clock: "",
  partOfHour: "утра|дня|вечера|ночи",
  send: "отправ(ь|ьте|ить|ляи|ляите|лять)|посыла(и|ите|ть)|(по|с)дава(и|ите|ть)",
  sendLast: "отправ(ь|ьте|ить|ляи|ляите|лять)|посыла(и|ите|ть)|(по|с)дава(и|ите|ть)",
  my: "(мо|сво)(и|ю|е|его|их|еи)",
  report:
    "отчета? (о (моеи |проделаннои )?работе|(о|по) (рабочим |рабочих )?час(ах|ам)|о рабочем времени)",
  sheet: "табел(ь|я)( рабочего времени)?",
  hours: "(рабочи(е|х) )?час(ы|ов)",
  plain: "отчета?",
  stop: [
    "(перестань(те)?|прекрати(те)?|хватит)~(отправлять|посылать|подавать|сдавать)~{it}",
    "больше не~(отправля|посыла|подава|сдава)и(те)?~{it}",
    "не (отправля|посыла|подава|сдава)и(те)? больше~{it}",
    "(я )?больше не хочу~(отправлять|посылать|подавать|сдавать)~{it}",
    "(останови|приостанови|отключи|выключи|отмени)(те)? (автоматическую )?отправку {it}",
    "(останови|приостанови|отключи|выключи)(те)? {report}",
  ],
  stopRepeated: ["не (отправля|посыла|подава|сдава)и(те)?~{it}"],
};

const NL: Words = {
  hello: "hoi|hallo|hey",
  ask: "(kun|kan|zou|wil) (je|jij|u)",
  please: "alstublieft|alsjeblieft|aub|graag",
  thanks: "bedankt|dank (je|u)",
  daily: "(elke|iedere) dag|dagelijks",
  weekly: `(elke|iedere) (week|${NL_DAY})|wekelijks`,
  monthly: "(elke|iedere) maand|maandelijks",
  automatic: "automatisch",
  weekday: `op ${NL_DAY}`,
  part: "['’]?s (ochtends|morgens|middags|avonds)",
  at: "om",
  hour: "uur",
  clock: "",
  partOfHour: "['’]?s (ochtends|morgens|middags|avonds|nachts)",
  send: "(ver)?stuur|verzend|dien|lever",
  sendLast: "(te )?((ver|op)?sturen|verzenden|indienen|inleveren)",
  particle: "in|op",
  my: "mijn",
  report: "(werk)?uren(rapport|overzicht)",
  sheet: "(werk)?uren(staat|briefje|registratie)",
  hours: "(gewerkte )?(werk)?uren",
  plain: "rapport",
  stop: [
    "stop~(met )?(het )?((ver)?sturen|verzenden|indienen|inleveren)~{it}",
    "((ver)?stuur|verzend)~{it}~niet (meer|langer)",
    "(dien|lever)~{it}~niet (meer|langer) in",
    "(stop|pauzeer|annuleer) (de )?(automatische )?verzending van {it}",
    "(stop|pauzeer) {report}",
    "(zet|schakel) {report} (uit|stop)",
  ],
  stopRepeated: ["((ver)?stuur|verzend)~{it} niet"],
};

const DE: Words = {
  hello: "hallo|hi|guten tag",
  ask: "(kannst|konntest|wurdest) du|(konnen|konnten|wurden) sie",
  please: "bitte",
  thanks: "danke|vielen dank",
  daily: "jeden tag|taglich",
  weekly: `jede(n|s)? (woche|${DE_DAY})|wochentlich|(immer )?${DE_DAY}s`,
  monthly: "jeden monat|monatlich",
  automatic: "automatisch",
  weekday: `am ${DE_DAY}`,
  part: "(am )?(morgen|vormittag|nachmittag|abend)",
  at: "um",
  hour: "",
  clock: "uhr",
  partOfHour: "morgens|vormittags|nachmittags|abends|nachts|am (morgen|vormittag|nachmittag|abend)",
  send: "(ver)?schicke?|(ver|uber)?sende?|reiche?|ubermittle|((ver|ab)?schicken|(uber|ver)?senden|reichen) sie",
  sendLast: "((ver|ab|ein)?schicken|(uber|ver|ein|ab)?senden|einreichen|ubermitteln)",
  particle: "ein|ab",
  my: "mein(e|en|er|es)?",
  report:
    "(arbeits)?stunden(berichts?|ubersicht)|arbeitszeitberichts?",
  sheet: "(arbeits)?stunden(zettels?|nachweis(es)?)|arbeitszeitnachweis(es)?",
  hours: "(geleisteten |gearbeiteten )?(arbeits)?stunden|arbeitszeit(en)?",
  plain: "berichts?",
  stop: [
    "hore? auf,?~{it}~(zu (ver)?(schicken|senden)|einzureichen)",
    "((ver)?schicke?|(ver|uber)?sende?)~{it}~nicht (mehr|langer)",
    "reiche?~{it}~nicht (mehr|langer) ein",
    "(stoppe?|pausiere?|deaktiviere?|beende|storniere?) den (automatischen )?versand {it}",
    "(stoppe?|pausiere?|deaktiviere?|beende) {report}",
    "schalte? {report} (aus|ab)",
  ],
  stopRepeated: ["((ver)?schicke?|(ver|uber)?sende?)~{it} nicht"],
};

const PL: Words = {
  hello: "czesc|hej|dzien dobry",
  ask: "(czy )?(mozesz|mozecie|moglbys|moglabys)",
  please: "prosze",
  thanks: "dziekuje|dzieki",
  daily: "co dzien|codziennie|kazdego dnia",
  weekly: `co (tydzien|${PL_DAY})|(w )?kazd(y|a) (tydzien|${PL_DAY})|cotygodniowo|kazdego tygodnia`,
  monthly: "co miesiac|kazdego miesiaca|comiesiecznie",
  automatic: "automatycznie",
  weekday: `we? ${PL_DAY}`,
  part: "rano|po poludniu|wieczorem",
  at: "o( godz\\.?| godzinie)?",
  hour: "",
  clock: "",
  partOfHour: "rano|po poludniu|wieczorem|w nocy",
  send: "(wy|prze)syla(j|jcie|c)|(wy|prze)slij(cie)?|(wy|prze)slac|sklada(j|jcie|c)",
  sendLast: "(wy|prze)syla(j|jcie|c)|(wy|prze)slij(cie)?|(wy|prze)slac|sklada(j|jcie|c)",
  my: "(mo|swo)(j|je|ja|jej|jego|ich)",
  report: "raportu? (z )?(godzin( pracy)?|(czasu )?pracy)",
  sheet: "ewidencj(e|i)( (czasu pracy|godzin( pracy)?))?|kart(e|y) (czasu )?pracy",
  hours: "godzin(y)?( pracy)?",
  plain: "raportu?",
  stop: [
    "przestan(cie)?~((wy|prze)sylac|skladac)~{it}",
    "nie ((wy|prze)syla|sklada)j(cie)? (juz|wiecej)~{it}",
    "juz nie ((wy|prze)syla|sklada)j(cie)?~{it}",
    "nie chce (juz|wiecej)~((wy|prze)sylac|skladac)~{it}",
    "(zatrzymaj|wstrzymaj|wylacz|anuluj) (automatyczn(e|a) )?(wysylanie|wysylke) {it}",
    "(zatrzymaj|wstrzymaj|wylacz) {report}",
  ],
  stopRepeated: ["nie ((wy|prze)syla|sklada)j(cie)?~{it}"],
};

/** Read in a Swedish sentence only (`looksSwedish`). */
const SV: Words = {
  hello: "hej|hejsan",
  ask: "(kan|kunde|vill) (du|ni)|skulle (du|ni) kunna",
  please: "snalla",
  thanks: "tack",
  daily: "varje dag|dagligen",
  weekly: `varje (vecka|${SV_DAY})|veckovis|(pa )?${SV_DAY}ar`,
  monthly: "varje manad|manadsvis",
  automatic: "automatiskt",
  weekday: `pa ${SV_DAY}(en)?`,
  part: "morgon|formiddag|eftermiddag|kvall",
  at: "klockan|kl\\.?",
  hour: "",
  clock: "",
  partOfHour: "pa (morgonen|formiddagen|eftermiddagen|kvallen|natten)",
  send: "skicka( in)?|lamna( in)?",
  sendLast: "",
  my: "(min|mina)",
  report: "timrapport",
  sheet: "tids?rapport",
  hours: "(arbets)?timmar|arbetstid",
  plain: "rapport",
  stop: [
    "sluta~(att )?(skicka|lamna)( in)?~{it}",
    "skicka inte langre~{it}",
    "skicka~{it} inte langre",
    "(stang av|stoppa|pausa) (utskicket av {it}|{report})",
  ],
  stopRepeated: ["skicka inte~{it}"],
};

const DA_DAY = "(man|tirs|ons|tors|fre|lor|son)dag";
/** Read in a Danish sentence only (`looksDanish`). */
const DA: Words = {
  hello: "hej|goddag",
  ask: "(kan|kunne|vil) (du|i)|(ma|kan) jeg bede dig om at",
  please: "vaer sa venlig( at)?|venligst",
  thanks: "tak|(pa forhand|mange) tak",
  daily: "hver dag|dagligt",
  weekly: `hver (uge|${DA_DAY})|ugentligt|(om )?${DA_DAY}e`,
  monthly: "hver maned|manedligt",
  automatic: "automatisk",
  weekday: `(pa )?${DA_DAY}`,
  part: "morgen|formiddag|eftermiddag|aften",
  at: "klokken|kl\\.?",
  hour: "",
  clock: "",
  partOfHour: "om (morgenen|formiddagen|eftermiddagen|aftenen|natten)",
  send: "send( ind)?|indsend|aflever",
  sendLast: "",
  particle: "ind",
  my: "(min|mit|mine)",
  report: "timerapport",
  sheet: "timesed(del|ler)",
  hours: "(arbejds)?timer|arbejdstid",
  plain: "rapport",
  stop: [
    "stop~(med )?(at )?(sende|indsende|aflevere)( ind)?~{it}",
    "send ikke laengere~{it}",
    "send~{it} ikke laengere",
    "(stop|sla) (udsendelsen af {it}|{report})( fra)?",
    "(stop|saet) {report}( pa pause)?",
  ],
  stopRepeated: ["send ikke~{it}"],
};

const OWN: Readonly<Record<GatedLanguage, Words>> = { sv: SV, da: DA };

const LANGUAGES = [LT, EN, RU, NL, DE, PL];

const L = "a-zа-яіїєґ";
const END = `(?![${L}\\d])`;
/** A word list as a pattern. An unused one never matches. */
const g = (source: string) => `(?:${(source || "(?!)").replace(/\((?!\?)/g, "(?:").replace(/ /g, "\\s+")})`;

/** Built on first use, like the router's own patterns. */
const built = new Map<string, RegExp>();
function re(source: string): RegExp {
  let found = built.get(source);
  if (!found) built.set(source, (found = new RegExp(source, "gu")));
  found.lastIndex = 0;
  return found;
}
const whole = (source: string) => `(?<![${L}\\d])${source}${END}`;
const says = (q: string, source: string) => re(whole(g(source))).test(q);

/**
 * A time only as this language plainly says one: "at 8", "8 am", "6 vakaro" or
 * 17:00. "8 часов", "8 uur" and "8 val." alone may be the hours worked, and 40
 * is no hour of a day; either leaves the whole message to its own route.
 */
function timeSource(w: Words): string {
  const hour = "(?:[01]?\\d|2[0-3])";
  const any = `${hour}(?:[:.][0-5]\\d)?`;
  const part = `(?:\\s+${g(w.partOfHour)})?`;
  const at = `${g(w.at)}\\s+`;
  const alone = `${hour}:[0-5]\\d${w.at ? "" : `(?:\\s*${g(w.hour)})?`}`;
  return `(?:(?:${at})?${any}\\s*${g(w.clock)}${part}|${at}${any}(?:\\s*${g(w.hour)})?${part}|${alone})`;
}

/**
 * The message with its known pieces named: `<w>` a repetition with its weekday
 * and time, `<d>` a weekday, `<t>` a time, `<p>` please, and the person's own
 * `<report>`, `<sheet>`, `<hours>` or `<plain>`. "Every Friday at 8 send my
 * hours report" is "<w> send <report>".
 */
function named(q: string, w: Words): string {
  const part = `(?:\\s+${g(w.part)})?`;
  const put = (text: string, source: string, name: string) => text.replace(re(whole(source)), name);
  let s = q.trim().replace(/\s+/gu, " ");
  s = put(s, `${g(w.my)}\\s+${g(w.report)}`, "<report>");
  s = put(s, `${g(w.my)}\\s+${g(w.sheet)}`, "<sheet>");
  s = put(s, `${g(w.my)}\\s+${g(w.hours)}`, "<hours>");
  s = put(s, `${g(w.my)}\\s+${g(w.plain)}`, "<plain>");
  if (!/<(?:report|sheet|hours|plain)>/u.test(s)) return "";
  // "Kiekvieną penktadienį 17 val. siųsk mano valandų ataskaitą": beside a named
  // weekday and a report by name, "17 val." can only be the hour of sending.
  if (w === LT && /<(?:report|sheet)>/u.test(s) && says(s, `(kas|kiekviena) ${LT_DAY}i|${LT_DAY}iais`)) {
    s = s.replace(
      re(`(${LT_DAY}i(?:ais)?|<(?:report|sheet)>) (?:[01]?\\d|2[0-3]) (?:val\\.?|valanda)(?= (?!ryto|vakaro)|[.!?]*$)`),
      "$1 <t>",
    );
  }
  s = put(s, `${g(`${w.daily}|${w.weekly}|${w.monthly}|${w.automatic}`)}${part}`, "<r>");
  s = put(s, `${g(w.weekday)}${part}`, "<d>");
  s = put(s, timeSource(w), "<t>");
  s = put(s, g(w.please), "<p>");
  // One repetition with what stands beside it, or two of them in a row.
  return s.replace(/(?:(?:<t>,? )?<r>(?:,? <d>)?(?:,? <t>)?(?:,? (?=(?:<t>,? )?<r>)|(?![^ ,.!?]))){1,2}/gu, "<w>");
}

/** What the whole message asks for, or `null`: then it is another intent's. */
function readShape(q: string, w: Words): "send" | "stop" | null {
  const s = q.includes("<") ? "" : named(q, w);
  if (!s) return null;
  const repeated = s.includes("<w>");
  const gap = ",? (?:<p>,? )?(?:<w>,? )?(?:<p>,? )?";
  const it = "<(?:report|sheet|hours)>";
  const particle = w.particle ? `(?: ${g(w.particle)})?` : "";
  const message = (body: string, after: string) =>
    re(
      `^(?:${g(w.hello)}[,.!]? )?(?:${g(w.ask)},? |(?![^?]*\\?))(?:<p>,? )?(?:<w>,? )?(?:<p>,? )?(?:${body})` +
        `(?:,? (?:${after}))?${particle}(?:[,.!]? (?:<p>|${g(w.thanks)}))?\\s*[.!?]*$`,
    ).test(s);

  const stops = (repeated ? [...w.stop, ...w.stopRepeated] : w.stop).map((source) =>
    g(source)
      .replaceAll("~", gap)
      .replaceAll("{it}", repeated ? "<(?:report|sheet|hours|plain)>" : it)
      .replaceAll("{report}", "<report>"),
  );
  if (message(stops.join("|"), "<w>")) return "stop";
  return repeated &&
    message(`${g(w.send)}${gap}${it}${particle}|${it}${gap}${g(w.sendLast)}`, "<w>|(?:<d>,? )?<t>|<d>")
    ? "send"
    : null;
}

function readMessage(sentence: string) {
  const q = foldText(sentence);
  const language = gatedLanguage(sentence);
  for (const words of language ? [...LANGUAGES, OWN[language]] : LANGUAGES) {
    const asks = readShape(q, words);
    if (asks) return { q, words, asks };
  }
  return null;
}

/** The router's question: is this message, as a whole, that one request? */
export function isHoursReportScheduleRequest(sentence: string): boolean {
  return readMessage(sentence) !== null;
}

export type HoursReportDraft = {
  /** The sentence asks to switch the schedule off. */
  readonly stop: boolean;
  /** `null` = not said, or said twice differently; the card leaves it to the
   *  person. */
  readonly frequency: "daily" | "weekly" | "monthly" | null;
  /** ISO weekday, 1 = Monday. */
  readonly weekday: number | null;
  /** HH:MM. */
  readonly localTime: string | null;
};

/** The parts of the day and the hours each can mean. Midnight belongs to two
 *  days, so "12 at night" and "12 in the evening" are nobody's hour here. */
const PARTS: readonly (readonly [words: string, from: number, to: number])[] = [
  ["ryt(o|a|e)|morning|утр(а|ом)|ochtends|morgens?|vormittags?|rano|morgon(en)?|formiddag(en)?|morgenen", 1, 11],
  ["po pietu|afternoon|дня|днем|middags|nachmittags?|po poludniu|eftermiddag(en)?", 12, 19],
  ["vakar(o|a|e)|evening|вечер(а|ом)|avonds|abends?|wieczorem|kvall(en)?|aften(en)?", 16, 23],
  ["ночи|nachts|w nocy|natten", 21, 29],
];

/**
 * The hour as it was meant, or `null`. "5 вечера" is 17:00; a bare "at 5" may
 * be either, so it is left to the person, never read as 5 in the morning.
 */
function hourMeant(raw: string, half: string | undefined, q: string): number | null {
  const hour = Number(raw);
  const twelve = hour >= 1 && hour <= 12 && !raw.startsWith("0");
  const [am, pm] = [hour % 12, (hour % 12) + 12];
  const may = half ? (hour > 12 ? [] : [half === "a" ? am : pm]) : twelve ? [am, pm] : [hour];
  const parts = PARTS.filter(([words]) => says(q, words));
  if (parts.length > 1) return null;
  if (parts.length === 0) return may.length < 2 ? (may[0] ?? null) : hour >= 7 ? hour : null;
  const [, from, to] = parts[0];
  const fits = may.filter((h) => (h >= from && h <= to) || (h > 0 && h + 24 <= to));
  return fits.length === 1 ? fits[0] : null;
}

/** The one time said. In the shape a number is always a time. */
function timeSaid(q: string, words: Words): string | null {
  const times = new Set<string | null>();
  for (const [, hour, minutes, half] of q.matchAll(/(\d{1,2})(?:[:.](\d\d))?(?:\s*([ap])\.?\s?m(?![a-z]))?/gu)) {
    // Only English says "am" and "pm": "um 8 am Abend" is German.
    const meant = hourMeant(hour, words === EN ? half : undefined, q);
    times.add(meant === null ? null : `${String(meant).padStart(2, "0")}:${minutes ?? "00"}`);
  }
  return times.size === 1 ? [...times][0] : null;
}

/** What the sentence says about the schedule; nothing outside the shapes. */
export function readHoursReportSchedule(sentence: string): HoursReportDraft {
  const said = readMessage(sentence);
  if (!said) return { stop: false, frequency: null, weekday: null, localTime: null };
  const { q, words } = said;

  const days = new Set<number>();
  for (const word of q.split(/[^\p{L}]+/u)) {
    const dow = word ? weekdayIndexOf(word, words === SV ? "sv" : words === DA ? "da" : null) : null;
    if (dow !== null) days.add(dow + 1);
  }
  const frequencies = (["daily", "weekly", "monthly"] as const).filter(
    (f) => says(q, words[f]) || (f === "weekly" && days.size > 0),
  );
  const frequency = frequencies.length === 1 && days.size < 2 ? frequencies[0] : null;
  return {
    stop: said.asks === "stop",
    frequency,
    weekday: frequency === "weekly" ? ([...days][0] ?? null) : null,
    localTime: timeSaid(q, words),
  };
}
