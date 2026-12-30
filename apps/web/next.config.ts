import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { activeLocales } from "./lib/i18n/config";
import { HTML_LIMITED_BOTS } from "./lib/seo/html-limited-bots";

const withNextIntl = createNextIntlPlugin("./lib/i18n/request.ts");

/**
 * Single-domain policy (2026-07-19): labourmarket.ai is the only
 * product origin. The legacy hosts below are redirect aliases only.
 * These host-scoped redirects run BEFORE middleware and cover every
 * path — including /api/* and static assets, which the middleware
 * matcher excludes. `permanent: true` → 308 (method-preserving);
 * `:path*` + Next's default query passthrough preserve the full
 * path, query, locale, `next` params and invitation tokens.
 * Mirrors lib/domain/canonical.ts LEGACY_REDIRECT_HOSTS.
 */
const LEGACY_HOST_REDIRECTS = ["www.labourmarket.ai", "app.labourmarket.ai"].map(
  (host) => ({
    source: "/:path*",
    has: [{ type: "host" as const, value: host }],
    destination: "https://labourmarket.ai/:path*",
    permanent: true,
  }),
);

/**
 * Security response headers — security audit finding M-01.
 *
 * The audit found this app shipped with NO browser security headers at all: no
 * CSP, no frame protection, no Referrer-Policy, no Permissions-Policy, no
 * nosniff. Two of those matter concretely here rather than theoretically:
 *
 *   1. Referrer-Policy. Invitation tokens travel in URLs (see the redirect
 *      comment above — `next` params and invitation tokens are deliberately
 *      preserved). With no policy, the browser default leaks the FULL URL,
 *      token included, in the `Referer` header of every cross-origin
 *      subresource and outbound link. `strict-origin-when-cross-origin` sends
 *      only the origin cross-site, which closes that leak.
 *   2. Frame protection. Dashboard actions are one-click state changes, so a
 *      framed clickjacking overlay is a real path, not a hypothetical.
 *
 * SPLIT ENFORCEMENT, DELIBERATELY. Everything that cannot break a working page
 * is ENFORCED now. CSP ships as `Content-Security-Policy-Report-Only` because
 * this app has an inline theme-bootstrap script (app/[locale]/layout.tsx), uses
 * Google Identity Services, and talks to a Supabase host — an enforced policy
 * written blind would break login. Report-Only surfaces real violations in the
 * browser console first; promoting it to enforced is a separate, evidence-led
 * step once the violation list is empty.
 *
 * NOT a substitute for server-side authorization. These are defence-in-depth.
 */

/** Supabase origin, so CSP can allow the API/auth host it actually uses. */
function supabaseOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!raw) return "";
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
}

/** Self-hosted transcription service origin: the browser uploads audio straight
 *  to it (signed single-use token), so CSP connect-src must name exactly it. */
function voiceServiceOrigin(): string {
  const raw = process.env.VOICE_TRANSCRIBE_URL;
  if (!raw) return "";
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.origin : "";
  } catch {
    return "";
  }
}

function contentSecurityPolicyReportOnly(): string {
  const supabase = supabaseOrigin();
  const connect = ["'self'", supabase, voiceServiceOrigin(), "https://accounts.google.com"].filter(Boolean);
  return [
    "default-src 'self'",
    // 'unsafe-inline' is required by the theme-bootstrap script and Next's
    // hydration payload. Removing it needs a nonce pipeline — tracked as the
    // follow-up that must land BEFORE this policy is enforced.
    "script-src 'self' 'unsafe-inline' https://accounts.google.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    // Google Identity Services renders its button/prompt in an iframe.
    "frame-src 'self' https://accounts.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // `upgrade-insecure-requests` is NOT listed: browsers ignore it in a
    // Report-Only policy and log a console error on every page. HSTS below
    // already forces https. Re-add it when this policy is enforced.
  ].join("; ");
}

