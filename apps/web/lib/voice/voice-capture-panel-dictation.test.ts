import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { activeLocales } from "@/lib/i18n/config";

/**
 * The real voice panel and the real dictation hook, driven step by step with a
 * stub recogniser: what the person presses, what the browser answers, what is
 * then on the screen. The suite has no DOM, so the few React hooks these two
 * modules use are run by the small runtime below; everything else is the
 * production code and the production texts.
 */
const runtime = vi.hoisted(() => {
  type Cell = { value?: unknown; deps?: readonly unknown[]; cleanup?: unknown };
  // Several panels can be open at once: each has its own cells.
  let panels: Cell[][] = [[]];
  let cells = panels[0];
  let cursor = 0;
  let dirty = false;
  let effects: (() => void)[] = [];
  const cell = (init: () => Cell) => (cells[cursor++] ??= init());
  const changed = (c: Cell, deps?: readonly unknown[]) =>
    !deps || !c.deps || deps.some((d, i) => !Object.is(d, c.deps![i]));
  const memo = (make: () => unknown, deps: readonly unknown[]) => {
    const c = cell(() => ({}));
    if (changed(c, deps)) Object.assign(c, { value: make(), deps });
    return c.value;
  };
  return {
    hooks: {
      useState(initial: unknown) {
        const c = cell(() => ({
          value: typeof initial === "function" ? initial() : initial,
        }));
        const set = (next: unknown) => {
          const value = typeof next === "function" ? next(c.value) : next;
          if (!Object.is(value, c.value)) dirty = true;
          c.value = value;
        };
        return [c.value, set];
      },
      useRef: (initial: unknown) => cell(() => ({ value: { current: initial } })).value,
      useMemo: memo,
      useCallback: (fn: unknown, deps: readonly unknown[]) => memo(() => fn, deps),
      useEffect(run: () => unknown, deps?: readonly unknown[]) {
        const c = cell(() => ({}));
        if (!changed(c, deps)) return;
        c.deps = deps;
        effects.push(() => {
          if (typeof c.cleanup === "function") c.cleanup();
          c.cleanup = run();
        });
      },
    },
    render<T>(component: () => T): T {
      for (let i = 0; i < 50; i += 1) {
        cursor = 0;
        dirty = false;
        const tree = component();
        const due = effects;
        effects = [];
        due.forEach((run) => run());
        if (!dirty) return tree;
      }
      throw new Error("the panel never settles");
    },
    show(panel: number) {
      cells = panels[panel] ??= [];
    },
    unmount() {
      for (const c of panels.flat()) if (typeof c.cleanup === "function") c.cleanup();
      panels = [[]];
      cells = panels[0];
    },
  };
});

const i18n = vi.hoisted(() => ({ locale: "en", messages: {} as Record<string, unknown> }));

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  ...runtime.hooks,
}));
vi.mock("next-intl", async (orig) => {
  const intl = await orig<typeof import("next-intl")>();
  return {
    ...intl,
    useLocale: () => i18n.locale,
    useTranslations: (namespace: string) =>
      intl.createTranslator({ ...i18n, namespace } as never),
  };
});
vi.mock("@/lib/voice/transcribe-action", () => ({ createVoiceUploadSession: vi.fn() }));

import {
  VoiceCapturePanel,
  type VoiceCaptureResult,
} from "@/components/app/voice/voice-capture-panel";
import { readDictationConsent, useBrowserDictation } from "./browser-dictation";

const WEB = join(__dirname, "..", "..");
const json = (p: string) => JSON.parse(readFileSync(join(WEB, "messages", p), "utf8"));
const showTextsIn = (locale: string) => {
  i18n.locale = locale;
  i18n.messages = { ...json(`${locale}.json`), journal: json(`${locale}/journal.json`) };
};

