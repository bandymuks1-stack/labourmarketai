"use client";

import { VOICE_MAX_SECONDS } from "./constants";

// In ephemeral WebKit contexts the last Cache handle can disappear when the
// worker exits. Hold only the static asset cache for the lifetime of the tab.
const tabCache = new WeakMap<Window, Cache>();

/** A single local session. The caller owns consent and review. No audio leaves
 * the tab, including on failure. Only the worker fetches public model files. */
type LocalOptions = {
  language: string;
  fallbackLanguage: string;
  continuous?: boolean;
  onStart: () => void;
  onTranscript: (text: string) => void;
  onEnd: (result: { text: string; error: string | null; language?: string }) => void;
};

export function isLocalDictationSupported(): boolean {
  return typeof window !== "undefined" && window.isSecureContext &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof Worker === "function" && typeof AudioContext === "function" &&
    typeof AudioWorkletNode === "function" && typeof WebAssembly === "object" &&
    typeof DecompressionStream === "function" && !!globalThis.crypto?.subtle;
}

export function startLocalDictation(options: LocalOptions) {
  let worker: Worker | undefined;
  let ctx: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let node: AudioWorkletNode | undefined;
  let ended = false;
  let stopping = false;
  let recording = false;
  let transcript = "";
  let language: string | undefined;
  let outstanding = 0;
  let deadline: number | undefined;
  let flushTimer: number | undefined;

  function disconnect() {
    window.clearTimeout(flushTimer);
    if (node) {
      node.port.onmessage = null;
      node.port.close();
      node.disconnect();
      node = undefined;
    }
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    if (ctx) void ctx.close().catch(() => undefined);
    ctx = undefined;
  }
  function finish(error: string | null, discard = false) {
    if (ended) return;
    ended = true;
    window.clearTimeout(deadline);
    window.removeEventListener("pagehide", leave);
    document.removeEventListener("visibilitychange", visibility);
    worker?.terminate();
    worker = undefined;
    disconnect();
    if (!discard) options.onEnd({ text: transcript, error, language });
    transcript = "";
  }
  function abort() { finish("aborted", true); }
  function leave() { transcript = ""; finish("aborted"); }
  function visibility() {
    if (document.visibilityState === "hidden") stop();
  }
  function stop() {
    if (ended || stopping) return;
    stopping = true;
    if (!recording || !node) return finish("aborted");
    // Stop input immediately. Only the worklet's final partial buffer remains.
    stream?.getTracks().forEach(track => track.stop());
    node.port.postMessage("flush");
    flushTimer = window.setTimeout(() => finish("audio-capture"), 2000);
  }
  function timeout(ms: number) {
    window.clearTimeout(deadline);
    deadline = window.setTimeout(() => finish("network"), ms);
  }
  async function begin() {
    if (!isLocalDictationSupported() || document.visibilityState === "hidden") {
      return finish("unavailable");
    }
    // Resume synchronously in the original click, including on mobile Safari.
    ctx = new AudioContext();
    const ready = ctx.resume();
    void ready.catch(() => finish("audio-capture"));
    const engine = new Worker("/voice/tinyasr-v1.js");
    worker = engine;
    engine.onerror = engine.onmessageerror = () => finish("unavailable");
    const prepared = Promise.all([ready, ctx.audioWorklet.addModule("/voice/pcm-v1.js")]);
    void prepared.catch(() => finish("audio-capture"));
    engine.onmessage = async ({ data }) => {
      if (ended) return;
      if (data.type === "assets") {
        if (!/^lm-voice-[a-f0-9]{40}$/.test(data.cacheName)) return finish("unavailable");
        try {
          const current = await window.caches.open(data.cacheName);
          if (!ended) tabCache.set(window, current);
        } catch { /* online use remains possible without local storage */ }
        if (ended || stopping || document.hidden) return finish("aborted");
        engine.postMessage({ type: "start", language: options.language, fallback: options.fallbackLanguage });
        return;
      }
      if (data.type === "error") return finish("unavailable");
      if (data.type === "ack") { outstanding--; return; }
      if (data.type === "language") { language = data.language; return; }
      if (data.type === "transcript") {
        transcript = data.text;
        options.onTranscript(transcript);
        return;
      }
      if (data.type === "done") {
        transcript = data.text;
        return finish(null);
      }
      if (data.type !== "ready" || recording || stopping) return;
      try {
        await prepared;
        if (ended || !ctx || document.visibilityState === "hidden") return finish("aborted");
        const granted = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
        if (ended || !ctx || document.hidden) {
          granted.getTracks().forEach(track => track.stop());
          return finish("aborted");
        }
        stream = granted;
        const input = ctx.createMediaStreamSource(stream);
        node = new AudioWorkletNode(ctx, "lm-pcm", { numberOfOutputs: 1, outputChannelCount: [1] });
        node.onprocessorerror = () => finish("audio-capture");
        node.port.onmessage = ({ data: pcm }) => {
          if (ended) return;
          if (pcm === "flushed") {
            disconnect();
            engine.postMessage({ type: "finish" });
            timeout(120_000);
            return;
          }
          // 100 ms frames. Fail visibly on a stalled model load or device
          // instead of silently dropping words or accumulating unbounded PCM.
          if (++outstanding > 900) return finish("unavailable");
          engine.postMessage({ type: "chunk", pcm }, [pcm.buffer]);
        };
        stream.getAudioTracks()[0]?.addEventListener("ended", stop, { once: true });
        input.connect(node).connect(ctx.destination); // output is silence
        recording = true;
        window.clearTimeout(deadline);
        deadline = window.setTimeout(stop, VOICE_MAX_SECONDS * 1000);
        options.onStart();
      } catch (e) {
        finish(e instanceof Error && e.name === "NotAllowedError" ? "not-allowed" : "audio-capture");
      }
    };
    timeout(120_000);
  }
  window.addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", visibility);
  void begin().catch(() => finish("unavailable"));
  return { abort, stop };
}
