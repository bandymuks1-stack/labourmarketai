---
name: code-review
description: labourmarket.ai project code-review checklist. ALWAYS use before merging any PR, after completing any slice, when the user asks to review changes, or before asking the owner to approve a merge by PR number. Wraps Claude Code's built-in /code-review with the project-specific dimensions (doctrine compliance, honesty copy, RLS, i18n parity, guards) that a generic review misses.
---

# Code Review — labourmarket.ai

Run reviews in two layers. The generic layer catches bugs; the project layer
catches doctrine drift — both are required before merge because real users are
on the product and every merge is public.

## Layer 1 — generic correctness

Run Claude Code's built-in `/code-review` on the branch diff. Fix or
consciously dismiss every finding; do not merge with unexamined findings.

## Layer 2 — project dimensions

These are the failure classes generic review does not know about. Check each
against the diff:

1. **Doctrine compliance** — run the `doctrine-guard` skill checks if the
   change touches schema, data flow, or any new structure. A reviewed bug fix
   that introduces a parallel structure is a net loss.
2. **Honesty copy** — no "verified" unless truly verified, no green unless
   real, no demo/pilot framing (§18), no global person score (§19). Colours
   cannot lie. Check both EN and LT copy.
3. **RLS & visibility** — every new table has RLS enabled, default-closed
   (§4), explicit GRANT to `authenticated` (this project has NO default
   grants — a missing grant fails silently as an empty result, not an error).
4. **i18n parity** — new keys exist in all 10 locale files in the same PR
   (`[EN] <english>` placeholders are acceptable outside EN/LT). No hardcoded
   user-facing strings.
5. **Guards** — `pnpm -F web test` green; if the change fixes a recurring
   violation class, a new `lib/guards/*.test.ts` ships in the same PR.
6. **No interface noise (decision 0032)**: in every locale, the diff adds no primitive,
   redundant or self-evident UI text: no „Paskyros nereikia" / "No account needed" badges, no
   instructions for obvious actions, no repeated explanations, no demonstration captions, no new
   helper text without a real need. Function names are short and clear. Legal, consent, security
   and essential action-consequence texts stay. Added noise is a should-fix; noise that misleads
   (promises one thing and requires another) is a blocker.
6a. **Direct counterparty and responsibility chain (decision 0033)**: when a change touches a
   relationship between two or more parties, check what each party sees and who answers to whom.
   The chain must be kept for audit. No other participant's identity or commercial terms may leak
   to a party that does not need them, whether through the UI, an API, a notification, an e-mail,
   an export, or a chat or MCP answer. A leak is a blocker.
7. **Verification evidence** — for user-visible changes, the PR description
   states what was exercised in a real browser (webapp-testing pass,
   light + dark). "Typecheck passed" is not verification of visible behavior.

## Output

Report findings as: severity (blocker / should-fix / nit), file:line, what,
and why it matters. Blockers stop the merge; everything else is judgment.
