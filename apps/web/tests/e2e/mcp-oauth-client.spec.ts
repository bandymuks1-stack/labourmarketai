import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import { type Browser, expect, test } from "./prod-walk";

/**
 * EXTERNAL MCP CLIENT CONFORMANCE — the OAuth chain a real assistant runs,
 * scripted, against a real origin and its real authorization server.
 *
 * `prod-mcp-chain.spec.ts` proves the MCP SERVER with a bearer the walk
 * minted itself. This spec proves the half that only a CLIENT exercises and
 * that Claude's and ChatGPT's connector clients are strict about (their
 * documentation, read 2026-10-17; MCP authorization spec 2026-07-28):
 *
 *   1. discovery   — 401 + `WWW-Authenticate: Bearer resource_metadata=…`;
 *                    the RFC 9728 document (`resource` = the MCP URL entered,
 *                    path included; first `authorization_servers` entry);
 *                    the RFC 8414 document of that authorization server
 *                    (S256; `registration_endpoint`; CIMD flag; `iss` flag;
 *                    `token_endpoint_auth_methods_supported`);
 *   2. registration — Dynamic Client Registration as a PUBLIC native client
 *                    with a loopback redirect (what Claude Code does);
 *   3. authorization — PKCE S256 + RFC 8707 `resource`; the consent screen
 *                    approved by the SIGNED-IN synthetic person (a browser
 *                    context with their minted session — the one step that is
 *                    deliberately human-shaped);
 *   4. token        — form-urlencoded code exchange; RFC 9207 `iss` check when
 *                    advertised;
 *   5. use          — `initialize`, `tools/list` (count = the public GET),
 *                    one read, one draft → confirm → replay refused — as the
 *                    OAuth-issued bearer, never a minted one;
 *   6. refresh      — the refresh grant answers; whether the old refresh token
 *                    is rotated is RECORDED (Supabase has a reuse window);
 *   7. revoke       — Connected apps → disconnect → the next MCP call with the
 *                    still-unexpired access token is 401 `invalid_token`.
 *
 * Every endpoint latency is recorded against Claude's limits (10 s discovery /
 * registration / token, 30 s refresh). Nothing is uploaded but the Playwright
 * JSON the walk already keeps; no value of any token is written anywhere.
 *
 * Run only with OAUTH_ISOLATED=1 and a disposable loopback Supabase project.
 * OAUTH_ISOLATED_AUTH_ORIGIN identifies the local gateway and
 * OAUTH_ISOLATED_STATE points to its synthetic browser storage state.
 * The app and every discovered OAuth endpoint are restricted to the two
 * configured loopback origins. Discard the whole test database afterward.
 *
 * WHAT IT DOES NOT CLAIM: that ChatGPT or Claude work. Only their own client
 * connecting is that proof (programme document §H, walks W-1 / W-2).
 */

const ENABLED = process.env.OAUTH_ISOLATED === "1";
const ORIGIN = (process.env.E2E_BASE_URL ?? "").replace(/\/$/, "");
const AUTH_ORIGIN = (process.env.OAUTH_ISOLATED_AUTH_ORIGIN ?? "").replace(/\/$/, "");
const stateFile = process.env.OAUTH_ISOLATED_STATE ?? "";

test.skip(!ENABLED, "OAuth conformance requires an opt-in disposable stack");
test.describe.configure({ mode: "serial", timeout: 180_000, retries: 0 });
test.use({ trace: "off", video: "off", screenshot: "off" });

function isLoopbackOrigin(value: string): boolean {
  const url = new URL(value);
  return url.origin === value && url.protocol === "http:"
    && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
}

function allowedOrigin(value: string): boolean {
  const origin = new URL(value).origin;
  return origin === ORIGIN || origin === AUTH_ORIGIN;
}

async function localFetch(url: string, init?: RequestInit): Promise<Response> {
  if (!allowedOrigin(url)) throw new Error("OAuth conformance refused a non-local endpoint");
  return fetch(url, { ...init, redirect: "manual" });
}

const RUN = process.env.GITHUB_RUN_ID ?? `local${Date.now().toString(36)}`;
const TAG = `QA-SYNTHETIC ${RUN} oauth-client`;
const MCP_URL = `${ORIGIN}/api/mcp`;
/** Loopback redirect like Claude Code's: exact-match registered, never served. */
const REDIRECT_URI = "http://127.0.0.1:4455/callback";
const CLIENT_NAME = `LabourMarket.ai conformance client ${RUN}`;

