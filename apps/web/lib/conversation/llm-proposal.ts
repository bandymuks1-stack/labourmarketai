"use server";

import "server-only";

import { runAiAgent } from "@/lib/ai/run-agent-server";
import { aiLocaleFor } from "@/lib/ai/runtime/types";
import { CONVERSATION_INTENT_SENTENCE_MAX } from "@/lib/ai/registry/agents/conversation-intent";
import { rateLimit } from "@/lib/security/rate-limit";
import { createClient } from "@/lib/supabase/server";

import { intentCatalogueFor } from "@/lib/conversation/intent-catalogue";
import { redactIntentSentence, restoreIntentTokens } from "@/lib/conversation/intent-sentence-redaction";
import { validatePlan } from "@/lib/conversation/intent-plan";
import { INTENT_REGISTRY, type RoutedIntent } from "@/lib/conversation/intent-registry";
import {
  unsupportedReasonForAiOutcome,
  type Understanding,
} from "@/lib/conversation/utterance-understanding";

/**
 * THE MODEL HALF OF UNDERSTANDING (owner approval 2026-09-05 "GEMINI
 * CONVERSATION NLU EGRESS"; contract widened by owner approval 2026-09-10).
 *
 * ── What changed, and why it had to ───────────────────────────────────────
 * v1 could answer only with an OPERATIONAL INTENT ID. `INTENT_REGISTRY`
 * therefore defined the limit of what a human was allowed to MEAN: a
 * company's name, a question, a correction all had to come back as either a
 * wrong operation or `unknown`. This returns the same typed `Understanding`
 * union the deterministic layer produces, so a message can be understood as a
 * NAME, a QUESTION or a CORRECTION without an operation being invented for it.
 *
 * ── What did NOT change ───────────────────────────────────────────────────
 * The agent key, the task type and the prompt-registry entry keep their names
 * — the owner's egress grant is scoped to `tasks: ["propose_conversation_intent"]`,
 * and renaming it would silently widen a data-protection decision.
 *
 * Nor does the model gain any authority. `intent` is still re-validated
 * against `INTENT_REGISTRY` here, and it is READ ONLY FOR `kind: "action"` —
 * a model cannot smuggle an operation in behind a `question`. Every write
 * still goes prepare → dispatcher (held roles, zod, one-time token) →
 * executor → RPC. A `reference` resolves against the caller's own authorized
 * context in the product, never here. Nothing in this module writes,
 * dispatches or reads canonical state.
 *
 * ── Vendor neutrality ─────────────────────────────────────────────────────
 * This calls `runAiAgent`, which routes by TASK through the cost-aware chain
 * (`lib/ai/runtime/task-routing.ts` → `provider-chain.ts`): free-local first,
 * then free-tier, then paid, with the privacy veto applied before health.
 * No provider is named here and none may be. Which model answers is a
 * configuration and grant decision, not a property of this contract.
 *
 * ── What leaves the platform ──────────────────────────────────────────────
 * The sentence AFTER `redactIntentSentence` (names, contacts, ids and numbers
 * replaced by opaque tokens; not sent when it cannot be cleaned), the locale,
 * the coarse identity and the intent catalogue (ids + hints). No profile id travels to the audit row either — the run is
 * attributed to the surface, not to the person.
 */

const RATE_LIMIT = { limit: 30, windowMs: 10 * 60 * 1000 } as const;

function isRoutedIntent(v: unknown): v is RoutedIntent {
  return (
    typeof v === "string" &&
    v !== "unknown" &&
    Object.prototype.hasOwnProperty.call(INTENT_REGISTRY, v)
  );
}

/** A short, bounded span the model copied out of the person's own sentence. */
function cleanReference(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim().slice(0, 80);
  return trimmed.length > 0 ? trimmed : null;
}

