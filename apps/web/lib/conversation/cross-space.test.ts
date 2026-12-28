/**
 * A REQUEST THAT BELONGS TO THE OTHER SPACE (decision 0034 rule 3, owner P0
 * 2026-11-24). Production: acting for an organization, "mano cv" was answered
 * with the organization's generic menu ("Galiu padėti su klientais … Ką
 * norėtumėte daryti?" + Pakviesti klientą / Kandidatai / Projektai).
 *
 * Each case runs the REAL router first, then the space reader, so a phrase
 * that stops routing to the intent fails here too.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { answerEmployerContact, createPlanContinuation, createTypingCue } from "@/components/app/conversation/chat/plan-continuation";
import { ConversationThread, type ThreadItem } from "@/components/app/conversation/chat/conversation-thread";
import type { ChoiceChip } from "@/components/app/conversation/chat/types";
import { validatePlan, type PlanStep } from "./intent-plan";
import type { WorkflowResult } from "@/lib/ai-workspace/workflow-contract";
import { dispatchIntent, INTENT_REGISTRY, type IntentHandlers } from "./intent-registry";
import { singleMatchNeedsChip, type TurnOrigin } from "./voice-turn-policy";
import type { WriteEmployerChatResult } from "./write-employer-chat-contract";
import { classifyIntent } from "./intent-router";
import { crossSpaceRequest, ORGANIZATION_HISTORY_PATH, PERSONAL_TARGET_PATH } from "./cross-space";

// The thread renders in Node. These plan choices are local buttons.
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));

function testIntentHandlers(overrides: Partial<IntentHandlers> = {}): IntentHandlers {
  const handlers = Object.fromEntries(Object.values(INTENT_REGISTRY).map(({ handler }) => [
    handler, overrides[handler] ?? (() => { throw new Error(`Unexpected handler: ${handler}`); }),
  ] as const));
  return handlers as IntentHandlers;
}

const WEB = join(__dirname, "..", "..");
const decide = (text: string, identity: "person" | "company", hasOrganization = true) =>
  crossSpaceRequest({ intent: classifyIntent(text).intent, text, identity, hasOrganization });

describe("acting for an organization, the person's own thing is said as theirs (LT/EN/PL)", () => {
  it.each([
    ["mano cv", "cv"],
    ["Mano CV", "cv"],
    ["my CV", "cv"],
    ["show my CV", "cv"],
    ["moje CV", "cv"],
    ["atsisiųsk mano CV", "cv"],
    ["mano žurnalas", "journal"],
    ["my journal", "journal"],
    ["mój dziennik", "journal"],
    ["mano kalendorius", "calendar"],
    ["my calendar", "calendar"],
    ["mój kalendarz", "calendar"],
    ["mano profilis", "profile"],
    ["my profile", "profile"],
    ["mój profil", "profile"],
  ])("%s → switch to the personal space and open %s", (text, target) => {
    expect(decide(text, "company")).toEqual({ kind: "to-personal", target });
  });

  it("the production sentence never reaches a handler (so never the generic menu)", () => {
    expect(classifyIntent("mano cv").intent).toBe("cv-choose");
    expect(decide("mano cv", "company")).toEqual({ kind: "to-personal", target: "cv" });
  });
});

describe("an unclear request asks ONE question with the real options", () => {
  it.each(["CV", "cv", "Parodyk Jono CV"])("%s in an organization → whose CV?", (text) => {
    expect(decide(text, "company")).toEqual({ kind: "ask-whose-cv" });
  });

  it("the organization's own record goes to its history, in the same space", () => {
    expect(decide("mūsų įmonės CV", "company")).toEqual({ kind: "organization-history" });
    expect(decide("our company CV", "company")).toEqual({ kind: "organization-history" });
  });
});

describe("an in-space request is unchanged", () => {
  it.each(["žurnalas", "komandos žurnalas", "team journal", "our calendar", "kalendorius", "kandidatai", "Surask kandidatus", "kandidato CV"])(
    "%s in an organization keeps its route",
    (text) => {
      expect(decide(text, "company")).toBeNull();
    },
  );

  it.each(["mano cv", "my journal", "mano kalendorius", "mój profil"])("%s in the personal space keeps its route", (text) => {
    expect(decide(text, "person")).toBeNull();
  });
});

describe("the reverse: an organization request in the personal space", () => {
  it.each(["Surask kandidatus", "invite a client", "pakviesk klientą"])("%s → the organization's space", (text) => {
    expect(decide(text, "person")).toEqual({ kind: "to-organization" });
  });

  it("without any organization the existing handler keeps its own answer", () => {
    expect(decide("Surask kandidatus", "person", false)).toBeNull();
  });
});

describe("the doors are real routes", () => {
  it.each(Object.entries(PERSONAL_TARGET_PATH))("%s → %s exists", (_target, path) => {
    const dir = path === "/cv" ? ["app", "[locale]", "cv"] : ["app", "[locale]", ...path.split("/").filter(Boolean)];
    expect(existsSync(join(WEB, ...dir, "page.tsx")), path).toBe(true);
  });

  it("the organization history exists", () => {
    expect(existsSync(join(WEB, "app", "[locale]", ...ORGANIZATION_HISTORY_PATH.split("/").filter(Boolean), "page.tsx"))).toBe(true);
  });
});

describe("the chat wires it at the one dispatch, through the existing switch", () => {
  const src = readFileSync(join(WEB, "components", "app", "conversation", "chat", "conversation-chat.tsx"), "utf8");

  it("every routed request passes the space check before a handler", () => {
    expect(src).toContain("const cross = crossSpaceRequest({ intent: routed, text: words, identity, hasOrganization });");
    // The deterministic route and the model's proposal both check first.
    expect(src).toMatch(/if \(crossSpaceAnswered\(intent\)\) return;\s*lastRoutedRef\.current = \{ intent, text \};\s*routedTextRef\.current = text;\s*dispatchIntent\(intent, handlers, withTyping, fallback\);/);
    expect(src).toMatch(/if \(crossSpaceAnswered\(res\.intent\)\) return;\s*dispatchIntent\(res\.intent, handlers, withTyping, fallback\);/);
    expect(src).toMatch(/plan\.start\(turn, res\.steps, \{\s*sentence: text,\s*locale,[\s\S]*?selected: user,\s*crossSpaceAnswered,/);
    expect(src).toMatch(/\(sent: string, originArg\?: unknown\) => \{\s*const turn = plan\.reset\(\);/);
    expect(src).toContain("useLayoutEffect(() => () => { plan.reset(); }, [plan, goalOwnerKey])");
    for (const [first, next, reads] of [["startAgenda", "startAgencyBridge", 1], ["startProjects", "startAssignWorker", 2]] as const) {
      const body = src.slice(src.indexOf(`const ${first} = useCallback(`), src.indexOf(`const ${next} = useCallback(`));
      expect(body.match(/\.then\(plan\.bindRead\(/g)).toHaveLength(reads);
      expect(body.match(/\.catch\(plan\.bindRead\(/g)).toHaveLength(reads);
    }
  });

  it("binds all three single-match tap requirements to the originating sentence", () => {
    const snapshot = src.slice(src.indexOf("turnOriginRef.current = origin;"), src.indexOf('if (origin === "typed") voiceProvenanceRef.current = null;'));
    for (const handler of ["switchContext", "openConversation", "writeEmployer"]) {
      expect(snapshot).toContain(`${handler}: singleMatchNeedsChip(turnOriginRef.current, "${handler}")`);
    }
    expect(src).toContain("needsTap: needsTap.writeEmployer");
    expect(src).toContain("startOpenConversation(text, turn, needsTap.openConversation)");
    expect(src).toContain("startSwitchContext(text, turn, needsTap.switchContext)");
  });

  it("the answer is one line and one switch, never the generic menu", () => {
    const body = src.slice(src.indexOf("const presentCrossSpace = useCallback("), src.indexOf("THE GOAL RIDES ACROSS A WORKSPACE SWITCH"));
    expect(body).not.toContain("fallbackText");
    expect(body).not.toContain("starterChips");
    expect(body).toContain("assistant(t(`crossSpace.personal.${decision.target}`), [openChip(decision.target)]);");
  });

  it("the switch-and-open chip carries only a target name; the path is the fixed map; it opens only after the server accepted", () => {
    const chip = src.slice(src.indexOf('chip.id.startsWith("xs:")'), src.indexOf('chip.id.startsWith("xso:")'));
    expect(chip).toContain("PERSONAL_TARGET_PATH[target]");
    expect(chip).toContain("performContextSwitch(personal, undefined, path);");
    expect(src).toContain("if (accepted && thenOpen) router.push(thenOpen);");
  });
});

describe("reviewing the next step of the same plan", () => {
  const steps: PlanStep[] = [
    { intent: "figures", label: "mūsų savaitės skaičius" },
    { intent: "journal-recent", label: "mano žurnalą" },
    { intent: "log-work", label: null },
  ];

  function setup(identity: "person" | "company") {
    const show = vi.fn<(chip: ChoiceChip | null) => void>();
    const plan = createPlanContinuation(show);
    const actions = {
      sentence: "mūsų savaitės skaičius, tada mano žurnalą, tada registruok darbą",
      locale: "lt",
      label: (n: number) => `Step ${n}`,
      announce: vi.fn(),
      selected: vi.fn(),
      run: vi.fn(),
      clarify: vi.fn(),
      crossSpaceAnswered: (intent: PlanStep["intent"], text: string) => Boolean(crossSpaceRequest({
        intent, text, identity, hasOrganization: true,
      })),
    };
    return { plan, actions, show };
  }

  it("keeps the offered step beside the latest answer and consumes it only once", () => {
    const { plan, actions, show } = setup("person");
    plan.start(plan.reset(), steps, actions);
    const choice = show.mock.lastCall![0]!;
    const items: ThreadItem[] = [
      { id: "intro", message: { id: "intro", role: "assistant", kind: "text", text: "Intro", chips: [{ id: "old", label: "Old" }] } },
      { id: "answer", message: { id: "answer", role: "assistant", kind: "text", text: "Figures", chips: [{ id: "source", label: "Source" }] } },
    ];
    const render = (typing: boolean) => renderToStaticMarkup(createElement(ConversationThread, {
      items, typing, planChoice: choice,
      handlers: { onChip: vi.fn(), onConfirm: vi.fn(), onCancel: vi.fn(), speakers: { assistant: "A", user: "U" } },
    }));
    expect(render(true)).not.toContain(choice.label);
    const html = render(false);
    expect(html).toContain("chat-chip-source");
    expect(html).not.toContain("chat-chip-old");
    expect(html.split(`data-testid="chat-chip-${choice.id}"`)).toHaveLength(2);
    expect(html.indexOf("Figures")).toBeLessThan(html.indexOf(choice.label));
    expect(actions.run.mock.calls).toEqual([["figures", steps[0].label]]);

    plan.choose(choice.id);
    plan.choose(choice.id);
    expect(actions.selected.mock.calls).toEqual([[choice.label]]);
    expect(actions.run.mock.calls).toEqual([["figures", steps[0].label], ["journal-recent", steps[1].label]]);
    const last = show.mock.lastCall![0]!;
    expect(last.label).toBe("Step 3");
    plan.choose(last.id);
    expect(actions.run).toHaveBeenCalledTimes(2);
    expect(actions.clarify).toHaveBeenCalledOnce();
    expect(show).toHaveBeenLastCalledWith(null);
  });

  it("dispatches the selected project's own words when two projects were mentioned", () => {
    const { plan, actions, show } = setup("person");
    const openProject = vi.fn();
    const figures = vi.fn();
    plan.start(plan.reset(), [
      { intent: "figures", label: "Report on project Alfa" },
      { intent: "open-project", label: "Open project Beta" },
    ], {
      ...actions, sentence: "Report on project Alfa, then Open project Beta", locale: "en",
      run: (intent, words) => dispatchIntent(intent, testIntentHandlers({
        figures, openProject: () => openProject(words),
      }), vi.fn(), vi.fn()),
    });
    expect(figures).toHaveBeenCalledOnce();
    expect(openProject).not.toHaveBeenCalled();
    plan.choose(show.mock.lastCall![0]!.id);
    expect(openProject.mock.calls).toEqual([["Open project Beta"]]);
  });

  it("ignores an old typing delay and proposal rejection without clearing a newer cue", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { setTimeout });
    try {
      const { plan } = setup("person");
      const old = plan.reset();
      const typing = vi.fn();
      const logWork = vi.fn();
      const cue = createTypingCue(typing, () => plan.isCurrent(old));
      dispatchIntent("log-work", testIntentHandlers({ logWork }), cue, vi.fn());

      let reject!: () => void;
      const proposal = new Promise<void>((_, fail) => { reject = fail; });
      const failure = vi.fn(() => typing(false));
      const settled = plan.answer(old, proposal, vi.fn(), failure);
      vi.advanceTimersByTime(100);
      const current = plan.reset();
      const fallback = vi.fn();
      dispatchIntent("unknown", testIntentHandlers(), createTypingCue(typing, () => plan.isCurrent(current)), fallback);
      reject();
      await settled;
      vi.advanceTimersByTime(250);
      expect(logWork).not.toHaveBeenCalled();
      expect(failure).not.toHaveBeenCalled();
      expect(typing.mock.calls).toEqual([[true], [true]]);
      vi.advanceTimersByTime(100);
      expect(fallback).toHaveBeenCalledOnce();
      expect(typing).toHaveBeenLastCalledWith(false);

      await plan.answer(current, Promise.reject(new Error("offline")), vi.fn(), failure);
      expect(failure).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it.each([
    ["Show my journal, then show company figures", true],
    ["Show team figures, then show my journal", false],
  ] as const)("uses the original owner when the model copies only 'journal': %s", (sentence, journalFirst) => {
    const { plan, actions, show } = setup("company");
    const journal = { intent: "journal-recent", words: "journal" };
    const figures = { intent: "figures", words: "figures" };
    const proposed = validatePlan(journalFirst ? [journal, figures] : [figures, journal], sentence)!;
    const decisions: ReturnType<typeof crossSpaceRequest>[] = [];
    plan.start(plan.reset(), proposed, {
      ...actions, sentence, locale: "en",
      crossSpaceAnswered: (intent, text) => {
        const answer = crossSpaceRequest({ intent, text, identity: "company", hasOrganization: true });
        decisions.push(answer);
        return Boolean(answer);
      },
    });
    if (!journalFirst) {
      const next = show.mock.lastCall![0]!;
      expect(next.label).toBe("show my journal");
      plan.choose(next.id);
    }
    expect(decisions.at(-1)).toEqual({ kind: "to-personal", target: "journal" });
    expect(actions.run.mock.calls).toEqual(journalFirst ? [] : [["figures", "Show team figures"]]);
    expect(show.mock.lastCall?.[0] ?? null).toBeNull();
  });

  it("keeps a personal qualifier on the figures step out of the organization's journal", () => {
    const { plan, actions, show } = setup("company");
    const sentence = "Show my figures, then show journal";
    const proposed = validatePlan([{ intent: "figures", words: "figures" }, { intent: "journal-recent", words: "journal" }], sentence)!;
    plan.start(plan.reset(), proposed, { ...actions, sentence, locale: "en" });
    plan.choose(show.mock.lastCall![0]!.id);
    expect(actions.run.mock.calls).toEqual([["figures", "Show my figures"], ["journal-recent", "show journal"]]);
  });

  it.each([
    "Show my journal figures",
    "Show my journal, then show journal figures",
    "Compare my journal with our journal, then show figures",
    "Show my journalist, then show figures",
    "Show figures, then show my journal",
    "Show my journal or figures",
  ])("asks before running a plan whose labels do not identify ordered clauses: %s", (sentence) => {
    const { plan, actions, show } = setup("company");
    const proposed = validatePlan([{ intent: "journal-recent", words: "journal" }, { intent: "figures", words: "figures" }], sentence)!;
    plan.start(plan.reset(), proposed, { ...actions, sentence, locale: "en" });
    expect(actions.clarify).toHaveBeenCalledOnce();
    expect(actions.run).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it("preserves a quoted project's full name while recovering a shortened label", () => {
    const { plan, actions, show } = setup("person");
    const sentence = "Show figures, then open project “Rock or Ice, North”";
    const proposed = validatePlan([{ intent: "figures", words: "figures" }, { intent: "open-project", words: "project" }], sentence)!;
    plan.start(plan.reset(), proposed, { ...actions, sentence, locale: "en" });
    plan.choose(show.mock.lastCall![0]!.id);
    expect(actions.run).toHaveBeenLastCalledWith("open-project", "open project “Rock or Ice, North”");
  });

  it("asks on a first step whose named object has no grounded label", () => {
    const { plan, actions, show } = setup("person");
    const sentence = "Open project Delta, then show figures";
    const proposed = validatePlan([{ intent: "open-project", words: "Epsilon" }, { intent: "figures", words: "figures" }], sentence)!;
    plan.start(plan.reset(), proposed, { ...actions, sentence, locale: "en" });
    expect(actions.clarify).toHaveBeenCalledOnce();
    expect(actions.run).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it("stops a company plan at the person's own journal, before opening it or offering a write", () => {
    const { plan, actions, show } = setup("company");
    plan.start(plan.reset(), steps, actions);
    plan.choose(show.mock.lastCall![0]!.id);
    expect(actions.run.mock.calls).toEqual([["figures", steps[0].label]]);
    expect(show).toHaveBeenLastCalledWith(null);
  });

  it.each([
    ["figures", false], ["open-project", true], ["log-work", true],
  ] as const)("a neutral %s step requires clarification only when the handler needs words", (intent, clarify) => {
    const { plan, actions, show } = setup("person");
    const scope = vi.fn(actions.crossSpaceAnswered);
    plan.start(plan.reset(), [steps[1], { intent, label: null }], { ...actions, sentence: "mano žurnalą, tada parodyk", crossSpaceAnswered: scope });
    const chip = show.mock.lastCall![0]!;
    expect(chip.label).toBe("Step 2");
    plan.choose(chip.id);
    expect(actions.clarify).toHaveBeenCalledTimes(clarify ? 1 : 0);
    if (clarify) expect(actions.run).toHaveBeenCalledTimes(1);
    else {
      expect(scope).toHaveBeenLastCalledWith(intent, "parodyk");
      expect(actions.run).toHaveBeenLastCalledWith(intent, "parodyk");
    }
  });

  it.each(["resolved", "rejected"] as const)("a late %s project read cannot open a panel or end the newer cue", async (outcome) => {
    const { plan, actions, show } = setup("person");
    const turn = plan.reset();
    let resolve!: (value: WorkflowResult) => void;
    let reject!: () => void;
    const read = new Promise<WorkflowResult>((yes, no) => { resolve = yes; reject = no; });
    const result: WorkflowResult = { kind: "open-entity", ref: { type: "project", id: "B" }, text: "B", explanation: { why: "Named" } };
    const openEntity = vi.fn();
    const typing = vi.fn();
    const failed = vi.fn(() => {});
    const render = (answer: WorkflowResult) => {
      typing(false);
      if (answer.kind === "open-entity") openEntity(answer.ref);
    };
    let settled!: Promise<void>;
    plan.start(turn, [steps[0], { intent: "open-project", label: "Open B" }], {
      ...actions, sentence: "mūsų savaitės skaičius, tada Open B",
      run: (intent) => dispatchIntent(intent, plan.handlersFor(turn, intent, testIntentHandlers({
        figures: vi.fn(),
        openProject: () => { settled = read.then(plan.bindRead(render)).catch(plan.bindRead(failed)); },
      })), vi.fn(), vi.fn()),
    });
    plan.choose(show.mock.lastCall![0]!.id);
    const current = plan.reset();
    typing(true);
    if (outcome === "resolved") resolve(result);
    else reject();
    await settled;
    expect(openEntity).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    expect(typing.mock.calls).toEqual([[true]]);

    await plan.answer(current, Promise.resolve(result), render, failed);
    expect(openEntity).toHaveBeenCalledExactlyOnceWith(result.ref);
    await plan.answer(current, Promise.reject(new Error("offline")), render, failed);
    expect(failed).toHaveBeenCalledOnce();
    const saved = vi.fn();
    let confirmedWrite!: Promise<unknown>;
    const write = plan.handlersFor(current, "log-work", testIntentHandlers({
      logWork: () => { confirmedWrite = Promise.resolve("saved").then(plan.bindRead(saved)); },
    }));
    dispatchIntent("log-work", write, (fn) => fn(), vi.fn());
    plan.reset();
    await confirmedWrite;
    expect(saved).toHaveBeenCalledExactlyOnceWith("saved");
  });

  it.each([
    ["calendar-view", "resolve"], ["calendar-view", "reject"],
    ["projects", "resolve"], ["projects", "reject"],
  ] as const)("a delayed %s %s stays in its turn, including nested reads", async (intent, outcome) => {
    const { plan } = setup("person");
    const turn = plan.reset();
    const open = vi.fn();
    const failed = vi.fn();
    const typing = vi.fn();
    let settle!: () => void;
    let reject!: () => void;
    const delayed = new Promise<void>((yes, no) => { settle = yes; reject = no; });
    const nestedStarted = vi.fn();
    const read = () => delayed.then(plan.bindRead(() => { typing(false); open(); })).catch(plan.bindRead(failed));
    let finished!: Promise<unknown>;
    const handlers = plan.handlersFor(turn, intent, testIntentHandlers({
      agenda: () => { finished = read(); },
      projectsList: () => {
        finished = Promise.resolve().then(plan.bindRead(() => { nestedStarted(); return read(); }));
      },
    }));
    dispatchIntent(intent, handlers, vi.fn(), vi.fn());
    await Promise.resolve();
    if (intent === "projects") expect(nestedStarted).toHaveBeenCalledOnce();
    plan.reset();
    typing(true);
    if (outcome === "reject") reject();
    else settle();
    await finished;
    expect(typing.mock.calls).toEqual([[true]]);
    expect(open).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  });

  it("retires the old choice and late proposal even when a new request has the same second intent", () => {
    const { plan, actions, show } = setup("person");
    const previous = plan.reset();
    plan.start(previous, steps, actions);
    const old = show.mock.lastCall![0]!;
    const current = plan.reset();
    expect(show).toHaveBeenLastCalledWith(null);
    plan.start(previous, steps, actions);
    expect(actions.run).toHaveBeenCalledTimes(1);
    plan.start(current, steps, actions);
    const fresh = show.mock.lastCall![0]!;
    expect(fresh.id).not.toBe(old.id);
    plan.choose(old.id);
    expect(actions.selected).not.toHaveBeenCalled();
    plan.choose(fresh.id);
    expect(actions.selected.mock.calls).toEqual([["mano žurnalą"]]);
  });
});

describe("contacting a single employer from a sentence", () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((yes) => { resolve = yes; });
    return { resolve, promise };
  }

  function setup(origin: TurnOrigin, plan = createPlanContinuation(vi.fn())) {
    const turn = plan.reset();
    const lookup = deferred<WriteEmployerChatResult>();
    const contact = vi.fn<(requestId: string) => Promise<{ ok: true; conversationId: string }>>()
      .mockResolvedValue({ ok: true, conversationId: "thread" });
    const events = { open: vi.fn(), board: vi.fn(), failed: vi.fn() };
    const input = {
      current: () => plan.isCurrent(turn),
      needsTap: singleMatchNeedsChip(origin, "writeEmployer"),
      lookup: () => lookup.promise, contact, ...events,
    };
    return { plan, lookup, contact, ...events, start: () => answerEmployerContact(input) };
  }

  it("a new typed sentence retires the outstanding voice lookup before it can contact or navigate", async () => {
    const voice = setup("voice");
    const done = voice.start();
    setup("typed", voice.plan);
    voice.lookup.resolve({ kind: "one", requestId: "B" });
    await done;
    expect(voice.contact).not.toHaveBeenCalled();
    expect(voice.open).not.toHaveBeenCalled();
    expect(voice.board).not.toHaveBeenCalled();
    expect(voice.failed).not.toHaveBeenCalled();
  });

  it.each(["voice", "typed"] as const)("a current %s single match keeps its own tap policy", async (origin) => {
    const request = setup(origin);
    const done = request.start();
    request.lookup.resolve({ kind: "one", requestId: "B" });
    await done;
    if (origin === "voice") {
      expect(request.board).toHaveBeenCalledExactlyOnceWith(true);
      expect(request.contact).not.toHaveBeenCalled();
      expect(request.open).not.toHaveBeenCalled();
    } else {
      expect(request.contact).toHaveBeenCalledExactlyOnceWith("B");
      expect(request.open).toHaveBeenCalledExactlyOnceWith("thread");
      expect(request.board).not.toHaveBeenCalled();
    }
  });

  it("a contact already started completes once without navigating away from a newer sentence", async () => {
    const request = setup("typed");
    const reply = deferred<{ ok: true; conversationId: string }>();
    request.contact.mockImplementationOnce(() => reply.promise);
    const done = request.start();
    request.lookup.resolve({ kind: "one", requestId: "B" });
    await Promise.resolve();
    expect(request.contact).toHaveBeenCalledExactlyOnceWith("B");
    request.plan.reset();
    reply.resolve({ ok: true, conversationId: "thread" });
    await done;
    expect(request.open).not.toHaveBeenCalled();
    expect(request.failed).not.toHaveBeenCalled();
    expect(request.contact).toHaveBeenCalledOnce();
  });
});

describe("a sentence the map answers is still asked in its own space (FN-12.1)", () => {
  // The conversation passes the route the sentence had BEFORE the map took it.
  const decideBefore = (text: string, identity: "person" | "company") => {
    const match = classifyIntent(text);
    return crossSpaceRequest({ intent: match.before ?? match.intent, text, identity, hasOrganization: true });
  };

  it("an organization's people asked on the map, said in the personal space, belong to the organization", () => {
    const text = "parodyk mano darbuotojus žemėlapyje";
    expect(classifyIntent(text)).toMatchObject({ intent: "market-map", before: "who-available" });
    expect(decideBefore(text, "person")).toEqual({ kind: "to-organization" });
    // Read from the map's own route the rule would have been skipped.
    expect(decide(text, "person")).toBeNull();
    // Acting for the organization it is simply answered.
    expect(decideBefore(text, "company")).toBeNull();
  });

  it("the map asked for itself is answered in either space", () => {
    for (const text of ["Parodyk rinkos žemėlapį", "show demand on the map", "parodyk žemėlapyje, kur dirbu"]) {
      expect(decideBefore(text, "person")).toBeNull();
      expect(decideBefore(text, "company")).toBeNull();
    }
  });

  it("the conversation hands the space check the route before the map", () => {
    const chat = readFileSync(join(WEB, "components/app/conversation/chat/conversation-chat.tsx"), "utf8");
    expect(chat).toContain("if (!continuing && routedBefore && crossSpaceAnswered(routedBefore)) return;");
  });
});

describe("the words exist in every catalogue", () => {
  const LOCALES = ["en", "lt", "pl", "de", "nl", "ru", "sv", "da", "et", "lv", "no"];
  const keys = (o: Record<string, unknown>, p = ""): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]));
  const read = (l: string) =>
    JSON.parse(readFileSync(join(WEB, "messages", `${l}.json`), "utf8")).conversation.chat.crossSpace as Record<string, unknown>;
  const en = keys(read("en")).sort();

  it.each(LOCALES)("%s has the same keys, with {name} where it is used", (l) => {
    const c = read(l);
    expect(keys(c).sort()).toEqual(en);
    expect(c.organization).toContain("{name}");
    expect(c.switchTo).toContain("{name}");
  });
});
