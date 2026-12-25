# LabourMarket.ai — LANGUAGE MATRIX (measured, not claimed)

> **Status:** canonical audit, 2026-08-27; catalog + prod-DB numbers
> re-measured **2026-08-30** (repo at `632ad088`, prod SQL). Derived from CODE
> and the PRODUCTION DATABASE, not from the presence of locale files.
> **Newer coverage numbers, 2026-11-05:** `docs/program/FUNCTION_REGISTER.md`, "EU language coverage". They replace §1 and §2.1 here.
> **This file is the ONE canonical source for language-coverage numbers.**
> Any other doc or code comment that carries a language/ESCO count is a
> snapshot of its own date and must defer here when it disagrees.
> **Owner requirement:** all 24 official EU languages **+ Georgian/Kartvelian
> + Russian**.
> **Rule this file exists to enforce:** a language is **not** FULL merely
> because a locale JSON exists.

---

## 1. THE HEADLINE

| | count |
|---|---|
| Languages the owner requires | **26** (24 EU + `ka` + `ru`) |
| Locale catalogs in the repo | 11 |
| Locales the app actually **routes** (`activeLocales`) | **5** — `lt en ru nl de` |
| Locales with offline recognition packs | 12 (`lt en ru` base + 9 packs) |
| Locales with transversal-capability recognition | **3** — `lt en ru` |
| **Georgian (`ka`)** | **absent everywhere** |

**15 of the 26 required languages have no presence in the product at all**:
Bulgarian, Croatian, Czech, French, Greek, Hungarian, Irish, Italian, Maltese,
Portuguese, Romanian, Slovak, Slovenian, Spanish, **Georgian**.

This is the honest position. Nothing in the product should describe it as
multilingual-ready.

---

## 2. THE SOURCE OF TRUTH IN CODE

| concept | where | value |
|---|---|---|
| catalog (files present) | `lib/i18n/config.ts` → `locales` | `en lt lv et nl de da no sv pl ru uk` (12) — UK since the owner decision of 2026-12-01 |
| **routed / selectable** | `lib/i18n/config.ts` → `activeLocales` | **`lt en ru nl de pl sv da` (8)** — PL since 2026-09-20, SV since the owner decision of 2026-11-11, DA since 2026-12-24 under owner decision 21 (catalog at full parity first) |
| taxonomy-only, no UI | `lib/i18n/launch-language-scope.ts` → `NON_UI_TAXONOMY_LOCALES` | `fi` |
| offline recognition packs | `lib/structuring/language-packs/` | `da de et fi lv nl no pl sv` (9) |
| per-slug recognition status | `lib/structuring/language-packs/recognition-status.ts` | `core` / `deferred` / `not-text-recognizable` |

`lv et no uk` have catalogs but **do not route** — no `/lv/…` page
prerenders and the URL↔locale resolver rejects the code. A file is not a
language.

### 2.1 CATALOG PARITY — measured 2026-08-30 (leaf string counts)

The "11 catalogs" are NOT eleven copies of the same catalog. Measured by
walking every leaf string in `apps/web/messages/*.json`:

| locale | leaf strings | `[EN]` markers | share untranslated |
|---|---|---|---|
| en, lt, ru, nl, de | **10,263** each | 0 | 0% |
| lv, et | 4,150 | 2,514 | 60.6% |
| no, sv | 4,150 | 2,442 | 58.8% |
| pl | 4,150 | 2,439 | 58.8% |
| da | 4,150 | 1,301 | 31.3% |

Two facts, both required to read this honestly:

1. The six unrouted catalogs are **structurally truncated** — they hold 4,150
   leaves against 10,263 in the five routed locales. New keys have in practice
   landed only in the routed set, so the doctrine §2.4 sentence "new i18n keys
   land in all 11 catalogs in the same PR" describes the requirement, **not
   the measured state** (see the annotation in `lib/i18n/config.ts`).
2. Of the leaves the truncated catalogs DO hold, ~31–61% are `[EN]`
   placeholders. The live ratchet baselines are in
   `lib/guards/i18n-debt.ts` (2026-08-30: `da: 1314` ceiling, live count
   1,301; `de/nl/ru: 0`). The historical "DA and DE each carry 633" figure in
   `docs/quality/i18n-da-de-debt-guard-v1.md` is the guard-creation snapshot,
   long superseded: DE went to 0 on 2026-07-11, DA grew with the catalog.

Promoting any of the six to routed therefore costs BOTH backfilling ~6,113
missing leaves AND translating the `[EN]` residue — not just the residue.

