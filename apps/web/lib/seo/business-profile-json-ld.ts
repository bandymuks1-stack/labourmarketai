import type { PublicBusinessProfile } from "@/lib/company/public-profile-model";
import { publicWebsiteHref } from "@/lib/company/public-website";
import { localizedUrl, resolveActiveLocale } from "@/lib/seo/metadata";

/**
 * The public business page (/business/<slug>) as schema.org data — ONE
 * Organization node for the organization the page is about.
 *
 * Built only from the allowlisted public projection the page itself renders
 * (`get_public_business_profile_v1`, opted-in organizations only), and smaller
 * than the page: name, the page URL, a description, the country and the
 * organization's own website. Contact e-mail and phone are left out on
 * purpose: they are on the page for people, and nothing needs them in a
 * machine-readable block. No rating, no review, no logo and no social profile
 * are invented — none exists in the projection.
 *
 * Its own `@id` (the page URL + `#organization`) keeps it apart from the
 * publisher node the layout emits for LabourMarket.ai itself, so a reader never
 * merges the two. Pure: no IO, no clock.
 */
export function businessProfileJsonLd(input: {
  readonly locale: string;
  readonly slug: string;
  readonly profile: PublicBusinessProfile;
}): Record<string, unknown> {
  const url = localizedUrl(resolveActiveLocale(input.locale), `/business/${input.slug}`);
  const { profile } = input;
  const description = (profile.tagline ?? profile.description ?? "").trim().slice(0, 300);
  const website = publicWebsiteHref(profile.website);
  const country = (profile.country ?? "").trim();
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${url}#organization`,
    name: profile.displayName,
    url,
    ...(description ? { description } : {}),
    ...(country ? { address: { "@type": "PostalAddress", addressCountry: country } } : {}),
    ...(website ? { sameAs: [website] } : {}),
  };
}
