/**
 * The public address of the partner company the company form recommends for a
 * construction need (`partnerRouteBody`): UAB "Nonstop Group", the platform's
 * operator. Until 2026-12-23 the recommendation named it with no way to go
 * there. A plain link: nothing typed into the form travels with it.
 *
 * Each value is Nonstop's own inquiry page in that language
 * (nonstopgroup-website `lib/routes.ts`, route `request`).
 */
import type { ActiveLocale } from "@/lib/i18n/config";

export const NONSTOP_ORIGIN = "https://nonstopgroup.eu";

const REQUEST_SEGMENT: Record<ActiveLocale, string> = {
  en: "request",
  lt: "uzklausa",
  ru: "zayavka",
  nl: "aanvraag",
  de: "anfrage",
  pl: "zapytanie",
  sv: "forfragan",
  da: "foresporgsel",
};

export function nonstopInquiryUrl(locale: ActiveLocale): string {
  return `${NONSTOP_ORIGIN}/${locale}/${REQUEST_SEGMENT[locale]}?utm_source=labourmarket.ai&utm_medium=referral&utm_campaign=company-need`;
}
