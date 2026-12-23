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
 * confidence; such a segment is dropped when the next one begins with it. Two
 * segments the browser is sure of are two things the person said: both stay.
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
      !(previous.sure && sure) &&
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
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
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
    consentListeners.add(hear);
    // Unmount safety: never leave the microphone open.
    return () => {
      consentListeners.delete(hear);
      abort();
    };
  }, [abort]);

  const stop = useCallback(() => recognitionRef.current?.stop(), []);

  /** `continuous` keeps listening through pauses (a whole work day), instead
   *  of ending after one phrase (a search). */
  const start = useCallback(
    (options: { language: SpeechLanguage; continuous?: boolean }) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor || recognitionRef.current) return;
      const recognition = new Ctor();
      const isCurrent = () => recognitionRef.current === recognition;
      let text = "";
      let error: string | null = null;
      const finish = () => {
        if (!isCurrent()) return;
        recognitionRef.current = null;
        setListening(false);
        handlersRef.current.onEnd?.({ text, error });
      };
      recognition.lang = SPEECH_RECOGNITION_TAG[options.language];
      recognition.continuous = options.continuous ?? false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onstart = () => {
        if (isCurrent()) handlersRef.current.onStart?.();
      };
      recognition.onresult = (event) => {
        if (!isCurrent()) return;
        text = joinRecognitionResults(event.results);
        if (text) handlersRef.current.onTranscript?.(text);
      };
      recognition.onerror = (event) => {
        // onend fires after onerror and closes the session. The failure is
        // NAMED by the caller (denied / no speech service / offline).
        if (!isCurrent()) return;
        error = event.error ?? "unknown";
        setFailed(true);
      };
      recognition.onend = finish;
      recognitionRef.current = recognition;
      setFailed(false);
      setListening(true);
      try {
        recognition.start();
      } catch {
        error = "unknown";
        setFailed(true);
        finish();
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
