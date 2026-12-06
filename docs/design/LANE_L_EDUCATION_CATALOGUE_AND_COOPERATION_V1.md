# Lane L design: public programme catalogue and institution ↔ employer cooperation (V1)

Status: **DESIGN ONLY, for independent security review before any implementation.**
Date: 2026-11-14 (public summary revised 2026-11-29). Base: `main` b3e877ec.

Owner direction: comment on PR #3334, 2026-11-14. Groups 4 (student / intern) and 5 (education institution) of the five-group ecosystem.

Applicable rules:
- Canonical architecture §1.9: INSTITUTIONS is realised by the existing EDU-1..EDU-6 capabilities. A node is not a licence for a duplicate module.
- Doctrine §2 (translation), §4 (default-closed visibility), §6 (storage minimalism), §20 (privacy).
- Decisions 0024 (one memory), 0025 (one history), 0028 J-12 (institution confirmation).
- AGENTS.md "Public communication", "Capability pre-flight" and the public claims registry.

This document creates no code, migration or route.

**This repository is public.** Per `AGENTS.md`, the security analysis for this design (authorization paths, permission boundaries, abuse controls, open risks and the function-level SQL proposal) is kept in the owner's private Internal Brain, not here. This file holds only the product design, the reuse choices, the slice plan and the acceptance walks.

---

## 1. Problem

Two owner-approved features do not exist on `main`:

1. **No public programme catalogue.** An institution's programmes are visible only inside the institution. Signed-in learners see only cohorts opened for join requests. Employers and signed-out visitors see nothing. The public organization page `app/[locale]/business/[slug]/page.tsx` shows identity and marketplace listings only.
2. **No institution ↔ employer cooperation.** The only organization-to-organization bridge is agency ↔ client (`agency_client_connections`, register row 4.15). An institution cannot invite an employer, an employer cannot share an internship need with an institution, and the two cannot hold a thread. The host-company `intern` relationship links a company to a person, never to the institution.

## 2. Existing mechanisms found (reuse targets)