/** The stub recogniser: it records what it was told and answers when asked to. */
class Recogniser {
  static all: Recogniser[] = [];
  told: string[] = [];
  onstart: (() => void) | null = null;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    Recogniser.all.push(this);
  }
  start() {
    this.told.push("start");
  }
  stop() {
    this.told.push("stop");
  }
  abort() {
    this.told.push("abort");
  }
  hears(...segments: string[]) {
    this.onresult?.({ results: segments.map((transcript) => [{ transcript }]) });
  }
}
const recogniser = () => Recogniser.all[Recogniser.all.length - 1];

let hidden = false;
let visibilityEvents: EventTarget;
function setVisibility(value: boolean) {
  hidden = value;
  visibilityEvents.dispatchEvent(new Event("visibilitychange"));
}
let used: VoiceCaptureResult[] = [];
let props: Parameters<typeof VoiceCapturePanel>[0];

type Element = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
const screen = () => runtime.render(() => VoiceCapturePanel(props));
function elements(node: ReactNode = screen()): Element[] {
  if (Array.isArray(node)) return node.flatMap((n) => elements(n));
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const el = node as Element;
  return [el, ...elements(el.props.children ?? null)];
}
function textOf(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object" || !("props" in node)) return "";
  return textOf((node as Element).props.children);
}
const find = (id: string) => elements().find((e) => e.props["data-testid"] === id);
function get(id: string): Element["props"] {
  const el = find(id);
  if (!el) throw new Error(`${id} is not on the screen: ${textOf(screen())}`);
  return el.props;
}
const state = () => get("voice-recorder")["data-state"];
const transcript = () => get("voice-transcript").value;
function press(id: string) {
  const button = get(id);
  expect(button.disabled, `${id} is enabled`).toBeFalsy();
  (button.onClick as () => void)();
}
function change(id: string, target: { checked: boolean } | { value: string }) {
  const field = get(id);
  expect(field.disabled, `${id} is enabled`).toBeFalsy();
  (field.onChange as (e: unknown) => void)({ target });
}
const consent = (checked: boolean) => change("voice-disclosure-ack", { checked });

/** Tick the box, press start, the browser asks for the microphone. */
function ask() {
  consent(true);
  press("voice-start");
  expect(state()).toBe("requesting");
}
/** …and one sentence is heard, after which the browser ends by itself. */
function dictate(sentence: string) {
  recogniser().onstart?.();
  expect(state()).toBe("recording");
  recogniser().hears(sentence);
  recogniser().onend?.();
}

beforeEach(() => {
  Recogniser.all = [];
  hidden = false;
  visibilityEvents = new EventTarget();
  used = [];
  showTextsIn("en");
  props = {
    serviceConfigured: false,
    onUse: (r) => {
      used.push(r);
      return true;
    },
  };
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    isSecureContext: true,
    SpeechRecognition: Recogniser,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => undefined } });
  vi.stubGlobal("document", {
    get visibilityState() {
      return hidden ? "hidden" : "visible";
    },
    addEventListener: visibilityEvents.addEventListener.bind(visibilityEvents),
    removeEventListener: visibilityEvents.removeEventListener.bind(visibilityEvents),
  });
});
afterEach(() => {
  runtime.unmount();
  vi.unstubAllGlobals();
});

describe("withdrawing the consent ends browser dictation", () => {
  it("while the browser is still asking for the microphone", () => {
    ask();
    const asked = recogniser();
    consent(false);
    expect(asked.told).toEqual(["start", "abort"]);
    // The person then allows the microphone: nothing listens any more.
    asked.onstart?.();
    asked.hears("not to be heard");
    asked.onend?.();
    expect(state()).toBe("ready");
    expect(find("voice-recording")).toBeUndefined();
    expect(find("voice-transcript")).toBeUndefined();
    expect(get("voice-disclosure-ack").checked).toBe(false);
    expect(get("voice-start").disabled).toBe(true);
    expect(readDictationConsent()).toBe(false);
  });

  it("while it is listening", () => {
    ask();
    recogniser().onstart?.();
    expect(state()).toBe("recording");
    consent(false);
    expect(recogniser().told).toEqual(["start", "abort"]);
    expect(state()).toBe("ready");
    expect(get("voice-start").disabled).toBe(true);
  });

  it("and keeps the text reviewed before, without listening again", () => {
    ask();
    dictate("I painted walls for six hours");
    press("voice-continue");
    recogniser().onstart?.();
    consent(false);
    expect(recogniser().told).toEqual(["start", "abort"]);
    expect(transcript()).toBe("I painted walls for six hours");
    expect(get("voice-continue").disabled).toBe(true);
  });
});

