"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { isLocalDictationSupported, startLocalDictation } from "./local-dictation";
import {
  defaultSpeechLanguage,
  type SpeechLanguage,
  type SpeechLanguageChoice,
} from "./capture-model";

/**
 * Shared local and browser-vendor dictation for the command finder, voice
 * journal, chat microphone and editable text fields. Local audio stays on-device.
 *
 * HONESTY: depending on the browser (Chrome, Safari) the browser VENDOR's
 * speech service receives the audio, so nothing starts before the person has
 * accepted that specific disclosure (owner decision U-26, option A; remembered per
 * browser and per disclosure version). LabourMarket.ai never receives the
 * audio. This module only turns speech into text for its caller: it stores no
 * transcript and performs no action.
 *
 * When the API is missing the caller renders no control at all - honest
 * absence, no dead button.
 */

/** Which text the person accepted (commandFinder.voiceConsentText). Written on
 *  a dictated entry too, so it never claims our own server did the work. Bump
 *  when the text changes: every person is then asked again. */
export const BROWSER_DICTATION_DISCLOSURE_VERSION = "browser-2026-12-23.v1";

export const LOCAL_DICTATION_DISCLOSURE_VERSION = "local-2026-12-30.v1";
export type DictationMode = "local" | "browser";

function consentKey(mode: DictationMode) {
  return mode === "local"
    ? `lmai:local-dictation-consent:${LOCAL_DICTATION_DISCLOSURE_VERSION}`
    : `lmai:browser-dictation-consent:${BROWSER_DICTATION_DISCLOSURE_VERSION}`;
}

/** BCP-47 recognition language per speech language. */
export const SPEECH_RECOGNITION_TAG: Record<SpeechLanguage, string> = {
  lt: "lt-LT",
  en: "en-US",
  ru: "ru-RU",
  nl: "nl-NL",
  de: "de-DE",
  pl: "pl-PL",
  lv: "lv-LV",
  et: "et-EE",
  da: "da-DK",
  no: "nb-NO",
  sv: "sv-SE",
  fi: "fi-FI",
  uk: "uk-UA",
};

/** The browser cannot detect the language: "auto" becomes the UI language. */
export function dictationLanguage(
  choice: SpeechLanguageChoice,
  uiLocale: string,
): SpeechLanguage {
  if (choice !== "auto") return choice;
  const fallback = defaultSpeechLanguage(uiLocale, null);
  return fallback === "auto" ? "en" : fallback;
}

/** Minimal structural typing for the browser SpeechRecognition object -
 *  lib.dom carries no types for the prefixed webkit implementation. */
