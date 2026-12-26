import { gatedLanguage, type GatedLanguage } from "@/lib/structuring/sentence-language";
import { STATED_PAY_CAP, type StatedPay, type StatedPayUnit } from "@/lib/worker/stated-pay";
import { foldText } from "@/lib/structuring/normalize";

/**
 * A STATED PAY EXPECTATION (owner continuation command 2026-09-29 §5).
 *
 * "Mano atlyginimo lūkestis nuo 2500 iki 3500 eurų." was measured on
 * production as `unknown`, and the fallback answered it with a READ of the
 * current criteria — the person stated a fact and nothing offered to record
 * it. The fact already has ONE home: the work card's pay
 * (`lib/worker/stated-pay.ts`, written only through
 * `worker.save-work-card`). This module reads the
 * figures out of the sentence so that form opens PREFILLED; the write stays
 * behind the form's own review. Nothing here persists anything.
 *
 * A figure reads as MONTHLY EUR unless the sentence says it is paid per hour or
 * per day; the unit travels with it. A rate per week or year is asked about:
 * the card has no such unit. A reversed range or a figure
 * outside the card's bounds is not guessed at — the answer is `none`.
 *
 * Pure: no IO, no clock, no JSX.
 */

export type PayStatement =
  | { readonly kind: "pay"; readonly pay: StatedPay }
  /**
   * A figure stated in a currency the work card cannot hold ("30 000 kr",
   * "8000 zł"). The card holds euros, so a
   * krona or złoty amount is NEVER copied into it as if it were euros — that
   * would record a pay expectation ten times what the person said. Read,
   * named, and left for the person to state in euros.
   */
  | { readonly kind: "other-currency"; readonly currency: string }
  /** No usable figure (or a contradictory one) — ask. */
  | { readonly kind: "none" };

/** Under 100 is not a monthly wage; the upper bounds are the card's own. */
const LOWEST: Record<StatedPayUnit, number> = { hour: 1, day: 1, month: 100 };

// "3000", "3 000", "3.000", "3,000", "2500.50", "20,4".
const NUM = String.raw`(\d{1,3}(?:[ ., ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?!\d)`;

function toNumber(raw: string): number | null {
  const [, whole, part] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(raw) ?? [];
  const n = Number(`${(whole ?? "").replace(/[ ., ]/g, "")}.${part ?? "0"}`);
  return Number.isFinite(n) ? n : null;
}