describe("dictation finishes once even when the browser omits its final event", () => {
  it("reports a throwing constructor and can start again", () => {
    const currentWindow = window;
    vi.stubGlobal("window", { ...currentWindow, SpeechRecognition: class {
      constructor() { throw new Error("unavailable"); }
    } });
    consent(true);
    press("voice-start");
    expect(state()).toBe("failed");
    vi.stubGlobal("window", currentWindow);
    press("voice-record-again");
    ask();
    dictate("second attempt");
    expect(transcript()).toBe("second attempt");
  });

  it("a lone terminal error keeps edited text and recognised words, once", () => {
    ask();
    dictate("old words");
    change("voice-transcript", { value: "edited words" });
    press("voice-continue");
    const previous = recogniser();
    previous.onstart?.();
    previous.hears("new words");
    previous.onerror?.({ error: "network" });
    expect(state()).toBe("review");
    expect(transcript()).toBe("edited words new words");
    press("voice-continue");
    previous.onstart?.();
    previous.hears("late words");
    previous.onend?.();
    expect(state()).toBe("requesting");
    dictate("next attempt");
    expect(transcript()).toBe("edited words new words next attempt");
    expect(used).toEqual([]);
  });

  it("hiding the panel while it is asking prevents a late browser start", () => {
    ask();
    dictate("reviewed words");
    press("voice-continue");
    const pending = recogniser();
    setVisibility(true);
    pending.onstart?.();
    pending.hears("late words");
    pending.onend?.();
    expect(pending.told).toContain("abort");
    expect(state()).toBe("review");
    expect(transcript()).toBe("reviewed words");
  });
});

describe("browser dictation visibility without a voice panel", () => {
  function finder() {
    const onStart = vi.fn();
    const onTranscript = vi.fn();
    const onEnd = vi.fn();
    const render = () => runtime.render(() => useBrowserDictation({ onStart, onTranscript, onEnd }));
    render().setConsent(true);
    render().start({ language: "en" });
    return { render, onStart, onTranscript, onEnd };
  }

  it("cancels a pending command search on hide even if recognition starts after returning", () => {
    const { render, onStart, onTranscript, onEnd } = finder();
    const old = recogniser();
    setVisibility(true);
    setVisibility(false);
    old.onstart?.();
    old.hears("late search");
    old.onend?.();
    expect(old.told).toEqual(["start", "abort", "abort"]);
    expect(onStart).not.toHaveBeenCalled();
    expect(onTranscript).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(render()).toMatchObject({ listening: false, failed: false, consented: true });
  });

  it.each(["abort", "stop"] as const)("releases a late grant with %s without stopping its replacement", (release) => {
    const { render, onStart, onTranscript, onEnd } = finder();
    const old = recogniser();
    let oldListening = false;
    const endOld = () => {
      if (!oldListening) throw new DOMException("Permission is pending", "InvalidStateError");
      oldListening = false;
      old.hears("discarded text");
      old.onend?.();
    };
    vi.spyOn(old, "abort").mockImplementation(() => {
      if (release === "stop") throw new DOMException("Abort unavailable", "InvalidStateError");
      endOld();
    });
    vi.spyOn(old, "stop").mockImplementation(endOld);

    setVisibility(true);
    setVisibility(false);
    render().start({ language: "en" });
    const current = recogniser();
    current.onstart?.();
    oldListening = true;
    old.onstart?.();

    expect(oldListening).toBe(false);
    expect(current.told).toEqual(["start"]);
    expect(render()).toMatchObject({ listening: true, failed: false });
    expect(onStart).toHaveBeenCalledOnce();
    expect(onTranscript).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ text: "", error: "aborted" });
    current.hears("new search");
    current.onend?.();
    expect(onTranscript).toHaveBeenCalledExactlyOnceWith("new search");
    expect(onEnd).toHaveBeenLastCalledWith({ text: "new search", error: null });
  });

  it("stops an active command search on hide and delivers the final text", () => {
    const { render, onTranscript, onEnd } = finder();
    const active = recogniser();
    active.onstart?.();
    active.hears("work");
    setVisibility(true);
    expect(active.told).toEqual(["start", "stop"]);
    active.hears("work journal");
    active.onend?.();
    expect(onTranscript).toHaveBeenLastCalledWith("work journal");
    expect(onEnd).toHaveBeenCalledExactlyOnceWith({ text: "work journal", error: null });
    expect(render()).toMatchObject({ listening: false, failed: false });
    setVisibility(false);
    expect(Recogniser.all).toHaveLength(1);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, refuse) => { resolve = accept; reject = refuse; });
  return { promise, resolve, reject };
}

