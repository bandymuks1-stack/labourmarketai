import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { classifyBearerHeader } from "@/lib/api/api-identity";

/**
 * AUTH-CORE API BOUNDARY — the guard.
 *
 * `app/api/**` is the only part of the product a non-browser client can reach.
 * Before the boundary existed, 8 of 9 routes resolved identity from `cookies()`
 * and NONE read an `Authorization` header, so the canonical domain had exactly
 * one transport. The boundary adds a second one without adding a second
 * product behind it.
 *
 * Three failure modes are worth failing CI over, and each has a test below.
 *
 *   1. A NEW route ships unclassified. "Is this reachable by a phone?" is a
 *      product decision; the danger is that nobody makes it. Every route file
 *      must appear in the table, so adding one forces the answer.
 *   2. A route starts parsing `Authorization` itself. Nine parsers is nine
 *      chances to forget expiry, to accept a token from another project, or to
 *      treat a failed verification as an anonymous request.
 *   3. "Present but unusable" is treated as "absent". That is the one bug that
 *      would silently serve a cookie identity to a caller who asked to be
 *      identified by a token.
 */

const APP_ROOT = join(__dirname, "..", "..");
const API_ROOT = join(APP_ROOT, "app", "api");

/**
 * EVERY route file, with the decision someone made about it.
 *
 *   `public`       — no identity at all (a signature, or an anonymous funnel).
 *   `cookie-only`  — authenticated, deliberately browser-only.
 *   `shared`       — reachable by cookie OR bearer; a client outside the
 *                    browser has a real product reason to call it.
 *   `shared-blocked` — SHOULD be shared, and cannot be yet, for a stated
 *                    reason that is about code and not about willingness.
 *
 * A route missing from this table fails the first test. That is the point:
 * the table is where the decision is recorded, not a mirror of the code.
 */
const CLASSIFICATION: Record<
  string,
  { class: "public" | "cookie-only" | "shared" | "shared-blocked"; why: string }