// Anchored at the figure: "15 €/val.", "120 eur per day", "20 € в час".
const PER = String.raw`^[\s.,]*(?<per>\/|per|pr\.?|uz|an?|в|за|pro|je|na|za|am|die|im)?\s*`;
type Unit = StatedPayUnit | "week" | "year";
const TIME_WORDS: readonly (readonly [Unit, RegExp])[] = [
  // Beside the figure only: "20 eur, per mėnesį 3200 eur" says it of the next one.
  ["month", new RegExp(String.raw`^\s*(?<per>\/|per|a|в|за|pro|na|im|i)?\s*(?:menes|men\b|month|месяц|monat|maand|miesi)`)],
  ["hour", new RegExp(String.raw`${PER}(?:val\b|val\.|valand|hour|h\b|hr\b|час|stunde|std\b|uur|godz)`)],
  ["day", new RegExp(String.raw`${PER}(?:dien|day\b|день|tag\b(?!\s*\d)|dag\b|dzien\b)`)],
  ["day", /^\s*(?:taglich|dagelijks|daily|dziennie|ежедневно|kasdien)(?![a-zа-я])/],
  ["week", new RegExp(String.raw`${PER}(?:savait|week|недел|woche|tydz|tygod)`)],
  ["year", new RegExp(String.raw`${PER}(?:metus|metams|year|annum|год(?![а-я])|jahr|jaar|rok\b|rocznie|annually)`)],
];
// sv "200 kr i timmen", "1500 kr per dag", "per vecka" — a Swedish sentence
// only (`looksSwedish`): `timm` opens the Dutch "timmerman" and "dagen" is the
// Dutch plural "days" (review finding 6).
const SV_PER = String.raw`^[\s.,]*(?<per>\/|per|pr\.?|i)?\s*`;
const SV_TIME_WORDS: typeof TIME_WORDS = [
  ["hour", new RegExp(String.raw`${SV_PER}(?:timm|tim\b)`)],
  ["day", new RegExp(String.raw`${SV_PER}(?:dag\b|dagen\b)`)],
  ["week", new RegExp(String.raw`${SV_PER}veck`)],
  ["year", new RegExp(String.raw`${SV_PER}(?:ar\b|aret\b)`)],
];
// da "200 kr. i timen", "1500 kr. om dagen", "pr. uge" — a Danish sentence only.
const DA_PER = String.raw`^[\s.,]*(?<per>\/|per|pr\.?|i|om)?\s*`;
const DA_TIME_WORDS: typeof TIME_WORDS = [
  ["month", new RegExp(String.raw`^\s*(?<per>\/|per|pr\.?|om)?\s*maned`)],
  ["hour", new RegExp(String.raw`${DA_PER}(?:timen?\b|timer\b)`)],
  ["day", new RegExp(String.raw`${DA_PER}(?:dag\b|dagen\b)`)],
  ["week", new RegExp(String.raw`${DA_PER}(?:uge\b|ugen\b)`)],
  ["year", new RegExp(String.raw`${DA_PER}(?:ar\b|aret\b)`)],
];
const OWN_TIME_WORDS = { sv: SV_TIME_WORDS, da: DA_TIME_WORDS } as const;
// The unit said as the pay's own name: "valandinis 204–500 eur", "Stundenlohn".
// `daily` / `weekly` count only beside a pay noun ("I work daily" is no rate).
const PAY_NOUN = String.raw`(?:atlyg|alg|ikain|tarif|uzmok|rate|pay|wage|salary|став|оплат|зарпл|staw|wynagr|plac|gehalt|lohn|loon|salaris)`;
const UNIT_NAMES: readonly (readonly [Unit, RegExp])[] = [
  ["hour", /(?<!\p{L})(?:valandin|hourly|stundenl|stundensatz|stundlich|uurl|uurtarief|godzinow|почасов|часовая|часовой|часовую)/u],
  ["day", new RegExp(String.raw`(?<!\p{L})(?:(?:dienin|dienos|daily|дневн|dzienn|taglich|dagelijks)\p{L}*\s+${PAY_NOUN}|${PAY_NOUN}\p{L}*\s+(?:dienin|дневн|dzienn)|tageslohn|tagessatz|dagl(?:oon|on)|dagtarief|dniowk)`, "u")],
  ["week", new RegExp(String.raw`(?<!\p{L})(?:(?:savaitin|weekly|недельн|tygodniow)\p{L}*\s+${PAY_NOUN}|wochenlohn|weekloon|veckolon)`, "u")],
  ["year", new RegExp(String.raw`(?<!\p{L})(?:(?:metin|metu|annual|yearly|годов|roczn)\p{L}*\s+${PAY_NOUN}|${PAY_NOUN}\p{L}*\s+(?:metin|годов|roczn)|jahres(?:gehalt|lohn)|jaar(?:salaris|loon)|arslon)`, "u")],
];
const OWN_UNIT_NAMES: Readonly<Record<GatedLanguage, typeof UNIT_NAMES>> = {
  sv: [["hour", /(?<!\p{L})tim(?:lon|pris|penning)/u]],
  da: [
    ["hour", /(?<!\p{L})time(?:lon|pris|sats)/u],
    ["day", /(?<!\p{L})dags?(?:lon|pris|sats)/u],
    ["week", /(?<!\p{L})ugelon/u],
  ],
};

const CURRENCY_NEXT = /^\s*(€|eur\w*|евро|kr(?![\p{L}])\.?|kroner|kronor|dkk(?![\p{L}])|sek(?![\p{L}]))/u;

/** What the time word after a figure makes of it: a rate ("15 €/val.", "20 per
 *  hour") or a length of time ("8 valandos per dieną"), which is no pay at all. */
function timeAfter(after: string, language: GatedLanguage | null): { unit: Unit; rate: boolean } | null {
  const currency = CURRENCY_NEXT.test(after);
  const rest = after.replace(CURRENCY_NEXT, "");
  for (const [unit, re] of language ? [...TIME_WORDS, ...OWN_TIME_WORDS[language]] : TIME_WORDS) {
    const m = re.exec(rest);
    if (m) return { unit, rate: currency || m.groups?.per !== undefined };
  }
  return null;
}

