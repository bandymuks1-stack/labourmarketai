import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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

  it("verify-live never logs the token", () => {
    const js = read("verify-live.mjs");
    expect(js).not.toMatch(/console\.\w+\([^)]*secret/);
  });

  it("the committed env example carries no token value", () => {
    const env = readFileSync(join(DEPLOY, "..", ".env.example"), "utf8");
    expect(env).toMatch(/^TRANSCRIBE_TOKEN=\s*$/m);
  });
});