function fakeStream() {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  return { tracks, stream: { getTracks: () => tracks, getAudioTracks: () => tracks } as unknown as MediaStream };
}

describe("the recorder owns only a live microphone request", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function serverRecorder() {
    props.serviceConfigured = true;
    const getUserMedia = vi.fn<() => Promise<MediaStream>>();
    const started = vi.fn();
    class Recorder {
      static isTypeSupported = () => true;
      state = "inactive";
      mimeType = "audio/webm";
      onstop: (() => void) | null = null;
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      constructor() { recorders.push(this); }
      start() { started(); this.state = "recording"; }
      stop() { this.state = "inactive"; }
      pause() { this.state = "paused"; }
    }
    const recorders: Recorder[] = [];
    vi.stubGlobal("MediaRecorder", Recorder);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    return { getUserMedia, started, recorders };
  }

  it("releases a microphone granted after unmount without creating a recording or timer", async () => {
    const { getUserMedia, started } = serverRecorder();
    const pending = deferred<MediaStream>();
    getUserMedia.mockReturnValue(pending.promise);
    ask();
    runtime.unmount();
    const { stream, tracks } = fakeStream();
    pending.resolve(stream);
    await pending.promise;
    expect(started).not.toHaveBeenCalled();
    for (const track of tracks) expect(track.stop).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["granted", "denied"])("a hidden request later %s cannot disturb a new recording", async (outcome) => {
    const { getUserMedia, started } = serverRecorder();
    const old = deferred<MediaStream>();
    const abandoned = fakeStream();
    const current = fakeStream();
    getUserMedia.mockReturnValueOnce(old.promise).mockResolvedValueOnce(current.stream);
    ask();
    setVisibility(true);
    expect(state()).toBe("cancelled");
    setVisibility(false);
    press("voice-start");
    await Promise.resolve();
    expect(state()).toBe("recording");
    if (outcome === "granted") old.resolve(abandoned.stream);
    else old.reject(new DOMException("denied", "NotAllowedError"));
    await old.promise.catch(() => undefined);
    expect(state()).toBe("recording");
    expect(started).toHaveBeenCalledTimes(1);
    for (const track of abandoned.tracks) expect(track.stop).toHaveBeenCalledTimes(outcome === "granted" ? 1 : 0);
    for (const track of current.tracks) expect(track.stop).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    press("voice-cancel");
    expect(state()).toBe("cancelled");
    for (const track of current.tracks) expect(track.stop).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases a grant when the hidden event has not yet been delivered", async () => {
    const { getUserMedia, started } = serverRecorder();
    const pending = deferred<MediaStream>();
    const abandoned = fakeStream();
    getUserMedia.mockReturnValue(pending.promise);
    ask();
    hidden = true;
    pending.resolve(abandoned.stream);
    await pending.promise;
    expect(state()).toBe("cancelled");
    expect(started).not.toHaveBeenCalled();
    for (const track of abandoned.tracks) expect(track.stop).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores data and stop events from a cancelled recorder after a new start", async () => {
    const { getUserMedia, recorders } = serverRecorder();
    const first = fakeStream();
    const second = fakeStream();
    getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);
    ask();
    await Promise.resolve();
    press("voice-stop");
    const previous = recorders[0];
    press("voice-cancel");
    press("voice-start");
    await Promise.resolve();
    previous.ondataavailable?.({ data: new Blob(["abandoned recording"]) });
    previous.onstop?.();
    await Promise.resolve();
    expect(state()).toBe("recording");
    for (const track of second.tracks) expect(track.stop).not.toHaveBeenCalled();
    press("voice-stop");
    recorders[1].onstop?.();
    await Promise.resolve();
    expect(get("voice-error")["data-code"]).toBe("empty");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases the granted stream when the recorder cannot start and allows a retry", async () => {
    const { getUserMedia, started } = serverRecorder();
    const first = fakeStream();
    const second = fakeStream();
    getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);
    started.mockImplementationOnce(() => { throw new DOMException("busy", "NotReadableError"); });
    ask();
    await Promise.resolve();
    expect(state()).toBe("device_busy");
    for (const track of first.tracks) expect(track.stop).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    press("voice-start");
    await Promise.resolve();
    expect(state()).toBe("recording");
    expect(started).toHaveBeenCalledTimes(2);
  });

  it("does not subscribe to a permission result that arrived after unmount", async () => {
    const permission = { state: "prompt", addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const pending = deferred<typeof permission>();
    vi.stubGlobal("navigator", { ...navigator, permissions: { query: () => pending.promise } });
    screen();
    runtime.unmount();
    pending.resolve(permission);
    await pending.promise;
    expect(permission.addEventListener).not.toHaveBeenCalled();
  });
});