function isCallback(url: URL): boolean {
  return url.origin + url.pathname === REDIRECT_URI;
}

async function isolatedContext(browser: Browser, captureCallback?: (url: URL) => void) {
  const context = await browser.newContext({ storageState: stateFile, locale: "en-GB", serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (isCallback(url)) {
      return route.fulfill({ status: 200, contentType: "text/plain", body: "callback received" });
    }
    if (!allowedOrigin(url.href)) return route.abort();
    const response = await route.fetch({ maxRedirects: 0 });
    const location = response.headers().location;
    if (location && response.status() >= 300 && response.status() < 400) {
      const redirect = new URL(location, url);
      if (isCallback(redirect)) {
        if (!captureCallback || response.status() !== 303 || url.origin !== ORIGIN || url.pathname !== "/en/oauth/consent"
          || route.request().method() !== "POST") return route.abort();
        captureCallback(redirect);
        return route.fulfill({ status: 200, contentType: "text/plain", body: "callback received" });
      }
      if (!allowedOrigin(redirect.href)) return route.abort();
    }
    return route.fulfill({ response });
  });
  return context;
}

const LIMIT_MS = { discovery: 10_000, registration: 10_000, token: 10_000, refresh: 30_000 } as const;

type Json = Record<string, unknown>;
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function timed<T>(label: string, fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const t0 = Date.now();
  const value = await fn();
  const ms = Date.now() - t0;
  test.info().annotations.push({ type: "latency", description: `${label}: ${ms} ms` });
  return { value, ms };
}

