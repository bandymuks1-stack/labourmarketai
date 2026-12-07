/**
 * The languages an evidence import session may declare as its source
 * language — exactly the `source_language` CHECK of
 * organization_evidence_import_sessions (migration
 * 20260907114500_organization_evidence_import_v1).
 *
 * It is NOT `locales`: Ukrainian joined the catalog set on 2026-12-01 (owner
 * decision, doctrine §2.4) but the CHECK does not admit `uk` yet, so offering
 * it would fail at the database. Widening the CHECK is its own RED migration;
 * when it lands, add `uk` here in the same PR. Pinned by
 * source-languages.test.ts against the newest migration that declares the
 * CHECK.
 */
// Listed in `locales` order so the published tool schema stays unchanged.
export const EVIDENCE_IMPORT_SOURCE_LANGUAGES = [
  "en",
  "lt",
  "lv",
  "et",
  "nl",
  "de",
  "da",
  "no",
  "sv",
  "pl",
  "ru",
] as const;

export type EvidenceImportSourceLanguage = (typeof EVIDENCE_IMPORT_SOURCE_LANGUAGES)[number];
