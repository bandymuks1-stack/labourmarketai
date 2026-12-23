import { weekdayIndexOf } from "@/lib/conversation/availability-day";
import { looksSwedish } from "@/lib/structuring/looks-swedish";
import { foldText } from "@/lib/structuring/normalize";

/**
 * "EVERY FRIDAY SEND MY HOURS REPORT" — the person's own recurring report,
 * said in words. Pure: this reads only what the sentence says; the schedule is
 * saved from the card, by the person, through the one schedule write
 * (`saveTimesheetSchedule`).
 *
 * The router opens the route on three things said together: a repetition, a
 * send verb and the hours document. Sources are FOLDED (lower case, no
 * diacritics; `й` reads `и`), like every router pattern. A reminder, a
 * how-to question and somebody else's hours keep the route they had: the
 * schedule can only ever send the speaker's own.
 */

const W = "(?:^|[^a-zа-яіїєґ])";
const E = "(?![a-zа-яіїєґ])";

const LT_DAY = "(?:pirm|antr|trec|ketvirt|penkt|sest|sekm)adien";
const EN_DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const RU_DAY = "(?:понедельник|вторник|сред|четверг|пятниц|суббот|воскресень)";
const NL_DAY = "(?:maan|dins|woens|donder|vrij|zater|zon)dag";
const DE_DAY = "(?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)";
const PL_DAY = "(?:poniedzial|wtor|srod|czwart|piat|sobot|niedziel)";

const DAILY =
  "kasdien|(?:kiekvien[a-z]*|kas)\\s+dien|every\\s+(?:day|weekday)|daily|ежедневно|кажд[а-я]*\\s+ден|elke\\s+dag|iedere\\s+dag|dagelijks|jeden\\s+tag|taglich|codzien|co\\s+dzien|kazdego\\s+dnia";
const MONTHLY =
  "kiekvien[a-z]*\\s+men|kas\\s+men|every\\s+month|monthly|ежемесячно|кажд[а-я]*\\s+месяц|elke\\s+maand|iedere\\s+maand|maandelijks|jeden\\s+monat|monatlich|co\\s+miesiac|kazdego\\s+miesiaca|comiesieczn";
const WEEKLY =
  `kiekvien[a-z]*\\s+(?:savait|${LT_DAY})|kas\\s*(?:savait|${LT_DAY})|${LT_DAY}iais` +
  `|every\\s+(?:week|${EN_DAY})|each\\s+(?:week|${EN_DAY})|on\\s+${EN_DAY}s|weekly` +
  `|еженедельно|кажд[а-я]*\\s+(?:недел|${RU_DAY})|по\\s+(?:понедельникам|вторникам|средам|четвергам|пятницам|субботам|воскресеньям)` +
  `|(?:elke|iedere)\\s+(?:week|${NL_DAY})|wekelijks` +
  `|jede[nrs]?\\s+(?:woche|${DE_DAY})|wochentlich|${DE_DAY}s${E}` +
  `|co\\s+(?:tydzien|${PL_DAY})|kazd[a-z]*\\s+(?:tydzien|tygodni|${PL_DAY})|cotygodniow`;
const AUTOMATIC = "automat|автоматич";

const SEND =
  "(?:is|nu|pri)?siu(?:sk|sti|stum|nciam)|pateik(?:ti|k|ite|tum)?" +
  E +
  "|send|submit|отправ(?:ь|л|ит)|присыла|посыла|пришли|подава|сдава|(?:ver)?(?:stuur|sturen)|verzend|indienen|dien\\s+(?:mijn|de|het)|schick|einreich|reiche?\\s|senden|sende|ubermittel|wysyla|wysla|wyslij|przesyla|przesla|przeslij|sklada";
/** Switching it off is the page's own control, not a new schedule. */
const STOP =
  "nustok|nebesiu|nesiu|sustabdyk|isjunk|atsauk|stop|don'?t|do\\s+not|cancel|pause|turn\\s+off|switch\\s+off|disable|перестан|не\\s+отправ|не\\s+присыла|останови|отмени|отключи|выключи|niet\\s+meer|annuleer|(?:schakel|zet)\\s.*\\s(?:uit|stop)|nicht\\s+mehr|hor\\s+auf|deaktivier|beende|przestan|nie\\s+wysyla|anuluj|wylacz|zatrzymaj";

const HOURS =
  `valand(?:as|u)${E}|tabel(?:i|y)|ziniarast|darbo\\s+(?:laiko\\s+)?ataskait|mano\\s+ataskait` +
  "|hours|time\\s?sheets?|work\\s+report|my\\s+report" +
  "|табел|(?:мои|рабочи[а-я]*)\\s+час|отчет[а-я]*\\s+(?:о\\s+(?:моеи\\s+)?работе|о\\s+час|по\\s+час|о\\s+рабоч)|мои\\s+отчет" +
  "|uren|werkuren|mijn\\s+rapport" +
  "|stunden|arbeitszeit|arbeitsstunden|meinen\\s+bericht" +
  `|godzin(?:y)?${E}(?!\\s*\\d)|ewidencj|kart[a-z]*\\s+(?:czasu\\s+)?pracy|raport[a-z]*\\s+(?:z\\s+)?(?:pracy|godzin)|moj\\s+raport`;