**Update 2026-11-30 (owner decision 21, Danish first):** `da` is at parity
for every non-legal key — base catalog plus the six taxonomy files, every ICU
message parses with the same argument set as `en`. The legal texts (`legal.*`,
`consent.*`, `auth.legalNotice.*`) are pinned by `legal-texts-unchanged`
(owner decision on #3388) and stay as they were: 262 legal leaves absent and
4 `[EN]` markers, which is also the `da` debt ratchet (4). Their Danish
translation is its own legal PR. `da` is still NOT in `activeLocales`:
activation is a separate owner-approved change after review.

**Update 2026-12-23 (Danish catalog complete, not active):** the legal texts
are translated to Danish (AI translation, NOT reviewed by a lawyer) and checked
against the current English source (against the Lithuanian too where a source
had changed), and the last missing texts are filled. The Danish catalog no
longer uses the formal "De/Dem/Deres": `consent.banner.text` and the 12 other
texts that still had it now say "du/dig/din". No native speaker has checked the
Danish yet. The orphan `legal.draftNote`, read by no code, is removed
from `da et lv no`, the last catalogs that had it. `da` has every key of `en`
(18,272 with the taxonomy files) and zero `[EN]` (ratchet 0). It is recorded in
`CATALOGS_AWAITING_OWNER_VERIFICATION` and stays out of `activeLocales`:
decision 21 activates only fully translated and checked languages.

**Update 2026-12-24 (Danish active):** `da` joins `activeLocales` (web,
`packages/client-core`, mobile catalogue) under owner decision 21. Checked
first: 18,476 strings, 0 missing, 0 extra, 0 `[EN]`, same ICU arguments and
tags as `en`; nine texts of `labour-market.json` that were still English are
translated. An AI model read about four fifths of the catalogue (landing, sign-up,
prices, company pages, chat, jobs, journal, CV, consent and legal pages) and
corrected wrong or mixed Danish. No native speaker and no lawyer has read it.
The chat reads Danish wherever it reads Swedish, only in a Danish sentence
(`looks-danish.ts`, `da-reader-parity.test.ts`); the other languages read as
before (`other-languages-unchanged-by-da.test.ts`). Not covered, the same as
Swedish: the consent texts pinned in the database are shown in English with a
label, and the answer-engine pages stay unpublished until an editor reviews
them (`ANSWER_LOCALES_AWAITING_REVIEW`). Norwegian sentences are partly read
with the Danish words, because the two languages share them.

**Update 2026-12-01 (owner decision: Ukrainian is a full platform language):**
`uk` joins `locales` with `messages/uk.json` at full EN parity — every key,
legal texts and privacy notices included — and the six taxonomy files under
`messages/uk/`. AI-translated (Tier 2, pending §7.4 human review); the legal
texts need professional legal review. `uk` is NOT in `activeLocales`: the
owner activates it only after the translations are complete and verified
(recorded in `CATALOGS_AWAITING_OWNER_VERIFICATION`). Until then `/uk` goes to
English, never Russian.

**Update 2026-12-01 (Nonstop referral P5):** partner-referred invitations follow
the person's chosen language. An active locale is used end to end (mail, invite
page, sign-up, onboarding). While `uk` is not in `activeLocales`, a Ukrainian
referral gets the Ukrainian invitation mail from
`apps/web/lib/invitations/email-uk.json` (mail strings only, same keys and ICU
arguments as `en`) and the English interface. Any other language (`fr`,
`it`, `fi`, …) gets the English mail. In both cases the mail names the
interface languages. Code: `planInvitationLanguage` in
`lib/invitations/email-content.ts`.

**Measured 2026-12-02 (unrouted catalogs, base + six taxonomy files, 17,532
`en` leaves):**

| locale | missing keys | `[EN]` | identical to `en` | ICU argument names differ | legal leaves missing / `[EN]` |
|---|---|---|---|---|---|
| uk | 0 | 0 | 58 (names, units, placeholders) | 1 → **0** | 0 / 0 |
| da (0 / 0 since 2026-12-23, routed since 2026-12-24) | 262 | 3 | 368 → **293** | 0 | 262 / 3 |
| lv | 10,561 | 2,998 | 218 | 2 → **0** | 262 / 3 |
| et | 10,561 | 3,015 | 227 | 2 → **0** | 262 / 3 |
| no | 10,561 | 2,919 | 248 | 2 → **0** | 262 / 3 |

