import { afterEach, describe, expect, it, vi } from "vitest";

import { VOICE_MAX_SECONDS } from "./constants";
import { startLocalDictation } from "./local-dictation";

function fixture() {
  vi.useFakeTimers();
  const events = new EventTarget();
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const getUserMedia = vi.fn(async () => stream);
  const terminate = vi.fn();
  const postMessage = vi.fn();
  const addModule = vi.fn();
  const close = vi.fn(async () => {});
  const port = { onmessage: null as null | ((event: {data: unknown}) => void), close: vi.fn(), postMessage: vi.fn() };
  let send: (msg: Record<string, unknown>) => Promise<void>;
  vi.stubGlobal("window", Object.assign(events, { isSecureContext: true, setTimeout, clearTimeout }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false }));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("AudioContext", class {
    audioWorklet = { addModule };
    close = close;
    resume = async () => {};
    createMediaStreamSource() { return { connect: (node: AudioWorkletNode) => node }; }
  });
  vi.stubGlobal("AudioWorkletNode", class {
    port = port;
    connect() {}
    disconnect() {}
  });
  vi.stubGlobal("Worker", class {
    postMessage = postMessage;
    terminate = terminate;
    onmessage!: (msg: {data: unknown}) => Promise<void>;
    constructor() { send = data => this.onmessage({ data }); }
  });
  const options = { onEnd: vi.fn(), onStart: vi.fn(), onTranscript: vi.fn(), language: "auto", fallbackLanguage: "lt" };
  const start = () => startLocalDictation(options);
  return { ...options, start, send: (type: string, text?: string) => send({ type, text, cacheName: "lm-voice-" + "0".repeat(40) }),
    emit: (data: unknown) => port.onmessage?.({ data }), port, stream, track,
    getUserMedia, terminate, postMessage, close, addModule, events };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("on-device voice transport", () => {
  it("waits for a verified engine, flushes the last fragment and replaces provisional text", async () => {
    const f = fixture();
    const session = f.start();
    expect(f.getUserMedia).not.toHaveBeenCalled();
    expect(f.postMessage).not.toHaveBeenCalled();
    await f.send("assets");
    expect(f.postMessage).toHaveBeenCalledWith({ type: "start", language: "auto", fallback: "lt" });
    await f.send("ready");
    expect(f.getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1 }, video: false });
    expect(f.onStart).toHaveBeenCalledOnce();
    await f.send("transcript", "viens");
    expect(f.onTranscript).toHaveBeenCalledWith("viens");
    session.stop();
    expect(f.track.stop).toHaveBeenCalled();
    expect(f.port.postMessage).toHaveBeenCalledExactlyOnceWith("flush");
    const tail = new Float32Array(9);
    f.emit(tail);
    expect(f.postMessage).toHaveBeenCalledWith({ type: "chunk", pcm: tail }, [tail.buffer]);
    f.emit("flushed");
    expect(f.postMessage).toHaveBeenLastCalledWith({ type: "finish" });
    expect(f.onEnd).not.toHaveBeenCalled();
    await f.send("done", "Vienas.");
    expect(f.onEnd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: "Vienas.", error: null }));
    expect(f.terminate).toHaveBeenCalledOnce();
    expect(f.close).toHaveBeenCalledOnce();
  });

  it("never opens the microphone or falls back to another engine on a model failure", async () => {
    const f = fixture();
    f.start();
    await f.send("error");
    await f.send("ready");
    expect(f.getUserMedia).not.toHaveBeenCalled();
    expect(f.onEnd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ error: "unavailable" }));
    expect(f.terminate).toHaveBeenCalledOnce();
  });

  it("stops a late permission grant after a page transition and releases the owner", async () => {
    const f = fixture();
    let grant!: (stream: typeof f.stream) => void;
    const pending = new Promise<typeof f.stream>(resolve => { grant = resolve; });
    f.getUserMedia.mockReturnValueOnce(pending);
    f.start();
    const ready = f.send("ready");
    await vi.advanceTimersByTimeAsync(1);
    expect(f.getUserMedia).toHaveBeenCalledOnce();
    f.events.dispatchEvent(new Event("pagehide"));
    grant(f.stream);
    await ready;
    expect(f.onEnd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: "", error: "aborted" }));
    expect(f.track.stop).toHaveBeenCalledOnce();
    expect(f.onStart).not.toHaveBeenCalled();
  });

  it("uses the voice time limit and stops if the worklet cannot flush", async () => {
    const f = fixture();
    f.start();
    await f.send("ready");
    vi.advanceTimersByTime(VOICE_MAX_SECONDS * 1000);
    expect(f.track.stop).toHaveBeenCalled();
    expect(f.port.postMessage).toHaveBeenCalledWith("flush");
    vi.advanceTimersByTime(2001);
    expect(f.onEnd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ error: "audio-capture" }));
  });

  it("bounds unacknowledged frames and discards late results", async () => {
    const f = fixture();
    f.start();
    await f.send("ready");
    for (let i = 0; i <= 900; i++) f.emit(new Float32Array(1));
    expect(f.terminate).toHaveBeenCalledOnce();
    expect(f.onEnd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ error: "unavailable" }));
    await f.send("transcript", "stale");
    expect(f.onTranscript).not.toHaveBeenCalled();
  });
});