type RecognitionResults = ArrayLike<ArrayLike<{ transcript: string; confidence?: number }>>;
export type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onresult: ((event: { results: RecognitionResults }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
};
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Client only: on the server the answer is always "no". */
export function isBrowserDictationSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

/** A web page can offer dictation with either on-device or browser-vendor recognition. */
export function isClientDictationSupported(): boolean {
  return isLocalDictationSupported() || isBrowserDictationSupported();
}

/** Probe after mount, without requesting a microphone or downloading a model. */
export function useDictationSources() {
  const [sources, setSources] = useState<{ local: boolean; browser: boolean } | null>(null);
  useEffect(() => {
    setSources({ local: isLocalDictationSupported(), browser: isBrowserDictationSupported() });
  }, []);
  return sources;
}

export function readDictationConsent(mode: DictationMode = "browser"): boolean {
  try {
    return window.localStorage.getItem(consentKey(mode)) === "accepted";
  } catch {
    return false;
  }
}

function writeDictationConsent(mode: DictationMode, accepted: boolean): void {
  try {
    if (accepted) window.localStorage.setItem(consentKey(mode), "accepted");
    else window.localStorage.removeItem(consentKey(mode));
  } catch {
    /* the choice still applies on the surfaces that are open now */
  }
}

/** One consent for the whole page: every open surface hears each change. */
// All voice doors in this page share one microphone, including the server recorder.
let activeVoiceInput: symbol | null = null;
export function acquireVoiceInput(): (() => void) | null {
  if (activeVoiceInput !== null) return null;
  const owner = Symbol();
  activeVoiceInput = owner;
  return () => {
    if (activeVoiceInput === owner) activeVoiceInput = null;
  };
}

const consentListeners = new Set<(mode: DictationMode, accepted: boolean) => void>();

/**
 * All recognised segments as one text. Some Android browsers repeat the whole
 * phrase so far in every new segment and give the unfinished ones no
 * confidence; such a segment is dropped when the next one begins with it. A
 * segment the browser is sure of is something the person said: it stays.
 */
export function joinRecognitionResults(results: RecognitionResults): string {
  const kept: { text: string; sure: boolean }[] = [];
  for (let i = 0; i < results.length; i += 1) {
    const text = (results[i][0]?.transcript ?? "").trim();
    if (!text) continue;
    const sure = (results[i][0]?.confidence ?? 0) > 0;
    const previous = kept[kept.length - 1];
    if (
      previous !== undefined &&
      !previous.sure &&
      `${text} `.toLowerCase().startsWith(`${previous.text} `.toLowerCase())
    )
      kept.pop();
    kept.push({ text, sure });
  }
  return kept.map((segment) => segment.text).join(" ");
}

export interface DictationEnd {
  /** Everything recognised in this session ("" when nothing was). */
  readonly text: string;
  /** The browser's own error code, or null when it ended normally. */
  readonly error: string | null;
  readonly language?: string;
}

/**
 * One dictation surface. `onTranscript` receives the whole text so far each
 * time the browser recognises more; `onEnd` fires once when the session is
 * over, never after `abort` or unmount. `onWithdrawn` fires when the consent
 * was withdrawn, on any open surface, and that ended this session.
 */
export function useBrowserDictation(handlers: {
  readonly onTranscript?: (text: string) => void;
  readonly onStart?: () => void;
  readonly onEnd?: (end: DictationEnd) => void;
  readonly onWithdrawn?: () => void;
  /** Clear a local draft still awaiting review after recognition ended. */
  readonly onReviewWithdrawn?: () => void;
}, mode: DictationMode = "browser") {
  /** null until the browser has been asked (server render, first paint). */
  const [supported, setSupported] = useState<boolean | null>(null);
  const [acceptance, setAcceptance] = useState<{ mode: DictationMode; accepted: boolean } | null>(null);
  const acceptedRef = useRef<typeof acceptance>(null);
  const consented = acceptance?.mode === mode && acceptance.accepted;
  const [preparing, setPreparing] = useState(false);
  const [listening, setListening] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const recognitionRef = useRef<Pick<SpeechRecognitionLike, "abort" | "stop"> | null>(null);
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  const abort = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    setListening(false);
    setPreparing(false);
    recognition?.abort();
  }, []);

  useEffect(() => {
    setSupported(mode === "local" ? isLocalDictationSupported() : isBrowserDictationSupported());
    setFailed(false);
    setBusy(false);
    // Withdrawing also ends a dictation that is asking or listening.
    const hear = (source: DictationMode, accepted: boolean) => {
      if (mode !== source) return;
      const wasLocal = mode === "local" && acceptedRef.current?.mode === mode && acceptedRef.current.accepted;
      acceptedRef.current = { mode, accepted };
      setAcceptance(acceptedRef.current);
      if (accepted) return;
      if (!recognitionRef.current) {
        if (wasLocal) handlersRef.current.onReviewWithdrawn?.();
        return;
      }
      abort();
      handlersRef.current.onWithdrawn?.();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") recognitionRef.current?.stop();
    };
    hear(mode, readDictationConsent(mode));
    consentListeners.add(hear);
    document.addEventListener("visibilitychange", onVisibility);
    // Unmount safety: never leave the microphone open.
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      consentListeners.delete(hear);
      abort();
    };
  }, [abort, mode]);

  const setConsent = useCallback((accepted: boolean) => {
    writeDictationConsent(mode, accepted);
    consentListeners.forEach(hear => hear(mode, accepted));
  }, [mode]);

  const stop = useCallback(() => recognitionRef.current?.stop(), []);

  /** `continuous` keeps listening through pauses (a whole work day), instead
   *  of ending after one phrase (a search). */
  const start = useCallback(
    (options: { language: SpeechLanguageChoice; fallbackLanguage?: string; continuous?: boolean }) => {
      if (recognitionRef.current) return;
      if (acceptedRef.current?.mode !== mode || !acceptedRef.current.accepted) return;
      if (document.visibilityState === "hidden") {
        handlersRef.current.onEnd?.({ text: "", error: "aborted" });
        return;
      }
      const reservation = acquireVoiceInput();
      if (!reservation) {
        setBusy(true);
        setFailed(true);
        handlersRef.current.onEnd?.({ text: "", error: "tab-busy" });
        return;
      }
      const release = reservation;
      setBusy(false);
      if (mode === "local") {
        let handle: ReturnType<typeof startLocalDictation> | null = null;
        let started = false;
        let stopped = false;
        const finish = (result: DictationEnd) => {
          if (recognitionRef.current !== session) return;
          recognitionRef.current = null;
          release();
          setListening(false);
          setPreparing(false);
          if (result.error && result.error !== "aborted") setFailed(true);
          handlersRef.current.onEnd?.(result);
        };
        const session = {
          abort() {
            try { handle?.abort(); } finally { release(); }
          },
          stop: () => {
            if (stopped || recognitionRef.current !== session) return;
            stopped = true;
            if (started) handle?.stop();
            else {
              try { handle?.abort(); } finally { finish({ text: "", error: "aborted" }); }
            }
          },
        };
        recognitionRef.current = session;
        setFailed(false);
        setListening(true);
        setPreparing(true);
        try {
          handle = startLocalDictation({
            ...options,
            fallbackLanguage: options.fallbackLanguage ?? "en",
            onStart: () => {
              if (recognitionRef.current !== session || started) return;
              if (document.visibilityState === "hidden") return session.stop();
              started = true;
              setPreparing(false);
              handlersRef.current.onStart?.();
            },
            onTranscript: (text) => {
              if (recognitionRef.current === session) handlersRef.current.onTranscript?.(text);
            },
            onEnd: finish,
          });
          if (recognitionRef.current !== session) handle.abort();
        } catch {
          finish({ text: "", error: "local-unavailable" });
        }
        return;
      }
      let recognition: SpeechRecognitionLike;
      try {
        const Ctor = getSpeechRecognitionCtor();
        if (!Ctor) throw new Error("Speech recognition unavailable");
        recognition = new Ctor();
        recognition.lang = SPEECH_RECOGNITION_TAG[dictationLanguage(options.language, options.fallbackLanguage ?? "en")];
        recognition.continuous = options.continuous ?? false;
        recognition.interimResults = false;
        recognition.maxAlternatives = 1;
      } catch {
        // Support can disappear between the first render and a user gesture.
        release();
        setFailed(true);
        handlersRef.current.onEnd?.({ text: "", error: "unknown" });
        return;
      }

      let text = "";
      let started = false;
      let stopping = false;
      const isCurrent = () => recognitionRef.current === session;
      function finish(error: string | null, terminate = false) {
        if (!isCurrent()) return;
        // Detach first. An abort may synchronously emit another error or end.
        recognitionRef.current = null;
        if (terminate) session.abort();
        release();
        setListening(false);
        if (error && error !== "aborted") setFailed(true);
        handlersRef.current.onEnd?.({ text, error });
      }
      const session = {
        abort() {
          try {
            recognition.abort();
          } catch {
            // A recognizer can reject abort while permission is pending or
            // after it starts. Stop that same instance if the browser allows it.
            try {
              recognition.stop();
            } catch {
              // Already ended or not started yet; a late start retries cleanup.
            }
          } finally {
            release();
          }
        },
        stop() {
          if (stopping || !isCurrent()) return;
          stopping = true;
          // A hidden surface cannot wait for a late permission grant to start.
          if (!started) return finish("aborted", true);
          try {
            recognition.stop();
          } catch {
            finish("unknown", true);
          }
        },
      };
      recognition.onstart = () => {
        // An early abort can fail or race the permission grant. If the browser
        // nevertheless starts this old instance, close it without touching its successor.
        if (!isCurrent()) return session.abort();
        if (stopping || started) return;
        if (document.visibilityState === "hidden") return finish("aborted", true);
        started = true;
        handlersRef.current.onStart?.();
      };
      recognition.onresult = (event) => {
        if (!isCurrent()) return;
        text = joinRecognitionResults(event.results);
        if (text) handlersRef.current.onTranscript?.(text);
      };
      // An error is terminal even if the implementation never delivers end.
      recognition.onerror = (event) => finish(event.error ?? "unknown", true);
      recognition.onend = () => finish(null);
      recognitionRef.current = session;
      setFailed(false);
      setListening(true);
      try {
        recognition.start();
      } catch {
        finish("unknown", true);
      }
    },
    [mode],
  );

  const clearFailure = useCallback(() => {
    setFailed(false);
    setBusy(false);
  }, []);

  return {
    supported,
    consented,
    setConsent,
    preparing,
    listening,
    failed,
    busy,
    clearFailure,
    start,
    stop,
    abort,
  };
}
