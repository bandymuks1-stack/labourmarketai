/**
 * Answer Engine — SEO: metadata, JSON-LD, sitemap. Pure.
 *
 * Question pages get a SELF-referential canonical, reciprocal hreflang limited to
 * locales where a HUMAN_APPROVED answer exists (never a 404, never an English
 * fallback), and robots reflecting the page state. Structured data is limited to
 * the allowed types: a single answer is an Article + BreadcrumbList (a Q&A-page
 * schema type is never used for one editorial answer). Organization + WebSite are
 * emitted ONCE per page by app/[locale]/layout.tsx — question/hub pages never add
 * a second Organization node. The sitemap emits ONLY indexable answers, capped at
 * ANSWER_SITEMAP_MAX, with per-locale lastModified from the review date.
 */
import type { Metadata, MetadataRoute } from "next";
import { MARKETING_ORIGIN, MARKETING_HOST } from "@/lib/domain/canonical";
import {
  BRAND_NAME,
  BRAND_SEO,
  brandedTitle,
  hreflangAlternates,
  OG_IMAGE_SIZE,
  localizedUrl,
  resolveActiveLocale,
} from "@/lib/seo/metadata";
import { defaultLocale, type ActiveLocale } from "@/lib/i18n/config";
import {
  getAnswer,
  isIndexable,
  publishedLocales,
  publishedParams,
  type LocalizedAnswer,
} from "@/lib/answer-engine/publishing";

const OG_LOCALE: Record<ActiveLocale, string> = {
  en: "en_GB", lt: "lt_LT", ru: "ru_RU", nl: "nl_NL", de: "de_DE", pl: "pl_PL", sv: "sv_SE", da: "da_DK",
};

const url = (locale: ActiveLocale, path: string) => `${MARKETING_ORIGIN}/${locale}${path}`;
const questionPath = (slug: string) => `/questions/${slug}`;

/**
 * The SAME per-locale brand share card every public page uses (served by
 * app/[locale]/opengraph-image.tsx). Without it the answer pages had no
 * og:image and no twitter card, so chat/social previews inherited the root
 * landing copy instead of the question (SEO/GEO gap, 2026-09-20).
 */
function shareImage(locale: ActiveLocale) {
  return {
    url: localizedUrl(locale, "/opengraph-image"),
    width: OG_IMAGE_SIZE.width,
    height: OG_IMAGE_SIZE.height,
    alt: BRAND_SEO[locale].title,
  };
}

/** Reciprocal hreflang across ONLY the locales where this question is published. */
function questionHreflang(id: string): Record<string, string> | undefined {
  const langs: Record<string, string> = {};
  const published = publishedLocales(id);
  for (const l of published) {
    const a = getAnswer(id, l);
    if (a) langs[l] = url(l, questionPath(a.localizedSlug));
  }
  // x-default → the English version, as on every other public page (U-2:
  // a searcher whose language we do not route gets English, not Lithuanian).
  // Only a published version can be x-default, so an answer without English
  // keeps the default-locale one; one with neither declares none (never a 404).
  const xDefault = (["en", defaultLocale] as const).find((l) => langs[l]);
  if (xDefault) langs["x-default"] = langs[xDefault]!;
  return Object.keys(langs).length > 0 ? langs : undefined;
}

export function buildQuestionMetadata(answer: LocalizedAnswer): Metadata {
  const indexable = isIndexable(answer.canonicalQuestionId, answer.locale);
  const canonical = url(answer.locale, questionPath(answer.localizedSlug));
  return {
    title: brandedTitle(answer.title),
    description: answer.description,
    alternates: { canonical, languages: questionHreflang(answer.canonicalQuestionId) },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: {
      type: "article",
      siteName: BRAND_NAME,
      title: answer.title,
      description: answer.description,
      url: canonical,
      locale: OG_LOCALE[answer.locale],
      images: [shareImage(answer.locale)],
    },
    twitter: {
      card: "summary_large_image",
      title: answer.title,
      description: answer.description,
      images: [shareImage(answer.locale)],
    },
  };
}

