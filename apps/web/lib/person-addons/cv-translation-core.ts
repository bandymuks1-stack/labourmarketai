/**
 * TRANSLATED CV VIEW — PURE core (OI-197, add-on `person_cv_languages`).
 *
 * WHAT IT IS. A machine translation of the person's OWN Living CV free text,
 * shown NEXT TO the original for employers abroad. A rendering, never a
 * record (the doctrine of lib/communication/translation.ts: translations
 * happen on read and are never stored as the person's facts).
 *
 * WHAT IT NEVER DOES (owner rules 2026-12-09):
 *   - it never alters the original: the source is read, copied into segments
 *     and returned untouched beside every rendering; this module (and its
 *     server read, cv-translation.ts) contains no write of any kind — pinned
 *     by lib/guards/person-cv-translation-never-writes.test.ts;
 *   - it never translates FACTS: competences (catalogue skills, already
 *     localised by the UI), dates, hours, organizations, evidence and work
 *     history figures are not inputs. Only the person's own free-text words go
 *     in: the professional summary, professions typed in their own words, and
 *     self-declared skill labels;
 *   - it never shows a rendering that lost or changed a number, a currency or
 *     a contract term (`renderingIsFaithful`), nor an empty or echoed one
 *     (`translateInstruction`): that segment shows the original instead;
 *   - it runs only when the person OPTED IN to the service (a separate,
 *     explicit choice — holding the add-on is not consent to send the CV to a
 *     translation provider), the person switch is on, and the person holds the
 *     `person_addon.cv_translations` grant. Otherwise it is not offered, and
 *     the original CV is the CV, exactly as it is for everyone today.
 *
 * Every view is marked `machine_translation_of_own_cv`: a reader is always
 * told it is a machine translation of the person's own CV, with the original
 * one step away.
 */

import type { PersonAddOnGrant } from "@/lib/commercial/plan-catalogue";
import {
  NO_PROVIDER_CONFIGURED,
  translateInstruction,
  type TranslationProvider,
  type TranslationStatus,
} from "@/lib/translation/translation-service";
import { renderingIsFaithful } from "@/lib/translation/faithfulness";

export const CV_TRANSLATION_GRANT: PersonAddOnGrant = "person_addon.cv_translations";

/** The disclosure every translated view carries. */
export const CV_MACHINE_TRANSLATION_DISCLOSURE = "machine_translation_of_own_cv" as const;

/** The person's own CV free text, as the CV builder already read it (read-only). */
export interface CvTranslationSourceInput {
  readonly professionalSummary: string | null;
  readonly professionSlugs: readonly { readonly slug: string | null; readonly label: string | null }[];
  readonly declaredClaims: readonly { readonly label: string }[];
}

export type CvSegmentKey = "professional_summary" | `profession:${number}` | `declared_skill:${number}`;

export interface CvSegment {
  readonly key: CvSegmentKey;
  /** The person's own words, unchanged. */
  readonly original: string;
}

/** The free-text segments of the person's own CV. Catalogue slugs are not text to translate. */
export function cvTranslatableSegments(cv: CvTranslationSourceInput): readonly CvSegment[] {
  const out: CvSegment[] = [];
  const summary = cv.professionalSummary?.trim() ?? "";
  if (summary.length > 0) out.push({ key: "professional_summary", original: cv.professionalSummary as string });
  cv.professionSlugs.forEach((p, i) => {
    // A registry slug is localised by the UI; only the person's own words travel.
    if (p.slug === null && typeof p.label === "string" && p.label.trim().length > 0) {
      out.push({ key: `profession:${i}`, original: p.label });
    }
  });
  cv.declaredClaims.forEach((c, i) => {
    if (c.label.trim().length > 0) out.push({ key: `declared_skill:${i}`, original: c.label });
  });
  return Object.freeze(out.map((s) => Object.freeze(s)));
}