/** `/[locale]/auth/forgot-password` only (see headers() below). */
const AUTH_CONFIRM_HEADERS = [{ key: "Referrer-Policy", value: "no-referrer" }];

const SECURITY_HEADERS = [
  // Clickjacking. `frame-ancestors` in CSP is the modern control, but that is
  // Report-Only for now, so this is the one actually enforcing it today.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Closes the invitation-token-via-Referer leak described above.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    // microphone=(self): the Voice Work Journal (accepted capability, owner
    // decision U-26) records on THIS origin only. Never widen to a third-party
    // origin or `*`; the browser still asks the person for explicit permission.
    // Pinned by lib/guards/security-headers.test.ts + voice-work-journal.test.ts.
    value: "camera=(), microphone=(self), geolocation=(self), payment=(), usb=()",
  },
  // Vercel may also set HSTS at the edge; sending it explicitly means the
  // guarantee does not depend on a platform default we do not control.
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  {
    key: "Content-Security-Policy-Report-Only",
    value: contentSecurityPolicyReportOnly(),
  },
];


/**
 * W1 canonical-route redirects.
 *
 * These six paths used to exist as redirect-only `page.tsx` files whose entire
 * body was `redirect(...)`. The route files are gone; the URLs are NOT. Moving
 * them here keeps every external link, bookmark and old email working while
 * removing six App Router entries, six RSC payloads and six build outputs.
 *
 * `permanent: true` (308) is correct: these are canonical moves, not
 * experiments. The locale segment is preserved so /lt/... stays /lt/...
 */
const W1_CANONICAL_REDIRECTS = [
  { source: "/:locale/dashboard/assistant", destination: "/:locale/dashboard", permanent: true },
  { source: "/:locale/dashboard/marketplace", destination: "/:locale/dashboard/market-map", permanent: true },
  { source: "/:locale/dashboard/player-card", destination: "/:locale/dashboard/journal", permanent: true },
  { source: "/:locale/dashboard/agency", destination: "/:locale/dashboard/company", permanent: true },
  { source: "/:locale/dashboard/agency/pool", destination: "/:locale/dashboard/company/people#company-team", permanent: true },
  { source: "/:locale/dashboard/start/agency", destination: "/:locale/dashboard/start/company", permanent: true },
] as const;

/**
 * Entry shortcuts for links handed to real people (pilot runbooks, the G-1
 * owner test, a recruiter's phone). `/lt/signup` and `/lt/login` were being
 * quoted as the entry URL and returned a 404 on production (found 2026-09-03
 * at mobile width). The canonical pages live under `/auth/…`; these keep the
 * short, human-typed form working. 308 so the method and locale are kept.
 */
// `:locale` is CONSTRAINED to the routed locales. Unconstrained, `/auth/signup`
// (no locale — e-mails, OAuth consoles, old links) matched as locale="auth"
// and was sent to `/auth/auth/signup` → 404 (public audit 2026-10-10).
const LOCALE = `:locale(${activeLocales.join("|")})`;

const ENTRY_SHORTCUT_REDIRECTS = [
  { source: `/${LOCALE}/signup`, destination: "/:locale/auth/signup", permanent: true },
  { source: `/${LOCALE}/login`, destination: "/:locale/auth/login", permanent: true },
  { source: `/${LOCALE}/register`, destination: "/:locale/auth/signup", permanent: true },
  // The spellings people type (UX-9).
  { source: `/${LOCALE}/auth/sign-up`, destination: "/:locale/auth/signup", permanent: true },
  { source: `/${LOCALE}/auth/sign-in`, destination: "/:locale/auth/login", permanent: true },
  // Commonly guessed legal URLs (and what OAuth app consoles ask for). The
  // canonical pages live under /legal/…; these 404'd before.
  { source: `/${LOCALE}/privacy`, destination: "/:locale/legal/privacy", permanent: true },
  // The privacy policy URL an OAuth console (e.g. Meta) may hold.
  { source: `/${LOCALE}/privacy-policy`, destination: "/:locale/legal/privacy", permanent: true },
  { source: `/${LOCALE}/terms`, destination: "/:locale/legal/terms", permanent: true },
  // The audience page people guess for employers (design QA 2026-12-20: 404).
  { source: `/${LOCALE}/for-employers`, destination: "/:locale/for-companies", permanent: true },
] as const;

