// Dedicated same-origin worker. One recording per instance. No remote code
// evaluation, shared buffers, audio cache, upload or account credentials.
// TinyASR / TinyLID (Apache-2.0) and Silero VAD (MIT): see NOTICE.txt.
"use strict";
const release = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84";
const cacheName = "lm-voice-" + release;
const assets = {
  "web/tinyasr.wasm": [885977, "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7", 885977],
  "models/lt-lv.tzf.gz": [36807639, "908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991", 41175992],
  "models/en-ru-uk.tzf.gz": [33400935, "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53", 38257705],
  "models/fr-de.tzf.gz": [32274593, "bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226", 37013290],
  "models/pl-cs-sk.tzf.gz": [31813790, "571550b959e5214de3d8426db75cf108eda63bb532795200c32f0838fbb91849", 39697123],
  "models/nl-sv-no-da-is-af.tzf.gz": [38278216, "f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234", 42774575],
  "models/hu-fi-et.tzf.gz": [37774766, "1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353", 42240304],
  "models/silero_vad.onnx.gz": [1936861, "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13", 2204103],
  "models/tinylid.bin.gz": [3878012, "3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79", 4443098],
};
const packs = {
  lt: "lt-lv", lv: "lt-lv",
  en: "en-ru-uk", ru: "en-ru-uk", uk: "en-ru-uk",
  de: "fr-de", pl: "pl-cs-sk", fi: "hu-fi-et", et: "hu-fi-et",
  nl: "nl-sv-no-da-is-af", da: "nl-sv-no-da-is-af",
  no: "nl-sv-no-da-is-af", sv: "nl-sv-no-da-is-af",
};

async function readExactly(body, length) {
  const reader = body.getReader();
  const result = new Uint8Array(length);
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      result.set(value, offset);
      offset += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (offset !== length) throw Error("incomplete");
  return result;
}

async function verified(file) {
  if (!Object.hasOwn(assets, file)) throw Error("unknown asset");
  const [size, expected, unpacked] = assets[file];
  const url = "https://raw.githubusercontent.com/dkaraush/tinyasr/" + release + "/" + file;
  async function check(response) {
    if (!response.ok || !response.body) throw Error("download");
    const bytes = await readExactly(response.body, size);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") !== expected) {
      throw Error("integrity");
    }
    return bytes;
  }
  let store, bytes;
  try {
    store = await caches.open(cacheName);
    const saved = await store.match(url);
    if (saved) {
      try { bytes = await check(saved); }
      catch { await store.delete(url).catch(() => false); }
    }
  } catch {
    // Private storage may be unavailable. A verified online load still works.
    store = undefined;
  }
  if (!bytes) {
    bytes = await check(await fetch(url, {
      method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
    }));
    if (store) await store.put(url, new Response(bytes)).catch(() => undefined);
  }
  if (!file.endsWith(".gz")) return bytes;
  // WebKit can resolve Blob.stream() via a blob URL that fails offline.
  const compressed = new ReadableStream({
    start(controller) { controller.enqueue(bytes); controller.close(); },
  });
  return readExactly(compressed.pipeThrough(new DecompressionStream("gzip")), unpacked);
}

let api, detector, session, fallback;
let language;
let confirmed = [], previous = "";
let frames = [], samples = 0;
let detectAfter = 4 * 16000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function stringAt(pointer) {
  if (!pointer) throw Error("missing string");
  const raw = new Uint8Array(api.memory.buffer, pointer);
  const end = raw.indexOf(0);
  if (end < 0) throw Error("unterminated");
  return decoder.decode(raw.subarray(0, end));
}

// The WASM heap can grow at every allocation. Never retain a JS view across calls.
function withBytes(data, run) {
  const len = data.byteLength;
  const ptr = api.tinyasr_alloc(len);
  if (!ptr) throw Error("allocation");
  try {
    new Uint8Array(api.memory.buffer, ptr, len).set(new Uint8Array(data.buffer, data.byteOffset, len));
    return run(ptr, len);
  } finally {
    api.tinyasr_dealloc(ptr, len);
  }
}

function identify() {
  const audio = new Float32Array(samples);
  let offset = 0;
  for (const chunk of frames) { audio.set(chunk, offset); offset += chunk.length; }
  const count = api.tinylid_num_languages(detector);
  const probs = new Float32Array(count);
  const ok = withBytes(audio, pcm => withBytes(probs, out => {
    const status = api.tinylid_predict(detector, pcm, samples, 16000, 0, out);
    probs.set(new Float32Array(api.memory.buffer, out, count));
    return status === 0;
  }));
  if (!ok) throw Error("language");
  let best = fallback, score = 0.1;
  for (let i = 0; i < count; i++) {
    if (probs[i] <= score) continue;
    const id = languageCodes[i];
    if (Object.hasOwn(packs, id)) { best = id; score = probs[i]; }
  }
  return { best, score };
}
const languageCodes = [];

