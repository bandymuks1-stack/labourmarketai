import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { conversationIntentEntry, conversationIntentInputSchema, conversationIntentOutputSchema } from "@/lib/ai/registry/agents/conversation-intent";
import { AI_EGRESS_GRANTS, egressPermitted } from "@/lib/ai/runtime/data-egress";
import { TASK_SENSITIVITY } from "@/lib/ai/runtime/data-sensitivity";
import { AGENT_TASK_TYPES, TASK_POLICIES } from "@/lib/ai/runtime/task-routing";

import { INTENT_HINTS, intentCatalogue } from "./intent-catalogue";
import { INTENT_REGISTRY } from "./intent-registry";

/**
 * Owner approval 2026-09-05 — "GEMINI CONVERSATION NLU EGRESS". The
 * deterministic router stays the floor; Gemini may PROPOSE only an existing
 * canonical intent for a sentence the router could not read; the proposal
 * runs the same handler; authorization, dispatcher and executors are
 * untouched; the grant is dated, sourced, least-privilege (ONE task),
 * auditable and revocable (delete the row).
 */
const ROOT = join(__dirname, "..", "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const CHAT = read("components/app/conversation/chat/conversation-chat.tsx");
const ACTION = read("lib/conversation/llm-proposal.ts");
const GEMINI = { id: "gemini", locality: "cloud", costClass: "paid" } as const;

describe("the proposer is confined to the product's existing intents", () => {
  it("every routed intent has exactly one hint, and the catalogue carries ids + hints only", () => {
    const ids = Object.keys(INTENT_REGISTRY).sort();
    expect(Object.keys(INTENT_HINTS).sort()).toEqual(ids);
    for (const row of intentCatalogue()) {
      expect(Object.keys(row).sort()).toEqual(["hint", "id"]);
      expect(row.hint.length).toBeGreaterThan(8);
      expect(row.hint).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
    }
  });

  it("the input contract admits the sentence, locale, identity and catalogue — nothing else", () => {
    const ok = conversationIntentInputSchema.safeParse({ sentence: "kas dirba rytoj?", locale: "lt", identity: "company", intents: intentCatalogue() });
    expect(ok.success).toBe(true);
    const widened = conversationIntentInputSchema.safeParse({ sentence: "x y", locale: "lt", identity: "company", intents: intentCatalogue(), workerName: "Jonas" });
    expect(widened.success).toBe(false);
  });

  it("the prompt shows a complete single-action envelope when no information is missing", () => {
    const exampleLine = conversationIntentEntry.system.split("\n").at(-1)!;
    const example = conversationIntentOutputSchema.parse(JSON.parse(exampleLine));
    expect(example.data).toEqual({ kind: "action", intent: "documents" });
    expect(INTENT_REGISTRY).toHaveProperty("documents");
    const { missing_information, ...incomplete } = example;
    expect(missing_information).toEqual([]);
    expect(conversationIntentOutputSchema.safeParse(incomplete).success).toBe(false);
  });

  it("the output carries a KIND, an optional catalogue id and nothing else", () => {
    const base = { suggestion: true, agent: "conversation_intent", confidence: "high", evidence_refs: [], missing_information: ["project"], needs_human_review: false, blocked_claims: [] };
    const ok = (data: unknown) => conversationIntentOutputSchema.safeParse({ ...base, data }).success;
    // An action still carries exactly one catalogue id.
    expect(ok({ kind: "action", intent: "who-available", alternatives: [] })).toBe(true);
    expect(ok({ kind: "action", intent: "who-available", alternatives: ["a", "b", "c"] })).toBe(false);
    // THE WIDENING: the four non-operational kinds are now representable.
    expect(ok({ kind: "reference", reference: "Baltic Staffing Group" })).toBe(true);
    expect(ok({ kind: "question", reference: "Nonstop Group" })).toBe(true);
    expect(ok({ kind: "clarification" })).toBe(true);
    expect(ok({ kind: "unsupported" })).toBe(true);
    // Still strict: an invented kind, or any field outside the contract, is
    // a schema failure and never a quiet widening.
    expect(ok({ kind: "execute", intent: "who-available" })).toBe(false);
    expect(ok({ kind: "action", intent: "who-available", reply: "Done!" })).toBe(false);
    expect(ok({ kind: "question", answer: "It is a staffing agency in Riga." })).toBe(false);
    // The kind is REQUIRED — a v1-shaped answer must not silently pass as an
    // action, because v1 could not tell an action from a name.
    expect(ok({ intent: "who-available", alternatives: [] })).toBe(false);
    // MULTI-STEP (2026-10-14): an action MAY carry an ordered plan of 2–3
    // catalogue ids with the person's own words — strict, bounded.
    expect(ok({ kind: "action", intent: "figures", steps: [{ intent: "figures", words: "my week" }, { intent: "projects" }] })).toBe(true);
    expect(ok({ kind: "action", intent: "figures", steps: [{ intent: "figures" }] })).toBe(false);
    expect(ok({ kind: "action", intent: "figures", steps: [{ intent: "a" }, { intent: "b" }, { intent: "c" }, { intent: "d" }] })).toBe(false);
    expect(ok({ kind: "action", intent: "figures", steps: [{ intent: "figures", run: true }, { intent: "projects" }] })).toBe(false);
  });

  it("EMPTY IS ABSENT: null fields and an empty plan are 'not given', nothing else widens (Cloudflare Gemma 4, 2026-11-22)", () => {
    // Verbatim replies from @cf/google/gemma-4-26b-a4b-it to ONE real
    // production request; three failed the strict schema before this change.
    const replies = [
      '{"suggestion":true,"agent":"conversation_intent","confidence":"medium","evidence_refs":[],"missing_information":["work","order","company"],"needs_human_review":false,"blocked_claims":[],"data":{"kind":"action","intent":"offer-capacity","alternatives":["offer-value"],"steps":[]}}',
      '{"suggestion":true,"agent":"conversation_intent","confidence":"medium","evidence_refs":[],"missing_information":["project","order","company"],"needs_human_review":false,"blocked_claims":[],"data":{"kind":"action","intent":"offer-capacity","alternatives":["offer-value"],"reference":null}}',
      '{"suggestion":true,"agent":"conversation_intent","confidence":"medium","evidence_refs":[],"missing_information":["order","company"],"needs_human_review":false,"blocked_claims":[],"data":{"kind":"action","intent":"offer-capacity","alternatives":["offer-value"],"reference":"[[0]] tik [[1]] užsakymu iš [[2]]","steps":[]}}',
      '{"suggestion":true,"agent":"conversation_intent","confidence":"high","evidence_refs":[],"missing_information":["skill","order","company"],"needs_human_review":false,"blocked_claims":[],"data":{"kind":"question","reference":"[[0]] [[1]] [[2]]"}}',
    ];
    for (const r of replies) expect(conversationIntentOutputSchema.safeParse(JSON.parse(r)).success, r).toBe(true);

    const base = { suggestion: true, agent: "conversation_intent", confidence: "high", evidence_refs: [], missing_information: [], needs_human_review: false, blocked_claims: [] };
    const ok = (data: unknown) => conversationIntentOutputSchema.safeParse({ ...base, data }).success;
    expect(ok({ kind: "unsupported", intent: null, alternatives: null, reference: null, steps: null })).toBe(true);
    expect(ok({ kind: "action", intent: "figures", steps: [] })).toBe(true);
    // Still strict where it matters.
    expect(ok({ kind: "action", intent: "figures", steps: [{ intent: "figures" }] })).toBe(false);
    expect(ok({ kind: "action", intent: "", steps: [] })).toBe(false);
    expect(ok({ kind: "question", reference: "" })).toBe(false);
    expect(ok({ kind: "action", intent: "figures", answer: null })).toBe(false);
    expect(ok({ kind: null })).toBe(false);
  });

  it("the server action re-validates against the registry, needs a signed-in user, is rate-limited, and never writes or dispatches", () => {
    expect(ACTION.startsWith('"use server";')).toBe(true);
    expect(ACTION).toContain("supabase.auth.getUser()");
    expect(ACTION).toContain('reason: "unauthenticated"');
    expect(ACTION).toContain('name: "conversation_intent_proposal"');
    expect(ACTION).toContain("Object.prototype.hasOwnProperty.call(INTENT_REGISTRY, v)");
    expect(ACTION).toContain('reason: "not_understood"');
    expect(ACTION).toContain('inputSource: "conversation_sentence"');
    expect(ACTION).not.toMatch(/profileId/);
    expect(ACTION).not.toMatch(/dispatchWorkerAction|prepareConfirmationAction|\.rpc\(|\.from\(|\.insert\(|\.update\(/);
  });

  it("an id is read ONLY for an action — a question cannot smuggle an operation", () => {
    // The registry re-validation happens inside `case "action"`, so no other
    // kind can reach it. If the switch is ever flattened, this fails.
    const actionCase = ACTION.slice(ACTION.indexOf('case "action"'), ACTION.indexOf('case "reference"'));
    expect(actionCase).toContain("isRoutedIntent");
    for (const other of ['case "question"', 'case "clarification"']) {
      const start = ACTION.indexOf(other);
      const body = ACTION.slice(start, start + 260);
      expect(body, `${other} must not resolve an intent id`).not.toContain("isRoutedIntent");
    }
  });

  it("no provider is named in the understanding CODE — routing is by task", () => {
    // The whole point of the vendor-neutral seam: this file must not know
    // which model answers. It calls `runAiAgent` with a TASK.
    //
    // Comments are stripped first, deliberately. The header cites the owner's
    // grant by its recorded name ("GEMINI CONVERSATION NLU EGRESS") and must
    // keep doing so — that is the audit trail for a data-protection decision.
    // What may not exist is a vendor in the executable path. An earlier draft
    // of this assertion scanned the raw file and failed on the citation,
    // which would have pushed a future author to delete the provenance.
    const code = ACTION.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).toContain("runAiAgent");
    for (const vendor of ["gemini", "openai", "anthropic", "claude", "gpt-", "grok", "qwen", "mistral", "groq"]) {
      expect(code.toLowerCase(), `the action names ${vendor} in code`).not.toContain(vendor);
    }
  });
});

describe("the runtime side: one task, one grant, least privilege", () => {
  it("the agent is registered on its own task, classed as unbounded free text", () => {
    expect(AGENT_TASK_TYPES.conversation_intent).toBe("propose_conversation_intent");
    expect(TASK_SENSITIVITY.propose_conversation_intent).toBe("SENSITIVE_FREE_TEXT");
    const policy = TASK_POLICIES.propose_conversation_intent;
    expect(policy.allowedFields).toEqual(["sentence", "locale", "identity", "intent_catalogue"]);
    expect(policy.prohibitedFields).toEqual(expect.arrayContaining(["worker_profile", "journal_entry_text", "full_cv", "email", "phone"]));
    expect(policy.preferredTier).toBe("low_cost");
    expect(policy.maxEstimatedCostUsd).toBeLessThanOrEqual(0.01);
    expect(conversationIntentEntry.agent).toBe("conversation_intent");
  });

  it("the grant table holds exactly the owner's dated, sourced, task-scoped Gemini grant", () => {
    // 2026-09-17 (RED-2): a second Gemini row exists for `translate_message`;
    // it is pinned in lib/guards/ai-data-egress.test.ts. THIS row is unchanged.
    // 2026-11-22: a third row, Cloudflare for this same task (free-tier-chain.test.ts).
    expect(AI_EGRESS_GRANTS).toHaveLength(3);
    const g = AI_EGRESS_GRANTS[0];
    expect(g.provider).toBe("gemini");
    expect(g.maxSensitivity).toBe("SENSITIVE_FREE_TEXT");
    expect(g.tasks).toEqual(["propose_conversation_intent"]);
    expect(g.grantedOn).toBe("2026-09-05");
    expect(g.basis).toMatch(/owner approval 2026-09-05/i);
    expect(g.basis).toMatch(/revocable/i);
  });

  it("the grant opens the gate for THAT task only — every other personal task stays refused for Gemini", () => {
    // Pinned with the paid-tier confirmation set; the closed default is pinned
    // in lib/guards/ai-data-egress.test.ts (owner 2026-10-15).
    process.env.AI_GEMINI_PAID_TIER_CONFIRMED = "1";
    onTestFinished(() => {
      delete process.env.AI_GEMINI_PAID_TIER_CONFIRMED;
    });
    expect(egressPermitted(GEMINI, "SENSITIVE_FREE_TEXT", AI_EGRESS_GRANTS, "propose_conversation_intent").permitted).toBe(true);
    expect(egressPermitted(GEMINI, "PERSONAL", AI_EGRESS_GRANTS, "extract_cv").permitted).toBe(false);
    expect(egressPermitted(GEMINI, "PERSONAL", AI_EGRESS_GRANTS, "normalize_work_scope").permitted).toBe(false);
    // `translate_message` is opened by its OWN owner row (RED-2, 2026-09-17),
    // not by this one — remove that row and this line flips back to false.
    expect(egressPermitted(GEMINI, "SENSITIVE_FREE_TEXT", AI_EGRESS_GRANTS, "translate_message").permitted).toBe(true);
    expect(egressPermitted(GEMINI, "PERSONAL", AI_EGRESS_GRANTS, "draft_follow_up").permitted).toBe(false);
    // a call that names no task gets no task-scoped grant (fail closed)
    expect(egressPermitted(GEMINI, "PERSONAL", AI_EGRESS_GRANTS).permitted).toBe(false);
    // PUBLIC never needed a grant and still does not
    expect(egressPermitted(GEMINI, "PUBLIC", AI_EGRESS_GRANTS, "explain_market_demand").permitted).toBe(true);
    // a free tier would still be capped, whatever the row says
    expect(egressPermitted({ ...GEMINI, costClass: "free_tier" }, "SENSITIVE_FREE_TEXT", AI_EGRESS_GRANTS, "propose_conversation_intent").permitted).toBe(false);
  });
});

describe("the chat: deterministic first, the proposer only for unknown, the same handlers, resolution in telemetry", () => {
  it("classifies deterministically, asks the proposer only when unknown, and runs the same dispatchIntent", () => {
    // The router reads the RAW sentence (`sent`), never the goal-composed one
    // — composing before classification would let an earlier turn's words
    // re-trigger an intent the person did not just state.
    const classify = CHAT.indexOf(
      "const { intent: routedIntent, score: routedScore } = classifyIntent(sent);",
    );
    const propose = CHAT.indexOf("proposeUnderstandingAction({ sentence: text, locale, identity })");
    expect(classify).toBeGreaterThan(-1);
    expect(propose).toBeGreaterThan(classify);
    // THREE TIERS, IN THIS ORDER (owner P0 §1, 2026-09-06). The router is
    // still the floor and still runs first; the ACTIVE GOAL is consulted
    // between it and the proposer, so a continuation ("Nuo spalio.") re-enters
    // the goal's own handler instead of spending a vendor call on a sentence
    // whose destination we already know.
    const goalAt = CHAT.indexOf("const turnKind = classifyTurn({");
    expect(goalAt).toBeGreaterThan(classify);
    expect(goalAt).toBeLessThan(propose);
    // The window grew with the widening: the answer is now a switch over the
    // typed union rather than one ternary.
    // Widened again 2026-10-14 for the `plan` case (multi-step).
    const flow = CHAT.slice(propose - 2600, propose + 3600);
    expect(flow).toContain('if (intent !== "unknown") {');
    expect(flow).toContain("dispatchIntent(intent, handlers, withTyping, fallback)");
    // THE WIDENING (2026-09-10): the answer is a typed union, so a message
    // may come back as a name, a question or a correction. Only `intent`
    // dispatches; low confidence on an action is handled server-side and
    // arrives as `unsupported`, never as a guess.
    expect(flow).toContain('case "intent":');
    expect(flow).toContain("dispatchIntent(res.intent, handlers, withTyping, fallback)");
    expect(flow).toContain('case "reference":');
    expect(flow).toContain("handleReference(res.text)");
    expect(flow).toContain('case "question":');
    expect(flow).toContain("handleQuestion(res.text, res.reference)");
    expect(flow).toContain('case "clarification":');
    // MULTI-STEP (2026-10-14): a plan runs its FIRST step through the same
    // dispatchIntent and offers the rest as ordered taps — never all at once.
    expect(flow).toContain('case "plan":');
    expect(flow).toContain("plan.answer(turn, proposeUnderstandingAction(");
    expect(flow).toContain("plan.start(turn, res.steps, {");
    expect(CHAT).toContain("plan.handlersFor(turn, step, handlersFor(words, step))");
    expect(CHAT).toContain("const withTyping = plan.typing(setTyping, turn)");
    expect(flow).toContain("run: (step, words) => dispatchIntent(step, modelHandlersFor(words ?? text, step), withTyping, fallback)");
    // Anything else still lands on the honest existing fallback.
    expect(flow).toContain('dispatchIntent("unknown", handlers, withTyping, fallback)');
    // never a second router, never a model call from the client
    expect(CHAT).not.toMatch(/from\s+["']@\/lib\/ai\//);
    expect(CHAT).not.toMatch(/runAiAgent/);
  });

  it("telemetry names the resolution (deterministic | goal | llm) and never the sentence", () => {
    // `goal` is its own value: a turn the router could not read but the
    // active goal could is a DIFFERENT event from one the router resolved,
    // and collapsing the two would hide how much work the goal layer does.
    expect(CHAT).toContain('trackResolution(intent, continuing ? "goal" : "deterministic")');
    // Every model-understood kind is recorded as `llm`, including the ones
    // that are NOT operations — otherwise the widening would look, in
    // telemetry, like the proposer had simply stopped answering.
    expect(CHAT).toContain('trackResolution(res.intent, "llm")');
    expect(CHAT).toContain('trackResolution("unknown", "llm")');
    const at = CHAT.indexOf("const trackResolution =");
    const body = CHAT.slice(at, at + 500);
    expect(body).toContain("role_context: roleContextNow, resolution");
    // the payload carries the id, the role and the resolution — no sentence field
    expect(body).not.toMatch(/\btext\s*[,}]|sentence\s*[:,]/);
  });
});
