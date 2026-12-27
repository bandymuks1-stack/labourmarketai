import { gatedLanguage, type GatedLanguage } from "@/lib/structuring/sentence-language";
import { foldText } from "@/lib/structuring/normalize";
import type { ProjectStatus } from "@/lib/projects/project-lifecycle-model";

import { readCorrectionAsk } from "./correct-work-model";
import { projectNamedInSentence } from "./project-mention";

/**
 * THE CHAT'S CAPABILITY DOORS (owner order 2026-12-19: "The AI chat = a real
 * control interface that performs actions within the user's rights and
 * confirmations").
 *
 * Six everyday changes a person asked for in words used to end on a link to
 * the page that makes them. Each already exists ONCE, behind the canonical
 * capability layer or the ONE conversation dispatcher, with its own role
 * check and its own single-use confirmation. A door is the reviewed row that
 * lets the chat reach that existing path: it names the path, the space it
 * belongs to and the read that finds the object. Nothing here is a second
 * implementation — no store, no table, no executor, no write. The server half
 * (`capability-door-actions.ts`) only calls what a row names, and refuses any
 * capability that is not a read, a draft or a confirm.
 *
 * Every door ends on the chat's existing confirmation card; nothing changes
 * until the person presses its button, and the action's own token decides
 * whether the press still holds.
 *
 * Pure module: no IO, no clock — safe on client and server. Its patterns are
 * compiled lazily (the router imports this file, and importing the router must
 * stay cheap — `intent-router-lazy.test.ts`); that is also why the leave-day
 * reader is NOT imported here but by the server half.
 */

export type DoorId =
  | "absence.cancel"
  | "journal.correct"
  | "project.status_set"
  | "demand.close"
  | "demand.reopen"
  | "offer.withdraw";

/** Where the door may open: a person's own thing, an organization's, or both. */
export type DoorSpace = "any" | "person" | "organization";

export type DoorPath =
  /** A capability draft → confirm pair (the token is the capability's own). */
  | { readonly kind: "pair"; readonly draft: string; readonly confirm: string; readonly read: string | null }
  /** The ONE conversation dispatcher. `confirm` tier carries its token; a
   *  `reversible` action still waits for the card's press. */
  | {
      readonly kind: "dispatch";
      readonly actionId: "company.close-demand" | "company.reopen-demand" | "company.withdraw-team-offer";
      readonly tier: "reversible" | "confirm";
      readonly read: string;
    };

export interface DoorRow {
  readonly id: DoorId;
  readonly space: DoorSpace;
  readonly path: DoorPath;
}

/** THE REVIEWED ALLOWLIST. A door not listed here does not exist. */
export const CAPABILITY_DOORS: readonly DoorRow[] = [
  {
    id: "absence.cancel",
    space: "any",
    path: { kind: "pair", draft: "absence.cancel_draft", confirm: "absence.cancel_confirm", read: "absence.mine.list" },
  },
  {
    id: "journal.correct",
    // The person's OWN entry in any space: an employee acting as a person in
    // the employer's workspace corrects their own journal there too (the
    // capability itself admits only the caller's own live entry). The chat
    // keeps its own rule — acting AS the organization, it says the
    // correction is personal.
    space: "any",
    // The entry is found by the chat's own correction read
    // (`loadLatestOwnEntryForCorrection`), not by a listing capability.
    path: { kind: "pair", draft: "journal.correct_draft", confirm: "journal.correct_confirm", read: null },
  },
  {
    id: "project.status_set",
    space: "organization",
    path: { kind: "pair", draft: "project.status_set_draft", confirm: "project.status_set_confirm", read: "projects.list" },
  },
  {
    id: "demand.close",
    space: "organization",
    path: { kind: "dispatch", actionId: "company.close-demand", tier: "reversible", read: "demand.list" },
  },
  {
    id: "demand.reopen",
    space: "organization",
    path: { kind: "dispatch", actionId: "company.reopen-demand", tier: "reversible", read: "demand.list" },
  },
  {
    id: "offer.withdraw",
    space: "organization",
    path: { kind: "dispatch", actionId: "company.withdraw-team-offer", tier: "confirm", read: "organization_offers.sent_list" },
  },
];

export function doorRow(id: unknown): DoorRow | null {
  return CAPABILITY_DOORS.find((row) => row.id === id) ?? null;
}

/** A leave request the person can still cancel — the leave page's own rule
 *  (its cancel button shows for these two states). */
export function isCancellableAbsence(status: string | null | undefined): boolean {
  return status === "requested" || status === "approved";
}

/* ── what the card shows (facts only; the chat words them) ──────────────── */

export type DoorView =
  | {
      readonly door: "absence.cancel";
      readonly absenceType: string;
      readonly startDate: string;
      readonly endDate: string;
      readonly status: string;
    }
  | { readonly door: "journal.correct"; readonly fromDate: string; readonly toDate: string; readonly text: string }
  | {
      readonly door: "project.status_set";
      readonly title: string;
      readonly from: string;
      readonly to: ProjectStatus;
      readonly endsActiveAssignments: number | null;
    }
  | {
      readonly door: "demand.close" | "demand.reopen";
      readonly title: string;
      /** Its place and the day it was created — set only where two choices would read alike. */
      readonly when?: string;
    }
  | {
      readonly door: "offer.withdraw";
      readonly title: string;
      readonly status: string;
      /** The day it was offered — set only where two choices would read alike. */
      readonly when?: string;
    };

