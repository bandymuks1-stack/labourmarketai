# 0035 — Country requirements reading: direct AI explanation without manager review (owner, 2026-12-04)

**Status:** binding, narrow. Pointer: owner chat 2026-12-04. Applies to the country requirements
plain-language reading only (FUNCTION_REGISTER row 10.11, agent `country_readiness`, task
`derive_workforce_requirements`).

## What is allowed

- Doctrine §7.2 (AI content shown to customers is reviewed by a manager first) is **waived for this
  reading only**. It may be shown directly, on request, because it is informational and:
  - it is labelled as AI-written and names the model;
  - every step cites a requirement row and links that row's official source;
  - the sourced requirement matrix is always shown first and stays the answer;
  - it runs in **strict mode** (below).

## Strict mode (owner condition: if reliability cannot be ensured, show the verified information without AI interpretation)

- **No free-form AI interpretation is shown.** The model's free-text summary and limitations are never
  displayed (they are not read at all). Only per-row steps are shown, under fixed, non-AI labels.
- **Each step must be a close restatement of exactly one cited row.** Deterministic checks
  (`apps/web/lib/country-readiness/readiness-reading.ts`, `stepMatchesRow` / `introducesNumbers`) require:
  - content overlap both ways: at least 70 % of the row's content stems appear in the step, and at least
    60 % of the step's content stems appear in the row;
  - identical polarity, order and modality markers: the negation (not / no / without / never …),
    temporal-order (before / after / prior / until / from …) and modality (must / may / can …) markers in
    the step equal those in the row, in all 12 UI languages, none added and none dropped (including a
    Lithuanian / Latvian fused "ne-" negation);
  - no obligation, deadline or sanction word the row does not use;
  - no number the row does not hold; only an "N) " list marker is ignored, never "N. " (an ordinal date
    such as German "1. Mai").
- **Any failure drops the whole reading**: the matrix is shown alone, with the honest "discarded" state.

### Verification limits (coordinator decision 2026-12-04: the switch stays OFF)

The strict-mode checks are lexical. They compare words, stems, markers and numbers; they cannot
establish that a step means what its row means. Independent review and a second agent showed steps that
pass every check and still change the meaning, for example:

- a negation moved from one clause to another ("must register before work, not after arrival" versus
  "must not register before work, after arrival");
- roles swapped: employer and employee (or worker and client) trade places with the same words;
- a number written as a word ("two weeks" for a row that says "14 days", or a new "three");
- a quantifier narrowed or widened: "all" becomes "only", "any" becomes "each";
- a connective changed: "and" becomes "or" (two conditions become one of them);
- one noun swapped for another noun the row also uses (the certificate for the permit).

These cannot be closed by adding more lexical rules; each new rule leaves the next paraphrase open. The
reading therefore stays **off** (`AI_COUNTRY_READING_ENABLED` unset; fail-closed) and the default
production walk requires the `ai_off` state. The validator is not extended further. The owner chooses
the path:

- **(A) Keep it off.** The sourced matrix with its official links stays the whole answer.
- **(B) Human-curated plain-language explanation per requirement row** — no AI. A person writes and
  reviews one short explanation per row, translated under the platform translation rules, shown beside
  the row. This is the reliable path: the meaning is checked by a person once, not guessed per request.
- **(C) A second, independent model verification step plus sampled human review** before enabling: a
  different model judges each step against its row, disagreement drops the reading, and a person reviews
  a sample of shown readings on a schedule. This reduces but does not remove the risk.

### Other known limits

- The checks are strict on purpose, so many readings will be dropped rather than shown; the matrix is
  complete without them.
- Markers are compared as concepts per language. A few marker words cannot be told apart from common
  words of another language after folding (for example da/no "før" folds to English "for" and is not
  listed); a dropped marker of that kind alone is not caught.
- Cloudflare Workers AI may receive the non-personal requirement rows this needs (country, scope, and per
  row key, level, risk, grade, source title and the displayed statement). Nothing about the person.
- The audit row (`ai_runs`) keeps run metadata and a bounded excerpt of the validated model response
  (doctrine §7.1), written before these checks, so it also holds readings that are then discarded. It
  is derived from the non-personal rows only, carries no profile id and is cleared after 90 days
  (processor register v3, P11).

## What is not allowed

- No other AI use inherits this waiver or this data permission: not CV reading, not personal data, not
  legal decisions, not work-scope normalization, not any other agent or task. Each needs its own data
  scope and security assessment and its own owner decision.

## Production switch

The grant is off by default (`requiresEnvFlag: AI_COUNTRY_READING_ENABLED` in
`apps/web/lib/ai/runtime/data-egress.ts`; the server action also answers "AI off" while it is unset).
The switch fails closed: only exactly `true` turns it on; any other value (`1`, `TRUE`, empty, a typo)
is off and never fails the boot (`failClosedFlag` in `apps/web/lib/env.ts`).
After activation, dispatch `prod-qa-walk.yml` with spec `requirements-countries` and
`expect_country_reading: true`: the C-5 walk then passes only with a cited reading.
The owner sets `AI_COUNTRY_READING_ENABLED=true` on production only after choosing a path under
"Verification limits" that permits it and after the Cloudflare DPA / transfer mechanism is confirmed
(processor register v3, P11). Off again at once by unsetting it. Until then the default C-5 walk fails if
a reading is shown.
