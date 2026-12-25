# Chat Visibility Audit — conversations / participants / messages

> **Status:** Complete. **Date:** 2026-06-12. **Author:** Claude Code (ChiefOperator).
> **Scope:** `conversations`, `conversation_participants`, `conversation_messages`
> — RLS, every API/server-action path, and the service-role surface.
> **Doctrine:** §4 (default-closed), §3 (append-only / evidence), §7.x.
> **Verdict:** Default-closed **holds for data**, but the audit found one
> **active correctness/DoS bug** (F0) and three **defense-in-depth gaps**
> (F1–F4). All are fixed in migration
> `20260612170000_conversation_participant_revocation.sql` (**RED tier** —
> draft PR + `needs-human-gate`; prod apply via Supabase MCP after DI review).

---

## 1. What was tested

Every claim below is backed by an **automated hostile negative test** in
`apps/web/tests/e2e/chat-visibility-rls.spec.ts` (runs serial against the
LOCAL Supabase stack via `pnpm e2e:local`; seeds throwaway identities with the
service key, then probes exclusively through anon-key user sessions). The
schema/code invariants that make those results hold are pinned in CI by the
static guard `apps/web/lib/guards/chat-visibility-rls.test.ts` (doctrine-guard
§7 — survives refactors without needing a database).

| # | Negative scenario (the promise) | Result after fix |
|---|---|---|
| 1 | A **same-org** employee who is NOT a participant sees nothing — conversation list, direct-ID probe, message fetch, participant probe — and cannot post. | ✅ Zero rows on all probes; INSERT rejected. |
| 2 | A user from **another org** sees nothing, including by guessing the conversation ID. | ✅ Zero rows. |
| 3 | The **object owner (customer / užsakovas)** sees a conversation ONLY while an explicit, un-revoked grant row exists, and loses access the instant `revoked_at` is set. | ✅ Both directions: invisible → granted → visible → revoked → invisible. |
| 4 | **anon** role: zero access to all three tables. | ✅ After fix: zero rows AND hard permission-denied (grants revoked); INSERT rejected. |
| 5 | **No service-role bypass** in any user-facing chat read/write. | ✅ Audited — see §4. Zero service-role in chat paths. |
| 6 | **Participant removal is a `revoked_at` UPDATE, never a DELETE** (history = evidence, §3/§4.3). | ✅ No DELETE policy/grant; a delete attempt removes nothing; revoked rows persist; self-un-revoke rejected. |

Sanity (non-vacuous): a real participant DOES see the conversation + messages
(test 0), so the negative results are meaningful, not blanket failures.

---

## 2. What was found

### F0 — RLS infinite recursion → `stack depth limit exceeded` (ACTIVE BUG)

`is_conversation_participant()` shipped (migration `0021`) as **`SECURITY
INVOKER`** and reads `conversation_participants`. But that table's own SELECT
policy *calls `is_conversation_participant()`*. So a plain authenticated
`SELECT` on `conversations` recurses: policy → function → table read → policy →
… until Postgres aborts with **SQLSTATE 54001 `stack depth limit exceeded`**.

Reproduced on the current schema before any fix:

```
prosecdef = f   (SECURITY INVOKER)
conversations SELECT (as authenticated): stack depth limit exceeded (54001)
```

**Impact:** the chat read path is broken / trivially DoS-able for any
authenticated user. It has gone unnoticed only because the prod chat tables are
still empty. **Fix:** `is_conversation_participant()` → **`SECURITY DEFINER`**
with `set search_path = public` (the canonical Supabase pattern) so its internal
read bypasses RLS and cannot re-enter the policy. The body is a fixed existence
check bound to `auth.uid()`, so DEFINER cannot be steered to read another user's
membership.

### F1 — Grants were flags, not records (no `revoked_at`)

`conversation_participants` had no `revoked_at`/`revoked_by`. Doctrine §4.3
("grants are records, not flags; revocation = setting `revoked_at`") was
literally unimplementable, and the object-owner scenario (test 3) could not be
satisfied. **Fix:** add `revoked_at timestamptz` + `revoked_by uuid`; the
participant-check helper now requires `revoked_at IS NULL`, so the cut-off
propagates atomically to every policy that calls it.

### F2 — No revocation path at all

There was no DELETE policy (correct — append-only) but also **no way to
withdraw access**. **Fix:** `revoke_conversation_participant(conversation_id,
profile_id)` — `SECURITY DEFINER`, **creator-or-admin only**, performs an
**UPDATE** that sets `revoked_at`/`revoked_by` (never a DELETE), and writes an
`audit_logs` row (`action='conversation_participant_revoked'`, §3.4). The
creator's own grant is not revocable through this path.

### F3 — Over-broad own-row UPDATE

`0021` granted `UPDATE` on the whole `conversation_participants` row to
`authenticated`; the own-row UPDATE policy was only ever meant for
`last_read_at`. Once `revoked_at` exists, a revoked user could `UPDATE` their
own row to clear it (self-un-revocation). **Fix:** column-level grant —
`REVOKE UPDATE … ; GRANT UPDATE (last_read_at) …`. Test 5 confirms a revoked
user's `revoked_at = null` UPDATE is rejected.

### F4 — `anon` (and `authenticated`) held the broad default grant

Observed on the table:

```
anon          : SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
authenticated : SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
```