The ICU fixes: `uk invitations.email.validity` had dropped `{days}` (a 30-day
invitation said 14), and `lv/et/no` dropped `{count}` from
`personalWorkspace.readiness.complete` and kept a plain `{count}` where `en`
inflects. 75 Danish values that were still English (theme, downloads,
country names, pricing, history duplicates, agency drafts) are translated;
the remaining identical values are words Danish shares with English (Status,
Type, Team, Start, Transport). `lib/guards/i18n-icu-arguments.test.ts` now
requires every translated value in every catalog to keep `en`'s argument
names. `lv/et/no` still lack 60% of the keys: activating any of them needs
about 13,500 new translations each first.

---

## 3. PER-JOURNEY MATRIX

Legend: **F** full · **C** core-journey only · **P** partial · **—** not implemented

| journey | lt | en | ru | nl | de | lv et da no sv pl | fi | ka | other 14 EU |
|---|---|---|---|---|---|---|---|---|---|
| UI shell | F | F | F | F | F | — (catalog only, unrouted) | — | — | — |
| Auth / onboarding | F | F | F | F | F | — | — | — | — |
| Chat / intent | F | F | P | P | P | — | — | — | — |
| **Work Journal understanding** | F | C | C | P | P | P (pack needles) | P | — | — |
| Skill/capability extraction | F | C | C | P | P | P | P | — | — |
| **Transversal capabilities** | F | F | F | — | — | — | — | — | — |
| Profession normalization | F | C | C | P | P | P | P | — | — |
| NL vacancy / search | F | C | P | P | P | — | — | — | — |
| Matching explanation | F | C | P | P | P | — | — | — | — |
| Living CV | F | F | C | C | C | — | — | — | — |
| CV exports (incl. EU format) | F | F | C | C | C | — | — | — | — |
| Employer need structuring | F | C | C | P | P | — | — | — | — |
| Institution / student | F | F | C | C | C | — | — | — | — |
| Notifications / email | P | P | P | P | P | — | — | — | — |
| AI provider support | env-gated, LIVE since 2026-08-28 (`ai_runs` = 7 on 2026-08-30; the 2026-08-27 "`ai_runs = 0`" note is superseded) |

**Reading it honestly:** only **Lithuanian** is genuinely full across the
product. English is full for UI and CV but core-journey for understanding.
Russian, Dutch and German route and render, but their *understanding* layers
(journal, extraction, matching explanation) are thinner than their UI suggests.

---

## 4. THE ARCHITECTURAL PROBLEM (not just missing translations)

Recognition currently rests on **per-language literal needle lists**
(`SKILL_HINTS_LT` + one pack per language). That reached 12 languages, and it
does not reach 26 — the cost of each new language is another hand-written
needle set, and every needle is a chance to over- or under-claim.

**Canonical concept identity must be language-independent.** LT / EN / RU / KA
/ PL / DE / NL expressions should all resolve to the SAME canonical skill,
capability, profession, need or opportunity concept. Adding a language must
not mean rebuilding matching.

Direction (recorded, not yet implemented):

```
language-specific expression
  → deterministic normalization where reliable
  → structured dictionary / metadata
  → embeddings where appropriate
  → AI router where privacy, cost and quality permit
  → CANONICAL CONCEPT (language-independent)
```

The needle lists stay valid as the deterministic fast path. They must stop
being the *only* path.

### 4.1 THE CONCRETE MIGRATION PLAN (measured 2026-08-27, local stack)

What the direction above actually rests on today — checked, not assumed:

| prerequisite | state |
|---|---|
| `skills.esco_uri` (language-independent concept id) | column EXISTS, **0 of 161 rows populated (0%)** — prod-verified 2026-08-30 |
| `professions.esco_uri` | column EXISTS, **0 of 49 rows populated (0%)** — prod-verified 2026-08-30 |
| `esco_labels` multilingual label corpus | **IN PROD: 1,045,186 rows across 28 locales** (verified 2026-08-30) — but INERT: with every `esco_uri` NULL, no skill or profession row joins to it |
| embeddings anywhere in `lib/` | **none** |
| `pgvector` extension | **not installed** |
| hand-written needle packs | 9 files, ~235 lines each (~2,100 lines) for 9 languages |
| concept-resolution seam (step 2) | **DONE 2026-08-28** — a language may now arrive as data |
| AI router | implemented, env-gated, LIVE (`ai_runs` = 7, prod-verified 2026-08-30) |

So the pipeline's shape changed between the two measurements: the step-3 label
DATA now exists in prod (`esco_labels`, 1M+ rows, 28 locales — more than the
24 EU languages, though `ka` must still be checked per-concept), but the
**join key is still empty on both sides** (`skills.esco_uri` 0/161,
`professions.esco_uri` 0/49) and **two layers stay absent** (embeddings,
vector store). That is why "add a language" still costs a needle pack: the
million-row corpus can answer no query until step 1's curation gives it
something to join to.

