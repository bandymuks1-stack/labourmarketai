import { isUnknownAddress, UNKNOWN_ADDRESS_SEGMENT } from "@/lib/routing/known-first-segments";
import { NextResponse, NextRequest } from "next/server";
import createIntlMiddleware from "next-intl/middleware";
import { createServerClient } from "@supabase/ssr";
import { routing } from "@/lib/i18n/routing";
import { DASHBOARD_DIRECTORY_HEADER, dashboardDocumentDirectory } from "@/lib/navigation/dashboard-goal";
import {
  DASHBOARD_ORG_LINK_HEADER,
  DASHBOARD_PATHNAME_HEADER,
  DASHBOARD_SEARCH_HEADER,
  DASHBOARD_RETURN_HEADER,
  isDashboardPath,
  stripLocaleSegment,
} from "@/lib/auth/role-gated-routes";
import { unsupportedLanguageRedirectPath } from "@/lib/i18n/unsupported-language";
import {
  entryLocaleForUnmatchedLanguage,
  languageFreeRootTarget,
} from "@/lib/i18n/entry-locale";
import { env } from "@/lib/env";
import { isImportedJobPath } from "@/lib/seo/metadata";
import {
  ONBOARDING_RETURN_HEADER,
  buildReturnValue,
  getSafeReturnPath,
} from "@/lib/auth/redirect";
import {
  CANONICAL_ORIGIN,
  isLegacyRedirectHost,
} from "@/lib/domain/canonical";
import {
  CONFIRM_CSRF_COOKIE,
  CONFIRM_CSRF_COOKIE_OPTIONS,
  CONFIRM_CSRF_HEADER,
  CONFIRM_CSRF_MAX_AGE_SECONDS,
  isLocaleAuthConfirmPath,
  newConfirmCsrfToken,
} from "@/lib/auth/confirm-csrf";

const intl = createIntlMiddleware(routing);

/** Pure host-normalization: if a request lands on a legacy alias
 *  (www.labourmarket.ai or app.labourmarket.ai), permanently (308)
 *  redirect to the canonical apex
 *  https://labourmarket.ai/<same-path>?<same-query> — preserving
 *  locale, query, `next`, IDs and invitation tokens. The apex itself
 *  serves content and is NEVER redirected (no loop possible: the
 *  target host is not a legacy host). Returns undefined when no
 *  redirect is needed.
 *
 *  Policy (2026-07-19, single-domain): labourmarket.ai is the only
 *  product origin; www + app are redirect aliases only. next.config
 *  host redirects cover /api and static paths this middleware
 *  matcher excludes — this is the in-app belt-and-braces layer. */
function maybeRedirectLegacyHostToCanonical(
  request: NextRequest,
): NextResponse | undefined {
  const host = request.headers.get("host");
  if (!isLegacyRedirectHost(host)) return undefined;
  const target = new URL(
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
    CANONICAL_ORIGIN,
  );
  // 308 = permanent + method-preserving (301-class for SEO). Consolidates
  // all legacy aliases onto the apex so Google indexes a single host.
  return NextResponse.redirect(target, 308);
}

/** OAuth-code safety net: if Supabase's redirect allow-list rejects a
 *  `redirect_to`, GoTrue falls back to the configured Site URL — the user
 *  then lands on the site ROOT carrying `?code=<uuid>` instead of on
 *  `/{locale}/auth/callback`, and the PKCE exchange never runs. Forward
 *  such a stray code to the locale callback (same query preserved) so
 *  Google login survives an allow-list/site-URL mismatch during the
 *  single-domain migration. Scoped tightly: root or bare-locale path
 *  only, and the code must be UUID-shaped (GoTrue's PKCE code format)
 *  so ordinary `?code=` marketing params elsewhere are untouched. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function maybeForwardStrayOauthCode(
  request: NextRequest,
): NextResponse | undefined {
  const { pathname, searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  // A FAILED provider round trip comes back the same way, carrying GoTrue's
  // `error` + `error_code` instead of a code (2026-10-18: `bad_oauth_state`
  // after a slow Google step). On the bare home page nothing reads it, so the
  // person was silently back on the landing with no way to know why. The
  // callback already turns `?error=` into the localized sign-in message.
  const goTrueError =
    searchParams.has("error") &&
    /^[a-z_]{2,64}$/.test(searchParams.get("error_code") ?? "");
  if (!goTrueError && (!code || !UUID_RE.test(code))) return undefined;
  const parts = pathname.split("/").filter(Boolean);
  const isRoot = parts.length === 0;
  const isBareLocale =
    parts.length === 1 &&
    (routing.locales as readonly string[]).includes(parts[0]);
  if (!isRoot && !isBareLocale) return undefined;
  const locale = isBareLocale ? parts[0] : routing.defaultLocale;
  const target = request.nextUrl.clone();
  target.pathname = `/${locale}/auth/callback`;
  return NextResponse.redirect(target, 307);
}

/** A language code we do not route is not a page name.
 *
 *  `/sv` currently resolves to `/lt/sv` — next-intl does not recognise `sv`,
 *  so it prefixes the default locale and a Swedish reader following Swedish
 *  acquisition copy lands on a Lithuanian page. Runs BEFORE `intl` because
 *  after it the language code has already become a path segment. 307, not 308:
 *  the condition ends the day the Swedish catalog reaches parity, and a cached
 *  permanent redirect would outlive it. Reasoning and measurements in
 *  lib/i18n/unsupported-language.ts. */
