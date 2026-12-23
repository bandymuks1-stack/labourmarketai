import type { Metadata, Viewport } from "next";
import { THEME_BOOTSTRAP_SCRIPT } from "@/lib/visual/theme-default";
import { Bricolage_Grotesque, Inter, Instrument_Serif, JetBrains_Mono } from "next/font/google";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AnalyticsConsentBanner, ConsentPageOrder } from "@/components/app/analytics-consent";
import { CONSENT_BOOTSTRAP_SCRIPT } from "@/lib/consent/analytics-consent";
import {
  BASE_CLIENT_MESSAGE_ROOTS,
  pickMessages,
} from "@/lib/i18n/client-messages";
import { notFound } from "next/navigation";
import { routing } from "@/lib/i18n/routing";
import { ThemeReapply } from "@/components/app/theme-reapply";
import { ViewerTimeZone } from "@/components/app/viewer-time-zone";
import { IntakeDraftSignOutClear } from "@/components/app/intake-draft-sign-out-clear";
import { WebVitalsBeacon } from "@/components/app/web-vitals-beacon";
import { organizationJsonLd, webSiteJsonLd } from "@/lib/answer-engine/answer-seo";
import { jsonLdScript } from "@/lib/seo/json-ld";
import { MARKETING_ORIGIN } from "@/lib/domain/canonical";
import { BRAND_NAME, BRAND_SEO, resolveActiveLocale } from "@/lib/seo/metadata";
import { REGEXP_LOOKBEHIND_SHIM } from "@/lib/compat/regexp-lookbehind-shim";
import { TRANSLATED_DOM_SHIM } from "@/lib/compat/translated-dom-shim";
import { EARLY_INPUT_SCRIPT } from "@/lib/compat/early-input-script";
import { EARLY_BACK_GUARD_SCRIPT } from "@/lib/navigation/early-back-guard";
import { ConnectionNotice } from "@/components/app/connection-notice";
import { CLIENT_ERROR_EARLY_SCRIPT } from "@/lib/telemetry/client-error-early-script";
import "../globals.css";

// TASK 07 typography lock (owner, 2026-06-11): Bricolage Grotesque carries
// display/headings/cards, JetBrains Mono carries numbers/labels, Inter stays
// body. Pure token swap — components keep font-display/font-sans/font-mono.
// latin-ext is REQUIRED: LT diacritics (ąčęėįšųūž) live outside base latin.
//
// Cyrillic (RU locale, 2026-06-12): Bricolage Grotesque ships NO cyrillic
// subset (Google Fonts: latin/latin-ext/vietnamese only), so display-role
// Cyrillic glyphs fall through the stack to Inter — the explicit fallback
// declared in tokens/typography.ts. `adjustFontFallback: false` is REQUIRED
// for that: next/font's synthetic "Bricolage Grotesque Fallback" (Arial-
// based) carries Cyrillic glyphs and would silently swallow them before
// Inter otherwise. Inter + JetBrains Mono load the cyrillic subset so RU
// never renders in a random system face.
const display = Bricolage_Grotesque({
  subsets: ["latin", "latin-ext"],
  variable: "--font-display",
  adjustFontFallback: false,
});
//
// PRELOAD ONLY WHAT THE FIRST SCREEN NEEDS (speed P0, 2026-11-12). `subsets`
// decides which files get a `<link rel="preload">`; every subset's @font-face
// is in the stylesheet either way, so a Cyrillic glyph still loads Inter, on
// demand. Before this, every page preloaded 13 font files (about 358 KB): on a
// slow phone connection they competed with the stylesheet and held back the
// first paint. Now 4 are preloaded (display and body, latin + latin-ext); the
// mono and accent faces and the Cyrillic subsets load when a page uses them.
const sans = Inter({
  subsets: ["latin", "latin-ext"],
  variable: "--font-sans",
});
// ACCENT ONLY (frozen premium design class 4e695e261): the one accent word of
// an editorial heading — never body or UI text. Latin + latin-ext (LT
// diacritics); no Cyrillic face exists, so RU falls through to the display
// stack (tokens/typography.ts `accent`). Wired as --font-accent.
const accent = Instrument_Serif({
  subsets: ["latin", "latin-ext"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-accent",
  preload: false,
});
const mono = JetBrains_Mono({
  subsets: ["latin", "latin-ext", "cyrillic"],
  variable: "--font-mono",
  preload: false,
});

// Brand SEO defaults for the whole locale subtree. Per-page canonical +
// hreflang are intentionally NOT set here — pages set those via
// buildPageMetadata() so a subpage never inherits the homepage's canonical
// (which would deindex it). The apex (labourmarket.ai) is the metadataBase
// so every relative/OG URL resolves to the public marketing surface.
// PWA baseline (audit PR9): browser-chrome theme color follows the ink-900
// page token in both schemes (app/globals.css); viewport-fit=cover lets the
// bottom nav honour iOS safe-area insets it already pads for.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
    { media: "(prefers-color-scheme: light)", color: "#F4F6FB" },
  ],
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const active = resolveActiveLocale(locale);
  const brand = BRAND_SEO[active];
  return {
    metadataBase: new URL(MARKETING_ORIGIN),
    title: brand.title,
    description: brand.description,
    applicationName: BRAND_NAME,
    // iOS add-to-home-screen metadata (audit PR9). No offline claim — just
    // honest install chrome matching the manifest.
    appleWebApp: {
      capable: true,
      title: BRAND_NAME,
      statusBarStyle: "black-translucent",
    },
    // Next 15 renders `capable: true` as the standard
    // `mobile-web-app-capable` tag only. iOS Safari before 16.4 reads only
    // the Apple-prefixed tag for a standalone home-screen launch, so it is
    // emitted explicitly too. Install chrome only, no offline claim.
    other: { "apple-mobile-web-app-capable": "yes" },
    robots: { index: true, follow: true },
    openGraph: {
      type: "website",
      siteName: BRAND_NAME,
      title: brand.title,
      description: brand.description,
    },
    twitter: {
      card: "summary_large_image",
      title: brand.title,
      description: brand.description,
    },
  };
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