export type DoorRefusalCode =
  | "unknown_door"
  | "failed"
  | "stale_context"
  | "needs_organization"
  | "personal_only"
  | "not_allowed"
  | "needs_migration"
  | "over_plan_cap"
  /** Reopening a need past the plan's open-needs ceiling — the need forms'
   *  own two answers (a plan that can be upgraded, or an individual one). */
  | "need_limit_upgrade"
  | "need_limit_individual"
  | "nothing_eligible"
  | "not_found"
  | "invalid_transition"
  | "expired"
  | "locked"
  | "no_entry"
  /** More candidates than a row of chips: the person names the one meant. */
  | "name_it"
  /** The sentence named one, and none of those read carries that name. */
  | "not_named";

export interface DoorRefusal {
  readonly code: DoorRefusalCode;
  /** `locked` (a confirmed journal entry): which entry, in its own words. */
  readonly date?: string;
  readonly text?: string;
  /** `invalid_transition`: the project and the state it is in. */
  readonly title?: string;
  readonly from?: string;
}

export interface DoorPrepareRequest {
  readonly doorId: DoorId;
  readonly sentence: string;
  readonly locale: string;
  /** The workspace the chat DISPLAYED — compared, never trusted. */
  readonly expectedWorkspaceId: string | null | undefined;
  /** The person's calendar day (YYYY-MM-DD); bounded by the server. */
  readonly todayIso: string;
  /** The object the person picked from the door's own question. */
  readonly objectId?: string;
  /** The project state the person picked from the door's own question. */
  readonly toStatus?: ProjectStatus;
}

export type DoorPrepareResult =
  | {
      readonly kind: "card";
      readonly doorId: DoorId;
      readonly view: DoorView;
      /** What the confirm sends back: the action's own input and token. */
      readonly input: Readonly<Record<string, string>>;
      readonly token: string | null;
    }
  | {
      readonly kind: "choose";
      readonly doorId: DoorId;
      /** Each candidate as the card would show it; the chat words the chips. */
      readonly options: ReadonlyArray<{ readonly id: string; readonly view: DoorView }>;
    }
  | {
      readonly kind: "ask-status";
      readonly doorId: DoorId;
      readonly objectId: string;
      readonly title: string;
      readonly options: readonly ProjectStatus[];
    }
  | { readonly kind: "refused"; readonly doorId: DoorId | null; readonly refusal: DoorRefusal };

export interface DoorConfirmRequest {
  readonly doorId: DoorId;
  readonly input: Readonly<Record<string, string>>;
  readonly token: string | null;
  readonly locale: string;
  readonly expectedWorkspaceId: string | null | undefined;
}

export type DoorConfirmResult =
  | { readonly kind: "done"; readonly doorId: DoorId }
  | { readonly kind: "refused"; readonly doorId: DoorId | null; readonly refusal: DoorRefusal };

/**
 * A refusal code from the capability layer or the dispatcher, said as one of
 * the door's few answers. Unknown codes are a failure, never a success.
 *
 * An organization door opens only in an organization space, so an employer
 * context that does not resolve THERE (`no_company_context` from the demand
 * and project reads, `no_organization_context` from the offers read) is a
 * right the person does not hold in it, never "switch to the organization
 * you are already in". `no_company_context` also covers a read that failed;
 * the server half asks the employer resolver which one it was.
 */
export function doorRefusalOf(code: string | null | undefined): DoorRefusalCode {
  switch (code) {
    case "stale_context":
      return "stale_context";
    case "not_authorized":
    case "not_allowed":
    case "forbidden":
    case "role":
    case "precondition":
    case "no_company_context":
    case "no_organization_context":
      return "not_allowed";
    case "needs_migration":
      return "needs_migration";
    case "over_plan_cap":
      return "over_plan_cap";
    case "over_open_need_limit_upgrade":
      return "need_limit_upgrade";
    case "over_open_need_limit_individual":
      return "need_limit_individual";
    case "personal_workspace":
    case "no_organization":
    case "no_company":
      return "needs_organization";
    case "not_found":
      return "not_found";
    case "invalid_transition":
      return "invalid_transition";
    case "confirmation_rejected":
    case "confirmation_required":
    case "confirmation_invalid":
    case "stale_confirmation":
      return "expired";
    default:
      return "failed";
  }
}

/* ── the words that open a door ─────────────────────────────────────────── */

/**
 * Pattern sources over FOLDED text (lower case, no diacritics; `й` reads `и`).
 * No `\p{…}` classes (their compile cost is what `router-boundary-cost.test.ts`
 * removed) and no `\b` (ASCII-only, blind to Cyrillic): a word starts after
 * the start or a separator, and ends before one. `ß` is written both ways:
 * the router keeps it, `foldText` spells it `ss`.
 */
const W = "(?:^|[\\s,.;:!?\"'«»„“(])";
const E = "(?=$|[\\s,.;:!?\"'«»„“)])";
const L = "[a-zßа-яіїєґ]";
const GAP = `(?:${L}+\\s+){0,2}`;

/**
 * A DOOR OPENS ON A COMMAND — never on a negation, a question or a plan
 * (review 2026-12-20: "Do not withdraw our offer" proposed the withdrawal,
 * "How do I cancel my leave?" and "Should we pause the project?" opened write
 * cards, "Ich muss das Projekt bis Freitag abschließen" a completion). The
 * change's verb starts the sentence or a clause, after at most a request
 * opener ("please", "can you", "I want to", "prašau", "bitte", "jag vill"):
 * a negation, a question word, a modal or a subject before it leaves the
 * sentence with the route it had. A clause ending in a question mark is a
 * question, unless it is asked as a request ("can you …?").
 */