async function getJson(url: string, headers: Record<string, string> = {}, timeoutMs: number = LIMIT_MS.discovery) {
  const res = await localFetch(url, { headers: { accept: "application/json", ...headers }, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let json: Json | null = null;
  try {
    json = JSON.parse(text) as Json;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

async function postForm(url: string, form: Record<string, string>) {
  const res = await localFetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  const text = await res.text();
  let json: Json | null = null;
  try {
    json = JSON.parse(text) as Json;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

/**
 * RFC 8414 §3 discovery for an issuer that may carry a path: the path-insertion
 * form first, then the root form, then OpenID Connect Discovery — the MCP
 * authorization spec (2026-07-28) requires clients to support both families,
 * and the hosting session's isolated staging served none of them at the root.
 */
async function discoverAuthorizationServer(issuer: string): Promise<{ url: string; json: Json; ms: number } | { url: null; tried: string[] }> {
  const u = new URL(issuer);
  if (u.origin !== AUTH_ORIGIN) throw new Error("OAuth conformance refused an unexpected authorization server");
  const path = u.pathname.replace(/\/$/, "");
  const candidates = [
    `${u.origin}/.well-known/oauth-authorization-server${path}`,
    `${u.origin}/.well-known/oauth-authorization-server`,
    `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`,
    `${u.origin}/.well-known/openid-configuration${path}`,
  ];
  for (const url of candidates) {
    const t0 = Date.now();
    const r = await getJson(url).catch(() => null);
    const ms = Date.now() - t0;
    if (r && r.status === 200 && r.json && typeof r.json.issuer === "string") return { url, json: r.json, ms };
  }
  return { url: null, tried: candidates };
}

let rpcId = 0;
type ToolResult = { ok: boolean; code?: string; data?: Json; message?: string };
async function rpc(token: string | null, method: string, params: Json = {}) {
  const res = await localFetch(MCP_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const text = await res.text();
  let body: { result?: { structuredContent?: ToolResult; tools?: { name: string }[]; serverInfo?: Json; protocolVersion?: string }; error?: Json } | null = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: res.status, headers: res.headers, body, text };
}
const tool = async (token: string, name: string, args: Json = {}): Promise<ToolResult> => {
  const r = await rpc(token, "tools/call", { name, arguments: args });
  return (r.body?.result?.structuredContent ?? { ok: false, code: `http_${r.status}`, message: r.text.slice(0, 200) }) as ToolResult;
};

/** JWT payload without verification — for RECORDING claims (aud, iss, client_id), never for trust. */
function claimsOf(jwt: string): Json {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8")) as Json;
  } catch {
    return {};
  }
}

// Shared across the serial steps.
let prm: Json;
let asMeta: Json;
let discoveryError: string | null = null;
let hasDcr = false;
let clientId: string;
let accessToken: string;
let refreshToken: string | undefined;
let verifier: string;
let confirmedEntryId: string | undefined;
const note = (type: string, description: string) => test.info().annotations.push({ type, description });

/**
 * Discovery runs ONCE before the steps: O-1 asserts it, and every later step
 * skips BY NAME when the authorization server offers no dynamic registration
 * (a local Supabase started without `[auth.oauth_server]`), instead of failing
 * on an undefined endpoint. In serial mode a skipped test does not skip its
 * successors, so each step carries its own skip.
 */
test.beforeAll(async () => {
  expect(ORIGIN !== "" && isLoopbackOrigin(ORIGIN), "loopback application origin").toBe(true);
  expect(AUTH_ORIGIN !== "" && isLoopbackOrigin(AUTH_ORIGIN), "loopback authorization origin").toBe(true);
  expect(stateFile !== "" && existsSync(stateFile), "disposable synthetic storage state").toBe(true);
  const localHosts = [new URL(ORIGIN).hostname, new URL(AUTH_ORIGIN).hostname];
  const storage = JSON.parse(readFileSync(stateFile, "utf8")) as {
    cookies: { domain: string }[];
    origins: { origin: string }[];
  };
  expect(storage.cookies.length > 0 && storage.cookies.every((cookie) => localHosts.includes(cookie.domain)),
    "browser cookies are restricted to the isolated hosts").toBe(true);
  expect(storage.origins.every((origin) => allowedOrigin(origin.origin)),
    "browser storage is restricted to the isolated origins").toBe(true);
  try {
    const unauth = await rpc(null, "initialize", { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "conformance", version: "0" } });
    const challenge = unauth.headers.get("www-authenticate") ?? "";
    const pointer = /resource_metadata="([^"]+)"/.exec(challenge)?.[1] ?? `${ORIGIN}/.well-known/oauth-protected-resource`;
    const d = await getJson(pointer);
    prm = d.json ?? {};
    const servers = (prm.authorization_servers as string[] | undefined) ?? [];
    if (servers.length === 0) {
      discoveryError = `no authorization_servers in ${pointer} (HTTP ${d.status})`;
      return;
    }
    const issuer = servers[0].replace(/\/$/, "");
    const found = await discoverAuthorizationServer(issuer);
    if (found.url === null) {
      discoveryError = `no authorization server metadata at any RFC 8414 / OIDC location for ${issuer} (tried ${found.tried.join(", ")})`;
      return;
    }
    asMeta = found.json;
    hasDcr = typeof asMeta.registration_endpoint === "string";
  } catch (e) {
    discoveryError = e instanceof Error ? e.message : String(e);
  }
});
/** Disconnect this run's client in Connected apps, as the person would.
 *  Used by O-6 and, when an earlier step failed, by `afterAll` — so a failed
 *  run never leaves its OAuth grant active. */
let grantRevoked = false;
async function revokeInConnectedApps(browser: Browser): Promise<void> {
  const ctx = await isolatedContext(browser);
  try {
    const page = await ctx.newPage();
    await page.goto(`${ORIGIN}/en/dashboard/account#connected-apps`, { waitUntil: "domcontentloaded" });
    const section = page.getByTestId("account-connected-apps");
    await expect(section).toBeVisible({ timeout: 30_000 });
    const row = section.getByTestId("connected-apps-list").locator("li", { hasText: CLIENT_NAME }).first();
    await expect(row, "the grant for this run's client is listed").toBeVisible({ timeout: 15_000 });
    await row.getByTestId("connected-app-disconnect").click();
    await page.getByTestId("connected-app-confirm-yes").click();
    await expect(page.getByTestId("connected-apps-revoked")).toBeVisible({ timeout: 30_000 });
    grantRevoked = true;
  } finally {
    await ctx.close();
  }
}

const NO_DCR = "authorization server has no registration_endpoint (DCR off — local Supabase needs [auth.oauth_server] allow_dynamic_registration = true)";

test("O-1. discovery: 401 pointer → protected resource metadata → authorization server metadata", async () => {
  expect(discoveryError, "discovery reached the origin").toBeNull();
  const c = await timed("challenge", () => rpc(null, "initialize", { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "conformance", version: "0" } }));
  expect(c.ms, "the unauthenticated challenge answers within the discovery limit").toBeLessThan(LIMIT_MS.discovery);
  const unauth = c.value;
  expect(unauth.status, "an unauthenticated call must be 401 (Claude starts sign-in only on a 401)").toBe(401);
  const challenge = unauth.headers.get("www-authenticate") ?? "";
  expect(challenge).toMatch(/^Bearer /);
  expect(challenge, "no `error` attribute before any credential was tried").not.toMatch(/error=/);
  const pointer = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
  expect(pointer, `challenge carries resource_metadata: ${challenge}`).toBeTruthy();
  expect(new URL(pointer!).origin, "the pointer must be on the PUBLIC origin, not a bind host").toBe(ORIGIN);

  const d = await timed("prm", () => getJson(pointer!));
  expect(d.value.status).toBe(200);
  expect(d.ms, "the protected resource metadata answers within the discovery limit").toBeLessThan(LIMIT_MS.discovery);
  prm = d.value.json!;
  expect(prm.resource, "RFC 9728 `resource` must equal the MCP URL the person enters, path included (PR #2450)").toBe(MCP_URL);
  const servers = prm.authorization_servers as string[];
  expect(Array.isArray(servers) && servers.length === 1, "exactly one authorization server (Claude reads only the first)").toBe(true);
  expect(prm.bearer_methods_supported).toEqual(["header"]);

  // Path-suffixed location (RFC 9728 §3; Claude probes it first without a pointer).
  const sfx = await timed("prm-suffixed", () => getJson(`${ORIGIN}/.well-known/oauth-protected-resource/api/mcp`));
  const suffixed = sfx.value;
  expect(sfx.ms, "the path-suffixed metadata answers within the discovery limit").toBeLessThan(LIMIT_MS.discovery);
  expect(suffixed.status, "path-suffixed PRM location is served (PR #2450)").toBe(200);
  expect(suffixed.json).toEqual(prm);

  // Authorization server metadata, discovered per RFC 8414 from the issuer the
  // PRM names (path-insertion form, root form, then OpenID Connect Discovery).
  const issuer = servers[0].replace(/\/$/, "");
  const found = await discoverAuthorizationServer(issuer);
  expect(found.url, `AS metadata for ${issuer} (RFC 8414 or OIDC discovery)`).not.toBeNull();
  if (found.url === null) return;
  note("latency", `as-metadata: ${found.ms} ms`);
  note("as-metadata-url", found.url);
  expect(found.ms, "the authorization server metadata answers within the discovery limit").toBeLessThan(LIMIT_MS.discovery);
  asMeta = found.json;
  hasDcr = typeof asMeta.registration_endpoint === "string";
  expect(String(asMeta.issuer).replace(/\/$/, ""), "issuer equals the advertised authorization server").toBe(issuer);
  for (const endpoint of ["authorization_endpoint", "registration_endpoint", "token_endpoint"]) {
    expect(typeof asMeta[endpoint], endpoint).toBe("string");
    expect(new URL(String(asMeta[endpoint])).origin, endpoint).toBe(AUTH_ORIGIN);
  }
  expect(asMeta.code_challenge_methods_supported as string[], "S256 must be advertised").toContain("S256");
  for (const k of ["authorization_endpoint", "token_endpoint"]) expect(typeof asMeta[k], k).toBe("string");
  note("as-metadata", JSON.stringify({
    registration_endpoint: asMeta.registration_endpoint ?? null,
    client_id_metadata_document_supported: asMeta.client_id_metadata_document_supported ?? null,
    authorization_response_iss_parameter_supported: asMeta.authorization_response_iss_parameter_supported ?? null,
    token_endpoint_auth_methods_supported: asMeta.token_endpoint_auth_methods_supported ?? null,
    scopes_supported: asMeta.scopes_supported ?? null,
    grant_types_supported: asMeta.grant_types_supported ?? null,
    revocation_endpoint: asMeta.revocation_endpoint ?? null,
  }));
  expect(hasDcr, NO_DCR).toBe(true);
});

test("O-2. dynamic client registration as a public native client with a loopback redirect", async () => {
  test.skip(!hasDcr, NO_DCR);
  const r = await timed("registration", async () => {
    const res = await localFetch(String(asMeta.registration_endpoint), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        client_name: CLIENT_NAME,
        redirect_uris: [REDIRECT_URI],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        application_type: "native",
      }),
    });
    return { status: res.status, json: (await res.json().catch(() => null)) as Json | null };
  });
  expect([200, 201], "dynamic client registration succeeded").toContain(r.value.status);
  expect(r.ms).toBeLessThan(LIMIT_MS.registration);
  clientId = String(r.value.json?.client_id ?? "");
  expect(clientId).toBeTruthy();
  // Redacted on purpose: a failure here must never print a secret into the
  // Playwright report, which the walk uploads from a public repository.
  const secretIssued = r.value.json !== null && "client_secret" in r.value.json;
  expect(secretIssued, "a public client receives no secret (presence only, value never shown)").toBe(false);
  expect(r.value.json?.redirect_uris).toEqual([REDIRECT_URI]);
});