**The order this has to happen in — each step is useful on its own, and none
of them blocks the pilot:**

1. **Populate `esco_uri` for the 161 skills.** *(2026-08-30: the mapping dry
   run for this step exists — `docs/taxonomy/esco-mapping-dryrun-2026-08-30.json`
   + `docs/taxonomy/ESCO_CANONICAL_LINKAGE_PLAN.md`; 31/161 skills and 36/49
   professions are deterministically linkable, the rest is a curation queue.
   The step-3 pipeline is proven end-to-end at guard level in Polish —
   `lib/guards/esco-concept-label-e2e.test.ts`. Prod is still unwritten.)*
   This is the whole unlock: it is
   the only language-independent identity the schema already has, and it is
   empty. Curation, not engineering. Until it holds data, every later step has
   nothing to resolve *to*. Leave the slug as the join key — matching was
   re-keyed onto slugs precisely because ESCO was inert, and that must not be
   reversed until ESCO is real.
2. **Make concept resolution a named seam** — DONE 2026-08-28,
   `apps/web/lib/structuring/concept-resolution/`.

   Two seams, because the plan's one sentence hid two different questions:

   - `ConceptTermSource` — WHERE THE NEEDLES COME FROM. The recognizer's
     dictionary was assembled from three hardcoded imports, which is the line
     that made "add a language" and "write a file of curated matching code"
     the same act. It is now assembled from an ordered list of sources, and a
     source may be **data** (`ConceptLabelSet`: `slug → { exact, synonyms }`
     for any language code, plus its provenance). This is the step-3 landing
     shape: an ESCO label import writes these files and needs no TypeScript.
   - `ConceptResolver` — WHO ANSWERS. `resolveExpressionToConcepts()` is the
     one callable entry point. The deterministic lexicon resolver is first and
     default; a later resolver may only ADD concepts the earlier ones missed,
     never downgrade or overwrite a deterministic hit (doctrine I-7 — matching
     must work with no generative AI at all).

   **Coverage stopped being declarable.** `RECOGNITION_LANGUAGES` was a closed
   twelve-member tuple, so a language became "supported" the moment its code
   was typed into an array — the same file-counting mistake this document was
   written to stop, one layer down. `conceptLanguageCoverage()` now measures
   term counts per language from the sources themselves, and `covered` is true
   only when at least one real term exists.

   **Georgian is registered and reports zero.** `labels/index.ts` holds a `ka`
   entry with no labels and a provenance string that says so. That is the
   honest position: the ARCHITECTURAL exclusion is gone (a Georgian label could
   not previously be represented at all), the COVERAGE is untouched, and
   filling that object is the entire remaining work — no code changes with it.

   Proven by `apps/web/lib/guards/concept-resolution-seam.test.ts`, which
   deliberately proves two claims that pull against each other: **no loss**
   (the seam emits the identical term list, in identical order, and every
   shipped language fixture resolves identically to the direct recognizer,
   forbidden slugs included) and **the ceiling is gone** (a language with no
   pack, no fixtures and no code reaches the REAL recognizer through data
   alone — with the negative control that the same sentence resolves to
   nothing while that data is absent, without which the positive proves
   nothing).
3. **Add ESCO's own multilingual labels as a second resolver** behind that
   seam. ESCO publishes preferred/alternative labels in all 24 EU languages —
   which means languages 6–24 stop needing a hand-written pack and start
   needing a data import. This is the step that breaks the linear cost.
4. **Only then consider embeddings** (needs `pgvector` + a provider, i.e. the
   AI runtime gate) for the residue steps 1–3 cannot resolve. Not before: an
   embedding layer over a taxonomy with no canonical ids resolves to nothing.
5. **Georgian (`ka`) is not covered by step 3** — it is outside ESCO's EU
   language set and outside the current catalogs. It needs its own decision:
   a curated pack (the current cost model) or a translation layer into a
   resolved concept. Recording it here so it is not silently assumed to fall
   out of the EU work.

**What must NOT be done meanwhile:** adding more hand-written needle packs for
languages 13–26. That is the cost curve this plan exists to leave, and each
pack is also ~235 more chances to over- or under-claim a capability.

**Scope note:** any new recognition or extraction logic must be written behind
the step-2 seam even before that seam exists — i.e. never call a language pack
directly from a workflow. That keeps the eventual migration mechanical.

---

## 5. DELIVERY PRIORITY (§29 — do not block the pilot on obscure screens)

Critical journeys first, in this order: registration/login · onboarding ·
profile · Work Journal · Living CV · opportunities/search · employer need ·
matching · institution/student · interest/contact · important notifications.