const START = "(?:^|[,.;:!?\"'«»„“(])\\s*";
/** A request asked as a question: "can you …?", "ar galite …?", "kannst du …?". */
const POLITE =
  "(?:(?:please\\s+)?(?:can|could|would|will)\\s+you|(?:ar\\s+|gal\\s+)?(?:galetumete|galetumei|galetum|galite|gali)" +
  "|(?:ты\\s+|вы\\s+)?(?:можешь|можете|мог\\s+бы|могли\\s+бы)|(?:ти\\s+|ви\\s+)?(?:можеш|могли\\s+б)" +
  "|(?:kannst|konnen|konntest|konnten)\\s+(?:du|sie)|(?:kun|kunt|kan|zou|zoudt)\\s+(?:je|jij|u)" +
  "|(?:czy\\s+)?(?:mozesz|mozecie|moglbys|moglabys|moze\\s+pan|moze\\s+pani|moga\\s+panstwo)|(?:kan|kunde|skulle)\\s+(?:du|ni))";
const PLEASE =
  "(?:please|pls|kindly|prasau|prasome|пожалуиста|будь\\s+ласка|bitte|alsjeblieft|alstublieft|graag|prosze|snalla|venligst)";
/** A wish said as the request itself: "I want to cancel my leave". */
const WISH =
  "(?:i\\s+(?:want|would\\s+like|wish)\\s+to|i'd\\s+like\\s+to|we\\s+(?:want|would\\s+like)\\s+to|we'd\\s+like\\s+to|let'?s" +
  "|noriu|noreciau|norime|noretume|хочу|хотим|хотел\\s+бы|хотела\\s+бы|прошу|даваи|даваите|хочемо|хотів\\s+би|хотіла\\s+б" +
  "|ich\\s+(?:mochte|will|wurde\\s+gerne?)|wir\\s+(?:mochten|wollen)|lass\\s+uns|ik\\s+(?:wil|zou\\s+graag)|(?:wij|we)\\s+willen|laten\\s+we" +
  "|chce|chcialbym|chcialabym|chcemy|jag\\s+(?:vill|skulle\\s+vilja)|vi\\s+vill|lat\\s+oss|(?:jeg|vi)\\s+(?:vil|onsker)(?:\\s+gerne)?(?:\\s+at)?|lad\\s+os)";
const NOT_ASKED = `(?:(?=${POLITE}\\s)|(?![^.!;]*\\?))`;
/** Where a command starts, with the openers a request may carry. */
const CMD = `${START}${NOT_ASKED}(?:(?:${POLITE}|${PLEASE}|${WISH})\\s+){0,2}`;
/** A final change ("complete the project") takes no wish: "I want to finish
 *  the project" is as often a plan of work as a status. */
const CMD_STRICT = `${START}${NOT_ASKED}(?:(?:${POLITE}|${PLEASE})\\s+){0,2}`;

/** Words of an obligation or a plan — "reikia", "muss", "trzeba", "ska". */
const MODAL =
  "(?:reikia|reiks|reiketu|turiu|turime|turim|galima|need|needs|must|should|have|has|нужно|надо|необходимо|следует|можно|треба|потрібно|можна|muss|mussen|sollte|sollten|soll|moet|moeten|moest|trzeba|musze|musimy|nalezy|mozna|ska|skal|maste|bor|behover)";
/** A verb said LAST ends its clause: "Projekt Alfa zakończyć do piątku" is a deadline. */
const LAST = `(?=\\s*(?:$|[,.;:!]|${PLEASE}${E}))`;
/** Between an object said first and its verb at the end: never a modal. */
const GAP_NM = `(?:(?!${MODAL}${E})${L}+\\s+){0,2}`;
/** An article or a possessive before an object said first ("das Projekt … pausieren"). */
const DET = `(?:the|this|our|my|mano|musu|savo|das|den|die|dem|dies${L}*|unser${L}*|mein${L}*|het|de|dit|deze|ons|onze|mijn|ten|ta|to|nasz${L}*|moj${L}*|наш${L}*|мо[июе]|эт${L}*|det|var|vart|vara|min|mitt|mina|denna|detta)`;
const DET_OPT = `(?:${DET}\\s+)?`;

/** A word that is not a stage or a task — "užbaik projekto etapą" is a stage. */
const STAGE = "(?:etap|stage|uzduot|task|задач|этап|aufgab|phase|taak|fase|zadani|uppgift|opgave|steg|trin|moment)";
/** "darbą", "work", "Arbeit" — "resume work on the project" is about the work. */
const WORK = "(?:darb|work|arbeit|работ|робот|werk|prac|arbet|arbejd|jobb)";
const NAME = `(?!${STAGE}${L}*)(?!${WORK}${L}{0,3}${E})(?!${MODAL}${E})${L}+`;
const NAMES = `(?:${NAME}\\s+){0,3}`;
/** …nor one said right after the project: "užbaik projekto Alpha etapą". */
const NOT_PART = `(?!\\s+(?:${L}+\\s+){0,2}${STAGE})`;

