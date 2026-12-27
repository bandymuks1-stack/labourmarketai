import "server-only";

import { runAiAgent } from "@/lib/ai/run-agent-server";
import { aiLocaleFor } from "@/lib/ai/runtime/types";
import { aiTaskServableNow } from "@/lib/ai/egress-precheck-server";
import { communicationLanguageNames, isCommunicationLocale } from "@/lib/i18n/config";
import { rateLimit } from "@/lib/security/rate-limit";
import { renderingIsFaithful } from "@/lib/translation/faithfulness";

import {
  needsTranslation,
  resolveViewerText,
  type TranslationUnavailableReason,
  type ViewerText,
} from "./translation";

/**
 * MULTILINGUAL WORK COMMUNICATION — the READ side (owner P0, 2026-09-17).
 *
 * Renders a conversation in the VIEWER's language without a second message
 * model, a second translation model or a stored translation:
 *
 *   author writes in own language → `conversation_messages.body` +
 *   `original_language` (stamped by the ONE send action) → this resolver
 *   asks the EXISTING AI runtime to translate the body for the viewer's
 *   locale → the viewer reads the translation with the original one tap
 *   away → the viewer replies in their own language → the author reads that
 *   reply the same way.
 *
 * WHAT GUARDS IT. `runAiAgent("translation_copy")` routes the task
 * `translate_message` through `lib/ai/runtime`: the translation provider first when the operator
 * enabled it (the provider's enable flag + its key), the LLM tier otherwise,
 * and ALWAYS through the data-egress gate — a message is SENSITIVE_FREE_TEXT,
 * so no external provider receives it unless `AI_EGRESS_GRANTS` carries an
 * owner grant scoped to `translate_message`. Without the grant the outcome is
 * not a suggestion, the run is audited as blocked in `ai_runs`, and the viewer
 * sees the original with a language badge. Nothing here can fabricate.
 *
 * WHAT BOUNDS IT. Per page load at most `MAX_PER_READ` messages are
 * translated (the newest first — a thread's tail is what a person is reading);
 * per viewer a rate cap holds a chat from becoming a batch API; a small
 * in-process cache keyed by message id + body + target locale means a thread
 * re-opened on the same instance costs nothing. Doctrine §2 keeps the
 * translation OUT of the database: it is a rendering, not a record.
 *
 * Messages past the provider's input limit are shown in full as originals.
 * Before showing a translation, check its numeric sequence and selected
 * currency and contract terms. If the check fails, show the original with
 * a failed translation state and keep the rejected text out of the cache.
 *
 * AUTHORITY is unchanged: the caller passes messages it already read under
 * the conversation's RLS (participants only); this module reads nothing.
 */

export interface TranslatableMessage {
  readonly id: string;
  readonly body: string;
  readonly original_language?: string | null;
  /** Who wrote it. A viewer is never shown a rendering of their OWN words —
   *  they know what they wrote, and translating it spends a provider call for
   *  nothing (owner order 2026-10-01: never translate what is not needed). */
  readonly author_id?: string | null;
}

const MAX_PER_READ = 12;
const RATE = { limit: 120, windowMs: 60 * 60 * 1000 } as const;
const CACHE_MAX = 2000;

type Cached = { readonly text: string; readonly provider: string } | null;
const cache = new Map<string, Cached>();

