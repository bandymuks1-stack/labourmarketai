import { restoreIntentTokens, type RedactedSentence } from "./intent-sentence-redaction";
import { INTENT_REGISTRY, type RoutedIntent } from "@/lib/conversation/intent-registry";

/**
 * MULTI-STEP UNDERSTANDING — one sentence, an ordered plan (owner 2026-10-14
 * §4: "kelių žingsnių įrankių naudojimą pirmiausia užbaik per jau veikiančią
 * Gemini infrastruktūrą … naudok esamus įgaliojimus, ribok sąnaudas ir
 * reikalauk patvirtinimo rizikingiems veiksmams").
 *
 * WITHIN THE EXISTING GRANT. The model already receives the sentence, the
 * locale, the coarse identity and the intent catalogue (task
 * `propose_conversation_intent`). A plan adds NOTHING to what leaves the
 * platform: it is the same single call, answered with up to three catalogue
 * ids instead of one. Tool RESULTS never go back to the model — the product
 * runs each step itself, under the person's own permissions.
 *
 * WITHIN THE EXISTING AUTHORITY. Every step is an id the registry already
 * owns, run by the SAME handler the deterministic path runs. The rule is
 * deliberately narrow:
 *   - 2–3 distinct steps;
 *   - every step is a READ, except that the LAST may be a WRITE — and a write
 *     handler only opens the existing draft → confirm card; nothing is saved
 *     until the person confirms it;
 *   - no ROUTE step (it navigates away and would strand the rest) and no
 *     BLOCKED step.
 * Anything else is not a plan, and the caller falls back to one intent.
 *
 * THE PERSON'S OWN WORDS. Each step's label is a span copied verbatim out of
 * the person's sentence — accepted only if it really occurs there — so the
 * plan reads back what they asked, in their language, without a new
 * vocabulary. A span that does not occur is dropped (label null → the surface
 * shows a neutral "step n of N").
 *
 * Pure: no IO, no clock, no model call.
 */
export const PLAN_MAX_STEPS = 3;
export const PLAN_LABEL_MAX = 60;

export type PlanStep = { readonly intent: RoutedIntent; readonly label: string | null };

function isRouted(v: unknown): v is RoutedIntent {
  return typeof v === "string" && v !== "unknown" && Object.prototype.hasOwnProperty.call(INTENT_REGISTRY, v);
}

function ownWords(words: unknown, sentence: string, redacted?: RedactedSentence): string | null {
  if (typeof words !== "string") return null;
  const span = words.trim();
  if (span.length < 2 || span.length > PLAN_LABEL_MAX) return null;
  // The model only saw the redacted sentence. Restore each copied span here,
  // beside the caller, before comparing it with the original. Never turn
  // an invented span or a truncated project name into a step label.
  if (redacted && !redacted.text.toLowerCase().includes(span.toLowerCase())) return null;
  const label = redacted ? restoreIntentTokens(span, redacted.tokens) : span;
  if (label.length < 2 || label.length > PLAN_LABEL_MAX) return null;
  if (sentence.includes(label)) return label;
  // A change in casing by the provider must not rewrite the person's words.
  // Case conversion can alter Unicode length. Never return an unchecked slice.
  const key = label.toLowerCase();
  const start = sentence.toLowerCase().indexOf(key);
  if (start < 0) return null;
  const original = sentence.slice(start, start + label.length);
  return original.toLowerCase() === key ? original : null;
}

/** A valid ordered plan, or null when the proposal is not one. */
export function validatePlan(raw: unknown, sentence: string, redacted?: RedactedSentence): PlanStep[] | null {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > PLAN_MAX_STEPS) return null;
  const steps: PlanStep[] = [];
  const seen = new Set<string>();
  for (const [i, item] of raw.entries()) {
    const intent = (item as { intent?: unknown } | null)?.intent;
    if (!isRouted(intent) || seen.has(intent)) return null;
    seen.add(intent);
    const access = INTENT_REGISTRY[intent].access;
    const last = i === raw.length - 1;
    if (access === "read" || (access === "write" && last)) {
      steps.push({ intent, label: ownWords((item as { words?: unknown }).words, sentence, redacted) });
      continue;
    }
    return null;
  }
  return steps;
}