/*
 * absence.cancel — the SPEAKER'S OWN leave, and only that (review 2026-12-20:
 * "Atšauk Jono atostogas", "Отмени отпуск Ивана", "cancel the leave of Anna"
 * opened a card cancelling the speaker's own leave). Before the leave word
 * only the speaker's own words may stand (a possessive, an article, "request
 * for"); right after it only a day, a date or "please". Any other word may
 * name another person, so such a sentence keeps the requests route it had.
 */
const LEAVE = `(?:atostog|nebuvim|laisvadien|nedarbingum|отпуск|отгул|больничн|відпустк|лікарнян|urlaub|abwesenheit|verlof|vakantie|afwezigheid|urlop|nieobecnos)${L}*`;
/** The imperative and the infinitive only: "atšaukiau" / "отменил" is a report. */
const CANCEL =
  "(?:atsauk|atsaukite|atsaukti|anuliuok|anuliuokite|anuliuoti|отмени|отмените|отменить|отзови|отзовите|отозвать|скасуи|скасуите|скасувати|відклич|відкличте|відкликати" +
  "|storniere|stornieren|annulliere|annullieren|annuleer|annuleren|anuluj|anulujcie|anulowac|odwolaj|odwolajcie|odwolac|wycofaj|wycofajcie|wycofac)";
const EN_LEAVE = "(?:leave|holidays?|vacation|absence|time\\s+off|days?\\s+off|pto)";
const EN_LEAVE_KIND =
  "(?:annual|sick|unpaid|paid|parental|maternity|paternity|study|planned|upcoming|next|current|latest|last|pending|approved|requested|christmas|summer|winter|whole)";
const LEAVE_REQUEST = `(?:requests?|applications?|prasym${L}*|заявк${L}*|заявлени${L}*|запрос${L}*|запит${L}*|antrag${L}*|aanvraag|wniosek|wnios${L}*|ansokan|begaran)`;
const OWN = `(?:mano|savo|sias|tas|tuos|visas|my|the|this|that|these|those|all|мо(?:и|ю|е|его|их)|сво(?:и|ю|е|его|их)|эт(?:от|у|и|ои)|все|моі|міи|мого|моіх|своі|своіх|цю|ці|цеи|mein(?:e|en|em|er)?|den|die|das|dies(?:e|en|es)|alle|mijn|het|de|dit|deze|al|moj(?:a|e|ego|ich)?|swoj(?:a|e|ego|ich)?|ten|ta|te|wszystkie|min|mitt|mina|det|denna|detta|alla)`;
/** "request FOR leave", "заявку НА отпуск", "Antrag AUF Urlaub", "wniosek O urlop". */
const LINK = "(?:for|del|на|о|про|auf|voor|om|o)";
const OWN_GAP = `(?:(?:${OWN}|${LEAVE_REQUEST}|${LINK})\\s+){0,3}`;
/** A day said right after the leave word: a relative day, a preposition of
 *  time, a Lithuanian month (genitive), an English weekday or month. */
const DAY_WORD =
  `(?:on|in|from|next|this|today|tomorrow|starting|between|until|till|during|week|month|weekend` +
  "|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|june|july|august|september|october|november|december" +
  `|rytoj|poryt|siandien|sia|si|kita|kitos|kitai|nuo|iki|per|sausio|vasario|kovo|balandzio|geguzes|birzelio|liepos|rugpjucio|rugsejo|spalio|lapkricio|gruodzio|(?:pirm|antr|trec|ketvirt|penkt|sest|sekm)adien${L}*` +
  `|на|с|со|по|до|в|во|за|от|начиная|завтра|послезавтра|сегодня|следующ${L}*|з|із|від|післязавтра|сьогодні|наступн${L}*` +
  `|am|ab|vom|bis|im|morgen|ubermorgen|heute|nachste${L}*|diese${L}*|op|vanaf|tot|overmorgen|vandaag|volgende|deze` +
  `|w|we|od|do|jutro|pojutrze|dzis|dzisiaj|nastepn${L}*|przyszl${L}*|pa|fran|till|i|nasta|imorgon|idag|denna)`;
/** After the leave word: the end, a date, or a day — a word that can
 *  introduce a person ("for", "of", "von", "dla") only before a day. */
const AFTER_LEAVE = `(?=\\s*(?:$|[,.;:!?)"'»“]|(?:(?:for|of|fur|voor|dla|для|von|van|til)\\s+(?:the\\s+)?)?(?:\\d|(?:${DAY_WORD}|${PLEASE})${E})))`;
const LEAVE_SAID = `${LEAVE}(?:\\s+${LEAVE_REQUEST})?${AFTER_LEAVE}`;
/** Days between a leave word said first and its verb at the end. */
const DAYS_BETWEEN = `(?:(?:${DAY_WORD}|\\d[\\d.\\-–/]*)\\s+){0,3}`;
/** The same three for a Danish sentence, whose own words ("mine", "fra",
 *  "til", "næste") mean other things elsewhere. */
const DA_OWN_GAP = `(?:(?:${OWN}|mine|den|det|denne|ansogning${L}*|anmodning${L}*|om)\\s+){0,3}`;
const DA_DAY_WORD = `(?:${DAY_WORD}|fra|til|pa|n(?:ae|a)ste|imorgen|(?:man|tirs|ons|tors|fre|lor|son)dag|tak)`;
const DA_AFTER_LEAVE = `(?=\\s*(?:$|[,.;:!?)"'»“]|(?:for\\s+)?(?:\\d|${DA_DAY_WORD}${E})))`;
const DA_DAYS_BETWEEN = `(?:(?:${DA_DAY_WORD}|\\d[\\d.\\-–/]*)\\s+){0,3}`;