test("O-3. authorization: PKCE S256 + resource; the signed-in person approves on the consent screen", async ({ browser }) => {
  test.skip(!hasDcr, NO_DCR);
  verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(16));
  const scope = Array.isArray(asMeta.scopes_supported) && (asMeta.scopes_supported as string[]).length > 0
    ? (asMeta.scopes_supported as string[]).filter((s) => s !== "offline_access").join(" ") + ((asMeta.scopes_supported as string[]).includes("offline_access") ? " offline_access" : "")
    : "openid email profile offline_access";
  const authorize = new URL(String(asMeta.authorization_endpoint));
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope,
    state,
    resource: MCP_URL,
  }).toString();

  const callbacks: URL[] = [];
  const ctx = await isolatedContext(browser, (callback) => callbacks.push(callback));
  const page = await ctx.newPage();
  expect(new URL(authorize).origin, "local authorization endpoint").toBe(AUTH_ORIGIN);

  // Follow the validated consent redirect in the same authenticated context.
  // Choosing the existing English route avoids a second, unrelated locale redirect.
  const authorization = await ctx.request.get(authorize.toString(), { maxRedirects: 0 });
  expect([302, 303, 307, 308]).toContain(authorization.status());
  const location = authorization.headers().location;
  expect(Boolean(location), "authorization supplies a consent redirect").toBe(true);
  const target = new URL(location!, authorize);
  const authorizationId = target.searchParams.get("authorization_id");
  expect(target.origin === ORIGIN && ["/oauth/consent", "/en/oauth/consent"].includes(target.pathname)
    && Boolean(authorizationId), "authorization redirects to the isolated consent page").toBe(true);
  const localized = new URL("/en/oauth/consent", ORIGIN);
  localized.searchParams.set("authorization_id", authorizationId!);
  await page.goto(localized.toString(), { waitUntil: "domcontentloaded" });
  const consent = new URL(page.url());
  expect(consent.origin === ORIGIN && /\/oauth\/consent$/.test(consent.pathname)
    && consent.searchParams.has("authorization_id"), "landed on the isolated consent page").toBe(true);
  // The consent screen names the client and the exact redirect URI (spec: display
  // the redirect hostname). Located structurally — the page's definition list
  // (`dd`) and the form's named decision button — not by free text, which can
  // match the intro sentence too. The page itself is an owner-waived surface and
  // is not modified here.
  await expect(page.locator("dl dd").filter({ hasText: CLIENT_NAME })).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator("dl dd").filter({ hasText: REDIRECT_URI })).toHaveCount(1);
  // Approve — the only human-shaped step of the chain.
  await page.locator('form button[name="decision"][value="approve"]').click();
  await expect.poll(() => callbacks.length, { timeout: 30_000 }).toBe(1);
  const cb = callbacks[0];
  if (!cb) throw new Error("OAuth approval did not provide the isolated callback");
  await ctx.close();

  expect(cb.searchParams.has("error"), "authorization returned without an error").toBe(false);
  expect(cb.searchParams.get("state") === state, "authorization state matches").toBe(true);
  const code = cb.searchParams.get("code");
  expect(Boolean(code), "authorization code present").toBe(true);
  // RFC 9207 — when advertised, `iss` MUST be present and equal the issuer.
  const iss = cb.searchParams.get("iss");
  note("rfc9207", `advertised=${String(asMeta.authorization_response_iss_parameter_supported ?? null)} iss_present=${iss !== null}`);
  if (asMeta.authorization_response_iss_parameter_supported === true) {
    expect(iss).toBeTruthy();
    expect(String(iss).replace(/\/$/, "")).toBe(String(asMeta.issuer).replace(/\/$/, ""));
  }

  const t = await timed("token", () =>
    postForm(String(asMeta.token_endpoint), {
      grant_type: "authorization_code",
      code: code!,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
      resource: MCP_URL,
    }),
  );
  expect(t.value.status, "token endpoint accepted the authorization code").toBe(200);
  expect(t.ms).toBeLessThan(LIMIT_MS.token);
  accessToken = String(t.value.json?.access_token ?? "");
  refreshToken = t.value.json?.refresh_token ? String(t.value.json.refresh_token) : undefined;
  expect(Boolean(accessToken), "access token present").toBe(true);
  expect(String(t.value.json?.token_type ?? "").toLowerCase()).toBe("bearer");
  const claims = claimsOf(accessToken);
  // C-3 (audience binding) is RECORDED, not asserted: the MCP server validates
  // the token with the authorization server; whether `aud`/`resource` carry the
  // MCP URL decides the follow-up in the programme document.
  note("token-claims", JSON.stringify({ aud: claims.aud ?? null, client_id: claims.client_id ?? null, iss: claims.iss ?? null, scope: t.value.json?.scope ?? null, expires_in: t.value.json?.expires_in ?? null, refresh_token_issued: Boolean(refreshToken) }));
});