async function recognize(code) {
  if (!Object.hasOwn(packs, code)) throw Error("unsupported language");
  language = code;
  postMessage({ type: "language", language });
  const [weights, vad] = await Promise.all([
    verified("models/" + packs[code] + ".tzf.gz"),
    verified("models/silero_vad.onnx.gz"),
  ]);
  const model = withBytes(weights, (a, n) => withBytes(vad, (v, size) =>
    withBytes(new Uint8Array(512), (err, len) => api.tinyasr_load(a, n, v, size, err, len))));
  if (!model) throw Error("model");
  const tag = code === "no" ? "no-Bokmål" : code;
  // Streaming first pass and full-context second pass (beam 1), including
  // the model's own punctuation. Finishing can revise the entire utterance.
  session = withBytes(encoder.encode(tag + "\0"), lang =>
    withBytes(new Uint8Array(512), (err, len) =>
      api.tinyasr_session_new(model, lang, api.tinyasr_clock(), 1, 0, err, len)));
  if (!session) throw Error("session");
}

function update(pointer) {
  const events = JSON.parse(stringAt(pointer));
  if (!events.length) return;
  let tentative = [];
  for (const event of events) {
    if (event.type === "partial") tentative = event.open.concat(event.tail);
    if (event.type === "commit" || event.type === "replace") {
      confirmed = event.type === "replace" ? event.words : confirmed.concat(event.words);
      tentative = [];
    }
  }
  const text = confirmed.concat(tentative).map((w, index) =>
    (index && !w.join ? " " : "") + w.text).join("").trim();
  if (text !== previous) {
    previous = text;
    postMessage({ type: "transcript", text });
  }
}
function push(chunk) {
  withBytes(chunk, p => update(api.tinyasr_session_push(session, p, chunk.length)));
}

async function receive(msg) {
  if (msg.type === "start") {
    const binary = await verified("web/tinyasr.wasm");
    const { instance } = await WebAssembly.instantiate(binary, { env: { now: () => performance.now() / 1000 } });
    api = instance.exports;
    if (msg.language === "auto") {
      const preferred = msg.fallback.toLowerCase().split("-")[0];
      fallback = Object.hasOwn(packs, preferred) ? preferred : "en";
      const lid = await verified("models/tinylid.bin.gz");
      detector = withBytes(lid, (p, n) => api.tinylid_load(p, n));
      if (!detector) throw Error("detector");
      for (let i = 0; i < api.tinylid_num_languages(detector); i++) {
        languageCodes.push(stringAt(api.tinylid_language(detector, i)));
      }
    } else await recognize(msg.language);
    postMessage({ type: "ready" });
    return;
  }
  if (msg.type === "chunk") {
    if (session) push(msg.pcm);
    else {
      frames.push(msg.pcm);
      samples += msg.pcm.length;
    }
  }
  // Gate only the beginning of automatic mode. Replay the prefix once,
  // including short utterances that stopped before detection completed.
  if (!session && (samples >= detectAfter || msg.type === "finish") && samples) {
    const { best, score } = identify();
    // One bounded retry for an uncertain prefix, before fetching a language
    // pack. Never make a short utterance wait for more audio after Stop.
    if (msg.type === "chunk" && score < 0.25 && samples < 6 * 16000) {
      detectAfter = 6 * 16000;
      postMessage({ type: "ack" });
      return;
    }
    api.tinylid_free(detector);
    detector = 0;
    await recognize(best);
    for (const frame of frames) push(frame);
    frames = [];
  }
  if (msg.type === "chunk") postMessage({ type: "ack" });
  if (msg.type === "finish") {
    if (session) {
      update(api.tinyasr_session_finish(session));
      api.tinyasr_session_free(session);
    }
    postMessage({ type: "done", text: previous, language, heap: api.memory.buffer.byteLength });
    self.close();
  }
}

postMessage({ type: "assets", cacheName });
let queue = Promise.resolve();
let failed = false;
self.onmessage = ({ data }) => {
  queue = queue.then(() => failed ? undefined : receive(data)).catch(() => {
    failed = true;
    postMessage({ type: "error" });
    self.close();
  });
};