function maybeRedirectUnroutedLanguage(
  request: NextRequest,
): NextResponse | undefined {
  const target = unsupportedLanguageRedirectPath(request.nextUrl.pathname);
  if (target === null) return undefined;
  const url = request.nextUrl.clone();
  url.pathname = target;
  return NextResponse.redirect(url, 307);
}

/**
 * `/` or any unprefixed path from a browser that states only unrouted
 * languages → the same path under `/en`. Prefixed paths, routed preferences,
 * an existing routed-locale cookie and header-less requests all pass through
 * to next-intl's own negotiation (audit 2026-10-16, U-1).
 */
function maybeRedirectUnmatchedLanguageEntry(
  request: NextRequest,
): NextResponse | undefined {
  const { pathname } = request.nextUrl;
  const first = pathname.split("/")[1] ?? "";
  if ((routing.locales as readonly string[]).includes(first)) return undefined;
  const target = entryLocaleForUnmatchedLanguage(
    request.headers.get("accept-language"),
    request.cookies.get("NEXT_LOCALE")?.value ?? null,
  );
  if (!target) return undefined;
  const url = request.nextUrl.clone();
  url.pathname = `/${target}${pathname === "/" ? "" : pathname}`;
  return NextResponse.redirect(url, 307);
}

/** `/` with no language and no earlier choice → a permanent redirect, so Google
 *  keeps `/lt` instead of folding it into the root (lib/i18n/entry-locale.ts).
 *  `no-store` and `Vary` keep the 301 from any cache a person could read. */
function maybeRedirectLanguageFreeRoot(
  request: NextRequest,
): NextResponse | undefined {
  const target = languageFreeRootTarget(
    request.nextUrl.pathname,
    request.headers.get("accept-language"),
    request.cookies.get("NEXT_LOCALE")?.value ?? null,
  );
  if (!target) return undefined;
  const url = request.nextUrl.clone();
  url.pathname = target;
  const response = NextResponse.redirect(url, 301);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Vary", "Accept-Language, Cookie");
  return response;
}

/** Locale-stripped pathname, e.g. "/lt/dashboard" → "/dashboard". */
function stripLocale(pathname: string): { locale: string; rest: string } {
  const parts = pathname.split("/");
  const maybeLocale = parts[1];
  if ((routing.locales as readonly string[]).includes(maybeLocale)) {
    return { locale: maybeLocale, rest: "/" + parts.slice(2).join("/") };
  }
  return { locale: routing.defaultLocale, rest: pathname };
}

/**
 * Trees whose visitors are sent to login HERE when they carry no session at
 * all, and whose session is refreshed here before the RSC layer reads it.
 *
 * NOT AN AUTHENTICATION BOUNDARY (owner §27). This list is an anonymous-visitor
 * convenience redirect and a place to force the refresh — nothing more. A
 * request that carries a session cookie whose `exp` merely LOOKS fresh leaves
 * through the fast path below without its signature ever being checked:
 * forged, revoked and deleted-user cookies included. The boundary is the
 * verified `auth.getUser()` in each listed tree's top layout — above its
 * `loading.tsx`, so a refusal is still a real 3xx — and in every page, server
 * action and route handler beneath it.
 *
 * So adding a prefix here protects nothing on its own.
 * `lib/guards/suspense-boundary-gates.test.ts` parses this array and fails
 * until `app/[locale]/<prefix>/layout.tsx` performs that verified gate.
 *
 * /cv renders ONLY the caller's own session data and robots-disallows itself;
 * it was gated at the page level alone until W4 — listing it here keeps an
 * anonymous visitor's bounce from depending on one redirect() call surviving.
 */