test("O-4. use the OAuth-issued bearer: initialize, tools/list, a read, a draft → confirm → idempotent replay", async () => {
  test.skip(!hasDcr, NO_DCR);
  const init = await rpc(accessToken, "initialize", { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "conformance", version: "0" } });
  expect(init.status, "authorization permits initialize").toBe(200);
  const version = String(init.body?.result?.serverInfo?.version ?? "");
  expect(version).toMatch(/^0\.1\.0\+t\d+\./);
  note("serverInfo.version", version);

  const list = await rpc(accessToken, "tools/list");
  expect(list.status).toBe(200);
  const names = (list.body?.result?.tools ?? []).map((t) => t.name);
  const pub = await getJson(MCP_URL);
  expect(pub.status).toBe(405);
  expect(names.length, "tools/list count equals the public toolCount").toBe(Number(pub.json?.toolCount));
  for (const n of ["profile_get", "journal_create_draft", "journal_confirm", "context_list"]) expect(names, n).toContain(n);

  const profile = await tool(accessToken, "profile_get");
  expect(profile.ok, "authorization permits reading the synthetic profile").toBe(true);

  // One canonical write, tagged, through the OAuth bearer: the SAME two calls
  // the phone's composer makes (apps/mobile/src/screens/journal-composer.tsx).
  // The draft's input is workerLogWorkSchema; the confirm repeats the exact
  // preview the server returned plus the token (the token is hash-bound to it).
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const draftInput: Json = {
    workDate: yesterday,
    projectId: "none",
    siteName: `${TAG} site`,
    notes: `${TAG}: one hour of conformance work, dictated through an OAuth client; synthetic record.`,
  };
  // The draft may ask up to two questions a client would put to the person:
  // which work context, then which project. Each is answered and the draft
  // repeated — the same loop an assistant runs.
  let input: Json = { ...draftInput };
  let draft = await tool(accessToken, "journal_create_draft", input);
  for (let turn = 0; turn < 2 && draft.ok && !draft.data?.preview; turn += 1) {
    const status = draft.data?.status;
    if (status === "project_required") {
      // "none" = not project work: the synthetic hour never lands on a
      // project's books (the QA projects are shared with other walks).
      input = { ...input, projectId: "none" };
    } else if (Array.isArray(draft.data?.options)) {
      // Real ambiguity between the person's work contexts: the first
      // labelled option stands in for the person's answer.
      const first = (draft.data.options as { engagementContextId?: string; id?: string }[])[0];
      const chosen = first?.engagementContextId ?? first?.id;
      expect(Boolean(chosen), "context choice has an id").toBeTruthy();
      input = { ...input, engagementContextId: chosen };
    } else break;
    draft = await tool(accessToken, "journal_create_draft", input);
  }
  expect(draft.ok, "journal draft succeeded").toBe(true);
  const preview = draft.data?.preview as
    | { engagementContextId: string; notes: string; workDate: string; siteName: string | null; projectId?: string | null }
    | undefined;
  const confirmationToken = String(draft.data?.confirmationToken ?? "");
  expect(Boolean(preview), "draft returned a preview").toBe(true);
  expect(preview?.projectId === "none", "synthetic journal entry explicitly excludes project attribution").toBe(true);
  expect(Boolean(confirmationToken), "confirmation token present").toBe(true);
  const confirmInput: Json = {
    engagementContextId: preview!.engagementContextId,
    notes: preview!.notes,
    workDate: preview!.workDate,
    siteName: preview!.siteName ?? null,
    ...(preview!.projectId !== undefined ? { projectId: preview!.projectId } : {}),
    confirmationToken,
  };
  const confirm = await tool(accessToken, "journal_confirm", confirmInput);
  expect(confirm.ok, "journal confirmation succeeded").toBe(true);
  confirmedEntryId = typeof confirm.data?.entryId === "string" ? (confirm.data.entryId as string) : undefined;
  // A spent token never writes twice. The door answers a repeat of the SAME
  // confirm idempotently (registry `alreadyRecordedEntry`: the first call's
  // entry, `alreadyRecorded: true`) — a client retrying after a lost
  // response must not see an error for a write that happened.
  const replay = await tool(accessToken, "journal_confirm", confirmInput);
  expect(replay.ok, "replay answered with the recorded entry").toBe(true);
  expect(replay.data?.alreadyRecorded, "replay reused the recorded entry").toBe(true);
  expect(replay.data?.entryId, "replay answers the first call's entry").toBe(confirmedEntryId);
});

