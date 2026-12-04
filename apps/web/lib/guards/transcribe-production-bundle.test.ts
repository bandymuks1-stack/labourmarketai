import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { allowedLiveBase } from "../../../../services/transcribe/deploy/live-url.mjs";
import { VOICE_UPLOAD_SEND_TIMEOUT_MS, VOICE_UPLOAD_TIMEOUT_MS } from "../voice/upload-client";

/**
 * The production deploy bundle for services/transcribe (COM-6). It must keep
 * the service private behind TLS, never carry a secret, and never print one.
 */
const DEPLOY = join(__dirname, "..", "..", "..", "..", "services", "transcribe", "deploy");
const read = (f: string) => readFileSync(join(DEPLOY, f), "utf8").replace(/\r/g, "");

describe("transcribe production bundle", () => {
  const compose = read("docker-compose.prod.yml");

  it("publishes the transcribe container on loopback only (nginx on the VPS is the public door)", () => {
    expect(compose).toContain('- "127.0.0.1:${TRANSCRIBE_HOST_PORT:-8085}:8085"');
    expect(compose).not.toMatch(/- "(0\.0\.0\.0:)?8085:8085"/);
  });

  it("Caddy (80/443) is opt-in only, never started by default on the production VPS", () => {
    const at = compose.indexOf("\n  caddy:\n");
    expect(at).toBeGreaterThan(0);
    expect(compose.slice(at)).toMatch(/^\n  caddy:\n    profiles: \["standalone-tls"\]/);
    expect(compose.slice(0, at)).not.toMatch(/"(80|443):(80|443)"/);
  });

  it("the read-only container keeps its idempotency cache on the private tmpfs", () => {
    expect(compose).toContain("IDEMPOTENCY_CACHE_DIR: /tmp/idem");
    expect(compose).toContain("- /tmp:uid=10001,gid=10001,mode=0700");
  });

  it("the nginx vhost proxies only the two API paths to loopback and 404s the rest", () => {
    const ng = read("transcribe.labourmarket.ai.nginx.conf");
    expect(ng).toContain("location = /healthz");
    expect(ng).toContain("location = /v1/transcribe");
    expect(ng).toContain("location / { return 404; }");
    expect(ng.match(/proxy_pass http:\/\/127\.0\.0\.1:8085;/g)).toHaveLength(2);
    expect(ng).toContain("NOT ACTIVE");
  });

  it("requires the token and hostname from .env, with no inline secret", () => {
    expect(compose).toContain("TRANSCRIBE_TOKEN: ${TRANSCRIBE_TOKEN:?");
    expect(compose).toContain("${TRANSCRIBE_HOSTNAME:?");
    expect(compose).not.toMatch(/TRANSCRIBE_TOKEN:\s*[0-9a-f]{32,}/i);
  });

  it("sizes the RAM-backed /tmp per job and caps the decoded PCM before the duration check", () => {
    const server = readFileSync(join(DEPLOY, "..", "server.mjs"), "utf8");
    const ffmpeg = server.match(/run\("ffmpeg", \[[^\]]*\]/)?.[0] ?? "";
    expect(ffmpeg).toContain('"-t", String(MAX_DURATION_S + 1)');
    // upload (25 MiB) + PCM at 16 kHz mono 16-bit for MAX + 1 s, per job
    const maxS = Number(compose.match(/MAX_DURATION_SECONDS: \$\{MAX_DURATION_SECONDS:-(\d+)\}/)?.[1]);
    const perJob = 25 * 1024 * 1024 + (maxS + 1) * 32_000;
    expect(perJob).toBeLessThan(64 * 1024 * 1024);
    // the tmpfs size is configurable and its default covers the default job count
    const tmpfsMiB = Number(compose.match(/mode=0700,size=\$\{TRANSCRIBE_TMPFS_SIZE:-(\d+)m\}/)?.[1]);
    const jobs = Number(compose.match(/MAX_CONCURRENT_JOBS: \$\{MAX_CONCURRENT_JOBS:-(\d+)\}/)?.[1]);
    expect(tmpfsMiB * 1024 * 1024).toBeGreaterThanOrEqual(jobs * perJob);
    expect(compose).toContain("TRANSCRIBE_TMPFS_SIZE = 64m x MAX_CONCURRENT_JOBS");
    // and the service itself refuses a /tmp too small for the configured concurrency
    expect(server).toContain("const TMP_BYTES_PER_JOB = MAX_BODY_BYTES + (MAX_DURATION_S + 1) * 32_000;");
    expect(server).toContain("total < MAX_CONCURRENT_JOBS * TMP_BYTES_PER_JOB");
  });

  it("takes the job slot only after the body is fully received (a slow uploader blocks nobody)", () => {
    const server = readFileSync(join(DEPLOY, "..", "server.mjs"), "utf8");
    const read = server.indexOf("body = await readBody(req, cap);");
    const take = server.indexOf("if (!takeJobSlot()) return busy();");
    expect(read).toBeGreaterThan(0);
    expect(take).toBeGreaterThan(read);
    expect(server.slice(0, read)).not.toMatch(/takeJobSlot\(\)/);
    expect(server.match(/jobSlots\.take\(\)/g)).toHaveLength(1);
  });

  it("holds the job slot until the subprocesses exit and kills them when the client leaves", () => {
    const server = readFileSync(join(DEPLOY, "..", "server.mjs"), "utf8");
    // a close (tab closed) never releases; it kills the subprocesses instead
    expect(server).not.toMatch(/res\.once\("close", release\)/);
    expect(server).toContain('res.once("close", () => { if (!res.writableFinished) job.abort(); });');
    // a flushed answer never frees the slot by itself (the work dir may still be on /tmp)
    expect(server).not.toMatch(/res\.once\("finish"/);
    expect(server.replace(/\r/g, "")).toMatch(/finally \{\n\s*release\(\);/);
  });

  it("frees the job slot and answers only after the work dir is removed", () => {
    const server = readFileSync(join(DEPLOY, "..", "server.mjs"), "utf8").replace(/\r/g, "");
    const rmAt = server.indexOf("await rm(work, { recursive: true, force: true });");
    const releaseAt = server.indexOf("releaseJobSlot();");
    const replyAt = server.indexOf("return reply(outcome.status, outcome.body);");
    expect(rmAt).toBeGreaterThan(0);
    expect(releaseAt).toBeGreaterThan(rmAt);
    expect(replyAt).toBeGreaterThan(releaseAt);
    // the work itself never replies: it returns an outcome the caller sends after cleanup
    const work = server.slice(server.indexOf("async function transcribeInWorkDir("));
    expect(work).not.toMatch(/\breply\(/);
  });

  it("holds the upload slot while the body is buffered, until the job slot takes it over", () => {
    const server = readFileSync(join(DEPLOY, "..", "server.mjs"), "utf8").replace(/\r/g, "");
    const readAt = server.indexOf("body = await readBody(req, cap);");
    const cacheAt = server.indexOf('handle = await open(file, "r");');
    const takeAt = server.indexOf("if (!takeJobSlot()) return busy();");
    const endAt = server.indexOf("phase.end();", takeAt);
    expect(readAt).toBeGreaterThan(0);
    expect(cacheAt).toBeGreaterThan(readAt);
    expect(endAt).toBeGreaterThan(takeAt);
    // nothing between receiving the body and the job slot ends the upload phase
    expect(server.slice(readAt, takeAt)).not.toMatch(/phase\.end\(\)|releaseUpload\(\)/);
    expect(server).toContain("phase.hold(upload);");
  });

  it("limits token uploads to one in flight per subject, before the token is consumed", () => {
    const server = readFileSync(join(DEPLOY, "..", "server.mjs"), "utf8").replace(/\r/g, "");
    const takeAt = server.indexOf("subjectUploads.take(auth.claims.sub)");
    const consumeAt = server.indexOf("replayGuard.consume(auth.claims)");
    expect(takeAt).toBeGreaterThan(0);
    expect(consumeAt).toBeGreaterThan(takeAt);
    expect(server).toContain('code: "upload_in_progress" }, { "retry-after": String(BUSY_RETRY_AFTER_S) }');
    // the global upload pool stays
    expect(server).toContain("const upload = uploadSlots.take();");
  });

  it("keeps the container read-only with tmpfs and a memory cap", () => {
    expect(compose).toContain("read_only: true");
    expect(compose).toContain("tmpfs:");
    expect(compose).toContain("memory:");
  });

  it("Caddy proxies only the two API paths and 404s the rest", () => {
    const caddy = read("Caddyfile");
    expect(caddy).toContain("/healthz /v1/transcribe");
    expect(caddy).toContain("respond 404");
    // `encode` takes encoder names (gzip, zstd); `encode off` is not valid Caddy config.
    expect(caddy).not.toMatch(/^\s*encode\s+off/m);
  });

  it("bootstrap generates the token with a CSPRNG into a 600 file and never echoes it", () => {
    const sh = read("bootstrap.sh");
    expect(sh).toContain("openssl rand -hex 32");
    expect(sh).toContain("umask 077");
    expect(sh).toContain("not shown");
  });

  it("verify-live sends plaintext only to an exact loopback hostname, decided on the parsed URL", () => {
    expect(allowedLiveBase("https://transcribe.labourmarket.ai/")).toBe("https://transcribe.labourmarket.ai");
    expect(allowedLiveBase("http://127.0.0.1:8085")).toBe("http://127.0.0.1:8085");
    expect(allowedLiveBase("http://[::1]:8085/")).toBe("http://[::1]:8085");
    expect(allowedLiveBase("http://localhost:8085")).toBe("http://localhost:8085");
    for (const bad of [
      "http://127.0.0.1.evil.com",
      "http://127.0.0.1.evil.com:8085",
      "http://localhost.evil.com",
      "http://transcribe.labourmarket.ai",
      "http://user:pass@127.0.0.1",
      "https://transcribe.labourmarket.ai/?x=1",
      "ftp://127.0.0.1",
      "",
      "not a url",
    ]) {
      expect(allowedLiveBase(bad), bad).toBeNull();
    }
    const js = read("verify-live.mjs");
    expect(js).toContain("const base = allowedLiveBase(process.env.TRANSCRIBE_URL);");
    expect(js).not.toMatch(/startsWith\("http:\/\/127/);
  });

  it("verify-live never logs the token", () => {
    const js = read("verify-live.mjs");
    expect(js).not.toMatch(/console\.\w+\([^)]*secret/);
  });

  it("runs one engine job at a time inside the memory cap", () => {
    expect(compose).toContain("MAX_CONCURRENT_JOBS: ${MAX_CONCURRENT_JOBS:-1}");
    const server = readFileSync(join(DEPLOY, "..", "server.mjs"), "utf8");
    expect(server).toMatch(/process\.env\.MAX_CONCURRENT_JOBS \|\| 1/);
  });

  it("proxy and browser budgets outlast the service's worst case after the upload", () => {
    const server = readFileSync(join(DEPLOY, "..", "server.mjs"), "utf8");
    // every bounded subprocess before whisper (ffprobe, ffmpeg) + the whisper budget
    const subprocessMs = [...server.matchAll(/\],\s*(\d[\d_]*)\);/g)]
      .map((m) => Number(m[1].replace(/_/g, "")))
      .reduce((a, b) => a + b, 0);
    const whisperMs = Number(compose.match(/WHISPER_TIMEOUT_MS: \$\{WHISPER_TIMEOUT_MS:-(\d+)\}/)?.[1]);
    expect(subprocessMs).toBeGreaterThan(0);
    const worstS = (subprocessMs + whisperMs) / 1000;
    const nginxS = Number(read("transcribe.labourmarket.ai.nginx.conf").match(/proxy_read_timeout (\d+)s;/)?.[1]);
    const caddyS = Number(read("Caddyfile").match(/response_header_timeout (\d+)s/)?.[1]);
    expect(nginxS).toBeGreaterThan(worstS);
    expect(caddyS).toBeGreaterThan(worstS);
    expect(VOICE_UPLOAD_TIMEOUT_MS / 1000).toBeGreaterThan(Math.max(nginxS, caddyS));
  });

  it("the service keeps receiving a body for longer than the browser's upload budget", () => {
    const server = readFileSync(join(DEPLOY, "..", "server.mjs"), "utf8");
    const receiveMs = Number(server.match(/const UPLOAD_RECEIVE_TIMEOUT_MS = (\d[\d_]*);/)?.[1].replace(/_/g, ""));
    expect(server).toContain("server.requestTimeout = UPLOAD_RECEIVE_TIMEOUT_MS;");
    expect(receiveMs).toBeGreaterThan(VOICE_UPLOAD_SEND_TIMEOUT_MS);
  });

  it("both proxies admit at least the service's 25 MiB body, so the service answers the 413", () => {
    const cap = 25 * 1024 * 1024;
    const caddy = read("Caddyfile").match(/max_size (\d+)MiB/);
    expect(caddy).not.toBeNull();
    expect(Number(caddy?.[1]) * 1024 * 1024).toBeGreaterThanOrEqual(cap);
    const ng = read("transcribe.labourmarket.ai.nginx.conf").match(/client_max_body_size (\d+)m;/);
    expect(Number(ng?.[1]) * 1024 * 1024).toBeGreaterThanOrEqual(cap);
  });

  it("bootstrap never hides an openssl failure inside echo and never leaves a partial .env", () => {
    const sh = read("bootstrap.sh");
    expect(sh).not.toMatch(/echo "[^"]*\$\(openssl/);
    expect(sh).toContain("token=$(openssl rand -hex 32)");
    expect(sh).toContain('mv "$tmp" .env');
  });

  it("verify-live requires real audio and accepts only the documented code for the probe upload", () => {
    const js = read("verify-live.mjs");
    expect(js).toContain('if (!audioFile)');
    expect(js).toContain('r.status === 400 && firstCode === "undecodable"');
    expect(js).not.toContain("r.status !== 401 && r.status !== 403");
  });

  it("verify-live waits for the real transcript longer than the service's worst case (not fetch's 300 s)", () => {
    const js = read("verify-live.mjs");
    const ms = Number(js.match(/const LONG_REQUEST_TIMEOUT_MS = (\d[\d_]*);/)?.[1].replace(/_/g, ""));
    // ffmpeg 60 s + ffprobe 20 s + whisper 300 s
    expect(ms).toBeGreaterThan(380_000);
    expect(js).toContain("await postLong(");
  });

  it("the runbook keeps TLS on our origin: DNS-only record, never a Cloudflare-proxied one", () => {
    const rb = readFileSync(join(DEPLOY, "..", "..", "..", "docs", "VOICE_TRANSCRIBE_PRODUCTION_RUNBOOK_V1.md"), "utf8");
    // no proxied option, no Origin CA certificate for the transcription host, no 100 s edge budget
    expect(rb).not.toMatch(/\*\*Proxied record\*\*/);
    expect(rb).not.toMatch(/Origin CA certificate that covers\s+`?transcribe/);
    expect(rb).not.toMatch(/within 100 s/);
    expect(rb).toContain("**DNS-only (grey-cloud) record with TLS terminated by our own");
    expect(rb).toMatch(/never proxied/);
    expect(read("transcribe.labourmarket.ai.nginx.conf")).toContain("never Cloudflare-proxied");
  });

  it("the runbook never asks the operator to type the signing secret", () => {
    const rb = readFileSync(join(DEPLOY, "..", "..", "..", "docs", "VOICE_TRANSCRIBE_PRODUCTION_RUNBOOK_V1.md"), "utf8");
    expect(rb).not.toMatch(/TRANSCRIBE_TOKEN=<token>/);
    expect(rb).toContain(". services/transcribe/deploy/.env");
  });

  it("the committed env example carries no token value", () => {
    const env = readFileSync(join(DEPLOY, "..", ".env.example"), "utf8");
    expect(env).toMatch(/^TRANSCRIBE_TOKEN=\s*$/m);
  });
});
