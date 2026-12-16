/**
 * A NEED WRITTEN IN DANISH, NORWEGIAN, LATVIAN, ESTONIAN OR UKRAINIAN (pure).
 *
 * The need reader (`structure-need.ts`) knows the other seven languages. "Vi
 * søger 5 svejsere i København" arrived at the need form with nothing filled
 * in: no occupation, no country, no headcount. Every value that reader returns
 * is from a closed set and none of the person's text, so for these five the
 * words that carry a value are read as the English words its rules already
 * know — one vocabulary, not a twin of every pattern. The person's sentence
 * itself is stored and shown exactly as written.
 *
 * Only a text that IS in one of the five is touched: it asks for people with a
 * verb of theirs, or carries a letter no other served language has (ø æ, ā ē ī
 * ķ ļ ņ ģ, і ї є ґ). A MISS IS SAFE — it is read as before; another
 * language's sentence must never be changed.
 */
const FIVE_LANGUAGE_EVIDENCE =
  /[øæāēīķļņģіїєґ]|(?<!\p{L})(?:har brug for|jeg trenger|vi trenger|trenger \d|vajag|vajadz\p{L}*|meklējam|vajame|vajan|otsin|otsime|потрібн\p{L}*|шукаємо)(?!\p{L})/iu;

/** Word start … any inflected ending. */
const stem = (source: string) => new RegExp(`(?<!\\p{L})(?:${source})\\p{L}*`, "giu");
/** The whole word only. */
const word = (source: string) => new RegExp(`(?<!\\p{L})(?:${source})(?!\\p{L})`, "giu");

const WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  // ── occupations (compounds before their parts) ──────────────────────────
  [stem("stillads(?:montør|arbejder)|stillas(?:montør|bygger|arbeider)|sastatņu montētāj|tellingute paigaldaja|tellingupaigaldaja|монтажник\\p{L}* риштуван"), "scaffolders"],
  [stem("betonarbejder|betongarbeider|betonētāj|betoneerija|бетоняр"), "concreters"],
  [stem("pudser|murpusser|apmetēj|krohvija|штукатур"), "plasterers"],
  [stem("jernbinder|armētāj|armeerija|арматурник"), "steel fixers"],
  [stem("isolatør|izolētāj|isoleerija|ізолювальник"), "insulators"],
  [stem("svejse|sveise|metinātāj|keevitaja|зварювальник|зварник"), "welders"],
  [stem("elektriker|elektriķ|elektrik|електрик"), "electricians"],
  [stem("vvs[- ]?montør|rørlegger|blikkenslager|santehniķ|torulukksepp|torulukkse|сантехнік"), "plumbers"],
  [stem("tømrer|snedker|snekker|galdniek|namdar|puusepp|tisler|тесляр|столяр"), "carpenters"],
  [stem("murer|mūrniek|müürsepp|müürsep|муляр"), "bricklayers"],
  [stem("maler(?:e|en|ne)?(?!\\p{L})|krāsotāj|maalri|maaler|маляр"), "painters"],
  [stem("flise(?:lægger|legger|murer)|flīzētāj|plaatija|плиточник"), "tilers"],
  [stem("tagdækker|taktekker|taklegger|jumiķ|katusepanija|покрівельник"), "roofers"],
  [stem("kranfører|krankører|krāna operator|celtņa operator|kraanajuht|кранівник"), "crane operators"],
  [stem("gravemaskin|ekskavator|екскаватор"), "excavator operators"],
  [stem("gaffeltruck|truckfører|autoiekrāvēj|iekrāvēja vadītāj|tõstukijuht|навантажувач"), "forklift operators"],
  [stem("lastbilchauffør|lastebilsjåfør|kravas (?:auto|automašīnas|mašīnas) (?:vadītāj|šofer)|veoautojuht|veokijuht|водії?(?:я|їв|й)? вантажів"), "truck drivers"],
  [stem("kurer|kuller|кур['’ʼ]?єр"), "couriers"],
  [stem("ordreplukker|plukkmedarbeider|pasūtījumu komplektētāj|tellimuste komplekteerija|комплектувальник"), "order pickers"],
  [stem("pakkemedarbejder|pakkeriarbejder|iepakotāj|pakotāj|pakkija|пакувальник"), "packers"],
  [stem("lagermedarbejder|lagerarbejder|lagermedarbeider|lagerarbeider|lagermand|noliktavas (?:darbiniek|strādniek)|laotööta|laotööli|(?:працівник|робітник)\\p{L}* склад"), "warehouse workers"],
  [stem("samler|montāžas darbiniek|koostaja|складальник"), "assemblers"],
  [stem("maskinoperatør|cnc[- ]?operat|iekārtu operator|seadme ?operaator|оператор\\p{L}* (?:верстат|чпк)"), "machine operators"],
  [stem("produktionsmedarbejder|produksjonsmedarbeider|fabriksarbejder|fabrikkarbeider|ražošanas (?:darbiniek|strādniek)|tootmistööta|tootmistööli|(?:працівник|робітник)\\p{L}* виробництв"), "production workers"],
  [stem("køkkenhjælp|kjøkkenhjelp|køkkenmedhjælper|kjøkkenassistent|virtuves palīg|köögiabili|помічник\\p{L}* кухар"), "kitchen helpers"],
  [stem("opvasker|oppvasker|trauku mazgātāj|nõudepesija|посудомийник|мийник\\p{L}* посуд"), "dishwashers"],
  [stem("kokk|pavār|кухар"), "cooks"],
  [word("kokke?|kokken|kokkene"), "cooks"],
  [stem("tjener|servitør|kelner|viesmīļ|viesmīl|oficiant|ettekandja|teenindaja|офіціант"), "waiters"],
  [stem("stuepige|stuepike|istabene|toateenija|покоївк"), "housekeepers"],
  [stem("social- og sundheds|sosu|helsefagarbeider|pleiemedarbeider|aprūpētāj|hooldustööta|hooldaja|доглядальниц"), "caregivers"],
  [stem("rengøringsassistent|rengøringsmedarbejder|rengører|renholder|renholdsarbeider|apkopēj|koristaja|прибиральни"), "cleaners"],
  [stem("drivhus|gartneri|siltumnīc|kasvuhoone|теплич"), "greenhouse workers"],
  [stem("landbrugsmedhjælper|gårdsarbeider|lauksaimniecības|põllutööli|тваринник"), "farm workers"],
  [stem("palīgstrādniek|abitööli|hjælpearbejder|hjelpearbeider|підсобник|різнороб"), "general workers"],
  [stem("chauffør|sjåfør|šofer|autojuht|водії|водій|водія"), "drivers"],

  // ── people ──────────────────────────────────────────────────────────────
  [stem("medarbejder|medarbeider|arbejder|arbeider|arbeidstaker|håndværker|håndverker|darbiniek|strādniek|cilvēk|tööta|tööli|inimes|працівник|робітник|люд(?:ей|и|ям)|осіб"), "workers"],
  [word("folk|personer|mand"), "workers"],

  // ── the request ─────────────────────────────────────────────────────────
  [word("har brug for|mangler|søger|søker|trenger|leder efter|ser etter|leter etter|vajag|vajadzīg(?:i|s|a|as)|meklēja?m?|meklēju|vajame|vajan|vaja|otsin|otsime|потрібн(?:і|о|ий|а)|шукаємо|шукаю"), "need"],

  // ── when ────────────────────────────────────────────────────────────────
  [word("hurtigst muligt|snarest(?: muligt?)?|så snart som mulig|raskest mulig|omgående|straks|umiddelbart|haster|steidzam[ias]|steidzami|nekavējoties|pēc iespējas ātrāk|kiiresti|kohe|esimesel võimalusel|терміново|негайно|якнайшвидше"), "urgently"],
  [word("denne uge|denne uken?|næste uge|neste uke|šonedēļ|nākamnedēļ|sel nädalal|järgmisel nädalal|(?:на )?цього тижня|на цьому тижні|наступного тижня"), "this week"],
  [word("næste måned|neste måned|nākammēnes|järgmisel kuul|наступного місяця"), "next month"],
  [stem("fleksib|elastīg|paindlik|гнучк"), "flexible"],

  // ── units: "5 års erfaring" is not five people; read after "neste uke" ──
  [word("års?|året|gad(?:us?|iem|i)|aasta(?:t|ne|se)?|рок(?:и|ів|у)|рік"), "years"],
  [stem("måned|mēneš|kuu(?:d|ks|line)(?!\\p{L})|місяц"), "months"],
  [word("uger?|ukers?|uke|nedēļ(?:as|u|ām)|nädala(?:t|ks)?|тиж(?:ні|нів|день)"), "weeks"],
  [word("dage?|dagers?|dien(?:as|u|ām)|päeva(?:ks)?|дн(?:і|ів)|день"), "days"],
  [word("timer?|timen|stund(?:as|u|ām)|tundi|годин[иу]?"), "hours"],
  [word("kr|kroner|eiro|eurot?|євро|грн|гривень"), "eur"],

  // ── housing ─────────────────────────────────────────────────────────────
  [word("(?:uden|uten|ingen|ikke)\\s+(?:bolig|overnatting|indkvartering|innkvartering|losji)|bez\\s+(?:dzīvokļa|dzīvesvietas|izmitināšanas)|ilma\\s+(?:majutuseta|majutus)|без\\s+(?:житла|проживання)"), "no accommodation"],
  [word("(?:betalt|betalet)\\s+(?:bolig|overnatting)|maksas\\s+(?:dzīvesvieta|dzīvoklis)|tasuline\\s+majutus|платне\\s+житло"), "paid accommodation"],
  [word("bolig|overnatting|indkvartering|innkvartering|losji|dzīvesviet[aus]|dzīvoklis|izmitināšan[au]|majutus(?:ega|t)?|житлом?|проживання"), "accommodation"],

  // ── where: country names the shared table does not read in these languages
  [word("німеччин\\p{L}*|vācij\\p{L}*|saksamaa\\p{L}*|saksas(?:se)?"), "germany"],
  [word("польщ\\p{L}*|polij\\p{L}*|poolas(?:se)?"), "poland"],
  [word("данії|данію|данія|taanis(?:se)?"), "denmark"],
  [word("швеці\\p{L}*|zviedrij\\p{L}*|rootsis(?:se)?"), "sweden"],
  [word("норвегі\\p{L}*|norras(?:se)?|noreg"), "norway"],
  [word("фінлянді\\p{L}*|somij\\p{L}*|soomes(?:se)?"), "finland"],
  [word("нідерланд\\p{L}*|голланді\\p{L}*|nederlandene|hollandis(?:se)?|madalmaades(?:se)?"), "netherlands"],
  [word("бельгі\\p{L}*|belgias(?:se)?"), "belgium"],
  [word("франці\\p{L}*|francij\\p{L}*|frankrig|prantsusmaa\\p{L}*"), "france"],
  [word("іспані\\p{L}*|spānij\\p{L}*|spania|hispaanias(?:se)?"), "spain"],
  [word("австрі\\p{L}*|østrig|østerrike"), "austria"],
  [word("швейцарі\\p{L}*|šveic\\p{L}*|sveits|šveitsis(?:se)?"), "switzerland"],
  [word("литв\\p{L}*|leedus(?:se)?"), "lithuania"],
  [word("латві\\p{L}*|lätis(?:se)?"), "latvia"],
  [word("естоні\\p{L}*|igaunij\\p{L}*|eestis(?:se)?|tartus(?:se)?"), "estonia"],
  // … and cities.
  [word("københavn|kopenhaagenis(?:se)?|копенгаген\\p{L}*"), "copenhagen"],
  [word("варшав\\p{L}*|varšav\\p{L}*|varssavis(?:se)?"), "warsaw"],
  [word("берлін\\p{L}*|berliinis?(?:se)?"), "berlin"],
  [word("гамбур[гз]\\p{L}*"), "hamburg"],
  [word("вільнюс\\p{L}*|viļņ\\p{L}*"), "vilnius"],
  [word("каунас\\p{L}*"), "kaunas"],
  [word("ри[гз][аиіу]|rīg\\p{L}*|riias|riiga"), "riga"],
  [word("таллін\\p{L}*"), "tallinn"],
  [word("стокгольм\\p{L}*"), "stockholm"],
];

/** The need in words the shared rules know; the same text back when it is not
 *  written in one of the five languages. */
export function inKnownNeedWords(text: string): string {
  return WORDS.reduce((out, [re, known]) => out.replace(re, known), text);
}

export function isFiveLanguageNeed(text: string): boolean {
  return FIVE_LANGUAGE_EVIDENCE.test(text);
}
