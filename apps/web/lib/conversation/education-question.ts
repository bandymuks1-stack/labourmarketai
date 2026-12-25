import { gatedLanguage, ownMatch, type GatedLanguage } from "@/lib/structuring/sentence-language";

/**
 * THE INSTITUTION'S QUESTIONS ABOUT ITS STUDENTS (window 6, lane C) — PURE.
 *
 * ── THE DEFECT THIS EXISTS TO FIX ──────────────────────────────────────────
 * Prod walk 2026-09-06 (ca96605b), college staff acting for their
 * institution, four sentences a lecturer types on the first day:
 *   "rodyk programos rezultatus"           → the programme LIST (outcomes exist
 *                                            only on the company page block);
 *   "kokių įgūdžių trūksta mano studentams?" → the OWNER'S OWN worker skill gap
 *                                            ("Nieko netrūksta: turi visus…");
 *   "kurie studentai tinka šiam darbdaviui?" → "write to the employer from an
 *                                            offer" — the worker's answer;
 *   "kur mano studentai gali atlikti praktiką?" → the owner's own internship
 *                                            search ("tau nieko nematoma").
 * Wrong actor every time: the institution asked, the worker was answered.
 *
 * ── WHAT THIS MODULE IS ────────────────────────────────────────────────────
 * Given the sentence the router already classified as `programmes` (the
 * institution's family), it names WHICH question about students it is, so the
 * chat can answer from the institution's real reads (outcomes — the ONE
 * aggregate the k-anonymous RPC returns) or state the privacy boundary
 * honestly (an institution never reads a student's skills, documents or
 * journal — owner ruling 2026-08-27). `null` = not a question; the existing
 * command modes (create / cohort / assign / list) apply.
 *
 * Folded, ASCII `\w` avoided on purpose (Lithuanian letters), five+ locales.
 */

export type EducationQuestionKind =
  | "outcomes" // what did my students achieve → the aggregate outcomes read
  | "students-fit" // which students fit an employer → privacy boundary
  | "students-skills" // what skills do my students lack → privacy boundary
  | "students-practice"; // where can my students do practice → how internships reach them

export const EDUCATION_QUESTION_KINDS: readonly EducationQuestionKind[] = [
  "outcomes",
  "students-fit",
  "students-skills",
  "students-practice",
];

export function isEducationQuestionKind(v: unknown): v is EducationQuestionKind {
  return typeof v === "string" && (EDUCATION_QUESTION_KINDS as readonly string[]).includes(v);
}