/** Not this: a reminder, a how-to question, or other people's hours. */
const NOT_THIS =
  `(?:primin|primen|remind|напомн|напомин|erinner|herinner|przypomn|darbuotoj|komandos|brigad|employee|worker|crew|staff|team(?!\\s*(?:lead|leit))|сотрудник|работник|бригад|mitarbeiter|personeel|medewerker|werknemer|ploeg|pracownik|zespol)`;
const HOW_TO = "\\s*(?:kaip|how|как|hoe|wie|jak)" + E;

const all = (repeat: string, send: string, hours: string, not: string) =>
  `^(?!${not === NOT_THIS ? HOW_TO : "\\s*hur" + E})(?!.*${W}${not})(?=.*${W}(?:${repeat}))(?=.*${W}(?:${send}))(?=.*${W}(?:${hours}))`;

/** The router's pattern sources (`p()` / `sv()`). */
export const HOURS_REPORT_SCHEDULE_SOURCE = all(
  `${DAILY}|${WEEKLY}|${MONTHLY}|${AUTOMATIC}`,
  `${SEND}|${STOP}`,
  HOURS,
  NOT_THIS,
);

const SV_DAY = "(?:mandag|tisdag|onsdag|torsdag|fredag|lordag|sondag)";
const SV_DAILY = "varje\\s+dag|dagligen";
const SV_MONTHLY = "varje\\s+manad|manadsvis";
const SV_STOP = "sluta|inte\\s+langre|avbryt|stang\\s+av|stoppa|pausa";
export const SV_HOURS_REPORT_SCHEDULE_SOURCE = all(
  `varje\\s+(?:dag|vecka|manad|${SV_DAY})|dagligen|veckovis|manadsvis|${SV_DAY}ar|automatisk`,
  `skicka|lamna\\s+in|${SV_STOP}`,
  "tids?rapport|timmar|arbetstid|min\\s+rapport",
  "(?:paminn|medarbetar|personal|anstalld)",
);

export type HoursReportDraft = {
  /** The sentence asks to switch the schedule off. */
  readonly stop: boolean;
  /** `null` = the sentence did not say; the card keeps its own value. */
  readonly frequency: "daily" | "weekly" | "monthly" | null;
  /** ISO weekday, 1 = Monday. */
  readonly weekday: number | null;
  /** HH:MM. */
  readonly localTime: string | null;
};

const said = (source: string) => new RegExp(`${W}(?:${source})`, "u");

function lastTimeOf(q: string): string | null {
  let found: string | null = null;
  const patterns = [
    /(?<![\d.:-])([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d.:-])\s*(am|pm)?/gu,
    /(?<![\d.:-])(\d{1,2})()\s*(am|pm|val|час|uhr|uur)(?![a-z])/gu,
    /(?:^|\s)(?:at|в|um|om|o|kl\.?|klockan|godzinie|godz\.?)\s+(\d{1,2})()()(?![\d.:-])/gu,
  ];
  for (const re of patterns) {
    for (const m of q.matchAll(re)) {
      let hour = Number(m[1]);
      if (m[3] === "pm" && hour < 12) hour += 12;
      if (m[3] === "am" && hour === 12) hour = 0;
      if (hour <= 23) found = `${String(hour).padStart(2, "0")}:${m[2] || "00"}`;
    }
    if (found) return found;
  }
  return null;
}

/** What the sentence says about the schedule. The last weekday and time said
 *  win, so a correction ("no, Monday") reads as the correction it is. */
export function readHoursReportSchedule(sentence: string): HoursReportDraft {
  const q = foldText(sentence ?? "");
  const swedish = looksSwedish(sentence ?? "");
  let weekday: number | null = null;
  for (const word of q.split(/[^\p{L}]+/u)) {
    const dow = word ? weekdayIndexOf(word, swedish) : null;
    if (dow !== null) weekday = dow + 1;
  }
  const frequency =
    weekday !== null
      ? "weekly"
      : said(DAILY).test(q) || (swedish && said(SV_DAILY).test(q))
        ? "daily"
        : said(MONTHLY).test(q) || (swedish && said(SV_MONTHLY).test(q))
          ? "monthly"
          : said(WEEKLY).test(q) || (swedish && said("varje\\s+vecka|veckovis").test(q))
            ? "weekly"
            : null;
  return {
    stop: said(STOP).test(q) || (swedish && said(SV_STOP).test(q)),
    frequency,
    weekday,
    localTime: lastTimeOf(q),
  };
}