const REQUIRES_AUTH = ["/dashboard", "/onboarding", "/cv"];

/** True if the request carries a Supabase auth cookie. `@supabase/ssr` names
 *  the session cookie `sb-<ref>-auth-token` (chunked: `…-auth-token.0`, …). We
 *  only run the (network) session refresh when such a cookie exists, so
 *  anonymous public/marketing traffic stays fast and never hits Supabase. */
function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
}

/** Seconds of remaining access-token life below which the middleware still
 *  performs the full network refresh (rotation window). */
const TOKEN_FRESH_MARGIN_S = 120;

/**
 * P0 auth-performance fast path: read the access token's `exp` straight from
 * the `@supabase/ssr` session cookie WITHOUT any network call. When the JWT
 * is comfortably fresh, the middleware skips its GoTrue `getUser()`
 * round-trip. Unparseable/legacy/expiring cookies fall through to the full
 * refresh path.
 *
 * A PERFORMANCE HINT, NEVER AUTH PROOF (owner §27). The payload is
 * base64-decoded, not verified: nothing here checks the signature, so a forged
 * token, a revoked session or a deleted user's cookie reads as "fresh" exactly
 * like a genuine one. Skipping the hop is safe only because of the layers
 * below — the REAL validated `getUser()` that every REQUIRES_AUTH tree's top
 * layout (dashboard, onboarding, cv) runs above its `loading.tsx`, the page /
 * server action / route-handler gates under them, and RLS at the data layer.
 * This removes a redundant validation hop (~100-300 ms on every authenticated
 * navigation), never an authorization boundary. Measured 2026-09-23: a session
 * cookie with a corrupted signature and a fresh `exp` passes this check and is
 * refused with a 307 by those layouts (`app/[locale]/cv/layout.tsx`). Pinned
 * by `lib/guards/suspense-boundary-gates.test.ts`; exercised end to end by
 * `tests/e2e/auth-forged-session-refusal.spec.ts`.
 */