const nextConfig: NextConfig = {
  // Cross-platform safety: Vercel builds on Linux. Keep config minimal.
  reactStrictMode: true,
  // Never advertise the framework version to attackers scanning for CVEs.
  poweredByHeader: false,
  // Crawlers that run no script must find canonical and robots in <head>.
  htmlLimitedBots: HTML_LIMITED_BOTS,
  // Self-hosting (P0 restore, 2026-10-16): `standalone` emits
  // `.next/standalone/apps/web/server.js` plus a traced minimal node_modules,
  // so the app can run with plain `node server.js` on any Node host (Hostinger
  // Web Apps, a VPS) from an artefact built elsewhere. Vercel ignores this
  // setting for its own output, so it is harmless there.
  output: "standalone",
  // Trace from the monorepo root. Without this Next "infers" the root from the
  // nearest lockfile it finds walking up — on a developer machine that can be a
  // stray ~/package-lock.json, which silently breaks standalone tracing.
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  experimental: {
    // Document uploads (DOCUMENT_FILE_MAX_BYTES = 5 MB) go through server
    // actions; Next's 1 MB default rejected anything larger before the handler
    // ran. Voice (25 MB) does NOT fit here — it needs a non-action upload path.
    serverActions: { bodySizeLimit: "5mb" },
    // Audit 2026-10-16 (U-9): the two libraries every page imports by named
    // export are tree-shaken per import instead of pulling their barrels into
    // the client graph. Build-time only; no runtime behaviour changes.
    optimizePackageImports: ["lucide-react", "framer-motion"],
  },
  async redirects() {
    return [...LEGACY_HOST_REDIRECTS, ...W1_CANONICAL_REDIRECTS, ...ENTRY_SHORTCUT_REDIRECTS];
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Browser-created workers cannot read their own boot scripts from
      // CacheStorage. Version these two static files with every byte change.
      ...["/voice/tinyasr-v1.js", "/voice/pcm-v1.js"].map(source => ({
        source,
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      })),
      // The e-mail confirm page's URL carries a live one-time token_hash: it
      // sends no Referer at all, not even to this origin's own assets and
      // logs. Listed AFTER the catch-all, so this value wins for the path.
      { source: "/:locale/auth/forgot-password", headers: AUTH_CONFIRM_HEADERS },
    ];
  },
  webpack(config) {
    // `patches/next@*.patch` edits Next's vendored React (see the patch file).
    // With `node-linker=hoisted`, webpack's persistent cache treats
    // node_modules/next as immutable and keys it by package version only, so a
    // restored `.next/cache` (local or Vercel) keeps bundling the UNPATCHED
    // code. Listing the patch files as build dependencies hashes their content
    // into the cache key: adding, changing or removing a patch invalidates it.
    const patchDir = path.resolve(process.cwd(), "../../patches");
    const patches = existsSync(patchDir)
      ? readdirSync(patchDir)
          .filter((f) => f.endsWith(".patch"))
          .map((f) => path.join(patchDir, f))
      : [];
    if (patches.length > 0 && config.cache && typeof config.cache === "object") {
      config.cache.buildDependencies = {
        ...config.cache.buildDependencies,
        pnpmPatches: patches,
      };
    }
    // `unzipper` (inside exceljs) can read from S3 and names the AWS client for
    // it. This app never reads from S3 and does not install the client, so the
    // name resolves to an empty module instead of failing the build.
    config.resolve.alias["@aws-sdk/client-s3"] = false;
    return config;
  },
};

export default withNextIntl(nextConfig);