test("O-5. refresh: the refresh grant answers; rotation of the old token is recorded", async () => {
  test.skip(!hasDcr, NO_DCR);
  test.skip(!refreshToken, "no refresh token was issued (offline_access not granted)");
  const r = await timed("refresh", () =>
    postForm(String(asMeta.token_endpoint), { grant_type: "refresh_token", refresh_token: refreshToken!, client_id: clientId }),
  );
  expect(r.value.status, "refresh endpoint accepted the grant").toBe(200);
  expect(r.ms).toBeLessThan(LIMIT_MS.refresh);
  const newAccess = String(r.value.json?.access_token ?? "");
  const newRefresh = r.value.json?.refresh_token ? String(r.value.json.refresh_token) : undefined;
  expect(Boolean(newAccess), "refreshed access token present").toBe(true);
  const again = await postForm(String(asMeta.token_endpoint), { grant_type: "refresh_token", refresh_token: refreshToken!, client_id: clientId });
  note("refresh-rotation", JSON.stringify({ new_refresh_token_issued: Boolean(newRefresh), old_refresh_token_reuse_status: again.status, old_refresh_token_invalid_grant: again.json?.error === "invalid_grant" }));
  if (again.status !== 200) expect(again.json?.error === "invalid_grant", "a refused refresh token returns invalid_grant").toBe(true);
  accessToken = newAccess;
  refreshToken = newRefresh ?? refreshToken;
  const ping = await rpc(accessToken, "ping");
  expect(ping.status).toBe(200);
});

