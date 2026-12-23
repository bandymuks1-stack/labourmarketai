# Consent Copy Register — v1 (2026-07-11)

Registry of every consent text version. The machine-readable source of
truth is `apps/web/lib/privacy/consent-definitions.ts`; the DB pins the
current (version, hash) in `public.privacy_consent_purposes`. A consent
event proves version + locale + time + purpose; the exact wording for any
version is reproducible from this file's git history + the hash.

## Versioning rules

- Any change to purpose scope, recipient circle, disclosed data categories
  or the nature of use ⇒ NEW version (new `version` string, new hash) and a
  DB `current_version` bump via migration. Old grants stop counting as
  current automatically (`worker_profile_discoverable` /
  `has_employer_data_disclosure` compare the event's version to the pinned
  current one — enforced in SQL, guard-tested).
- Pure typo fixes that do not change meaning still change the hash ⇒ still
  a new version. There is no in-place editing of a served consent text.
- Withdrawal is version-independent: always accepted.

## Active versions

### profile_discoverability — `2026-07-11.v2` (CURRENT)

- Hash: `4562567880e1d72534d5efba985623f1932fb1f9512735460a93e510d9a5acf4`
- Change vs v1: adds the `controller` block naming UAB „Nonstop Group“
  (302676973) as data controller, info@labourmarket.ai as privacy contact,
  and stating that IP owner Labour Market AI Sp. z o.o. receives no
  personal data (GDPR Art. 13(1)(a)). Purpose scope, recipients and data
  categories UNCHANGED.
- Ledger state at bump: 0 consent events in production (verified
  2026-07-11) — no re-consent flow needed, no user was auto-migrated.

### employer_data_disclosure — `2026-10-18.v3` (CURRENT once 20261223090000 is applied)

- Hash: `20a9156662998bd93797e9dfae811ac8acfbfeabb84eb68ecf135eb29130eefa`
  (six locales, pinned by `20261223090000_external_profile_disclosure_v1.sql`).
- Change vs v2: the closed field whitelist gains `external_profiles` (8 fields):
  the links to external profiles the worker marked "Shareable". The
  `visibleData` block names them in every locale. Recipient, context and use
  UNCHANGED: one named organization, one need, the worker's own grant.
- The worker adds the links with an unchecked opt-in at grant time; the
  organization reads only links still marked shareable and connected, through
  `list_disclosed_external_profiles_v1`, re-checked against the ledger on
  every read (withdrawal, "Private" or disconnect closes access at once). A
  link marked shareable or changed after the grant is not returned until the
  worker grants again.
- The granted name, phone and e-mail are read the same way, through
  `get_disclosed_contact_details_v1`. Neither returns anything while the
  worker's interest in the need is withdrawn.
- The first delivery of each category under a grant is recorded in
  `personal_data_disclosures` in the same transaction (category names only).
- Wording approved by the owner 2026-12-08 (#2471).
- Ledger state at bump: the migration refuses to run while a live v2 grant
  exists, so no person's permission is ended by the new text.

### employer_data_disclosure — `2026-07-11.v2` (SUPERSEDED by v3 on apply)

- Hash: `7d5719029a6088910e89bb2d2e854c30324d42aae5a48ecf37451669f0d5ba1a`
  (re-pinned to `6f57d9167a6313220ba34ae46a1ca03357db0737d17f5985b3dd5f1e75b6fb81`
  when `pl` joined the locale set on 2026-09-20).
- Same v2 change (controller block); transfer performed only by the
  controller to the named company — never to the IP owner.

## Superseded versions

### profile_discoverability — `2026-07-11.v1` (SUPERSEDED by v2, never used by a real consent)

- Hash: `8ef7c1b10511f01904045621ef56f167838f27409ceb209311e7ee0dc1d8acd9`
- Locales: lt, en, ru, nl, de (complete; NL/DE/RU are AI-seeded and follow
  the project's preview/human-review convention — flagged for native review
  together with the rest of those catalogs).
- Blocks per locale: title / summary / visibleData / invisibleData /
  freedom / withdrawal. LT base text = the owner-approved wording from the
  consent goal (verbatim, guard-pinned in `consent-definitions.test.ts`).
- Recipient category: registered, signed-in companies and agencies.
- Data categories: chosen display name, profession(s), experience years,
  skills + safely published work-evidence descriptions, approximate
  preferred region, availability, languages, pay expectation (only if
  self-entered).
- Never included: surname, email, phone, exact address, personal code,
  birth date, bank data, document numbers, CV file, private evidence
  originals, health/ethnicity/religion/political/union or any other
  special-category data.

### employer_data_disclosure — `2026-07-11.v1` (SUPERSEDED by v2, never used by a real consent)

- Hash: `ba18a01f1d90f774a4119aefe01e7bc3c0e807047d30054d85d7f2c7150e85f7`
- Locales: lt, en, ru, nl, de (same convention as above).
- Placeholders `{companyName}` and `{contextTitle}` are filled at render
  time with the registered company name and the concrete need/offer title;
  the hashed registry text contains the placeholders themselves.
- Field whitelist (closed, 7): full_name, phone, email, cv_document,
  preferred_locations, availability_details, salary_expectation.
- Context types (closed, v1): company_need, booking, service_request —
  each validated against its canonical table at grant time.

## Marketing communications

No version exists. The product sends no optional marketing messages, so no
public marketing consent is created (Phase 1 rule). If marketing ever
starts, add a third definition + purposes row FIRST.