Only RLS (keyed on `auth.uid()`, which is null for anon) stood between `anon`
and the data — the classic "RLS is on, so we're safe" trap. RLS did hold the
data closed (anon saw zero rows), but the privilege surface was wide and
`authenticated` held DELETE/UPDATE(all-cols) that no policy should satisfy.
**Fix (defense-in-depth + append-only §3.1 at the grant layer):**

- `anon` / `public`: **zero** privileges on all three tables.
- `authenticated`: exactly `SELECT, INSERT` on conversations + messages
  (append-only — no UPDATE, no DELETE) and `SELECT, INSERT, UPDATE(last_read_at)`
  on participants.

After the fix, `anon` SELECT returns a hard permission error (not just empty),
and `authenticated` shows only `INSERT, SELECT` on `conversations`.

---

## 3. What was fixed (and how it ships)

| Finding | Fix | Layer |
|---|---|---|
| F0 recursion | `is_conversation_participant()` → `SECURITY DEFINER` + pinned `search_path` | function |
| F1 no revocation field | `revoked_at` + `revoked_by` columns; helper filters `revoked_at IS NULL` | schema + function |
| F2 no revoke path | `revoke_conversation_participant()` RPC (SECURITY DEFINER, creator/admin, UPDATE, audit-logged) | RPC |
| F3 broad own-row UPDATE | `GRANT UPDATE (last_read_at)` only | grant |
| F4 broad anon/auth grants | revoke all from anon/public; authenticated → SELECT/INSERT (+ last_read_at) | grant |

All in `supabase/migrations/20260612170000_conversation_participant_revocation.sql`.

**Tier: RED.** It changes RLS-relevant semantics (the participant-check
function + the grant surface). Per the Auto-merge Safety Envelope it ships as a
**draft PR** with the **`needs-human-gate`** label and the exact SQL in the
description. **Prod apply is manual, via Supabase MCP `apply_migration` after DI
approval — never `db push`.** The migration is additive + reversible (explicit
ROLLBACK block); note that rolling back F0 reintroduces the recursion bug, and
dropping the revocation columns discards revocation history (which is evidence,
§3/§4.3).

The app code already uses the user-session client everywhere and the documented
write surface (SELECT/INSERT on all three, UPDATE(last_read_at) on participants,
plus the new SECURITY DEFINER RPC), so **no application code change is required**
for the grant narrowing — verified against `lib/communication/actions.ts`,
`direct-conversation.ts`, and the two communication pages.

---

## 4. Service-role surface (brief item 5) — full inventory

The service-role client (`lib/supabase/admin.ts`, `createAdminClient()`,
`server-only`) **BYPASSES RLS**. Every usage in the repo:

| File | Kind | Touches chat tables? | Verdict |
|---|---|---|---|
| `lib/supabase/admin.ts` | helper definition | — | the only factory; `server-only` |
| `app/api/leads/route.ts` | **runtime** | **No** — writes `leads` only (anon funnel, §17.2) | ✅ legitimate; RLS-less by design for anonymous capture |
| `lib/billing/subscription-store.ts` | **runtime** | **No** — billing tables only (Stripe TEST webhook; no user session exists) | ✅ legitimate; billing tables carry no authenticated write policy by design |
| `lib/billing/billing-notices.ts` | **runtime** | **No** — reads `billing_subscriptions` (organization of a provider customer), `company_memberships` (active owners) and `profiles` (e-mail + locale) from the signed Stripe webhook, which has no user session (OI-190 billing notices) | ✅ legitimate; its only write is the per-event notice claim on that event's own `payment_webhook_events` payload (review of #4056 N4: one e-mail per event id + template, a redelivery sends nothing); the e-mail goes through the existing guarded transactional sender (send ledger + caps); no chat table |
| `lib/billing/customer-store.ts` | **runtime** | **No** — `billing_customers` only (Stripe TEST multi-subject v2: per-billing-subject customer mapping; webhook/checkout write side has no user session) | ✅ legitimate; same billing-table design — no authenticated write policy, service-role is the only write path; no chat table, nothing outbound |
| `lib/billing/person-ai-allowance.ts` | **runtime** (off: `BILLING_PERSON_ENABLED`) | **No** — READ-ONLY chargeback-hold read for the session person's OWN add-ons, through `dispute-state.ts` | ✅ legitimate; the same read `effective-entitlements.ts` makes; the billing dispute state has no authenticated read; returns grants only, writes nothing; no chat table, nothing outbound |
| `lib/person-addons/cv-translation.ts` | **runtime** (off: `BILLING_PERSON_ENABLED`) | **No** — READ-ONLY chargeback-hold read for the session person's OWN add-ons, through `dispute-state.ts` | ✅ legitimate; the same read `effective-entitlements.ts` makes; the billing dispute state has no authenticated read; returns grants only, writes nothing; no chat table, nothing outbound |
| `lib/billing/portal-customer.ts` | **runtime** | **No** — READ-ONLY over `billing_subscriptions` (which Stripe customer the portal may open: the organization's own, for a `manage-billing` member only, every subscription on it checked) | ✅ legitimate; the table's SELECT policy is payer-keyed, so a co-manager's right to their organization's subscription is proven by the app's membership check instead; writes nothing; no chat table, nothing outbound |
| `lib/billing/tax-evidence-store.ts` | **runtime** | **No** — `billing_tax_evidence` only (Stripe Tax evidence, owner order 2026-10-23: written by the signed webhook, which has no user session; the superadmin review list + "mark reviewed" re-check `isSuperadmin()` inside the module) | ✅ legitimate; same billing-table design — owner/admin SELECT only, no authenticated write policy, service role is the only write path; never edits an amount; no chat table, nothing outbound |
| `lib/billing/sale-record-store.ts` | **runtime** | **No** — `billing_sale_records` only (one append-only VAT sale record per paid invoice / paid one-time session, owner decision 2026-12-09 SELLER_AND_VAT: written by the signed webhook, which has no user session; also reads the same table for the OSS running total) | ✅ legitimate; same billing-table design — admin SELECT only, no authenticated write policy, service role SELECT + INSERT only (no UPDATE/DELETE); no chat table, nothing outbound |
| `lib/billing/paid-terms-store.ts` | **runtime** | **No** — `billing_paid_terms_acceptances` only (Paid Services Terms acceptance + subject type, buyer type and business-buyer confirmation, OI-188 / OI-193 2026-12-09: written by the checkout route before the Stripe session exists) | ✅ legitimate; same billing-table design — organization billing managers (owner/admin, `org_owner_admin_v1`, review of #4056 N1)/admin SELECT only, no authenticated write policy, insert-only service role; no chat table, nothing outbound |
| `lib/admin/billing-actions.ts` | **runtime** | **No** — billing tables (admin manual pilot override and the invoice plan of an organization, `isSuperadmin`-gated) and the id and name of organizations to choose from | ✅ legitimate; same billing-table design |
| `lib/billing/checkout-operations-store.ts` | **runtime** | **No** — `billing_checkout_operations` only (billing safety v1: the server-side checkout-operation identity the Stripe idempotency key derives from; written by the checkout route and the webhook, neither of which has a user-session write path) | ✅ legitimate; same billing-table design — admin SELECT only, no authenticated write policy, service role is the only write path; no chat table, nothing outbound |
| `lib/billing/reconcile.ts` | **runtime** | **No** — READ-ONLY over `billing_subscriptions` / `billing_customers` / `payment_webhook_events` / `billing_checkout_operations` (billing safety v1 reconciliation report, `isSuperadmin`-gated) | ✅ legitimate; the last three are admin-SELECT via `public.is_admin()` (active_role only) while the app admin signal is dual, so the service role is the only read path that agrees with the app gate; writes nothing (`writesPerformed: 0`), never charges; no chat table, nothing outbound |
| `lib/billing/effective-entitlements.ts` | **runtime** | **No** — READ-ONLY `billing_subscriptions` for an ORGANIZATION billing subject only (payments production calm v1, 2026-09-22) | ✅ legitimate; the table's only SELECT policy is `owner_id = auth.uid() or is_admin()`, so through the user client an organization's plan was visible ONLY to the profile that paid — a co-manager with `manage-billing` in the same workspace resolved as free. The read is scoped by the SERVER-resolved subject (`resolveBillingSubject` → `resolveEmployerCompanyContext`, the caller's own active `company_memberships` row through the RLS-scoped session — the same subject the checkout route binds a session to), filtered by adapter mode, projects plan_key / status / provider_subscription_id / updated_at only (no payer identity, no customer id), writes nothing (P7 guard), falls back to the user client when no service key is configured; personal subjects keep the user-scoped read. No RLS change; no chat table; nothing outbound |
| `lib/billing/plan-caps-gate.ts` | **runtime** | **No** — head-only COUNT of `company_memberships` (status `active`) for ONE organization, only on an invitation ACCEPT (FN-7.15 plan caps, 2026-12-09) | ✅ legitimate; the invitee is not yet a member, so the member-list RLS correctly hides the organization's rows from them and the seat count could not be read. The organization id is the one the caller's OWN invitation names (`membership_my_invitations_v*`, rows addressed to the caller only); the query returns a number, never a row, name or email; writes nothing; falls back to the user client when no service key is configured (and then fails closed under enforcement). No RLS change; no chat table; nothing outbound |
| `lib/billing/dispute-state.ts` | **runtime** | **No** — READ-ONLY `billing_subscriptions` (provider ids of ONE organization) and the dispute records in `payment_webhook_events`, for the change-plan refusal under a dispute hold (review of #4056 N3) | ✅ legitimate; the organization is the server-resolved billing subject; writes nothing; a failed read means no hold. No RLS change; no chat table; nothing outbound |
| `lib/billing/existing-organization.ts` | **runtime** | **No** — READ-ONLY `organizations.created_at` of ONE organization, for the FREE open-need limit (2026-12-10) | ✅ legitimate; the organization is the one the caller's employer gate proved; a governance member without an engagement row cannot see the row under RLS, and "cannot see" must not become "exempt"; returns existing / new / unknown; writes nothing; no chat table; nothing outbound |
| `lib/billing/portal-customer.ts` | **runtime** | **No** — READ-ONLY `billing_subscriptions` (provider ids, status, owner and organization of one customer), for the billing portal (2026-12-10) | ✅ legitimate; the table's RLS shows a row only to the payer, so another billing manager could not reach their organization's subscription. The organization is the server-resolved billing subject, and every subscription on the customer is re-checked against the caller's `manage-billing` authority; an unreadable answer refuses; writes nothing; no chat table; nothing outbound |
| `lib/admin/company-need-intakes.ts` | **runtime** | **No** — reads/updates `company_need_public_intakes` only (Public Intake Owner Queue v1, `isSuperadmin`-gated) | ✅ legitimate; the table has no anon/authenticated RLS policy by design (PR #678: write-only via anon RPC, read-only via service role); status update only, writes nothing outbound |
| `lib/sales/lead-intake.ts` | **runtime** | **No** — READ-ONLY `waitlist` SELECT (§8.14 intake panel, `isSuperadmin`-gated) | ✅ legitimate; `waitlist` has no authenticated read policy by design (0005: anon INSERT only, reads service-role only); writes nothing |
| `lib/eurostat-import/eurostat-refresh.ts` | **runtime** (VPS cron `eurostat-import` only) | **No** — inserts official EU aggregates into `market_intelligence_observations` and sets `valid_to` on the ones they supersede; no other table | ✅ legitimate; the scheduler has no user session and the table is service-role-write by design. No person's data exists in it; inputs are fixed in code, no caller input. No chat table |
| `lib/forecast/forecast-store.ts` | **runtime** (VPS cron `forecast-recompute` only) | **No** — calls ONLY the three service-role-granted SECURITY DEFINER doors of the forecast migration (`forecast_due_candidates_v1`, `forecast_project_facts_v1`, `forecast_record_v1`); no table read or written directly | ✅ legitimate; the scheduler has no user session. The facts door returns opaque keys, statuses, dates and numeric metric rows only (no names, no entry text); writes go only to the forecast tables (derived readings, SEP-1). No chat table, nothing outbound |
| `lib/env.ts` | env plumbing (`requireSupabaseServiceEnv`) | No | ✅ |
| `scripts/admin-promote.ts` | CLI (interactive) | No (`profiles`) | ✅ operator tool |
| `scripts/admin-grant-superadmin.ts` | CLI (dry-run + double flag) | No (`profiles`/`profile_roles`) | ✅ operator tool |
| `scripts/generate-pilot-owner-brief.ts` | CLI report | No | ✅ |
| `scripts/e2e-*.ts`, `tests/e2e/*` | test harness (local only) | seeds only | ✅ never prod |

**The audited runtime `createAdminClient()` callers are exactly the five
rows above — `app/api/leads/route.ts` (writes `leads` only), the two
billing paths (billing tables only), the superadmin-gated read-only
`waitlist` intake read, and the superadmin-gated
`company_need_public_intakes` owner queue — never a conversation table.** No
user-facing chat READ uses the service role, and — with ONE exception recorded
below — no chat WRITE does either. This inventory is pinned
in CI: `chat-visibility-rls.test.ts` fails if a new runtime `createAdminClient()`
caller appears or if any chat path imports the admin client, forcing this doc to
be updated and the new bypass justified.

**Counterpart lookup for the brigade-offer negotiation thread (2026-10-11).**
`lib/company/team-offer-conversation.ts` makes one READ-ONLY service-role
lookup of three columns — the counterpart's profile id
(`customer_requests.profile_id` for the supplier side,
`team_demand_offers.offered_by` for the receiver side) and the offering team's
name — and only AFTER the caller's side was proven by their own authorized
read (the offer row under `team_demand_offers_select_v1`, or the
receiver-gated `list_team_offers_for_request_v1`). It touches no chat table;
the ids never reach the client and only become the other participant of a
thread opened through `getOrCreateDirectConversation` with the
`allowed_team_demand_offer` grant. Forward-fix: migration `20261011200000`
(RED, owner-gated) can expose the counterpart via a party-gated RPC and retire
this read.

**The one exception (2026-10-06, authority closure F-1 — OWNER REVIEW
REQUESTED).** `lib/communication/communication-core.ts` performs exactly one
service-role write: inserting the OTHER participant(s) into a conversation the
caller has just created under their own RLS, after a `ContactAuthority`
(`lib/communication/contact-authority.ts`) proves the §8.1 contact gate held.
Why it exists: migration `20261006100100_conversation_participants_server_
authority_v1` makes the database refuse any end-user session that inserts
ANOTHER profile into a conversation — before it, `conversation_participants_
insert` let a conversation's creator add any profile uuid, so any signed-in
account (directly through PostgREST, or through the exported `createConversation`
server action) could open a thread to anyone and bypass the contact-consent
gate, which existed only in TypeScript callers. The §8.1 permission is a
server-side evaluation over many relationship facts and is deliberately not
re-implemented in SQL (no parallel authorization system), so the only writer
that can add another person is the server, after the gate.
Constraints (pinned in `authority-closure-first-package.test.ts`): exactly one
`createAdminClient()` call in the core, placed after the authority check, writing
only `conversation_participants`; nothing is read with the service role
(participants are still read under the sender's session, pinned by
`notification-message-journal-events.test.ts`); the browser-callable
`actions.ts` neither imports the authority nor the admin client; the authority
is an identity-checked WeakSet token a client payload cannot reproduce. The
alternative that keeps this section's original claim intact — a SECURITY DEFINER
RPC callable only by `service_role` — is the same service-role write behind one
more hop, so it was not chosen.

---

## 5. Prod migration required?

**Yes — one RED migration**, applied manually after review:

- `20260612170000_conversation_participant_revocation.sql` — via Supabase MCP
  `apply_migration` after DI approves the draft PR. (Verified to apply cleanly
  on the local stack; all 7 hostile tests pass against the result.)

Also queued from the RU-locale PR (separate, GREEN): the additive
`original_language` CHECK widening (`20260612130000`) — independent of this
audit.

---

## 6. Permanent CI protection (doctrine-guard §7)

- `apps/web/tests/e2e/chat-visibility-rls.spec.ts` — the 7 hostile negative
  tests; the behavioural proof (local stack).
- `apps/web/lib/guards/chat-visibility-rls.test.ts` — 19 static assertions that
  pin F0–F4 fixes, append-only, the no-service-role-bypass inventory, and the
  existence/serial-wiring of the e2e. Runs in plain CI (`pnpm -F web test`),
  with no database, so the negative-visibility guarantees survive every future
  refactor.

---

## 7. Service-role caller inventory — additions after the audit

- **2026-07-11 — `lib/admin/launch-readiness.ts`** (launch repair Scope E,
  operator launch-readiness view). READ-ONLY aggregate head-counts over
  `workers`, `profiles`, `companies`, `company_need_public_intakes`,
  `customer_requests`, `organizations`. The intake table deliberately has no
  anon/authenticated read policy (PR #678), so the service role is the only
  read path. Every entry point re-checks `isSuperadmin()` first; the module
  touches no chat table, writes nothing, and sends nothing outbound. Pinned in
  the `chat-visibility-rls.test.ts` caller inventory.

- **2026-07-13 — `lib/company/claim-public-intake.ts`** (canonical-journey P3
  claim bridge). Reads `company_need_public_intakes` rows ONLY where the
  caller's AUTHENTICATED email (`auth.users.email`) equals the intake's
  `contact_email`, re-checked on the specific claimed row; updates ONLY that
  row's `status` to `converted` AFTER the owner-scoped `save_demand_draft`
  RPC (caller session, RLS) created the draft. The intake table has no
  anon/authenticated policy by design, so service role is the only read
  path; the caller sees only data they themselves typed into the public
  form. No chat table, nothing outbound.

- **2026-07-13 — `lib/opportunities/contact-employer.ts`** (canonical-journey
  P1 worker→employer conversation open). REMOVED FROM THIS LIST 2026-07-23:
  the service-role read of `customer_requests` / `companies` never worked in
  production — service_role table grants are a deliberate allowlist (billing /
  esco / lmc / intel) that excludes those tables, so the read died 42501 and
  "Parašyti darbdaviui" failed for every worker (worker-application E2E first
  break). The owner resolution now lives in the gated SECURITY DEFINER RPC
  `contact_demand_owner_v1` (owner-gated migration `20260723053000`, ships
  UNAPPLIED; the action feature-detects the missing RPC → honest
  `needs_migration`). The action no longer imports the admin client at all;
  the conversation still opens through the gated 0021 backend
  (`getOrCreateDirectConversation`, rate caps + §8.1
  `allowed_demand_interest` grant) under the CALLER's session.

- **2026-07-14 — `lib/ai/runtime/audit-store.ts`** (AI Router v1 append-only
  run audit). Best-effort INSERT of one `ai_runs` row per LIVE internal AI
  run plus a head-only COUNT for the daily-run budget guard. `ai_runs` by
  design carries NO anon/authenticated write path (admin-only SELECT,
  append-only — UPDATE/DELETE revoked for every role; gated draft
  `20260714150000_ai_runs_audit_v1.sql`), so the service role is the only
  write path — the same pattern as the billing-webhook writes. The row
  carries routing facts, field NAMES (`data_categories_sent`) and a bounded
  excerpt of the schema-VALIDATED output — never input content, never a
  chat table, nothing outbound. Failures are logged and swallowed; the run
  outcome is unaffected. Pinned in the `chat-visibility-rls.test.ts` caller
  inventory.

- **2026-08-05 — `lib/usage/usage-cost-store.ts`** (W14 Pilot Analytics
  slice v1: first writer of the canonical `usage_cost_events` ledger).
  Best-effort INSERT of one `event_type='usage'` row per LIVE internal AI
  run, written from `lib/ai/run-agent-server.ts` alongside the `ai_runs`
  audit row. `usage_cost_events` by design carries NO anon/authenticated
  write path (admin-only SELECT; INSERT granted to `service_role` only;
  UPDATE/DELETE/TRUNCATE revoked AND trigger-blocked — applied production
  migration `20260728114353_usage_cost_events_v1_clean_start.sql`), so the
  service role is the only write path — the same pattern as the
  billing-webhook writes. The row carries usage facts only (provider, model
  id, token counts, EUR-cent cost figures with a pinned `pricingVersion`) —
  never prompts, never model output, never a chat table, nothing outbound.
  Failures are logged and swallowed; the run outcome is unaffected. Pinned
  in the `chat-visibility-rls.test.ts` caller inventory.

- **2026-08-09 — `app/[locale]/dashboard/admin/vacancy-sources/page.tsx` +
  `lib/vacancy-runner/vacancy-admin-actions.ts`** (real-supply train: the
  vacancy-source operator console). Superadmin-gated twice — the admin layout
  plus per-page `requireSuperadmin` for the page, and an explicit
  `isSuperadmin()` FIRST in every server action (an action is an HTTP
  endpoint regardless of which page renders it). Service role is genuinely
  required rather than convenient: `vacancy_import_cursors` is RLS-enabled
  with ZERO policies (operator-only by construction — applied production
  migration `20260809160000_public_vacancy_persistence_v1`, prod ledger
  `20260809175828`), so no user-session client can read checkpoint health or
  record a run outcome. Writes touch ONLY `public_vacancies` and
  `vacancy_import_cursors` — pinned by `vacancy-source-boundary.test.ts`
  section (j), which forbids the store layer from naming any other table.
  A persist run past a closed governance row or env kill switch is refused by
  the runner itself regardless of the admin's wishes. No chat table is read
  or written; nothing is sent outbound. Pinned in the
  `chat-visibility-rls.test.ts` caller inventory.

- **2026-09-01 — `lib/lmc/compensation.ts`** (commercial safe-prep v1: typed
  caller for the production-applied `lmc_compensate_spend_v1` RPC). Service
  role is genuinely required rather than convenient: the human-gated applied
  migration `20260828090000_lmc_spend_compensation_v1.sql` (prod ledger
  `20260828155923`) grants EXECUTE on the RPC to `service_role` ONLY —
  revoked from `public` and `anon`, never granted to `authenticated` — a
  deliberate posture for a credit-creating SECURITY DEFINER function. The
  wrapper is `server-only`, REQUIRES an explicit `actorProfileId`, and the
  RPC itself re-checks that the actor owns the affected account or is an
  admin (`lmc_actor_not_authorized` otherwise), enforces idempotency by key
  and refuses over-compensation — the service key opens the front door,
  never the authority check. The module calls exactly one RPC and touches no
  table directly, no chat table, nothing outbound. It has NO product call
  site yet (the product never calls `lmc_spend_v1`); it is the prepared seam
  so the first spend caller can pair its failure path with compensation.
  Pinned in the `chat-visibility-rls.test.ts` caller inventory.

- **2026-10-21 — `lib/lmc/wallet.ts`** (LMC Commercial Train Wagon 2 wallet
  server layer; owner order 2026-10-21 "build and test the purchase, spend and
  ledger flows behind the flags, and leave them OFF until the owner
  approves"). Typed callers for `lmc_record_purchase_v1` and `lmc_spend_v1`,
  plus `spendLmcForAction`, which pairs a spend with the existing
  `compensateSpend` seam. Service role is genuinely required rather than
  convenient: applied migration
  `20261006100300_lmc_ledger_server_only_execute_v1.sql` revokes EXECUTE on
  both RPCs from `public`, `anon` and `authenticated` and grants it to
  `service_role` ONLY. Every entry point returns `disabled` on its
  literal-`false` TS kill-switch before the client is constructed (pinned by
  `lib/guards/lmc-wallet-flags-off.test.ts`); behind it the RPCs re-check
  `lmc_settings` (fail-closed) and `lmc_spend_v1` re-checks that the actor
  owns the debited account or is an admin. The module calls exactly two RPCs
  directly, touches no table directly, no chat table, nothing outbound, and
  has no product call site (Stripe top-up is Wagon 4, UI is Wagon 7).
  Pinned in the `chat-visibility-rls.test.ts` caller inventory.

- **2026-09-22 — `lib/vacancy-store/vacancy-translation-read.ts`** (reader-locale
  rendering of PUBLIC job advertisements, owner P0 2026-09-22 §9). Touches ONE
  table, `public_vacancies`, and within it only the `translations` column added
  by migration `20260922150000`. Service role is genuinely required rather than
  convenient: `20260809160000_public_vacancy_persistence_v1` grants
  `authenticated` SELECT on that table and nothing else BY DESIGN ("there is
  deliberately no INSERT, UPDATE or DELETE policy — ingestion runs as a trusted
  server job"), so a rendering cannot be stored beside the original under the
  reader's own client. The reads that DECIDE anything still run under the
  caller's RLS: the board and `/jobs/[id]` fetch the vacancy rows themselves
  through the signed-in client, and this module is handed those rows.

  What it writes is DERIVED and regenerable: per-locale
  `{status,title,description,sourceLanguage,sourceHash,provider,model,generatedAt}`
  entries keyed by target locale. The publisher's own columns (`title_raw`,
  `description_raw`, `source_language`) are never written. An entry is valid
  only while its `sourceHash` equals the row's `content_hash`, so a re-imported
  revision invalidates the rendering instead of outliving it.

  It reads nothing about a person and stores nothing about one: the only
  identity it takes is a viewer id, used solely as the key of an in-process
  rate limit. Anonymous readers never reach the writer at all (the crawlable
  `/jobs/[id]` page resolves renderings only for a signed-in member), so a
  crawler cannot cause a vendor call or a write. Outbound traffic goes through
  the audited AI runtime as task `translate_vacancy` (classified PUBLIC — see
  `lib/ai/runtime/data-sensitivity.ts` and `ai-data-egress.test.ts`), which
  admits only the advertisement's title, description and the two locale codes.
  Touches no chat table. Pinned in the `chat-visibility-rls.test.ts` caller
  inventory.

- **2026-09-04 — `lib/supply-bridge/feed-source.ts`** (first-party supply feed
  reader, Agentai OS `FIRST_PARTY_SUPPLY_FEED` contract). Calls exactly one
  RPC, `first_party_supply_feed_v1()`, and reads or writes no table directly.
  Service role is genuinely required rather than convenient: the human-gated
  migration `20260904120000_first_party_supply_representation_v1` grants
  EXECUTE on that function to `service_role` ONLY — revoked from `public`,
  `anon` AND `authenticated` — because it answers with every AUTHORISED person
  at once, which is right for the emitter and wrong for any signed-in account.
  Proven in the production rollback harness: the same call as `authenticated`
  fails SQLSTATE 42501.

  The authority filter lives INSIDE the SQL function (a current granted
  `partner_supply_representation` consent at the current text version, a
  declaration that is not withdrawn, and a validity window that has not run
  out), so the service key opens the front door and never the authority check,
  and a second caller cannot obtain a laxer answer than the first. The
  projection it returns carries no name, email, phone, address, document or
  journal content — there is no such column in the function's select list, and
  the emitter drops any row that grew one.

  Touches no chat table. Sends nothing outbound: the artefact is written to
  `runtime/labourmarket-supply/first-party-supply-feed.jsonl` (gitignored) or
  served from the bearer-authenticated pull route
  `/api/internal/supply-feed/first-party-v1`, which refuses 401 while
  `SUPPLY_FEED_BEARER_TOKEN` is unset. Pinned in the
  `chat-visibility-rls.test.ts` caller inventory. Full design and acceptance
  evidence: `docs/handoffs/FIRST_PARTY_SUPPLY_BRIDGE_V1.md`.

- `app/api/internal/commercial-requests/v1/route.ts` (2026-11-07) — the Agentai OS
  pull of commercial requests. Behind its own `COMMERCIAL_REQUESTS_FEED_TOKEN`
  machine secret (401 while unset). Service role is needed because no signed-in
  user's RLS view holds these rows (RLS on, no policies), and it reads with the
  `select` grant from `20260713190000`. Names, e-mail, company and description are
  read only to recognise a test row; the body holds id, door, creation time, status,
  admin link and that flag (`lib/staffing/commercial-requests-feed.ts`). Touches no
  chat table and sends nothing.

- `app/api/internal/capability-readback/v1/route.ts` (2026-10-22) — the
  Agentai OS capability readback. Behind the same `SUPPLY_FEED_BEARER_TOKEN`
  machine secret (503 while unset, 401 on a wrong token). Service role is
  needed because the answer is whole-table aggregate COUNTS, which no single
  user's RLS view can give; all from `agentai_capability_readback_counts_v1()`
  (SECURITY DEFINER like `ops_product_metrics_v1`, EXECUTE for service_role
  only — the service role is not granted SELECT on most counted tables). The body is a fixed list of non-negative integers
  (`lib/api/capability-readback.ts`); no row, name, id or address. Touches no
  chat table and sends nothing.

- **2026-10-06 — `lib/invitations/signup-bridge.ts`** (frictionless addressed
  invite, PR #2167). Calls ONE service_role-only SECURITY DEFINER read,
  `get_invitation_signup_context_v1` (migration `20261006100500`, RED, not
  applied), through the admin client to prefill the invited address on the
  signup page - the same pattern and ACL as `public-preview.ts`. It reads no
  table directly, writes nothing, touches no chat table, answers only for a
  still-usable addressed invitation, and grants nothing: acceptance still needs
  the session e-mail to equal the invited address (`20261003151100`).

- **2026-11-13 — `lib/invitations/delivery-attempts.ts` and
  `lib/invitations/delivery-retry-run.ts`** (invitation delivery reliability, owner
  P0). The first records WHY a send failed through one service_role-only function,
  `record_invitation_delivery_attempt_v1` (reason code, class, next retry — never an
  address, never `delivery_status`). The second is the CRON_SECRET-only scheduled retry of
  TEMPORARY failures of already-authorised partner referral sends; it calls only
  service_role-only functions from migration `20261113190000` (RED, unapplied at the time
  of writing) plus the existing `reissue_external_referral_v1` /
  `mark_external_referral_delivery_v1`. Neither reads or writes a table directly or
  touches a chat table. Pinned in the `chat-visibility-rls.test.ts` caller inventory.

- **2026-09-17 — `lib/invitations/external-referral-receive.ts` and
  `lib/invitations/public-preview.ts`** (universal invitation / referral
  network v1). Both call service_role-ONLY SECURITY DEFINER functions from
  migration `20260917120000` (RED, unapplied at the time of writing) and
  neither reads or writes a table directly — `service_role` holds no table
  grant on `invitations` in production, so the key opens only the two doors.
  The receiver runs behind a per-source machine secret
  (`lib/api/external-referral-auth.ts`) and the strict envelope contract; the
  SQL re-checks consent and idempotency and never looks up a person. The
  preview serves the logged-out `/invite/[token]` landing a fixed minimal
  object with no addressee, message, need, declared context or id, and the
  module re-applies that allowlist. Pinned in the `chat-visibility-rls.test.ts`
  caller inventory. Contract: `docs/integrations/EXTERNAL_WORKER_REFERRAL_V1.md`.

- **2026-09-17 — `lib/commercial/handoff-dispatch.ts`** (worker → real vacancy
  → interest → Nonstop commercial handoff v1). A cron sweep with no user
  session that calls exactly one service_role-ONLY SECURITY DEFINER function
  from migration `20260917160000` (RED, unapplied at the time of writing),
  `list_queued_commercial_handoffs_v1`, which projects an allow-listed set of
  the worker's DECLARED context from the canonical tables at read time — no
  note, journal, CV, document or contact column — and updates
  `commercial_handoffs.status` (service_role holds SELECT, UPDATE and never
  INSERT there; the only insert path is the caller-owned SECDEF
  `create_commercial_handoff_v1`). The key opens nothing else: service_role
  has no table grant on `worker_skills`, `worker_professions`,
  `worker_languages` or `profiles`. Its single outbound target is the
  owner-configured partner door (`NONSTOP_HANDOFF_ENDPOINT` +
  `NONSTOP_HANDOFF_TOKEN`); while either is unset the sweep answers
  `not_configured` before the key is touched. Touches no chat table. Pinned
  in the `chat-visibility-rls.test.ts` caller inventory. Contract:
  `docs/integrations/NONSTOP_COMMERCIAL_HANDOFF_V1.md`.
- **2026-09-30 — `lib/profile/avatar.ts` `getAvatarForVisibleWorker()`**
  (owner decision D1: a worker's profile photo for the people who have a
  REAL work relationship with them). The service key is used for ONE
  operation only — `storage.createSignedUrl(path, 3600)` on the private
  `profile-avatars` bucket — and only for a path the database has just
  returned to the VIEWER's own session through the SECURITY DEFINER RPC
  `worker_avatar_path_v1` (migration `20260930133500`, RED, owner-gated):
  the worker themselves, or an ACTIVE company roster / agency roster /
  engagement in a managed organization / assignment on a manageable
  project. The discovery-consent branch of `can_view_worker()` is
  deliberately NOT a basis, and a role alone never is. The path must lie in
  the worker's own `<profile_id>/` folder. No table read with the key, no
  chat table, no write, nothing public; any failure → the initials
  monogram. Pinned in the `chat-visibility-rls.test.ts` caller inventory.

- **2026-10-06 - `lib/email/send-ledger-store.ts`** (durable outbound-email
  cost guardrail, migration `20261006130000_email_send_ledger_v1`, RED,
  owner-gated). The service key is used for ONE operation only - the
  `reserve_email_send_v1` RPC, executable by `service_role` alone, which
  atomically counts and records a hashed recipient + organization id +
  timestamp in `email_send_ledger_v1` (RLS on, no policy, no client grant).
  No chat table, no other table, no raw address/subject/body stored, nothing
  sent by this module's reserve step. Pinned in the
  `chat-visibility-rls.test.ts` caller inventory.

- **2026-10-12 — `components/admin/product-metrics-section.tsx`** (owner programme
  2026-10-12 §8, operator product metrics). READ-ONLY aggregate counts computed by
  `lib/ops/product-metrics.ts` with the service-role client; rendered only inside
  `/dashboard/admin/launch-readiness`, after that page's `requireSuperadmin()`. From the chat tables it reads `conversations.created_at` and
  `source_type` solely to COUNT threads; no subject, body, participant or id is read
  into or rendered by the page. It writes nothing and sends nothing outbound. The same
  module runs hourly in `scripts/product-monitor.ts` (GitHub Actions, secret held by
  GitHub), whose issue text is aggregate numbers only.

- **2026-10-19 — `app/api/cron/privacy-erasure/route.ts`** (owner decision
  2026-10-19, automated GDPR account erasure). CRON_SECRET-gated sweep run by the
  VPS cron. With the service-role client it calls ONLY the service-role-granted
  `privacy_erasure_*` RPCs and `erase_user_account_v3`, and the Storage API to
  remove the files the database plan lists for the person being erased. It reads
  no chat table itself; where a conversation message was authored by the erased
  person, the executor severs the author inside the database under the reviewed
  registry, and the message stays for the counterparty. Responses are counts only.

- **2026-11-01 — `lib/forecast/forecast-read.ts`** (owner order 2026-10-24 Stage 7, register
  3.34: the forecast engine on the project course screen). On the manager project page
  it first asks the viewer's OWN session `can_manage_project(project)`; only on `true`
  does it call, with the service-role client, the ONE service-role-granted
  `forecast_project_facts_v1` (applied migration 20261025045152) for that project.
  That function returns opaque md5 keys, statuses, dates and numeric rows only — no
  entry text, review note or name. The pure engine computes the forecast in memory;
  nothing is written (no forecast row, no signal consumed), no chat table is read,
  nothing is sent outbound.

- **2026-12-01 — `lib/communication/attachment-cdn-purge.ts`** (owner order 2026-12-01,
  chat attachment security; register OI-137). After a participant is removed, Supabase
  Storage's Smart CDN could still serve that person an edge copy of a private-bucket file.
  This module runs only after the caller's own `revoke_conversation_participant` succeeded
  (the database decided the authority). With the service-role client it reads ONLY
  `conversation_message_attachments.storage_path` of that one thread (paged under the
  1000-row cap, id order), and calls Storage `purgeCache` for each path, which Supabase
  accepts only with the service key. It is a chat-table READ under the service role,
  justified because the remover's own session may not see every file of the thread
  (`visible_from`), and a missed path would stay cached for the removed person. Paths are
  never returned to the client or logged (counts only). It writes, copies, moves and
  deletes nothing, and sends nothing outbound.

- **2026-11-18 — `lib/commercial/live-payments-flag.ts`** (#2441, the second owner act for
  LIVE checkouts). Uses the existing lmc_flag_enabled RPC for one row of `lmc_settings` (`key = 'live_payments_enabled'`, column
  `enabled`) and returns only an enabled / disabled boolean to the test-checkout route; any
  read error is treated as not enabled, so a live checkout is refused. It reads no user data or
  chat table, writes nothing and sends nothing outbound. Kept outside `lib/billing` so the
  Stripe / LMC-ledger separation stays literal. Pinned in the `chat-visibility-rls.test.ts`
  caller inventory.