export async function proposeUnderstandingAction(input: {
  sentence: string;
  locale: string;
  identity: "person" | "company";
}): Promise<Understanding> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "unsupported", reason: "unauthenticated", source: "model" };

  const sentence = String(input.sentence ?? "")
    .trim()
    .slice(0, CONVERSATION_INTENT_SENTENCE_MAX);
  if (sentence.length < 2) return { kind: "unsupported", reason: "empty", source: "model" };

  // Bounded per person: a chat is not a batch API, and every run is a vendor
  // call under the owner's grant.
  const limited = rateLimit({
    name: "conversation_intent_proposal",
    key: user.id,
    limit: RATE_LIMIT.limit,
    windowMs: RATE_LIMIT.windowMs,
  });
  if (limited.limited) return { kind: "unsupported", reason: "rate_limited", source: "model" };

  const locale = aiLocaleFor(input.locale);
  const identity = input.identity === "company" ? "company" : "person";

  // OWNER DECISION 2026-11-22: personal data never leaves with the sentence.
  // Names, contacts, ids and numbers become opaque tokens; a sentence that
  // cannot be cleaned safely is not sent at all.
  const redacted = redactIntentSentence(sentence);
  if (!redacted) return { kind: "unsupported", reason: "not_understood", source: "model" };

  try {
    const outcome = await runAiAgent(
      "conversation_intent",
      { sentence: redacted.text, locale, identity, intents: intentCatalogueFor(identity) },
      {
        locale,
        // A LABEL for the audit row — never the sentence, never the person.
        inputSource: "conversation_sentence",
        maxOutputTokens: 200,
      },
    );
    if (outcome.status !== "suggestion") {
      // THE STATE IS NAMED, NOT COLLAPSED (owner program 2026-09-23): "not
      // switched on", "allowance spent" and "vendor fault" are three different
      // things to tell a person, and none of them is "I did not understand".
      return {
        kind: "unsupported",
        reason: unsupportedReasonForAiOutcome(outcome),
        source: "model",
      };
    }
    const envelope = outcome.value as {
      confidence?: "low" | "medium" | "high";
      data?: { kind?: unknown; intent?: unknown; reference?: unknown; steps?: unknown };
    };
    const kind = envelope.data?.kind;
    const copied = cleanReference(envelope.data?.reference);
    // The model saw tokens only; the person's own characters come back here.
    const reference = copied === null ? null : restoreIntentTokens(copied, redacted.tokens);

    switch (kind) {
      case "action": {
        // THE CONSTRAINT, unchanged: only an id the product already has.
        // Anything else — a new name, a typo, a merged id — is "not
        // understood", never a guess.
        const proposed = envelope.data?.intent;
        if (!isRoutedIntent(proposed)) {
          return { kind: "unsupported", reason: "not_understood", source: "model" };
        }
        // Low confidence on an ACTION is not an action. An operation is the
        // one kind where being wrong costs the person something.
        if (envelope.confidence !== "high" && envelope.confidence !== "medium") {
          return { kind: "unsupported", reason: "not_understood", source: "model" };
        }
        // ONE SENTENCE, AN ORDERED PLAN (owner 2026-10-14 §4). Same call,
        // same grant; accepted only inside lib/conversation/intent-plan.ts's
        // rule (reads, at most one write as the last step). Anything else is
        // the single intent, exactly as before.
        const plan = validatePlan(envelope.data?.steps, sentence, redacted);
        if (plan && plan[0].intent === proposed) return { kind: "plan", steps: plan, source: "model" };
        return { kind: "intent", intent: proposed, score: 0, source: "model" };
      }
      case "reference":
        // A name. It is resolved against the caller's own world by the
        // product — the model's only job was to notice it is a name.
        return {
          kind: "reference",
          text: reference ?? sentence,
          score: 0,
          suppressed: null,
          source: "model",
        };
      case "question":
        return { kind: "question", text: sentence, reference, source: "model" };
      case "clarification":
        return { kind: "clarification", text: sentence, source: "model" };
      default:
        return { kind: "unsupported", reason: "not_understood", source: "model" };
    }
  } catch {
    // A thrown runtime is our fault, never the sentence's.
    return { kind: "unsupported", reason: "ai_temporarily_unavailable", source: "model" };
  }
}
