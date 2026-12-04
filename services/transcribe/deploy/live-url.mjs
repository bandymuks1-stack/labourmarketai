// Which TRANSCRIBE_URL verify-live.mjs may send the signing secret's tokens to.
// HTTPS anywhere; plaintext HTTP ONLY to this machine's loopback, decided on the
// PARSED hostname (a prefix test would let http://127.0.0.1.evil.example through).
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** The normalised base URL (no trailing slash), or null when it is not allowed. */
export function allowedLiveBase(raw) {
  let u;
  try {
    u = new URL(String(raw ?? ""));
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash) return null;
  if (u.protocol === "https:") return u.href.replace(/\/$/, "");
  if (u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname)) return u.href.replace(/\/$/, "");
  return null;
}
