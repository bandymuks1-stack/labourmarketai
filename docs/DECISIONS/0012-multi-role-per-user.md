# ADR 0012 — Multi-role per user

**Status:** Accepted · **Milestone:** M1 (schema 0003) · **Vision:** PROJECT_VISION.md §7

> **SUPERSEDED IN PART — owner decision 2026-12-05.** The original text below is kept unchanged as history. The provisions it no longer governs are listed in the status annotation at the end of this file.

## Context
Real people hold several work identities simultaneously: a worker also
orders services as a `customer`; a `company_manager` is also a `customer`
at home; an `agency` operator may need a `worker` profile for their own
side projects. The M0 schema's single `profiles.role` check forced an
artificial choice that would block adoption — especially for the
`customer` role, which is the most common "second role" people will add.

## Decision
- `profiles.role` is removed and replaced by `profiles.active_role` —
  which workspace the user is currently looking at.
- `profile_roles` is a many-to-many catalogue of every role the user
  holds, with a per-role `role_data jsonb` blob for onboarding answers
  (worker profession, company industry, agency regions, customer city …).
- The five values are `worker | company | agency | customer | admin`.
- The existing RLS helpers (`profile_role()`, `is_employer()`,
  `is_admin()`) keep gating on `profiles.active_role`, so adding a role
  does **not** grant table access until the user actually switches into
  it — standard RBAC semantics, minimal RLS rewrite.

## Consequences
- Multi-role UX (`RoleSwitcher`, "Add role" flow) becomes possible.
- A switch is a single `profiles.active_role` update; the page reloads
  into the new workspace.
- The `customer` role joins the enum (ADR 0007) without breaking earlier
  RLS policies.
- Cross-role notifications can render a "Switch to {role} to view" CTA
  that calls the same switch action.

---

## Status annotation (appended 2026-12-05, owner decision 2026-12-05; text above unchanged)

Registered in `docs/OWNER_TARGET_ARCHITECTURE_V1.md` §9 "SUPERSEDED IN PART".

| Provision in this ADR | Status | Replaced by | When |
|---|---|---|---|
| "Real people hold several work identities simultaneously" (roles as identities) | SUPERSEDED (vocabulary) | `OWNER_TARGET_ARCHITECTURE_V1.md` §1.4 and SEP-5 (IDENTITY ≠ ROLE): one person; roles are relationships and contexts, never identities; §1.14 P1–P2 | owner text 2026-09-07, reconciled 2026-09-14; restated 2026-12-05 |
| "The existing RLS helpers (`profile_role()`, `is_employer()`, `is_admin()`) keep gating on `profiles.active_role`" | SUPERSEDED | §1.4 / SEP-5: a display mode is not an access grant. Migration `20261006100200_employer_authority_not_self_asserted_v1` makes `is_employer()` require a held management relationship (applied state: `docs/APPLIED_LEDGER.md`). The helpers that still read `active_role` are open item OI-144 | 2026-09-14 (principle); 2026-10-06 (migration file) |
| `profiles.active_role` as "which workspace the user is currently looking at" | STILL VALID as a display mode only | §1.14 P2 | — |
| `profile_roles` many-to-many catalogue and the fixed technical role set | STILL VALID | `PLATFORM_DOCTRINE.md` §5.2 and the §10 boundary note | — |