/** Hub / category metadata: static public pages, self-canonical + full hreflang. */
export function buildStaticQuestionsMetadata(
  locale: ActiveLocale,
  path: string,
  title: string,
  description: string,
  /** Locales in which THIS page has content. Omitted → every active locale.
   *  A hub or category page exists in a locale only once that locale has a
   *  published answer; naming the others as alternates points search engines
   *  at a 404 (category) or at an empty page (hub). */
  publishedIn?: readonly ActiveLocale[],
): Metadata {
  // The ONE public-page hreflang set (all active locales + x-default = English),
  // narrowed to the locales where the page really has content.
  const all = hreflangAlternates(path);
  const langs: Record<string, string> = {};
  if (publishedIn) {
    for (const l of publishedIn) langs[l] = all[l]!;
    const fallback = publishedIn.includes("en") ? "en" : publishedIn[0];
    if (fallback) langs["x-default"] = all[fallback]!;
  } else {
    Object.assign(langs, all);
  }
  const hasContent = !publishedIn || publishedIn.includes(locale);
  const canonical = url(locale, path);
  return {
    title: brandedTitle(title),
    description,
    alternates: { canonical, languages: hasContent ? langs : {} },
    // Nothing to read here yet in this locale: reachable, not indexable.
    robots: { index: hasContent, follow: true },
    openGraph: {
      type: "website",
      siteName: BRAND_NAME,
      title,
      description,
      url: canonical,
      locale: OG_LOCALE[locale],
      images: [shareImage(locale)],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [shareImage(locale)],
    },
  };
}

// ── JSON-LD ─────────────────────────────────────────────────────────────────
export interface BreadcrumbItem {
  readonly name: string;
  readonly url: string;
}

/** One identity for the publisher wherever it is named, so a reader of several
 *  pages sees one organization. */
const ORGANIZATION_ID = `${MARKETING_ORIGIN}/#organization`;

/** The publisher, emitted ONCE per page by app/[locale]/layout.tsx. No sameAs:
 *  no social profile URLs exist and none are invented. */
export function organizationJsonLd(locale: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: BRAND_NAME,
    url: MARKETING_ORIGIN,
    logo: `${MARKETING_ORIGIN}/icon-512.png`,
    // The owner's definition in the page's language, as on the home <meta>.
    description: BRAND_SEO[resolveActiveLocale(locale)].description,
  };
}

/** The site itself, per locale. No SearchAction: the public site has no
 *  search endpoint, and declaring one would be a false affordance. */
export function webSiteJsonLd(locale: string) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: BRAND_NAME,
    url: `${MARKETING_ORIGIN}/${locale}`,
    // The per-locale brand description the homepage <meta> already carries.
    description: BRAND_SEO[resolveActiveLocale(locale)].description,
    inLanguage: locale,
    publisher: { "@type": "Organization", "@id": ORGANIZATION_ID, name: BRAND_NAME, url: MARKETING_ORIGIN },
  };
}

export function breadcrumbJsonLd(items: readonly BreadcrumbItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: it.url,
    })),
  };
}

/** A SINGLE editorial answer → Article (Q&A-page schema types are not used here). */
export function answerArticleJsonLd(answer: LocalizedAnswer) {
  // Official evidence sources become schema.org `citation` entries — real,
  // machine-readable provenance for the factual claims (never a fake rating/
  // review/author). Discovery signals are editorial-only and never cited here.
  const citation = (answer.evidenceSources ?? []).map((s) => ({
    "@type": "CreativeWork",
    name: s.title,
    url: s.url,
    publisher: { "@type": "Organization", name: s.publisher },
  }));
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: answer.h1,
    description: answer.shortAnswer,
    inLanguage: answer.locale,
    datePublished: answer.reviewDate,
    dateModified: answer.reviewDate,
    author: { "@type": "Organization", name: BRAND_NAME },
    publisher: { "@type": "Organization", name: BRAND_NAME },
    mainEntityOfPage: url(answer.locale, questionPath(answer.localizedSlug)),
    ...(citation.length > 0 ? { citation } : {}),
  };
}

// ── Sitemap ─────────────────────────────────────────────────────────────────
// Upper bound on URLs in a single sitemap file = the sitemaps.org per-file
// limit (50,000). This is a safety ceiling, not a content cap: every indexable
// answer page is listed until that limit is reached. (Was 200 in Wave 1, which
// truncated once the published set passed 200 pages.)
export const ANSWER_SITEMAP_MAX = 50000;

export function buildAnswerSitemap(): MetadataRoute.Sitemap {
  const params = publishedParams().slice(0, ANSWER_SITEMAP_MAX);
  return params.map(({ id, locale, slug }) => {
    const a = getAnswer(id, locale)!;
    // The SAME set the page's <head> declares (incl. x-default) — a sitemap
    // cluster that disagrees with the page is discarded by crawlers.
    const languages = questionHreflang(id) ?? {};
    return {
      url: url(locale, questionPath(slug)),
      lastModified: a.reviewDate,
      changeFrequency: "monthly" as const,
      priority: 0.7,
      alternates: { languages },
    };
  });
}

/** Guard helper: the marketing origin the sitemap/canonical must use. */
export const ANSWER_ORIGIN = MARKETING_ORIGIN;
export const ANSWER_HOST = MARKETING_HOST;