const STUDENTS = /(student|mokin|besimokan|learner|absolvent|schüler|leerling|студент|учащ)/;
const OUTCOMES = /(rezultat|outcome|result|ergebnis|resultat|uitkomst|результат)/;
const PRACTICE = /(praktik|stažuot|stazuot|internship|apprentice|trainee|praktikum|\bstage\b|stagiair|стажир|практик)/;
const SKILLS = /(įgūd|igud|gebėjim|gebejim|skill|kompeten|fähigkeit|faehigkeit|vaardighe|навык|умени|trūksta|truksta|missing|lack|fehl|ontbre|не\s*хват)/;
const FIT = /(tinka|tinkam|suit|fit|match|passen|passt|geschikt|подход|darbdav|employer|arbeitgeber|werkgever|работодат)/;
// sv — read in a Swedish sentence only (`looksSwedish`): `elev…` opens the
// English "eleven" and sits inside the Dutch "geleverd" (review finding 11).
// da — read in a Danish sentence only, for the same reason.
const OWN_STUDENTS = {
  sv: /((?<![\p{L}])elev(er|en|erna)?(?![\p{L}])|studerande|deltagare|lärling)/u,
  da: /((?<![\p{L}])elev(er|en|erne)?(?![\p{L}])|studerende|kursist|deltager|lærling|laerling)/u,
} as const;
const OWN_SKILLS = {
  sv: /(färdighet|fardighet|saknar|saknas)/,
  da: /(færdighed|faerdighed|kompetence|mangler)/,
} as const;
const OWN_FIT = {
  sv: /(passar|lämplig|lamplig|arbetsgivar)/,
  da: /(passer|egnet|egnede|arbejdsgiver)/,
} as const;
const OWN_ASSIGN = { sv: /tilldela/, da: /tildel|tilf(?:ø|o|oe)j\s+(?:\S+\s+){0,2}(?:elev|studerende|kursist|deltager|lærling)\S*\s+til(?![\p{L}])/u } as const;
// Enrolment, a register (noun) and a programme registration command are
// different requests. Only an explicit programme or cohort object opens
// an editor. The institution questions still take precedence below.
const CREATE_COMMANDS = [
  /^(?:opleiding|groep)\s+aanmaken$/u,
  /^(?:prašau\s+|prasau\s+|noriu\s+)?(?:už|uz|į|i)?registruo(?:k|ti|kite)\s+(?:mokymo\s+|studijų\s+)?(?:program[ąa]|grup[ęe])$/u,
  /^(?:(?:ein\s+)?(?:programm|gruppe)\s+registrieren|registriere\s+(?:ein\s+)?programm)$/u,
  /^(?:(?:een\s+)?(?:opleiding|groep)\s+registreren|registreer\s+(?:een\s+)?(?:opleiding|groep))$/u,
  /^(?:за)?регистрир(?:уй|уйте|овать)\s+(?:программу|группу)$/u,
  /^(?:zarejestruj|zarejestrowa[cć]|(?:u|s)tw[oó]rz|utworzy[cć]|za[lł][oó][zż]|za[lł]o[zż]y[cć])\s+(?:program|grup[ęe])$/u,
];
// The same institution names can introduce the speaker or qualify the target.
// Keep the registration object separate from both: only it chooses the editor.
const EN_INSTITUTION = /(?:(?:community|technical|vocational)\s+)?(?:college|university|school|academy|institution|educational\s+institution|training\s+(?:centre|center|provider|institution))/.source;
const EN_WORKPLACE = String.raw`(?:(?:work|teach)\s+(?:at|for)|run)\s+(?:a|an|the|our)\s+${EN_INSTITUTION}`;
const EN_WISH = String.raw`(?:we|i)(?:\s+(?:(?:are|am)\s+[^.;?!]{1,80}?|${EN_WORKPLACE})(?:,\s+and|,|\s+and)(?:\s+(?:we|i))?)?\s+(?:want|wish|would\s+like)\s+to\s+`;
const EN_REGISTER = new RegExp(
  String.raw`^(?:(?:please\s+)?|${EN_WISH})register\s+(?:(?:a|my|our|the|this)\s+)?` +
    String.raw`(?:new\s+)?(?:training\s+)?(?:program(?:me)?|(cohort))` +
    String.raw`(?:\s+for\s+(?:my|our|the|this)\s+${EN_INSTITUTION})?$`,
  "u",
);
const EN_REGISTRATION_WORD = /\b(?:register(?:s|ed|ing)?|registrations?)\b/u;
// The institution's opening sentence is the same command: the speaker says who
// they are ("We are a training provider and…") and what THEY want to register.
// The whole sentence is read, so a refusal, a question, a quoted claim or
// somebody else's wish still only lists. The one captured word is the cohort it names.
const WISHES_TO_REGISTER = [
  /^(?:(?:mes\s+)?(?:esame|esu)\s+[^.;?!]{1,80}?(?:,|\s+ir)\s+)?(?:mes\s+|aš\s+)?(?:norime|noriu|norėtume|norėčiau)\s+(?:už)?registruoti\s+(?:mokymo\s+|studijų\s+)?(?:program[ąa]|(grup[ęe]))$/u,
  EN_REGISTER,
  /^(?:(?:мы|я)\s+[^.;?!,]{1,80}(?:,|\s+и)\s+)?(?:мы\s+|я\s+)?(?:хотим|хочу|хотели\s+бы)\s+(?:за)?регистрировать\s+(?:программу|(группу))(?:\s+обучения)?$/u,
  /^(?:wij|we|ik)(?:\s+(?:zijn|ben)\s+[^.;?!]{1,80}?(?:,|\s+en)(?:\s+(?:wij|we|ik))?)?\s+(?:willen|wil)\s+(?:(?:een|onze)\s+)?(?:opleiding|opleidingsprogramma|(groep))\s+registreren$/u,
  /^(?:wir|ich)(?:\s+(?:sind|bin)\s+[^.;?!]{1,80}?(?:,|\s+und)(?:\s+(?:wir|ich))?)?\s+(?:möchten?|wollen|will)\s+(?:(?:ein|eine|unser|unsere)\s+)?(?:(?:ausbildungs)?programm|(gruppe))\s+registrieren$/u,
  /^(?:ausbildungsprogramm\s+registrieren|opleidingsprogramma\s+registreren)$/u,
];
const OWN_CREATES = {
  sv: /skapa|registrera|l[äa]gg\s+(upp|till)|(?:^|[^\p{L}])ny(?:tt|a)?(?![\p{L}])/u,
  da: /opret|registr[eé]r|tilf(?:ø|o|oe)j|(?:^|[^\p{L}])ny(?:t|e)?(?![\p{L}])/u,
} as const;
/** Danish "hold" is the class; elsewhere the word is English. */
const DA_COHORT = /(?:^|[^\p{L}])(?:hold(?:et)?|årgang)(?![\p{L}])/u;