function cacheKey(m: TranslatableMessage, target: string): string {
  // The body is part of the key so an edited message never serves a stale
  // rendering; ids are uuids, so the key stays bounded.
  return `${m.id}:${target}:${m.body.length}:${hash(m.body)}`;
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function remember(key: string, value: Cached): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

type TranslateResult =
  | { readonly ok: true; readonly value: NonNullable<Cached> }
  | { readonly ok: false; readonly reason: TranslationUnavailableReason };

/** The target and source named in words for the model. The request-level
 *  `locale` hint below covers the routed UI locales only, so a Georgian or
 *  Ukrainian reader (communication-only languages) would otherwise be asked for "en" — the
 *  context line makes the target unambiguous for EVERY communication language.
 *  Codes outside the set are passed as codes (never guessed into a name). */
function translationContext(target: string, source: string | null | undefined): string {
  const name = (code: string): string =>
    isCommunicationLocale(code) ? `${communicationLanguageNames[code]} (${code})` : code;
  const from = source ? ` from ${name(source)}` : "";
  return `work message between colleagues — translate it${from} into ${name(target)}; keep the meaning exact`;
}

/**
 * In-flight de-duplication: two renders (a double page load, a refocus refresh,
 * two tabs of the same viewer) that ask for the same message in the same
 * language at the same moment share ONE provider call. In-memory only — a
 * translation is a rendering, never stored.
 */
const inFlight = new Map<string, Promise<TranslateResult>>();

/**
 * Do not hammer a provider that said no. Measured in production 2026-10-01: a
 * thread re-render (focus refresh, second tab, page reload) re-asked for every
 * foreign message, each failure was retried, and the burst itself kept the
 * provider's quota exhausted: 42 of 58 calls in three minutes were 429s.
 *   - a QUOTA answer (429 / RESOURCE_EXHAUSTED) opens a short instance-wide
 *     cooldown during which no new provider call is made (originals show, the
 *     next render after the cooldown tries again);
 *   - any other failure is remembered per message for a few seconds.
 * In-memory only; nothing is stored.
 */
const QUOTA_COOLDOWN_MS = 60_000;
const FAILURE_MEMO_MS = 20_000;
let quotaCooldownUntil = 0;
const failedUntil = new Map<string, number>();

export function isQuotaRefusal(detail: string | undefined): boolean {
  return /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(detail ?? "");
}

/** One message → one runtime call, or the cache, or the call already in flight. Never throws. */
function translateOne(
  m: TranslatableMessage,
  viewerLocale: string,
): Promise<TranslateResult> {
  const key = cacheKey(m, viewerLocale);
  const cached = cache.get(key);
  if (cached) return Promise.resolve({ ok: true, value: cached });
  const pending = inFlight.get(key);
  if (pending) return pending;
  const now = Date.now();
  if (now < quotaCooldownUntil || (failedUntil.get(key) ?? 0) > now) {
    return Promise.resolve({ ok: false, reason: "failed" });
  }
  const run = translateWithRetry(m, viewerLocale, key).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, run);
  return run;
}

async function translateWithRetry(
  m: TranslatableMessage,
  viewerLocale: string,
  key: string,
): Promise<TranslateResult> {
  const first = await translateOnce(m, viewerLocale, key);
  if (first.ok || first.reason !== "transient") {
    if (!first.ok && first.reason === "failed") failedUntil.set(key, Date.now() + FAILURE_MEMO_MS);
    return first.ok ? first : { ok: false, reason: first.reason };
  }
  // The provider said "busy" (HTTP 503 UNAVAILABLE / 429) — measured
  // 2026-09-28: Gemini answered "high demand" in 0.7–2.6 s. ONE short retry;
  // a timeout is not retried here (the runtime already retried it once).
  await new Promise((resolve) => setTimeout(resolve, TRANSIENT_RETRY_DELAY_MS));
  if (Date.now() < quotaCooldownUntil) return { ok: false, reason: "failed" };
  const second = await translateOnce(m, viewerLocale, key);
  if (second.ok) return second;
  failedUntil.set(key, Date.now() + FAILURE_MEMO_MS);
  return { ok: false, reason: second.reason === "transient" ? "failed" : second.reason };
}

/** A provider refusal that is about load, not about the request. */
export function isTransientProviderRefusal(reason: string, detail: string | undefined): boolean {
  if (reason !== "provider_error") return false;
  return /\b(503|429)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand/i.test(detail ?? "");
}

const TRANSIENT_RETRY_DELAY_MS = 1200;
const MAX_SOURCE_LENGTH = 8000;

/** Answers that will repeat for every message of this read — a refusal, not a failure. */
const REFUSAL_REASONS: ReadonlySet<string> = new Set([
  "route_blocked",
  "no_api_key",
  "budget_exceeded",
  "unsupported",
  "invalid_input",
]);

