import { NextResponse } from "next/server";

import { resolveApiIdentity } from "@/lib/api/api-identity";
import { runAsBearerCaller } from "@/lib/api/bearer-caller-scope";
import { clientKeyFromHeaders, rateLimit } from "@/lib/security/rate-limit";
import { anonClient } from "@/lib/supabase/anon";
import {
  classifyRefusal,
  refusalBody,
  serializeAuthEvent,
  wwwAuthenticateChallenge,
} from "@/lib/api/external-client-auth";
import {
  exposedCapabilities,
  runCapability,
} from "@/lib/capabilities/registry";
import { recordExternalReceipt } from "@/lib/capabilities/external-receipt";
import {
  handleMcpMessage,
  parseErrorResponse,
  MCP_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  type McpSecurityScheme,
  type McpToolDef,
  type McpToolOutcome,
} from "@/lib/mcp/protocol";
import { localeFromAcceptLanguage } from "@/lib/mcp/accept-language";
import { CHATGPT_PROFILE_INSTRUCTIONS, CHATGPT_SIGNED_OUT_INSTRUCTIONS } from "@/lib/mcp/chatgpt-profile";
import { requestPublicOrigin } from "@/lib/mcp/public-origin";
import {
  MCP_CHATGPT_RESOURCE_PATH,
  MCP_READ_RESOURCE_PATH,
  MCP_RESOURCE_PATH,
  protectedResourceMetadataPath,
} from "@/lib/mcp/protected-resource-metadata";
import { profileCapabilities, toolDefsOf, toolName, toolsetVersionOf, type McpProfile, type McpToolList } from "@/lib/mcp/toolset";
import { summarizeCapabilityResult } from "@/lib/capabilities/presentation";
import type { CapabilityDescriptor } from "@/lib/capabilities/contract";

/**
 * MCP DOOR — the ChatGPT (and any MCP client) adapter over the canonical
 * capability registry.
 *
 * SHARED AUTHENTICATED API: identity comes from the ONE resolver
 * (`resolveApiIdentity`) exactly as on every other shared route — a Supabase
 * user JWT over `Authorization: Bearer` (what an OAuth-authorized ChatGPT
 * presents) or a browser cookie session. There is no MCP-specific identity,
 * no service-role proxy, and no anonymous mode on `/api/mcp` or
 * `/api/mcp/read`: every tool call there runs on the caller's own RLS-scoped
 * client. On `/api/mcp/chatgpt` a caller with NO credential at all is shown
 * and may run ONLY public job search (`SIGNED_OUT_LIST`), on the anonymous
 * client — see `anonymousPost` below.
 *
 * A 401 carries the RFC 9728 pointer (`WWW-Authenticate: … resource_metadata`)
 * so an OAuth-capable client can discover the authorization server — see
 * `app/.well-known/oauth-protected-resource/route.ts`.
 *
 * REFUSALS ARE MACHINE-READABLE (2026-09-02 incident). A rejected token
 * answers `WWW-Authenticate: Bearer error="invalid_token" …` (RFC 6750's own
 * "refresh and retry" signal) and a JSON body naming the class and the
 * client's next action — so a client can tell RETRY AUTOMATICALLY from
 * RECONNECT REQUIRED instead of showing a generic wall. The vocabulary and
 * the no-oracle rule live in `lib/api/external-client-auth.ts`.
 *
 * EVERY auth and tool outcome is logged as one privacy-safe JSON line
 * (classes and names only — never a token, argument, payload or user id) so a
 * connector regression is countable in the platform logs before anyone finds
 * it by hand.
 *
 * The protocol layer is `lib/mcp/protocol.ts` (pure, tested); the product
 * lives in `lib/capabilities/` and does not know MCP exists.
 *
 * THREE PROFILES, ONE DOOR. `full` (`/api/mcp`) lists every exposed capability.
 * `read` (`/api/mcp/read`) lists only the reads, for an app-directory review
 * that wants a connector which cannot change anything. Same identity, same
 * brake, same capabilities: the read profile is a FILTER over the one
 * registry, never a second toolset, and a write name is refused there twice,
 * by the protocol layer (not listed) and again below (not a read).
 * `chatgpt` (`/api/mcp/chatgpt`) lists exactly the curated ChatGPT profile
 * (`lib/mcp/chatgpt-profile.ts`), pinned by its test; a name outside it is
 * refused by the protocol layer and has no descriptor here either.
 * Each door is its own path, not a query parameter, because Claude
 * compares the RFC 9728 `resource` with the URL a person enters, path
 * included; each path has its own metadata document.
 */