// A named currency that is not the euro, right after a figure ("30 000 kr",
// "8000 zł", "3000 SEK") or right before it ("SEK 30000", "$3000"). Folded:
// `foldText` turns "ł" into "l", so "zł" arrives as "zl" and the written-out
// złoty ("złotych", "złoty", "złote") as "zlot…". Both are PLN, never a euro
// minimum (`zl(?=ot)` — the word form; `zl(?![\p{L}])` — the symbol).
const OTHER_CURRENCY_AFTER = /^\s*(kr(?![\p{L}])|kroner|kronor|sek(?![\p{L}])|nok(?![\p{L}])|dkk(?![\p{L}])|zl(?=ot)|zl(?![\p{L}])|pln(?![\p{L}])|usd(?![\p{L}])|gbp(?![\p{L}])|chf(?![\p{L}])|\$|£)/u;
const OTHER_CURRENCY_BEFORE = /(?:^|[^\p{L}])(sek|nok|dkk|pln|usd|gbp|chf|\$|£)\s*$/u;

// "į rankas", "netto", "gross": before or after taxes, when the person says it.
const NET = /(?<!\p{L})(?:i rankas|neto|netto|net|nettolohn|na reke|na ruke|на руки|efter skatt|efter skat|after tax)(?!\p{L})/u;
const GROSS = /(?<!\p{L})(?:ant popieriaus|bruto|brutto|gross|до вычета|до налогов|до податк\p{L}*|fore skatt|for skat|before tax)(?!\p{L})/u;

const euroBeside = (q: string, n: { at: number; end: number }) =>
  /^\s*(€|eur|евро)/.test(q.slice(n.end, n.end + 6)) || /(€|eur)\s*$/.test(q.slice(Math.max(0, n.at - 6), n.at));

// Whole words: "to" ends "netto", and "Gehalt netto 2500 Euro" is no ceiling.
const FROM_WORDS = String.raw`(?<![a-zа-я])(?:nuo|maziausiai|ne\s+maziau(?:\s+(?:kaip|nei))?|bent|from|at\s+least|minimum|min\.?|от|минимум|не\s+менее|ab|mindestens|vanaf|minimaal|od|co\s+najmniej|minimum)`;
const TO_WORDS = String.raw`(?<![a-zа-я])(?:iki|daugiausia|ne\s+daugiau(?:\s+(?:kaip|nei))?|up\s+to|to|max(?:imum)?\.?|до|максимум|не\s+более|bis|hochstens|tot|maximaal|do|maksymalnie)`;
// sv — a Swedish sentence only. Unanchored inside the shared list, `till`
// matched inside the English "still": "My salary expectation is still 3000
// euro" was a minimum and became a maximum (review finding 7).
// (`[a-z]`, not `\p{L}`: these sources are compiled without the `u` flag, and
// the sentence is already folded to base letters.)
const SV_FROM_WORDS = String.raw`(?:(?<![a-z])(?:fran|minst|lagst))`;
const SV_TO_WORDS = String.raw`(?:(?<![a-z])(?:upp\s+till|till|hogst|som\s+mest)(?![a-z]))`;
// da "fra 180", "mindst", "op til", "højst" — a Danish sentence only.
const DA_FROM_WORDS = String.raw`(?:(?<![a-z])(?:fra|mindst|minimum))`;
const DA_TO_WORDS = String.raw`(?:(?<![a-z])(?:op\s+til|til|hojst|maks(?:imalt)?\.?)(?![a-z]))`;
const OWN_FROM_WORDS = { sv: SV_FROM_WORDS, da: DA_FROM_WORDS } as const;
const OWN_TO_WORDS = { sv: SV_TO_WORDS, da: DA_TO_WORDS } as const;
const CUR = String.raw`\s*(?:€|eur\w*|евро)?\s*`;

// A day of the calendar is no pay: "20 EUR, from 1 January", "nuo sausio 15 d.",
// "ab 1. März", "2027-01-15". Month names folded, by their stems.
const MONTH = String.raw`(?:(?<![\p{L}])(?:january|february|march|april|june|july|august|september|october|november|december|sausi|vasari|kov|baland|geguz|birzel|liep|rugpj|rugsej|spal|lapkr|gruodz|январ|феврал|март|апрел|июн|июл|август|сентябр|октябр|ноябр|декабр|januar|februar|marz|juni|juli|oktober|dezember|maart|augustus|augusti|marts|styczn|lutego|marca|kwietni|czerwc|lipca|sierpni|wrzesni|pazdziernik|listopad|grudni)\p{L}*|(?<![\p{L}])(?:may|mai|mei|mars|maj[au]?|ма[йия]|jan|feb|aug|sept?|oct|okt|nov|dec|dez)(?!\p{L})\.?)`;
const NOT_MONEY = String.raw`(?![\d.,]*\d|\s\d{3}(?!\d)|\s*(?:€|eur|евро|\/|per\b|в\s*час))`;
const CALENDAR_DAYS = [
  String.raw`(?<!\d)(?:20\d\d[-.\/]\d{1,2}[-.\/]\d{1,2}|\d{1,2}[-.\/]\d{1,2}[-.\/]20\d\d)(?!\d)`,
  String.raw`(?<![\d.,])\d{1,2}(?:st|nd|rd|th|-?e|-?го)?\.?\s*(?:of\s+)?${MONTH}(?:\s+20\d\d(?!\d))?`,
  String.raw`${MONTH}\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)?${NOT_MONEY}(?:\s*d(?:\.|ien\p{L}*))?`,
].map((source) => new RegExp(source, "gu"));