| Mechanism | Where | What it gives |
|---|---|---|
| Programme store | `education_programs` (`20260903120000`); writes in `lib/education/program-actions.ts` | The data to publish. No publish flag, no language column. |
| Public organization page | `20260719120000_business_public_profile.sql`; `lib/company/public-profile.ts` | The ONE existing explicit opt-in public-publication mechanism (`public_profile_enabled`, `public_slug`). |
| Signed-in cohort finder | `list_open_education_cohorts_v1` (`20261102160000`) | Cross-institution read of open groups for signed-in people. |
| Org ↔ org connection | `agency_client_connections` + `agency_client_request_shares` (`20260723180000`) | Email invite → acceptance by the invited address → active connection → the client shares its OWN need. |
| Bridge messaging | `lib/communication/communication-eligibility.ts`, `lib/agency/bridge-conversation.ts` | A thread between the two parties of an ACTIVE connection. |
| Host practice | relationship `intern` (`20261012170000`) | The employer's own link to the learner, by the learner's acceptance. |
| Internship as demand | opportunity types `internship` / `apprenticeship` (`20260903130000`); board filter (#3334); compass door (#3344) | Internship needs already live on the one board. |
| Learner privacy floor | the `student` relationship and institution outcome counts | The floor this design must not lower. |

## 3. Feature 1: public programme catalogue

### 3.1 Choice: extend the public organization page

The catalogue extends the public organization page. It does not add a new catalogue store or a new public route. Reasons:

- Publication already has one opt-in switch (`public_profile_enabled`) and one reviewed public read pattern.
- Programmes are an organization's offer, as marketplace listings already are.
- A second public mechanism would duplicate the opt-in, the slug and its protections.

A programme becomes public only when **both** hold:
- the organization enabled its public profile, and
- the programme itself is explicitly published.

A new programme is never public by default.

### 3.2 Data model delta (additive)

`education_programs` gains three nullable columns:
- `published_at`: null means not published (the default);
- `published_by`;
- `description_language`: doctrine §2.3, the language the description was written in.

Private reads of programmes stay as they are. Rollback refuses while any programme is published, so a public promise is never silently withdrawn. Otherwise it removes the new functions and columns.

### 3.3 Reads and writes

- **Publish / unpublish:** one programme at a time, by the institution's managers. Only for an organization that is a training provider, and only for a programme that is not archived.
- **Public read:** one organization at a time, bound to both opt-ins. It returns only `name`, `target_profession_slug`, `education_type_slug`, `description`, `description_language` and `published_at`, plus the row id.
- **Cross-institution discovery:** signed-in only, never signed-out. Filtered by profession and country, capped, with no member or cohort data.

### 3.4 Never public, under any flag

The catalogue never exposes:
- cohorts and cohort names or dates (the signed-in finder keeps its own rules);
- members, member counts, join requests, request labels and notes;
- learner names or any person's identifier, including `created_by` and `published_by`;
- outcomes;
- recognitions and journal data;
- archived programmes;
- the institution's internal notes;
- any contact detail other than the organization's existing public contact fields.

### 3.5 Surfaces

- `/business/[slug]` gains one "Programmes" section, rendered only when there are rows.
- `/dashboard/company/education` gets a per-programme publish switch, with a preview of the public row and a sentence saying exactly what becomes public.
- Students: the learning compass and the cohort finder link to the signed-in discovery list.
- Employers: the education doors link to the same list.
- No new top-level route. The discovery list renders inside the existing learning or opportunities surfaces; which one reads better is decided in the GREEN UI slice.
- i18n: new keys in all 11 locale files.
- The `description` text is shown in its original language, labelled with that language, and translated on read per doctrine §2.1. No translated column.
- Any public sentence that claims programmes are published goes into `lib/public-claims/registry.ts` in the same PR.

## 4. Feature 2: institution ↔ employer cooperation

### 4.1 Choice: generalise the one org ↔ org connection

Generalise the existing org ↔ org connection with a **kind**, so that one consent mechanism and one messaging path serve both bridges.

Rejected alternatives:
- A new `institution_employer_*` table set: a second bridge with its own invite, revoke and messaging rules would duplicate `agency_client_connections`.
- Reusing the agency kind unchanged: an institution is not an agency, and `company_acts_as_agency` would be a false capability claim.

Semantics:
- **Inviter (supply side) = the institution** (`training_provider`). **Invited party = the employer.**
- Inside the connection the employer acts as the "client". It shares its OWN internship or apprenticeship needs with the institution, exactly as an agency client does.
- Either party opens the thread.

### 4.2 Data model and behaviour delta (additive)

- `agency_client_connections` gains `connection_kind` (`agency_client` | `education_partner`, default `agency_client`). Existing rows keep `agency_client`; every existing behaviour is unchanged for that kind.
- **One connection of each kind per pair.** The open-invitation uniqueness and the invitation reuse (idempotency) lookup both include `connection_kind`:
  - the existing agency invitation reuses only an open `agency_client` connection;
  - the new institution invitation reuses only an open `education_partner` connection.

  Without this, an organization that is both an agency and an institution would get its earlier education invitation back when it creates an agency one (Codex review on #3347). The existing agency RPC therefore changes in this one lookup, and its tests pin the kind.
- A new institution invitation, only for an organization that is a training provider, creates an `education_partner` connection.
- Accept, decline and revoke stay kind-agnostic: the invited address accepts, and either owner revokes.
- Sharing: for `education_partner`, only a need whose `opportunity_type` is `internship` or `apprenticeship`. An employer cannot push general hiring to a school through this door.
- Candidate offers are refused for `education_partner` in V1. An institution never offers a learner to an employer: the learner applies themselves through the existing interest button, so consent stays with the person.
- The shared-requests list returns both kinds and names the kind of each share.
- Recovery has two stages, because a revoke keeps the connection row (revoked, not deleted):
  - **Before first use (no `education_partner` row has ever existed):** a full rollback restores the previous behaviour and drops the column. It refuses if any `education_partner` row exists, in any status.
  - **After first use:** forward-only and history-preserving. A follow-up migration revokes every open `education_partner` connection, ends its shares and thread access, and makes the institution invitation refuse new ones. The column and every row stay, so no connection or message history is lost, and every `agency_client` behaviour is unchanged. The column is never dropped while it holds rows.

### 4.3 Messaging and the organization doors

- The existing bridge-thread rule already reads "active connection, caller is one of the two parties", and applies unchanged.
- The UI labels the thread by kind (bridge-conversation source stamp).
- `lib/company/organization-doors.ts`: the `partners` door is also shown when `hasEducation` is true, or when the employer has an active `education_partner` connection.

### 4.4 What each party sees

| Flow | Who sees it |
|---|---|
| Invitation | the institution's owners; the invited address |
| Active connection | both organizations' owners and admins |
| Shared internship need | both parties; the need stays the employer's own row |
| Learner applies to the shared need | the learner and the employer (the existing interest flow); the institution does NOT see who applied |
| Learner placed at the employer | the employer, by the learner accepting an `intern` invitation |
| Practice confirmation for the institution | only entries in the institution's own `student` relationship |
| Organization thread | the two organizations' people in the thread |

The institution learns which of its learners got a placement **only from the learner's own journal in the institution's relationship**, never from the employer's records (decision 0025: an organization's records about other people are never attributed elsewhere).

## 5. Security review

The abuse cases, controls and open risks for both features are listed in the private Internal Brain (Lane L, education catalogue and cooperation). Implementation of R1 and R2 does not start until that review is done. In this public file, the status is only: **security review open.**

## 6. Slice plan

GREEN slices (no migration):
1. **G1:** this design merged as a doc. Register rows 11.11 (catalogue) and 11.12 (cooperation) are added as NOT_IMPLEMENTED with links here.
2. **G2 (optional; may wait for R1):** UI copy and i18n keys prepared behind a `needs-migration` honest state, as `public-profile.ts` does. Until the migration exists, the publish switch and the partner door say "not available yet".

RED slices: draft, `needs-human-gate` label, independent security review, owner apply via `apply_migration`.
3. **R1 — catalogue:** publication columns; publish / unpublish; the public read; the signed-in discovery list; guards for the public column set and the "never public" list.
4. **R2 — cooperation:** `connection_kind` with kind-aware uniqueness and invitation reuse; the institution invitation; kind checks in sharing and offers; the list shape change; guards that offers are refused for `education_partner`, that shares are limited to internship / apprenticeship, and that an agency invitation never returns an education connection (or the reverse).
5. **G3 after R1 / R2 apply:** UI on `/dashboard/company/education`, `/business/[slug]`, the partners door, the compass and finder links, all 11 locales, and public-claims registry entries.

## 7. Acceptance walks to add (existing specs)

Production walk `learning-practice` (QA-SYNTHETIC; created rows are cleaned up):
- the institution publishes one programme;
- a signed-out visitor sees it on `/business/<slug>` at 390 px and 1280 px, and sees no cohort, member or learner;
- after unpublish it is gone.

Production walk `agency-chain` (or a new describe block in `learning-practice`):
- the institution invites the QA employer as an education partner and the employer accepts;
- the employer shares one internship need;
- the institution sees it, and the two exchange one message in the thread;
- the institution's candidate offer is refused;
- revoke ends the shared view and the thread.

Isolated `signup-isolated` (CI): the same chain with fresh accounts, plus:
- a probe that a third organization sees none of it;
- one organization that is both an agency and an institution creates both kinds of invitation to the same address and gets two separate connections.
