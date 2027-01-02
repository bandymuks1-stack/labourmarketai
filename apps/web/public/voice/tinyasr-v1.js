// Dedicated same-origin worker. One recording per instance. No remote code
// evaluation, shared buffers, audio cache, upload or account credentials.
/*!
TinyASR and TinyLID, unmodified single-thread WebAssembly release and compressed model files
https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84
https://huggingface.co/TelegramMessenger/TinyASR/tree/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239
The browser fetches version-pinned binaries and models from the GitHub revision above.
The model card is a reference. It is not a second source for cached files.
Recognition and language identification run in the browser. The integration uses
the upstream C API and streaming event format, with a separate local adapter.

The included Silero VAD model is subject to the following license.
https://github.com/snakers4/silero-vad

MIT License

Copyright (c) 2020-present Silero Team

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
TinyASR and ASR model license

                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
*/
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

// Never install a window or shared-worker listener. Dedicated worker messages
// have an empty origin in browsers. Only the creating page owns this channel.
if (typeof DedicatedWorkerGlobalScope !== "undefined" && self instanceof DedicatedWorkerGlobalScope) {
  let queue = Promise.resolve();
  let failed = false;
  self.onmessage = (event) => {
    if (!event.isTrusted || (event.origin !== "" && (event.origin === "null" || event.origin !== self.location.origin))) return;
    const { data } = event;
    queue = queue.then(() => failed ? undefined : receive(data)).catch(() => {
      failed = true;
      postMessage({ type: "error" });
      self.close();
    });
  };
  postMessage({ type: "assets", cacheName });
}