test("O-6. revoke in Connected apps: the next call with the still-unexpired access token is 401 invalid_token", async ({ browser }) => {
  test.skip(!hasDcr, NO_DCR);
  await revokeInConnectedApps(browser);

  const after = await rpc(accessToken, "ping");
  expect(after.status, "revoked access token refused").toBe(401);
  expect(after.headers.get("www-authenticate") ?? "").toMatch(/error="invalid_token"/);
  if (refreshToken) {
    const dead = await postForm(String(asMeta.token_endpoint), { grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId });
    expect(dead.status, "a revoked grant's refresh token is refused").not.toBe(200);
  }
});

test.afterAll(async ({ browser }) => {
  // A grant was issued (O-3 reached the token) but O-6 never revoked it:
  // revoke now, best effort, and say in the residue whether it worked.
  if (clientId && accessToken && !grantRevoked) {
    try {
      await revokeInConnectedApps(browser);
    } catch {
      // reported below as an unrevoked grant
    }
  }
  // The journal is append-only and has no delete tool: the one tagged entry
  // stays, exactly as the `journal-confirm` walk's entries do (see the header,
  // "what a run leaves behind"). The artefact names it.
  test.info().annotations.push({
    type: "residue",
    description: [
      confirmedEntryId ? `journal entry ${confirmedEntryId} (QA-SYNTHETIC, ${TAG})` : "no journal entry written",
      clientId ? `DCR client ${clientId} (public client, no secret)` : "no client registered",
      !accessToken ? "no grant issued" : grantRevoked ? "one revoked grant" : "ONE GRANT NOT REVOKED — disconnect it in Connected apps",
    ].join("; "),
  });
});
