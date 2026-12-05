#!/usr/bin/env node
// Technical proof against a LIVE host. Never prints the token or a transcript.
// The token comes from the environment, never typed (runbook: source deploy/.env in a subshell).
//   TRANSCRIBE_URL=https://host TRANSCRIBE_TOKEN=<from .env> [PROOF_ORIGIN=https://labourmarket.ai] \
//   AUDIO_FILE=speech.wav node verify-live.mjs
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { randomUUID } from "node:crypto";
import { signUploadToken } from "../upload-auth.mjs";
import { allowedLiveBase } from "./live-url.mjs";

const base = allowedLiveBase(process.env.TRANSCRIBE_URL);
const secret = process.env.TRANSCRIBE_TOKEN ?? "";
const origin = process.env.PROOF_ORIGIN ?? "https://labourmarket.ai";
if (!base || secret.length < 32) {
  console.error("set TRANSCRIBE_URL (https, or http only to 127.0.0.1 / ::1 / localhost) and TRANSCRIBE_TOKEN (32+ chars)");
  process.exit(2);
}
// The real-audio transcript is the proof that matters; without it the run is not a pass.
const audioFile = process.env.AUDIO_FILE ?? "";
if (!audioFile) {
  console.error("set AUDIO_FILE to a short real-speech recording (wav/webm/ogg/mp3)");
  process.exit(2);
}
const audio = readFileSync(audioFile);
const mint = () =>
  signUploadToken(secret, {
    v: 1, scope: "transcribe", sub: "verify-live", jti: randomUUID(),
    exp: Math.floor(Date.now() / 1000) + 120, max: 25 * 1024 * 1024,
  });
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };
// The real-audio POST can legitimately wait up to the service's worst case after the
// upload (ffmpeg 60 s + ffprobe 20 s + WHISPER_TIMEOUT_MS 300 s = 380 s). Node's global
// fetch gives up on response headers after 300 s (undici headersTimeout), which would
// report a slow but healthy host as a failure, so that one request uses node:http(s)
// with its own whole-request deadline above the worst case (the browser's 420 s).
const LONG_REQUEST_TIMEOUT_MS = 420_000;
const postLong = (headers, body) =>
  new Promise((resolve, reject) => {
    const u = new URL(`${base}/v1/transcribe?language=en`);
    const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(u, {
      method: "POST",
      headers: { "content-type": "audio/wav", "content-length": String(body.length), ...headers },
    });
    const timer = setTimeout(() => req.destroy(new Error("timeout")), LONG_REQUEST_TIMEOUT_MS);
    req.on("response", (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { text += c; });
      res.on("end", () => {
        clearTimeout(timer);
        let json = {};
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on("error", (e) => { clearTimeout(timer); reject(e); });
    req.end(body);
  });
const post = (headers, body = new Uint8Array(2048)) =>
  fetch(`${base}/v1/transcribe?language=en`, { method: "POST", headers: { "content-type": "audio/wav", ...headers }, body });

let r = await fetch(`${base}/healthz`);
check("healthz 200 over TLS", r.status === 200);
r = await post({});
check("no auth refused (401)", r.status === 401, `got ${r.status}`);
r = await post({ authorization: "Bearer wrong" });
check("wrong bearer refused (401)", r.status === 401, `got ${r.status}`);
r = await post({ authorization: `Bearer ${mint()}`, origin: "https://evil.example" });
check("signed token from other origin refused (403)", r.status === 403, `got ${r.status}`);
r = await fetch(`${base}/v1/transcribe`, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
check("preflight from other origin has no ACAO", !r.headers.get("access-control-allow-origin"));
r = await fetch(`${base}/v1/transcribe`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" } });
check("preflight from app origin allowed", r.headers.get("access-control-allow-origin") === origin);
const tok = mint();
r = await post({ authorization: `Bearer ${tok}`, origin });
// 2048 zero bytes are not audio: past auth, origin and size, the decoder refuses them
// with the documented 400 `undecodable`. Anything else (5xx included) is a failure.
const firstCode = (await r.json().catch(() => ({}))).code;
check("allowed origin passes auth and reaches the decoder (400 undecodable)", r.status === 400 && firstCode === "undecodable", `got ${r.status} ${firstCode ?? ""}`);
r = await post({ authorization: `Bearer ${tok}`, origin });
check("replayed single-use token refused (401)", r.status === 401, `got ${r.status}`);

{
  const t0 = Date.now();
  const long = await postLong({ authorization: `Bearer ${mint()}`, origin }, audio).catch(() => ({ status: 0, json: {} }));
  r = { status: long.status };
  const j = long.json;
  const wall = (Date.now() - t0) / 1000;
  check("real audio transcribed", r.status === 200 && typeof j.transcript === "string" && j.transcript.trim().length > 0,
    `status=${r.status} chars=${(j.transcript ?? "").length} audio=${j.durationSeconds}s wall=${wall.toFixed(1)}s realtimeFactor=${j.durationSeconds ? (wall / j.durationSeconds).toFixed(2) : "n/a"}`);
}
process.exitCode = results.every(Boolean) ? 0 : 1;