function readAccessTokenExpSeconds(request: NextRequest): number | null {
  try {
    const chunks = request.cookies
      .getAll()
      .filter((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"))
      .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    if (chunks.length === 0) return null;
    let raw = chunks.map((c) => c.value).join("");
    raw = decodeURIComponent(raw);
    if (raw.startsWith("base64-")) {
      raw = Buffer.from(raw.slice("base64-".length), "base64").toString("utf8");
    }
    const session = JSON.parse(raw) as { access_token?: string };
    const jwt = session.access_token;
    if (!jwt) return null;
    const payload = JSON.parse(
      Buffer.from(jwt.split(".")[1] ?? "", "base64").toString("utf8"),
    ) as { exp?: number };
    return typeof payload.exp === "number" ? payload.exp : null;
  } catch {
    return null;
  }
}

function hasFreshAccessToken(request: NextRequest): boolean {
  const exp = readAccessTokenExpSeconds(request);
  if (exp === null) return false;
  return exp - Math.floor(Date.now() / 1000) > TOKEN_FRESH_MARGIN_S;
}

/**
 * Hand a gate that must run ABOVE a Suspense boundary the ONE fact it cannot
 * derive for itself — nothing else.
 *
 * `app/[locale]/dashboard/layout.tsx` and `app/[locale]/onboarding/layout.tsx`
 * are the LAST places in their trees that can still refuse with a real HTTP
 * redirect: everything below them sits inside the Suspense boundary that the
 * sibling `loading.tsx` creates, and a `redirect()` thrown inside a Suspense
 * boundary is downgraded to a 200 document that redirects itself on the client
 * (measured: a 600 kB authenticated shell plus ~600 ms of Next's "Application
 * error" text before the browser moved). Both layouts already know WHO is
 * asking. Neither can know WHAT was asked for — Next hands a layout neither the
 * pathname nor the query.
 *
 * So each gets exactly one value, and they are different values because the two
 * gates ask different questions:
 *   - the dashboard asks "which route is this?" → the locale-stripped path,
 *     which `ROLE_GATED_PREFIXES` turns into a required role — and, for the
 *     company gate's `?org=` workspace recovery only, the verbatim query
 *     (`DASHBOARD_SEARCH_HEADER`, interpreted by lib/auth/org-link-recovery.ts);
 *   - onboarding asks "where was this person going?" → the resolved safe
 *     return path, because an already-onboarded visitor must land on the
 *     invite/door they followed, not on a bare dashboard.
 *
 * Deliberately narrow:
 *   - only for those two trees, so the static landing path and every public
 *     route keep the exact request they have today (the 2026-08-31 cold-entry
 *     P0 is not worth re-litigating for a header nothing reads);
 *   - the headers are set on the request handed to `next-intl`, which copies
 *     `new Headers(request.headers)` into its own `NextResponse.next({request})`
 *     override — so this rides the mechanism next-intl already uses for
 *     `x-next-intl-locale` rather than adding a second one;
 *   - an inbound header of either name is REPLACED, never trusted: both are
 *     values this function computes, so a client cannot forge one;
 *   - NO authorization happens here. The path is copied verbatim and the
 *     return value comes from `getSafeReturnPath` — the same pure sanitiser the
 *     onboarding page has always called. This function answers "which route"
 *     and "where would that go", never "who may go there".
 */
function withGateHeaders(request: NextRequest): NextRequest {
  // Strip the internal scheduling hint before any early return. next-intl
  // forwards these headers. Keep the original action request and its body.
  request.headers.delete(DASHBOARD_DIRECTORY_HEADER);

  // GET ONLY, and not for lack of ambition. Per the Fetch spec, constructing a
  // Request from another Request adopts its body and marks the original as
  // used — so cloning a server-action POST here could disturb the body before
  // the action ever reads it. A navigation that renders a shell is always a
  // GET; a POST re-renders through the page, where the page-level gates
  // (`requireRoleOrRedirect`, the onboarding page's own checks) still stand.
  // Nothing is weakened, and no write path is touched.
  if (request.method !== "GET") return request;
  const { locale } = stripLocale(request.nextUrl.pathname);
  // `stripLocaleSegment` is the dashboard table's own locale rule; reuse it for
  // both trees so a path can never be classified one way here and another way
  // in `routeRequirement`.
  const path = stripLocaleSegment(request.nextUrl.pathname, routing.locales);
  const dashboard = isDashboardPath(path);
  const onboarding = path === "/onboarding" || path.startsWith("/onboarding/");
  if (!dashboard && !onboarding) return request;

  const headers = new Headers(request.headers);
  if (dashboard) {
    headers.set(DASHBOARD_PATHNAME_HEADER, path);
    // Verbatim, never interpreted here: the company gate's `?org=` workspace
    // recovery reads it (lib/auth/org-link-recovery.ts).
    headers.set(DASHBOARD_SEARCH_HEADER, request.nextUrl.search);
    // Only the two exact directory documents need their links before the shell flushes.
    const directory = dashboardDocumentDirectory(path, request.nextUrl.searchParams, headers);
    if (directory) headers.set(DASHBOARD_DIRECTORY_HEADER, directory);
    // Always written ("0" too), so an inbound value never survives.
    headers.set(DASHBOARD_ORG_LINK_HEADER, request.nextUrl.searchParams.has("org") ? "1" : "0");
    // The address with its query, sanitised (review round 28): the shell keeps
    // a focused invitation in onboarding's `next` from it.
    headers.set(
      DASHBOARD_RETURN_HEADER,
      getSafeReturnPath(`${request.nextUrl.pathname}${request.nextUrl.search}`, locale),
    );
  }
  if (onboarding) {
    // Always set, even with no `?next=`: `getSafeReturnPath` already answers
    // the default (`/<locale>/dashboard`) for a missing or rejected value, so
    // the layout never has to re-implement the fallback, and an ABSENT header
    // means only one thing — this request did not pass through here.
    headers.set(
      ONBOARDING_RETURN_HEADER,
      getSafeReturnPath(request.nextUrl.searchParams.get("next"), locale),
    );
  }
  return new NextRequest(request, { headers });
}

/**
 * The e-mail link confirm page's double-submit token (lib/auth/confirm-csrf.ts).
 * Every GET of `/<locale>/auth/forgot-password` gets a fresh random token: handed to
 * the page through a request header this function sets (an inbound one is
 * REPLACED, never trusted) and returned in an httpOnly cookie below. GET only,
 * for the same body-adoption reason as `withGateHeaders`; only that page reads
 * the header.
 */
function confirmCsrfTokenFor(request: NextRequest): string | null {
  if (request.method !== "GET") return null;
  if (!request.nextUrl.searchParams.has("token_hash")) return null;
  if (!isLocaleAuthConfirmPath(request.nextUrl.pathname, routing.locales as readonly string[])) {
    return null;
  }
  return newConfirmCsrfToken();
}

function withConfirmCsrfHeader(request: NextRequest, token: string): NextRequest {
  const headers = new Headers(request.headers);
  headers.set(CONFIRM_CSRF_HEADER, token);
  return new NextRequest(request, { headers });
}

export async function middleware(request: NextRequest) {
  // 0. Host normalization runs BEFORE locale/intl + auth so legacy
  //    aliases (www + app) never reach the app shell — they 308
  //    straight to the apex. Only the apex serves content.
  const hostRedirect = maybeRedirectLegacyHostToCanonical(request);
  if (hostRedirect) return hostRedirect;

  // 0b. Stray OAuth code on the root (Site-URL fallback) → locale callback.
  const codeForward = maybeForwardStrayOauthCode(request);
  if (codeForward) return codeForward;

  // 0c. An unrouted LANGUAGE code (`/sv`, `/pl`, `/uk`) → the English product.
  //     Must precede intl: intl would turn the language code into a path
  //     segment under the default locale and the information is then gone.
  const languageRedirect = maybeRedirectUnroutedLanguage(request);
  if (languageRedirect) return languageRedirect;

  // 0d. A visitor whose browser prefers NO routed language (sv, fi, fr, …)
  //     and who has not chosen one: English, not the Lithuanian default
  //     (audit 2026-10-16, U-1). Only for unprefixed paths — a prefixed URL
  //     is an explicit choice, and intl handles it unchanged.
  const unmatchedEntry = maybeRedirectUnmatchedLanguageEntry(request);
  if (unmatchedEntry) return unmatchedEntry;

  // 0e. The bare root with no language at all: a crawler. Permanent, not 307.
  const languageFreeRoot = maybeRedirectLanguageFreeRoot(request);
  if (languageFreeRoot) return languageFreeRoot;

  // 1. Locale routing — may redirect (`/` → `/lt`) or rewrite. When intl
  //    issues its own redirect (e.g. `/` → `/lt`, `/dashboard` → `/lt/dashboard`)
  //    we return it as-is; the redirected request re-enters middleware with a
  //    locale prefix and the session/auth logic runs then.
  //    The confirm page's double-submit token rides on the request first.
  const confirmCsrfToken = confirmCsrfTokenFor(request);
  if (confirmCsrfToken) request = withConfirmCsrfHeader(request, confirmCsrfToken);
  const intlResponse = intl(withGateHeaders(request));
  if (intlResponse.headers.get("location")) return intlResponse;
  if (isImportedJobPath(request.nextUrl.pathname)) intlResponse.headers.delete("Link");
  if (confirmCsrfToken) {
    intlResponse.headers.set("Cache-Control", "private, no-store");
    intlResponse.headers.set("Referrer-Policy", "no-referrer");
    intlResponse.cookies.set(CONFIRM_CSRF_COOKIE, confirmCsrfToken, {
      ...CONFIRM_CSRF_COOKIE_OPTIONS,
      maxAge: CONFIRM_CSRF_MAX_AGE_SECONDS,
    });
  }

  const { locale, rest } = stripLocale(request.nextUrl.pathname);

  // 1a. No route can answer this address: the real 404 page, not Next's error shell
  //     (UX-9). Redirects in next.config ran before this, so their spellings still work.
  if (isUnknownAddress(rest)) {
    // Only the document answers 404. A router fetch of this address after hydration
    // (a first visit refreshes once) must not: a 404 there makes the router reload the
    // whole page. Next strips `rsc` before middleware, so the browser's own header
    // tells them apart; a crawler or curl sends none and gets the 404.
    const target = new URL(`/${locale}/${UNKNOWN_ADDRESS_SEGMENT}`, request.url);
    return request.headers.get("sec-fetch-dest") === "empty"
      ? NextResponse.rewrite(target)
      : NextResponse.rewrite(target, { status: 404 });
  }

  // 1b. The landing has ONE arm (owner decision 2026-09-30: the optional
  //     LIVE arm and its cookie rewrite are removed). The root landing page
  //     stays STATIC and CDN-cached for every visitor; an old LIVE cookie
  //     no longer changes what is served.

  const needsAuth = REQUIRES_AUTH.some((p) => rest === p || rest.startsWith(p + "/"));

  // Without the anon key we cannot touch sessions; let the request through
  // (the page itself surfaces the misconfiguration).
  if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return intlResponse;

  // 2. Session refresh. The canonical @supabase/ssr pattern refreshes the
  //    session in middleware so a logged-in user's access token is rotated on
  //    every navigation — NOT only when they happen to open a /dashboard route.
  //    Skipping this (the prior behaviour) let tokens silently expire while a
  //    user browsed public pages, so the next protected hit bounced them back
  //    to login. We only do it when an auth cookie is present, so anonymous
  //    traffic on the public marketing surface never pays a Supabase round-trip.
  const isAuthedRequest = hasSupabaseAuthCookie(request);
  if (!needsAuth && !isAuthedRequest) return intlResponse;

  // A protected route with NO auth cookie has no session to validate: GoTrue
  // can only answer "no user". Send the visitor to login now instead of after a
  // network round-trip (perf 2026-11-22: signed-out /dashboard, /dashboard/company
  // and /dashboard/assist answered in ~440 ms against ~220 ms for a public page;
  // the difference was this wait, one Auth API call per such request).
  if (needsAuth && !isAuthedRequest) return redirectToLogin(request, locale);

  // Fast path (P0 perf): a comfortably-fresh access token needs neither
  // rotation nor a middleware-level validation round-trip — the RSC layer
  // validates for real on every request and redirects unauthenticated
  // visitors itself. This turns the per-navigation middleware cost into
  // pure cookie parsing. Stale/absent/legacy tokens take the full path.
  if (hasFreshAccessToken(request)) {
    intlResponse.headers.set("Server-Timing", "mw;dur=0;desc=jwt-fresh");
    return intlResponse;
  }

  // Refreshed Set-Cookie headers are written onto the intl response so BOTH the
  // locale handling and the rotated session cookies survive (the prior code
  // discarded the intl response on authed routes).
  const response = intlResponse;
  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookies) => {
          cookies.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // getUser() validates + refreshes the session (rotating cookies via setAll).
  const refreshStart = Date.now();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // Non-secret observability: how long the middleware auth hop took.
  response.headers.set(
    "Server-Timing",
    `mw;dur=${Date.now() - refreshStart};desc=refresh`,
  );

  // Public route (auth cookie present but maybe expired): just propagate the
  // refreshed session — never gate.
  if (!needsAuth) return response;

  if (!user) return redirectToLogin(request, locale);

  // Onboarding gating happens in the dashboard layout, which already reads
  // the profile row for the auth shell and redirects to /onboarding when
  // `onboarded_at` is null. Re-reading profiles here added one extra
  // Supabase round-trip to EVERY authed dashboard navigation for a check
  // the layout repeats anyway (P0 interaction-latency audit) — middleware
  // keeps only the auth gate + session refresh above.

  return response;
}

/** The protected-route bounce: `/<locale>/auth/login` with a safe `next` as its only param. */
function redirectToLogin(request: NextRequest, locale: string): NextResponse {
  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = `/${locale}/auth/login`;
  // W7 slice 3 — deep-link continuity. Two defects were fixed here:
  //
  //  1. `next` was built from `pathname` ALONE, so every query the workspace
  //     uses to address itself (`?result=experiences&interaction=…`, the
  //     planning `?view`/`date`, the journal `?editing`) was dropped. After
  //     login the person landed on the bare route and had to find their way
  //     back to the thing they had clicked.
  //  2. `clone()` copies the ORIGINAL query onto the login URL, so those
  //     params were not merely lost — they were smeared onto `/auth/login`,
  //     where nothing reads them and a token-shaped one would sit in logs.
  //
  // `buildReturnValue` applies the same path rules as the sanitiser that
  // reads this value back, and strips credential-shaped / chaining params.
  // Clearing the cloned query first is what fixes (2); `next` is then the
  // ONLY param on the login URL.
  const returnValue = buildReturnValue(
    request.nextUrl.pathname,
    request.nextUrl.search,
  );
  for (const key of [...loginUrl.searchParams.keys()]) {
    loginUrl.searchParams.delete(key);
  }
  if (returnValue) loginUrl.searchParams.set("next", returnValue);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Run on everything except API, Next internals and static files.
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
