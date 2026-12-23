/**
 * LibreTranslate (Argos) — self-hostable, open-source machine translation.
 *
 * REAL minimal HTTP wire to a LibreTranslate server's `/translate`. Serves
 * EXACTLY TWO tasks: translate_message (agent "translation_copy") and
 * translate_vacancy (agent "vacancy_translation": title and description, one
 * piece at a time, the `[[n]]` contact tokens kept out of every request).
 *
 * HONEST GATING: runs ONLY when AI_LIBRETRANSLATE_ENABLED=true AND
 * LIBRETRANSLATE_URL is set; otherwise the typed disabled sentinel is returned
 * and the secondary walk moves to the next provider. Never a faked translation.
 *
 * DATA BOUNDARY. Whether a text may be sent here is the data-egress gate's
 * decision, not this file's. `egressProfile()` states the truth the gate needs:
 * the server is `local` (inside infrastructure the owner controls — no egress)
 * ONLY when the operator declares AI_LIBRETRANSLATE_SELF_HOSTED=true; any other
 * instance (a public host, a vendor's hosted API) is an external free tier and
 * the standing free-tier rule refuses private text for it.
 *
 * LANGUAGES. `SUPPORTED` is the set the project needs that LibreTranslate
 * lists; a language outside it returns `unsupported` so the walk advances to the
 * next provider instead of sending a request the engine cannot honour. Georgian
 * is not in it.
 */
import type { AiCompletionProvider, AiCompletionRequest, AiCompletionResult } from "../types";
import type { AiRuntimeConfig } from "../config-core";
import { fetchErrorResult, httpErrorResult } from "./extract-json";
import {
  hasWords,
  readTranslationRequest,
  readVacancyTranslationRequest,
  splitForTranslation,
  translationEnvelope,
  vacancyTranslationEnvelope,
  type TranslationPair,
  type VacancyTranslationItem,
} from "./mt-envelope";

/** Product communication codes → LibreTranslate codes (`no` is Norwegian Bokmål). */
const CODE: Readonly<Record<string, string>> = { no: "nb" };
const SUPPORTED: ReadonlySet<string> = new Set([
  "en", "lt", "lv", "et", "ru", "pl", "de", "nl", "da", "nb", "sv", "uk",
]);

function enabled(): boolean {
  return process.env.AI_LIBRETRANSLATE_ENABLED === "true";
}
function baseUrl(): string | undefined {
  const raw = process.env.LIBRETRANSLATE_URL?.trim();
  return raw ? raw.replace(/\/+$/, "") : undefined;
}

/** The settings `complete` requires — for the availability pre-check. */
export function libretranslateConfigured(): boolean {
  return enabled() && baseUrl() !== undefined;
}

/** What the data-egress gate must know, evaluated at call time. */
export function libretranslateEgressProfile(): {
  readonly id: "libretranslate";
  readonly locality: "local" | "cloud";
  readonly costClass: "free_local" | "free_tier";
} {
  const selfHosted = process.env.AI_LIBRETRANSLATE_SELF_HOSTED === "true";
  return {
    id: "libretranslate",
    locality: selfHosted ? "local" : "cloud",
    costClass: selfHosted ? "free_local" : "free_tier",
  };
}

export const LIBRETRANSLATE_MODEL = "libretranslate-argos";
/** One request's ceiling; a longer text is sent in pieces. */
const REQUEST_TIMEOUT_MS = 8000;

type Failure = Extract<AiCompletionResult, { status: "error" }>;
type Pair = { readonly url: string; readonly source: string; readonly target: string };

/** Whether the engine has both languages. An unknown source is auto-detected. */
export function libretranslateServes({ source, target }: TranslationPair): boolean {
  const has = (code: string) => SUPPORTED.has(CODE[code] ?? code);
  return has(target) && (source === null || has(source));
}

/** Resolve the language pair, or the honest refusal for one it does not serve. */
function languagePair(url: string, rawSource: string | null, rawTarget: string): Pair | Failure {
  const target = CODE[rawTarget] ?? rawTarget;
  const source = rawSource ? (CODE[rawSource] ?? rawSource) : "auto";
  if (!libretranslateServes({ source: rawSource, target: rawTarget })) {
    return {
      status: "error",
      code: "unsupported",
      message: `libretranslate does not serve ${source}→${target}`,
    };
  }
  return { url, source, target };
}