/* demand.close / demand.reopen */
const NEED = `(?:poreik${L}*|потребност${L}*|bedarf${L}*|behoefte${L}*|zapotrzebowani${L}*|potrzeb[ea])`;
const EN_NEED = "(?:needs?|demands?|hiring\\s+requests?|worker\\s+requests?)";
const CLOSE = "(?:uzdaryk|uzdarykite|uzdaryti|закрои|закроите|закрыть|закрии|закриите|закрити|schlie(?:ss|ß)e|schlie(?:ss|ß)en|sluit|sluiten|zamknij|zamknijcie|zamknac)";

/* offer.withdraw — always OUR offer: a received offer is the person's own inbox */
const WITHDRAW =
  "(?:atsauk|atsaukite|atsaukti|atsiimk|atsiimkite|atsiimti|отзови|отзовите|отозвать|отмени|отмените|отменить|відклич|відкличте|відкликати|скасуи|скасуите|скасувати" +
  "|wycofaj|wycofajcie|wycofac|anuluj|anulujcie|anulowac|odwolaj|odwolac|storniere|stornieren|widerrufe|widerrufen)";
const OUR = `(?:musu|komandos|brigados|ekipos|issiust${L}*|наш${L}*|командное|бригадное|отправленное|nasz${L}*|unser${L}*)`;
const OFFER = `(?:pasiulym${L}*|предложени${L}*|пропозиці${L}*|ofert${L}*|angebot${L}*)`;

/* project.status_set */
const PROJECT = `(?:projekt${L}*|project${L}*|проект${L}*)`;
const PAUSE =
  "(?:sustabdyk|sustabdykite|sustabdyti|pristabdyk|pristabdykite|pristabdyti|pause|suspend|приостанови|приостановите|приостановить|призупини|призупинити|pausiere|pausieren|unterbrich|unterbrechen|pauzeer|pauzeren|wstrzymaj|wstrzymajcie|wstrzymac|zawies|zawiescie|zawiesic)";
/** "Tęsk" is not here: "tęsk darbą projekte" continues the work, not the project. */
const RESUME =
  "(?:aktyvuok|aktyvuokite|aktyvuoti|resume|reactivate|activate|unpause|возобнови|возобновите|возобновить|активируи|активируите|активировать|віднови|відновити|активуи|aktiviere|aktivieren|reaktiviere|reaktivieren|hervat|hervatten|activeer|activeren|heractiveer|wznow|wznowcie|wznowic|aktywuj|aktywujcie|aktywowac)";
const COMPLETE =
  "(?:uzbaik|uzbaikite|uzdaryk|uzdarykite|заверши|завершите|закрои|закроите|завершити|закрии|zakoncz|zakonczcie|zamknij|zamknijcie)";

export interface DoorPattern {
  readonly door: DoorId;
  readonly source: string;
  /** Counted only in a sentence of this language — the router's `sv()` / `da()` rule. */
  readonly only?: GatedLanguage;
}

const pat = (door: DoorId, source: string): DoorPattern => ({ door, source });
const svPat = (door: DoorId, source: string): DoorPattern => ({ door, source, only: "sv" });
const daPat = (door: DoorId, source: string): DoorPattern => ({ door, source, only: "da" });

/** Router weight of one door pattern: a verb AND its object were both said. */
export const CAPABILITY_DOOR_WEIGHT = 12;

