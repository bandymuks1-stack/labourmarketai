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
  - deterministic checks void the whole reading (the matrix is shown alone) when a step cites a row that
    was not sent, carries a number its row does not hold, does not share its row's key content terms, or
    adds an obligation, deadline or sanction word its row does not use
    (`apps/web/lib/country-readiness/readiness-reading.ts`).
- Cloudflare Workers AI may receive the non-personal requirement rows this needs (country, scope, and per
  row key, level, risk, grade, source title and the displayed statement). Nothing about the person.

## What is not allowed

- No other AI use inherits this waiver or this data permission: not CV reading, not personal data, not
  legal decisions, not work-scope normalization, not any other agent or task. Each needs its own data
  scope and security assessment and its own owner decision.

## Production switch

The grant is off by default (`requiresEnvFlag: AI_COUNTRY_READING_ENABLED` in
`apps/web/lib/ai/runtime/data-egress.ts`; the server action also answers "AI off" while it is unset).
The owner sets `AI_COUNTRY_READING_ENABLED=true` on production only after the Cloudflare DPA / transfer
mechanism is confirmed (processor register v3, P11). Off again at once by unsetting it.