const DOOR_PATH: Record<McpProfile, string> = {
  full: MCP_RESOURCE_PATH,
  read: MCP_READ_RESOURCE_PATH,
  chatgpt: MCP_CHATGPT_RESOURCE_PATH,
};

function logEvent(event: Parameters<typeof serializeAuthEvent>[0]): void {
  try {
    console.info(serializeAuthEvent(event));
  } catch {
    // Observability is additive and must never break the request. A throw
    // here means a forbidden key reached the event — that is a code defect
    // the unit tests catch, not something to surface to the caller.
  }
}


/**
 * The tool list is DERIVED FROM THE REGISTRY AND CONSTANT for the lifetime of
 * the process — `exposedCapabilities()` is a static array and every schema is
 * a module-level zod object. Converting all of them to JSON Schema on every
 * `tools/list` was pure repeated work on the hot path a client hits on each
 * new conversation. Computed once, lazily, so nothing is paid at import time
 * either (that would land on cold start, which the 2026-09-10 trace already
 * showed is this door's largest single cost).
 *
 * Memoizing a DERIVED VIEW is safe in a way memoizing a read never is: it
 * contains no user data, no caller identity and no authorization decision —
 * only the capability descriptions every authorized client is shown.
 */
const CAPABILITIES: Partial<Record<McpToolList, readonly CapabilityDescriptor[]>> = {};

function capabilities(profile: McpToolList): readonly CapabilityDescriptor[] {
  return (CAPABILITIES[profile] ??= profileCapabilities(exposedCapabilities(), profile));
}

/**
 * PUBLIC JOB SEARCH WITHOUT SIGN-IN (owner decision 2026-12-08: the same
 * fields as the public /jobs page, nothing more). The list a door shows a
 * caller who sent NO credential; only tools on it can run for that caller, on
 * the anonymous client (database role `anon`). Absent = every call needs a
 * credential (`full`, `read`). A present-but-bad token is NEVER treated as
 * signed out.
 */
const SIGNED_OUT_LIST: Partial<Record<McpProfile, McpToolList>> = {
  chatgpt: "chatgpt-signed-out",
};

/** The Apps SDK's per-tool auth statement, on the lists of a door that also
 *  serves signed-out callers: a public tool runs either way, any other tool
 *  needs the account. */
const PUBLIC_SCHEMES: readonly McpSecurityScheme[] = [{ type: "noauth" }, { type: "oauth2" }];
const SIGNED_IN_SCHEMES: readonly McpSecurityScheme[] = [{ type: "oauth2" }];

const TOOL_DEFS: Partial<Record<McpToolList, McpToolDef[]>> = {};

function toolDefs(profile: McpToolList): McpToolDef[] {
  const cached = TOOL_DEFS[profile];
  if (cached) return cached;
  const selected = toolDefsOf(capabilities(profile));
  if (profile === "full" || profile === "read") return (TOOL_DEFS[profile] = selected);
  const open = new Set(capabilities("chatgpt-signed-out").map((c) => toolName(c.id)));
  return (TOOL_DEFS[profile] = selected.map((d) => {
    const schemes = open.has(d.name) ? PUBLIC_SCHEMES : SIGNED_IN_SCHEMES;
    // Top level is the Apps SDK field; `_meta` mirrors it for hosts that
    // read tool metadata only from there.
    return { ...d, securitySchemes: schemes, _meta: { ...d._meta, securitySchemes: schemes } };
  }));
}

/** Capability lookup by MCP tool name, memoized for the same reason. */
const BY_TOOL_NAME: Partial<Record<McpToolList, Map<string, CapabilityDescriptor>>> = {};

function capabilityForTool(profile: McpToolList, name: string): CapabilityDescriptor | undefined {
  BY_TOOL_NAME[profile] ??= new Map(capabilities(profile).map((c) => [toolName(c.id), c]));
  return BY_TOOL_NAME[profile].get(name);
}

