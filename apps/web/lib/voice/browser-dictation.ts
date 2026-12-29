"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  defaultSpeechLanguage,
  type SpeechLanguage,
  type SpeechLanguageChoice,
} from "./capture-model";

/**
 * BROWSER DICTATION - the ONE adapter over the browser's own Web Speech API.
 * Used by the command finder, and by the voice journal page and the chat
 * microphone only while no speech server is configured.
 *
 * HONESTY: depending on the browser (Chrome, Safari) the browser VENDOR's
 * speech service receives the audio, so nothing starts before the person has
 * accepted that disclosure (owner decision U-26, option A; remembered per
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

const SPEECH_CONSENT_KEY = `lmai:browser-dictation-consent:${BROWSER_DICTATION_DISCLOSURE_VERSION}`;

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

export function readDictationConsent(): boolean {
  try {
    return window.localStorage.getItem(SPEECH_CONSENT_KEY) === "accepted";
  } catch {
    return false;
  }
}

function writeDictationConsent(accepted: boolean): void {
  try {
    if (accepted) window.localStorage.setItem(SPEECH_CONSENT_KEY, "accepted");
    else window.localStorage.removeItem(SPEECH_CONSENT_KEY);
  } catch {
    /* the choice still applies on the surfaces that are open now */
  }
}

/** One consent for the whole page: every open surface hears each change. */
const consentListeners = new Set<(accepted: boolean) => void>();

function setDictationConsent(accepted: boolean): void {
  writeDictationConsent(accepted);
  consentListeners.forEach((hear) => hear(accepted));
}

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
}) {
  /** null until the browser has been asked (server render, first paint). */
  const [supported, setSupported] = useState<boolean | null>(null);
  const [consented, setConsented] = useState(false);
  const [listening, setListening] = useState(false);
  const [failed, setFailed] = useState(false);
  const recognitionRef = useRef<Pick<SpeechRecognitionLike, "abort" | "stop"> | null>(null);
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  const abort = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    setListening(false);
    recognition?.abort();
  }, []);

  useEffect(() => {
    setSupported(isBrowserDictationSupported());
    setConsented(readDictationConsent());
    // Withdrawing also ends a dictation that is asking or listening.
    const hear = (accepted: boolean) => {
      setConsented(accepted);
      if (accepted || !recognitionRef.current) return;
      abort();
      handlersRef.current.onWithdrawn?.();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") recognitionRef.current?.stop();
    };
    consentListeners.add(hear);
    document.addEventListener("visibilitychange", onVisibility);
    // Unmount safety: never leave the microphone open.
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      consentListeners.delete(hear);
      abort();
    };
  }, [abort]);

  const stop = useCallback(() => recognitionRef.current?.stop(), []);

  /** `continuous` keeps listening through pauses (a whole work day), instead
   *  of ending after one phrase (a search). */
  const start = useCallback(
    (options: { language: SpeechLanguage; continuous?: boolean }) => {
      if (recognitionRef.current) return;
      let recognition: SpeechRecognitionLike;
      try {
        const Ctor = getSpeechRecognitionCtor();
        if (!Ctor) throw new Error("Speech recognition unavailable");
        recognition = new Ctor();
        recognition.lang = SPEECH_RECOGNITION_TAG[options.language];
        recognition.continuous = options.continuous ?? false;
        recognition.interimResults = false;
        recognition.maxAlternatives = 1;
      } catch {
        // Support can disappear between the first render and a user gesture.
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
    [],
  );

  const clearFailure = useCallback(() => setFailed(false), []);

  return {
    supported,
    consented,
    setConsent: setDictationConsent,
    listening,
    failed,
    clearFailure,
    start,
    stop,
    abort,
  };
}
