import type { PlanStep } from "@/lib/conversation/intent-plan";
import { INTENT_REGISTRY, type IntentHandlerId, type IntentHandlers, type RoutedIntent } from "@/lib/conversation/intent-registry";
import type { ChoiceChip } from "./types";
import type { WriteEmployerChatResult } from "@/lib/conversation/write-employer-chat-contract";
import type { ContactEmployerResult } from "@/lib/opportunities/contact-employer";

// These existing read handlers operate on the active workspace without a
// sentence argument. A neutral continuation cannot identify a named object.
const readsWithoutStepWords: ReadonlySet<IntentHandlerId> = new Set([
  "agenda", "capabilities", "clientBridge", "clientDemand", "clientOffers",
  "contextReadback", "criteria", "currentWork", "cvChip", "employerCandidates",
  "engagements", "evidencePhotos", "experiences", "figures", "findWorkers",
  "invitations", "learningCompass", "messages", "newJobs", "nextActionSummary",
  "offersChip", "profileSummary", "projectRisk", "projectsList", "proposalStatus",
  "resumeSummary", "savedOpportunities", "whatChanged", "whoVerifiesWork",
]);

type PlanActions = {
  label: (n: number) => string;
  announce: (first: boolean) => void;
  selected: (label: string) => void;
  crossSpaceAnswered: (step: PlanStep) => boolean;
  run: (intent: RoutedIntent, words: string | null) => void;
  clarify: () => void;
};

/** A superseded cue must neither open an old handler nor stop a newer cue. */
export function createTypingCue(setTyping: (typing: boolean) => void, isCurrent = () => true) {
  return (run: () => void) => {
    if (!isCurrent()) return;
    setTyping(true);
    window.setTimeout(() => {
      if (!isCurrent()) return;
      setTyping(false);
      run();
    }, 350);
  };
}

/** A fuzzy voice match offers the existing interest card. The authorized
 * typed shortcut may start only while the original request is current. */
export async function answerEmployerContact(input: {
  needsTap: boolean;
  current: () => boolean;
  lookup: () => Promise<WriteEmployerChatResult>;
  contact: (requestId: string) => Promise<ContactEmployerResult>;
  open: (conversationId: string) => void;
  board: (hasCandidates: boolean) => void;
  failed: () => void;
}) {
  if (!input.current()) return;
  try {
    const target = await input.lookup();
    if (!input.current()) return;
    if (target.kind === "unavailable") {
      input.failed();
    } else if (target.kind === "one" && !input.needsTap) {
      const result = await input.contact(target.requestId);
      if (!input.current()) return;
      if (result.ok) input.open(result.conversationId);
      else input.failed();
    } else {
      input.board(target.kind === "one" || target.kind === "many");
    }
  } catch {
    if (input.current()) input.failed();
  }
}

/** A reviewed turn owns exactly one next choice. A new turn also retires a
 * proposal that is still in flight, before it can offer or dispatch a step. */
export function createPlanContinuation(show: (choice: ChoiceChip | null) => void) {
  let turn = 0;
  let activeRead: number | undefined;
  let next: { chip: ChoiceChip; choose: () => void } | null = null;

  function clearChoice() {
    if (next) {
      next = null;
      show(null);
    }
  }

  // Ordinary callers and the results of confirmed writes have no turn restriction.
  const isCurrent = (id: number | undefined) => id === undefined || turn === id;

  function runRead<T>(id: number | undefined, fn: () => T): T | undefined {
    if (!isCurrent(id)) return;
    const previous = activeRead;
    activeRead = id;
    try {
      return fn();
    } finally {
      activeRead = previous;
    }
  }

  return {
    reset() {
      clearChoice();
      return ++turn;
    },
    isCurrent,
    currentTurn: () => turn,
    runRead,
    handlersFor(id: number, step: RoutedIntent, handlers: IntentHandlers): IntentHandlers {
      const { access, handler } = INTENT_REGISTRY[step];
      if (access !== "read") return handlers;
      return { ...handlers, [handler]: () => runRead(id, handlers[handler]) };
    },
    // Capture at subscription time. A nested read inherits the same turn while
    // its parent callback runs. Outside a proposed read use the original callback.
    bindRead<A extends unknown[], R>(callback: (...args: A) => R) {
      const owner = activeRead;
      if (owner === undefined) return callback;
      return (...args: A) => runRead(owner, () => callback(...args));
    },
    typing(setTyping: (enabled: boolean) => void, turnId?: number) {
      return (callback: () => void) => {
        const owner = activeRead;
        createTypingCue(setTyping, () => isCurrent(turnId) && isCurrent(owner))(() => runRead(owner, callback));
      };
    },
    answer<T>(id: number, request: Promise<T>, onAnswer: (result: T) => void, onRejected: () => void) {
      return request.then(
        (result) => { if (isCurrent(id)) onAnswer(result); },
        () => { if (isCurrent(id)) onRejected(); },
      );
    },
    start(id: number, steps: readonly PlanStep[], actions: PlanActions) {
      function runAt(index: number) {
        const step = steps[index];
        if (id !== turn || !step) return;
        const descriptor = INTENT_REGISTRY[step.intent];
        if (index > 0 && step.label === null &&
            (descriptor.access !== "read" || !readsWithoutStepWords.has(descriptor.handler))) {
          actions.clarify();
          return;
        }
        if (actions.crossSpaceAnswered(step)) return;
        const following = steps[index + 1];
        if (index === 0 || following) actions.announce(index === 0);
        actions.run(step.intent, step.label);
        if (!following || id !== turn) return;

        const n = index + 2;
        const chip = { id: `plan-step:${id}:${n}`, label: following.label ?? actions.label(n) };
        next = {
          chip,
          choose: () => {
            actions.selected(chip.label);
            runAt(index + 1);
          },
        };
        show(chip);
      }
      runAt(0);
    },
    choose(chipId: string) {
      if (!next || next.chip.id !== chipId) return;
      const { choose } = next;
      clearChoice();
      choose();
    },
  };
}