/**
 * THE CANONICAL BRAND, DECLARED TO THE CLIENT.
 *
 * The mark is the owner's original vector — `docs/brand/source/LM_Color
 * Single.svg` — served at these paths as geometry-verbatim derivations
 * (`public/brand/lm-mark.svg`, `public/app-icon.svg`). Nothing here draws,
 * re-traces or substitutes a logo, and the ChatGPT-side fallback letter avatar
 * is not ours.
 *
 * `title`, `websiteUrl` and `icons` are the MCP spec's own identity fields.
 * They are additive: a client that predates them ignores them, exactly as
 * JSON has always worked, so declaring them cannot regress an older client.
 * Whether a given host actually renders a server-declared icon is the HOST's
 * decision — see docs/integrations/CHATGPT_MCP_CLIENT_V1.md for what remains
 * an owner action inside ChatGPT itself.
 */
/** The published toolset as a version (`lib/mcp/toolset.ts`), memoized. */
const TOOLSET_VERSION: Partial<Record<McpToolList, string>> = {};

function toolsetVersion(profile: McpToolList): string {
  return (TOOLSET_VERSION[profile] ??= toolsetVersionOf(toolDefs(profile)));
}

function serverInfo(origin: string, profile: McpToolList) {
  return {
    name: "labourmarket-ai",
    version: toolsetVersion(profile),
    title: "LabourMarket.ai",
    websiteUrl: origin,
    icons: [
      // The full metallic-gold mark, for anywhere with room to render it.
      { src: `${origin}/brand/lm-mark.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
      // The tile: same geometry, flat #D4AF37 on the ink plate, for small
      // sizes where a five-stop gradient resolves into mud.
      { src: `${origin}/app-icon.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
    ],
  };
}

const MAX_BODY_BYTES = 64 * 1024;

/** Per verified person, across every tool: 600 calls / 5 min (2 per second
 *  sustained) — far above a person-driven assistant, low enough to stop a
 *  runaway loop. See the brake in POST. */
const MCP_CALLER_LIMIT = { limit: 600, windowMs: 5 * 60 * 1000 } as const;
const MCP_CALLER_LIMITER = "api-mcp-caller" as const;

/**
 * ANONYMOUS BRAKE: a caller with no credential has no user id to key on, so
 * it is keyed on the forwarded client key (a brake, not an identity — the
 * same honest limit as `api-bearer-verify`) and is tighter than a person's.
 */
const MCP_ANONYMOUS_LIMIT = { limit: 120, windowMs: 5 * 60 * 1000 } as const;
const MCP_ANONYMOUS_LIMITER = "api-mcp-anonymous" as const;

/**
 * CORS for browser-resident MCP clients (the Inspector, a web-hosted agent).
 *
 * `*` WITHOUT `Access-Control-Allow-Credentials`. That pairing is the whole
 * security argument and it is not an oversight: with a wildcard origin and no
 * credentials flag, a browser REFUSES to attach cookies, so the cookie-session
 * branch of `resolveApiIdentity` is unreachable cross-origin and no CSRF is
 * introduced. A cross-origin caller can only present a bearer token, which is
 * exactly what an MCP client has. Adding `Allow-Credentials: true` here would
 * turn this door into a CSRF hole against every signed-in browser session.
 *
 * `WWW-Authenticate` is EXPOSED because it carries the RFC 9728 pointer a
 * client needs to start OAuth; unexposed, a browser client sees a bare 401
 * and cannot discover where to authenticate.
 */
const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version, Accept-Language",
  "Access-Control-Expose-Headers": "WWW-Authenticate, MCP-Protocol-Version, Server-Timing",
  "Access-Control-Max-Age": "86400",
};

/**
 * The protocol version this response is spoken in, echoed per 2026-07-28.
 *
 * A client that stated a version we serve gets its own back; one that stated
 * nothing gets the default. `handleMcpMessage` has already REFUSED anything
 * we do not serve, so this never echoes a version we cannot honour.
 */
function negotiatedVersion(req: Request): string {
  const stated = req.headers.get("mcp-protocol-version");
  return stated && SUPPORTED_PROTOCOL_VERSIONS.includes(stated) ? stated : MCP_PROTOCOL_VERSION;
}