/** One `/translate` request. */
async function requestTranslation(
  text: string,
  { url, source, target }: Pair,
  timeoutMs: number,
): Promise<string | Failure> {
  try {
    const apiKey = process.env.LIBRETRANSLATE_API_KEY?.trim();
    const res = await fetch(`${url}/translate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        q: text,
        source,
        target,
        format: "text",
        ...(apiKey ? { api_key: apiKey } : {}),
      }),
      signal: AbortSignal.timeout(Math.min(timeoutMs, REQUEST_TIMEOUT_MS)),
    });
    if (!res.ok) return { status: "error", ...(await httpErrorResult("libretranslate", res)) };
    const json = (await res.json()) as { translatedText?: unknown };
    const translated = typeof json.translatedText === "string" ? json.translatedText : "";
    if (translated.trim().length === 0) {
      return { status: "error", code: "malformed_output", message: "no translation in response" };
    }
    return translated;
  } catch (err) {
    const { code, message } = fetchErrorResult(err);
    return { status: "error", code, message };
  }
}

/** A whole text, piece by piece and in order. One failed piece fails the text:
 *  half an advertisement is not a translation of it. */
async function translateInPieces(
  text: string,
  pair: Pair,
  deadline: number,
): Promise<string | Failure> {
  let out = "";
  for (const piece of splitForTranslation(text)) {
    if (!hasWords(piece)) {
      out += piece;
      continue;
    }
    const left = deadline - Date.now();
    if (left <= 0) {
      return { status: "error", code: "timeout", message: "libretranslate: the text took too long" };
    }
    const core = piece.trim();
    const start = piece.indexOf(core);
    const translated = await requestTranslation(core, pair, left);
    if (typeof translated !== "string") return translated;
    // The spacing around a piece is the publisher's, not the engine's.
    out += piece.slice(0, start) + translated.trim() + piece.slice(start + core.length);
  }
  return out;
}

async function translateVacancy(
  request: AiCompletionRequest,
  cfg: AiRuntimeConfig,
  url: string,
): Promise<AiCompletionResult> {
  const { items, target, source } = readVacancyTranslationRequest(request);
  if (items.length === 0) {
    return { status: "error", code: "unsupported", message: "libretranslate needs at least one item" };
  }
  const pair = languagePair(url, source, target);
  if ("status" in pair) return pair;
  // The caller hands over what is left of its own ceiling (`run-core.ts`), so an
  // overrun ends here as a named failure, with no request left running.
  const deadline = Date.now() + cfg.timeoutMs;
  const translated: VacancyTranslationItem[] = [];
  for (const item of items) {
    const title = await translateInPieces(item.title, pair, deadline);
    if (typeof title !== "string") return title;
    const description =
      item.description === null ? null : await translateInPieces(item.description, pair, deadline);
    if (description !== null && typeof description !== "string") return description;
    translated.push({ id: item.id, title, description });
  }
  return {
    status: "ok",
    provider: "libretranslate",
    model: LIBRETRANSLATE_MODEL,
    raw: vacancyTranslationEnvelope({ items: translated, engine: "libretranslate" }),
    usage: undefined,
  };
}

export const libretranslateCompletionProvider: AiCompletionProvider = {
  kind: "libretranslate",
  async complete(request: AiCompletionRequest, cfg: AiRuntimeConfig): Promise<AiCompletionResult> {
    if (!enabled()) return { status: "disabled", reason: "mode_disabled" };
    const url = baseUrl();
    if (!url) return { status: "disabled", reason: "missing_base_url" };
    if (request.agentKey === "vacancy_translation") return translateVacancy(request, cfg, url);
    if (request.agentKey !== "translation_copy") {
      return { status: "error", code: "unsupported", message: "libretranslate serves the two translation tasks only" };
    }
    const { text, target, source } = readTranslationRequest(request);
    if (!text) {
      return { status: "error", code: "unsupported", message: "libretranslate needs a canonicalMessage string input" };
    }
    const pair = languagePair(url, source, target);
    if ("status" in pair) return pair;
    const translated = await requestTranslation(text, pair, cfg.timeoutMs);
    if (typeof translated !== "string") return translated;
    return {
      status: "ok",
      provider: "libretranslate",
      model: LIBRETRANSLATE_MODEL,
      raw: translationEnvelope({ translated, engine: "libretranslate" }),
      usage: undefined,
    };
  },
};