async function translateOnce(
  m: TranslatableMessage,
  viewerLocale: string,
  key: string,
): Promise<TranslateResult | { ok: false; reason: "transient" }> {
  try {
    // No configured provider may receive a message body right now (grant
    // suspended / only external providers): the gate would refuse every
    // message of this read. Decline with zero ledger IO (audit 2026-10-16).
    // The same answer for a language the only engine does not have, and while
    // an engine that just timed out rests.
    const languages = { source: m.original_language, target: viewerLocale };
    if (!(await aiTaskServableNow("translate_message", languages))) {
      return { ok: false, reason: "declined" };
    }
    const outcome = await runAiAgent(
      "translation_copy",
      {
        canonicalMessage: m.body,
        locale: viewerLocale,
        context: translationContext(viewerLocale, m.original_language),
      },
      {
        locale: aiLocaleFor(viewerLocale),
        language: m.original_language ?? undefined,
        // A LABEL for the audit row — never the text, never the people.
        inputSource: "conversation_message",
        maxOutputTokens: 600,
      },
    );
    if (outcome.status === "needs_review" && !REFUSAL_REASONS.has(outcome.reason)) {
      // The provider was asked and could not answer (busy, timed out,
      // off-shape). That is a FAILURE, not a refusal: it must not stop the
      // rest of the thread the way a closed gate does.
      if (outcome.reason === "provider_error" && isQuotaRefusal(outcome.detail)) {
        quotaCooldownUntil = Date.now() + QUOTA_COOLDOWN_MS;
        return { ok: false, reason: "failed" };
      }
      return isTransientProviderRefusal(outcome.reason, outcome.detail)
        ? { ok: false, reason: "transient" }
        : { ok: false, reason: "failed" };
    }
    if (outcome.status !== "suggestion") {
      // Blocked by the egress gate or disabled: the original stands. Not
      // cached — a grant can arrive at any time.
      return { ok: false, reason: "declined" };
    }
    const text = (outcome.value as { data?: { localized_copy?: unknown } }).data?.localized_copy;
    const value: Cached =
      typeof text === "string" && text.trim().length > 0
        ? { text: text.trim(), provider: outcome.provider }
        : null;
    if (!value) return { ok: false, reason: "failed" };
    // A lost or changed number, or a dropped money unit / contract word, is
    // not a translation of what was agreed: the original stands.
    if (!renderingIsFaithful(m.body, value.text)) return { ok: false, reason: "failed" };
    remember(key, value);
    return { ok: true, value };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/**
 * The whole thread for one viewer. Returns one `ViewerText` per message, in
 * the input order; messages already in the viewer's language, and anything
 * beyond the bounds above, come back as the original.
 */
export async function resolveViewerTexts(
  messages: readonly TranslatableMessage[],
  viewerLocale: string,
  viewerId: string,
): Promise<ReadonlyMap<string, ViewerText>> {
  const out = new Map<string, ViewerText>();
  const original = (
    m: TranslatableMessage,
    translation: Cached = null,
    unavailable: TranslationUnavailableReason | null = null,
  ) =>
    resolveViewerText({
      body: m.body,
      originalLanguage: m.original_language ?? null,
      viewerLocale,
      translation,
      unavailable,
    });

  const candidates = messages.filter(
    (m) =>
      m.author_id !== viewerId &&
      m.body.length <= MAX_SOURCE_LENGTH &&
      needsTranslation({ body: m.body, originalLanguage: m.original_language ?? null, viewerLocale }),
  );
  // Newest first: the tail of the thread is what the reader is looking at.
  const chosen = candidates.slice(-MAX_PER_READ);
  const chosenIds = new Set(chosen.map((m) => m.id));

  for (const m of messages) {
    // The viewer's own words are shown as written — no badge, no call.
    if (m.author_id === viewerId) {
      out.set(m.id, resolveViewerText({ body: m.body, originalLanguage: viewerLocale, viewerLocale }));
      continue;
    }
    // Same-language and unknown-language messages resolve to their own
    // state; a foreign message beyond the per-read bound is honestly
    // "not attempted".
    if (!chosenIds.has(m.id)) out.set(m.id, original(m, null, "not_attempted"));
  }

  // Cached renderings cost nothing and are not rate-limited.
  const uncached: TranslatableMessage[] = [];
  for (const m of chosen) {
    const key = cacheKey(m, viewerLocale);
    if (cache.has(key)) out.set(m.id, original(m, cache.get(key) ?? null));
    else uncached.push(m);
  }
  if (uncached.length === 0) return out;

  const limited = rateLimit({ name: "message_translation", key: viewerId, ...RATE });
  if (limited.limited) {
    for (const m of uncached) out.set(m.id, original(m, null, "rate_limited"));
    return out;
  }

  // A few at a time: a thread of forty foreign messages must not open forty
  // vendor calls at once.
  const CONCURRENCY = 4;
  // A refusal is about the LANGUAGE pair: an engine without Georgian may still
  // serve the Lithuanian message below it.
  const declined = new Set<string | null>();
  const languageOf = (m: TranslatableMessage) => m.original_language ?? null;
  for (let i = 0; i < uncached.length; i += CONCURRENCY) {
    const batch = uncached.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map((m): Promise<TranslateResult> =>
        declined.has(languageOf(m))
          ? Promise.resolve({ ok: false, reason: "declined" })
          : translateOne(m, viewerLocale),
      ),
    );
    batch.forEach((m, j) => {
      const r = results[j];
      out.set(m.id, r.ok ? original(m, r.value) : original(m, null, r.reason));
      // The gate said no once; it will say no to the rest of this language too.
      if (!r.ok && r.reason === "declined") declined.add(languageOf(m));
    });
  }
  return out;
}

/** Test seam: forget every cached rendering. */
export function __clearTranslationCache(): void {
  cache.clear();
  inFlight.clear();
  failedUntil.clear();
  quotaCooldownUntil = 0;
}
