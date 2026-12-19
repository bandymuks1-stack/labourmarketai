import { looksSwedish } from "@/lib/structuring/looks-swedish";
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
    space: "person",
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
  | { readonly door: "demand.close" | "demand.reopen"; readonly title: string }
  | {
      readonly door: "offer.withdraw";
      readonly title: string;
      readonly status: string;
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
  | "nothing_eligible"
  | "not_found"
  | "invalid_transition"
  | "expired"
  | "locked"
  | "no_entry"
  /** More candidates than a row of chips: the person names the one meant. */
  | "name_it";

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
      return "not_allowed";
    case "needs_migration":
      return "needs_migration";
    case "over_plan_cap":
      return "over_plan_cap";
    case "personal_workspace":
    case "no_organization":
    case "no_company_context":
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
/** A word that is not a stage or a task — "užbaik projekto etapą" is a stage. */
const STAGE = "(?:etap|stage|uzduot|task|задач|этап|aufgab|phase|taak|fase|zadani|uppgift|steg|moment)";
const NAME = `(?!${STAGE}${L}*)${L}+`;
const NAMES = `(?:${NAME}\\s+){0,3}`;
/** …nor one said right after the project: "užbaik projekto Alpha etapą". */
const NOT_PART = `(?!\\s+(?:${L}+\\s+){0,2}${STAGE})`;

/* absence.cancel */
const LEAVE = `(?:atostog|nebuvim|laisvadien|nedarbingum|отпуск|отгул|больничн|відпустк|лікарнян|urlaub|abwesenheit|verlof|vakantie|afwezigheid|urlop|nieobecnos)${L}*`;
const CANCEL = `(?:atsauk|anuliuo|отмен|отозв|отзов|скас|відклик|storn|annulier|zuruckzieh|annuleer|intrek|anul|odwol|wycof)${L}*`;
const EN_LEAVE = "(?:leave|holidays?|vacation|absence|time\\s+off|days?\\s+off|pto)";

/* demand.close / demand.reopen */
const NEED = `(?:poreik${L}*|потребност${L}*|bedarf${L}*|behoefte${L}*|zapotrzebowani${L}*|potrzeb[ea])`;
const EN_NEED = "(?:needs?|demands?|hiring\\s+requests?|worker\\s+requests?)";
const CLOSE = "(?:uzdaryk|uzdarykite|uzdaryti|закрои|закроите|закрыть|закрии|закриите|закрити|schlie(?:ss|ß)e|schlie(?:ss|ß)en|sluit|sluiten|zamknij|zamknijcie|zamknac)";

/* offer.withdraw — always OUR offer: a received offer is the person's own inbox */
const WITHDRAW = `(?:atsauk|atsiimk|отзови|отзовите|отозвать|отмени|отмените|отменить|відклич|відкликати|скасуи|wycof|anul|odwol|storniere|widerrufe)${L}*`;
const OUR = `(?:musu|komandos|brigados|ekipos|issiust${L}*|наш${L}*|командное|бригадное|отправленное|nasz${L}*|unser${L}*)`;
const OFFER = `(?:pasiulym${L}*|предложени${L}*|пропозиці${L}*|ofert${L}*|angebot${L}*)`;

/* project.status_set */
const PROJECT = `(?:projekt${L}*|project${L}*|проект${L}*)`;
const PAUSE =
  "(?:sustabdyk|sustabdykite|sustabdyti|pristabdyk|pristabdykite|pristabdyti|pause|suspend|приостанови|приостановите|приостановить|призупини|призупинити|pausiere|pausieren|unterbrich|unterbrechen|pauzeer|pauzeren|wstrzymaj|wstrzymajcie|wstrzymac|zawies|zawiescie|zawiesic)";
const RESUME =
  "(?:aktyvuok|aktyvuokite|aktyvuoti|tesk|teskite|resume|reactivate|activate|unpause|возобнови|возобновите|возобновить|активируи|активируите|активировать|віднови|відновити|активуи|aktiviere|aktivieren|reaktiviere|reaktivieren|hervat|hervatten|activeer|activeren|heractiveer|wznow|wznowcie|wznowic|aktywuj|aktywujcie|aktywowac)";
const COMPLETE =
  "(?:uzbaik|uzbaikite|uzdaryk|uzdarykite|заверши|завершите|закрои|закроите|завершити|закрии|zakoncz|zakonczcie|zamknij|zamknijcie)";

export interface DoorPattern {
  readonly door: DoorId;
  readonly source: string;
  /** Counted only in a Swedish sentence — the router's `sv()` rule. */
  readonly sv?: true;
}

const pat = (door: DoorId, source: string): DoorPattern => ({ door, source });
const svPat = (door: DoorId, source: string): DoorPattern => ({ door, source, sv: true });

/** Router weight of one door pattern: a verb AND its object were both said. */
export const CAPABILITY_DOOR_WEIGHT = 12;

export const CAPABILITY_DOOR_PATTERNS: readonly DoorPattern[] = [
  // ── offer.withdraw ────────────────────────────────────────────────────
  pat("offer.withdraw", `${W}${WITHDRAW}\\s+${OUR}\\s+(?:${L}+\\s+)?${OFFER}${E}`),
  pat("offer.withdraw", `${W}(?:withdraw|retract|revoke|cancel|take\\s+back|pull)\\s+(?:our|the\\s+team|the\\s+crew|our\\s+team|our\\s+crew)\\s+(?:${L}+\\s+)?offers?${E}`),
  pat("offer.withdraw", `${W}(?:zieh|ziehe|ziehen|nimm|nehmen)\\s+(?:${L}+\\s+)?unser${L}*\\s+(?:${L}+\\s+)?angebot${L}*\\s+zuruck${E}`),
  pat("offer.withdraw", `${W}unser${L}*\\s+(?:${L}+\\s+)?angebot${L}*\\s+zuruck(?:ziehen|nehmen)${E}`),
  pat("offer.withdraw", `${W}trek\\s+(?:ons|onze)\\s+(?:${L}+\\s+)?(?:aanbod|aanbieding|offerte)${L}*\\s+in${E}`),
  pat("offer.withdraw", `${W}(?:ons|onze)\\s+(?:${L}+\\s+)?(?:aanbod|aanbieding|offerte)${L}*\\s+(?:intrekken|annuleren)${E}`),
  svPat("offer.withdraw", `${W}(?:dra|ta)\\s+tillbaka\\s+(?:vart|vara|teamets|lagets)\\s+(?:${L}+\\s+)?erbjudande${L}*${E}`),
  svPat("offer.withdraw", `${W}(?:aterkalla|aterta)\\s+(?:vart|vara|teamets|lagets)\\s+(?:${L}+\\s+)?erbjudande${L}*${E}`),

  // ── absence.cancel ────────────────────────────────────────────────────
  pat("absence.cancel", `${W}${CANCEL}\\s+${GAP}${LEAVE}${E}`),
  pat("absence.cancel", `${W}${LEAVE}\\s+${GAP}(?:atsauk${L}*|отменить|отозвать|stornieren|absagen|zuruckziehen|annullieren|annuleren|intrekken|anulowac|odwolac|wycofac)${E}`),
  pat("absence.cancel", `${W}(?:cancel|withdraw|revoke)${L}*\\s+(?:my|the|our|this|that)\\s+(?:${L}+\\s+){0,2}${EN_LEAVE}${E}`),
  pat("absence.cancel", `${W}(?:cancel|withdraw|revoke)\\s+${EN_LEAVE}${E}`),
  pat("absence.cancel", `${W}(?:sag|sage)\\s+${GAP}(?:urlaub|abwesenheit)${L}*\\s+ab${E}`),
  pat("absence.cancel", `${W}(?:zieh|ziehe)\\s+${GAP}(?:urlaub|abwesenheit)${L}*\\s+zuruck${E}`),
  pat("absence.cancel", `${W}trek\\s+${GAP}(?:verlof|vakantie)${L}*\\s+in${E}`),
  svPat("absence.cancel", `${W}(?:avboka|avbryt|stall\\s+in|ta\\s+tillbaka|aterkalla)\\s+${GAP}(?:semester|ledighet|franvaro|ledig)${L}*${E}`),

  // ── demand.reopen ─────────────────────────────────────────────────────
  pat("demand.reopen", `${W}re-?open\\s+(?:(?:the|my|our|this|that)\\s+)?(?:${L}+\\s+){0,2}${EN_NEED}${E}`),
  pat("demand.reopen", `${W}(?:vel|is\\s+naujo|pakartotinai)\\s+atidary(?:k|kite|ti)\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${W}atidary(?:k|kite|ti)\\s+${GAP}${NEED}\\s+(?:vel|is\\s+naujo|pakartotinai)${E}`),
  pat("demand.reopen", `${W}(?:снова|заново|повторно)\\s+открои(?:те)?\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${W}открои(?:те)?\\s+${GAP}${NEED}\\s+(?:снова|заново|повторно)${E}`),
  pat("demand.reopen", `${W}открои(?:те)?\\s+(?:снова|заново|повторно)\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${W}возобнови(?:те|ть)?\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${W}(?:offne|eroffne)\\s+${GAP}${NEED}\\s+${GAP}wieder${E}`),
  pat("demand.reopen", `${W}${NEED}\\s+${GAP}(?:wieder\\s*(?:er)?offnen|wiedereroffnen)${E}`),
  pat("demand.reopen", `${W}heropen(?:en)?\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${W}${NEED}\\s+${GAP}heropenen${E}`),
  pat("demand.reopen", `${W}(?:otworz|otworzcie)\\s+ponownie\\s+${GAP}${NEED}${E}`),
  pat("demand.reopen", `${W}ponownie\\s+(?:otworz|otworzcie|otworzyc)\\s+${GAP}${NEED}${E}`),
  svPat("demand.reopen", `${W}oppna\\s+${GAP}behov${L}*\\s+${GAP}igen${E}`),
  svPat("demand.reopen", `${W}ateroppna\\s+${GAP}behov${L}*${E}`),

  // ── demand.close ──────────────────────────────────────────────────────
  pat("demand.close", `${W}close\\s+(?:(?:the|my|our|this|that)\\s+)(?:${L}+\\s+){0,2}${EN_NEED}${E}`),
  pat("demand.close", `${W}close\\s+${EN_NEED}${E}`),
  pat("demand.close", `${W}${CLOSE}\\s+${GAP}${NEED}${E}`),
  pat("demand.close", `${W}${NEED}\\s+${GAP}(?:uzdaryti|закрыть|schlie(?:ss|ß)en|sluiten|zamknac)${E}`),
  svPat("demand.close", `${W}(?:stang|stanga)\\s+${GAP}behov${L}*${E}`),

  // ── project.status_set ────────────────────────────────────────────────
  pat("project.status_set", `${W}(?:${PAUSE}|${RESUME}|${COMPLETE})\\s+${NAMES}${PROJECT}${E}${NOT_PART}`),
  pat("project.status_set", `${W}${PROJECT}\\s+${NAMES}(?:pausieren|unterbrechen|aktivieren|reaktivieren|abschlie(?:ss|ß)en|pauzeren|hervatten|activeren|afronden|wstrzymac|zawiesic|wznowic|aktywowac|zakonczyc|zamknac)${E}`),
  pat("project.status_set", `${W}(?:schlie(?:ss|ß)e|rond)\\s+${NAMES}${PROJECT}\\s+${NAMES}(?:ab|af)${E}`),
  pat("project.status_set", `${W}(?:setze|nimm)\\s+${NAMES}${PROJECT}\\s+${NAMES}(?:fort|wieder\\s+auf)${E}`),
  // English "finish the project" is also a plan ("I need to finish the
  // project by Friday"): completion is read only as the sentence's command.
  pat("project.status_set", `^\\s*(?:please\\s+|(?:can|could)\\s+you\\s+)?(?:complete|close|finish)\\s+(?:(?:the|our|this)\\s+)?${NAMES}project${E}${NOT_PART}`),
  pat("project.status_set", `${W}(?:put)\\s+(?:(?:the|our|this)\\s+)?${NAMES}project\\s+${NAMES}on\\s+hold${E}`),
  svPat("project.status_set", `${W}(?:pausa|avsluta|aktivera|ateruppta|stang)\\s+${NAMES}projekt${L}*${E}${NOT_PART}`),
];

/**
 * The door ids in the order a sentence is read: the narrowest object first
 * ("withdraw our offer" also names no leave; "close the need" names no
 * project). Journal correction has no words of its own here — the
 * correct-work route already owns those sentences and hands its day branch
 * to the door.
 */
const READ_ORDER: readonly DoorId[] = ["offer.withdraw", "absence.cancel", "demand.reopen", "demand.close", "project.status_set"];

let compiled: ReadonlyArray<{ readonly door: DoorId; readonly re: RegExp; readonly sv: boolean }> | null = null;
function doorRegexes() {
  compiled ??= CAPABILITY_DOOR_PATTERNS.map((p) => ({ door: p.door, re: new RegExp(p.source, "u"), sv: p.sv === true }));
  return compiled;
}

/** Which door the sentence opens, or null. Swedish words count only in a
 *  Swedish sentence (`looksSwedish`), exactly as in the router. */
export function readCapabilityDoor(text: string): DoorId | null {
  const q = foldText(text ?? "");
  if (!q.trim()) return null;
  const swedish = looksSwedish(text);
  const hits = new Set<DoorId>();
  for (const { door, re, sv } of doorRegexes()) {
    if (sv && !swedish) continue;
    if (re.test(q)) hits.add(door);
  }
  return READ_ORDER.find((d) => hits.has(d)) ?? null;
}

/* ── facts a door reads from the sentence ───────────────────────────────── */

const STATUS_WORDS: ReadonlyArray<{ readonly to: ProjectStatus; readonly source: string; readonly sv?: true }> = [
  { to: "paused", source: `${W}(?:${PAUSE}|put\\s+${NAMES}on\\s+hold)${E}` },
  { to: "live", source: `${W}(?:${RESUME}|setze|nimm|hervatten|aktivieren|reaktivieren|activeren|wznowic|aktywowac)${E}` },
  {
    to: "completed",
    source: `${W}(?:${COMPLETE}|complete|close|finish|schlie(?:ss|ß)e|rond|abschlie(?:ss|ß)en|afronden|zakonczyc|zamknac)${E}`,
  },
  { to: "paused", source: `${W}pausa${E}`, sv: true },
  { to: "live", source: `${W}(?:aktivera|ateruppta)${E}`, sv: true },
  { to: "completed", source: `${W}(?:avsluta|stang)${E}`, sv: true },
];

let statusCompiled: ReadonlyArray<{ readonly to: ProjectStatus; readonly re: RegExp; readonly sv: boolean }> | null = null;

/** The project state a sentence asks for, or null when it names none or
 *  several — the door then asks, with the states the project can reach. */
export function readProjectStatusAsked(text: string): ProjectStatus | null {
  statusCompiled ??= STATUS_WORDS.map((s) => ({ to: s.to, re: new RegExp(s.source, "u"), sv: s.sv === true }));
  const q = foldText(text ?? "");
  const swedish = looksSwedish(text);
  const said = new Set<ProjectStatus>();
  for (const { to, re, sv } of statusCompiled) {
    if (sv && !swedish) continue;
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
 * otherwise every candidate — the door then asks which one.
 */
export function narrowByName<T>(sentence: string, items: readonly T[], label: (item: T) => string | null): readonly T[] {
  if (items.length <= 1) return items;
  const rows = items.map((item, i) => ({ value: String(i), label: label(item) ?? "", item }));
  const hit = projectNamedInSentence(sentence, rows);
  return hit ? [hit.item] : items;
}