describe("one consent covers every panel open on the page", () => {
  const [A, B] = [0, 1];
  /** Card A is asking for the microphone, then card B is opened next to it. */
  function openSecondCard() {
    screen();
    ask();
    runtime.show(B);
    expect(get("voice-disclosure-ack").checked).toBe(true);
  }

  it("withdrawing it in one ends the listening in the other", () => {
    openSecondCard();
    recogniser().onstart?.();
    recogniser().hears("I painted walls");
    consent(false);
    expect(recogniser().told).toEqual(["start", "abort"]);
    runtime.show(A);
    expect(get("voice-disclosure-ack").checked).toBe(false);
    expect(state()).toBe("ready");
    expect(get("voice-start").disabled).toBe(true);
  });

  it("and the other keeps its reviewed text, but cannot go on without the consent", () => {
    openSecondCard();
    runtime.show(A);
    dictate("I painted walls for six hours");
    screen();
    runtime.show(B);
    consent(false);
    runtime.show(A);
    expect(state()).toBe("review");
    expect(transcript()).toBe("I painted walls for six hours");
    expect(get("voice-continue").disabled).toBe(true);
    expect(Recogniser.all).toHaveLength(1);
  });

  it("giving it again in one opens the other, and nothing starts by itself", () => {
    openSecondCard();
    consent(false);
    consent(true);
    runtime.show(A);
    expect(get("voice-disclosure-ack").checked).toBe(true);
    expect(get("voice-start").disabled).toBe(false);
    expect(Recogniser.all).toHaveLength(1);
  });
});

