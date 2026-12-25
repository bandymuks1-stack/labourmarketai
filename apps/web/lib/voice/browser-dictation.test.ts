import { afterEach, describe, expect, it, vi } from "vitest";

import { activeLocales } from "@/lib/i18n/config";
import {
  BROWSER_DICTATION_DISCLOSURE_VERSION,
  SPEECH_RECOGNITION_TAG,
  dictationLanguage,
  isBrowserDictationSupported,
  joinRecognitionResults,
  readDictationConsent,
} from "./browser-dictation";
import { SPEECH_LANGUAGES } from "./capture-model";
import { VOICE_DISCLOSURE_VERSION } from "./constants";

const results = (...texts: string[]) =>
  texts.map((transcript) => [{ transcript }]);

afterEach(() => vi.unstubAllGlobals());

describe("browser dictation", () => {
  it("joins every recognised segment", () => {
    expect(
      joinRecognitionResults(results("Dažiau sienas", " 6 valandas ", "")),
    ).toBe("Dažiau sienas 6 valandas");
    expect(joinRecognitionResults([])).toBe("");
  });

  it("does not write a phrase twice when a browser repeats it in the next segment", () => {
    expect(
      joinRecognitionResults(
        results("dažiau", "Dažiau sienas", "dažiau sienas 6 valandas"),
      ),
    ).toBe("dažiau sienas 6 valandas");
    // a segment that only starts with the same letters is a new phrase
    expect(joinRecognitionResults(results("dažiau", "dažiausiai"))).toBe(
      "dažiau dažiausiai",
    );
  });

  it("keeps a phrase the browser is sure of, though the next one begins like it", () => {
    const sure = (transcript: string, confidence: number) => [
      { transcript, confidence },
    ];
    expect(
      joinRecognitionResults([
        sure("I checked it", 0.9),
        sure("I checked it again", 0.8),
      ]),
    ).toBe("I checked it I checked it again");
    expect(
      joinRecognitionResults([
        sure("I checked it", 0.9),
        sure("I checked it again", 0),
      ]),
    ).toBe("I checked it I checked it again");
    // The unfinished segments of a repeating browser carry no confidence.
    expect(
      joinRecognitionResults([
        sure("dažiau", 0),
        sure("dažiau sienas", 0),
        sure("dažiau sienas 6 valandas", 0.9),
      ]),
    ).toBe("dažiau sienas 6 valandas");
  });

  it("every speech language, and so every active locale, has a recognition tag", () => {
    for (const l of SPEECH_LANGUAGES)
      expect(SPEECH_RECOGNITION_TAG[l]).toMatch(/^[a-z]{2}-[A-Z]{2}$/);
    for (const l of activeLocales)
      expect(SPEECH_RECOGNITION_TAG).toHaveProperty(l);
  });

  it("a browser cannot detect the language: auto becomes the UI language", () => {
    expect(dictationLanguage("pl", "lt")).toBe("pl");
    expect(dictationLanguage("auto", "lt")).toBe("lt");
    expect(dictationLanguage("auto", "xx")).toBe("en");
  });

  it("is offered only where the browser really has it", () => {
    expect(isBrowserDictationSupported()).toBe(false);
    vi.stubGlobal("window", {});
    expect(isBrowserDictationSupported()).toBe(false);
    vi.stubGlobal("window", { webkitSpeechRecognition: class {} });
    expect(isBrowserDictationSupported()).toBe(true);
  });

  it("an acceptance of another disclosure text does not count", () => {
    const store = new Map([["lmai:command-finder-speech-consent:v1", "accepted"]]);
    vi.stubGlobal("window", {
      localStorage: { getItem: (k: string) => store.get(k) ?? null },
    });
    expect(readDictationConsent()).toBe(false);
    store.set(
      `lmai:browser-dictation-consent:${BROWSER_DICTATION_DISCLOSURE_VERSION}`,
      "accepted",
    );
    expect(readDictationConsent()).toBe(true);
  });

  it("the entry names the browser disclosure, never the server one, and fits the field", () => {
    expect(BROWSER_DICTATION_DISCLOSURE_VERSION).not.toBe(VOICE_DISCLOSURE_VERSION);
    expect(BROWSER_DICTATION_DISCLOSURE_VERSION).toMatch(/^browser-/);
    expect(BROWSER_DICTATION_DISCLOSURE_VERSION.length).toBeLessThanOrEqual(40);
  });
});