export const CAPABILITY_DOOR_PATTERNS: readonly DoorPattern[] = [
  // ── offer.withdraw ────────────────────────────────────────────────────
  pat("offer.withdraw", `${CMD}${WITHDRAW}\\s+${OUR}\\s+(?:${L}+\\s+)?${OFFER}${E}`),
  pat("offer.withdraw", `${CMD}(?:withdraw|retract|revoke|cancel|take\\s+back|pull)\\s+(?:our|the\\s+team|the\\s+crew|our\\s+team|our\\s+crew)\\s+(?:${L}+\\s+)?offers?${E}`),
  pat("offer.withdraw", `${CMD}(?:zieh|ziehe|ziehen|nimm|nehmen)\\s+(?:${L}+\\s+)?unser${L}*\\s+(?:${L}+\\s+)?angebot${L}*\\s+zuruck${E}`),
  pat("offer.withdraw", `${CMD}unser${L}*\\s+(?:${L}+\\s+)?angebot${L}*\\s+zuruck(?:ziehen|nehmen)${LAST}`),
  pat("offer.withdraw", `${CMD}trek\\s+(?:ons|onze)\\s+(?:${L}+\\s+)?(?:aanbod|aanbieding|offerte)${L}*\\s+in${E}`),
  pat("offer.withdraw", `${CMD}(?:ons|onze)\\s+(?:${L}+\\s+)?(?:aanbod|aanbieding|offerte)${L}*\\s+(?:intrekken|annuleren)${LAST}`),
  svPat("offer.withdraw", `${CMD}(?:dra|ta)\\s+tillbaka\\s+(?:vart|vara|teamets|lagets)\\s+(?:${L}+\\s+)?erbjudande${L}*${E}`),
  svPat("offer.withdraw", `${CMD}(?:aterkalla|aterta)\\s+(?:vart|vara|teamets|lagets)\\s+(?:${L}+\\s+)?erbjudande${L}*${E}`),
  daPat("offer.withdraw", `${CMD}tr(?:ae|a)kke?\\s+(?:vores|holdets|teamets|sjakkets)\\s+(?:${L}+\\s+)?tilbud${L}*\\s+tilbage${E}`),
  daPat("offer.withdraw", `${CMD}(?:tilbagekalde?|annullere?|fortryde?)\\s+(?:vores|holdets|teamets|sjakkets)\\s+(?:${L}+\\s+)?tilbud${L}*${E}`),

  // ── absence.cancel — the speaker's own leave only ─────────────────────
  pat("absence.cancel", `${CMD}${CANCEL}\\s+${OWN_GAP}${LEAVE_SAID}`),
  pat("absence.cancel", `${CMD}${OWN_GAP}${LEAVE}(?:\\s+${LEAVE_REQUEST})?\\s+${DAYS_BETWEEN}(?:atsauk|atsaukite|atsaukti|отменить|отозвать|скасувати|stornieren|absagen|zuruckziehen|annullieren|annuleren|intrekken|anulowac|odwolac|wycofac)${LAST}`),
  pat(
    "absence.cancel",
    `${CMD}(?:cancel|withdraw|revoke)\\s+(?:(?:my|the|this|that|these|those|all|all\\s+my)\\s+)?(?:(?:requests?|applications?)\\s+for\\s+(?:(?:my|the)\\s+)?)?(?:${EN_LEAVE_KIND}\\s+){0,2}${EN_LEAVE}(?:\\s+(?:requests?|applications?))?${AFTER_LEAVE}`,
  ),
  pat("absence.cancel", `${CMD}(?:sag|sage)\\s+${OWN_GAP}(?:urlaub|abwesenheit)${L}*\\s+${DAYS_BETWEEN}ab${E}`),
  pat("absence.cancel", `${CMD}(?:zieh|ziehe)\\s+${OWN_GAP}(?:urlaub|abwesenheit)${L}*\\s+${DAYS_BETWEEN}zuruck${E}`),
  pat("absence.cancel", `${CMD}trek\\s+${OWN_GAP}(?:verlof|vakantie)${L}*\\s+${DAYS_BETWEEN}in${E}`),
  svPat("absence.cancel", `${CMD}(?:avboka|avbryt|stall\\s+in|ta\\s+tillbaka|aterkalla)\\s+${OWN_GAP}(?:semester|ledighet|franvaro|ledig)${L}*${AFTER_LEAVE}`),
  daPat("absence.cancel", `${CMD}(?:aflyse?|annullere?|afbestille?|afmelde?|tilbagekalde?|slette?)\\s+${DA_OWN_GAP}(?:ferie|orlov|frav(?:ae|a)r|fridag)${L}*${DA_AFTER_LEAVE}`),
  daPat("absence.cancel", `${CMD}tr(?:ae|a)kke?\\s+${DA_OWN_GAP}(?:ferie|orlov|frav(?:ae|a)r|fridag)${L}*\\s+${DA_DAYS_BETWEEN}tilbage${E}`),

  // ── demand.reopen ─────────────────────────────────────────────────────
  pat("demand.reopen", `${CMD}re-?open\\s+(?:(?:the|my|our|this|that)\\s+)?(?:${L}+\\s+){0,2}${EN_NEED}${E}`),
  pat("demand.reopen", `${CMD}(?:vel|is\\s+naujo|pakartotinai)\\s+atidary(?:k|kite|ti)\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${CMD}atidary(?:k|kite|ti)\\s+${GAP}${NEED}\\s+(?:vel|is\\s+naujo|pakartotinai)${E}`),
  pat("demand.reopen", `${CMD}(?:снова|заново|повторно)\\s+открои(?:те)?\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${CMD}открои(?:те)?\\s+${GAP}${NEED}\\s+(?:снова|заново|повторно)${E}`),
  pat("demand.reopen", `${CMD}открои(?:те)?\\s+(?:снова|заново|повторно)\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${CMD}возобнови(?:те|ть)?\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${CMD}(?:offne|eroffne)\\s+${GAP}${NEED}\\s+${GAP}wieder${E}`),
  pat("demand.reopen", `${CMD}${DET_OPT}${NEED}\\s+${GAP_NM}(?:wieder\\s*(?:er)?offnen|wiedereroffnen)${LAST}`),
  pat("demand.reopen", `${CMD}heropen(?:en)?\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${CMD}${DET_OPT}${NEED}\\s+${GAP_NM}heropenen${LAST}`),
  pat("demand.reopen", `${CMD}(?:otworz|otworzcie)\\s+ponownie\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${CMD}ponownie\\s+(?:otworz|otworzcie|otworzyc)\\s+${GAP}${NEED}${E}`),
  svPat("demand.reopen", `${CMD}oppna\\s+${GAP}behov${L}*\\s+${GAP}igen${E}`),
  svPat("demand.reopen", `${CMD}ateroppna\\s+${GAP}behov${L}*${E}`),
  daPat("demand.reopen", `${CMD}(?:a|aa)bne?\\s+${GAP}behov${L}*\\s+${GAP}igen${E}`),
  daPat("demand.reopen", `${CMD}gen(?:a|aa)bne?\\s+${GAP}behov${L}*${E}`),

  // ── demand.close ──────────────────────────────────────────────────────
  pat("demand.close", `${CMD}close\\s+(?:(?:the|my|our|this|that)\\s+)(?:${L}+\\s+){0,2}${EN_NEED}${E}`),
  pat("demand.close", `${CMD}close\\s+${EN_NEED}${E}`),
  pat("demand.close", `${CMD}${CLOSE}\\s+${GAP}${NEED}${E}`),
  pat("demand.close", `${CMD}${DET_OPT}${NEED}\\s+${GAP_NM}(?:uzdaryti|закрыть|schlie(?:ss|ß)en|sluiten|zamknac)${LAST}`),
  svPat("demand.close", `${CMD}(?:stang|stanga)\\s+${GAP}behov${L}*${E}`),
  daPat("demand.close", `${CMD}luk(?:ke)?\\s+${GAP}behov${L}*${E}`),

  // ── project.status_set ────────────────────────────────────────────────
  pat("project.status_set", `${CMD}(?:${PAUSE}|${RESUME})\\s+${NAMES}${PROJECT}${E}${NOT_PART}`),
  pat("project.status_set", `${CMD_STRICT}${COMPLETE}\\s+${NAMES}${PROJECT}${E}${NOT_PART}`),
  pat("project.status_set", `${CMD}${DET_OPT}${PROJECT}\\s+${NAMES}(?:pausieren|unterbrechen|aktivieren|reaktivieren|pauzeren|hervatten|activeren|wstrzymac|zawiesic|wznowic|aktywowac)${LAST}`),
  pat("project.status_set", `${CMD_STRICT}${DET_OPT}${PROJECT}\\s+${NAMES}(?:abschlie(?:ss|ß)en|afronden|zakonczyc|zamknac)${LAST}`),
  pat("project.status_set", `${CMD_STRICT}(?:schlie(?:ss|ß)e|rond)\\s+${NAMES}${PROJECT}\\s+${NAMES}(?:ab|af)${E}`),
  pat("project.status_set", `${CMD}(?:setze|nimm)\\s+${NAMES}${PROJECT}\\s+${NAMES}(?:fort|wieder\\s+auf)${E}`),
  // English "finish the project" is also a plan ("I need to finish the
  // project by Friday"): completion is read only as a command.
  pat("project.status_set", `${CMD_STRICT}(?:complete|close|finish)\\s+(?:(?:the|our|this)\\s+)?${NAMES}project${E}${NOT_PART}`),
  pat("project.status_set", `${CMD}put\\s+(?:(?:the|our|this)\\s+)?${NAMES}project\\s+${NAMES}on\\s+hold${E}`),
  svPat("project.status_set", `${CMD}(?:pausa|aktivera|ateruppta)\\s+${NAMES}projekt${L}*${E}${NOT_PART}`),
  svPat("project.status_set", `${CMD_STRICT}(?:avsluta|stang)\\s+${NAMES}projekt${L}*${E}${NOT_PART}`),
  daPat("project.status_set", `${CMD}(?:genoptage?|genaktivere?|aktivere?)\\s+${NAMES}projekt${L}*${E}${NOT_PART}`),
  daPat("project.status_set", `${CMD}s(?:ae|a)tte?\\s+${NAMES}projekt${L}*\\s+${NAMES}(?:pa\\s+pause|i\\s+bero)${E}`),
  daPat("project.status_set", `${CMD_STRICT}(?:afslutte?|lukke?)\\s+${NAMES}projekt${L}*${E}${NOT_PART}`),
];

