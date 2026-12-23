/**
 * Shared shaping for the machine-translation (MT) secondary providers.
 *
 * An MT engine returns plain translated text, not the agent envelope. This
 * wraps it in the strict envelope of the task (`translation_copy` or
 * `vacancy_translation`) with TRUTHFUL fields — for a message,
 * `plain_language_version` is null and `missing_information` says wording
 * strength was NOT assessed — so nothing is claimed that a machine translation
 * cannot back. The envelope is validated downstream by the strict output
 * schema exactly like any raw output.
 *
 * Pure. No IO, no env.
 */
import type { AiCompletionRequest } from "../types";

/** The text and languages a translate_message request carries. */
export function readTranslationRequest(request: AiCompletionRequest): {
  text: string | null;
  target: string;
  /** The author's language when the caller knew it, else null (never guessed). */
  source: string | null;
} {
  const input = request.input as { canonicalMessage?: unknown; locale?: unknown } | null;
  const text =
    input && typeof input.canonicalMessage === "string" && input.canonicalMessage.length > 0
      ? input.canonicalMessage
      : null;
  const target = (
    input && typeof input.locale === "string" ? input.locale : request.locale
  )
    .trim()
    .toLowerCase()
    .slice(0, 2);
  const src = request.sourceLanguage?.trim().toLowerCase().slice(0, 2) ?? "";
  return { text, target, source: src.length === 2 ? src : null };
}

/** The two languages of one translation; `source` null = not known. */
export interface TranslationPair {
  readonly source: string | null;
  readonly target: string;
}

/** Any two locale codes in the two-letter form the engines are asked with. */
export function translationPair(source: string | null | undefined, target: string): TranslationPair {
  const code = (value: string) => value.trim().toLowerCase().slice(0, 2);
  const from = code(source ?? "");
  return { source: from.length === 2 ? from : null, target: code(target) };
}

/** The languages a translation request asks for, whichever task it is. */
export function requestTranslationPair(request: AiCompletionRequest): TranslationPair {
  const { source, target } =
    request.agentKey === "vacancy_translation"
      ? readVacancyTranslationRequest(request)
      : readTranslationRequest(request);
  return { source, target };
}

export function translationEnvelope(args: {
  translated: string;
  /** Provenance label, e.g. "libretranslate". */
  engine: string;
}): Record<string, unknown> {
  return {
    suggestion: true,
    agent: "translation_copy",
    confidence: "medium",
    evidence_refs: [{ source: "canonical_message", ref: `${args.engine}:mt` }],
    missing_information: [
      `wording_warnings not assessed — machine translation via ${args.engine}`,
      `plain_language_version not produced by ${args.engine}`,
    ],
    needs_human_review: false,
    blocked_claims: [],
    data: {
      localized_copy: args.translated.slice(0, 8000),
      plain_language_version: null,
      wording_warnings: [],
    },
  };
}

// ── translate_vacancy ───────────────────────────────────────────────────────

/** One advertisement as the agent's input carries it (contact data already
 *  replaced by `[[n]]` tokens — `lib/vacancy-store/vacancy-redaction.ts`). */
export interface VacancyTranslationItem {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
}

/** The items and languages a translate_vacancy request carries. */
export function readVacancyTranslationRequest(request: AiCompletionRequest): {
  items: readonly VacancyTranslationItem[];
  target: string;
  source: string | null;
} {
  const input = request.input as {
    items?: unknown;
    sourceLocale?: unknown;
    targetLocale?: unknown;
  } | null;
  const code = (value: unknown): string =>
    typeof value === "string" ? value.trim().toLowerCase().slice(0, 2) : "";
  const items = (Array.isArray(input?.items) ? (input.items as unknown[]) : []).flatMap((raw) => {
    const item = raw as { id?: unknown; title?: unknown; description?: unknown } | null;
    return typeof item?.id === "string" && typeof item.title === "string"
      ? [{
          id: item.id,
          title: item.title,
          description: typeof item.description === "string" ? item.description : null,
        }]
      : [];
  });
  const source = code(input?.sourceLocale);
  return { items, target: code(input?.targetLocale), source: source.length === 2 ? source : null };
}

export function vacancyTranslationEnvelope(args: {
  items: readonly VacancyTranslationItem[];
  engine: string;
}): Record<string, unknown> {
  return {
    suggestion: true,
    agent: "vacancy_translation",
    confidence: "medium",
    evidence_refs: [{ source: "public_vacancy", ref: `${args.engine}:mt` }],
    missing_information: [`meaning not assessed — machine translation via ${args.engine}`],
    needs_human_review: false,
    blocked_claims: [],
    // Never cut: a text over the schema's limit is refused there, not shortened.
    data: { items: args.items },
  };
}

/** Longest piece sent in one request, so one request stays inside its timeout. */
export const MT_PIECE_MAX = 1500;

const TOKEN_SPLIT = /(\[\[\d+\]\])/;

/**
 * Cut a long text into pieces an engine can answer in time. The pieces joined
 * are the text, unchanged. A `[[n]]` token is always a piece of its own, so it
 * is never sent and cannot come back altered. A cut falls at a line end, else
 * at a sentence end, else at a space that is not inside a number.
 */
export function splitForTranslation(text: string, max: number = MT_PIECE_MAX): readonly string[] {
  const pieces: string[] = [];
  for (const part of text.split(TOKEN_SPLIT)) {
    let rest = part;
    while (rest.length > max) {
      const cut = cutPoint(rest.slice(0, max));
      pieces.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest) pieces.push(rest);
  }
  return pieces;
}

function cutPoint(window: string): number {
  const line = window.lastIndexOf("\n");
  if (line >= 0) return line + 1;
  let sentence = 0;
  for (const m of window.matchAll(/[.!?]\s+(?=\p{Lu})/gu)) sentence = m.index + m[0].length;
  if (sentence > 0) return sentence;
  let space = 0;
  for (const m of window.matchAll(/\s(?=[^\s\d])/g)) space = m.index + 1;
  if (space > 0) return space;
  // One unbroken run: keep a surrogate pair whole.
  const last = window.charCodeAt(window.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? window.length - 1 : window.length;
}

/** Whether a piece holds words. A token, a number or a bullet does not. */
export function hasWords(piece: string): boolean {
  return /\p{L}/u.test(piece);
}