/**
 * Server-Timing (RFC-standard header) for the three server-side phases a
 * client can otherwise only guess at: bearer verification against the auth
 * server, the capability (including its DB reads), and the presentation
 * summary. Durations only — no identity, no arguments. Any HTTP client can
 * read it, which is what makes "is it us or the assistant?" answerable.
 */
function serverTiming(marks: Record<string, number>): string {
  return Object.entries(marks)
    .map(([k, v]) => `${k};dur=${v.toFixed(1)}`)
    .join(", ");
}

/** What the full door tells a client about its writes. Pinned by the
 *  single-step allowlist guard (lib/guards/mcp-execute-allowlist.test.ts). */
const FULL_INSTRUCTIONS =
  "LabourMarket.ai capabilities for the signed-in user. Reads return " +
  "recorded facts under the user's own permissions. Consequential writes " +
  "need an explicit draft→confirm step. The exceptions are single-step " +
  "and named: the evidence-import staging steps (evidence_import_create_session, " +
  "evidence_import_submit_rows, evidence_import_stage_file, evidence_import_resolve_row, " +
  "evidence_import_resolve_label, evidence_import_resolve_time_semantics) " +
  "write only staging rows that become records solely through the " +
  "confirmed evidence_import_commit; context_switch changes which " +
  "organization the session acts for; evidence_person_create adds one " +
  "unlinked roster person. Tools named after a web chat action " +
  "(worker_*, company_*, agency_*, engagement_*) run that SAME web action: " +
  "one without a _prepare/_confirm suffix is a reversible write the web " +
  "chat also runs in one step; a _prepare tool writes nothing and returns " +
  "a one-time token that its _confirm tool needs; call each _confirm once. " +
  "The remaining single-step tools are reversible changes the web also " +
  "makes in one click (creating a DRAFT offering, listing, proposal or " +
  "contract, editing one's own record, notification read/preferences, a " +
  "booking deadline, a task, opening the in-app thread of one offer with " +
  "organization_offer_thread_open, which sends nothing); like the web they may notify the person the " +
  "change concerns; " +
  "publishing, deciding, sending, deleting and legal data always go " +
  "through _draft/_confirm. Everything acts in the " +
  "caller's active workspace (context_list, context_switch).";

/** What the read door tells a client: nothing here writes. */
const READ_INSTRUCTIONS =
  "LabourMarket.ai read-only tools for the signed-in user. Every tool here " +
  "only reads recorded facts under the user's own permissions and changes " +
  "nothing; this endpoint has no write tools. Reads act in the caller's " +
  "active workspace (context_list shows it).";

const INSTRUCTIONS: Record<McpToolList, string> = {
  full: FULL_INSTRUCTIONS,
  read: READ_INSTRUCTIONS,
  chatgpt: CHATGPT_PROFILE_INSTRUCTIONS,
  "chatgpt-signed-out": CHATGPT_SIGNED_OUT_INSTRUCTIONS,
};