/**
 * Which of the institution's commands a "programmes" sentence asks for —
 * create / cohort / assign, else a plain list. Lived inside the chat component
 * (untestable there) with five locales; sv joined 2026-11-12, when "Skapa ett
 * utbildningsprogram" routed to `programmes` and then only LISTED them.
 */
export function educationModeFromText(text: string): "list" | "create" | "cohort" | "assign" | EducationQuestionKind {
  const q = (text ?? "").normalize("NFC").toLowerCase();
  const commandText = q.trim().replace(/[.!]$/u, "").trimEnd();
  // Window 6 (lane C): a lecturer's QUESTION about students (outcomes, who
  // fits, what skills are missing, where to do practice) is answered from the
  // institution's real reads — never routed to the owner's own worker answer.
  // Read from the sentence AS TYPED: a capital keeps "NY" a place, not "new".
  const language = gatedLanguage(text);
  const question = questionKind(q, language);
  if (question) return question;
  if (/priskir|assign|zuweis|toewijz|назнач|zapisz/.test(q) ||
      /^\s*(?:przypisz\s+ucznia(?:\s+do\s+grupy)?|tilldela\s+elev|tildel\s+elev)[.!]?\s*$/u.test(q) ||
      ownMatch(language, OWN_ASSIGN, q)) return "assign";
  for (const wish of WISHES_TO_REGISTER) {
    const said = wish.exec(commandText);
    if (said) return said[1] ? "cohort" : "create";
  }
  const creates =
    /sukur|kurti|prid[eė]|nauj|create|add|erstell|anleg|maak|nieuw|создать|создай|нов/.test(q) ||
    // In a registration sentence "new" describes an object. The affirmative
    // register commands and wishes own it, including the programme/cohort choice.
    (/\b(?:new|newest)\b/u.test(q) && !EN_REGISTRATION_WORD.test(q)) ||
    CREATE_COMMANDS.some((command) => command.test(commandText)) ||
    ownMatch(language, OWN_CREATES, q);
  if (creates && (/grup|kohort|cohort|groep|gruppe|групп|поток|когорт/.test(q) || (language === "da" && DA_COHORT.test(q)))) {
    return "cohort";
  }
  if (creates) return "create";
  return "list";
}

/** Which question about students the sentence asks, else `null`. */
export function educationQuestionKind(text: string): EducationQuestionKind | null {
  return questionKind((text ?? "").toLowerCase(), gatedLanguage(text));
}

function questionKind(q: string, language: GatedLanguage | null): EducationQuestionKind | null {
  if (OUTCOMES.test(q)) return "outcomes";
  if (!STUDENTS.test(q) && !ownMatch(language, OWN_STUDENTS, q)) return null;
  if (PRACTICE.test(q)) return "students-practice";
  if (SKILLS.test(q) || ownMatch(language, OWN_SKILLS, q)) return "students-skills";
  if (FIT.test(q) || ownMatch(language, OWN_FIT, q)) return "students-fit";
  return null;
}