> = {
  "billing/webhook/route.ts": {
    class: "public",
    why: "Stripe delivers it; identity is the webhook signature, not a user.",
  },
  "client-errors/route.ts": {
    class: "public",
    why: "Browser crash reports (2026-10-18 incident): a crash can happen before or without a session. Same-origin only, 2 KB, rate-limited, sanitised; logs one line and stores nothing; no identity read at all.",
  },
  "waitlist/route.ts": {
    class: "public",
    why: "The pre-auth funnel. Anonymous by design, rate-limited, its own client.",
  },
  "telemetry/signup-repair/route.ts": {
    class: "cookie-only",
    why: "The signup_completed later-visit repair (Codex P2, round 15): a same-origin fetch from the signed-in dashboard instead of a Server Action, so it never queues ahead of a form action. Rate-limited, 4 KB body, the person's own account only (the recorder reads auth.uid()); a non-browser client has no analytics consent to state.",
  },
  "billing/portal/route.ts": {
    class: "cookie-only",
    why: "Money surface. It redirects a BROWSER to Stripe's hosted portal, so a non-browser caller has nothing to do with the response. No product need, and billing is where a mistake is least recoverable.",
  },
  "assistant/transcript/route.ts": {
    class: "cookie-only",
    why: "The web chat's own transcript append (P0 2026-10-14): a keepalive fetch from the signed-in page so a turn survives leaving it. Same-origin only, and the hash-chaining RPC refuses anyone but the thread owner. An assistant over /api/mcp has its own door; a phone has no web chat.",
  },
  "billing/test-checkout/route.ts": {
    class: "cookie-only",
    why: "Same reasoning as the portal, and test-mode only on top of it: it starts a Stripe Checkout a browser then completes.",
  },
  "billing/change-plan/route.ts": {
    class: "cookie-only",
    why: "Money surface (OI-189): moves the organization's ONE existing subscription between START, BUSINESS and PREMIUM from the signed-in account page. Input is the target plan key only; organization, billing authority, subscription, price and direction are resolved server-side. A non-browser caller has no product reason to change a paid plan, and billing is where a mistake is least recoverable.",
  },
  "billing/cancel/route.ts": {
    class: "cookie-only",
    why: "Money surface: a person ends, at the end of the paid period, ONE subscription they started themself and can no longer reach in the portal (they left the organization). Input is our own row id, which must be one of the caller's own rows; nothing about the organization is answered. A browser control on the account page, and billing is where a mistake is least recoverable.",
  },
  "billing/withdraw/route.ts": {
    class: "cookie-only",
    why: "Money surface (FN-7.31): a person withdraws, within 14 days, from ONE add-on they bought themself; it is refunded in full and ends. Input is our own row id, which must be one of the caller's own person add-on rows. It refunds money, so it is a browser control on the account page only.",
  },
  "billing/pilot-pass/route.ts": {
    class: "public",
    why: "RETIRED offer (FN-7.6): the 1 EUR organization pilot pass ended 2026-11-22. The route only answers 410 Gone, reason offer_ended, so an old bookmark or cached form gets an honest answer. It reads no request, resolves no identity, touches no database and creates no provider session (the one-time session was removed from the billing provider).",
  },
  "billing/refresh/route.ts": {
    class: "cookie-only",
    why: "Money surface, user self-service: 'refresh my billing status' for the person's CURRENT workspace. It takes no input (workspace, customer and subscription are resolved server-side from the cookie session), only READS the provider, and answers one status word - a non-browser caller has no product reason to poke it, and billing is where a mistake is least recoverable.",
  },
  "billing/reconcile/route.ts": {
    class: "cookie-only",
    why: "Billing safety v1: the superadmin's READ-ONLY reconciliation report (local billing tables vs the provider's view). Operator surface for a browser session; it takes no input, writes nothing and never charges — a non-browser caller has no product reason to read an anomaly report.",
  },
  "cron/timesheet-reports/route.ts": {
    class: "public",
    why: "Machine transport only: existing VPS cron, CRON_SECRET authentication, nginx blocks external cron requests. Bounded self-opted-in schedules; stored actor only, existing approval and consent checks; counts only. No user bearer or cookie identity.",
  },
  "cron/billing-recovery/route.ts": {
    class: "public",
    why: "Delivered by the VPS cron bundle (ops/vps/labourmarket.cron) once payments are on — absent from it while they are off; identity is the CRON_SECRET machine secret (lib/api/cron-auth.ts), not a user - 401 while unset, so never an open trigger. It only READS Stripe and applies through the canonical subscription-apply primitive; it never creates, changes, cancels or refunds a payment. Answers counts and a reason code only, no ids.",
  },
  "cron/invitation-delivery-retry/route.ts": {
    class: "public",
    why: "Called only by the VPS (ops/vps/lm-invitation-delivery-retry.sh, scheduled solely after the owner installs /etc/cron.d/labourmarket-invitation-delivery); nginx 404s /api/cron/* from the internet. Identity is the CRON_SECRET machine secret (lib/api/cron-auth.ts), not a user — 401 while unset. POST only; health (default) sends nothing; retry re-sends at most 10 partner referrals whose own send was authorised, whose LAST failure was a confirmed temporary one and whose link was never opened, through the service-role-only reissue under the address lock; bounces reads delivery reports from the sender mailbox READ-ONLY (IMAP EXAMINE + BODY.PEEK) and marks only our own Message-IDs; the app itself never messages the owner (the VPS script hands new alerts to the Agentai OS project-event inbox). Answers counts, reason codes and alert codes only, no ids, no addresses.",
  },
  "cron/referral-reprocess/route.ts": {
    class: "public",
    why: "Run BY HAND by the owner on the VPS (ops/vps/lm-referral-reprocess.sh) — never in the cron bundle; nginx 404s /api/cron/* from the internet. Identity is the CRON_SECRET machine secret (lib/api/cron-auth.ts), not a user — 401 while unset. POST only; dry_run by default, control = exactly one person, batch = at most 20. Every send goes through the ledgered provider path and the service-role-only reissue function re-checks consent, expiry, account and delivery. Answers counts and reason codes only, no ids, no addresses.",
  },
  "cron/commercial-handoffs/route.ts": {
    class: "public",
    why: "The VPS cron bundle (ops/vps/labourmarket.cron) delivers it; identity is the CRON_SECRET machine secret (lib/api/cron-auth.ts), not a user — 401 while unset. Inert a second time while NONSTOP_HANDOFF_ENDPOINT / NONSTOP_HANDOFF_TOKEN are unset (answers not_configured, calls nothing). Its only outbound target is the configured partner door; the body it returns is counts only.",
  },
  "cron/privacy-erasure/route.ts": {
    class: "public",
    why: "The VPS cron bundle (ops/vps/labourmarket.cron) delivers it every 10 minutes; identity is the CRON_SECRET machine secret (lib/api/cron-auth.ts), not a user — 401 while unset. It acts only on account-deletion requests the holder confirmed with a fresh sign-in (or the owner approved in writing), and every decision is the database's own plan (privacy_erasure_executor_v3). Answers counts only — no ids, no addresses.",
  },
  "cron/forecast-recompute/route.ts": {
    class: "public",
    why: "The VPS cron bundle (ops/vps/labourmarket.cron) delivers it every 5 minutes; identity is the CRON_SECRET machine secret (lib/api/cron-auth.ts), not a user — 401 while unset, so never an open trigger. It recomputes FORECASTS only (derived readings, SEP-1) through three service-only database doors, bounded to 25 projects / 60 s per pass, and never writes a fact. Answers counts only — no ids, no names, no project numbers.",
  },
  "cron/eurostat-import/route.ts": {
    class: "public",
    why: "The VPS cron bundle (ops/vps/labourmarket.cron) delivers it weekly; identity is the CRON_SECRET machine secret (lib/api/cron-auth.ts), not a user — 401 while unset, so never an open trigger. It takes no input: four fixed requests to the official Eurostat API, public EU aggregates only, inert while EUROSTAT_SOURCE_ENABLED is off. Answers counts and reason codes only.",
  },
  "cron/job-alerts/route.ts": {
    class: "public",
    why: "Delivered by the VPS cron bundle (ops/vps/labourmarket.cron); identity is the CRON_SECRET machine secret (lib/api/cron-auth.ts), not a user — 401 while unset, so never an open trigger. Answers counts and a reason code only.",
  },
  "cron/weekly-digest/route.ts": {
    class: "public",
    why: "The VPS cron bundle (ops/vps/labourmarket.cron) delivers it; identity is the CRON_SECRET machine secret (lib/api/cron-auth.ts), not a user — and while the secret is unset the route refuses 401, so it is never an open trigger.",
  },
  "internal/supply-feed/first-party-v1/route.ts": {
    class: "public",
    why: "The partner opportunity network pulls it; identity is the SUPPLY_FEED_BEARER_TOKEN machine secret (lib/api/supply-feed-auth.ts), not a user — and while the secret is unset the route refuses 401, so it is never an open worker API. Deliberately NOT shared: it answers with every authorised person’s projection at once, which no signed-in account has a reason to ask for, so there is no user path to conflate. The body carries the v1 projection only — opaque actorRef, trades, availability, geography, agreed markets, four authorities — and holds no name, email, phone or address to leak.",
  },
  "internal/commercial-requests/v1/route.ts": {
    class: "public",
    why: "Agentai OS pulls request ids, doors, times and statuses from it; identity is the COMMERCIAL_REQUESTS_FEED_TOKEN machine secret (lib/api/commercial-requests-feed-auth.ts), not a user, and while the secret is unset the route refuses every call. It returns no name, e-mail, phone, company or free text.",
  },
  "internal/capability-readback/v1/route.ts": {
    class: "public",
    why: "Agentai OS re-verifies its LabourMarket.ai capability contract from it; identity is the same SUPPLY_FEED_BEARER_TOKEN machine secret (lib/api/supply-feed-auth.ts), not a user — 503 while the secret is unset, 401 on a wrong token, so it is never an open API. The body is aggregate integer COUNTS only (lib/api/capability-readback.ts: a fixed key list, everything else refused) — no row, name, id, email or address exists in it to leak.",
  },
  "internal/registrations-daily/v1/route.ts": {
    class: "public",
    why: "Agentai OS reads one UTC day of NEW and ACTIVE counts for workers, employers, agencies, students and education institutions from it; identity is the same SUPPLY_FEED_BEARER_TOKEN machine secret (lib/api/supply-feed-auth.ts), not a user — 503 while the secret is unset, 401 on a wrong token, so it is never an open API. The body is REAL-population integer COUNTS only, 1–2 withheld (lib/api/registrations-daily.ts) — no row, name, id, email or per-person timestamp exists in it to leak.",
  },
  "public/claims/v1/route.ts": {
    class: "public",
    why: "The public claims contract (lm-public-claims/v1) Agentai OS re-verifies marketing claims against. No identity exists or is read; the body is marketing copy already on public pages, resolved from the bundled message catalogs by lib/public-claims/registry.ts, plus the public plan price /pricing itself reads (getPlans → the anon-safe public_plans_v1 RPC) — nothing a person owns.",
  },
  "health/route.ts": {
    class: "public",
    why: "A liveness probe for an external uptime monitor (FINAL COMPLETION Train L1). No user identity exists or is read: it uses only the anon key every browser already holds, against two dependencies a sign-in needs, and answers booleans + latencies + the build id — nothing a person owns.",
  },
  "cv/extract/route.ts": {
    class: "shared",
    why: "Importing a CV from a phone is one of the first things a mobile client must do.",
  },
  "professions/[professionId]/skills/route.ts": {
    class: "shared",
    why: "Taxonomy read every client needs to render a skill picker.",
  },
  "workers/[workerId]/skills/route.ts": {
    class: "shared",
    why: "The representative canonical READ and WRITE. Authority stays with ownsWorker + RLS.",
  },
  "communication/attachments/[attachmentId]/route.ts": {
    class: "shared",
    why: "The one door to a chat attachment's bytes (#3878 owner condition: a removed participant loses access). Access is decided per request by the attachment row's RLS under the caller's own client and the bytes are streamed with no-store, because a storage URL the CDN has cached outlives a removal. A bearer client reads the same files the web thread shows, no more.",
  },
  "buyer/attachments/[attachmentId]/route.ts": {
    class: "shared",
    why: "Opens a file attached to a buyer request. The row's RLS and the bucket policy (owner or platform admin, migration 0029) decide under the caller's own client; bytes are streamed no-store, no link is minted. A bearer client reads what its person reads on the web: their own files, and for a platform admin any request's files, each of those openings left as a server log line.",
  },
  "documents/file/[fileId]/route.ts": {
    class: "shared",
    why: "The one document download door, and the most authorization-heavy read in app/api — which is exactly why it is worth proving over the new transport rather than avoiding.",
  },
  "referrals/external/v1/route.ts": {
    class: "public",
    why: "The approved-partner referral door (universal invitation/referral network v1). Identity is the SOURCE'S OWN machine secret (lib/api/external-referral-auth.ts, one secret per registered source, constant-time compared, refused while unset) — not a user — so there is no cookie path and no bearer-user path. It stores exactly one canonical invitation per (source, reference) through a service_role-only SECURITY DEFINER function that re-checks consent and idempotency itself, and answers with the invitation id and a one-time link; it never reads or returns any existing worker.",
  },
  "demand/just-saved/route.ts": {
    class: "cookie-only",
    why: "The need form's own question after its submit answer was lost (production run 45241051644): was this exact need just saved? A same-origin fetch from the signed-in page, read-only, own rows under RLS and the employer workspace gate, answering an id or null. An assistant over /api/mcp gets the submit's answer directly and has nothing to recover.",
  },
  "mcp/route.ts": {
    class: "shared",
    why: "The MCP door for external clients (ChatGPT connector, future agents). Bearer is its primary transport by nature; it resolves identity through the one boundary and every tool call runs the caller's own RLS-scoped client via lib/capabilities.",
  },
  "mcp/read/route.ts": {
    class: "shared",
    why: "The read-only profile of the same MCP door (lib/mcp/door.ts), for an app-directory review: same one identity boundary and brake, lists only kind=read capabilities and refuses every other name. Each tool runs on the caller's own RLS-scoped client.",
  },
  "mcp/chatgpt/route.ts": {
    class: "shared",
    why: "The curated ChatGPT profile of the same MCP door (lib/mcp/door.ts), over the pinned tool list in lib/mcp/chatgpt-profile.ts: same one identity boundary and brake, refuses every name outside the profile. A signed-in caller's tool runs on their own RLS-scoped client. A caller with NO credential is shown and may run only public job search (jobs_search, jobs_get) on the cookie-less anon client, the same fields as the public /jobs page (owner decision 2026-12-08); a bad token is a 401. Proven in lib/api/mcp-signed-out-boundary.test.ts.",
  },
  "dashboard-search/route.ts": {
    class: "shared-blocked",
    why: "The route would be trivial to convert and it would be a LIE: getDashboardSearchGroups() takes no client and fans out to helpers that each call createClient() themselves, so the search would silently run as the cookie session (or as nobody) while the route reported the bearer caller's identity. The coupling is below the route layer — 257 of 892 lib modules resolve their own cookie client. Converting this route needs the shared-core refactor, not a header.",
  },
};