/**
 * The door ids in the order a sentence is read: the narrowest object first
 * ("withdraw our offer" also names no leave; "close the need" names no
 * project). Journal correction has no words of its own here — the
 * correct-work route already owns those sentences and hands its day branch
 * to the door.
 */
const READ_ORDER: readonly DoorId[] = ["offer.withdraw", "absence.cancel", "demand.reopen", "demand.close", "project.status_set"];

let compiled: ReadonlyArray<{ readonly door: DoorId; readonly re: RegExp; readonly only: GatedLanguage | undefined }> | null = null;
function doorRegexes() {
  compiled ??= CAPABILITY_DOOR_PATTERNS.map((p) => ({ door: p.door, re: new RegExp(p.source, "u"), only: p.only }));
  return compiled;
}

/** Which door the sentence opens, or null. Swedish and Danish words
 *  count only in a sentence of that language, exactly as in the router. */
export function readCapabilityDoor(text: string): DoorId | null {
  const q = foldText(text ?? "");
  if (!q.trim()) return null;
  const language = gatedLanguage(text);
  const hits = new Set<DoorId>();
  for (const { door, re, only } of doorRegexes()) {
    if (only && only !== language) continue;
    if (re.test(q)) hits.add(door);
  }
  return READ_ORDER.find((d) => hits.has(d)) ?? null;
}

/* ── facts a door reads from the sentence ───────────────────────────────── */

const STATUS_WORDS: ReadonlyArray<{ readonly to: ProjectStatus; readonly source: string; readonly only?: GatedLanguage }> = [
  { to: "paused", source: `${W}(?:${PAUSE}|put\\s+${NAMES}on\\s+hold)${E}` },
  { to: "live", source: `${W}(?:${RESUME}|setze|nimm|hervatten|aktivieren|reaktivieren|activeren|wznowic|aktywowac)${E}` },
  {
    to: "completed",
    source: `${W}(?:${COMPLETE}|complete|close|finish|schlie(?:ss|ß)e|rond|abschlie(?:ss|ß)en|afronden|zakonczyc|zamknac)${E}`,
  },
  { to: "paused", source: `${W}pausa${E}`, only: "sv" },
  { to: "live", source: `${W}(?:aktivera|ateruppta)${E}`, only: "sv" },
  { to: "completed", source: `${W}(?:avsluta|stang)${E}`, only: "sv" },
  { to: "paused", source: `${W}s(?:ae|a)tte?\\s+(?:${L}+\\s+){0,5}(?:pa\\s+pause|i\\s+bero)${E}`, only: "da" },
  { to: "live", source: `${W}(?:genoptage?|genaktivere?|aktivere?)${E}`, only: "da" },
  { to: "completed", source: `${W}(?:afslutte?|lukke?)${E}`, only: "da" },
];