export type CvTranslationRefusal =
  | "person_billing_disabled"
  | "no_grant"
  | "not_opted_in"
  | "invalid_language"
  | "same_language";

export type CvTranslationGate = { readonly ok: true } | { readonly ok: false; readonly reason: CvTranslationRefusal };

const LANGUAGE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/;

function lang(code: string | null | undefined): string | null {
  const c = (code ?? "").trim().toLowerCase();
  return LANGUAGE.test(c) ? c : null;
}

/** Whether a translated view may be produced at all. Order: switch, grant, opt-in, languages. */
export function evaluateCvTranslationGate(input: {
  readonly personBillingActive: boolean;
  readonly grants: ReadonlySet<PersonAddOnGrant>;
  /** The person's own explicit opt-in to CV translation (not the purchase). */
  readonly optedIn: boolean;
  readonly sourceLanguage: string | null;
  readonly targetLanguage: string;
}): CvTranslationGate {
  if (!input.personBillingActive) return { ok: false, reason: "person_billing_disabled" };
  if (!input.grants.has(CV_TRANSLATION_GRANT)) return { ok: false, reason: "no_grant" };
  if (input.optedIn !== true) return { ok: false, reason: "not_opted_in" };
  const target = lang(input.targetLanguage);
  if (target === null) return { ok: false, reason: "invalid_language" };
  // An unknown source language is allowed (the provider detects it); a known one equal to the target is not.
  if (input.sourceLanguage !== null && lang(input.sourceLanguage) === target) {
    return { ok: false, reason: "same_language" };
  }
  return { ok: true };
}

export interface TranslatedCvSegment {
  readonly key: CvSegmentKey;
  /** The person's own words, unchanged — always present. */
  readonly original: string;
  /** The machine translation; null when none is shown (the original stands). */
  readonly translated: string | null;
  readonly state: TranslationStatus;
}

export interface TranslatedCvView {
  readonly disclosure: typeof CV_MACHINE_TRANSLATION_DISCLOSURE;
  readonly machineTranslated: true;
  readonly sourceLanguage: string | null;
  readonly targetLanguage: string;
  readonly segments: readonly TranslatedCvSegment[];
  /** True when at least one segment carries a translation. */
  readonly anyTranslated: boolean;
}

/**
 * Build the derived view. Each segment is translated through the existing
 * safe translation layer (`translateInstruction`: bounded, never an echo,
 * never mutates the original) and must pass the faithfulness check; a
 * segment that does not keeps its original. The default provider is the
 * honest "none configured": every segment then shows its original.
 */
export async function buildTranslatedCvView(input: {
  readonly segments: readonly CvSegment[];
  readonly sourceLanguage: string | null;
  readonly targetLanguage: string;
  readonly provider?: TranslationProvider;
}): Promise<TranslatedCvView> {
  const provider = input.provider ?? NO_PROVIDER_CONFIGURED;
  const target = input.targetLanguage.trim().toLowerCase();
  const out: TranslatedCvSegment[] = [];
  for (const seg of input.segments) {
    const res = await translateInstruction(
      { text: seg.original, sourceLanguage: input.sourceLanguage, targetLanguage: target },
      provider,
    );
    if (res.status === "available" && res.translatedText !== null) {
      if (renderingIsFaithful(seg.original, res.translatedText)) {
        out.push({ key: seg.key, original: seg.original, translated: res.translatedText, state: "available" });
      } else {
        out.push({ key: seg.key, original: seg.original, translated: null, state: "needs_review" });
      }
      continue;
    }
    out.push({ key: seg.key, original: seg.original, translated: null, state: res.status });
  }
  return Object.freeze({
    disclosure: CV_MACHINE_TRANSLATION_DISCLOSURE,
    machineTranslated: true,
    sourceLanguage: input.sourceLanguage,
    targetLanguage: target,
    segments: Object.freeze(out),
    anyTranslated: out.some((s) => s.translated !== null),
  });
}