async function post(req: Request, profile: McpProfile): Promise<Response> {
  const DOOR = DOOR_PATH[profile];
  const t0 = performance.now();
  const auth = await resolveApiIdentity(req);
  const authMs = performance.now() - t0;
  // ONLY a request with no credential at all may be anonymous; a bad token
  // is a 401 below exactly as on the full door.
  const signedOutList = SIGNED_OUT_LIST[profile];
  if (!auth.ok && auth.reason === "no-credentials" && signedOutList) {
    return anonymousPost(req, profile, signedOutList, t0, authMs);
  }
  if (!auth.ok) {
    const refusal = classifyRefusal(auth.reason);
    const headers: Record<string, string> = {
      ...CORS_HEADERS,
      "MCP-Protocol-Version": negotiatedVersion(req),
      "Server-Timing": serverTiming({ auth: authMs }),
    };
    const challenge = wwwAuthenticateChallenge(
      requestPublicOrigin(req),
      refusal.errorClass,
      protectedResourceMetadataPath(DOOR),
    );
    if (challenge) headers["WWW-Authenticate"] = challenge;
    logEvent({
      event: "external_client.auth",
      outcome: "refused",
      error_class: refusal.errorClass,
      status: refusal.status,
      door: DOOR,
    });
    return NextResponse.json(refusalBody(refusal), { status: refusal.status, headers });
  }
  logEvent({
    event: "external_client.auth",
    outcome: "ok",
    transport: auth.identity.transport,
    door: DOOR,
  });

  // CSRF HARDENING for the cookie transport. A browser can send a cross-site
  // "simple" POST (text/plain) WITH cookies and no preflight; only SameSite
  // would stop it. MCP clients always send JSON, and a cross-origin JSON POST
  // needs a preflight this door never answers with Allow-Credentials — so a
  // cookie-identified call must be JSON. Bearer callers are unaffected.
  if (
    auth.identity.transport === "cookie" &&
    // The MIME essence, exactly: `text/plain; x=application/json` is a
    // preflight-free "simple" request and must not pass as JSON (#3579).
    (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json"
  ) {
    return NextResponse.json(
      { ok: false, code: "unsupported_media_type", message: "This MCP endpoint accepts application/json only." },
      { status: 415, headers: { ...CORS_HEADERS } },
    );
  }

  // PER-PERSON BRAKE. The failure limiter in api-identity only counts REJECTED
  // tokens; a VALID token had no ceiling at all on this door, so one runaway
  // assistant loop could drive unbounded tool calls (and their database work)
  // as one person. Keyed on the verified user id — never on a header the
  // caller controls. In-memory and per-instance (lib/security/rate-limit.ts
  // states that limit honestly): a brake on a loop, not a quota.
  const brake = rateLimit({ name: MCP_CALLER_LIMITER, key: auth.identity.userId, ...MCP_CALLER_LIMIT });
  if (brake.limited) {
    logEvent({
      event: "external_client.auth",
      outcome: "refused",
      error_class: "RATE_LIMITED",
      status: 429,
      door: DOOR,
    });
    // The SAME wire contract as the resolver's own rate-limited refusal
    // (client_action "back_off", no WWW-Authenticate: the credential is fine),
    // plus Retry-After so a client knows when.
    const refusal = classifyRefusal("rate-limited");
    return NextResponse.json(refusalBody(refusal), {
      status: refusal.status,
      headers: {
        ...CORS_HEADERS,
        "MCP-Protocol-Version": negotiatedVersion(req),
        "Retry-After": String(brake.retryAfterSeconds),
      },
    });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) {
    // NAME the limit. A bare `{ ok: false }` here is how "your file was too
    // big for this door" reaches a user as "the import did not work" — the
    // §12 failure this product refuses to ship. The people-ingest tools can
    // carry a workforce list inline, so this is a boundary a real user meets,
    // and the answer has to say what to do instead.
    return NextResponse.json(
      {
        ok: false,
        code: "request_too_large",
        message:
          `This MCP endpoint accepts at most ${MAX_BODY_BYTES} bytes per request ` +
          "(roughly 48 KB of base64-encoded file). NOTHING was read or written. " +
          "Import a larger workforce list from the web people-import panel at " +
          "/dashboard/company/people#people-import.",
      },
      { status: 413 },
    );
  }
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return NextResponse.json(parseErrorResponse(), { status: 400 });
  }

  const caller = {
    userId: auth.identity.userId,
    transport: auth.identity.transport,
    supabase: auth.identity.supabase,
    // Accept-Language is untrusted client data with wildcards — Node's own
    // fetch sends literally `*`, which the live write proof measured reaching
    // the DB as a "locale" and tripping the original_language constraint.
    // Only an ACTIVE locale is accepted; everything else is the default.
    locale: localeFromAcceptLanguage(req.headers.get("accept-language")),
    // Everything arriving here is an authorized assistant acting for the
    // person, never the person's own click — recorded as such wherever the
    // store keeps a performer (evidence import audit today).
    actorKind: "agent" as const,
  };

  const marks: Record<string, number> = { auth: authMs };
  const response = await handleMcpMessage(message, {
    // 2026-07-28 carries the protocol version per request. `Mcp-Session-Id`
    // is deliberately NOT read: the revision removed protocol-level sessions,
    // and a server on it must ignore the header an older client may still
    // send rather than mint or echo one. This door has never been stateful,
    // so there is nothing to stop doing — only something never to start.
    transportProtocolVersion: req.headers.get("mcp-protocol-version"),
    serverInfo: serverInfo(requestPublicOrigin(req), profile),
    instructions: INSTRUCTIONS[profile],
    tools: toolDefs(profile),
    ...(SIGNED_OUT_LIST[profile] ? { listCacheScope: "private" as const } : {}),
    callTool: async (name, args) => {
      const descriptor = capabilityForTool(profile, name);
      // Unknown names are already refused by the protocol layer; this guard
      // is for the race where exposure changes between list and call.
      if (!descriptor) {
        return { isError: true, payload: { ok: false, code: "unknown_capability" } };
      }
      // The read door runs reads only. The protocol layer already refused any
      // name it does not list; this is the second lock, on the descriptor itself.
      if (profile === "read" && descriptor.kind !== "read") {
        return { isError: true, payload: { ok: false, code: "read_only_profile" } };
      }
      const capabilityId = descriptor.id;
      const tCap = performance.now();
      // BEARER CALLER SCOPE: inside it the web's own domain entrypoints
      // (`createClient()`) resolve to THIS verified caller's RLS client, so a
      // capability that runs a canonical server action acts as the same
      // person, never as nobody and never as anyone else. A cookie caller
      // runs unchanged. See lib/api/bearer-caller-scope.ts.
      const result = await runAsBearerCaller(auth.identity, () =>
        runCapability(capabilityId, caller, args),
      );
      marks.capability = performance.now() - tCap;
      // AUDIT RECEIPT for every write through this door (confirm/execute):
      // who, which capability, which object, which confirmation, outcome.
      // Never undoes nor fails the write; the client is told its state.
      const receipt = await recordExternalReceipt(caller, descriptor, args, result);
      logEvent({
        event: "external_client.tool",
        door: DOOR,
        tool: name,
        ok: result.ok,
        ...(result.ok
          ? {}
          : {
              result_code:
                typeof (result as { code?: unknown }).code === "string"
                  ? (result as { code: string }).code
                  : "error",
            }),
      });
      // Human presentation is ADDITIVE and may never break the call: a
      // summarizer failure just means the client gets the structured payload
      // alone, exactly as before.
      let humanText: string | undefined;
      if (result.ok) {
        const tPres = performance.now();
        try {
          humanText =
            (await summarizeCapabilityResult(
              capabilityId,
              result.data ?? {},
              caller.locale,
              args,
            )) ?? undefined;
        } catch {
          humanText = undefined;
        }
        marks.presentation = performance.now() - tPres;
      }
      return {
        isError: !result.ok,
        payload: receipt.state === "not_applicable" ? result : { ...result, receipt },
        humanText,
      };
    },
  });

  marks.total = performance.now() - t0;
  const headers = {
    ...CORS_HEADERS,
    "MCP-Protocol-Version": negotiatedVersion(req),
    "Server-Timing": serverTiming(marks),
  };
  // A notification produces no body — 202 per streamable-HTTP MCP.
  if (response === null) return new Response(null, { status: 202, headers });
  return NextResponse.json(response, { headers });
}