Admin and back-office screens do **not** gate a language.

---

## 6. WHAT MUST NOT BE SAID

- Do not describe the product as supporting 11 languages — it **routes 5**.
- Do not describe transversal capability recognition as multilingual — it is
  **LT/EN/RU**, classified `deferred`, and a Finnish or Georgian student's
  journal reads as empty.
- Do not call a locale FULL because its JSON has no `[EN]` markers; parity of
  strings is not parity of understanding.

---

## 7. NEXT STEPS (ranked)

1. **Georgian (`ka`) does not exist anywhere** — catalog, routing, packs,
   recognition. It is an explicit owner requirement and is the largest single
   gap.
2. Prove one non-LT/EN/RU EU language end to end: natural-language input →
   journal or employer need → canonical concept → downstream workflow. Until
   that runs, multilingual readiness is unproven regardless of file counts.
3. Move concept identity off literal needle lists (§4) before adding languages
   6–26, or the cost per language stays linear and the over-claim risk
   compounds. **The seam for this is built (§4.1 step 2, done 2026-08-28); what
   is still missing is the LINK** — `skills.esco_uri` remains 0 of 161 and
   `professions.esco_uri` 0 of 49 (prod-verified 2026-08-30), even though the
   `esco_labels` corpus itself is already loaded (§4.1). Step 1 (curation, not
   engineering) is now the single thing standing between the architecture and
   languages 6–24.
4. Promote catalog-only locales (`lv et no`) to routed only after
   their *understanding* layers, not just their strings, reach core-journey.

---

## 8. LAUNCH LOCALE POLICY (FINAL COMPLETION Train J1, 2026-09-02)

**Launch locales = the five routed ones: `lt en ru nl de`.** No locale is added to `activeLocales` before it
meets the completeness model below; the other 21 required languages stay recorded as debt in §1/§3, not as
"almost done".

### 8.1 What FULL means, per surface class

| Surface class | FULL requires | Measured by |
|---|---|---|
| **Critical flows** — auth (login, signup, confirm, reset, consent), onboarding, account/connected apps, payments & entitlement copy, legal (privacy, terms, first-layer notices) | every key present with a human-reviewed translation (no `[EN]` markers, no machine placeholders); the e-mail templates of the flow; error/outcome vocabularies (`auth.errors.*`, `?error=` outcomes, `?plan=`/`?apps=` outcomes) | catalog parity (§2.1) + the flow guards that enumerate their keys (e.g. `oauth-trace-and-safe-diagnostics`, `connected-apps-surface`, `work-plan-primitive`) |
| **Daily surfaces** — home brief, journal, calendar, documents, network, company zone | every key present; `[EN]` allowed ONLY behind the i18n-debt ratchet (`lib/guards/i18n-debt.test.ts`) and never in a heading, button or outcome line | debt inventory (`pnpm -F web check:i18n-debt`) |
| **Understanding layers** — journal recognition, extraction, matching explanation, need structuring | at least core-journey (C in §3): recognition pack + transversal capabilities; FULL only when the pack passes the offline recognition train for that locale | §3 matrix + offline recognition train |
| **Public / SEO pages** | title, description, canonical + alternates, OG copy in the locale | `fixing-metadata` audit per locale |

A locale may be ROUTED only when its critical flows are FULL; it may be advertised as a product language only
when daily surfaces are FULL and understanding is at least C.

### 8.2 The language switch and persistence (what already holds, proven in code)

- The switch is always available in the shell (locale pill) and on the public site.
- Preference persists in the `NEXT_LOCALE` cookie and, once onboarded, in `profiles.locale`; the auth callback
  applies the account language on a device without an explicit choice (`lib/auth/locale-preference.ts`,
  pinned by `lib/auth/locale-preference.test.ts` + `callback-route.test.ts`); a not-yet-onboarded account
  never has its URL locale overridden.
- E-mail templates follow the recipient's locale (`recipientLocale` on invitations; auth mails follow the
  Supabase template language — owner gate G-1 pack).

### 8.3 Adding a locale (checklist, in this order)

1. catalog at 100 % parity for the critical-flow namespaces, human-reviewed;
2. `[EN]` debt for daily surfaces under the ratchet;
3. recognition pack + transversal capabilities (or an explicit "taxonomy-only" ruling as for `fi`);
4. add to `activeLocales`, `routing`, the sitemap alternates and the CI e2e locale smoke;
5. re-run the per-locale metadata audit and the auth e2e legs (`social-auth-matrix`, `auth-field-touch-floor`).

Georgian (`ka`) and the remaining EU languages start at step 1; nothing is machine-expanded before launch.