/**
 * P2-1 (2026-09-03): a request like `/foo.xml` or `/old-file.json` skips the
 * i18n middleware (its matcher excludes dotted paths) and reaches this
 * segment with `locale = "foo.xml"`. The layout rejects it with notFound()
 * below, but Next renders layout and page CONCURRENTLY, and the landing page
 * throws `RangeError: Incorrect locale information provided` from
 * Intl.NumberFormat first — a 500 for every unknown apex path with an
 * extension (reproduced on the local production build). With
 * `dynamicParams = false` the router answers 404 for any locale outside
 * generateStaticParams() BEFORE rendering anything, so the frozen landing
 * file is never touched and the root not-found (#1445) serves the reply.
 * Locales are a closed set — nothing an active locale could do is narrowed.
 */
export const dynamicParams = false;

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  setRequestLocale(locale);
  const consentT = await getTranslations({ locale, namespace: "consent" });

  return (
    <html
      lang={locale}
      className={`${display.variable} ${sans.variable} ${mono.variable} ${accent.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* FIRST in <head>, before any application module is evaluated:
            browsers without regex lookbehind (Safari / iOS < 16.4, old
            in-app web views) otherwise die on load with "Application error"
            (2026-10-18 incident). A no-op on every current browser. */}
        <script dangerouslySetInnerHTML={{ __html: REGEXP_LOOKBEHIND_SHIM }} />
        {/* Second: the crash reporter for failures no error boundary can
            see (module evaluation, unhandled rejections, a missing chunk).
            Sanitised, at most three per page, logged — never stored. */}
        <script dangerouslySetInnerHTML={{ __html: CLIENT_ERROR_EARLY_SCRIPT }} />
        {/* Third, before React starts: a page the browser translates has
            lost the text nodes React holds, and the next update beside one
            died with "Application error" (2026-11-05 incident). A no-op
            unless the node a call names has left its parent. */}
        <script dangerouslySetInnerHTML={{ __html: TRANSLATED_DOM_SHIM }} />
        {/* Organization + WebSite structured data on EVERY locale page
            (2026-09-19): the landing is outside the marketing route group
            and is a frozen composition, so the publisher nodes live here
            once. Real values only — name, url, logo, language. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(organizationJsonLd(locale)) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(webSiteJsonLd(locale)) }}
        />
        {/* No-flash theme bootstrap: resolve the theme before paint so the
            light↔dark token swap never flickers. LIGHT is the product default
            (`:root`), so the attribute is always stamped to a definite value —
            every reader (toggles, ThemeReapply, tests) sees one truth. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              THEME_BOOTSTRAP_SCRIPT,
          }}
        />
        {/* Before paint, so a person who already chose never sees the banner that
            the server renders for everyone else (UX-3). */}
        <script dangerouslySetInnerHTML={{ __html: CONSENT_BOOTSTRAP_SCRIPT }} />
        {/* Back pressed right after a reload, before the router listens:
            a router history entry is loaded as a document instead of being
            lost (lib/navigation/early-back-guard.ts). A no-op once hydrated. */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_BACK_GUARD_SCRIPT }} />
        {/* A field filled in before React attaches to it is told to React once
            it has (lib/compat/early-input-script.ts). Silent once hydrated. */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_INPUT_SCRIPT }} />
      </head>
      <body>
        <ConnectionNotice locale={locale} />
        {/* Locale-theme continuity (area D): a locale switch re-renders
            <html lang> and React strips the bootstrap's data-theme — this
            watcher restores the saved theme before the next paint. */}
        <ThemeReapply />
        <ViewerTimeZone />
        <IntakeDraftSignOutClear />
        <WebVitalsBeacon />
        {/* Performance Reality Audit v1+v2: v1 replaced the FULL runtime
            message tree (~440 KB minified serialized into EVERY page's RSC
            flight payload) with the union client allowlist. v2 moves the
            per-surface picks into the route-group layouts ((marketing),
            auth, onboarding, dashboard, design) — a nested provider
            REPLACES `messages` for its subtree — so the root ships only
            what renders OUTSIDE every group provider: the [locale] error
            boundary (~0.1 KB). getTranslations on the server keeps the
            full tree. Guard: lib/guards/client-messages-allowlist.test.ts. */}
        <NextIntlClientProvider
          messages={pickMessages(
            await getMessages(),
            BASE_CLIENT_MESSAGE_ROOTS,
          )}
        >
          {/* Analytics consent (owner decision 2026-11-03): until a choice
              exists on this device nothing non-essential is stored or sent.
              Rendered BEFORE the page, in the flow, so it never covers it;
              on /auth/* the auth layout renders it below the form instead.
              Strings are passed in, so no client message root is added. */}
          <ConsentPageOrder banner={<AnalyticsConsentBanner
            strings={{
              label: consentT("banner.label"),
              text: consentT("banner.text"),
              accept: consentT("banner.accept"),
              refuse: consentT("banner.refuse"),
              more: consentT("banner.more"),
            }}
          />}>
            {children}
          </ConsentPageOrder>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