let statusCompiled: ReadonlyArray<{ readonly to: ProjectStatus; readonly re: RegExp; readonly only: GatedLanguage | undefined }> | null = null;

/** The project state a sentence asks for, or null when it names none or
 *  several — the door then asks, with the states the project can reach. */
export function readProjectStatusAsked(text: string): ProjectStatus | null {
  statusCompiled ??= STATUS_WORDS.map((s) => ({ to: s.to, re: new RegExp(s.source, "u"), only: s.only }));
  const q = foldText(text ?? "");
  const language = gatedLanguage(text);
  const said = new Set<ProjectStatus>();
  for (const { to, re, only } of statusCompiled) {
    if (only && only !== language) continue;
    if (re.test(q)) said.add(to);
  }
  return said.size === 1 ? [...said][0]! : null;
}

export interface DoorFacts {
  /** project.status_set: the state asked for. */
  readonly toStatus?: ProjectStatus | null;
  /** journal.correct: the day the entry should move to. */
  readonly day?: "yesterday" | "day-before" | null;
}

/** What the sentence itself says for a door — never inferred beyond the
 *  words. Leave days are read by the server half (`readLeaveChangeDays`). */
export function readDoorFacts(door: DoorId, text: string): DoorFacts {
  if (door === "project.status_set") return { toStatus: readProjectStatusAsked(text) };
  if (door === "journal.correct") {
    const ask = readCorrectionAsk(text);
    return { day: ask.kind === "day" ? ask.day : null };
  }
  return {};
}

/**
 * The candidates the sentence names, when it names exactly one of them by
 * its words (the project-mention rule: every core word of the label said);
 * otherwise every candidate. `named` says the one left was NAMED — the only
 * way a door goes straight to the card when the sentence also names
 * something (`sentenceNamesAnObject`).
 */
export function narrowByName<T>(
  sentence: string,
  items: readonly T[],
  label: (item: T) => string | null,
): { readonly items: readonly T[]; readonly named: boolean } {
  if (items.length === 0) return { items, named: false };
  const rows = items.map((item, i) => ({ value: String(i), label: label(item) ?? "", item }));
  const hit = projectNamedInSentence(sentence, rows);
  return hit ? { items: [hit.item], named: true } : { items, named: false };
}

/** The words a door sentence carries beside an object's own name: its verbs
 *  and object words, articles and possessives, openers and days. */
const DOOR_WORDS =
  `(?:can|could|would|will|you|want|like|wish|i'd|we'd|let's|lets|withdraw|retract|revoke|cancel|take|back|pull|team|crew|re-?open|open|close|complete|finish|put|hold` +
  `|need|needs|demand|demands|hiring|worker|workers|request|requests|offer|offers|for|of|and|all|now|again|our|its|vel|naujo|pakartotinai|atidary(?:k|kite|ti)` +
  `|снова|заново|повторно|открои(?:те)?|возобнови${L}*|могли|хотел|хотела|будь|ласка|міг|хотів|хотіла` +
  `|sie|ich|wir|lass|uns|mochte|wurde|gerne?|mochten|wollen|zieh|ziehe|ziehen|nimm|nehmen|zuruck${L}*|sag|sage|offne|eroffne|wieder${L}*|setze|fort|auf|schlie(?:ss|ß)e|fur|von` +
  `|jij|wil|zou|graag|wij|willen|laten|trek|heropen${L}*|rond|aan|voor|van|aanbod|aanbieding|offerte${L}*|intrekken|annuleren` +
  `|czy|pan|pani|panstwo|chce|chcialbym|chcialabym|chcemy|otworz${L}*|ponownie|dla` +
  `|jag|vill|skulle|vilja|lat|oss|dra|tillbaka|aterkalla|aterta|oppna|igen|ateroppna|stang|stanga|pausa|avsluta|aktivera|ateruppta|behov${L}*|erbjudande${L}*|vart|vara|teamets|lagets)`;
let doorWordRe: RegExp | null = null;

/**
 * Whether the sentence names an object beyond the door's own words: "close
 * the need for electricians" names one, "close the need" does not. When it
 * does and no candidate carries that name, the person picks — the door
 * never quietly takes the only candidate left (review 2026-12-20: "close the
 * need for electricians" offered the one open need, "Plumbers").
 */
export function sentenceNamesAnObject(text: string): boolean {
  doorWordRe ??= new RegExp(
    `^(?:${CANCEL}|${WITHDRAW}|${CLOSE}|${PAUSE}|${RESUME}|${COMPLETE}|${NEED}|${EN_NEED}|${PROJECT}|${OUR}|${OFFER}|${DET}|${OWN}|${POLITE}|${PLEASE}|${WISH}|${DAY_WORD}|${DOOR_WORDS})$`,
    "u",
  );
  return foldText(text ?? "")
    .split(/[^a-zßа-яіїєґ0-9'-]+/u)
    .some((w) => w.length >= 3 && !/^\d/.test(w) && !doorWordRe!.test(w));
}