/**
 * A caller that presented NO credential, on a door with a `SIGNED_OUT_LIST`.
 * It is shown that list and nothing about any other tool, and runs those tools
 * on the anonymous client. Any other name, whether it exists for a signed-in
 * person or not, gets ONE answer: connect the account (RFC 9728 challenge in
 * `_meta["mcp/www_authenticate"]`), and nothing runs. No receipt (nothing is
 * written), no bearer scope (there is no identity to enter).
 */
async function anonymousPost(
  req: Request,
  profile: McpProfile,
  list: McpToolList,
  t0: number,
  authMs: number,
): Promise<Response> {
  const DOOR = DOOR_PATH[profile];
  const headers = {
    ...CORS_HEADERS,
    "MCP-Protocol-Version": negotiatedVersion(req),
  };
  // The MIME essence, exactly, as on the cookie transport (#3579).
  if ((req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") {
    return NextResponse.json(
      { ok: false, code: "unsupported_media_type", message: "This MCP endpoint accepts application/json only." },
      { status: 415, headers },
    );
  }
  const brake = rateLimit({
    name: MCP_ANONYMOUS_LIMITER,
    key: clientKeyFromHeaders(req.headers),
    ...MCP_ANONYMOUS_LIMIT,
  });
  if (brake.limited) {
    logEvent({ event: "external_client.auth", outcome: "refused", error_class: "RATE_LIMITED", status: 429, door: DOOR });
    const refusal = classifyRefusal("rate-limited");
    return NextResponse.json(refusalBody(refusal), {
      status: refusal.status,
      headers: { ...headers, "Retry-After": String(brake.retryAfterSeconds) },
    });
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, code: "request_too_large" }, { status: 413, headers });
  }
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return NextResponse.json(parseErrorResponse(), { status: 400, headers });
  }

  const origin = requestPublicOrigin(req);
  const challenge = wwwAuthenticateChallenge(
    origin,
    classifyRefusal("no-credentials").errorClass,
    protectedResourceMetadataPath(DOOR),
  );
  const signInRequired = (): McpToolOutcome => {
    // The name is the caller's own text, so it is not logged.
    logEvent({ event: "external_client.tool", door: DOOR, tool: "(unlisted)", ok: false, result_code: "sign_in_required" });
    return {
      isError: true,
      payload: {
        ok: false,
        code: "sign_in_required",
        message:
          "Only public job search works without a LabourMarket.ai account. Connect the account, then try again. Nothing was run.",
      },
      ...(challenge ? { meta: { "mcp/www_authenticate": [challenge] } } : {}),
    };
  };
  const marks: Record<string, number> = { auth: authMs };
  const response = await handleMcpMessage(message, {
    transportProtocolVersion: req.headers.get("mcp-protocol-version"),
    serverInfo: serverInfo(origin, list),
    instructions: INSTRUCTIONS[list],
    tools: toolDefs(list),
    listCacheScope: "private",
    refuseUnlistedTool: signInRequired,
    callTool: async (name, args) => {
      // Second lock: the descriptor comes from the signed-out list alone.
      const descriptor = capabilityForTool(list, name);
      if (!descriptor) return signInRequired();
      const tCap = performance.now();
      const caller = {
        // No person is calling. The signed-out tools read only `supabase` and
        // `locale` (lib/capabilities/public-jobs-capabilities.ts); an empty id
        // matches no row if anything ever reads it.
        userId: "",
        transport: "bearer" as const,
        supabase: anonClient(),
        locale: localeFromAcceptLanguage(req.headers.get("accept-language")),
        actorKind: "agent" as const,
      };
      const result = await runCapability(descriptor.id, caller, args);
      marks.capability = performance.now() - tCap;
      logEvent({
        event: "external_client.tool",
        door: DOOR,
        tool: name,
        ok: result.ok,
        ...(result.ok
          ? {}
          : {
              result_code:
                typeof (result as { code?: unknown }).code === "string"
                  ? (result as { code: string }).code
                  : "error",
            }),
      });
      return { isError: !result.ok, payload: result };
    },
  });
  marks.total = performance.now() - t0;
  const out = { ...headers, "Server-Timing": serverTiming(marks) };
  if (response === null) return new Response(null, { status: 202, headers: out });
  return NextResponse.json(response, { headers: out });
}