/** Every `route.ts` under app/api, as a path relative to app/api. */
function routeFiles(dir: string = API_ROOT, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) routeFiles(full, acc);
    else if (entry === "route.ts") acc.push(relative(API_ROOT, full).split("\\").join("/"));
  }
  return acc;
}

const read = (rel: string) => readFileSync(join(API_ROOT, rel), "utf8");

describe("every app/api route carries a transport decision", () => {
  it("no route is unclassified, and no classification names a route that is gone", () => {
    const onDisk = routeFiles().sort();
    const declared = Object.keys(CLASSIFICATION).sort();
    expect(
      onDisk,
      "a new app/api route must state whether a non-browser client may call it",
    ).toEqual(declared);
  });

  it("every classification carries a REASON, not just a label", () => {
    for (const [route, entry] of Object.entries(CLASSIFICATION)) {
      expect(entry.why.trim().length, `${route}: empty justification`).toBeGreaterThan(40);
    }
  });
});

describe("one resolver, never nine parsers", () => {
  it("no route file reads the Authorization header itself", () => {
    const offenders = routeFiles().filter((r) =>
      /headers\s*\.\s*get\(\s*["'`][Aa]uthorization/.test(read(r)),
    );
    expect(
      offenders,
      "parse the header in lib/api/api-identity.ts, not in a route",
    ).toEqual([]);
  });

  it("shared routes go through resolveApiIdentity and not the cookie client", () => {
    for (const [route, entry] of Object.entries(CLASSIFICATION)) {
      if (entry.class !== "shared") continue;
      // Every MCP route is three lines over one door module; the door is
      // what must go through the boundary, so the door is what is read.
      const src = /from "@\/lib\/mcp\/door"/.test(read(route))
        ? readFileSync(join(APP_ROOT, "lib", "mcp", "door.ts"), "utf8")
        : read(route);
      expect(src, `${route} must resolve identity through the boundary`).toMatch(
        /resolveApiIdentity/,
      );
      expect(
        src.includes('from "@/lib/supabase/server"'),
        `${route} must not also build a cookie-bound client — that is the second identity path`,
      ).toBe(false);
    }
  });

  it("cookie-only and public routes do NOT quietly gain the bearer transport", () => {
    for (const [route, entry] of Object.entries(CLASSIFICATION)) {
      if (entry.class === "shared") continue;
      expect(
        read(route).includes("resolveApiIdentity"),
        `${route} is classified ${entry.class} — widening it is a product decision, so change the table in the same commit`,
      ).toBe(false);
    }
  });

  it("the boundary never reaches for the service-role key", () => {
    const boundary = readFileSync(
      join(APP_ROOT, "lib", "api", "api-identity.ts"),
      "utf8",
    );
    expect(boundary).not.toMatch(/SERVICE_ROLE|serviceRole|createAdminClient/);
    // …and it uses the anon key path, so RLS is the thing deciding.
    expect(boundary).toMatch(/requireSupabaseClientEnv/);
  });
});

describe("present-but-unusable is never absent", () => {
  const JWT = "aaa.bbb.ccc";

  it("no header at all is the ONLY thing that falls through to cookies", () => {
    expect(classifyBearerHeader(null).kind).toBe("absent");
    expect(classifyBearerHeader("").kind).toBe("absent");
    expect(classifyBearerHeader("   ").kind).toBe("absent");
  });

  it.each([
    ["Bearer", "scheme with no token"],
    ["Bearer ", "scheme with empty token"],
    ["Bearer not-a-jwt", "not three segments"],
    ["Bearer aaa.bbb", "two segments"],
    ["Bearer aaa..ccc", "empty middle segment"],
    ["Basic dXNlcjpwYXNz", "a different scheme entirely"],
    [`Token ${JWT}`, "an unknown scheme carrying a real-looking JWT"],
    [`Bearer ${JWT} extra`, "trailing junk"],
    [`Bearer Bearer ${JWT}`, "doubled scheme"],
    [`Bearer ${JWT},Bearer ddd.eee.fff`, "comma-separated credentials"],
    // Base64url is the ONLY alphabet a real JWS compact token can use
    // (RFC 7515). The stricter charset is the graft from #1336's review.
    ["Bearer aa+a.bbb.ccc", "standard-base64 '+' is not base64url"],
    ["Bearer aaa.bb/b.ccc", "standard-base64 '/' is not base64url"],
    ["Bearer aaa.bbb.cc=", "padding '=' never appears in a JWS segment"],
    ["Bearer aaa.bbb.ccc.ddd", "four segments"],
  ])("%s → malformed, NOT absent (%s)", (header) => {
    const got = classifyBearerHeader(header);
    expect(
      got.kind,
      "a caller who sent an Authorization header must never be served a cookie identity",
    ).toBe("malformed");
  });

  it("a well-formed bearer yields the token, and the scheme is case-insensitive", () => {
    for (const scheme of ["Bearer", "bearer", "BEARER"]) {
      const got = classifyBearerHeader(`${scheme} ${JWT}`);
      expect(got.kind).toBe("token");
      if (got.kind === "token") expect(got.token).toBe(JWT);
    }
  });

  it("classification never verifies — a syntactically fine token is still unverified here", () => {
    // The shape check is a cheap pre-filter, not authentication. If this ever
    // started returning "verified" the whole boundary would be decorative.
    const got = classifyBearerHeader(`Bearer ${JWT}`);
    expect(Object.keys(got)).toEqual(["kind", "token"]);
  });
});