describe("a dictation the browser ended by itself goes on without losing text", () => {
  it("adds the next sentence to the text, corrections included", () => {
    ask();
    dictate("I painted walls for six ours");
    expect(textOf(get("voice-interrupted-note").children as ReactNode)).toBe(
      json("en/journal.json").voice.state.interruptedKept,
    );
    change("voice-transcript", { value: "I painted walls for six hours" });
    press("voice-continue");
    expect(Recogniser.all).toHaveLength(2);
    dictate("then two hours of sanding");
    const both = "I painted walls for six hours then two hours of sanding";
    expect(transcript()).toBe(both);
    press("voice-use-in-journal");
    expect(used.map((r) => r.text)).toEqual([both]);
  });

  it("keeps the first text when the next dictation hears nothing, is refused or is cancelled", () => {
    ask();
    dictate("I painted walls for six hours");
    const note = () => textOf(get("voice-interrupted-note").children as ReactNode);
    const { voice } = json("en/journal.json");

    press("voice-continue");
    recogniser().onerror?.({ error: "no-speech" });
    recogniser().onend?.();
    expect(transcript()).toBe("I painted walls for six hours");
    expect(note()).toBe(voice.errors.empty);

    press("voice-continue");
    recogniser().onerror?.({ error: "not-allowed" });
    recogniser().onend?.();
    expect(transcript()).toBe("I painted walls for six hours");
    expect(note()).toBe(voice.permissionDenied);

    press("voice-continue");
    recogniser().onstart?.();
    press("voice-cancel");
    expect(recogniser().told).toEqual(["start", "abort"]);
    expect(transcript()).toBe("I painted walls for six hours");
  });

  it("discarding stays a separate choice and starts from nothing", () => {
    ask();
    dictate("the wrong sentence");
    press("voice-discard");
    expect(state()).toBe("ready");
    press("voice-start");
    dictate("the right sentence");
    expect(transcript()).toBe("the right sentence");
  });
});

describe("no listening behind the person's back", () => {
  it("a hidden page stops it and keeps what was heard", () => {
    ask();
    recogniser().onstart?.();
    recogniser().hears("six hours");
    screen();
    setVisibility(true);
    expect(recogniser().told).toEqual(["start", "stop"]);
    recogniser().onend?.();
    expect(transcript()).toBe("six hours");
  });

  it("leaving the surface aborts it", () => {
    ask();
    recogniser().onstart?.();
    screen();
    runtime.unmount();
    expect(recogniser().told).toEqual(["start", "abort"]);
  });
});

describe("the words are true for where the text goes", () => {
  it.each(activeLocales)("%s: the chat sends a message, the journal page fills an entry", (locale) => {
    showTextsIn(locale);
    const { voice } = json(`${locale}/journal.json`);
    const { chat } = json(`${locale}.json`).conversation;
    const journalOnly = [voice.reviewHintJournal, voice.disclosureProvenance, voice.useInJournal];
    const review = () => {
      ask();
      dictate("x");
      return textOf(screen());
    };

    props.target = "chat";
    const inChat = review();
    expect(textOf(get("voice-use-in-journal").children as ReactNode)).toBe(chat.send);
    expect(inChat).toContain(voice.reviewHint);
    for (const sentence of journalOnly) expect(inChat).not.toContain(sentence);
    runtime.unmount();

    delete props.target;
    const inJournal = review();
    expect(textOf(get("voice-use-in-journal").children as ReactNode)).toBe(voice.useInJournal);
    for (const sentence of journalOnly) expect(inJournal).toContain(sentence);
  });

  it("a browser that cannot dictate is named as the reason", () => {
    vi.stubGlobal("window", { isSecureContext: true, localStorage: { getItem: () => null } });
    expect(textOf(screen())).toBe(json("en/journal.json").voice.unavailable);
    expect(textOf(screen())).toMatch(/This browser does not support dictation/);
  });
});