/** Two figures said as one: "between 20 and 25", "15 arba 20". */
const JOIN = /^\s*(?:€|eur\p{L}*|евро)?\s*(?:and|ir|und|en|i|a|och|og|и|or|arba|oder|of|lub|или|eller)\s*$/u;

/** A bound said as money only: "from" and "iki" are said of days and places too. */
const MONEY_BOUND = /(?:at\s+least|minimum|min\.?|maziausiai|ne\s+(?:maziau|daugiau)(?:\s+(?:kaip|nei))?|bent|daugiausia|max(?:imum)?\.?|минимум|максимум|не\s+(?:менее|более)|mindestens|hochstens|minimaal|maximaal|co\s+najmniej|maksymalnie|minst|lagst|hogst|mindst|hojst)\s*$/u;

export function readPayStatement(text: string): PayStatement {
  const language = gatedLanguage(text);
  const fromWords = language ? `(?:${FROM_WORDS}|${OWN_FROM_WORDS[language]})` : FROM_WORDS;
  const toWords = language ? `(?:${TO_WORDS}|${OWN_TO_WORDS[language]})` : TO_WORDS;
  // "nuo 8 iki 17, valandinis 15 eur": hours of the day without a currency,
  // beside a figure that names its euros, are not the pay.
  const blank = (m: string) => " ".repeat(m.length);
  const said = CALENDAR_DAYS.reduce((t, re) => t.replace(re, blank), foldText(text ?? ""));
  const payBefore = new RegExp(String.raw`(?:${PAY_NOUN}|valandin|hourly|stundenl|uurl|godzinow|почасов)\p{L}*\s+(?:${fromWords}\s+)?$`, "u");
  const clock = new RegExp(String.raw`(?<![\d.,])(\d{1,2})(?:[:.]\d{2})?\s*(?:-|–|—|${toWords})\s*(\d{1,2})(?:[:.]\d{2})?(?![\d.,]*\d|\s*(?:€|eur|евро|\/))`, "g");
  let q = said.replace(clock, (m, a, b, at) =>
    !payBefore.test(said.slice(0, at)) && Number(a) <= 24 && Number(b) <= 24 && /\d\s*(?:€|eur|евро)/.test(said.slice(0, at) + " " + said.slice(at + m.length)) ? blank(m) : m,
  );
  const read = [...q.matchAll(new RegExp(NUM, "g"))].flatMap((m) => {
    const value = toNumber(m[1]!);
    const at = m.index ?? 0;
    const end = at + m[0].length;
    return value === null ? [] : [{ value, at, end, time: timeAfter(q.slice(end, end + 20), language) }];
  });
  const named = (language ? [...UNIT_NAMES, ...OWN_UNIT_NAMES[language]] : UNIT_NAMES).find(([, re]) => re.test(q))?.[0];
  const rate = read.find((n) => n.time?.rate)?.time?.unit ?? named;
  if (rate === "week" || rate === "year") return { kind: "none" };
  // Beside a length of work ("2026-07-20 dirbau 6 val") only a figure with its
  // currency is pay; any other number there is a date, a distance, a quantity.
  const timed = (!rate || rate === "month") && read.some((n) => n.time !== null && !n.time.rate);
  const unit: StatedPayUnit = rate ?? "month";
  const nums = read.filter((n) => (n.time === null ? !timed || euroBeside(q, n) : n.time.rate));
  // Beside a figure with its euros, a bare number after "from" or "to" is said
  // of something else ("20 eur per hour, from 1 or 2 weeks' notice"), and so is
  // a year beside a monthly pay ("3000 euro from 2027"). Any other second
  // number stays, and the chat asks which one is the pay.
  const priced = nums.some((n) => euroBeside(q, n));
  const bounded = new RegExp(String.raw`(?:${fromWords}|${toWords})\s*$`);
  const joined = (a: { end: number }, b: { at: number }) => JOIN.test(q.slice(a.end, b.at)) || new RegExp(String.raw`^${CUR}(?:-|–|—|${toWords})\s*$`).test(q.slice(a.end, b.at));
  const money = nums.filter((n, i) => {
    const before = q.slice(0, n.at);
    const other = unit === "month" ? /^20[2-4]\d$/.test(q.slice(n.at, n.end)) : bounded.test(before);
    return (
      !priced || !other || euroBeside(q, n) || n.time?.rate || MONEY_BOUND.test(before) || payBefore.test(before) ||
      (i > 0 && joined(nums[i - 1]!, n)) || (i + 1 < nums.length && joined(n, nums[i + 1]!))
    );
  });
  for (const n of read) if (!money.includes(n)) q = q.slice(0, n.at) + blank(q.slice(n.at, n.end)) + q.slice(n.end);
  const figures = money.filter((n) => n.value >= LOWEST[unit]);
  if (figures.length === 0) return { kind: "none" };

  // Not euros → never a euro figure (see `other-currency`).
  for (const n of figures) {
    const after = OTHER_CURRENCY_AFTER.exec(q.slice(n.end, n.end + 8));
    const before = OTHER_CURRENCY_BEFORE.exec(q.slice(Math.max(0, n.at - 6), n.at));
    const currency = after?.[1] ?? before?.[1];
    if (currency) return { kind: "other-currency", currency };
  }

  // A month is whole euros; a rate keeps its cents.
  const figure = (raw: string): number | null => {
    const n = toNumber(raw);
    return n !== null && unit === "month" ? Math.floor(n) : n;
  };
  const ok = (v: number) => v >= LOWEST[unit] && v <= STATED_PAY_CAP[unit];
  const net = NET.test(q);
  const gross = GROSS.test(q);
  const basis = net !== gross ? { basis: net ? ("net" as const) : ("gross" as const) } : {};
  const pay = (min: number | null, max: number | null): PayStatement => ({ kind: "pay", pay: { unit, min, max, ...basis } });

  const range =
    new RegExp(String.raw`(?:${fromWords}\s+)?${CUR}${NUM}${CUR}(?:-|–|—|${toWords})${CUR}${NUM}`).exec(q);
  if (range) {
    const min = figure(range[1]!);
    const max = figure(range[2]!);
    if (min !== null && max !== null && ok(min) && ok(max)) {
      return min <= max ? pay(min, max) : { kind: "none" };
    }
  }
  // sv "mellan 3000 och 3500 euro", da "mellem 3000 og 3500 euro" — the "and"
  // joins a range only after its "between".
  const [mid, and] = language === "da" ? ["mellem", "og"] : ["mellan", "och"];
  const between = language ? new RegExp(String.raw`${mid}${CUR}${NUM}${CUR}${and}${CUR}${NUM}`).exec(q) : null;
  if (between) {
    const min = figure(between[1]!);
    const max = figure(between[2]!);
    if (min !== null && max !== null && ok(min) && ok(max) && min <= max) return pay(min, max);
  }
  const from = new RegExp(String.raw`${fromWords}${CUR}${NUM}`).exec(q);
  if (from) {
    const min = figure(from[1]!);
    if (min !== null && ok(min)) return pay(min, null);
  }
  // English "set my pay to 20 euro" and Polish "to 20 euro" name the pay, not its ceiling.
  const to = new RegExp(String.raw`(?!to\s)${toWords}${CUR}${NUM}`).exec(q);
  if (to) {
    const max = figure(to[1]!);
    if (max !== null && ok(max)) return pay(null, max);
  }
  // One bare figure in a pay sentence is what the person expects at least.
  if (figures.length === 1 && ok(figures[0]!.value)) return pay(figure(q.slice(figures[0]!.at, figures[0]!.end)), null);
  return { kind: "none" };
}

/** The work-card form's initial state (string fields) for a read statement. */
export function payPrefill(p: PayStatement): Record<string, string> {
  if (p.kind !== "pay") return {};
  return {
    payUnit: p.pay.unit,
    ...(p.pay.min === null ? {} : { salaryMin: String(p.pay.min) }),
    ...(p.pay.max === null ? {} : { salaryMax: String(p.pay.max) }),
    ...(p.pay.basis ? { payBasis: p.pay.basis } : {}),
  };
}
