import { gatedLanguage, ownMatch } from "@/lib/structuring/sentence-language";
import { foldText } from "@/lib/structuring/normalize";
import { DENIED_REACH_WORD_SOURCE, NOT_ONLY_SOURCE } from "@/lib/structuring/not-only";

/**
 * WHICH STATE A SENTENCE PUTS A TASK OR A STAGE IN (pure).
 *
 * The chat's two status handlers (task, stage) each carried their own regex
 * and the same last line: anything that was not "blocked" or "started" was
 * DONE. Two wrong facts came out of that fallback:
 *
 *   • a BLOCKED task or stage in a language the regex did not know was written
 *     down as finished ("Uppgiften montera ställningen är blockerad"; the
 *     Polish "Etap fundamenty zablokowany" on the stage copy, which had
 *     drifted from the task copy);
 *   • a sentence that states NO state at all was written down as finished. The
 *     German question "Erkläre die Etappe Fundament" reached the stage handler
 *     through an unanchored Swedish `klar` (inside "erKLÄRe") and a company
 *     with one open stage of that name would have had it marked done by a
 *     question (independent review of PR 3261, finding 4).
 *
 * So there is ONE reader, and it has no fallback: it returns the state the
 * sentence SAYS — blocked, started, done — or `null` when it says none. A
 * handler that gets `null` writes nothing.
 *
 * Vocabulary. The words of the six earlier languages are exactly the ones the
 * two handlers and the router's `task-status` / `stage-status` rules already
 * read; the completion words were implicit (the fallback) and are spelled out
 * here from the router's own lists. The stage handler never read the Polish
 * `rozpocz…` (started) — that is kept as it was: a started Polish stage states
 * no state this reader knows, so nothing is written (before, it was written as
 * done). Swedish words are read only in a sentence `looksSwedish` reads as
 * Swedish, whole words only, and never from a question.
 */
export type StatedProgress = "blocked" | "in_progress" | "done";

/** Which handler asks — the two never shared one "started" list (see above). */
export type ProgressSubject = "task" | "stage";

// lt · en · de · nl · ru · pl — matched on the lower-cased sentence.
const BLOCKED_RE = /u[zž]strig|blokuot|sustoj|blocked|stuck|blockiert|geblokkeerd|vastgelopen|заблок|застрял|zablok/u;
const STARTED_RE: Readonly<Record<ProgressSubject, RegExp>> = {
  task: /prad[eė]|prasid[eė]|start|begonnen|angefangen|начал|rozpocz/u,
  stage: /prad[eė]|prasid[eė]|start|begonnen|angefangen|начал/u,
};
/** The completion words of the router's `task-status` / `stage-status` rules. */
const DONE_RE =
  /baigt|baigiau|atlikt|atlikau|u[zž]baig|padaryt|padariau|done|finished|complet|fertig|abgeschlossen|erledigt|klaar|afgerond|заверш|готов|сделан|сделал|выполн|wykonan|wykonał|zako[nń]cz|uko[nń]cz|skończył|skonczyl|gotow/u;

// sv — matched on the FOLDED sentence ("påbörjad" → "paborjad"), whole words.
// A bare `fast` is not read: it is an English word; "är / sitter / står fast" is.
const SV_BLOCKED_RE =
  /(?<![\p{L}])(?:blockerad|blockerat|blockerade|stoppad|stoppat|fastnat)(?![\p{L}])|(?<![\p{L}])(?:ar|sitter|star|blev|kor)\s+fast(?![\p{L}])/u;
const SV_STARTED_RE =
  /(?<![\p{L}])(?:paborjad|paborjat|paborjade|borjat|borjade|startad|startat|startade|igang|pagar)(?![\p{L}])/u;
const SV_DONE_RE =
  /(?<![\p{L}])(?:klar|klart|klara|fardig|fardigt|fardiga|gjord|gjort|avslutad|avslutat|avslutade|utford|utfort|slutford|slutfort|slutforde)(?![\p{L}])/u;

// da — the same, for a Danish sentence. "sidder fast" / "gået i stå" is stuck;
// a bare `fast` ("fast arbejde" — permanent work) is not.
const DA_BLOCKED_RE =
  /(?<![\p{L}])(?:blokeret|blokerede|stoppet|gaet\s+i\s+sta)(?![\p{L}])|(?<![\p{L}])(?:sidder|star|er\s+kort|korte)\s+fast(?![\p{L}])/u;
const DA_STARTED_RE =
  /(?<![\p{L}])(?:pabegyndt|pabegyndte|begyndt|begyndte|startet|startede|i\s+gang|igang)(?![\p{L}])/u;
const DA_DONE_RE =
  /(?<![\p{L}])(?:faerdig|faerdigt|faerdige|klar|klart|afsluttet|afsluttede|udfort|udforte|gennemfort|gennemforte|lavet)(?![\p{L}])/u;

const OWN_BLOCKED = { sv: SV_BLOCKED_RE, da: DA_BLOCKED_RE } as const;
const OWN_STARTED = { sv: SV_STARTED_RE, da: DA_STARTED_RE } as const;
const OWN_DONE = { sv: SV_DONE_RE, da: DA_DONE_RE } as const;

/**
 * A state word the sentence DENIES says no state: "the stage is not done",
 * "nebaigta", "noch nicht ganz fertig", "не готово", "unblocked". Such words
 * are taken out before reading, so "not done, blocked by rain" is blocked and
 * "not done" alone is `null` (nothing is written).
 */
const STATE_WORDS = [
  BLOCKED_RE, STARTED_RE.task, DONE_RE, ...Object.values(OWN_BLOCKED), ...Object.values(OWN_STARTED), ...Object.values(OWN_DONE),
].map((re) => re.source).join("|");
const DENIED_RE = new RegExp(
  "(?<![\\p{L}])(?:" +
    "(?:ne|nėra|nera|not|never|\\p{L}+n['’]t|(?:is|are|was|were|has|have|did|does)nt|nicht|nie|niet|nooit|не|inte|ej|ikke|aldrig)" +
    NOT_ONLY_SOURCE +
    `(?:\\s+${DENIED_REACH_WORD_SOURCE}){0,2}?\\s+|` +
    "(?:ne|nie|не|un|in))" +
    `(?:${STATE_WORDS})\\p{L}*`,
  "gu",
);

export function readStatedProgress(sentence: string, subject: ProgressSubject): StatedProgress | null {
  const raw = sentence ?? "";
  const lower = raw.toLowerCase().replace(DENIED_RE, " ");
  if (BLOCKED_RE.test(lower)) return "blocked";
  // A QUESTION states nothing (sv "Är etappen grund klar?", da "Er etapen fundament færdig?").
  const language = /\?\s*$/u.test(raw) ? null : gatedLanguage(raw);
  const folded = language ? foldText(raw.toLowerCase()).replace(DENIED_RE, " ") : "";
  if (ownMatch(language, OWN_BLOCKED, folded)) return "blocked";
  if (STARTED_RE[subject].test(lower)) return "in_progress";
  if (ownMatch(language, OWN_STARTED, folded)) return "in_progress";
  if (DONE_RE.test(lower)) return "done";
  if (ownMatch(language, OWN_DONE, folded)) return "done";
  return null;
}
