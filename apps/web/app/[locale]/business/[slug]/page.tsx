import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { Globe, Mail, Phone, MapPin, Boxes, Briefcase } from "lucide-react";

import { CompanyTeamProfile, type CompanyTeamTranslate } from "@/components/app/company-team-profile";
import { PublicServiceOfferingCard } from "@/components/marketing/public-service-offering";
import { getPublicBusinessProfile } from "@/lib/company/public-profile";
import { publicWebsiteHref } from "@/lib/company/public-website";
import { buildCompanyTeamProfile, isCompanyTeamView } from "@/lib/company/team-profile-model";
import { buildPageMetadata } from "@/lib/seo/metadata";
import { businessProfileJsonLd } from "@/lib/seo/business-profile-json-ld";
import { jsonLdScript } from "@/lib/seo/json-ld";

export const dynamic = "force-dynamic";

/**
 * Public business showcase profile (Wagon 13 slice 2). A PUBLIC, unauthenticated,
 * shareable page at /business/<slug>. It renders ONLY the allowlisted public
 * fields the SECURITY DEFINER reads return, and ONLY for organizations that
 * opted in — default private. Identity from `organizations`, listings from
 * `marketplace_listings`, services from `service_offerings` offered in the
 * organization's own name (never a person's own). No private org / worker /
 * project / contact / membership / financial data.
 *
 * `?view=team` opens the team-presentation form of the same read: opt-in, noindex,
 * linked from nowhere, its visual awaiting the owner's verdict. Without it this
 * page is exactly the default profile.
 */

// Metadata and the body must see the same opt-in and offerings. React only
// shares this read within one server render, never between visitors.
const readProfile = cache(getPublicBusinessProfile);

type BusinessProfilePageProps = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
};

export async function generateMetadata({
  params,
  searchParams,
}: BusinessProfilePageProps): Promise<Metadata> {
  const { locale, slug } = await params;
  const view = await readProfile(slug);
  // No title of its own: the not-found title applies (UX-9), as on a missing job.
  if (!view) return { robots: { index: false, follow: false } };
  const { profile } = view;
  const desc = profile.tagline ?? profile.description ?? undefined;
  // Canonical + hreflang + brand share card from the one builder every other
  // public page uses (2026-09-19: this page declared none of them).
  const metadata = buildPageMetadata({
    locale,
    path: `/business/${slug}`,
    title: profile.displayName,
    description: desc?.slice(0, 160),
  });
  return isCompanyTeamView((await searchParams).view)
    ? { ...metadata, robots: { index: false, follow: false } }
    : metadata;
}

export default async function BusinessProfilePage({
  params,
  searchParams,
}: BusinessProfilePageProps) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const [t, tServices] = await Promise.all([
    getTranslations("businessProfile"),
    getTranslations("publicServices"),
  ]);

  const view = await readProfile(slug);
  if (!view) notFound();

  if (isCompanyTeamView((await searchParams).view)) {
    const translate = (await getTranslations()) as unknown as CompanyTeamTranslate;
    return <CompanyTeamProfile view={buildCompanyTeamProfile(view, locale)} t={translate} />;
  }

  const { profile, listings, services } = view;
  const websiteHref = publicWebsiteHref(profile.website);

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6 sm:py-14">
      {/* The organization this page is about, as schema.org data: only fields
          the page itself shows, its own @id apart from the publisher's. */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(businessProfileJsonLd({ locale, slug, profile })) }}
      />
      {/* Identity */}
      <header className="flex flex-col gap-3">
        <p className="font-mono text-meta uppercase tracking-label text-text-muted">
          {t("eyebrow")}
        </p>
        <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary sm:text-4xl">
          {profile.displayName}
        </h1>
        {profile.tagline && (
          <p className="text-lg text-text-secondary">{profile.tagline}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-muted">
          {profile.country && (
            <span className="inline-flex items-center gap-1.5">
              <MapPin aria-hidden className="h-4 w-4" /> {profile.country}
            </span>
          )}
          {websiteHref && (
            <a
              href={websiteHref}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex items-center gap-1.5 text-brand-blue hover:underline"
            >
              <Globe aria-hidden className="h-4 w-4" /> {t("website")}
            </a>
          )}
        </div>
      </header>

      {profile.description && (
        <section className="prose-sm">
          <p className="whitespace-pre-line text-sm leading-relaxed text-text-secondary">
            {profile.description}
          </p>
        </section>
      )}

      {/* Contact (only fields the org explicitly marked public) */}
      {(profile.contactEmail || profile.contactPhone) && (
        <section className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-ink-800/10 p-4">
          <h2 className="font-display text-sm font-semibold text-text-primary">
            {t("contactTitle")}
          </h2>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {profile.contactEmail && (
              <a href={`mailto:${profile.contactEmail}`} className="inline-flex items-center gap-1.5 text-brand-blue hover:underline">
                <Mail aria-hidden className="h-4 w-4" /> {profile.contactEmail}
              </a>
            )}
            {profile.contactPhone && (
              <a href={`tel:${profile.contactPhone}`} className="inline-flex items-center gap-1.5 text-brand-blue hover:underline">
                <Phone aria-hidden className="h-4 w-4" /> {profile.contactPhone}
              </a>
            )}
          </div>
        </section>
      )}

      {/* Services in the organization's own name; absent when the read failed. */}
      {services && (
        <section className="flex flex-col gap-3" data-testid="business-services">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-text-primary">
            <Briefcase aria-hidden className="h-5 w-5 text-brand-blue" /> {t("servicesTitle")}
          </h2>
          {services.length === 0 ? (
            <p className="rounded-md border border-border-subtle bg-ink-800/10 p-3 text-sm text-text-muted">
              {t("servicesEmpty")}
            </p>
          ) : (
            <ul>
              {services.map((s) => (
                <PublicServiceOfferingCard key={s.id} offering={s} locale={locale} heading="h3" remoteLabel={tServices("remote")} />
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Listings (canonical marketplace_listings, active) */}
      <section className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-text-primary">
          <Boxes aria-hidden className="h-5 w-5 text-brand-blue" /> {t("listingsTitle")}
        </h2>
        {listings.length === 0 ? (
          <p className="rounded-md border border-border-subtle bg-ink-800/10 p-3 text-sm text-text-muted">
            {t("listingsEmpty")}
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {listings.map((l) => (
              <li key={l.id} className="flex flex-col gap-1 rounded-lg border border-border-subtle bg-surface-1 p-3">
                {l.description ? (
                  // The two lines shown are a cut text: a press shows all of it.
                  <details className="group">
                    <summary className="flex min-h-11 cursor-pointer list-none flex-col gap-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue [&::-webkit-details-marker]:hidden">
                      <span className="font-medium text-text-primary">{l.title}</span>
                      <span className="line-clamp-2 whitespace-pre-line text-sm text-text-secondary [overflow-wrap:anywhere] group-open:line-clamp-none">
                        {l.description}
                      </span>
                    </summary>
                  </details>
                ) : (
                  <span className="font-medium text-text-primary">{l.title}</span>
                )}
                <span className="text-xs text-text-muted">
                  {t(`listingKinds.${l.listingKind}`)}
                  {l.locationLabel ? ` · ${l.locationLabel}` : ""}
                  {l.locationCountry ? ` (${l.locationCountry})` : ""}
                  {l.priceText ? ` · ${l.priceText}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="border-t border-border-subtle pt-4 text-center text-xs text-text-muted">
        {t("poweredBy")}
      </footer>
    </main>
  );
}