function options(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** No SSE stream: this server is deliberately stateless (single-response). */
function get(profile: McpProfile): Response {
  return NextResponse.json(
    {
      ok: false,
      message: "This MCP endpoint is POST-only (stateless streamable HTTP).",
      // The published toolset as a version — the same value `initialize`
      // reports as serverInfo.version. Public on purpose: it derives only from
      // the static tool descriptions every authorized client is shown, so a
      // release can be verified without a credential.
      toolsetVersion: toolsetVersion(profile),
      toolCount: toolDefs(profile).length,
    },
    { status: 405, headers: { ...CORS_HEADERS, Allow: "POST, OPTIONS" } },
  );
}

/**
 * The route handlers for one profile. `app/api/mcp/route.ts` serves `full`,
 * `app/api/mcp/read/route.ts` serves `read` and `app/api/mcp/chatgpt/route.ts`
 * serves `chatgpt`; each route file is three lines.
 *
 * OPTIONS is the CORS preflight. A browser-resident MCP client cannot POST at
 * all without it — the request never leaves the browser, so the door looks
 * dead rather than protected.
 */
export function mcpDoor(profile: McpProfile) {
  return {
    POST: (req: Request) => post(req, profile),
    OPTIONS: async () => options(),
    GET: async () => get(profile),
  };
}
