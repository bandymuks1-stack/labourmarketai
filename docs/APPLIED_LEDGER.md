> ## ⚠️ CORRECTION 2026-08-19 12:10 UTC — 26 ENTRIES BELOW SAY "PENDING APPLY" AND ARE APPLIED
>
> The 2026-08-18 truth report's finding #11 ("this ledger is materially and
> dangerously stale ... at least six migrations that ARE applied still read
> PENDING APPLY") is **still true, and the real number is 26.** Corrected at the
> top rather than by rewriting 26 carefully-written records, which is this
> project's established convention for exactly this situation.
>
> **A session trusting the rows below would believe these features are switched
> off, and could try to apply them again.** The re-run hazard is the whole reason
> `db push` is forbidden here.
>
> **Method, so it can be re-run rather than believed.** Every ledger entry's own
> filename stem was matched against `supabase_migrations.schema_migrations.name`
> in production — matching on `name`, never on `version`, which is the rule this
> ledger already states. 228 applied rows read 2026-08-19 12:08 UTC.
>
> **24 match a production `name` exactly:**
> `workflow_template_management_v1`, `workflow_engine_v1`, `document_file_layer_v1`,
> `work_objects_v1`, `work_tasks_v2_collaboration`, `project_responsible_v1`,
> `timesheets_v1`, `durable_workspace_pointer_v2`, `employee_requests_v1`,
> `employee_lifecycle_v1`, `leave_balance_policies_v1`, `agreements_v1`,
> `catalog_least_privilege_v1`, `invitation_org_authority_v1`,
> `contact_disclosure_org_authority_v1`, `finance_org_authority_v1`,
> `notification_events_v4_task_types`, `org_document_register_delta_v1`,
> `training_certification_v1`, `performance_reviews_v1`,
> `management_decisions_v1`, `finance_invoice_upgrades_v1`, `procurement_v1`,
> `business_trips_v1`.
>
> **2 more are applied under a COMBINED production name** — the exact
> filename-vs-ledger drift this repository keeps warning about:
> `20260817130100_notification_events_v3_workflow_types.sql` and
> `20260817140100_notification_document_types_v3.sql` were applied together as
> `notification_types_union_workflow_document_v3`. Proven by content rather than
> by name: `notification_events_type_check` in production currently admits
> `workflow_step_pending`, `workflow_decided`, `workflow_delegated`,
> `workflow_escalated`, `document_ack_assigned`, `document_ack_completed` and
> `document_expiring`, which is precisely what those two files add.
>
> **THE ERROR RUNS IN ONLY ONE DIRECTION — checked, not assumed.** The inverse
> and far more dangerous case is a row presenting a migration as applied when
> production does not have it: code would then depend on schema that is not
> there. Every row was tested for that too. **Zero** such rows. The eight the
> first pass flagged (`open_markets_countries_draft_v1`, `company_locations_v1`,
> `agency_clients_v1`, `multi_source_talent_v1`, `worker_opportunity_seen_v1`,
> `journal_profession_templates_v1`, `dashboard_preferences_v1`,
> `demand_interest_seen_v1`) turned out to be a limitation of the search, not of
> the ledger: each says "HUMAN GATE: do NOT apply without explicit owner OK" or
> "SUPERSEDED, MUST NOT BE APPLIED" — phrasings the first pattern did not count
> as pending. All eight are correctly absent from production. So this ledger
> under-reports what has shipped and never over-reports it.
>
> **What is NOT corrected here.** Each row's substantive content — what the
> migration does, its rollback, its gate reasoning — was not re-audited and is
> not endorsed by this note. Only the apply STATUS is corrected, and only for
> the 26 named above. Every other row's status was checked by the same method,
> in both directions, and is consistent with production.

# Applied Migration Ledger

## Applied 2026-09-22 — countries: every ISO-3166-1 alpha-2 code (global-access rule v1)

### ✅ APPLIED TO PROD — `20260922120000_countries_all_iso_v1` (owner decision "APPLY COUNTRIES SEED", 2026-09-22)

Owner rule (2026-09-22): LabourMarket.ai is GLOBAL by default — MARKET PRIORITY ≠ ACCESS PERMISSION.
`organizations.country` and `engagement_contexts.country_code` carry FKs to `public.countries(code)`,
which held 10 rows (DE DK EE FI LT LV NL NO PL SE), so a company in Ireland, Vietnam or the United
States could not exist in the system. PR #1825 (`3b41bc423`, deployed 06:58Z) shipped the file with its
paired `supabase/rollbacks/20260922120000_countries_all_iso_v1.down.sql` (deletes only unreferenced
`is_target_market = false` rows); migration-safety GREEN (additive `insert … on conflict do nothing`).

Applied via Supabase MCP `apply_migration` (name `countries_all_iso_v1`, the statement from the file on
main, sha256 of the file `5daa073f656a1fd8…`) at 07:05:48Z — never `db push`.
`schema_migrations` row: `20260922070548` / `countries_all_iso_v1`.

Pre-apply read: 10 rows, 10 target markets, 18 organizations, 0 dangling FKs.
Read-back (immediately after): **249 rows**, `is_target_market = true` still exactly the 10
(`DE,DK,EE,FI,LT,LV,NL,NO,PL,SE` — untouched), representative codes present
(`LT SE DE IE VN US SA GE PH` with CLDR `name_en`/`name_lt`), 0 dangling `organizations.country`,
0 dangling `engagement_contexts.country_code`, 18 organizations unchanged, 0 empty names.
`is_target_market` stays a priority/data attribute; nothing reads it as an access gate.

Still explicit and unwidened after this apply: `submit_company_need_public_v1` (anonymous intake,
SECURITY DEFINER) keeps its 10-code list — its own comment says "PR #675 10-market target list", i.e. a
market gate, not an abuse control; the one-condition replacement (`exists (select 1 from
public.countries c where c.code = v_country)`) is an owner-applied RED change (see the 2026-09-22
execution receipt). `market_rate_averages` and `country_document_requirements` CHECKs are data-domain
coverage, not access.


## Applied 2026-09-14 — owner decision round (items 2a, 4b, 4c, 4d)

> Four migrations applied via Supabase MCP `apply_migration` after explicit
> per-item owner approval. Each was verified read-only on production
> immediately after apply; the verification output is recorded below. Ledger
> versions are APPLY-TIME stamps and never match the repo filename — match on
> `name`.
>
> **The three pre-existing files still carry their `DRAFT — needs-human-gate —
> DO NOT APPLY` headers, and those headers are now HISTORICAL.** This entry is
> the current truth for all three. The headers are deliberately not edited, for
> the same reason recorded in the never-apply section below: touching a
> migration file makes `migration-safety` re-scan it, and their contents are
> inherently RED (SECURITY DEFINER, grants, policy changes), so every future
> edit would fail CI for no benefit. Read apply status from this ledger, never
> from a migration header. (`20260914200000_defects_assignee_read_v1` is new in
> this round and its header records the owner approval directly.)

### ✅ APPLIED TO PROD — `20260914200000_defects_assignee_read_v1` (owner item 2a, WRK-8)

| | |
|---|---|
| Ledger | version `20260914195053`, name `defects_assignee_read_v1` |
| Rollback | `supabase/rollbacks/20260914200000_defects_assignee_read_v1.down.sql` |
| Change | ONE disjunct added to `defects_select`: `or assignee_profile_id = auth.uid()`. No other policy, grant, function or column touched. |
| Why | `assignee_profile_id` records who must fix a defect and appeared in no policy, so the one person the row exists to instruct could not read it (SEP-8). |
| Preconditions | `defects` 0 rows, `defect_corrections` 0 rows, 9 projects, single SELECT policy — all read immediately before apply. |
| Post-apply proof | Three defects seeded on ONE project differing only in assignee, read under four real users' auth inside a transaction that was ROLLED BACK. ASSIGNEE 1 row (their own); the unassigned defect and the defect assigned to another worker on the SAME project both invisible (`f`, `f`) — proving a per-ROW and not per-project disclosure. Second worker 1 row (only theirs). Worker with no assignment 0 rows, no error (fails closed). MANAGER 3 rows, unchanged. Assignee sees 0 `defect_corrections`, so owner item 2b (DEFER) holds at the database. |
| Residue | Re-counted after rollback: `defects` 0, `defect_corrections` 0. Grants unchanged (`authenticated` SELECT only). |

### ✅ APPLIED TO PROD — `20260714180000_journal_profession_templates_v1` (owner item 4b)

| | |
|---|---|
| Ledger | version `20260914202151`, name `journal_profession_templates_v1` |
| Rollback | `supabase/rollbacks/20260714180000_journal_profession_templates_v1.down.sql` |
| Pre-apply tightening | The owner required the privilege model to EXPRESS admin-only write authority rather than lean on RLS to neutralise a broader grant. `grant insert, update, delete … to authenticated` was REMOVED before apply. It could not be narrowed to admins instead: `is_admin()` resolves a flag on `profiles`/`profile_roles`, not a Postgres role, so an admin still connects as `authenticated`. Costs nothing — `lib/journal/journal-templates.ts` performs exactly one `.select()` and nothing in `apps/web` writes the table. |
| Post-apply proof | 3 templates seeded, **`active` = 0** (activation stays a deliberate owner act). RLS on. `authenticated`: SELECT `true`, INSERT/UPDATE/DELETE **`false`**. `anon`: SELECT `false`. |

### ✅ APPLIED TO PROD — `20260714170000_worker_opportunity_seen_v1` (owner item 4c)

| | |
|---|---|
| Ledger | version `20260914202221`, name `worker_opportunity_seen_v1` |
| Rollback | `supabase/rollbacks/20260714170000_worker_opportunity_seen_v1.down.sql` |
| Post-apply proof | 0 rows. Single policy `((profile_id = auth.uid()) OR is_admin())` — worker-owned visibility, and the demand owner never learns who looked. `authenticated`: SELECT `true`, INSERT/UPDATE/DELETE **`false`** (writes RPC-only). `anon`: SELECT `false`, EXECUTE on `mark_worker_opportunities_seen_v1` `false`; `authenticated` EXECUTE `true`. |

### ✅ APPLIED TO PROD — `20260713160000_agency_clients_v1` (owner item 4d)

| | |
|---|---|
| Ledger | version `20260914202322`, name `agency_clients_v1` |
| Rollback | `supabase/rollbacks/20260713160000_agency_clients_v1.down.sql` |
| Scope note | Applied under the confirmed canonical **Model B** interpretation (owner item 1). `agency_clients_select` uses `owns_company(company_id)` — company/org authority, NOT the legacy `owns_agency`. This does **not** revive Model A and authorises no second agency architecture. |
| Live-table change | ONE additive nullable column on the canonical demand: `customer_requests.agency_client_id uuid references agency_clients(id) on delete set null`, plus its index. No default, no backfill, no NOT NULL. |
| Post-apply proof | `agency_clients` exists, 0 rows. `customer_requests` **still 20 rows** (unchanged), 0 linked. Policy `(owns_company(company_id) OR is_admin())`. `authenticated`: SELECT `true`, INSERT `false` (writes RPC-only). `anon`: SELECT `false`, and EXECUTE `false` on all three RPCs while `authenticated` holds `true` on all three. |
| Surface readback | Run under a REAL staffing-agency owner's auth (`6fd1bd46-…`): `agency_clients` readable (0 rows) and the new demand-link column readable on their own rows. Before this apply that read returned 42P01, which is what `/dashboard/company`'s `AgencyClientsSection` had been degrading against. |

## Applied 2026-09-15 — PER-11 `external_profiles_v1` (owner approval with conditions)

### ✅ APPLIED TO PROD — `20260914210000_external_profiles_v1` (PER-11 split)

| | |
|---|---|
| Ledger | version `20260915042406`, name `external_profiles_v1` |
| Rollback | `supabase/rollbacks/20260914210000_external_profiles_v1.down.sql` |
| Approval | Owner, 2026-09-15, after the full PER-11 approval packet. Approved as **the canonical minimal PER-11 implementation**, with three pre-apply conditions, all met in the same slice. |
| Scope | ONE table (`worker_external_profiles`), 1 index, 1 SELECT policy, 2 SECURITY DEFINER RPCs, 7 grant/revoke. 14 executable statements. |

**Pre-apply conditions, met before the apply:**
1. `worker_external_profiles` added to the subject-access export allowlist
   (`lib/privacy/export-data.ts`) — an unreadable relation reports as
   `unavailable`, never as an empty list; disconnected rows are included
   deliberately, because disconnect is soft and the row is still the subject's
   personal data.
2. Added to the deletion-plan accounting (`lib/privacy/deletion-plan.ts`) as the
   `externalProfiles` class, planned action `delete`, basis E7. **The existing
   `worker_id -> workers(id) on delete cascade` remains the actual deletion
   mechanism, unchanged** — the new row only makes the preview tell the truth
   about what that cascade removes.
3. `lib/guards/external-profiles-consent.test.ts` extended (§g, §h) so its
   privacy invariants are enforced against the file that SHIPS, not only against
   the rejected parent. No invariant was weakened to make the split pass.

**Post-apply verification, read-only on production 2026-09-15:**

| Check | Result |
|---|---|
| Table + both functions exist | ✅ `worker_external_profiles`; `save_worker_external_profile_v1`, `disconnect_external_profile_v1` — both `SECURITY DEFINER`, `search_path=public` |
| RLS / ACL | RLS on; exactly **1** policy, `(owns_worker(worker_id) OR is_admin())`; `authenticated` SELECT ✅, INSERT/UPDATE/DELETE ❌; `anon` SELECT ❌; both RPCs EXECUTE `authenticated` ✅ / `anon` ❌ |
| Rows created by the migration | **0** |
| Existing workers affected | **0** of 57 — unaffected until a worker explicitly adds a link |
| No employer read path | Proven in a ROLLED-BACK transaction: subject worker **1**, other non-admin worker **0**, employer (company owner, non-admin) **0**, and **employer still 0 after flipping `visibility='employers'`** — the stored preference discloses nothing because no policy honours it. Admin reads 1, the documented disjunct. |
| Privacy surfaces recognise the relation | Both the export read shape and the deletion-plan `headCount` shape execute cleanly under a real subject's auth (no 42P01) |
| `talent_source_records` | **absent** ✅ |
| `identity_resolution_events` | **absent** ✅ |
| Rejected parent's other RPCs | **none appeared** — only the 2 approved functions exist; `set_external_profile_visibility_v1`, `review_external_profile_snapshot_v1`, `record_talent_source_v1`, `record_identity_resolution_event_v1` are all absent |
| Residue | `worker_external_profiles` back to **0** rows after the proof rolled back |

> **A NOTE ON THE FIRST PROOF RUN, kept because it nearly misled.** An initial
> boundary test reported "other worker sees 1", which reads as a policy leak. It
> was not: the worker that run picked as "other" holds the `admin` role in
> `profile_roles`, so `is_admin()` legitimately admitted it. The test was re-run
> selecting a genuine non-admin, and the admin case was then asserted separately
> so the result cannot be misread either way. `owns_worker` was inspected and is
> strict: `x.id = w and x.profile_id = auth.uid()`.

### ⚠️ `20260713210000_multi_source_talent_v1` — SUPERSEDED-IN-PART, NEVER APPLY AS A WHOLE

**Status: REJECTED AS WRITTEN (owner, 2026-09-14 item 4e). NEVER APPLY THIS FILE.**

The one third of it that had a live consumer — `worker_external_profiles` plus
`save_worker_external_profile_v1` and `disconnect_external_profile_v1` — shipped
on 2026-09-15 as `external_profiles_v1` (ledger `20260915042406`), recorded
above. Applying the parent now would attempt to re-create that table and would
additionally bring the two tables that were deliberately left out.

**What is superseded:** `worker_external_profiles` and the two RPCs above. Live
in production via the split.

**What is NOT superseded, and NOT implemented:** `talent_source_records` (P5
provenance) and `identity_resolution_events` (P7 identity audit), together with
`record_talent_source_v1`, `record_identity_resolution_event_v1`,
`set_external_profile_visibility_v1`, `review_external_profile_snapshot_v1` and
the P7 immutability trigger. These remain **DEFERRED ARCHITECTURE**: designed,
recorded in this file's text, and **absent from production**. Their consumer
modules (`lib/talent/*`, `lib/identity/identity-resolution*`) were deleted as
dead code on 2026-08-17 with zero importers.

**Applying the split creates NO obligation to implement P5 or P7.** The split is
self-contained: its own table, policy, RPCs and rollback, with no FK or call
into either deferred table. Reviving P5/P7 would be a fresh owner decision, not
a consequence of this apply. Nothing here declares those capabilities
implemented.

The parent file stays in the tree for history and for the P5/P7 design record.

## 🚫 NEVER APPLY — already live under a different ledger name (recorded 2026-09-14, owner decision 4a)

> Three repository files whose objects are **already in production** under
> different ledger names. `parity-model.ts` answers "every APPLIED row has a
> repo file" and answers it well; it cannot answer the reverse — "this FILE
> must never be applied" — and that direction was unguarded. A session
> scanning the tree saw three ordinary pending migrations, two of them
> carrying `@human-gate-approved`, which reads as pre-authorised.
>
> **The marker lives here, in this ledger, and not in the SQL headers.** That
> is deliberate: editing those files makes `migration-safety` re-scan them, and
> their already-applied contents are inherently RED, so every future touch
> would fail CI. The only bypass the scanner offers is `@human-gate-approved`,
> which asserts "approved to apply" — the exact opposite of the truth here.
> `docs/APPLIED_LEDGER.md` is already where never-apply verdicts live
> (`company_locations_v1`, `company_memberships_v1`), so the canonical register
> is extended rather than a new one invented.
>
> Pinned by `apps/web/lib/guards/never-apply-already-applied-v1.test.ts`, which
> also cross-checks every ledger name claimed below against
> `REVIEWED_APPLY_SHAPES` in `apps/web/lib/migrations/parity-model.ts`, so this
> record and the canonical parity accounting cannot drift apart.

- **`20260612091000_journal_entry_photos.sql` — ALREADY APPLIED, MUST NOT BE APPLIED.**
  Applied as **three** ledger rows, not one: `journal_entry_photos_table`
  (version `20260612072652`), `journal_entry_photos_rpc` (`20260612072736`),
  `journal_entry_photos_storage` (`20260612075300`). Accounted for in
  `REVIEWED_APPLY_SHAPES` as `kind: "split"`, parts 1/3–3/3. Verified read-only
  on production `gorgitwvdzxbnaxhrsrw` 2026-09-14:
  `to_regclass('public.journal_entry_photos')` → `journal_entry_photos`;
  `register_journal_entry_photo` present; private bucket `journal-entry-photos`
  present; **the table holds 11 rows of real worker photo evidence.** Re-running
  it would re-execute DDL against objects carrying live production data. The
  file stays in the tree for history and clean-rebuild parity. *This file was
  previously recorded only in `docs/migrations/production-parity-register.md`
  and the 2026-08-18 technical-operations audit — never in this ledger.*

- **`20260817130100_notification_events_v3_workflow_types.sql` — ALREADY APPLIED, MUST NOT BE APPLIED.**
  Applied to production **together with** `20260817140100_notification_document_types_v3.sql`
  as ONE ledger row: `notification_types_union_workflow_document_v3`
  (version `20260817172306`). `REVIEWED_APPLY_SHAPES` accounts for it as
  `kind: "union"`. Verified read-only 2026-09-14:
  `notification_events_type_check` **already** admits `workflow_step_pending`,
  `workflow_decided`, `workflow_delegated`, `workflow_escalated`, and
  `notification_events_entity_type_check` **already** admits
  `workflow_instance` — precisely what this file adds. Its drop-and-re-add of
  those constraints is a no-op at best and live-constraint churn at worst.
  **Its `@human-gate-approved` annotation is STALE** — the work it authorised
  was completed by the union route. The annotation is deliberately left in the
  file rather than edited out: history is evidence, and editing the file would
  trip `migration-safety` for no benefit. It authorises nothing now.
  *First recorded in the 2026-08-19 correction block at the head of this
  document; restated here as an explicit never-apply verdict.*

- **`20260817140100_notification_document_types_v3.sql` — ALREADY APPLIED, MUST NOT BE APPLIED.**
  The other half of the same union row `notification_types_union_workflow_document_v3`
  (version `20260817172306`). Verified read-only 2026-09-14:
  `notification_events_type_check` **already** admits `document_ack_assigned`,
  `document_ack_completed` and `document_expiring`, and the entity check
  **already** admits `worker_document`, `org_document` and
  `document_acknowledgement`. Its `@human-gate-approved` annotation is **STALE**
  on the same reasoning as above and is likewise left in place unedited.



> ## ⚠️ READ THIS BEFORE TRUSTING ANY ENTRY BELOW (added 2026-08-18)
>
> **This document is a SECONDARY record. The truth is production's own
> `supabase_migrations.schema_migrations` table.**
>
> The 2026-08-18 full-project truth audit measured this file as materially
> stale: **43 entries still read `PENDING APPLY` / `Deferred`, of which at
> least six describe migrations that ARE applied in production** — including
> `workflow_template_management_v1`, `timesheets_v1`, `employee_lifecycle_v1`,
> `work_objects_v1`, `durable_workspace_pointer_v2` and
> `work_tasks_v2_collaboration`. A session trusting a `PENDING APPLY` line here
> will conclude that a shipped module is switched off. That has already
> happened once (2026-08-13, `privacy_request_intake`, recorded below).
>
> **The same staleness affects migration FILE headers.** 105 of the files in
> `supabase/migrations` still carry `PENDING APPLY` / `NOT YET APPLIED`
> banners, including the entire 2026-08-17 train that the live ledger proves
> applied. Those headers are **deliberately not being corrected**: an applied
> migration file must not be edited (its LF-SHA256 is pinned in the human-gate
> records, and editing applied SQL is forbidden by doctrine §16). Read the
> register, not the banner.
>
> **The machine-checked answer to "is X applied?" is:**
>
> ```
> DB_URL=<production> pnpm check:migration-parity
> ```
>
> and the written result is `docs/migrations/production-parity-register.md`
> (2026-08-18: 225 applied, 228 repo files, **0 orphans**). That register is
> generated from a live read and pinned by `apps/web/lib/migrations/parity-model.ts`.
>
> Entries below remain as written — they are a historical record of what each
> session believed and recorded at the time, and rewriting them would destroy
> the audit trail this file exists to be. Where an entry conflicts with the
> register, **the register wins.**

## Applied 2026-08-23 — notification consent primitives (recorded 2026-08-23 by a verifying session)

> **These two rows were added AFTER the fact.** Both migrations were applied to
> production on 2026-08-23 and neither was recorded here, in
> [`docs/migrations/production-parity-register.md`](migrations/production-parity-register.md),
> or in the committed ledger snapshot. Found by reading
> `supabase_migrations.schema_migrations` directly: production held **234** rows
> while `docs/migrations/production-ledger-snapshot.json` held **232**.
>
> **Why nothing caught it.** The parity gate is not wired into `quality.yml` —
> the register says so itself, because that workflow has no production `DB_URL`.
> In snapshot mode the gate read a snapshot taken *before* these applies, so it
> classed both as "in the repo, not yet in production" and returned PASS. The
> gate was not wrong about its input; its input was stale, which is exactly what
> its own warning line says to check before trusting a PASS for an apply
> decision. The snapshot is refreshed in the same commit as this entry.

- **`20260823150500_notification_events_v6_weekly_digest.sql` — APPLIED TO PRODUCTION 2026-08-23.** Ledger identity: name **`notification_events_v6_weekly_digest`**, version **`20260823152727`** (apply time). Repo file stem is `20260823150500_notification_events_v6_weekly_digest` — the usual drift. **Match on `name`, never on `version`.** Merged as PR #1239.
- **`20260823160000_notification_preferences_v1.sql` — APPLIED TO PRODUCTION 2026-08-23.** Ledger identity: name **`notification_preferences_v1`**, version **`20260823170908`** (apply time). Repo file stem is `20260823160000_notification_preferences_v1`. Merged as PR #1243. RED-class, applied under the owner's D7 approval recorded in `docs/human-gates/value-train-2-owner-decisions-v1.md`.
- **Post-apply verification (read-only, 2026-08-23, by the session recording this):** `notification_preferences` exists; RLS enabled with **exactly four** policies, every one scoped `profile_id = auth.uid()`, and the UPDATE policy carries **both** `USING` and `WITH CHECK` (a `USING`-only UPDATE would let a row be moved to another profile). `anon` SELECT is **false**. That matches the migration text and the §4 default-closed rule. No reader exists yet — the only repository reference to the table outside its own migration is a comment in `lib/notifications/event-emitters.ts`, so no email can be sent on the strength of a missing row.
- **Rollbacks:** `supabase/rollbacks/20260823150500_notification_events_v6_weekly_digest.down.sql`, `supabase/rollbacks/20260823160000_notification_preferences_v1.down.sql`.

## Applied 2026-08-20 — work_task approval on-ramp + tenant binding (field-work audit chain B)

- **`20260820070000_workflow_work_task_definition_v1.sql` — APPLIED TO PRODUCTION 2026-08-20** on prod `gorgitwvdzxbnaxhrsrw` via Supabase MCP `apply_migration`, under an explicit owner decision naming this migration ("PR #1216 / workflow_work_task_definition_v1 — APPROVED"), recorded in full at [`docs/human-gates/workflow-work-task-definition-v1-gate.md`](human-gates/workflow-work-task-definition-v1-gate.md). Merged first as PR #1216, squash `bc77ecbd84f612cacba62bb1abfb5e6af7b78b29`.
- **Ledger identity:** name **`workflow_work_task_definition_v1`**, version **`20260820083309`** (apply time). Repo file stem is `20260820070000_workflow_work_task_definition_v1` — the usual drift. **Match on `name`, never on `version`.**
- **What it does.** Replaces **two** `SECURITY DEFINER` engine command bodies, both with unchanged signatures. ZERO tables, columns, policies, indexes, triggers or grants created, dropped or altered; ZERO DML at apply time.
  1. `create_workflow_definition_v1` — `'work_task'` added to its own hardcoded allowlist. `20260819210000` had widened the TABLE CHECK constraints but not this one, so **every attempt to author a work_task flow returned `'invalid'`** and chain step B was a route with no on-ramp. Not visible from schema or tests: it surfaced only by executing the chain against production inside a rolled-back transaction, where steps 1–7 passed and step 8 failed.
  2. `start_workflow_instance_v1` — **context-entity validation for `work_task`**, added after review. See below.
- **The cross-organization hole, measured before it was closed.** The engine had always taken `p_context_entity_id` as an opaque uuid, checking only that the caller belongs to the DEFINITION's organization. Against production's then-deployed RPC the attack **succeeded**: org A's task went through org B's flow, the instance stored the caller's invented title (`"Totally unrelated invented title"`), and an org B approver slot was created for a task that approver cannot see. Admitting `work_task` without the fix would have shipped that. Now, for `work_task` only: the task must exist, must be **visible to the caller** under the same v1 `wt_select` predicate the evidence link re-checks, and must belong to the definition's organization through its `project` or `object` spine with **no spine naming a different one**; the title is then taken **from the task**, never the caller. Every other context type takes byte-for-byte the path it took before.
- **Identity gate before apply.** Both repo bodies were verified byte-identical to the deployed ones after normalisation — `create_workflow_definition_v1` `f203d8d2a9da0702a7a8c2bc1706ce86b4378a072b938066197ac9970021843a` (4202 chars) and `start_workflow_instance_v1` `0e44caacd7182444f8949da52835862e9c28eaf9f5908205349ee7f8b5a37a6f` (3278 chars) — so no hotfix was silently reverted. Comment-stripped EXECUTABLE sha256 of the applied file: `b843118e557d52bd476bf9a753b26a76815097c2af2d29e7dfa49f5881df6033`.
- **Post-apply verification (MCP, prod).** Exactly **2** function overloads; the allowlist carries `'work_task'`; the visibility check, both organization spines and the title override are all live in the deployed body; `anon` can execute **neither** command; `authenticated` retains `start_workflow_instance_v1` as before. `workflow_definitions` still 16, `workflow_instances` still 0.
- **Proof — the COMPLETE chain, 36/36, against the APPLIED functions.** `scripts/db-proof/work-task-approval-chain.sql`, run inside `begin … rollback`: task → work journal → evidence link → hours → attribution → done → send for approval → the named human approves → durable history, plus withdrawal, tenant-scope and anon cases. Hours 8.00 counted once with no fan-out; provenance intact; approval did not touch the journal; withdrawal kept the row and its reason, kept the hours, dropped only the attribution, and left the approval and its append-only ledger untouched; a task with no organization spine, a nonexistent uuid and a missing task were all refused; **the stored approval title was the task's own even though the requester supplied a different one**; anon gained nothing.
- **No synthetic production truth remained.** Recounted after the rollback: `work_tasks` 0, `journal_entry_tasks` 0, `workflow_instances` 0, `workflow_transitions` 0, proof organizations 0; `journal_entries` 36, `workflow_definitions` 16, `projects` 6, `engagement_contexts` 53 — all at their pre-proof values.
- **Rollback:** `supabase/rollbacks/20260820070000_workflow_work_task_definition_v1.down.sql` restores **both** `20260817130000` bodies. Its refusal guard counts **active** `work_task` definitions only — an earlier draft counted retired ones too, which would have made the documented remedy (`set_workflow_definition_active_v1`) impossible to carry out and the rollback permanently un-runnable after the first legitimate use. A retired definition is safe to strand; in-flight instances carry their own version snapshot and stay decidable because `decide_workflow_step_v1` never consults this allowlist.

## Applied 2026-08-20 — task attribution of canonical work-time (field-work audit chain A)

- **`20260819220000_timesheet_task_attribution_v1.sql` — APPLIED TO PRODUCTION 2026-08-20** on prod `gorgitwvdzxbnaxhrsrw` via Supabase MCP `apply_migration`, under an explicit owner decision recorded at [`docs/human-gates/timesheet-task-attribution-v1-gate.md`](human-gates/timesheet-task-attribution-v1-gate.md) ("SLICE A — APPROVED"). The prior decision of 2026-08-19 approved BUILDING the rule and explicitly withheld the apply. Merged first as PR #1215, squash `14569caa8909c2987af31e03365555623334be22`.
- **Ledger identity:** name **`timesheet_task_attribution_v1`**, version **`20260820060427`** (apply time). Repo file stem is `20260819220000_timesheet_task_attribution_v1` — the usual drift. **Match on `name`, never on `version`.**
- **What it does.** Replaces ONE `SECURITY DEFINER` function body (`timesheet_compute_lines_v1`), signature unchanged. ZERO tables, columns, policies, indexes, triggers or grants created, dropped or altered; ZERO DML at apply time. Three OUTPUT fields added — `taskId`, `taskTitle`, `taskLinkCount` — and no arithmetic changed.
- **The invariant.** A journal entry's hours are attributed to a work task **only when the entry has exactly ONE live task link**. Zero, or two or more, leave `taskId` NULL: the hours still count in full, exactly once, they are simply not claimed for any one task. Hours are never multiplied across tasks and never split by a guess. `journal_entry_metrics` remains the single hours truth (the 20260818150000 ruling stands).
- **Tenant scope — a disclosure closed before the apply.** A review of the approved draft found that `journal_entry_tasks` is not a tenant boundary: `link_journal_entry_to_task_v1` requires the caller to see the entry AND the task, but never that the two share an organization. Because this function is `SECURITY DEFINER`, an unscoped title join would freeze **another organization's task title** into this organization's timesheet. `work_tasks` carries no `organization_id`; its organization is reached through `project_id → projects.organization_id` or `object_id → work_objects.organization_id`. The `task_link` CTE now requires that at least one spine names this timesheet's organization and that neither names a different one, **before the count** so a foreign link neither attributes nor suppresses. Strictly narrowing: it can only decline an attribution, never create one, and touches no hour.
- **Pre-apply baseline (measured, not assumed).** `journal_entry_tasks` 0 rows, `work_tasks` 0, `timesheets` 0 — so the apply provably could not move an existing hour. Canonical hours truth over all 8 `(worker_id, organization_id)` pairs with journal entries, unbounded period, `computedAt` stripped: md5 `aa403222716f0864ed41c2baeff13e9d`, totalHours `0.00`, lineCount `0`, totalDayUnits `0.00`, conflicts `0`.
- **Post-apply verification (MCP, prod).** Same 8 pairs re-measured: totalHours `0.00`, lineCount `0`, totalDayUnits `0.00`, conflicts `0` — **identical**. Function introspection: exactly **1** overload (signature unchanged, no accidental second function), body contains the `task_link` CTE, the `work_objects` tenant-scope join and `taskLinkCount`, `prosecdef` still true, and `has_function_privilege` is **false** for both `anon` and `authenticated` (the REVOKEs stand).
- **Proof:** `scripts/db-proof/timesheet-task-attribution.sh` — **44/44** on a real PostgreSQL 16 cluster, running BOTH function bodies over the same data. Total hours, line count, day units and conflicts identical across bodies; an entry with two live links yields ONE line of 8 h, not 16; an entry linked to another organization's task is not attributed, still counts its hours in full, and that organization's task title appears **nowhere** in the payload. The harness was also made self-contained (it created no `anon`/`authenticated` roles of its own and had passed only because a sibling proof created them on the same cluster).
- **Rollback:** `supabase/rollbacks/20260819220000_timesheet_task_attribution_v1.down.sql` — restores the 20260818150000 body verbatim, proven to remove the three fields while leaving `totalHours` and `lineCount` identical. It needs no refusal guard: the forward migration stores nothing.
- **Known, NOT caused by this migration.** Production currently derives **zero** timesheet hours despite holding 12 `fragment_time` and 8 `quantity` rows in the `time` unit category across 7 journal entries. Six of those entries hang off an engagement context whose `organization_id` is NULL (36 contexts are `relationship_slug = 'employee'` with no organization) and the seventh is superseded; `timesheet_compute_lines_v1` scopes by `ec.organization_id = p_organization_id`, so a NULL-org context can never match. Recorded here so the identical pre/post totals are not misread as "the function does nothing". Carried as the candidate FIRST_BROKEN_LINK for its own evidence-based assessment.

## Applied 2026-08-19 — work_task approval context widening (field-work audit chain B)

- **`20260819210000_workflow_work_task_context_v1.sql` — APPLIED TO PRODUCTION 2026-08-19** on prod `gorgitwvdzxbnaxhrsrw` via Supabase MCP `apply_migration`, autonomously under the doctrine's PROD APPLY AUTONOMY clause (all five conditions met and recorded below). Merged first as PR #1213.
- **Ledger identity:** name **`workflow_work_task_context_v1`**, version **`20260819204056`** (apply time). Repo file stem is `20260819210000_workflow_work_task_context_v1` — the usual drift. **Match on `name`, never on `version`.**
- **Safety class: GREEN.** `migration-safety` returned `ok` with ZERO findings, and the file deliberately carries **no** `@human-gate-approved` annotation — a GREEN migration that annotates itself would claim a review it never required (pinned by `lib/guards/task-approval-context.test.ts` using the gate's own regex).
- **What it changes:** the `context_entity_type` CHECK on `workflow_definitions` AND on `workflow_instances`, widened from ten values to eleven by adding `'work_task'` — the drop + re-add idiom in one file (the `20260612130000` ru-locale precedent). **ZERO** tables, columns, functions, policies, grants, triggers or indexes created or dropped; **ZERO** DML.
- **Why nothing else was needed:** `start_workflow_instance_v1` is TYPE-AGNOSTIC — it reads `context_entity_type` from the definition and never switches on it, so there is no per-type branch, table lookup or authority rule to extend. Verified by reading the function body. No existing function was replaced, which is precisely what would have made this RED.
- **Rollback TESTED before the apply** (doctrine condition (c), not assumed): against a real PostgreSQL 16 server — `work_task` rejected before the migration; accepted on both tables after; **all ten original values still accepted (10/10)**; an unknown value STILL rejected (the CHECK was widened, not loosened); the rollback REFUSES while `work_task` rows exist; after removing them it narrows back and `work_task` is rejected again, with all ten original rows surviving.
- **Verified post-apply on production:** `'work_task'` present in BOTH constraint definitions; **all ten original values survive on both (10/10 and 10/10)**; the 16 existing definitions untouched and still valid (a CHECK widening can never invalidate an existing row); 0 instances; **0 `work_task` definitions seeded** — deliberately, because authoring one is a product decision and seeding it would have meant replacing `install_default_workflow_pack_v1`'s body (RED).
- **Consequence for the product:** a task's approval is now a NORMAL workflow instance (`context_entity_type='work_task'`, `context_entity_id=<task id>`). There is no `approval_status` column on `work_tasks` and no task-specific decision store — a guard blocks that second truth explicitly.
- **Browser proof still owed at time of record:** production has 16 workflow definitions and none is `work_task`, so the approval control does not appear until an org authors one task-approval flow in the templates panel; it also renders only on a task whose status is `done`.

## Applied 2026-08-19 — Work Journal ↔ work_task evidence link v1 (field-work audit P0)

- **`20260819190000_journal_task_evidence_link_v1.sql` — APPLIED TO PRODUCTION 2026-08-19** on prod `gorgitwvdzxbnaxhrsrw` via Supabase MCP `apply_migration`, under an explicit owner decision recorded on PR #1212 ("OWNER DECISION — APPROVED WITH STRICT SCOPE"), scoped to the P0 capability **only**: existing Work Journal evidence ↔ canonical work task linkage. The owner directed the apply-then-browser-prove ordering.
- **Ledger identity:** recorded under **name `journal_task_evidence_link_v1`, version `20260819200110`** (the apply time). The repo file stem is `20260819190000_journal_task_evidence_link_v1` — the usual `version ≠ filename timestamp` drift this register already documents. **Match on `name`, never on `version`.**
- **What it changes:** ONE new RLS-bearing table `journal_entry_tasks` (entry_id / task_id / linked_by / linked_at / unlinked_by / unlinked_at / unlink_reason), one partial unique index (`jet_active_pair_uq`, live pairs only) plus two partial lookup indexes, ONE read helper `can_read_journal_entry_v1(uuid)` and TWO write RPCs `link_journal_entry_to_task_v1` / `unlink_journal_entry_from_task_v1`. **ZERO** existing tables, columns, functions, policies, grants or constraints recreated or dropped; **ZERO** DML against existing data; **no backfill** of the 36 existing entries.
- **Why a link table and not `journal_entries.task_id`:** `journal_entries` has no UPDATE policy (append-only, §3.1), so a column could only ever be set by the worker at insert time inside `create_journal_entry_full` — a foreman could never attach evidence that already exists, which is the entire review workflow. Adding a parameter to that granted function would have meant DROP + CREATE of it (PostgREST named-arg calls go ambiguous against the 10-arg overload), a strictly more destructive migration.
- **Verified post-apply against production, recorded here because it is the point of the whole slice:** the Work Journal chain fingerprint `md5(id||hash_prev||hash_self||deleted_at||superseded_by ordered by id)` is **byte-identical before and after the apply — `f1b8724db4973b7045b922cef9a71fc5`**, with 36 entries / 8 photos / 12 confirmations unchanged. `journal_entries` still has **no** `task_id` or `object_id` column and still has **no** UPDATE/DELETE policy. Table RLS enabled with exactly one policy (`journal_entry_tasks_select:SELECT`) gated on `can_read_journal_entry_v1(entry_id)` — link visibility mirrors journal visibility and can only narrow it. Grants read `authenticated:SELECT` and nothing else; **anon can execute none of the three functions** (checked with `has_function_privilege`). All four indexes present.
- **Security advisors after apply:** the three new functions appear ONLY under `authenticated_security_definer_function_executable`, the platform-wide intentional pattern (362 pre-existing instances — the RLS policy requires that grant). **None** appear under `anon_security_definer_function_executable` (all 8 of those remain the pre-existing public-vacancy functions), neither `function_search_path_mutable` finding is ours (both are `usage_cost_events` triggers; all three new functions pin `search_path = public`), and no new ERROR-level finding was introduced.
- **Pre-flight, before apply:** no version collision, `journal_entry_tasks` absent, no conflicting function names, `work_tasks` present (0 rows), `journal_entries` 36 rows.
- **Reproducible proof:** `scripts/db-proof/journal-task-evidence-link.sh` — 53 assertions, all green, against a real PostgreSQL server as two workers, a manager, an outsider in another org and anon, with the helper functions and journal/work_task policy predicates copied verbatim from production and the grants matched to production `role_table_grants`. Covers: anon and direct-write denial, idempotent linking, evidence + photo + confirmation surfacing with **no duplication**, non-leaking `not_found` (vs the genuine `not_allowed` when a worker tries to withdraw a *manager's* claim on their own entry), unlink preserving who/when/reason, re-link after withdrawal, hash-chain integrity, and the rollback refusing while live claims exist then dropping cleanly.
- **Rollback:** `supabase/rollbacks/20260819190000_journal_task_evidence_link_v1.down.sql` — proven in both directions. It **refuses** while any link has `unlinked_at is null` (destroying a live evidence claim is an owner data decision, not a rollback), and leaves the journal untouched when it does run.
- **Outstanding at time of apply:** the authenticated task → evidence workflow had **not** been browser-proven. The local Supabase stack cannot start in the agent environment (every container image blob CDN — Docker Hub and AWS ECR — returns 403 through the egress proxy), so the owner took the apply-first route in order to browser-prove on the live site. **PR #1212 was NOT merged on the strength of this apply.**

## Applied 2026-08-18 — public vacancy sitemap projection (job-board discovery train)

- **`20260818160000_public_vacancy_sitemap_v1.sql` — the crawler-discovery projection for the public job board. APPLIED TO PRODUCTION 2026-08-18** on prod `gorgitwvdzxbnaxhrsrw`, under the owner directive of the same day ruling that job supply must be publicly discoverable **and indexable**, with anonymous callers receiving a safe projection only — the same ruling that authorised `20260818140000`.
- **What it changes:** ONE new read-only `SECURITY DEFINER` function, `list_public_vacancy_sitemap_v1(p_limit integer, p_offset integer)`, returning exactly `id` and `last_modified`. **ZERO** tables, columns, policies, triggers or indexes; **ZERO** existing objects modified; **ZERO** DML. Paired rollback drops the function; the `/jobs-sitemap.xml` route then degrades to a valid empty sitemap rather than erroring.
- **Verified post-apply, as anon:** `prosecdef = true`, `has_function_privilege('anon', …) = true`, and crucially `public_in_acl = false` — the ACL reads `{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres}` with no bare `=X` default PUBLIC entry, so the 2026-07-22 P0 idiom is not present. Shard arithmetic proven end to end against live data: 39,241 live ads → 8 shards → last shard 4,241 rows → 0 rows past the end (7×5000 + 4241 = 39,241 exactly).
- **ORDERING — THIS APPLY CAME BEFORE THE MERGE, WHICH INVERTS THE LESSON RECORDED FOR PR #1186 BELOW. Recorded plainly because it matters.** That lesson ("merge first; applying before merge is what blocked PR #1185 on a live catalog gate") was learned on a migration that changed an EXISTING function body, so it added no allowlist entry. A **NEW anon-reachable** function has no green ordering at all, because `check-anon-secdef-allowlist` fails in both directions: condition 3 fails while the allowlist entry exists without the production function (so the PR cannot go green before the apply), and condition 1 fails while the production function exists without the allowlist entry (so every other branch fails between the apply and the merge). The entry and the function must land together, and across two repositories of truth they cannot. The window between this apply and the merge of PR #1190 is the unavoidable cost; it was kept as short as possible, and any other open PR that ran Quality Gates inside that window will show a condition-1 failure until it rebases onto the merged main. **This is a real property of the gate, not a one-off slip — the next new anon-reachable function will hit it again.**

## Applied 2026-08-18 — canonical work-time truth (owner ruling 2026-08-18)

- **`20260818150000_journal_canonical_work_time_v1.sql` — the Work Journal's own metrics become the canonical work-time source. APPLIED TO PRODUCTION 2026-08-18** under the owner ruling of the same day ("TIMESHEET / WORK HOURS CANONICAL TRUTH": `journal_entry_metrics` is canonical; do NOT create a second hours truth to populate `journal_entry_work_items`). Production ledger row: version **`20260818115229`**, name **`journal_canonical_work_time_v1`** (apply-time-as-version drift again — match on name). Prod `gorgitwvdzxbnaxhrsrw`. Merged to `main` as **`0c5d8e12`** (PR #1186) BEFORE the apply — deliberately, because applying before merge is what blocked PR #1185 on a live catalog gate.
- **What it changes:** ONE function body (`timesheet_compute_lines_v1`), a re-assertion of that function's already-reviewed REVOKEs, and two `COMMENT`s. **ZERO** tables, columns, policies, triggers or indexes; **ZERO** existing objects otherwise modified; **ZERO** DML at apply time. Paired rollback restores the v1 body and states plainly that rolling back returns every timesheet to 0 lines.
- **The defect it closes:** the function derived its lines from `journal_entry_work_items` — 0 rows and **0 lifetime inserts**, no writer in any migration or any TypeScript path — so a timesheet could only ever be empty, and the workload strip reported 0 h for workers who had recorded hours. Three different computations disagreed about the same day (0 h / 5 h / 9 h on entry `3c7d80e3`). Full analysis: `docs/audit/journal-canonical-work-time-v1.md`.
- **Integrity of the apply, recorded honestly:** the SQL submitted through MCP had the function body's inline `--` comments stripped relative to the repo file. The **logic is byte-identical** — comment-stripped, whitespace-normalised md5 `486999b03adad14aafbea793de1c951b` computed independently on the deployed `prosrc` and on the repo file's `$$…$$` body. The repo file (LF-SHA256 `eae2f352abacc3fc452fcdcc1ddf6e3516ca5cfddb100ba417f12a0f62e7024b`) therefore reproduces the deployed function exactly; only comments differ. No second ledger row was added to "fix" this — a cosmetic re-apply is precisely the follow-up-row habit that created the parity mess closed the same day.
- **Post-apply readback (VERIFIED_PRODUCTION, same session):** body md5 `35bde83c…` → `1e239c0d…`; `reads journal_entry_work_items` **true → false**; `reads journal_entry_metrics` true; `security definer` + `search_path=public` preserved; ACL **unchanged** at `{postgres=X/postgres}` — PUBLIC 0 grants, anon 0, authenticated 0, `has_function_privilege` false for both roles; both COMMENTs set; `journal_entry_work_items` still **0 rows / 0 lifetime inserts** (nothing was populated); `timesheets` still 0 rows (zero unintended DML). The deployed function returns the canonical envelope with `"source": "journal_entry_metrics"`.
- **What the apply does NOT prove, stated plainly:** no org timesheet can be non-empty in production yet, because all four entries carrying work time sit on **personal (org-less) engagements** and `timesheets.organization_id` is `NOT NULL`. Line production was proven read-only on real evidence (9 real lines where the old code produced 0). This is a usage gap, not a code defect — owner question **U-11**.


## Applied 2026-08-18 — public vacancy preview v1 (owner directive 2026-08-18 §5)

- **`20260818140000_public_vacancy_preview_v1.sql` — the ANONYMOUS PROJECTION of the imported job supply. APPLIED TO PRODUCTION 2026-08-18** under the owner's directive of the same day ("jobs must be publicly discoverable; anonymous users must NOT receive the complete vacancy"). Production ledger rows: **`public_vacancy_preview_v1`** and the follow-up **`public_vacancy_preview_v1_revoke_public`**. Prod `gorgitwvdzxbnaxhrsrw`.
- **What it creates:** three read-only SECURITY DEFINER functions and nothing else — `search_public_vacancy_previews_v1`, `get_public_vacancy_preview_v1`, `count_public_vacancies_v1`. **ZERO** tables, columns, policies, triggers or indexes; **ZERO** existing objects modified; **ZERO** DML at apply time. Paired rollback drops exactly the three functions and deletes no row.
- **The restriction is a PROJECTION, not a widened policy.** `public_vacancies` RLS is untouched: it still carries exactly one policy, `public_vacancies_read_active`, SELECT for `authenticated` only. The safe columns are enumerated in each function's `RETURNS TABLE` clause, so employer identity, homepage, country, region, city, coordinates, application URL, full description and the compensation note cannot leak through HTML, RSC, JSON, metadata, OpenGraph, JSON-LD, sitemap or an error response.
- **Post-apply readback (VERIFIED_PRODUCTION, same session, as the `anon` role):** direct `select from public_vacancies` → **`42501 permission denied`** (the table stays sealed); `search_public_vacancy_previews_v1('undersköterska')` → 3 rows of the safe projection, `total_count` 582; `count_public_vacancies_v1()` → **38,142 active / 7,571 distinct employers / last refresh 2026-08-18 05:44 UTC**. Lifecycle gate proven by id: a **withdrawn** ad → 0 rows, an **expired** ad → 0 rows, a **live** ad → 1 row.
- **A defect was introduced and fixed inside the same session, recorded honestly:** the first apply used a bare `grant execute … to anon`, which leaves the DEFAULT PUBLIC EXECUTE grant in place — the exact 2026-07-22 P0 idiom. Production ACLs read `{=X/postgres,…}`. The follow-up migration revoked PUBLIC and re-granted the two named roles; ACLs now read `{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres}` with **no `=X` entry**. All three signatures are registered with written contracts in `apps/web/lib/security/anon-secdef-allowlist.ts`, so `scripts/check-anon-secdef-allowlist.mts` (conditions 1, 4 and 6) covers them from here on.
- **Attribution / licence note for the owner:** `attribution_code` IS returned, because the source licence's attribution obligation applies wherever the content is displayed. Today's only provider is a national employment service, so attribution makes the source — and therefore the country — inferable even though no country column is ever returned. This is a licence obligation in tension with the "no country" rule and was resolved in favour of the legal obligation; the remedy, if the owner prefers otherwise, is a product decision about which sources may appear anonymously.

## Applied 2026-08-13 — notification event types v2 (V8 owner decision A)

- **`20260813100000_notification_events_v2_types.sql` — `event_type` allowlist grows by `booking_withdrawn` and `engagement_ended`. APPLIED TO PRODUCTION 2026-08-13 under the owner's conditional V8 approval.** Production ledger row: version **`20260813072402`**, name **`notification_events_v2_types`** (apply-time-as-version drift — match on name). LF-normalized SHA-256 of the applied file: migration `e39f586e…`, rollback `8a4e7948…`, both from `origin/main` `77828e37` with a clean worktree.
- **BEFORE readback:** v1 constraint (7 types), 0 rows, 2 policies, authenticated-only grants, 7 constraints. **AFTER readback:** constraint carries exactly the 9 types, rows still 0 (zero unintended DML), policies/grants/constraint-count unchanged. Dependency proof: v1 table + constraint name existed (ledger `20260813065236`). Rollback restores the v1 list; at 0 rows its cost is zero.
- **Emitters wired the same day:** every withdraw success path notifies the WORKER; ending an engagement notifies the COUNTERPARTY of the server-derived actor side; labels in all 11 catalogues; the `engagement_ended` copy is deliberately neutral about visibility (F2 — a notification may not claim what it has not measured), enforced by `lib/guards/notification-v2-emitters.test.ts`.

## Production data cleanup 2026-08-13 — the four QA-synthetic rows (V8 owner decision 3, STRICTLY BOUNDED)

- **Owner-approved bounded delete, executed 2026-08-13.** Before: `booking_requests` = 2 (both `[QA-SYNTHETIC] testinis pasiulymas - NEREAGUOTI`, ids `88a43ead-…` accepted / `435488f2-…` proposed), `customer_requests` = 19 of which 2 QA (`02684b8a-…`, `6689f801-…`, titles `[QA-SYNTHETIC - nereaguoti / test]`). Provenance proven from the rows themselves; all children (4 `booking_request_events`, 1 `demand_shortlist`, 1 `demand_interest_signals`) belonged to the same 2026-08-06 #1042 QA journey — same QA worker `2b7213f7-…`, same evening, attached ONLY to the QA parents; all FKs `ON DELETE CASCADE`.
- **The DELETE carried the QA marker in its own predicate** (`note like '[QA-SYNTHETIC]%'` / `title like '[QA-SYNTHETIC%'`) so a mistyped id could not remove a real row. One transaction: `bookings_deleted = 2`, `requests_deleted = 2`.
- **After (VERIFIED_DB):** `booking_requests` = **0**, `customer_requests` = **17 (all real)**, QA markers left in either table = **0**, orphaned children = **0/0/0**, unrelated data untouched (`journal_entries` 36, `workers` 36, `company_worker_engagements` 0). Traction counts are now clean: any non-zero booking from here on is real traffic.

## Reconciled 2026-08-13 — privacy_request_intake was ALREADY APPLIED (ledger doc gap, closed)

- **`20260706150000_privacy_request_intake.sql` — `submit_privacy_request_v1` (data-export / account-deletion intake). DISCOVERED APPLIED in production since 2026-07-06** — production ledger row version **`20260706160157`**, name **`20260706150000_privacy_request_intake`** — but never recorded in THIS document, and the 2026-08-13 trust audit consequently mis-reported the deletion-request path as "not accepted in production" by grepping this doc instead of probing `supabase_migrations.schema_migrations`. The lesson is the method: **this document is a secondary record; the production schema_migrations table is the truth.**

  **Re-verified byte-identical on 2026-08-13 (V8 owner decision 2):** deployed body md5 `99636c98902af0211eec3c4b46febf3f`, length 1543 — exactly the repo migration's `$$…$$` body. SECURITY DEFINER with `search_path=public` pinned; EXECUTE granted to `authenticated` (+ owner) only — anon/public revoked. Self-only insert (`profile_id := auth.uid()`), type allowlist (`data_export` / `account_deletion`), note bounded 500, open-request cap 3. Requester read isolation via `customer_requests_select` (`profile_id = auth.uid() OR is_admin() OR has_org_demand_access(organization_id)`), and `has_org_demand_access(NULL)` measured **false** — privacy rows (org NULL) are invisible to org readers. `customer_requests` privacy-marked rows in production today: **0** — the path works and simply has not been used.

## Applied 2026-08-13 — durable notification events (V8 owner decision 1)

- **`20260810070000_notification_events_v1.sql` — durable per-recipient notification events. APPLIED TO PRODUCTION 2026-08-13 under the owner's explicit V8-continuation approval ("APPROVED ... TIK jeigu ... byte-identical ... visi safety gates GREEN").** Production ledger row: version **`20260813065236`**, name **`notification_events_v1`**, prod `gorgitwvdzxbnaxhrsrw`. Ledger drift as documented three times before: production stamps APPLY TIME as `version` — match on `name`. Exactly one ledger row added.

  **Pre-apply gates, each verified GREEN the same day on `origin/main` `7669c61a`:** LF-normalized SHA-256 `c71a3b18…` (migration) and `d6230765…` (rollback) matched the gate doc exactly; comment-stripped executable body `2391723f…` matched; RLS decision read from the executable body (anon: no grant, no policy; authenticated: SELECT own + UPDATE of the `read_at` column only, both policies keyed `recipient_profile_id = auth.uid()`; INSERT deliberately not granted — service_role is the only writer); idempotency `(recipient_profile_id, dedupe_key)` UNIQUE; metadata bounded 2 KB with code-side allowlist; 112 notification tests GREEN locally (`lib/notifications/` 64 + notification guards 48, including the #1125 href guard).

  **Post-apply readback (VERIFIED_DB, same session):** table exists; `relrowsecurity = true`; **0 rows** (zero unintended DML); exactly 2 policies (`notification_events_select_own` r / `notification_events_mark_read_own` w, both authenticated-only); anon holds **no** table or column grant; authenticated table grant = SELECT only; the only UPDATE column grant is `read_at`; 4 indexes; 1 unique constraint. Rollback remains `drop table if exists public.notification_events` — reversible by construction.

  **Retention note, stated honestly:** the table has no automatic retention; rows persist until a future owner-approved retention policy. This is the gate-approved shape (append-only), not an oversight.

> Human-readable record of migrations **actually applied to prod**
> (`gorgitwvdzxbnaxhrsrw`), who approved each, and what it did. Source of truth
> for "is it live" is always the Supabase ledger (`supabase_migrations.schema_migrations`)
> + this file. Migrations are applied **manually via Supabase MCP `apply_migration`**
> — there is no automated apply step, and `supabase db push` is never used (the
> repo filenames don't match the ledger versions). See
> `docs/CONVERGENCE_CHANGELOG.md §3` and PLATFORM_DOCTRINE §16.
>
> **Naming note:** the repo filename (`YYYYMMDDHHMMSS_*` per §16) and the ledger
> `version` differ for everything applied via MCP `apply_migration` — the tool
> stamps its own apply-time timestamp. Both identify the migration by `name`.
>
> **⚠️ COVERAGE BOUNDARY (added 2026-08-07).** This file has never stated from
> which date it claims completeness, so "no row here" has meant two different
> things at once. Reconciled against production on 2026-08-07
> (`docs/audits/APPLIED_LEDGER_FULL_RECONCILIATION_2026-08.md`, 190 repo files ×
> 187 prod rows, read-only):
>
> * **After `20260720190000`** — this file is expected to be COMPLETE. An absent
>   row is drift and should be investigated. (Three such gaps were found on
>   2026-08-07 and are recorded below.)
> * **`20260702130000` … `20260720190000`** — the 26-migration drift window
>   documented below. 19 remain unwritten; the notice, not this boundary, is
>   their record.
> * **Before `20260702130000`** — **63 applied migrations have no row here** and
>   never did. This file does NOT claim completeness for that era. Absence
>   proves nothing; query production.
>
> **Matching a migration is name-based, and one name is currently ambiguous:**
> `company_memberships_v1` exists as TWO repo files — `20260714210000_*` (DRAFT,
> never applied) and `20260806090000_*` (applied, prod `20260805195716`). A
> name-based check reports the draft as applied. See the reconciliation §4.

---

### ✅ APPLIED TO PROD — `20260809120000_can_view_worker_booking_engagement_v1` (#1097, GDPR identity-disclosure predicate)

| Field | Value |
|---|---|
| Applied | **2026-08-12** via Supabase MCP `apply_migration` (`{"success":true}`). Never `db push` |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260812214302`, name `can_view_worker_booking_engagement_v1` (match on `name` — prod stamps APPLY TIME as `version`, the documented drift) |
| PR | **#1097**, branch `feat/cc/can-view-worker-booking-engagement-v1`, squash-merged as main **`ae556355`** (from `343d8957`) |
| Owner gate | **TWO-STAGE, and the distinction matters.** Train v6.3 §3 approved only the PREPARATION: the widening "MUST NOT be blindly applied in its previous disclosure state" and could be merged/applied only once C1/C2a/C2b held. Those shipped in `520cfcf1` while the migration stayed deliberately UNMARKED. Train v6.4 §1 "OWNER APPROVAL A" then granted the marker outright, scoped to this migration only; it was added in commit `aca4e5e0`, the same commit that recorded the decision |
| Checksums | migration file sha256 `142c78d7…`; comment-stripped executable sha256 `a55c22d7…` (62 lines) |

**What it does**: ONE `create or replace function public.can_view_worker(uuid)`.
The applied `20260711130000` body is preserved and exactly one OR-branch is added
to the legitimate-interest arm — an ACTIVE `company_worker_engagements` row whose
company the caller owns. No table, column, index, constraint, trigger or policy
added or changed. **Zero DML.** The three `revoke`/`grant` statements re-state the
existing posture rather than widening it.

**Why it was needed**: the database was already HALF-disclosing. The applied
`list_booking_engagement_workers_v1` (prod `20260723182516`) is SECURITY DEFINER
and already hands the engaging company owner `display_name` and `profile_id`
under exactly these three conditions, bypassing `can_view_worker`. The RLS
predicate contradicted a disclosure the database performs; this makes them agree
and extends it to the professional-summary tables.

**PRODUCTION READ-BACK (verified, not asserted).** Before → after:

| Property | Before | After |
|---|---|---|
| body md5 (whitespace-normalised) | `74b4a804…` | `ef27b2ff…` |
| body length | 1196 | 2348 |
| `company_worker_engagements` branch | **false** | **true** |
| consent arm (`worker_profile_discoverable`) | intact | **intact** |
| roster / `engagement_contexts` / `project_worker_assignments` arms | intact | **intact** |
| `stable`, `security definer` | yes | **yes** |
| ACL | — | `postgres=X/postgres`, `authenticated=X/postgres` — **anon and PUBLIC hold NOTHING** |
| policies still bound | — | `workers_select`, `worker_skills_select`, `worker_professions_select`, `worker_languages_select` |

`owns_company` was re-read from production and is caller-bound
(`companies.profile_id = auth.uid()`), which is what confines the new branch to
the single company holding that engagement.

**WHAT WAS NOT PROVEN, STATED PLAINLY.** The per-role behavioural proof —
unrelated employer, sibling company, ENDED engagement, withdrawn-consent
subject, worker self-access — was **NOT executed**. The branch ships
`scripts/db-proof/can-view-worker-booking-engagement.sh`, which spins up a
throwaway Postgres and runs the real migration and rollback verbatim under
`set local role authenticated`; the harness could not be started in this session
(container creation refused by the harness permission classifier, and routing
around that refusal is forbidden). Production cannot substitute: it holds
**0 rows in `company_worker_engagements`**, so every branch evaluates false and
no behavioural signal exists there. The narrowness above is therefore proven
STRUCTURALLY (predicate text + `owns_company` body + ACL + policy bindings),
not behaviourally. **Running that harness is the top follow-up.**

**Rollback**: `supabase/rollbacks/20260809120000_can_view_worker_booking_engagement_v1.down.sql`
restores the `20260711130000` body verbatim. Not executed.

---

### ✅ APPLIED TO PROD — `20260808150000_caller_manages_worker_engagements_v1` (#1095, beta-audit P1 defect A1)

| Field | Value |
|---|---|
| Applied | **2026-08-12** via Supabase MCP `apply_migration` (`{"success":true}`). Never `db push` |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260812180224`, name `caller_manages_worker_engagements_v1` (match on `name` — the drift documented above recurs: prod stamps APPLY TIME as `version`) |
| PR | **#1095**, branch `fix/cc/caller-manages-worker-engagements`, squash-merged as main **`9e20f1b4`** (from `1d16912d`) |
| Owner gate | "**#1095 = APPROVED YES**", public beta completion train v6.2 directive, 2026-08-12. The `@human-gate-approved` marker was added in the SAME commit that recorded the decision (`f7705f05`), never on agent initiative |
| Checksums | migration file sha256 `df8019bd…2d80a`; comment-stripped executable sha256 `aac4b753…6d7f6` (102 lines, `begin;` → `commit;`) — the executable portion is what was applied, verbatim |

**What it does**: three `create or replace function` bodies, no schema change.
(1) NEW `caller_manages_worker_by_roster(uuid)` — the pre-existing roster rule
under an honest name. (2) `caller_manages_worker(uuid)` — delegates to the
helper OR an ACTIVE `company_worker_engagements` row for a company the caller
owns (the A1 fix). (3) `assign_worker_to_project(text,text)` — restores the
`caller_has_booking_engagement_for_project` OR-branch that W11's
`20260804120000` silently reverted, bound to `by_roster` (NOT the widened
predicate) so engagement authority cannot leak to a sibling company's project.
No table, column, index, constraint, trigger or policy added/changed. **Zero DML.**

**The two claims a reviewer cannot check by eye were proven MECHANICALLY, not asserted.**
Both "body preserved from the APPLIED migration" claims were verified BEFORE
merge by comparing comment-stripped, whitespace-normalised md5 of the repo file's
function bodies against production `pg_proc.prosrc`:

| Claim | Digest | Result |
|---|---|---|
| `caller_manages_worker_by_roster` body == pre-apply `caller_manages_worker` | `0595bf33df9029f9aea83b7db4d61488` (303 chars) | **EXACT MATCH** |
| `assign_worker_to_project` body, with the ONE new auth clause reverted, == prod | `58b6d2f458466d39212dd200bb38dc77` (1190 chars) | **EXACT MATCH** |

So the migration provably changes exactly one authorization line in
`assign_worker_to_project` and nothing else in that body — W11's
completed-project guard included.

**Pre-apply checks (read-only, immediately before, all as the header predicted)**:
`caller_manages_worker` mentions `company_worker_engagements` → **false** (the
A1 defect still live); `caller_manages_worker_by_roster` → **0 rows** (name
free); `assign_worker_to_project` mentions
`caller_has_booking_engagement_for_project` → **false** (W11's revert still
live); `caller_has_booking_engagement_for_project` existed with **0 callers**
(orphaned SECURITY DEFINER function). Policies on
`workers`+`worker_skills`+`worker_professions`+`worker_languages` = **9**.
`company_worker_engagements` = **0 rows**. `worker_absences` at
`status='requested'` = **0 rows**.

**Post-apply verified by production read-back (not inferred)**:
`caller_manages_worker` now delegates to `by_roster` AND carries the engagement
branch, and does NOT re-inline `company_workers`/`agency_workers`.
`caller_manages_worker_by_roster` normalised md5 = **`0595bf33…`** — byte-for-byte
the pre-apply `caller_manages_worker` body, so the roster rule survived
verbatim. `assign_worker_to_project` carries the project-bound helper AND still
carries W11's `Project is completed` guard, and does NOT reference
`company_worker_engagements` directly. All three: `prosecdef=true`,
`search_path=public` pinned, ACL exactly `postgres=X | authenticated=X` — no
`PUBLIC`, no `anon`. **Policy count unchanged at 9**; total public policies 255,
tables 139. `company_worker_engagements` still **0 rows** and
`project_worker_assignments` still **2 rows** — zero DML confirmed.
`caller_has_booking_engagement_for_project` caller count **0 → 1**: the orphaned
bridge is reconnected, which is the measurable proof of Problem 2's fix.
`can_view_worker` still has NO engagement branch — #1097 correctly NOT applied.

**⚠️ HONEST GAP — the per-role BEHAVIOURAL proof was NOT executed.**
`scripts/db-proof/a1-caller-manages-worker-engagements.sh` (which measures
engaged-employer authority, SIBLING-company isolation, UNRELATED-employer
refusal, ENDED-engagement revocation, private-reason protection and worker
self-access, BEFORE→AFTER→ROLLBACK→RE-APPLY against a throwaway Postgres) could
not run: the sandbox classifier denied the Docker invocation. It was NOT run
against production, and no test rows were created in production.
**The exposure of that gap is bounded to zero.** Production holds **0
`company_worker_engagements` rows**, so the new OR-branch is `exists(<empty>)`
for every caller — it grants authority to nobody today, and cannot until a
worker accepts a booking. What IS proven is the structure (above) and the
static branch-narrowness guards in
`apps/web/lib/guards/caller-manages-worker-engagements.test.ts`. Running the
DB proof remains the outstanding verification for this migration.

---

### ✅ APPLIED TO PROD — `20260809160000_public_vacancy_persistence_v1` (#1107, real-supply foundation)

| Field | Value |
|---|---|
| Applied | **2026-08-09** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260809175828`, name `public_vacancy_persistence_v1` (match on `name`) |
| PR | **#1107**, branch `feat/cc/real-beta-train-v1`, applied from exact HEAD `dbdbeb29` |
| Owner gate | "ARCHITECTURE APPROVED" decision 2026-08-09 (conditional on a 9-point re-verification; ALL NINE conditions verified immediately before apply), recorded in `docs/human-gates/public-vacancy-persistence-gate.md`. Migration sha256 `00d9cd87…f3143`, rollback `c91fbe75…5aa6a`, comment-stripped executable sha256 `c7e99bea…c4ddb6`. Marker covers exactly two findings (`grant-or-revoke`, `alter-drop-policy`) — the first draft's `rls-to-anon`/`grant-anon-public` findings were REMOVED (anon grant deleted), not approved |

**What it does**: creates the two-table floor under the already-complete vacancy pipeline — `public_vacancies` (canonical external public-employment-service ads) and `vacancy_import_cursors` (per-provider/channel checkpoint + health). NO function, NO extension, NO trigger, NO `CREATE OR REPLACE`, NO DML, no FK to any platform-identity table.

**Pre-apply checks (all 9 owner conditions, immediately before)**: PR head `dbdbeb29` = local HEAD, main unchanged `0d8de71d`, MERGEABLE; checksums byte-identical to the gate record; DDL surface = 2 tables + 6 indexes + 1 SELECT policy only; no source activation in the diff; no import caller in the diff; `anon` present only in REVOKE lines; governance `arbetsformedlingen` still `activation: "owner_review"`; kill switch fail-closed (`provider_disabled` when unset); CI green incl. `migration-safety`.

**Post-apply verified (read-back, not inferred)**: both tables exist with **0 rows**; RLS enabled on both; `public_vacancies` grants = exactly `authenticated:SELECT` (anon: none), 1 policy; `vacancy_import_cursors` = 0 policies, 0 anon/authenticated grants. **Zero imports occurred and none can occur**: source governance stays `owner_review` and `VACANCY_SOURCE_ARBETSFORMEDLINGEN_ENABLED` is unset in production. Activating any source is a SEPARATE owner decision.

---

### ✅ APPLIED TO PROD — `20260807140000_booking_engagement_org_resolution_v1` (#1047, the beta P0)

| Field | Value |
|---|---|
| Applied | **2026-08-08** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger name | `booking_engagement_org_resolution_v1` (match on `name`) |
| PR | **#1047**, merged to main as `40c5bff1` |
| Owner gate | Beta-stabilization P0 decision 2026-08-08 (conditional on re-verification; condition met), recorded in `docs/human-gates/booking-engagement-org-resolution-gate.md`. Executable sha256 `da6ae1cd56abc5c382424452ddb5d3a737d429c103032c0e93f78dedeffcd8c2` — identical before/after the marker. Marker covers exactly three findings (`security-definer-function`, `grant-or-revoke`, `data-dml`) |

**What it does**: replaces ONE function body (`respond_booking_request_v3`) so an organization-stamped demand resolves its engagement company deterministically via `customer_requests.organization_id → organizations.legacy_company_id`; the NULL-org profile-singleton fallback is byte-preserved. Closes the live 2026-08-06 defect where the accepted booking `88a43ead…` minted nothing because its owner holds two companies.

**Pre-apply checks** (the migration's own list, run immediately before): `organization_id` column present (1), `company_worker_engagements` present, exactly one v3. Production coverage measured: 19/19 demands org-stamped, 0 company-orgs without a bound company, 0 dangling pointers (structurally impossible — FK without ON DELETE).

**Post-apply verified (read-back, not inferred)**: live v3 body contains the org-first branch (`v_demand_org` → `legacy_company_id`); SECDEF with pinned `search_path`; EXECUTE authenticated-only, anon false; **zero rows moved** — bookings 2, engagements 0, events 4, all identical pre/post. Apply-time DML: none (the classifier's `data-dml` finding matches the UPDATE inside the function body).

**Proof on record**: `scripts/db-proof/booking-engagement-org-resolution.sh` — **39/39** on a throwaway container, BEFORE phase reproducing the live defect against the production v3 first; incl. sibling-company isolation (S9), already_active (S10), and per-role RLS visibility (S11). Silence fix shipped in the same PR: `lib/booking/engagement-invariant.ts` + the admin project-truth section (9/9 behavioural guard, mutation-checked).

**Known open item, deliberate**: the historical booking `88a43ead…` remains accepted-without-engagement. The idempotent replay branch reports `already_recorded` WITHOUT re-running the engagement branch (by design), so the fix does not retroactively mint. Repair is a separate owner decision — classified NEEDS_OWNER_APPROVAL; the invariant surface shows it as a VIOLATION until decided. The paired rollback stays unexecuted.

---

### ✅ APPLIED TO PROD — `20260808120000_worker_absence_scheduling_view_v1` (W12 employer absence privacy)

| Field | Value |
|---|---|
| Applied | **2026-08-08** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger name | `worker_absence_scheduling_view_v1` (version/name apply-time drift — match on `name`, per the doctrine at the top of this file) |
| PR | **#1089**, merged to main as `ca3d0fa3` |
| Owner gate | Product-direction approval given 2026-08-08, recorded in `docs/human-gates/w12-absence-privacy-hardening-gate.md`. Migration sha256 `530c262c…917a7`, rollback `dfd7b275…2ca4`, comment-stripped executable sha256 `f544129d893386090f3bb2ce9ba7dd5a2d2f233714c5e6db3b2f445d29d9a1ad`. Marker covers exactly two findings (`grant-or-revoke`, `alter-drop-policy`) |

**Preflight (read-only, immediately before apply)**: `worker_absences` held **0 rows**, so the change could not affect a single existing record; the live `worker_absences_select` expression matched the pre-change form byte-for-byte; neither `20260808120000` nor `20260808130000` was in the prod ledger.

**What it does**: narrows `worker_absences_select` so a manager reaches the whole row only while `status = 'requested'` (the window in which the free-text note is what they are being asked to act on); adds the definer view `public.worker_absence_scheduling` exposing `id, worker_id, start_date, end_date, half_day, status` for **approved** absences, carrying `caller_manages_worker() OR is_admin() OR self` as its own predicate. Worker self-access and admin branches unchanged. Writes are untouched — request/review/cancel are SECURITY DEFINER RPCs.

**Post-apply verified (independent read-back, not inferred)**: the live policy now reads `… OR (caller_manages_worker(worker_id) AND (status = 'requested'::text)) OR is_admin()`; the view exists with **exactly** `id,worker_id,start_date,end_date,half_day,status`; grants are `authenticated:SELECT` plus the table owner's implicit set, and **`anon` holds nothing**.

**Accepted consequence (owner, explicit)**: a manager loses the ability to read the reason for an absence they have already approved. That is the intent of the minimum-necessary model, not a side effect.

**Not done / out of scope**: no data touched, no row created. The paired rollback stays unexecuted.

---

### ✅ APPLIED TO PROD — `20260807090000_org_owner_membership_seed_v1` (Finding-2 / M-P0-4 gap closure)

| Field | Value |
|---|---|
| Applied | **2026-08-06 17:36:50 UTC** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260806173650`, name `org_owner_membership_seed_v1` (version/name apply-time drift — match on `name`). Ledger 186 → **187**, exactly ONE row added |
| PR | **#1043** (`fix/fresh-organization-owner-membership-v1`, supersedes #1041 CLOSED) |
| Owner gate | **Finding-2 apply approval** (2026-08-06), reviewed HEAD `61b444bd`; binding comment-stripped executable sha256 `e4aebfb657122c663e1ee46a4d319988a0b77176d851cf7adc402dcd90e51668` identical pre/post marker (marker commit `9140405a` is comments-only). Migration sha256 (pre-marker) `f4e79346…0605c`, rollback `d6e3bec5…ec81c`. Marker covers exactly the four findings (`security-definer-function`, `grant-or-revoke`, `create-trigger`, `data-dml`) |

**Preflight (immediately before apply, post-#1040-merge)**: organizations 13, canonical 10, backfill-eligible EXACTLY 3 (QA-SYNTHETIC Alfa `9e4f4467` / Gama `3a2732d1` / Beta `d95280ac`), ambiguous 0, no-owner-evidence 0, active owner memberships 10, migration absent from ledger, seed trigger absent.

**What it does**: AFTER INSERT trigger `on_org_owner_membership_seed` on `public.organizations` — every new org atomically gets ONE `owner/active/org-create` membership (idempotent: live-tuple NOT EXISTS + ON CONFLICT DO NOTHING on `company_memberships_live_key`); fail-closed refusal of ownerless org INSERTs (`org_without_owner`, 23514); guarded one-time backfill (`backfill:organizations.owner_profile_id:v2`) with the §5 ambiguity guard (a different active owner → never written, NOTICE'd); post-condition raises unless zero unambiguous orphans remain. Definer function pins `search_path`; EXECUTE revoked from PUBLIC, anon AND authenticated.

**Post-apply verified**: active owner memberships **10 → 13**; exactly 3 v2-provenance rows; Alfa/Beta/Gama each hold exactly one active owner membership; zero duplicate live tuples; trigger present; SECDEF + pinned path confirmed; anon/authenticated EXECUTE = false; live fail-closed probe (rolled-back DO block): ownerless INSERT refused, 0 residue rows. **Zero business-row changes outside company_memberships** — organizations 13, companies 10, customer_requests 17, projects 5, booking_requests 0, engagement_contexts 52 (no employee converted), experience_records 0, billing 0/0, profiles 35: all identical pre/post. Security advisors: 0 ERROR, no new finding.

**Not done / out of scope**: no membership bootstrapped by hand, no QA row touched directly, no demand created pre-verification. The paired rollback (`drops trigger + function only, never membership rows`) stays unexecuted.

---

### ✅ APPLIED TO PROD — `20260806220000_stripe_multi_subject_v2` (M-P0-7 / Stripe TEST v2)

| Field | Value |
|---|---|
| Applied | **2026-08-06 15:31:28 UTC** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production ledger version | `20260806153128`, name `20260806220000_stripe_multi_subject_v2` (apply-time version drift — match on `name`). Ledger 185 → **186** |
| PR | **#1040** (`feat/stripe-test-multi-subject-v2-r1`, successor of #1035 per the blocked-force procedure; #1035 CLOSED superseded) |
| Owner gate | **Owner Decision S1** (2026-08-06, command §10) — conditions verified on HEAD `b9376d2e`: migration/rollback byte-identical to reviewed #1035 content (sha256 `fc9654c8…` / `da336d0e…`), suites 217/217, ratchets 189, no timestamp collision. Marker commit `83726345` scoped to grant-or-revoke, drop-constraint-bare, create-trigger |

**Preflight (immediately before apply)**: billing_customers **0**, billing_subscriptions **0**, payment_webhook_events **0**; `billing_subjects`/`stripe_webhook_events` absent; migration not in ledger — zero real billing rows anywhere, nothing to classify.

**What it does**: `billing_subscriptions.organization_id` (FK, on delete set null) + immutable `origin_organization_id` (no FK, trigger-captured); uniqueness remodel — the single `(owner_id, plan_key, provider)` constraint replaced by TWO partial unique indexes (personal scope WHERE origin IS NULL; organization scope WHERE organization_id IS NOT NULL) so one payer can hold Personal + org A + org B with the same plan key. TEST-only storage; enables NO payment by itself; RLS unchanged; no LMC object touched.

**Post-apply verified**: 2/2 columns, 3/3 indexes, capture trigger present, old constraint GONE, rows 0 before and after (**zero business-row changes**).

**Not done / out of scope**: no Stripe object created, no key configured, no checkout run, no Live anything. S2 (TEST env setup) is a separate owner step; the paired rollback stays unexecuted and needs its own decision once real TEST rows exist.

---

### ✅ APPLIED TO PROD — `20260806230000_experience_author_subject_v1` (W6 author/subject)

| Field | Value |
|---|---|
| Applied | **2026-08-06 13:56:49 UTC** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260806135649`, name `20260806230000_experience_author_subject_v1` (version/name apply-time drift — match on `name`). Ledger 184 → **185**, exactly ONE row added |
| PR | **#1037** (`feat/w6-experience-author-subject-model-v1`) |
| Owner gate | **Owner Decision W6-D1** (2026-08-06), reviewed HEAD `30691a60`; marker commit `266df613` changed comments only — comment-stripped executable sha256 `fd7c2b5ed2c16aec0e12b9b67fcbd3f3be1e75c781b7aefdf12fd9e73e731bb1` identical pre/post marker. Migration sha256 (pre-marker) `4389e15e…1cf202d`, rollback `5155e276…d353f97`. Marker covers exactly the three emitted findings (`security-definer-function`, `grant-or-revoke`, `data-dml`) |

**Preflight (re-verified immediately before apply)**: `experience_records` **0**, `experience_responses` **0** (the approval's zero-row condition held — no newly appeared rows to classify); witnesses bookings 0 / engagements 46 / memberships 10 / projects 5 / profiles 32; merge-tree vs main `58d30738` clean; migration count main 187 + this ONE = 188; no `20260806230000` collision.

**What it does**: adds `author_side text not null default 'person' check (person|organization)` + `author_organization_id uuid references organizations(id) on delete set null` to `experience_records`; guarded backfill (**production no-op — 0 rows, 0 rows updated**); constraints `experience_records_author_side_shape` + `experience_records_org_no_self_review`; partial unique index `experience_records_one_org_author_per_interaction` (the organization speaks once per interaction) + `experience_records_author_org_idx`; replaces `submit_experience_record` (same signature) — org-scoped bookings resolve the worker's subject to the booking ORGANIZATION, employer-side org authorship requires LIVE `manages_organization()` (revoked manager refused, history immutable), author side derived server-side (not expressible by the client).

**Post-apply verified**: 2/2 columns, 2/2 constraints, 2/2 indexes present; RPC `prosecdef=true`, body carries the author-side derivation, the org-booking authority check and the org-subject inheritance; `has_function_privilege` — anon **false**, authenticated **true**; ALL business-row counts identical to preflight (0/0/0/46/10/5/32 — **zero rows rewritten**); security advisors: **0 ERROR**. Sentiment binary / no stars / no numeric score / no self-review / moderation-dispute separation / count-only consumption / anti-oracle behaviour: unchanged by construction (v1 regression proof 43/43 on identical SQL) — no numeric column exists on the table (proof 15).

**Proof package**: local db-proof 35/35 (`W6_AUTHOR_SUBJECT_DATABASE_MODEL_PROVEN`), v1 regression 43/43, rollback cycle (down → v1 restored + 43/43 → up → 35/35), browser e2e 9/9 + 4 chip screenshots (`docs/audits/evidence/premium-rebuild/w6-author-subject/`), full vitest 13843/13843. Gate doc: `docs/human-gates/experience-author-subject-v1-gate.md`.

**Not done / out of scope**: no experience row created during apply; no real users; production WRITE proof rides the separately-approved PROD_QA journey. Rollback (`…down.sql`) present, NOT executed — once real experience rows exist it needs its own owner decision (it drops the author-side classification).

---

### ✅ APPLIED TO PROD — `20260806200000_org_demand_spine_v2` (M-P0-6)

| Field | Value |
|---|---|
| Applied | **2026-08-06 09:24:29 UTC** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260806092429`, name `org_demand_spine_v2` (version/name apply-time drift — match on `name`). Ledger 183 → **184**, exactly ONE row added |
| PR | **#1029** — merged via its successor branch after this accounting commit; supersedes #1016 (CLOSED) |
| Owner gate | "CLOSE MULTI-ORGANIZATION STRUCTURAL TRAIN" (2026-08-06) §1/§4; reviewed HEAD `190240b1`; rebased onto post-#1032 main with migration AND rollback byte-identical (sha256 `732fa7ab…` / `64c59ead…`; comment-stripped executable `b3b5388e…` identical through the marker commit). Shared ratchet slot resolved: 186 → **187** after #1032 took 186 |

**Preflight (classified, not guessed)**: 17 customer_requests — ALL 17 owned by exactly-one-company+exactly-one-org owners (0 multi-company owners, 0 company-less owners, 0 ambiguous); 1 demand_shortlist (stampable via its demand); 0 booking_requests; kinds `agency_offer,company_request`, statuses `closed,draft,submitted`; pre-apply SELECT policies verbatim = the legs the migration re-creates; raw authenticated UPDATE grant on customer_requests confirmed (the surface the invoker-rights guard must catch); public RPC fingerprints `list_open_demand_for_workers` `0a34c1f8…`, `list_open_demand_for_agencies` `feecf625…`; migration absent from ledger.

**Backfill (actual = predicted)**: **17 demand + 1 shortlist + 0 booking** rows stamped; 0 rows left NULL of the eligible set; 0 ambiguous rows stamped. The only production rows changed by the apply are these 18 authorized attribution stamps.

**Post-apply verified**: 3 `organization_id` columns + 3 partial indexes; 5 triggers (3 guard + 2 inherit); 5 functions — `has_org_demand_access` / `submit_demand_request_v2` / `save_demand_draft_v2` SECURITY DEFINER + pinned search_path + anon revoked/authenticated EXECUTE, the two trigger fns granted to NOBODY; `demand_org_attribution_guard` **SECURITY INVOKER by design** (so `current_user` exposes the raw authenticated surface). Live proofs (role-played, read-only/refused-write): raw PATCH value→value rewrite **refused** (`organization_attribution_immutable`); a membership-less stranger reads **0** stamped demand rows; the demand owner's own leg intact. **Public marketplace contracts unchanged**: both RPC fingerprints identical pre/post. **Zero side effects outside the authorized stamps**: organizations/companies/memberships/engagements/projects/experiences/profiles/billing counts and fingerprints identical; audit_logs still 34; **no booking row created**. Advisors: **0 ERROR**; +3 WARN = exactly the three new authenticated callables under `authenticated_security_definer_function_executable` (intended design). Full behavioural matrix (two-context stamping, forged org refusal, inheritance, member exclusion, A↛B isolation, archive-then-drop rollback) proven 14/14 on the local stack — `docs/audits/evidence/multi-org-m-p0-6/mp06-two-org-actor-proof-output.txt`.

**Not done / out of scope**: no production demand inserted, no production QA users, no #1016 apply, no marketplace read widening. Rollback (`…down.sql`) present, NOT executed — archives all attribution into `demand_org_attribution_archive` before any column drop.

### ✅ APPLIED TO PROD — `20260806180000_membership_authority_widening_v1` (M-P0-4 consumer slice, DB side)

| Field | Value |
|---|---|
| Applied | **2026-08-06 09:02:58 UTC** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260806090258`, name `membership_authority_widening_v1` (version/name apply-time drift — match on `name`). Ledger 182 → **183**, exactly ONE row added |
| PR | **#1028** — merged via its successor branch after this accounting commit |
| Owner gate | "CLOSE MULTI-ORGANIZATION STRUCTURAL TRAIN" (2026-08-06) §1/§3; reviewed HEAD `47c7d818`; rebased onto `f24f55d8` with migration AND rollback byte-identical through the rebase (sha256 `b9c9e949…`, `38e9b055…`; comment-stripped executable `4f2650af…` identical before/after the marker commit) |

**Preflight**: `manages_organization` prosrc = engagement arm ONLY; `save_company_setup_v3` edit guard = creator ONLY; memberships 10 (all owner/active backfill, zero unexpected writes); 10 orgs / 7 companies (all 7 org-bound, 0 creator-less); migration absent from ledger; fingerprints org `4e788740…`, membership `024490f3…`, company `caa80f9e…`.

**Post-apply**: `manages_organization` carries BOTH arms (engagement + active membership owner/admin/manager/external_manager — `member` NEVER), SECURITY DEFINER, `search_path` pinned, anon EXECUTE false; `save_company_setup_v3` edit guard = creator OR active owner/admin membership on the bound organization, anti-oracle preserved, anon false. Live read-only role-play: a membership owner manages their org, a stranger is refused. **Edit-authority matrix 9/9 PASS** on the seeded local stack (transactional, rolled back — `docs/audits/evidence/multi-org-m-p0-4/authority-widening-matrix-proof-output.txt`): admin edits, manager refused (operations ≠ identity), member refused, stranger refused with the SAME `not_owner` as a missing row, creator compatibility intact, manages_organization matrix (manager yes / member no / stranger no). **ZERO business-row mutation**: every count and all three fingerprints identical before/after (audit_logs still 34); the data-dml finding is function-body statement text only. Advisors after apply: **0 ERROR**, 232 WARN + 2 INFO — identical to pre-apply. Rollback present, NOT executed (restores both originals verbatim).

**Not done / out of scope**: no production QA accounts, no company edits against real identities, no #1016, no seeding.

### ✅ APPLIED TO PROD — `20260806120000_company_membership_commands_v1` (M-P0-4 Slice 2)

| Field | Value |
|---|---|
| Applied | **2026-08-06 05:24:45 UTC** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260806052445`, name `company_membership_commands_v1` (version/name apply-time drift, SIXTH occurrence — match on `name`, never `version`). Ledger row count: exactly ONE row added |
| PR | **#1024** — merge follows this accounting commit |
| Owner gate | "OWNER DECISION — CLOSE MEMBERSHIP AUTHORITY, MERGE DURABLE WORKSPACE, CONTINUE M-P0-6/7/8" (2026-08-06) §1; approved reviewed HEAD `62303fb5c2487d29c82ab9c9cfbe3e50784dce13`. The PR was ALREADY based on the latest main `0f716b8d` (post-#1023) — no rebase occurred; the executable SQL transmitted to production is byte-identical to the reviewed package (comment-stripped executable sha256 `c296ece209ff4b801254769a6d66d1f043f045b7070658c604a7cc4ba6d958dc`, identical before and after the human-gate marker commit) |
| Migration sha256 (repo file) | pre-marker `f11b6094b9efbc7a7ea69041be3e7a13d2f7dd9762addb8045e29507a7a24cee`; with approval header `a4331e4903627976703fd0f22e6605a8024072b39ae2d4223a3b7612813a9c73` (comment-only change) |
| Rollback sha256 | `0efd134bebd5d18b615944e98eb268c2bc9acbf9a422e72e4d4b81fb405dd7c9` (present, NOT executed; drops only the functions — table and rows untouched) |

**Preflight (immediately before apply)**: `company_memberships` 10 rows —
all 10 `owner/active/source='backfill:organizations.owner_profile_id'`, 0
invited, 0 revoked, 0 non-backfill (NO unexpected production membership
writes); Slice 1 SELECT policy confirmed RECURSIVE in `pg_policy` (the
self-subquery defect — fail-closed over-restriction, no leak); all 7
command RPCs + `is_active_org_member` + `membership_actor_role_v1` +
`membership_my_invitations_v1` ABSENT; `validate_active_organization`
ABSENT (20260714210000 never applied to prod — the migration's
feature-detected §7c block correctly SKIPPED it); migration absent from
ledger (last row `20260805200417`); table grants authenticated=SELECT
only; fingerprints organizations `4e7874098367e836de8fe6512a5778d0`
(id+owner_profile_id), engagement_contexts
`b6048ea356592bfacffcb35bc2fa7269` (id+status, 46 rows), memberships
`024490f3797df7a581eebc817a47c9ea` (id+status+role); projects 5,
assignments 1, booking_requests 0, experience_records 0, profiles 32,
audit_logs 34, billing_subscriptions 0, subscriptions 0.

**Policy repair proof (the urgent defect this apply fixes)**: post-apply
`company_memberships_select` = `(profile_id = auth.uid()) OR
is_active_org_member(organization_id) OR is_admin()` — the self-subquery
is GONE. Live role-played proof (transaction-local `set_config('role',
'authenticated')` + `request.jwt.claims`, read-only): a real owner SELECTs
their own organization's memberships with NO recursion error (≥1 row); an
unrelated authenticated actor gets **0 rows** for that organization and
**0 rows** platform-wide. Invitee reads flow only through the
caller-scoped `membership_my_invitations_v1` (returns only the CALLER's
own invited rows).

**Post-apply RPC/grant verification**: exactly the 7 reviewed commands
exist (invite / accept / decline / cancel-invite / change-role / revoke /
leave) + `is_active_org_member` + `membership_my_invitations_v1` +
widened `belongs_to_organization` — ALL `prosecdef=true` with
`search_path=public` pinned; `has_function_privilege`: anon **false** on
all, authenticated **true** on all EXCEPT `membership_actor_role_v1`
(anon false AND authenticated false — internal helper granted to NOBODY).
`belongs_to_organization` prosrc verified to carry BOTH arms (active
engagement OR active membership; legacy owner arm of the policy
untouched). Last-owner trigger + `set_updated_at` still present on the
table. Tagged outcomes / audit / anti-oracle / replay / final-owner
behavior was proven by the 293-line actor-matrix db-proof on a throwaway
local stack (`docs/audits/evidence/multi-org-m-p0-4/slice2-actor-matrix-proof-output.txt`)
— production mutation RPCs were NOT invoked against real identities, per
the owner decision §5.

**Zero side effects (measured, not assumed)**: every preflight count and
all three fingerprints re-read IDENTICAL after apply — organizations
`4e788740…`, engagement_contexts `b6048ea3…`, memberships `024490f3…`
(10 rows, still all owner/active/backfill), audit_logs still 34 (zero
rows written by the apply), projects/assignments/profiles/billing all
unchanged. **ZERO business-row mutation at apply time** — the data-dml
finding lives inside the PL/pgSQL command bodies only, exactly as the
owner decision §4 records. Security advisors after apply: **0 ERROR**
(232 WARN + 2 INFO); every new callable appears ONLY under
`authenticated_security_definer_function_executable` (the intended
design); `membership_actor_role_v1` appears in NO advisor finding; no new
function is anon-executable.

**Known honest deviation**: the §7c widening of
`validate_active_organization()` did not execute because that function
does not exist in prod (its migration `20260714210000` remains
owner-gated/unapplied) — the widened definition ships in the repo file
and lands automatically whenever that family is applied. Not a blocker
for #1025: the durable-pointer column `profiles.active_organization_id`
is likewise absent in prod, so the pointer path #1025 uses must (and
does) fail closed to its cookie/server-validated fallback.

**Not done / out of scope**: no production invitations, no role
mutations, no QA accounts, no second production company, no engagement
conversion, #1016 untouched (superseded by the M-P0-6 v2 package), no
seeding. `migration-safety`: **GREEN [human-gated]** with all four
findings (security-definer-function, grant-or-revoke, alter-drop-policy,
data-dml) still visible as notices.

### ✅ APPLIED TO PROD — `20260806090000_company_memberships_v1` (M-P0-4 Slice 1)

| Field | Value |
|---|---|
| Applied | **2026-08-05 19:57:16 UTC** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260805195716`, name `company_memberships_v1` (MCP stamps apply-time versions — match on `name`) + completion entry `20260805200417`, name `company_memberships_v1_trigger_fn_revoke` — the §6 privilege closure (`revoke all on function company_memberships_protect_last_owner() from public/anon`) that the repo file carries in-place; applied minutes after the main body when the repo secdef guard surfaced the 20260722160000-closure gap. Privilege-tightening only, zero rows touched; anon AND authenticated verified unable to EXECUTE post-apply |
| PR | **#1023** — merge follows this accounting commit |
| Owner gate | "OWNER DECISION — APPLY COMPANY_MEMBERSHIPS V1 AND CONTINUE MULTI-ORG AUTHORITY TRAIN" (2026-08-05) §1; executable SQL byte-identical from reviewed package HEAD `cae1ff30` through the rebase onto post-M-P0-3 main `596eab7a` (git blob `a51710d3` unchanged) and through the human-gate commit (comment-only header change) |
| Migration sha256 (repo file, with approval header) | `5f0622fc8d6e1141a919e0a000a690f84a6b46c4da642d301e3f505faf40e51c` (canonical git-LF content at rebase: `b34cb8dc43af64e53a9ac61ae279f2e6fd7bf2b94ec0432b1a2e67c02da9d32c`) |
| Rollback sha256 | `49b6edc5a01e5b12458ed85fb26c84f5fd91e72ae5e576001d4697e78a21cd1b` (canonical git-LF; present, NOT executed; fails loudly once any non-backfill membership row exists) |

**Preflight (immediately before apply)**: 10 organizations, all 10 with
`owner_profile_id` (0 zero-owner, 3 profiles owning multiple orgs, 0 owners
without a profiles row); engagement_contexts = 10 `owner/active` + 36
`employee/active` + 0 manager-class + 0 ambiguous (46 total, fingerprint
`71ae52fddb00f5999c51b2ec91f05bae`); organizations fingerprint
`70a8a021e1b796801b7d80d0d202fc0a`; `company_memberships` ABSENT; no
function/trigger name conflicts; no ledger collision; `set_updated_at` +
`is_admin` present.

**Backfill classification & counts (actual)**: **10 rows total** — 10 ×
`owner/active` from `organizations.owner_profile_id`
(`source='backfill:organizations.owner_profile_id'`), **0** from
manager-class engagements (none exist in prod), **0 non-backfill rows**
(rollback window OPEN). **36 employee engagements EXCLUDED** — employment,
never governance. 0 organizations without an active owner membership.

**Post-apply**: table exists, RLS enabled; 3 expected indexes incl. PARTIAL
unique `company_memberships_live_key (organization_id, profile_id) WHERE
status IN ('invited','active')`; 2 triggers (`set_updated_at`,
`protect_last_owner`); exactly 1 policy, SELECT-only; anon has NO SELECT;
authenticated has SELECT and **zero write privileges**; organizations
fingerprint **identical** (`70a8a021…`), engagement_contexts fingerprint
**identical** (`71ae52fd…`, 46 rows), projects 5 / profiles 32 untouched —
zero side effects outside the new table. §5 invariants proof 10/10 PASS
(transactional, rolled back —
`docs/audits/evidence/multi-org-m-p0-4/slice1-invariants-proof-output.txt`).
Security advisors: **no ERROR findings**; the trigger function appears only
under the pre-existing SECURITY-DEFINER WARN classes and is not invokable
as an API (Postgres refuses direct calls to `trigger`-returning functions).
`migration-safety`: **GREEN [human-gated]** (security-definer-function,
grant-or-revoke, create-trigger visible as notices).

**Not done / out of scope**: no production invitations, no manual
memberships, no QA accounts, no engagement conversion, no Slice 2 RPCs (the
table has NO application write path yet — by design), #1016 untouched.

### ✅ APPLIED TO PROD — `20260805190000_save_company_setup_v3_multi_org` (M-P0-2)

| Field | Value |
|---|---|
| Applied | **2026-08-05 18:08:36 UTC** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260805180836`, name `save_company_setup_v3_multi_org` (MCP stamps apply-time versions — match on `name`) |
| PR | **#1021** — merge follows this accounting commit |
| Owner gate | "OWNER DECISION — APPLY AND MERGE M-P0-2" (2026-08-05) §1, bound to reviewed HEAD `15ff08a5`; executable SQL verified byte-identical through the guard-green + human-gate commits (comment-only header change) |
| Migration sha256 (repo file, with approval header) | `b73a9b7e86a3125e5f121710c9b5006a13980d51cc0a3bd2673079d14569ea3e` (at approved HEAD `15ff08a5` the same file was `873840861e5b90dee310b4062fc4f9d442225ed255ac1fbe6c1859b325ed09fc`; the applied copy differs only in the approval-header comment — executable statements verbatim) |
| Rollback sha256 | `b2dce53da559a4882c1fee2a0fd62834b6c5e8dd14745afba5564c129d7fb761` (present, NOT executed; drops v3 and restores the v1/v2 singleton bodies verbatim) |

**Preflight (immediately before apply)**: 7 companies; 25 profiles owning 0 /
7 owning 1 / **0 owning >1**; 0 duplicate `(profile_id, canonical legal_name)`
tuples; `save_company_setup_v3` ABSENT; v1 and v2 present exactly once
(legacy defs md5 `b24b98577368ffb347ef77920f691043`, grants = authenticated +
postgres EXECUTE only); `companies_profile_id_key` absent +
`companies_creator_canonical_name_key` present (M-P0-1 active); companies
fingerprint `b0b7e585286ca9a0c0d2aa44188d144e`; ledger tail `20260805171825`
(M-P0-1) — no collision.

**Post-apply**: v3 present exactly once, signature exactly as reviewed
(`p_company_id uuid, …, p_company_type text`), SECURITY DEFINER with
`search_path=public`; anon CANNOT execute v3/v2/v1, authenticated CAN;
v1 and v2 remain present, both carrying the `multiple_companies` fail-closed
multiplicity guard; companies fingerprint **identical**
(`b0b7e585286ca9a0c0d2aa44188d144e` — all 7 rows byte-unchanged, count 7);
**zero company rows changed**, no organization / membership / demand /
booking / engagement / project / experience / billing row touched (apply-time
SQL is DDL + grants only — the scanner-visible DML lives inside the plpgsql
bodies and runs only per-request). Security advisors: no ERROR findings; the
three functions appear only under the pre-existing WARN class
`authenticated_security_definer_function_executable` shared by every
authenticated RPC. `migration-safety`: **GREEN [human-gated]** with the three
approved findings (security-definer-function, grant-or-revoke, data-dml)
visible as notices.

**Not proven / out of scope**: no second production company was created; no
production QA account exists; production multi-company usage is NOT claimed —
schema-stage verdict is
`MULTI_ORG_CREATE_SECOND_ORGANIZATION_SCHEMA_ACTIVE_LOCAL_BROWSER_PROVEN`
(browser proof is the local evidence in
`docs/audits/evidence/multi-org-m-p0-2/`).

### ✅ APPLIED TO PROD — `20260805170000_multi_org_company_ownership_cap_removal_v1` (M-P0-1)

| Field | Value |
|---|---|
| Applied | **2026-08-05 17:18:25 UTC** via Supabase MCP `apply_migration` (`{"success":true}`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260805171825`, name `multi_org_company_ownership_cap_removal_v1` (MCP stamps apply-time versions — match on `name`) |
| PR | **#1019** — merge follows this accounting commit |
| Owner gate | Directive 2026-08-05 §3 "OWNER APPROVES M-P0-1 APPLY"; every condition verified (HEAD tree unchanged through rebase, no DML, no RLS/grant change, preflight matched, rollback viable, ratchet recounted to 182) |
| Migration sha256 (as reviewed/applied) | `62fb6bfb3ec0957a4961b6b5269ffce0d639948d190b8e497a2856e723971121` (applied copy differs only in the approval-header comment; executable statements verbatim) |
| Rollback sha256 | `a9fd3b337b4326a9f862da97a48dce82aa0645a10958e3938489d44a233382f3` (present, NOT executed; fails loudly once any profile owns two companies) |

**Preflight (immediately before apply)**: 7 companies, 7 distinct owners, 0
duplicate `(profile_id, canonical legal_name)` tuples, 0 profiles owning >1
company, 2 NULL `legal_name` rows (outside the partial index), constraint
present as `UNIQUE (profile_id)`, replacement absent, companies fingerprint
`2aa9903cc274a144b3ffad293d7e5f88`.

**Post-apply**: `companies_profile_id_key` ABSENT; partial unique index
`companies_creator_canonical_name_key (profile_id, lower(btrim(legal_name)))
WHERE legal_name IS NOT NULL` PRESENT; companies fingerprint **identical**
(`2aa9903c…` — all 7 rows byte-unchanged); policies md5, grants md5 and
`owns_company()` body md5 all **identical** before/after; organizations 10,
engagement_contexts 46, customer_requests 17, booking_requests 0, projects 5
— untouched. The migration's statements name only the companies constraint,
the new index and two COMMENTs; zero DML.

**What this does NOT claim**: no application behaviour changed — the
singleton writers (`save_company_setup*`, `complete_onboarding` company
branch, `getOwnCompany()`) still behave as before and are replaced in
M-P0-2/M-P0-3. No second production company was created; creating one before
M-P0-2 lands is owner-gated.

## OWNER DECISION 2b — display-name backfill ledger retention (recorded 2026-08-05)

The owner approved: **retain `public.worker_display_name_backfill_20260805`
for 90 days from production apply**, RLS enabled with zero policies (default
deny), never exposed to application clients, not dropped now.

- Apply date: **2026-08-05** (ledger `20260805155601`).
- Earliest eligible cleanup date: **2026-11-03** (90 days).
- Expected cleanup preflight (for the future owner-gated package): confirm no
  rollback of `20260805155601` is pending or contemplated; re-verify the 22
  ledger rows still match what was applied (`display_name_after` values still
  present on `workers` or legitimately user-changed since); confirm no open
  incident references the backfill; then `drop table` in a dedicated
  owner-gated migration with its own ledger row.
- Rollback implications: the ledger IS the backfill's reversal path — while
  it exists the backfill is exactly reversible (current-value-guarded); after
  the cleanup drop, reversal becomes impossible by design. Scheduling or
  executing the deletion now is explicitly out of scope.

### ✅ APPLIED TO PROD — `20260805090000_worker_display_name_write_path_v1` + `20260805090100_worker_display_name_backfill_v1`

| Field | Value |
|---|---|
| Applied | **2026-08-05 15:55:14 UTC** (write-path) and **15:56:01 UTC** (backfill) via Supabase MCP `apply_migration`, both `{"success":true}` |
| Method | Supabase MCP `apply_migration` (never `supabase db push`), strict order: write-path first, backfill second |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger versions | `20260805155514` name `worker_display_name_write_path_v1`; `20260805155601` name `worker_display_name_backfill_v1` (MCP stamps apply-time versions — match on `name`) |
| PR | **#1013 — NOT merged.** Owner approved the two migrations conditionally (Decisions 1+2, 2026-08-05); merge is a separate owner gate |
| Branch HEAD at apply | `d6046565` (rebased onto main `5e2a5458`) |
| Write-path sha256 (as reviewed / after marker) | `c41cdc5d0767…de5c8c6693` / `873eeb29dba9…a5308765be` |
| Backfill sha256 (as reviewed / after marker) | `e1e10f21ef49…7bfaaee06dfc78` / `6d55fc761e19…351babdadcd` |
| Function-body byte proof | prod `pg_proc.prosrc` md5 `8b8f0ae34bc6ec6deb249ef0463dd465` **identical** to the repo file's dollar-quoted body |
| Rollbacks (present, NOT executed, NOT authorised) | `supabase/rollbacks/20260805090000_….down.sql` (restores 0008 DO NOTHING verbatim — re-opens the defect) and `…090100_….down.sql` (ledger-driven, current-value-guarded — never reverts post-apply user edits) |
| Owner gate | Decisions 1+2 recorded 2026-08-05 in `docs/human-gates/worker-display-name-write-path-gate.md` with exact wording, reviewed sha256 and preflight counts; `-- @human-gate-approved` markers added to exactly these two files in the same commit |

**Applied-copy note.** The MCP-applied copies carry the full executable
statements verbatim; the write-path's prose header was abridged in the applied
copy (the repo file is canonical and its full audit header governs). The
function-body md5 above proves the semantic payload is byte-identical; the
backfill is DML whose effects are proven by exact counts below.

**What it did.** (1) Repaired `complete_onboarding`'s worker branch:
`ON CONFLICT (profile_id) DO NOTHING` → `DO UPDATE` with
`coalesce(excluded.…, workers.…)` for `display_name` and
`current_location_country`, explicit `updated_at = now()`. Single overload,
signature unchanged, anon EXECUTE revoked, authenticated-only, PUBLIC revoked
(verified post-apply). Zero data touched by migration 1 (workers state hash
`11add5b764d6664998dc7af31ab54402` identical before/after). (2) Backfilled
existing rows ledger-first from `profiles.full_name` / `profiles.country`.

**Production counts (authoritative).** Preflight (read-only, before apply):
32 profiles, 32 workers, 27 NULL `display_name` (blank-non-NULL 0),
24 with factual `full_name`, 19 name-eligible, 21 country-eligible,
0 conflicts, 5 rows already had a (conflict-free) nonblank `display_name`,
8 rows `updated_at`≠`created_at`, before-state hash `11add5b7…`. Post-apply:
ledger rows **22** (19 name-fills + 3 country-only rows whose existing names
were provably untouched), **19 names filled**, **21 countries filled**,
**8 residual NULL names** (= 27 − 19: no `full_name` to recover — nothing
invented), 0 conflicts after apply. Ledger table
`worker_display_name_backfill_20260805`: RLS enabled, **zero policies**
(default deny), holds exact BEFORE values for reversal.

**Not touched.** No organization/membership row, no engagement, no project,
no booking, no experience record — the two migrations' statements name only
`complete_onboarding`, `public.workers` (UPDATE-only) and the new ledger
table. Only these two migrations were applied; every other deferred migration
below remains deferred.

### ✅ APPLIED TO PROD — `20260804160000_booking_engagement_end_v2`

| Field | Value |
|---|---|
| Applied | **2026-08-04 19:09:40 UTC** via Supabase MCP `apply_migration`, name `20260804160000_booking_engagement_end_v2` (`{"success":true}`) |
| Method | Supabase MCP `apply_migration` (never `supabase db push`) |
| Production project | `gorgitwvdzxbnaxhrsrw` |
| Production ledger version | `20260804190940` (MCP stamps its own apply-time version — see the naming note above) |
| PR | **#1009 — NOT merged.** The owner approved the *schema* only; the application code that calls this function is still Draft and still `needs-human-gate` |
| Reviewed PR HEAD | `d2c4f6c86a6a68ff55ec0895945c75c25c601c28` |
| Migration sha256 (as reviewed) | `60939021e923bcbfb15a9f8baca923b8df828d54df0add980aec707f623415e2` |
| Migration sha256 (after the marker was added) | `4e19703cef93a2b0407fb3351cc5d8839cb98666c1b57fdac892645901c755f8` |
| Executable SQL sha256 (comments stripped, **identical both sides**) | `302341790ef78bc00de5a2f87f205d04c35e61d2f12128b053859e456ec00113` |
| Rollback | `supabase/rollbacks/20260804160000_booking_engagement_end_v2.down.sql`, sha256 `11454154b396f6963ba7726dd65c3e9a98d3cee7c7e810fb3be9de04ff7b4269` (unchanged) |
| Owner gate | Approved 2026-08-04 — `-- @human-gate-approved` added to the migration file, naming exactly three findings: `security-definer-function`, `grant-or-revoke`, `data-dml` |

> **THE FILE IS NOT YET ON `main`.** This row records a **production fact** that is
> true now and does not depend on PR #1009's merge decision. The migration file
> itself ships with that PR. Recording the apply only after the merge would leave
> production ahead of this ledger — the exact drift the notice below documents.

**Checksum note (why two migration hashes).** The owner approved the file at
`60939021…`, then instructed that the human-gate marker be added (§3 of the
approval). That is a **comment-only** delta and was verified statement-by-statement
before applying: with comments stripped, the approved file and the marked file
hash identically (`302341790e…`). The executable inventory is one
`CREATE OR REPLACE FUNCTION`, two `REVOKE`s, one `GRANT` and one `COMMENT`, naming
only `public.end_company_worker_engagement_v2`.

**What it did.** Created one `SECURITY DEFINER` function
`end_company_worker_engagement_v2(uuid)` returning a **tagged jsonb outcome**
(`ended` | `already_ended` | `not_found` | `conflict`). It supersedes
`end_company_worker_engagement_v1`, whose bare `boolean` `false` meant four
different things (no such row / not yours / not active / no row updated) — a UI
built on it could not tell "you may not do this" from "it was already ended", so
it would have had to guess. `search_path=public` pinned; `PUBLIC` and `anon` hold
nothing; `authenticated` holds `EXECUTE` alone; no `service_role` grant.

**Additive — v1 was NOT dropped.** PostgreSQL cannot change a function's return
type with `CREATE OR REPLACE`, and `end_company_worker_engagement_v1(uuid)` is an
object owned by applied migration `20260723120000`, whose paired rollback drops
it. Dropping and recreating it here would entangle the two rollbacks. v1 remains
in place, still granted, still owned by its own migration, and still has **zero**
application callers (guard-pinned). Its removal is a later, separate, owner-gated
decision.

**Zero business-row change — measured before and after, identical.**

| Table | Before | After |
|---|---|---|
| `company_worker_engagements` (total / active / ended / with `ended_at`) | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| `booking_requests` | 0 | 0 |
| `projects` | 5 | 5 |
| `project_worker_assignments` | 1 | 1 |
| `experience_records` | 0 | 0 |
| `audit_logs` | 34 | 34 |

**Nothing else moved.** Column set, RLS policies, indexes and table grants on
`company_worker_engagements` were fingerprinted before and after and are
byte-identical (`md5` compared, all `true`); RLS is still enabled; v1's definition
**and** ACL are unchanged. No engagement was ended, no `ended_at` written, no
`audit_logs` row created, no project or assignment or organization membership
changed, no experience record created, no auth / billing / Stripe row touched
(`auth.users` = 32, none updated in the apply window). **The function was never
invoked against a production row.**

**Security advisors (before → after).** Exactly one delta:
`authenticated_security_definer_function_executable` **213 → 214**, the new
function — the same WARN each of the other 213 SECURITY DEFINER RPCs already
carries. `anon_security_definer_function_executable` stayed at **4** (the anon
revoke worked) and `function_search_path_mutable` stayed at **2** (search_path is
pinned). **0** ERROR-level findings.

**migration-safety:** RED → **GREEN [human-gated]**, with all three findings still
recorded as approved notices. The gate script was not modified.

---

## ⚠️ RECONCILIATION 2026-08-07 — two MORE applied migrations were unrecorded, both AFTER the 2026-08-01 notice

**Ledger-integrity reconciliation, NOT a new apply. Nothing was applied,
changed, or migrated on 2026-08-07** — these rows only close record gaps found
by a read-only diff of all 190 repo migration files against production
`schema_migrations` (187 rows). Full method + classification:
`docs/audits/APPLIED_LEDGER_FULL_RECONCILIATION_2026-08.md`.

These two sit **after** the 26-migration window below, so the drift notice does
not account for them. Each was verified by probing the objects it creates. A
third candidate — `20260723180000_agency_real_client_bridge_v1` — turned out to
be recorded already, under the Deferred heading; see the placement note below.

### ✅ APPLIED TO PROD (RECONCILIATION ROW 2026-08-07) — `20260727120000_secdef_public_grant_hygiene_v1`

Prod ledger version `20260727125759`, name `20260727120000_secdef_public_grant_hygiene_v1`
(apply-time version drift — match on `name`). File carries `@human-gate-approved`.

Security audit 2026-07-27 findings L-01 / L-08: revokes the **implicit `PUBLIC`
EXECUTE** grant (visible as a leading `=X/postgres` in `proacl`) left on three
SECDEF functions that were granted to `anon, authenticated` without an
accompanying revoke. It **grants nothing to anyone** — `anon` and
`authenticated` keep their explicit grants, so the public business-profile page
is unchanged. Idempotent (REVOKE on an absent grant is a no-op). Paired
rollback: `supabase/rollbacks/20260727120000_secdef_public_grant_hygiene_v1.down.sql`.

*Not to be confused with the schema-level `CREATE` revoke, which lives in the
still-unapplied owner-gated #879. Production still has `anon` holding CREATE on
schema `public` — verified 2026-08-07, unchanged by this migration and not its job.*

### ✅ APPLIED TO PROD (RECONCILIATION ROW 2026-08-07) — `20260727180000_journal_entry_skill_provenance_v1`

Prod ledger version `20260727183554`. **Verified in production:**
`journal_entry_skills.provenance` (`text`) exists.

PR-C: stores HOW an entry↔skill link came to exist, so the UI stops re-deriving
it at render time from indirect signals. Additive single column; no draft
header, no gate marker required.

### ℹ️ PLACEMENT NOTE — `20260723180000_agency_real_client_bridge_v1` is APPLIED, and recorded under "Deferred"

**Not a new finding, and not a gate problem.** The full apply record already
exists in this file — inside the **Deferred (committed/known, NOT applied)**
bullet for this migration, which carries `PRODUCTION APPLIED 2026-07-23 (owner
gate OWNER_GATE_APPROVED_FOR_PR_860)`, the prod version `20260723155658`, both
file SHA-256s, the dependency resolution, post-apply verification and a full
production two-subject E2E.

The `DRAFT — DO NOT APPLY` header on the migration file is **deliberately**
unedited: editing it would alter the owner-pinned approved SHA, so
migration-safety stays RED by design and PR #860 stays DRAFT/unmerged on purpose.

Recorded here only because an applied migration living under a heading that says
"NOT applied" defeats every name-based check that reads the applied half of this
file — including the first pass of the 2026-08-07 reconciliation, which reported
it as unrecorded before the Deferred bullet was read. **No owner action.**

---

## ⚠️ DRIFT NOTICE 2026-08-01 — 26 applied migrations were never recorded here

The functional-reality audit
(`docs/audits/labourmarketai-functional-reality-matrix-v1.md` §4.1) diffed this
file against prod `supabase_migrations.schema_migrations` and found **26
migrations applied to production but absent from this ledger** (span
`20260702130000_admin_grant_guard` → `20260720190000_lmc_ledger_foundation_v1`;
the full 26-name list is in that section and re-verified 2026-08-01 — all 26
still unrecorded). This is exactly the drift class this file warns about.

Two of the 26 sit inside the W5 journal scope and get retroactive rows below
(marked RETROACTIVE — doc-only, the applies happened earlier). The remaining 24
need their apply context reconstructed from PR history before honest rows can
be written — recording them as a batch without that context would fake
precision this ledger exists to provide.

### ✅ APPLIED TO PROD (RETROACTIVE ROW 2026-08-01) — `20260720100000_journal_atomic_supersede_v1`

Applied ~2026-07-20 via Supabase MCP (present in prod `schema_migrations`;
behaviour verified in prod by the reality audit). Replaces the app-side
two-step supersede with ONE atomic SECURITY DEFINER RPC
`journal_entry_supersede_v2` (owner-gated, stale-chain refusal, append-only —
the original entry is never mutated beyond `superseded_by`). Consumer:
`apps/web/lib/journal/actions.ts` edit path. Rollback: paired down file.

### ✅ APPLIED TO PROD (RETROACTIVE ROW 2026-08-01) — `20260720150000_journal_photo_continuity_v1`

Applied ~2026-07-20 via Supabase MCP (present in prod `schema_migrations`).
Photo-metadata continuity across supersede (entry row-lock on register, private
bucket unchanged) + the canonical current-definition home of
`journal_entry_supersede_v2`, `confirm_entry_and_verify_skills` (the ONLY
`verified=true` writer) and `apply_learning_auto_confirmation` (policy-gated,
writes a real honestly-labelled confirmation row), + staleness guard on the
legacy direct-insert confirmation RLS. Rollback: paired down file.

### ✅ APPLIED TO PROD (RECONCILIATION ROW 2026-08-05) — `20260613200000_billing_test_mode_records`

**Ledger-integrity reconciliation, NOT a new apply. Nothing was applied,
changed, or migrated on 2026-08-05 — this row only closes a record gap.** The
migration was found applied in production without a row in this file. It
pre-dates the 26-migration span in the drift notice above (that span starts at
`20260702130000`), so it is a separate instance of the same drift class.

**What was verified 2026-08-05 (read-only check, zero writes):** all three
tables this migration creates — `billing_customers`, `billing_subscriptions`,
`payment_webhook_events` — exist in production, each with **0 rows**. The
table-existence check is the direct evidence; no production object was touched.

**Apply context (reconstructed from the repo's own audit docs, not
re-verified):** `docs/audits/stripe-test-mode-final-report.md` records the
migration as "RED draft, owner-applied" during the Stripe test-mode sprint, and
`docs/audits/labourmarketai-commercial-billing-audit-v1.md` +
`docs/audits/stripe-test-activation-runbook.md` both record it present in the
production ledger as version `20260613202244`, name
`billing_test_mode_records` (the apply-time stamp — see the naming note at the
top of this file; match on `name`, never on `version`). That places the apply
at 2026-06-13, under the owner gate those audits describe.

**What it created (all additive):** three test-mode billing tables —
`billing_customers` (profile ↔ provider customer), `billing_subscriptions`
(status/periods/flags, `unique (provider, provider_subscription_id)` AND
`unique (owner_id, plan_key, provider)`), `payment_webhook_events`
(idempotency via `unique (provider, event_id)`, `processed` default false).
`test_mode` defaults true on every row; NO money amount stored; RLS
owner/admin SELECT only; writes service-role only (the webhook). Legacy
`subscriptions` (0 rows) untouched. Paired rollback:
`supabase/rollbacks/20260613200000_billing_test_mode_records.down.sql`.

---

## ⚠️ CORRECTION 2026-07-22 — "authenticated only, no anon" was FACTUALLY WRONG

Several rows below state that a migration granted `EXECUTE` to `authenticated`
**only**, with wording such as *"GRANT SELECT + EXECUTE to authenticated only, no
anon"*, *"granted authenticated only, never anon"* and *"grants … authenticated only
(no anon)"*. **Those statements did not describe production.** This correction is
recorded here rather than by editing the history, so the mistake stays visible.

**What was actually true in production (verified 2026-07-22 by catalog read):**
of the **205** `SECURITY DEFINER` functions in `public`, **54** were executable by
the `anon` role. Only **4** of those were granted to `anon` deliberately. The other
**50** inherited `EXECUTE` from PostgreSQL's default `PUBLIC` grant, because the
migrations issued `GRANT EXECUTE … TO authenticated` without the matching
`REVOKE EXECUTE … FROM PUBLIC`. The ACL shows it plainly — the leading `=X/postgres`
entry **is** the `PUBLIC` grant:

```
add_project_stage_v1           {=X/postgres,postgres=X/postgres,authenticated=X/postgres}   <- PUBLIC present
submit_company_need_public_v1  {postgres=X/postgres,anon=X/postgres,authenticated=X/postgres} <- correct pattern
```

**Why the original post-apply verifications missed it:** they tested a *non-owner
authenticated* caller (a non-NULL `auth.uid()`), which was correctly rejected. The
**unauthenticated** case was never tested, and the grant itself was never inspected.

**How bad it was:** seven of the 54 were genuinely exploitable, because their
ownership check was NULL-unsafe — `if v_owner <> auth.uid()` evaluates to NULL when
`auth.uid()` is NULL, and PL/pgSQL treats NULL as false, so the exception never
fired. Confirmed live and rolled back: calling
`set_marketplace_listing_status_v1` as `anon` returned no error and **changed** the
row. Affected rows below: **`20260718190000_commercial_crm.sql`** and
**`20260718210000_marketplace_listings.sql`**. Blast radius was zero rows only
because `contracts`, `proposals` and `marketplace_listings` were all empty.

**State separation — read this carefully:**

| | Statement |
|---|---|
| **Before the fix (fact)** | 54 functions anon-executable; 7 of them exploitable; production carried a live unauthenticated write path. |
| **What the fix migration guarantees (code)** | `20260722120000_secdef_anon_authz_bypass_fix_v1.sql` rejects unauthenticated callers explicitly, replaces `<>` with `is distinct from`, and revokes `PUBLIC`/`anon` on those **7 exact signatures**. |
| **Verified so far** | Static contract only — `apps/web/lib/guards/secdef-anon-authz-bypass.test.ts`, all assertions passing (reproduce: `pnpm -F web test lib/guards/secdef-anon-authz-bypass.test.ts`). A raw assertion count is deliberately NOT recorded here: it drifts every time a test is added and then silently disagrees with reality. **The acceptance criterion is the TEN proofs in the verification script, not a test count.** **No behavioural proof against any database has been run yet** (no local Postgres was available: Supabase CLI absent, Docker not running). |
| ~~**NOT yet true in production**~~ | **SUPERSEDED — APPLIED 2026-07-22.** See the applied row below. |
| ~~**Becomes true only after the owner applies it**~~ | **All TEN** runtime proofs in `supabase/tests/20260722120000_secdef_anon_authz_bypass_verification.sql` must be run and recorded — **before** the apply (expected: **FAIL 1, 2, 6, 7, 8, 10 / PASS 3, 4, 5, 9** — the six failures reproduce the defect) and **after** (all ten must PASS). **Evidence that omits PROOF 10 is incomplete and must not be accepted:** PROOF 10 is the only proof that exercises the in-body `auth.uid() is null` guard rather than the ACL. |

**Still outstanding (not fixed by that migration):** the other **47** anon-reachable
functions — 3 with no authorization logic at all, 40 that currently fail closed but
should never have been reachable, and the 4 that are intentionally public. Full
classification: `docs/security/secdef-public-execute-inventory-v1.md`.

### ✅ APPLIED TO PROD — `20260723053000_contact_demand_owner_v1`

| Field | Value |
|---|---|
| Applied | **2026-07-23** via Supabase MCP `apply_migration`, name `20260723053000_contact_demand_owner_v1` (`{"success":true}`) |
| Method | Supabase MCP `apply_migration` (never `supabase db push`) |
| PR | #853, squash-merged as **`edc4e43dc85fa0a6fb389e66c873e8f612612547`** |
| Reviewed PR HEAD | `e2da19dc3c7980fac01c217af9b682b79f40d50b` (merged with `--match-head-commit`) |
| Migration sha256 | `eaf846175af66ae10d6e658cd3a18e162b23682973a9c953aa8ce7387c6027d7` |
| Rollback | `supabase/rollbacks/20260723053000_contact_demand_owner_v1.down.sql`, sha256 `81318ebda93148275d2c33de1fdd54ca4fdcd0e63a3d5d7b0a81168a17885afe` |

> **⚠ FILE AMENDED AFTER APPLY (2026-07-25, PR #865).** One statement added:
> `revoke execute on function public.contact_demand_owner_v1(uuid) from anon`.
> Without it a clean `supabase db reset` left this function anon-reachable (a
> fifth anon-reachable SECURITY DEFINER function), because the local Supabase
> baseline grants `anon` EXPLICITLY and the file revoked only PUBLIC. New SHA-256
> `38bb9c05ffa727f897485bb1bc5f62236a234db008f63c1955391766ffb30fab`. **Production
> runtime state and this ledger version are UNCHANGED — not re-applied**; on the
> production grant model the added revoke is a no-op. Original bytes preserved at
> `docs/audits/migrations/20260723053000_original-production-applied.sql`.
| Owner gate | Approved 2026-07-23 — matrix-conditional `@human-gate-approved`, owner-instructed apply |

**What it did.** Created one `STABLE SECURITY DEFINER` read RPC
`contact_demand_owner_v1(uuid)` that resolves a demand owner for the worker
"Parašyti darbdaviui" flow. Fixes a real break: `contactEmployerAction` used the
service-role client to read `customer_requests`/`companies`, but production
allowlists service_role table grants (those tables excluded) → `42501`, so the
flow failed for **every** worker. Function-only; **no** table/policy/trigger/grant
change beyond `REVOKE ALL FROM public` + `GRANT EXECUTE TO authenticated` on the
new function itself. `search_path=public` pinned; all inequality checks
`IS DISTINCT FROM` (never bare `<>`); existence-oracle closed (`... AND s.ok`).

**Owner-gate security matrix (pre-apply, one rolled-back prod transaction, all green).**
anon rejected (no EXECUTE) · no-signal worker 0 rows even with others' signals on
the demand · legit signal holder → exactly owner id + title, flags true · closed
demand → owner NULL · unverified company → owner NULL · self-contact → owner NULL ·
nonexistent id 0 rows (indistinguishable from no-standing) · STABLE+secdef+
search_path+single overload+ACL `{postgres,authenticated=EXECUTE}` · anon secdef
surface stays the 4 allowlisted functions. Zero residue verified after rollback.

**Post-apply verification (recorded, catalog + behavioural).**

| Check | Result |
|---|---|
| function ACL — PUBLIC (`=X`) present | **absent** |
| function ACL — anon EXECUTE | **absent** |
| function ACL — authenticated EXECUTE | **present** (`{postgres=X/postgres,authenticated=X/postgres}`) |
| `search_path` | **`search_path=public`** |
| anon-reachable `SECURITY DEFINER` in `public` | **still exactly 4** (business getters + `submit_company_need_public_v1`) |
| existing-demand-without-own-signal vs nonexistent-demand (authenticated, live fn) | **both 0 rows — no existence oracle** |

**Post-apply behavioural E2E (production, marked disposable worker, cleaned after).**
Full journey green: apply (express interest) → **Parašyti darbdaviui → thread opened**
(`/dashboard/communication/<id>`, direct conversation, 2 participants) → worker's
first message sent + visible → **persists after reload** → interest status visible on
the board (`IŠSIŲSTA`). All test data (worker, conversation, participants, message,
interest signal, 14 pilot_events + 3 anon rows) deleted; verified **0 orphans**,
`pilot_events` back to baseline 224, mason demand back to 2 interest rows.

### ✅ APPLIED TO PROD — `20260722120000_secdef_anon_authz_bypass_fix_v1`

| Field | Value |
|---|---|
| Applied | **2026-07-22**, ledger version `20260722074749` |
| Method | Supabase MCP `apply_migration` (never `supabase db push`) |
| PR | #845, squash-merged as **`bfd4a5f883e375034ec94f8d27ddc98d4370c588`** |
| Reviewed PR HEAD | `75ca5c81b134e59e891f9e0e130a30d811642165` |
| Migration sha256 | `8b906b1fb51737652fb5e6faac13208188082891e5f23709b08689ae4965f18c` |
| Rollback | `supabase/rollbacks/20260722120000_secdef_anon_authz_bypass_fix_v1.down.sql`, sha256 `5199e39221ba88821631307f0e1fa244419bccc7a1ebb2b691fdfb5aeed10f00` |

**Pre-apply reproduction (recorded, defect confirmed live).** All ten proofs executed in a
single transaction ending in `ROLLBACK`. Result matched the predicted matrix exactly:
**FAIL 1, 2, 6, 7, 8, 10 · PASS 3, 4, 5, 9** (harness counter = 6). The defect was
reproduced end to end, not merely inferred:

- PROOF 6 — an **anonymous** caller rewrote a listing title to `HIJACKED TITLE`.
- PROOF 7 — an **anonymous** caller **deleted** the contract, the proposal and the listing
  (`contracts=0 proposals=0 listings=0`).
- PROOF 10 — a NULL-identity caller succeeded (`real-row err=NO_ERROR status=closed`), and
  the missing-id probe returned `listing not found`, proving the row lookup ran **before**
  any identity check — i.e. the guard did not exist.

**Post-apply verification (recorded).** Same harness, same transaction discipline:
**all TEN proofs PASS**, harness failure counter **0**, distinct proofs **10**, NULL
verdicts **0**, invalid verdicts **0**. Decisive line — PROOF 10:
`missing-id err=not authorized | real-row err=not authorized status=draft` — the explicit
guard now fires **before** the owner lookup.

**Catalog confirmation after apply:**

| Check | Result |
|---|---|
| anon-reachable `SECURITY DEFINER` in `public` | **54 → 47** |
| the 7: anon EXECUTE | **0/7** |
| the 7: `PUBLIC` entry in ACL | **0/7** |
| the 7: authenticated EXECUTE | **7/7** |
| the 7: NULL guard before owner lookup | **7/7** |
| the 7: NULL-unsafe `<> auth.uid()` remaining | **0/7** |
| Leftover verification rows | **0** (`contracts` + `proposals` + `marketplace_listings` = 0) |
| Intentionally-public RPCs still anon-callable | **4/4** (`submit_company_need_public_v1`, `get_public_business_{profile,listings,services}_v1`) |

**Evidence transport note (for reproducibility).** The shipped harness
`supabase/tests/20260722120000_secdef_anon_authz_bypass_verification.sql` reports via
`RAISE NOTICE`, which the Supabase MCP `execute_sql` channel does not return (verified by
probe: a bare `raise notice` yields `[]`). Under explicit owner authorisation a one-time
**result-set read-back wrapper** was used instead: identical fixtures, identical function
calls, identical roles and auth context, identical assertions and failure counter, identical
order and transaction boundaries — the **only** difference being that each verdict was
written to a transaction-local table and returned as a result set rather than printed as a
notice. The wrapper was **not committed** and changed no shipped file. The harness file
remains byte-identical.

> ⚠️ **This does NOT mean the `SECURITY DEFINER` exposure is resolved.** Seven of
> fifty-four are fixed. **47 remain anon-reachable**, including **3 with no authorization
> logic at all** that are stopped only by a `NOT NULL` constraint error — which is a
> constraint, not a security control. Follow-up audit plan:
> `docs/security/secdef-remaining-47-audit-plan-v1.md`. The recurrence guard specified
> there must be a reviewed exact-identity-signature **allowlist**, never a count.

### ✅ APPLIED TO PROD — `20260722160000_secdef_anon_reach_revoke_v1`

| Field | Value |
|---|---|
| Applied | **2026-07-22**, ledger version `20260722093138`, recorded as `secdef_anon_reach_revoke_v1` |
| Method | Supabase MCP `apply_migration` (never `supabase db push`) |
| PR | #847, squash-merged as **`d9d7d7ff7a0d78451197c265cc2a8b8ab92562f9`** |
| Reviewed PR HEAD | `4f96492377c87a1e2f221cf18fa22fdcfc0b1318` |
| Migration sha256 | `88ea8ef5a8a98cd5da7ea3ba24407a8b3e234c0be4052bc5f22376b086f6a286` |
| Rollback | `supabase/rollbacks/20260722160000_secdef_anon_reach_revoke_v1.down.sql`, sha256 `4f02aabb016c45e94f5f46a686a58f1103acc37500cc8e922ff899821cad6d88` |
| Owner gate | Approved 2026-07-22, "APPROVED WITH STRICT SCOPE" |

> **⚠ FILE AMENDED AFTER APPLY (2026-07-25, PR #865).** The repo file no longer
> matches what production executed: it now carries §4b/§4c/§4d, which make a clean
> `supabase db reset` reproduce this end-state. New SHA-256
> `991640deb81d2fe74228227e5d29af75464dbab44927452e2b282688b244971d`; the applied
> SHA-256 above is unchanged and still describes production. **Production runtime
> state and this ledger version are UNCHANGED — the migration was NOT re-applied.**
> The original bytes are preserved at
> `docs/audits/migrations/20260722160000_original-production-applied.sql`; rationale
> and risk wording in `docs/audits/migrations/README.md`.

**What it did.** Removed the leftover default `PUBLIC` EXECUTE grant — the root cause
of the 2026-07-22 P0 — from **43** `SECURITY DEFINER` functions, plus an explicit
`REVOKE ... FROM anon` on each. Granted `authenticated` on exactly **8** of them, the
only ones whose `proacl` was NULL and which therefore reached `authenticated` solely by
inheriting PUBLIC. Grant-only: no function body, table, policy, trigger or row touched,
nothing created, nothing dropped.

**Pre-apply run (recorded, defect reproduced).** PROOF 1 **FAIL** 43 leaked · PROOF 4
**FAIL** 43 with PUBLIC · PROOF 9 **FAIL** 10 of 10 still granted · PROOF 6 **FAIL**
(anon reached `is_admin`, `owns_company`, `create_contract_v1`). PROOFs 2, 3, 5, 10 PASS.
Exactly the predicted matrix.

**The pre-apply run earned its keep.** It caught a defect in the migration itself: both
the migration assertions and the harness resolved functions via
`('public.'||sig)::regprocedure`. That cast accepts ARGUMENT TYPES ONLY, so
`owns_company(c uuid)` raises `42601` — the migration would have aborted on apply. Both
now join `pg_proc` on the identity string. A post-apply-only verification would have hit
this as an unexplained mid-gate failure.

**Post-apply verification (recorded).** All catalog proofs PASS:

| Check | Result |
|---|---|
| anon-reachable `SECURITY DEFINER` in `public` | **47 → 4** |
| remaining 4 match the allowlist exactly | **PASS** (by signature identity) |
| the 43: PUBLIC `=X` in ACL | **0/43** |
| the 43: anon EXECUTE | **0/43** |
| the 33 authenticated-only: authenticated EXECUTE | **33/33** |
| the 9 trigger-only + 1 dead: anon or authenticated grant | **0/10** |
| the 9 trigger functions still attached | **9/9** |
| all 47 signatures resolve to exactly one function | **PASS** (no overload ambiguity) |

**Post-apply behavioural (recorded, transaction aborted).** As `anon` with
`auth.uid()=NULL`: `is_admin`, `owns_company`, `create_contract_v1`, `handle_new_user`
all **42501**. Public paths intact: all three business getters returned rows without
error, `submit_company_need_public_v1` still accepted an anonymous submission, and
`company_need_public_intakes` remained **unreadable by anon (42501)**.

**Authenticated smoke (recorded, transaction aborted).** As a real logged-in profile:
all 8 newly-granted helpers executed, and every RLS-protected surface still read —
`projects=5`, `journal_entries=32`, `workers=27`, `companies=6`, `assets=0`,
`defects=0`, `marketplace_listings=0`. No permission errors. No outage.

**Data unchanged.** `contracts=0 proposals=0 marketplace_listings=0
company_need_public_intakes=1 profiles=27 projects=5 journal_entries=32` — identical
before and after. Every probe ended in `ROLLBACK`.

**Independent corroboration.** Supabase's own security advisor now reports
`anon_security_definer_function_executable` = **4**, down from 47.

> ⚠️ **Still open, deliberately out of this migration's scope:** the lookup-before-
> authorization existence oracle in 9 functions (same shape as the P0); no rate limit or
> dedupe on `submit_company_need_public_v1`; the three create RPCs still defended only by
> a `NOT NULL` constraint rather than an authorization check; dead
> `public.owns_customer(c uuid)` revoked but not dropped. Separately, the advisor reports
> **183** `authenticated_security_definer_function_executable` — a much larger surface
> that has never been audited.

**Rollback is deliberately not a reversal.** Per owner directive it may never re-grant
PUBLIC or anon; it only re-asserts the 8 `authenticated` grants. The guard enforces this,
so a future edit cannot quietly turn it back into a hole-reopener.

| Repo file | Ledger version | Applied (UTC) | Approved by | What it did |
|---|---|---|---|---|
| `20260530120000_drop_legacy_threads_messages.sql` | `20260530120000` | 2026-05-30 | DI | Dropped the unused legacy `threads` + `messages` tables (0 rows) + `can_access_thread()`; `conversations*` is canonical. |
| `20260530120100_projects_company_to_organization.sql` | `20260530120100` | 2026-05-30 | DI | Added `projects.organization_id` (FK `organizations`, `ON DELETE RESTRICT`) + legacy-bridge backfill; kept nullable `company_id` (non-destructive). |
| `20260530130000_journal_integrity_guards.sql` | `20260530084241` | 2026-05-30 | DI + Chat-Claude | Salvaged from retired PR #10b 0014 (PR #156). Added `journal_entries_original_language_chk` CHECK (canonical 10-locale set, mirrors `apps/web/lib/i18n/config.ts`; `NOT VALID`→`VALIDATE`, 5 live rows all `lt`) + narrowed `journal_entries_insert` RLS to `owns_worker(worker_id) AND visibility_scope='closed'` (§4 default-closed). Additive, reversible. |
| `20260530140000_membership_engagement_reroute.sql` | `<mcp-ts>` | 2026-05-30 | DI | **The keystone (PR #157).** `engagement_contexts` += `operations_role`, `journal_review_enabled`. Hash-chained `SECURITY DEFINER` RPCs `add_org_member` / `grant_org_manager` / `set_engagement_journal_review` (membership on the canonical model, not the legacy link tables). Rerouted `review_journal_entry` + `reviewable_journal_entry_ids` to `engagement_contexts.journal_review_enabled`. `confirm_entry_and_verify_skills` flips a confirmed declared skill to `verified` (`manager_confirmed`/`green`). **First real verified Work Proof created on prod 2026-05-30 09:10Z** (worker `894b428e` `formwork-carpentry`, confirmed by owner `6fd1bd46` of org `a3d59458`). Additive, no RLS widened, reversible. |
| `20260530150000_demand_intake_consolidation.sql` | `<mcp-ts>` | 2026-05-30 | DI + Chat-Claude | **One canonical demand intake (PR #161, Phase 3 Slice 3.1).** `customer_requests` += `kind` / `payload` jsonb / `original_language` (§2) + partial unique draft index (one draft per `profile_id,kind`). Two owner-scoped `SECURITY DEFINER` RPCs (INSERT RLS is admin-only): `save_demand_draft` (draft form, `status='draft'`) + `submit_demand_request` (pilot-request CTA, `status='submitted'`, repointed off `/api/leads`). Folds `pilot_drafts` (dormant, not dropped). Verified live: a logged-in company saved a draft AND submitted a request — both landed in `customer_requests`, `leads` stayed 0 (e2e rows cleaned up). No RLS widened; additive, reversible. `leads` kept as a distinct anonymous funnel (§17.2). |

| `20260610190000_conversation_message_language.sql` | `20260611064355` | 2026-06-11 | DI + Chat-Claude | Doctrine §2.3 gap-fix on canonical messaging: nullable `conversation_messages.original_language` CHAR(2) (10-locale CHECK); historical rows stay NULL (honest unknown). *(Also present as ledger `20260610204051/204215` from the earlier apply pass — same change, idempotent `add column if not exists`.)* |
| `20260610213000_journal_entry_project_autolink.sql` | `20260611064312` | 2026-06-11 | DI + Chat-Claude | S4 item 1: body-replace of `create_journal_entry_full` + `journal_entry_supersede` — `journal_entries.project_id` auto-links ONLY when the worker has exactly one active same-org assignment (ambiguous → NULL, never a guess); supersede carries the old link. No schema/RLS/grant change; old entries NOT backfilled. |
| `20260610214000_market_rate_averages.sql` | `20260611064340` | 2026-06-11 | DI + Chat-Claude | S4 item 2: `market_rate_averages` admin-entered table (sourced rows only, ships empty) + `admin_set_market_rate_average` RPC (audit-logged) + `project_position_salary_avg` aggregate RPC. **Review fix in prod + repo file:** avg returned ONLY when `sample_n >= 2` (n<2 → NULL → insufficient_data; also prevents leaking a single person's declared range). |
| `20260611120000_batch_journal_review.sql` | `20260611064423` | 2026-06-11 | DI + Chat-Claude | DESIGN_SOUL §3 batch confirm: `batch_review_exceptions` (worker_first_entries / unusual_hours / new_skill — surfaced BEFORE the click) + `review_journal_entries_batch` (delegates per entry to 0034 `review_journal_entry`, refuses unacknowledged exceptions, caps 100, ONE batch-testimony `audit_logs` row naming the exact list). |

| `20260611150000_s5_agency_demand_visibility.sql` | `20260611091820` | 2026-06-11 | DI + Chat-Claude | S5 agency demand bridge: `list_open_demand_for_agencies` (curated, non-personal projection of `status='submitted'` requests for agency owners) + `mark_agency_can_offer` (append-only `payload.agency_offers` proposal marker, never touches status/match_log; audit-logged). No RLS change, no new table. Unlocks the positioning section on `/dashboard/agency/pool`. |
| `20260602130000_confirmation_role_check.sql` | `20260611091834` | 2026-06-11 | DI + Chat-Claude | PR #240 hardening: CHECK pinning `journal_entry_confirmations.confirmer_role` to manager/owner/external_manager (pre-flight asserted 0 violating rows). Defense-in-depth under 0034 + the batch RPC (both already write only those roles). |
| `20260611170000_s6_worker_docs_consent.sql` | `s6_worker_docs_consent` | 2026-06-16 | DI (owner-approved) + Claude Code | **S6 documents-readiness consent (connect-all-functions sprint).** Additive `workers.docs_aggregate_consent boolean not null default false` + two `SECURITY DEFINER` RPCs: `set_docs_aggregate_consent(boolean)` (worker-owned audited switch, `workers.profile_id=auth.uid()`) and `agency_pool_docs_readiness()` (agency-owner-gated CATEGORY counts only — never document contents; consent-off workers simply absent). No RLS widened; `worker_documents` stays owner-only. Granted to `authenticated`, NOT `anon`. Verified post-apply: column + both RPCs exist, grants correct. Unblocks the documents aggregate-consent toggle + agency-pool docs-readiness (were `needs_gate`). Reversible (rollback in file). |

| `20260705250000_journal_photos_project_gallery.sql` | `20260705160046` | 2026-07-05 | DI + Claude Code (CR train) | **WAGON 8 gallery read scope.** Two ADDITIVE SELECT policies mirroring the 0013 `journal_entries` manager boundary (`manages_organization` via the entry's engagement context) onto `journal_entry_photos` + the private `journal-entry-photos` storage objects — org managers can now see the project work gallery. Renumbered from 20260705240000 by PR #628 (prefix collided with the `20260705240000_agency_legacy_retype` ledger name). Verified post-apply: both policies exist, SELECT-only, 5 total policies on the photo table. Rollback: paired down file (two policy drops). |

| `20260705260000_help_request_intake.sql` | `20260705260000_help_request_intake` | 2026-07-05 | DI + Claude Code (CR train W10) | **WAGON 10 typed internal help requests.** ONE new-name SECURITY DEFINER RPC `submit_help_request_v1` inserting typed help rows (recruiter/accounting/legal/documents/demand_filling) on the EXISTING `customer_requests` table at status `in_review` — operator-queue-visible, never on the submitted-only agency/worker demand projections. Closed type set, 500-char note cap, demand-ownership check, 10-open abuse cap, grants postgres+authenticated only (no anon). Verified post-apply: RPC exists, SECURITY DEFINER, grants correct, 0 pre-existing help rows. Rollback: paired down file (drop function only). |

| `20260706120000_booking_requests_seen.sql` | `20260706092909` | 2026-07-06 | DI (explicit owner instruction in chat) + Claude Code (owner-away repair train) | **Audit-PR5 booking seen model (PR #640).** ONE per-user seen table `booking_requests_seen` (`user_id` PK → profiles, `seen_at`; mirrors `service_requests_seen` Option C′) + SECURITY DEFINER RPC `mark_booking_requests_seen()` (upserts only `auth.uid()`'s row; `search_path=public` pinned). RLS enabled; single SELECT-only policy `booking_requests_seen_select` (`user_id = auth.uid()`); table grant SELECT-only to authenticated (writes RPC-only); EXECUTE to authenticated only, no anon. Verified post-apply by direct SQL: table + policy + grants + RPC all as designed, 0 rows (populated on first bookings visit). Unlocks the dashboard "new booking responses" badge + PR6 top-slot promotion end-to-end. Rollback: paired down file (drop function + table). |

| `20260711130000_privacy_consent_and_disclosure_v1.sql` | `privacy_consent_and_disclosure_v1` | 2026-07-11 | DI (explicit owner goal command) + Claude Code (consent train) | **Consent-and-disclosure v1 (PR #700).** Append-only `privacy_consent_events` + `personal_data_disclosures` ledgers (UPDATE/DELETE trigger-blocked for every role incl. service role; worker-only SELECT on events), `privacy_consent_purposes` version+hash pinning (2 rows seeded, NO consent backfill — ledger ships EMPTY), **fail-closed RLS swap**: `workers`/`worker_skills`/`worker_professions` SELECT now `can_view_worker()` (employer discovery requires CURRENT granted `profile_discoverability`; active company/agency/engagement/project relationships keep contract-basis visibility), 12 narrow SECURITY DEFINER RPCs (auth.uid()-derived, authenticated-only, pinned search_path). Verified post-apply: 2 purposes, 0 events, policy quals swapped, trigger present, 12 RPCs. Rollback: paired down file (restores ORIGINAL employer-open policies — re-opens the audited exposure; hard-failure only). |
| `20260711150000_privacy_consent_event_ordering_fix_v1.sql` | `privacy_consent_event_ordering_fix_v1` | 2026-07-11 | DI (same goal command) + Claude Code | **Ordering correctness fix.** Production rollback self-test caught same-transaction grant+withdraw resolving nondeterministically (now() frozen ⇒ created_at tie; random uuid tie-break). Added monotonic `seq bigint identity` + all current-state readers order by `(created_at desc, seq desc)` — a withdrawal now ALWAYS beats a same-instant grant. Verified post-apply by a rolled-back production simulation: grant→visible(+1), withdraw→invisible immediately, ledger back to 0 rows, direct insert RLS-denied. |

| `20260711170000_privacy_consent_text_v2_controller_identity.sql` | `privacy_consent_text_v2_controller_identity` | 2026-07-11 | DI (explicit owner goal command) + Claude Code (legal-entity train) | **Consent text v2 — controller identity (PR #702).** Two UPDATE rows on `privacy_consent_purposes`: version 2026-07-11.v1 → v2 with new hashes; the v2 texts add the `controller` block (UAB „Nonstop Group“ 302676973 as controller, info@labourmarket.ai contact, IP owner Labour Market AI Sp. z o.o. receives no personal data) in all 5 locales of both purposes. 0 consent events existed at apply (verified) — no backfill, no auto-consent; any hypothetical v1 grant would read granted_stale_version (fail closed). Verified post-apply: both rows v2 with expected hash prefixes. Rollback: paired down file (restores v1 pins). |

| `20260711330000_worker_demand_structured_v2_exposure.sql` | `20260711203058` | 2026-07-11 | DI (explicit owner goal command: migration activation programme) + Claude Code | **MP-3 worker demand structured exposure (PR #730).** New IMMUTABLE pure-SQL helper `demand_structured_v2_public(jsonb)` — per-key type/enum whitelist re-projection of `payload.structured_v2` (closed enums / typed numbers / ISO dates / booleans ONLY; every free-text key dropped element-by-element) + `list_open_demand_for_workers()` recreated byte-identical to the live definition (pre-verified via `pg_get_functiondef` compare) PLUS one `structured jsonb` column. Pre-state: 10 submitted demands, 0 with structured_v2 (projection is read-time — new captures light up immediately). Verified post-apply: adversarial leak test dropped `bonuses_note`/`worksite_type`/`right_to_work_notes`/`meta`/`certificates`/language-note/`decision_owner`/invalid enums while preserving whitelisted facts; non-object/null → NULL; ACLs postgres+authenticated only; RPC signature carries the 13th `structured` column. Old records: `structured` NULL (honest not-provided). Consumer #732 (merged) mirrors the whitelist. Rollback: paired down file (restores prior RPC verbatim + drops helper). |

| `20260711250000_worker_languages_v1.sql` | `20260711203623` | 2026-07-11 | DI (explicit owner goal command: migration activation programme) + Claude Code | **MP-1 worker languages (PR #720).** New `worker_languages` table — one row per (worker, lang): closed 11-language set, CEFR A1..C2 + native, unique pair caps rows at 11/worker; self-declared ONLY (no verified flag exists; nothing may render these as verified). RLS SELECT mirrors `worker_skills_select` exactly: `can_view_worker(worker_id)` (owner/admin/consented employer/active relationship — fail-closed; policy qual equality verified pre-apply). Writes RPC-only: `save_worker_language_v1` / `remove_worker_language_v1` (SECURITY DEFINER, auth.uid()-bound, closed-set re-validation; direct DML revoked). Verified post-apply: single SELECT-only policy, RLS on, authenticated table grant SELECT-only, RPC ACLs postgres+authenticated; rolled-back production simulation — save→row id, visible to owner, remove→true, 0 rows after. Ships empty (0 rows at apply). Consumer #734 languages form (merged) lights up. Rollback: paired down file (drops 2 functions + table). |

| `20260711270000_worker_preference_columns_v2.sql` | `20260711204006` | 2026-07-11 | DI (explicit owner goal command: migration activation programme) + Claude Code | **MP-2 worker preference columns v2 (PR #721).** SEVEN additive NULLABLE columns on canonical `workers` (pay_basis_preference gross/net CHECK, night_shifts_ok, weekend_shifts_ok, overtime_ok tri-states, driving_licence_categories ⊆ {B,BE,C,CE,D} CHECK, own_vehicle, own_tools) + NEW-name RPC `save_worker_availability_prefs_v2` (writes v1+v2 fields; the applied v1 RPC keeps its exact signature and callers — verified still present post-apply). NULL = "not stated" — matching treats NULL as missing data, never a "no". Verified post-apply: all 7 columns nullable, 0/20 existing worker rows changed, RPC ACL postgres+authenticated; rolled-back production simulation — v2 save wrote basis=net, licences {B,CE}, night=true AND the v1 relocate field, all reverted. Consumer #734 v2 preference fieldset (merged) lights up with v2→v1 save fallback. Rollback: paired down file (drops v2 function + 7 columns). |

| `20260711310000_worker_saved_opportunities_v1.sql` | `20260711204106` | 2026-07-11 | DI (explicit owner goal command: migration activation programme) + Claude Code | **MP-5 worker saved opportunities (PR #723).** New private-bookmark table `worker_saved_opportunities` — a row stores ONLY (worker_id, request_id, saved_at, optional ≤500-char note): no copied demand facts, so a stale save can never show stale truth (board re-reads the gated worker RPC; closed demand renders "no longer open"). RLS SELECT: saving worker or `is_admin()` ONLY — the demand owner NEVER sees who saved (bookmark ≠ interest signal; interest stays consent-gated `demand_interest_signals`). Writes RPC-only: `save_worker_opportunity_v1` (existence+non-draft/closed check on the request id, cap 200/worker, upsert note) / `unsave_worker_opportunity_v1`. Verified post-apply by rolled-back production simulation: save→id, visible to owner, arbitrary-uuid save blocked (P0002), unsave→true, 0 rows after. Ships empty. Consumer #735 save toggle + saved section (merged) appears. Rollback: paired down file (drops 2 functions + table). |

| `20260711290000_booking_lifecycle_v2.sql` | `20260711204354` | 2026-07-11 | DI (explicit owner goal command: migration activation programme) + Claude Code | **MP-4 booking lifecycle v2 (PR #722).** All ADDITIVE, v1 RPCs untouched: `booking_requests.response_deadline_date` date; `booking_request_events.reason_kind` (closed 8-kind CHECK) + `reason_note` (≤500); event-type CHECK widened +`rescheduled`,`deadline_set` (events table had 0 rows at apply — conflict-free named-constraint swap); 4 new authenticated RPCs — `respond_booking_request_v2` (v1 semantics + optional decline reason), `withdraw_booking_request_v2` (+ withdraw reason), `reschedule_booking_proposal_v1` (owner-only, PROPOSED-only — an accepted booking is never mutated), `set_booking_response_deadline_v1` (owner-only, proposed-only, >= current_date) — and `expire_stale_booking_requests_v1` (`is_admin()`-ONLY sweep, ≤500 rows/call; **no scheduler installed — wiring expiry to any scheduler stays a separate owner decision**). Verified post-apply by rolled-back production simulation: deadline set (+7d), reschedule moved dates, worker decline recorded reason_kind=dates_unsuitable, event history `deadline_set>rescheduled>declined`, non-admin expiry call rejected 42501. Consumer #733 (merged) switches from v1 fallback to full v2 behavior. Rollback: paired down file (drops 5 functions + 2 columns, restores original event CHECK). |

| `20260711210000_work_tasks_v1.sql` | `20260711204521` | 2026-07-11 | DI (explicit owner goal command: migration activation programme) + Claude Code | **Control-room PR D2 work tasks (PR #708).** New `work_tasks` table — bounded assignable task rows (title 3..160, description ≤2000, HONEST 5-state lifecycle todo/in_progress/blocked/done/cancelled, 3-value priority, optional project pointer, ids-only source pointer both-or-neither CHECK, resolved_at shape CHECK) + 3 RPC-only write paths `create_work_task_v1` / `set_work_task_status_v1` / `update_work_task_v1` (SECURITY DEFINER, server-side re-auth, self-assign-or-unassigned only, open-task cap 200/creator; direct DML revoked). RLS SELECT: creator/assignee/`is_admin()`/project manager via existing `can_manage_project()`; unauthorized callers get `not_found` — no existence leak. NO external sending by construction; NO scheduler/reminders. Verified post-apply by rolled-back production simulation: create→created, edit→updated, done stamped resolved_at, 2-char title rejected, unrelated worker sees 0 rows and edit→not_found. Consumer /dashboard/tasks + spine signal (#707, merged) switch from honest "preparing" (42P01) to live. Rollback: paired down file (drops 3 functions + table). |

| `20260711230000_finance_records_v1.sql` | `20260711204634` | 2026-07-11 | DI (explicit owner goal command: migration activation programme) + Claude Code | **Control-room PR I2 finance records (PR #714).** New `finance_records` table — manual operational rows only: type invoice_issued/invoice_received/expense, title 3..160, bounded counterparty text, **integer cents bigint 0..1e11 (digits-only string across the RPC boundary — no floats anywhere)**, EUR-only CHECK, HONEST stored lifecycle draft/issued/partially_paid/paid/cancelled (**overdue is DERIVED app-side, never stored**), paid_at shape CHECK, optional project/company pointers, note ≤1000 + 3 RPC-only write paths `create_finance_record_v1` / `update_finance_record_v1` / `set_finance_record_status_v1` (SECURITY DEFINER, server-side re-auth via `can_manage_project`/`owns_company`, cap 2000/creator; direct DML revoked). RLS SELECT: creator/`is_admin()`/linked-company owner. NO money movement, NO payment/bank/payroll/tax claims by construction. Verified post-apply by rolled-back production simulation: create→created with exact 1234567 cents, float string "12.50" rejected→invalid, paid stamped paid_at, unrelated worker sees 0 rows and edit→not_found. Consumer /dashboard/finance + CSV export (#713, merged) switch from honest "preparing"/503 to live. Rollback: paired down file (drops 3 functions + table). |

| `20260712120000_journal_entry_restore.sql` | `20260712092115` | 2026-07-12 | DI (explicit owner authorization: PR #743 unblock command) + Claude Code | **User-journey repair v1 restore RPC (PR #743).** ONE SECURITY DEFINER RPC `journal_entry_restore(uuid)` — the undo half of the honest delete contract: `owns_worker` ownership gate (the only gate; definer bypasses RLS), idempotent on non-deleted entries, REFUSES superseded entries (42P10 — restoring would show two competing versions), clears `deleted_at` only (never fabricates content), pinned `search_path=public`, all refs schema-qualified. Grants: EXECUTE to authenticated only (revoked from public). Verified post-apply by rolled-back production simulation on a real soft-deleted entry: unauthenticated→`not_owner`, wrong user→`not_owner`, owner→`deleted_at` cleared, idempotent re-call→no error. Rollback: paired down file (drops the function; restored entries keep their state). |

| `20260712130000_conversation_message_attachments.sql` | `20260712092332` | 2026-07-12 | DI (explicit owner authorization: PR #743 unblock command) + Claude Code | **User-journey repair v1 message attachments (PR #743).** Private `conversation-attachments` bucket (`public=false`, 10MB limit, 5-MIME allowlist pdf/jpeg/png/webp/txt) + append-only metadata table `conversation_message_attachments` (RLS SELECT: active participant via `is_conversation_participant` or `is_admin`; INSERT `with check (false)` — RPC-only; NO update/delete policies) + `register_conversation_message_attachment` RPC (author-only, active-participant, path MUST start `<conversation_id>/<uid>/`, MIME+size re-validated server-side, cap 5/message) + safe path helper `is_conversation_participant_path` (malformed path → false, never throws) + 4 participant-scoped `storage.objects` policies (read=participant, write/delete=own-uid folder only, admin read-only) + body CHECK relaxed 1..10000 → 0..10000 (attachment-only messages; app enforces text-OR-attachment). NO public URLs — reads via 5-min signed URLs from the user-scoped client. Verified post-apply by rolled-back production simulation: unauthenticated register→rejected, non-author→`Message not owned`, wrong path prefix→rejected, `.exe` MIME→rejected, valid author register→id returned, malformed-path helper→false without throwing; bucket private, 4 storage policies, RLS on, body CHECK 0..10000 confirmed by direct catalog reads. Rollback: paired down file (policies+bucket+functions+table; body CHECK restored 1..10000 only when no empty-body rows exist). |

| `20260712200000_canonical_invitations_v1.sql` | `20260712113216` | 2026-07-12 | DI (explicit owner delivery command: PR #744) + Claude Code | **Canonical invitations v1 (core-network area B, PR #744).** ONE typed invitation model (7 types) storing ONLY sha256(token) (64-hex CHECK, unique); single-use FOR-UPDATE acceptance with server-side expiry that creates the CANONICAL relationship — employee/collaborator `engagement_contexts` or `project_worker_assignments` (reactivate, never duplicate) — never a legacy link; server-side sender permission per context (org owner / manages_organization / can_manage_project); caps 100-open + 30-per-24h + duplicate-pending dedup; token-rotating resend (≤10); truthful delivery states via dedicated RPC; in-app acceptance strictly by the caller's own JWT email (no enumeration); RLS SELECT inviter-or-admin, RPC-only writes, authenticated-only grants, audit row per state change (no tokens/emails in payloads). **Pre-apply review fix:** partner slug corrected 'collaboration' → 'collaborator' (the live relationship_types registry value — the FK insert would have failed). Verified post-apply by a fully rolled-back production battery (20/20): unauthorized invite→not_authorized, create→created, duplicate→duplicate_pending, wrong token→not_found, accept→engagement_created (1 row), repeat→already_accepted (still 1 row), revoke→accept rejected, expired→rejected, resend→old token dead, accept_by_id wrong email→not_found, list_for_me scoped (1), partner accept→collaborator engagement, audit leak scan 0, RLS non-inviter sees 0 / inviter sees own 5. Table ships EMPTY (0 rows at apply). Rollback: paired down file (drops functions + table; never deletes memberships). |

| `20260714230000_market_intelligence_observations_v1.sql` | `20260715064810` | 2026-07-15 | DI (explicit owner authorization: intelligence-migration apply command) + Claude Code | **Labour Market Intelligence layer v1 (PR #755 file, arrived on main via #760).** THREE new tables forming one auditable read/analysis layer OVER existing truth: `market_intelligence_sources` (owner-allowlisted source registry; externals seeded `activation='off'`, CHECK makes `'on'` impossible without `owner_approved_at` + `legal_status='confirmed'`), `market_intelligence_observations` (versioned aggregate observation contract — never overwrites user/human-confirmed data; only `public_aggregate` rows readable by an authenticated session; corrections are NEW rows via `valid_to`), `market_intelligence_insight_queries` (APPEND-ONLY insight-query audit; update/delete revoked from every role incl. service_role). Writes server-only via service-role client. *This ledger row was added retroactively 2026-07-16 (doc-only gap found by the Wagon 1 investigation): the apply itself happened 2026-07-15 with preflight + post-apply verification recorded in the operator artifact store (agantai `runtime/audits/labourmarketai/migration-20260714230000-*`); eurostat activation later owner-approved via #762/#763.* Rollback: paired down file. |

| `20260713190000_company_need_intake_service_grants.sql` | `20260716063308` | 2026-07-16 | DI (explicit owner authorization: UX Recovery Train Wagon 0 execution command) + Claude Code | **Service-role grants for the public intake table (canonical journey P3; PRODUCTION DEFECT FIX; PR #748 file, applied post #764/#765 merge).** `grant select` + column-scoped `grant update (status)` on `company_need_public_intakes` to `service_role` ONLY — anon/authenticated keep NO grants and NO policies (deny-all unchanged), RLS stays enabled, the SECURITY DEFINER submit RPC stays the only public write path. Verified post-apply by catalog reads (service_role: SELECT + UPDATE(status) only; anon/authenticated: 0 grants; RLS `true`) AND a rolled-back `SET LOCAL ROLE service_role` functional read — the owner queue read path now returns rows (1 real intake was waiting, previously invisible behind "permission denied"). Rollback: paired down file (revokes both grants). |

| `20260714161000_self_declared_work_history_v1.sql` | `20260716063515` | 2026-07-16 | DI (explicit owner authorization: UX Recovery Train Wagon 0 execution command) + Claude Code | **Self-declared work-history write path into canonical `engagement_contexts` (Full CV System v1; PR #752 file, applied post #764/#765 merge).** TWO SECURITY DEFINER RPCs (`search_path=public` pinned), zero table/RLS/grant changes to existing objects: `save_self_declared_work_history_v1` (caller-only insert, `organization_id` ALWAYS NULL — no fabricated organizations; closed worker relationship set employee/freelancer/consultant/collaborator; bounded 3..200 title; idempotent on (profile, title, relationship, dates); 60 org-less rows cap) + `remove_self_declared_work_history_v1` (deletes ONLY the caller's own, org-less, NON-primary rows; journal-referenced rows return `in_use` via FK-restrict catch). EXECUTE granted to authenticated only (revoked from public). Preflight verified deps (pgcrypto in `extensions`, all 9 target columns, all 4 relationship slugs live). Verified post-apply: both functions exist with secdef + pinned search_path, grantees = authenticated+postgres only, and a no-auth behavioral test raised `Not authenticated` (42501) with `engagement_contexts` rowcount unchanged (37). Rollback: paired down file (drops the two functions; worker-entered rows stay). |

| `20260716120000_contact_disclosure_requests_v1.sql` | `20260716194948` | 2026-07-16 | DI (explicit owner directive: Commercial Pilot Readiness Train merged-green execution command) + Claude Code | **Contact disclosure requests v1 (Train PR #774, Wagon 1).** Employer→worker contact-detail ASK on the shared contact/consent contract: `contact_disclosure_requests` (statuses created→accepted/declined/withdrawn/expired; field NAMES only from the closed 7-field whitelist, never values; note ≤500) + APPEND-ONLY `contact_disclosure_request_events` (full 7-event vocabulary incl. delivered/viewed; UPDATE/DELETE trigger-blocked) + 5 SECURITY DEFINER RPCs (propose: demand-ownership + org-ownership + fail-closed `can_view_worker` + idempotent live-row dedupe + caps 10 open/30 per 24h; respond: subject-worker only; withdraw: requester only; expire: admin-only sweep; list: worker inbox, names only, reads disclosure state via `has_employer_data_disclosure`). ACCEPTING DISCLOSES NOTHING — the disclosure grant stays the separate applied `grant_employer_data_disclosure` ledger act. RLS SELECT requester/subject/admin; RPC-only writes; audit_logs row per state change. Post-apply verification: RLS enabled + policy counts, all RPCs secdef with pinned search_path, append-only trigger present (catalog read 2026-07-16). Rollback: paired down file. |

| `20260716121000_request_rate_limits_v3.sql` | `20260716195042` | 2026-07-16 | DI (same train directive) + Claude Code | **Booking rate limits v3 (Train PR #774, Wagon 1).** ONE defense-in-depth wrapper `propose_booking_request_v3` enforcing 10-open/30-per-24h inside the DB, then delegating to the UNCHANGED applied v1 booking RPC (auth context carries through; v1 re-runs its own checks). App calls v3 first with honest v1 fallback. Conversation-request cap remains app-layer only (no RPC seam exists) — stated honestly. Rollback: paired down file (drops the wrapper). |

| `20260705220000_team_brigade_org_spine.sql` | `20260705085611` | 2026-07-05 | DI (owner-gated MCP apply) + Claude Code | **Teams/brigades minimum on the org spine (product-tree branch 13, train §8.3).** ADDITIVE widening of `organizations_organization_type_check` → `('company','agency','team','other')` (every prior value stays valid) + ONE `SECURITY DEFINER` write RPC `create_team_v1(p_team_name)` inserting a single `organizations` row (`organization_type='team'`, owner via the existing 0035 `on_org_owner_engagement` trigger) + `get_team_capability_summary_v1`. NO new table, NO new org system. **LEDGER-DRIFT FIX (audit 2026-07-17, `docs/audit/team-spine-migration-audit-v1.md`):** applied to prod 2026-07-05 (Supabase `schema_migrations` version `20260705085611`) but the row was never recorded here, while its dependents (below) were. Prod verified 2026-07-17 by read-only SQL: org-type CHECK includes `'team'`; `create_team_v1`, `save_team_details_v1`, `team_details`, `team_enquiries` all present. The repo file keeps its `DO NOT APPLY automatically` human-gate header (required by `team-brigades-layer` guard; it means never-auto-apply/never-db-push, which is how the owner MCP-applied it). Rollback: paired down file. |
| `20260716130000_team_profile_details_v1.sql` | `20260716195121` | 2026-07-16 | DI (same train directive) + Claude Code | **Team profile details v1 (Train PR #775, Trust Connect).** 1:1 `team_details` on the team org id (availability status/from, deployable size 1..200 min≤max, ≤30 ISO-alpha-2 destination countries, accommodation, transport, trip days 1..365, manager-only note ≤500 — never projected to employers). RLS SELECT admin/team-owner/`manages_organization` only; single SECURITY DEFINER writer `save_team_details_v1` (team-type + role gated, server-validated closed vocabularies, audit row per save). Feeds the canonical TeamMatchInputV1 read model. Rollback: paired down file. | 1:1 `team_details` on the team org id (availability status/from, deployable size 1..200 min≤max, ≤30 ISO-alpha-2 destination countries, accommodation, transport, trip days 1..365, manager-only note ≤500 — never projected to employers). RLS SELECT admin/team-owner/`manages_organization` only; single SECURITY DEFINER writer `save_team_details_v1` (team-type + role gated, server-validated closed vocabularies, audit row per save). Feeds the canonical TeamMatchInputV1 read model. Rollback: paired down file. |

| `20260716131000_team_enquiries_v1.sql` | `20260716195230` | 2026-07-16 | DI (same train directive) + Claude Code | **Team enquiries v1 (Train PR #775, Trust Connect; shared contact/consent contract).** `team_enquiries` (created→accepted/declined/withdrawn/expired; message 1..500 with embedded-email/phone-run rejection; one open enquiry per (requester, team) partial-unique + duplicate create returns the EXISTING row; expires_at +14d) + APPEND-ONLY `team_enquiry_events` (7-event vocabulary; `viewed` written once on first authorised team-side inbox read; `delivered` reserved — no delivery channel exists, writing it would be fake) + 6 SECURITY DEFINER RPCs (propose with own-team block + caps 10 open/30 per 24h; respond: team owner/manager only, requester can NEVER self-accept; withdraw: requester only; admin-only capped sweep; employer list projecting ONLY the bounded team_details availability snapshot; team inbox with display names only). Acceptance changes enquiry state ONLY — no member contact disclosure. RLS default-closed; RPC-only writes; audit rows. Rollback: paired down file. |

| `20260716140000_pilots_cohort_v1.sql` | `20260716195326` | 2026-07-16 | DI (same train directive) + Claude Code | **Pilots cohort v1 (Train PR #777, Wagon 5).** `pilots` (name 2..120, organisation_kind = companies.company_type vocabulary + 'mixed', draft/active/closed, bounded window) + `pilot_participants` (unique (pilot, profile), left_at marks departure — never deleted, re-join reuses the row) + APPEND-ONLY `pilot_outcomes` (contact_made/enquiry_made/booking_accepted/hire_reported/no_outcome; noted_by; note ≤500 is the only free text; corrections are NEW rows — no updating RPC exists). RLS admin-only SELECT on all three; writes only via 5 SECURITY DEFINER RPCs each re-checking `is_admin()` + audit_logs row with from/to status. FKs to applied `profiles` only. Rollback: paired down file. |

| `20260714160000_worker_education_achievements_v1.sql` | `20260716195418` | 2026-07-16 | DI (explicit owner directive: train Phase 7 Wagon 3 activation) + Claude Code | **Worker education + achievements v1 (Full CV System slice; Wagon 3 production activation).** Moved up from the Deferred list below — applied after the train merges. TWO §10 slug registries (`education_types` 9 seeds, `achievement_types` 5 seeds incl. `declared_certificate` for certificates found in imported CV TEXT — no fabricated `worker_documents` rows) + TWO owner-only tables `worker_education` / `worker_achievements` (default-closed RLS `profile_id = auth.uid()` CRUD, bounded text CHECKs, year bounds 1900..2100). `confirmed_by_manager` defaults false and is EXCLUDED from authenticated insert/update COLUMN grants — the owner can never self-confirm. CV-import education/certificates/achievements confirm actions now have their production write path; AI structuring stays OFF (`AI_PROVIDER_MODE=disabled`, `20260714150000` ai_runs NOT applied — deterministic import fully operational without it). *[Updated 2026-08-03: `20260714150000` ai_runs IS now applied (prod ledger `20260803061937`) — but the statement this row actually depends on is unchanged, because `AI_PROVIDER_MODE` is still `disabled`, so AI structuring remains OFF and the deterministic import is still what does the work.]* Post-apply verification: RLS + 4 CRUD policies per worker table, registries readable, column grants exclude confirmed_by_manager. Rollback: paired down file. |

| `20260718140000_project_operations_stages.sql` | `20260718124203` | 2026-07-18 | DI (explicit owner standing authorization — real-user-launch + operations train v2) + Claude Code | **Wagon 6 Project Operations Core slice 1 — project_stages (PR #817).** NEW canonical `project_stages` (ordered sub-phases over `projects`; status planned/in_progress/blocked/done/cancelled; planned+actual dates; responsible engagement; completion criteria; blocked_reason CHECK; **no stored progress %**). Default-closed RLS: SELECT via `can_manage_project(project_id)` OR active `project_worker_assignments`; writes RPC-only. 3 manager-gated SECURITY DEFINER RPCs add/update/delete (`search_path=public` pinned, each re-checks `can_manage_project`). GRANT SELECT + EXECUTE to authenticated only, no anon. Post-apply verified: table + 1 SELECT-only policy + 3 secdef RPCs + grants (auth select yes / insert no), 0 rows; authenticated RPC/RLS proof (manager add+update OK, non-manager rejected) rolled back — 0 test rows. Rollback: paired down file. |

| `20260718150000_leave_absence.sql` | `20260718141602` | 2026-07-18 | DI (explicit owner standing authorization — real-user-launch + operations train v2) + Claude Code | **Wagon 7 Workforce — Leave & Absence (PR #819).** NEW `worker_absences` (type annual_leave/sickness/unpaid/training/other; dates; half_day; note ≤500; status **default 'requested'** — never auto-approved). Default-closed RLS: SELECT via own worker (`workers.profile_id=auth.uid()`) OR `caller_manages_worker` OR admin; writes RPC-only. 3 SECURITY DEFINER RPCs (`search_path=public`): request (own worker), review (**manager-only** via caller_manages_worker), cancel (own worker). GRANT SELECT + EXECUTE authenticated only, no anon. Post-apply verified: authenticated proof (worker request + manager approve OK; non-manager can't see; worker self-approve rejected) rolled back — 0 test rows. Rollback: paired down file. |

| `20260718160000_project_budgets.sql` | `20260718151052` | 2026-07-18 | DI (explicit owner standing authorization — real-user-launch + operations train v2) + Claude Code | **Wagon 8 Project Economics — project_budgets (PR #820).** NEW `project_budgets` (category incl. `total` override; `planned_amount_cents`; **EUR-only** CHECK; draft/approved; unique per project+category). Default-closed RLS **manager-only** (`can_manage_project` — financials never to workers). 3 SECURITY DEFINER RPCs (`search_path=public`): set-line upsert / set-status / delete. Actual cost derived through the canonical finance reader (no direct ledger read, no second cost ledger). Post-apply verified: authenticated proof (manager set+approve OK; non-manager rejected) rolled back — 0 test rows. Rollback: paired down file. |

| `20260718170000_assets_logistics.sql` | `20260718160954` | 2026-07-18 | DI (explicit owner standing authorization — real-user-launch + operations train v2) + Claude Code | **Wagon 9 Assets & Logistics (PR #821).** NEW `assets` (org-owned tools/equipment/vehicles/safety; type/condition/availability CHECKs) + `asset_assignments` (issue→acknowledge→transfer→return; condition at issue/return; target project and/or worker). Org-scoped default-closed RLS (`manages_organization`; assigned worker reads own). 6 SECURITY DEFINER RPCs: create/issue/transfer/return manager-gated (`caller_manages_asset`); acknowledge worker-only. GRANT SELECT + EXECUTE authenticated only. No location tracking. Post-apply verified: 2 tables RLS-on, 6 secdef RPCs, insert denied on both, 0 rows. **NOTE: the two SELECT policies as shipped here recursed (42P17) — fixed immediately by `20260718180000` below before any use.** Rollback: paired down file. |

| `20260718180000_assets_rls_recursion_fix.sql` | `20260718161235` | 2026-07-18 | DI (explicit owner standing authorization) + Claude Code | **Wagon 9 fix — assets RLS recursion.** The `assets` / `asset_assignments` SELECT policies referenced each other → infinite recursion (42P17). Routed each cross-table check through a SECURITY DEFINER helper (`asset_open_assignment_for_caller` + existing `caller_manages_asset`), same visibility, non-recursive. Post-apply verified with the full authenticated lifecycle proof: manager create+issue → worker acknowledge → manager return (ended status=returned, availability=available, condition=good); non-manager create rejected — all rolled back, 0 test rows. Rollback: paired down file (restores prior definitions). |

| `20260718190000_commercial_crm.sql` | `20260718181812` | 2026-07-18 | DI (explicit owner standing authorization — real-user-launch + operations train v2) + Claude Code | **Wagon 10 Commercial CRM (PR #823).** NEW owner-scoped `proposals` (draft/sent/accepted/rejected/withdrawn) + `contracts` (draft/active/completed/cancelled; document REFERENCE only, no e-signature). EUR-only; linked to `customer_requests`/`projects`. Default-closed RLS `owner_id = auth.uid()`; 6 SECURITY DEFINER RPCs (create/set-status/delete per table). Invoices + payments are NOT duplicated — they stay in the canonical finance ledger (read via lib/finance). Post-apply verified: authenticated proof (owner create→send→accept→contract OK; non-owner rejected) rolled back, 0 test rows. Rollback: paired down file. **⚠️ CORRECTION 2026-07-22 — the post-apply verification above was INCOMPLETE.** It tested a non-owner *authenticated* caller only. Four of these six RPCs (`delete_contract_v1`, `set_contract_status_v1`, `delete_proposal_v1`, `set_proposal_status_v1`) were left executable by `anon` (inherited `PUBLIC` grant) **and** used the NULL-unsafe check `v_owner <> auth.uid()`, which does not fire when `auth.uid()` is NULL. An unauthenticated caller could therefore delete or re-status any contract or proposal. Zero rows existed, so nothing was lost. Fixed by `20260722120000_secdef_anon_authz_bypass_fix_v1.sql` — **not yet applied to production**. See the CORRECTION block at the top of this file. |

| `20260718200000_delivery_quality.sql` | `20260718191614` | 2026-07-18 | DI (explicit owner standing authorization — real-user-launch + operations train v2) + Claude Code | **Wagon 11 Delivery & Quality — defects + corrections (PR #824).** NEW `defects` (over `projects`, optional `project_stages` link; category/severity; lifecycle reported→acknowledged→assigned→in_correction→ready_for_review→accepted/reopened/rejected/cancelled; reporter/assignee) + `defect_corrections` (a correction moves a defect to `in_correction` only — **never auto-accepts**; acceptance is a separate manager act). Project-scoped default-closed RLS (`can_manage_project` OR reporter); the corrections policy routes its cross-table check through the SECURITY DEFINER helper `caller_manages_defect` so it stays non-recursive (W9 42P17 lesson applied). No second photo store. Post-apply verified: authenticated proof (report→correct→accept OK; non-manager rejected) rolled back, 0 test rows. Rollback: paired down file. |

| `20260718210000_marketplace_listings.sql` | `20260718210411` | 2026-07-19 | DI (explicit owner approval of PR #826 under standing train authorization) + Claude Code | **Wagon 13 slice 1 — work-resource marketplace listings (PR #826).** NEW `marketplace_listings` (physical WORK resources: accommodation/premises/vehicle/tools/equipment/machinery/safety_equipment; sale/rent/wanted; optional org/project link validated in-RPC via `manages_organization`/`can_manage_project`; optional free-text price, NO cents ledger). Default-closed RLS: authenticated discovery of `active` rows + owner's own + admin (non-recursive); writes via 4 owner-gated SECURITY DEFINER RPCs (`search_path=public` pinned, granted authenticated only, never anon, no `using(true)`). The professional-SERVICES half stays canonical `service_offerings` (reused, not duplicated); enquiries reuse the canonical conversations bridge (grant `allowed_marketplace_enquiry`). Post-apply verified: structural (anon has no select; 4 secdef RPCs) + authenticated proof (owner create→draft hidden from non-owner→update→publish; unauthorized update/status/delete all rejected; enquirer discovers active) rolled back, 0 test rows. Rollback: paired down file. **⚠️ CORRECTION 2026-07-22 — "granted authenticated only, never anon" was FALSE.** All four write RPCs kept the default `PUBLIC` EXECUTE grant, so `anon` could reach them; three of them (`delete_marketplace_listing_v1`, `set_marketplace_listing_status_v1`, `update_marketplace_listing_v1`) also used the NULL-unsafe check `v_owner <> auth.uid()`. Proven live and rolled back: an `anon` call to `set_marketplace_listing_status_v1` returned no error and set the row's status to `closed`. The "anon has no select" structural check that was recorded here covered RLS on the table, not EXECUTE on the functions. Fixed by `20260722120000_secdef_anon_authz_bypass_fix_v1.sql` — **not yet applied to production**. See the CORRECTION block at the top of this file. |
| `20260802160000_org_membership_revocation_v1.sql` | `20260802193558` | 2026-08-02 | DI (explicit owner approval: "APPLY W9 PRODUCTION MIGRATIONS ONLY", 2026-08-02) + Claude Code | **W9 slice 1 — organization membership revocation (PR #975).** ONE SECURITY DEFINER function `end_org_membership_v1(uuid, text)`; zero schema/policy/grant-on-table change; ZERO statement-level DML. Post-apply verified: ledger 167 → 168; function owner `postgres`, `search_path=public`, anon EXECUTE=false, PUBLIC EXECUTE=false, authenticated EXECUTE=true; last-owner protection + audit insert + never-DELETE present in `prosrc`; reachable as `authenticated` (a non-existent engagement id returns `not_found`, NOT 42883 — so the app's `needs_migration` branch is gone). Row counts unchanged across apply: organizations 10, engagement_contexts 46 (46 active / 0 ended), profiles 32, audit_logs 34. Rollback: paired down file (drops the function only; already-ended memberships stay ended). |
| `20260802170000_organization_rls_hardening_v1.sql` | `20260802193843` | 2026-08-02 | DI (same approval; second and final step) + Claude Code | **W9 slice 2 — organization RLS hardening, closes the live P0 (PR #980).** Replaced `organizations_select using (true)` with `owner_profile_id = auth.uid() or belongs_to_organization(id) or is_admin()`; `engagement_contexts_write` → `is_admin()` only; REVOKEd insert/update/delete from `authenticated` + `anon`; added SECURITY DEFINER `belongs_to_organization(uuid)` and the minimum-width `search_organizations_directory_v1(text)`. ZERO statement-level DML. **The P0 was proven live BEFORE apply** (an authenticated session with a uid belonging to nobody read all 10 organizations, 10 owner ids and 6 legal names; `engagement_contexts` returned 0 in the same probe, proving RLS was genuinely enforced) and proven closed AFTER. Post-apply authenticated proof, all read-only in rolled-back transactions: unrelated user 0 rows and 0 leaked owner_profile_id / legal_name / VAT / contact fields; non-admin owner 3 of 10 (every row justified by ownership or active membership); active non-owner member 1 of 10; platform admin 10 (the `is_admin()` arm); anon direct SELECT → 42501; direct INSERT / UPDATE / DELETE / ended→active reactivation on `engagement_contexts` → 42501 (all four); the invitation directory still finds an organization the caller cannot row-read. Security advisor after apply: `rls_policy_always_true` no longer lists `organizations` (only the unrelated `waitlist`), and neither new function is anon-executable. Row counts unchanged: organizations 10, engagement_contexts 46 (46/0), profiles 32, audit_logs 34. Ledger 168 → 169. Rollback: paired down file — restores 0013 verbatim and therefore RE-OPENS the P0; emergency use only, forward-fix preferred. |
| `20260714150000_ai_runs_audit_v1.sql` | `20260803061937` | 2026-08-03 | DI (explicit owner approval: "APPLY AI_RUNS PRODUCTION MIGRATION", 2026-08-03) + Claude Code | **ai_runs audit v1 — append-only AI run audit log (AI Router v1, Sprint v2 §7).** ONE new table `public.ai_runs`, two indexes, one RLS policy, grants on the new table only. **ZERO changes to any existing object; no backfill; no statement-level DML.** Applied via Supabase MCP `apply_migration` (never `db push`) to prod `gorgitwvdzxbnaxhrsrw`; recorded in the prod ledger as version `20260803061937`, name `20260714150000_ai_runs_audit_v1`. Ledger **169 → 170**. PREFLIGHT (read-only, immediately before apply): project ACTIVE_HEALTHY, last applied `20260802193843` (W9 slice 2), `ai_runs` absent as relation/type/function/index (**no partial object**), version not in the ledger, migration file byte-identical to `origin/main` (SHA-256 `3faacee0300eafdd5a1169bf0dd6bae53a3eb44b27bc6e34e3828f1abd2c000b`), paired rollback present (SHA-256 `34800ae92b89f867f1d9043357326c219ecbb32b320ea59a6ac3beb41ded6e35`). POST-APPLY VERIFIED: table exists, **27 columns byte-for-byte matching the repo file** in order and nullability, RLS enabled, exactly one policy `ai_runs_select [SELECT] roles=authenticated using=is_admin()` (**admin-only**), 3 indexes (`ai_runs_pkey`, `ai_runs_created_at_idx`, `ai_runs_task_type_idx`), 16 CHECK + 1 FK + 1 PK constraints. GRANTS proven by `has_table_privilege`, not by reading the diff: anon SELECT **false** and INSERT **false** (anon holds no privilege of any kind); `authenticated` SELECT only — INSERT/UPDATE/DELETE all **false**; `service_role` SELECT + INSERT only — UPDATE **false**, DELETE **false** (append-only enforced at the grant level, not merely by the absence of a policy). **INITIAL PRODUCTION ROWS = 0.** Security advisor after apply: **0 ERROR**, and `ai_runs` appears in **zero** advisory findings (the 211 WARN are the pre-existing `authenticated_security_definer_function_executable` class and the unrelated `waitlist` / `company_need_public_intakes` entries). Every other row count unchanged across the apply: `usage_cost_events` 0, `billing_customers` 0, `billing_subscriptions` 0, `subscriptions` 0, profiles 32, audit_logs 34, organizations 10, engagement_contexts 46, projects 5. **BILLING UNAFFECTED** — no Stripe, no credit decrement, no plan/spending machinery is reachable from the write path (`run-agent-server.ts` + `audit-store.ts` are guard-asserted free of `stripe`/`checkout`/`invoice`/`credit`/`subscription`/`plan_limit`/`spending`/`charge`). Observability across the release window: Postgres log has **no** error attributable to this apply (the ERROR entries all predate it — prior-session W9 RLS probes and one read-only preflight typo of mine), no `42501`, no relation-not-found for `ai_runs`, no schema-cache error; PostgREST/API log is **all 200/201**, no 4xx/5xx. **`AI_PROVIDER_MODE` REMAINS `disabled`** (schema default in `apps/web/lib/env.ts`); with it disabled the `cfg.state === "live"` guard means neither the daily-run counter nor the audit insert can execute, so the table is correctly empty and no live AI run has ever occurred (`usage_cost_events` = 0 corroborates). **RETENTION — REQUIRED BLOCK BEFORE `AI_PROVIDER_MODE` ACTIVATION: full `ai_runs` rows and `output_excerpt` must be retained no longer than 90 days, and longer-horizon KPI history must come from aggregated, minimised data rather than indefinitely retained model output excerpts. No retention migration is created here** (it would need its own, unreviewed human gate); this line is the record that activation is blocked on it. **[CORRECTED 2026-08-24 — SUPERSEDED: the 90-day retention block is SATISFIED. A canonical retention mechanism was subsequently created and applied via migrations `20260808130000_ai_runs_retention_redaction_v1` + `20260808140000_ai_runs_retention_schedule_v1` (owner decision D1). Implementation and production-verification detail live in the private Internal Brain per AGENTS.md, not here. Retention is therefore no longer an activation gate — but activation is NOT unconditional: provider selection, budget/key-handling, and (for a paid provider) DPA/locale review remain owner-gated per `docs/commercial/ai-provider-decision-package-v1.md`, and a keyless local provider is also supported. This correction exists because the stale wording above misled a later session into building a duplicate retention function (PR #1259), which was reverted in production and closed; do not recreate it.]** App proof: `apps/web/lib/guards/ai-cost-accounting.test.ts` 14/14 — the persist boolean is consumed (`const persisted = await persistAiRunAudit` → `if (!persisted)`, W14 audit P0-2 closed on `origin/main`), the loss is announced under the stable `[ai/cost]` marker with `hadActualCost` and leaks no profile id, input or output excerpt, a persistence failure still never breaks the run, and all five `runAiAgent` callers stay wired (`journal-ai-suggestions-actions`, `cv-ai-structuring-actions`, `company-need-actions`, `match-preview-actions`, `worker-intake-actions`). No production AI run was created for the test — with the provider disabled a structural write-path proof is what is available, and that limit is stated rather than papered over. Rollback: `supabase/rollbacks/20260714150000_ai_runs_audit_v1.down.sql` — drops the policy, both indexes and the table; **not authorised against production by this decision**. |
| `20260824130000_null_safe_owner_guards_v2.sql` | `20260824100938` | 2026-08-24 | DI (explicit owner approval: "OWNER MASTER CONTINUE ORDER §1 — production apply approved", 2026-08-24) + Claude Code | **NULL-safe owner guards v2 — SECURITY DEFINER replace of six functions (PR #1256, #879 re-cut; master order §4).** Correctness fix: the six functions authorising on the NULLABLE `organizations.owner_profile_id` now compare it NULL-safely (`v_owner = uid` → `(v_owner is not null and v_owner = uid)`) in `grant_org_manager`, `add_org_member`, `create_invitation_v1`, `respond_team_enquiry_v1`, `save_team_details_v1`, `get_team_capability_summary_v1`. Applied via Supabase MCP `apply_migration` (never `db push`) to prod `gorgitwvdzxbnaxhrsrw`; recorded in the prod ledger as version `20260824100938`, name `null_safe_owner_guards_v2` (repo filename stem `20260824130000_null_safe_owner_guards_v2` — the documented filename-vs-ledger drift). Ledger **235 → 236**. POST-APPLY VERIFIED (read-only, outcome level): all six functions carry the owner null-safe guard with no unwrapped comparison; the NULL-owner case now denies while legitimate owner / admin / manager remain authorised and a non-owner is denied; function signatures and grants unchanged; `anon` cannot execute any of the six; core-table RLS unchanged; no policy DDL and no DML in the migration; no row data changed across the apply. ROLLBACK NOT NEEDED. Paired rollback `supabase/rollbacks/20260824130000_null_safe_owner_guards_v2.down.sql` restores the six pre-fix bodies verbatim (not authorised against production). Detailed risk analysis and the raw production verification are kept in the private Internal Brain per AGENTS.md, not here; the durable root-cause fix (stricter FK / re-owner trigger) is tracked there as a separate owner decision. |
| `20260728114008_usage_cost_events_v1.sql` | `20260728114008` | 2026-07-28 11:40:08 UTC | Owner session (applied via Supabase MCP `apply_migration` by `[owner contact, kept outside the repository]`) | **usage_cost_events v1 — canonical append-only usage & cost ledger (step 1 of the 4-step fix-forward chain). PRODUCTION-APPLIED 2026-07-28; REPO-RESTORED 2026-08-03** (reconciliation PR `fix/reconcile-usage-cost-production-migration-history`, Option A of `docs/audits/usage-cost-migration-drift-inventory-2026-08-03.md`). This row is RETROACTIVE: the apply happened BEFORE any repo file existed — the file was written on 2026-08-03 from the production ledger's stored statements and is **byte-exact** (body md5 `c05d4a1308582e9eaeda3404d4d52fe4` = ledger md5; uniquely for these four, repo filename version = ledger version). Creates table + append-only UPDATE/DELETE trigger + 5 indexes + RLS admin-only SELECT + grants (`authenticated` SELECT; `service_role` SELECT+INSERT). **ZERO statement-level DML.** Rollback: the ledger stored NO rollback; `supabase/rollbacks/20260728114008_usage_cost_events_v1.down.sql` is RECONSTRUCTED (2026-08-03, zero-row-guarded, local/dev only, forward-fix is the incident path). Supersedes Draft PR #898's `20260728120000_usage_cost_events_v1.sql`, which must NOT merge (unapplied version → runner would try to re-apply; its bare `create policy` would fail on 42710). **NEVER RE-APPLY.** |
| `20260728114254_usage_cost_events_v1_reapply.sql` | `20260728114254` | 2026-07-28 11:42:54 UTC | Owner session (same MCP apply chain) | **usage_cost_events v1 reapply (step 2). PRODUCTION-APPLIED 2026-07-28; REPO-RESTORED 2026-08-03, byte-exact** (body md5 `76066638444ff54e96a56028263f63b8`). Differs from step 1 by exactly two things: the table COMMENT gains `/truncate` and the SELECT policy is re-created via `drop policy if exists` (no semantic change); every other statement is an idempotent re-run. ZERO DML. Rollback: none stored; RECONSTRUCTED down file restores the step-1 comment only. Supersedes the corresponding PR #898 content. **NEVER RE-APPLY.** |
| `20260804120000_project_lifecycle_v1.sql` | `20260804133959` | 2026-08-04 13:39:59 UTC | DI (explicit owner approval: "W11 HUMAN GATE — APPLY MIGRATION", PR #1007 @ `40385f65`, 2026-08-04) + Claude Code | **W11 slice 1 — project execution + completion spine.** Applied via Supabase MCP `apply_migration` (never `db push`) to prod `gorgitwvdzxbnaxhrsrw` ("labourmarket.ai", ACTIVE_HEALTHY, eu-west-1). Ledger **172 → 173**; exactly ONE row added; name `20260804120000_project_lifecycle_v1`. **Ledger drift, fourth occurrence:** production again stamps APPLY TIME as `version` (`20260804133959`) and preserves the repo filename as `name` (cf. `20260723182516`, `20260803200712`, `20260803203723`) — match on `name`, never on `version`. Repo file SHA-256 (CRLF worktree) `c292da7ad9c9bb5ab513ea0507ed34d69b7df1bc1bf6ac6592917f48f79cfd70`; paired rollback `65fa24c33e35ecf94a9b8f25daadb0d877b31b8b4087c7137b92a27574b4e750`. SCOPE: ONE constraint swap (`projects_status_check`: `closed` → `completed`), ONE new SECURITY DEFINER function `set_project_status_v1(uuid, text)`, and ONE guard added to the existing `assign_worker_to_project(text, text)` (a completed project refuses new assignments, checked AFTER authorization so it cannot be used to probe). **CORRECTION ADDED 2026-08-08 — this SCOPE line was incomplete in a way that mattered.** Re-issuing `assign_worker_to_project` did not only ADD the completed-project guard: the replacement body was copied from the PRE-ENGAGEMENT `20260609120000` ancestor, so it also **silently REMOVED** the `caller_has_booking_engagement_for_project` OR-branch that the already-applied `20260723120000` had added. Verified by read-only catalog query against production on 2026-08-08: `assign_worker_to_project.prosrc` does not mention that helper, and the helper itself has **ZERO callers** — a live, orphaned SECURITY DEFINER function. Production therefore ran with the booking→engagement project-assign bridge disabled from this apply onward, and no guard, ledger row or CI check detected it (a `create or replace` from the wrong ancestor reads as a plausible complete function in review, never as a subtraction). Fix and DB proof: `20260808150000_caller_manages_worker_engagements_v1` in the Deferred list below. **ZERO DML AT APPLY TIME** — the UPDATEs live in the function body only. PREFLIGHT (read-only, immediately before apply): projects 5 (ALL `draft`, 0 `completed`), `project_worker_assignments` 1 active / 0 with `ended_at`, `set_project_status_v1` ABSENT, constraint still `('draft','live','paused','closed')`, version not in the ledger, ledger 172. Production held ZERO rows using `closed` OR `completed`, so **no data rewrite was required** — measured, not assumed. POST-APPLY VERIFIED: signature `p_project_id uuid, p_status text`; owner `postgres`; `prosecdef` = true; `search_path=public` pinned; `has_function_privilege` — anon **false**, PUBLIC **false**, `authenticated` **true** (and for `assign_worker_to_project`: anon **false**, `authenticated` **true**); constraint now `CHECK (status = ANY (ARRAY['draft','live','paused','completed']))` with `closed` GONE; the completed-guard is present in `assign_worker_to_project.prosrc`. **NO BUSINESS ROW CHANGED BY THE APPLY:** projects 5/all `draft` and `max(updated_at)` = 2026-07-05T17:39:47Z (PREDATES the apply — no project row was touched); `project_worker_assignments` 1 `active`, 0 with `ended_at`; `audit_logs` 34 with **0** rows of `set_project_status`/`end_project_assignment`; `engagement_contexts` 46 / 0 ended; `company_worker_engagements` 0; `booking_requests` 0; `experience_records` **does not exist** (W6 unapplied — untouched); profiles 32, organizations 10, companies 7. **NO W6 ACTIVATION.** The migration references neither `engagement_contexts`/`end_org_membership_v1` (whose `ended_at` is what W6's `completed_engagement` actually reads, already applied 2026-08-02 and already called by the app) nor `company_worker_engagements`/`end_company_worker_engagement_v1` — guard-pinned in `apps/web/lib/guards/w11-project-lifecycle.test.ts` §6. Owner decisions D2/D3 removed that scope. Security advisors after apply: **0 ERROR**, 212 WARN + 1 INFO; `set_project_status_v1` appears in exactly ONE finding, `authenticated_security_definer_function_executable` (the intended design), and in **no** anon-executable finding. HUMAN GATE: `-- @human-gate-approved` added to THIS FILE ONLY, naming the three approved findings (`security-definer-function`, `grant-or-revoke`, `data-dml`); `migration-safety` goes RED → GREEN `[human-gated]` with all three recorded as `::notice … bypassed`, never silenced. The gate itself was not weakened and no other migration was gated. PRE-APPLY DB PROOF: `scripts/db-proof/w11-project-lifecycle.sh` — 39/39 on a throwaway Postgres 15 (apply, matrix, authority, anti-oracle, roster scoping, idempotency, rollback-REFUSED, rollback, re-apply). Rollback: `supabase/rollbacks/20260804120000_project_lifecycle_v1.down.sql` — **guarded**: it ABORTS while any project is `completed` or any assignment was ended by a completion. Safe TODAY (0 completed projects); after the first real completion use a forward fix. **NOT authorised against production by this decision.** |
| `20260728114301_usage_cost_events_truncate_guard_v1.sql` | `20260728114301` | 2026-07-28 11:43:01 UTC | Owner session (same MCP apply chain) | **usage_cost_events TRUNCATE guard (step 3) — found by the production proof run**: a row-level BEFORE UPDATE OR DELETE trigger does not fire on TRUNCATE, so the table owner could still empty the ledger. Adds the STATEMENT-level BEFORE TRUNCATE trigger + its function. Additive, ZERO DML. **PRODUCTION-APPLIED 2026-07-28; REPO-RESTORED 2026-08-03, byte-exact** (body md5 `6da7b0d1dceec7d5ac9f5c0f31ce7322`). Rollback: none stored; RECONSTRUCTED down file drops the guard trigger + function only. Supersedes PR #898's `20260728140000_usage_cost_events_truncate_guard_v1.sql` (must NOT merge). **NEVER RE-APPLY.** |
| `20260728114353_usage_cost_events_v1_clean_start.sql` | `20260728114353` | 2026-07-28 11:43:53 UTC | Owner session (same MCP apply chain) | **usage_cost_events clean start (step 4, final state). PRODUCTION-APPLIED 2026-07-28; REPO-RESTORED 2026-08-03, byte-exact** (body md5 `0d924cf8e4b7742b260587e331670242`). DROPS and RECREATES the whole domain (triggers, functions, table) to remove the ONE synthetic proof event (`aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee`) written by the production verification run, so the ledger starts empty — **data impact: that single synthetic row, nothing else; no real event ever existed** (row count 0 before and after this restore, re-verified 2026-08-03). The final schema this step produces was verified object-by-object against production on 2026-08-03: 20 columns, 22 constraints, 5 indexes + PK, both append-only triggers (function `prosrc` md5 `df712894ab30a336b6a8813904042a01` / `61320d6dec459951aff7eb98ab834f97` — exact), RLS on, admin-only SELECT policy, grants, comment incl. `/truncate`. Rollback: none stored; RECONSTRUCTED down file is zero-row-guarded and explicitly CANNOT restore the pre-step state (the synthetic row is gone; it returns to "table absent"). **NEVER RE-APPLY.** |
| `20260802120000_experience_records_v1.sql` | `20260804151214` | 2026-08-04 15:12:14 UTC | DI (explicit owner approval: "W6 — APPLY EXPERIENCE RECORDS MIGRATION", Owner Decision 3, 2026-08-04) + Claude Code | **W6 slice 3 — subjective experience records, moderation, right of reply, disputes.** Applied via Supabase MCP `apply_migration` (never `db push`) to prod `gorgitwvdzxbnaxhrsrw`. Ledger **173 → 174**; exactly ONE row added; name `20260802120000_experience_records_v1`. **Ledger version/name drift, FIFTH occurrence:** production stamps APPLY TIME as `version` (`20260804151214`) and preserves the repo filename as `name` (cf. `20260723182516`, `20260803200712`, `20260803203723`, `20260804133959`) — match on `name`, never on `version`. Repo file SHA-256 (LF, from `origin/main`) `3a7fe5b667231a1e11a01bc538058e6e7ca3e136f7957ae62bcee8fda97bff2c`; paired rollback `1424449957684c6a621015023d21ecc605be4edbd060817ef3f858fae95a51ae`. **WHAT WAS TRANSMITTED:** the executable DDL (repo lines 77–554) verbatim. The 76-line comment header — which carries the `-- @human-gate-approved` marker from Owner Decision 2 (PR #974) — was NOT transmitted, because `.github/scripts/migration-safety.mjs` reads that marker from the REPO FILE, never from the database; the applied DDL is therefore identical in effect and the repo file remains the source of truth. No marker was added, duplicated or altered by this apply. SCOPE: TWO new tables (`experience_records`, `experience_responses`), 5 indexes on `experience_records` (PK + 2 partial UNIQUE one-per-interaction + 2 subject lookups), RLS enabled on both with exactly ONE SELECT policy each (`experience_records_select`, `experience_responses_select`) and **no INSERT/UPDATE/DELETE policy on either table**, and TEN SECURITY DEFINER functions (1 audit helper + 9 domain RPCs). *(The migration's own header comment says "9 SECURITY DEFINER functions (1 audit helper + 8 domain RPCs)" — the header undercounts the domain RPCs by one; the grants block in the same file correctly lists 9. Cosmetic comment drift only, no behavioural difference.)* **ZERO DML AT APPLY TIME** — the UPDATEs live in function bodies only. PREFLIGHT (read-only, immediately before apply): `experience_records` ABSENT, `experience_responses` ABSENT, 0 experience functions, migration absent from the ledger, ledger 173; `booking_requests` 0, `engagement_contexts` 46 / 0 ended, `service_offering_requests` 1, `projects` 5 (all `draft`), `project_worker_assignments` 1 active, `audit_logs` 34, `profiles` 32, `organizations` 10, `companies` 7. All three eligibility producers present (`booking_requests`, `engagement_contexts` + `end_org_membership_v1`, `service_offering_requests`) — no hidden unapplied dependency. POST-APPLY VERIFIED: both tables exist with `relrowsecurity = true`; exactly one SELECT (`polcmd = 'r'`) policy each; table grants are `authenticated → SELECT` only and **anon holds NOTHING on either table** (no grant row at all); all 10 functions `prosecdef = true` with `search_path=public` pinned; `has_function_privilege` — **anon false and PUBLIC false on ALL TEN**, `authenticated` true on the 9 domain RPCs and **false on `experience_audit`** (the helper is granted to nobody, as designed). **NO BUSINESS ROW CHANGED BY THE APPLY:** every preflight count re-read identical afterwards — `booking_requests` 0, `engagement_contexts` 46 / 0 ended, `service_offering_requests` 1, `projects` 5 all `draft` with `max(updated_at)` = 2026-07-05T17:39:47Z (PREDATES both the W11 and W6 applies), `project_worker_assignments` 1 active / 0 ended, `audit_logs` 34 with **0** experience/moderation/dispute rows, `profiles` 32, `organizations` 10, `companies` 7. `experience_records` 0 rows, `experience_responses` 0 rows — **nothing was seeded, no experience was created, no moderation record exists**. W11 remains intact and untouched: `projects_status_check` still `('draft','live','paused','completed')`, `set_project_status_v1` present, anon **false** / `authenticated` **true**. Security advisors after apply: **0 ERROR**, 221 WARN + 1 INFO (was 212 WARN + 1 INFO before W6 — the +9 are exactly the 9 new domain RPCs under `authenticated_security_definer_function_executable`, the intended design). **NO W6 function appears in ANY `anon_security_definer_function_executable` finding** — all 4 of those are pre-existing public-business/intake functions; the single `rls_enabled_no_policy` finding is the pre-existing `company_need_public_intakes`. DOCTRINE VERIFIED IN SCHEMA: sentiment CHECK is `('positive','negative')` only — no stars, no numeric scale; self-review blocked at BOTH layers (table CHECK `subject_profile_id <> author_profile_id` and the RPC's `self_review` code); eligibility re-derived SERVER-SIDE from exactly `accepted_booking` / `completed_engagement` / `concluded_service_request` with no client-supplied authority; one-per-interaction enforced by two partial UNIQUE indexes with an idempotent `duplicate_for_interaction` outcome; ONE response per record enforced by `experience_responses.experience_record_id UNIQUE`; moderation (`submitted → in_moderation → published|rejected`) and dispute (`none → opened → under_review → resolved_*`) are SEPARATE columns so a published record can be disputed and stay published; **no DELETE statement anywhere** — removal is `resolved_removed`, hidden by the count derivation with history and audit retained; public consumption is COUNT-ONLY via `get_experience_counts`. **AUTHENTICATED WRITE PROOF NOT PERFORMED:** no synthetic production QA account exists and none was created; submission, moderation, response and dispute have NOT been exercised against production. Rollback: `supabase/rollbacks/20260802120000_experience_records_v1.down.sql` — safe ONLY while both tables hold 0 rows (true today); it DROPS both tables and would destroy real rows, so once production carries real experience records it needs its own owner decision plus a backup/restore and forward-fix plan. Verdict: `W6_EXPERIENCE_SCHEMA_PRODUCTION_ACTIVE_UI_CODE_PRESENT_AUTHENTICATED_WRITE_PROOF_PENDING`. |
| `20260819094500_worker_saved_public_vacancies_v1.sql` | `20260819100000` | 2026-08-19 10:00 UTC | DI (explicit owner approval: "OWNER DECISION — #1202 APPROVED", 2026-08-19, conditional on five pre-apply checks) + Claude Code | **Worker saved PUBLIC VACANCIES v1 — the canonical save table gains its second source.** PROBLEM: production holds 39,743 browsable imported vacancies — effectively the whole supply — and a signed-in worker could record NO relationship to any of them, because `worker_saved_opportunities.request_id` was a NOT NULL FK to `customer_requests` (internal demand only). The funnel opened by #1190/#1193 dead-ended at the unlocked card. EXTENDS the canonical table rather than adding a parallel one (doctrine §2 — one concept, two sources): new nullable `public_vacancy_id` FK (on delete cascade), `request_id` DROP NOT NULL, CHECK `num_nonnulls(request_id, public_vacancy_id) = 1`, PARTIAL unique index on (worker_id, public_vacancy_id) WHERE public_vacancy_id IS NOT NULL (the pre-existing unique stops constraining once request_id is nullable, because SQL treats NULLs as distinct), a partial FK index, and two SECURITY DEFINER RPCs `save_worker_public_vacancy_v1` / `unsave_worker_public_vacancy_v1`. RLS DELIBERATELY UNTOUCHED — the pre-existing `worker_saved_opportunities_select` filters on worker_id and already covers the new rows; restating it risked widening it. Writes stay RPC-only (still zero insert/update/delete policies). PRE-APPLY (owner's five conditions, all verified on head `fca036ea`, the exact commit CI tested): migration-safety GREEN, quality GREEN, CodeQL GREEN, ZERO unresolved review threads, and statement-level DML re-proven absent by stripping `$$…$$` bodies and scanning the 16 remaining top-level statements — NONE is UPDATE/DELETE/INSERT/TRUNCATE. (migration-safety's `data-dml` flag fired on `do update`/`delete from` INSIDE function bodies; the classifier cannot distinguish those and correctly errs RED.) OWNER-CONDITION CORRECTION: the approval asked to prove "the existing 17 worker_saved_opportunities rows are not lost". That table held **0** rows, not 17 — 17 was `customer_requests`, and an ambiguous sentence in the PR propagated the error. Risk was therefore strictly LOWER than approved: DROP NOT NULL could orphan nothing. Proven as 0 → 0 with a null id-fingerprint on both sides. POST-APPLY VERIFIED (production read-back): 6 columns with `request_id` nullable and `public_vacancy_id` present; CHECK and PARTIAL unique index exact; RLS enabled with exactly ONE policy (`worker_saved_opportunities_select [SELECT]`). GRANTS proven by `has_function_privilege`/`has_table_privilege`, not by reading the diff — anon EXECUTE **false** on both RPCs, authenticated EXECUTE **true** on both, anon table SELECT **false**, authenticated table INSERT/UPDATE/DELETE all **false**. BEHAVIOUR proven by executing the real RPCs under `request.jwt.claims`: authenticated worker saves a browsable vacancy OK; duplicate save returns the SAME row id and leaves rows=1; an EXPIRED vacancy is refused (`Vacancy not open`) — the check uses the BROWSABLE predicate the public board uses, not `lifecycle='published'`, which #1196 proved disagree by thousands of ads; a row with NEITHER source and a row with BOTH are refused by the CHECK; an anonymous caller is refused (`Not authenticated`); unsave returns true. RLS ISOLATION proven under `set local role authenticated`: worker A sees 1 own bookmark, worker B sees **0**. `anon` could not even SELECT — refused at the GRANT level before RLS applies. LEGACY internal-demand save/unsave flow re-exercised and still works. PRODUCTION LEFT AS FOUND: every probe row removed; final count **0**, id-fingerprint null, browsable vacancies unchanged at 39,743. ADVISORS after apply: the 2 new functions appear ONLY in the pre-existing `authenticated_security_definer_function_executable` WARN class (359 findings) and in NONE of the 8 `anon_security_definer_function_executable` findings — which is the independent confirmation that the explicit anon revoke took effect. The single ERROR (`security_definer_view` on `public.worker_absence_scheduling`) is PRE-EXISTING and unrelated; this migration creates no view. NO UI shipped with the apply — the /jobs/[id] control follows, because a control against an unapplied table is the fake-feature problem the doctrine forbids. Rollback: `supabase/rollbacks/20260819094500_worker_saved_public_vacancies_v1.down.sql`; its NOT NULL restore DELETES vacancy-sourced bookmarks and therefore ships commented out and guarded — **not authorised against production by this decision**. |
| `20260819110000_notification_events_v5_demand_interest.sql` | `20260819110000` | 2026-08-19 11:37 UTC | Claude Code (autonomous, PROD APPLY AUTONOMY — GREEN class, all conditions met) | **Notification events v5 — the demand-interest types, so the marketplace's defining event finally has a carrier.** PROBLEM: `demand_interest_signals` held FOUR real rows written 2026-07-05 by workers who read a company's demand and raised their hand, while `notification_events` had **0 rows and 0 lifetime inserts**. Every other domain — bookings, engagements, absences, workflows, documents, work tasks — had an emitter; the one event the platform exists for had none. A demand owner learned a candidate existed only by opening /dashboard/company/scouting unprompted, and the worker never learned the company had looked. `spine-signals.ts` had already NAMED and deferred this gap ("no seen-model exists for interest signals, so a count could never clear by visiting") — correct about a derived count, and exactly what a durable row solves, since it clears by being marked read. CHANGE: constraint WIDENING only, via the drop + re-add idiom in one file (PR #321 canonical-green; the v2/v3/v4 precedent on this same table). `event_type` gains `demand_interest_expressed` (recipient: the demand owner) and `demand_interest_reviewed` (recipient: the worker); `entity_type` gains `demand_interest_signal` (→ /dashboard/company/scouting) and `demand_interest_response` (→ /dashboard/opportunities). Strictly a SUPERSET: all 17 prior event types and all 8 prior entity types are restated unchanged, so every existing row stays valid. NO new table, NO RLS change, NO grants, NO SECURITY DEFINER, NO DML. APPLY CONDITIONS (doctrine §4 PROD APPLY AUTONOMY, all satisfied): (a) `migration-safety` GREEN against origin/main — `ok`, no flags; (b) strictly additive/widening; (c) paired rollback shipped at `supabase/rollbacks/20260819110000_notification_events_v5_demand_interest.down.sql` (re-adds the v4 lists; states honestly that v5-typed rows must be deleted first, and does NOT delete data itself); (d) verified post-apply by MCP read — `pg_get_constraintdef` on both constraints shows the new values present and every prior value intact; (e) reported in the session summary. RECIPIENTS discloses nothing new: each is exactly whom the signal's existing RLS policy already admits (`demand_interest_signals_demand_owner_select` for the outbound half, own-worker rows for the return half). ADVISORS AFTER APPLY (re-swept 12:05 UTC): 375 findings — 371 WARN, 3 INFO and the SAME single pre-existing ERROR (`security_definer_view` on `worker_absence_scheduling`). `notification_events` appears **zero** times in the advisor output and the anon-executable SECURITY DEFINER count is **8**, unchanged — this migration created no function, view, policy or grant, so it added no finding and opened no anonymous surface. Merged as PR #1206 with quality + migration-safety + CodeQL green. Rollback: `supabase/rollbacks/20260819110000_notification_events_v5_demand_interest.down.sql`. |
| `20260828090000_lmc_spend_compensation_v1.sql` | `20260828155923` | 2026-08-28 15:59:23 UTC | DI (explicit owner approval: "APPROVE #1305 MIGRATION", 2026-08-28, scope-limited) + Claude Code | **LMC spend compensation v1 — the one path the money ledger did not have.** PROBLEM: `lmc_reverse_v1` reverses only transactions that CREATED a credit lot; it resolves `lmc_lots.transaction_id = original.id` and a `spend` has none, so it fails `lmc_original_not_reversible: spend has no credit lot`. A user debited for an action that then failed or was never delivered had **no in-product remedy at all** — only an admin grant, a different kind behind a different flag, which records restitution as a PROMOTION and makes the ledger lie about why money moved. CHANGE: one new transaction kind `spend_compensation`, one new lot source, one default-false flag `lmc_compensation_enabled` (class `admin`), and ONE SECURITY DEFINER RPC `lmc_compensate_spend_v1` issuing a COMPENSATING CREDIT linked to the spend it answers — never a history mutation, because the ledger is append-only and that is not negotiable. All four CHECKs are REPLACED rather than dropped, so no column is ever unconstrained. **Ledger version/name drift, again:** production stamped APPLY TIME `20260828155923` and kept the repo filename as `name` — match on `name`, never on `version`. Migration SHA-256 (LF, reviewed) `d770c216277982cf8b2103fe6d33020c5aaebc2e7db9f5b7467325307665360a`; reviewed HEAD `3f0e2ce7`, rebased onto main `48b12439` with the hash re-checked as unchanged. **WHAT WAS TRANSMITTED:** the executable DDL only; the comment header carrying `-- @human-gate-approved` was not, for the same reason as the W6 apply — `migration-safety.mjs` reads that marker from the REPO FILE, never from the database. **SECURITY REPAIR THIS ROUND:** the reviewed-and-then-repaired version revoked `public` but NOT `anon`; this project holds privileges granted directly to `anon`, and the 20260722160000 secdef closure only swept functions existing at that version. Left alone an unauthenticated caller could REACH a SECURITY DEFINER function that creates ledger credit (the body would have refused — defence in depth, not a proven exploit). Now `revoke all … from public, anon`. **PREFLIGHT (read-only):** function ABSENT, flag row ABSENT, migration absent from the ledger, and `lmc_transactions` / `lmc_accounts` / `lmc_lots` all **0 rows** — so no real user financial data was in scope, which is what let the owner's "do not mutate real financial data" instruction be honoured without weakening the proof. All four CHECK constraints plus `lmc_settings_key_check` read back at exactly the pre-migration definitions. **POST-APPLY VERIFIED:** ledger row present; `lmc_compensation_enabled` = **false** with policy class `admin`; `stripe_lmc_topups_enabled` and `live_payments_enabled` still `owner_only`; ALL seven flags off. GRANTS proven by `has_function_privilege`, not by reading the diff — anon EXECUTE **false**, authenticated EXECUTE **false**, service_role **true**, ACL exactly `postgres=X/postgres | service_role=X/postgres`, `prosecdef = true`. **BEHAVIOUR proven inside a transaction that was ROLLED BACK** (built on two real pre-existing non-admin profiles; nothing created persisted): flag-off refuses `lmc_compensation_disabled`; foreign actor refused `lmc_actor_not_authorized` (42501); a `promotional_activity` refused `lmc_not_a_spend`; 401 against a 400 spend refused `lmc_over_compensation`; the real compensation returns 400 with the EXPIRY MIRRORED from the consumed lot; the same idempotency key returns the SAME transaction with `already_processed: true` and exactly ONE compensation row; a second full compensation refused `lmc_already_compensated`; `UPDATE` on `lmc_transactions` refused `lmc_append_only`; and `lmc_account_balances` read back `available=1000` (1000 granted − 400 spent + 400 compensated). **ROLLBACK CONFIRMED:** accounts / transactions / lots / consumptions / compensation audit rows all re-read **0**, flag back to `false` with `updated_by` NULL. **NO EXISTING SEMANTICS CHANGED:** all 10 prior transaction kinds still admitted, 7 core LMC RPCs present, 5 ledger triggers still attached, both balance views resolve, `authenticated` SELECT yes / INSERT no, `anon` SELECT no, and `service_role` INSERT **no** — ledger writes stay RPC-only even for it. **STILL OFF:** the capability is live and switched off; turning it on is a separate `admin` decision, and there is **no product surface calling this RPC yet**. Rollback: `supabase/rollbacks/20260828090000_lmc_spend_compensation_v1.down.sql` — refuses outright if any `spend_compensation` row exists (narrowing the CHECK back would mean deleting money records from an append-only ledger); the correct rollback then is operational, flip the flag false and leave the vocabulary. Full gate record: `docs/human-gates/lmc-spend-compensation-gate.md`. |
| `20260829120000_profile_email_identity_binding_v1.sql` | `20260829103802` | 2026-08-29 10:38:02 UTC | DI (explicit owner approval: "#1338 — APPROVED", 2026-08-29, invariant-scoped, "APPROVAL DOES NOT AUTHORIZE CAPABILITY REDUCTION") + Claude Code | **Profile email identity binding v1 — a user-editable field stops being an account identity.** PROBLEM (Phase-1 independent audit C-1, verified on production): `profiles.email` was UPDATE-able by its owner through PostgREST (0004 table-level grant, own-row policy, 0 unique, 0 triggers) while `membership_invite_v1` resolved the invitee by `profiles.email … limit 1`, the two legacy accept RPCs (0036) read the CALLER's identity from `profiles.email`, and the two invitee-side SELECT policies (0027/0025) keyed on it. Reproduced on the local stack: attacker rewrites their own email, accepts the victim's pending worker invitation (`linked`), the victim then gets `no_invitation`. CHANGE (two additive layers): (1) BEFORE INSERT OR UPDATE OF `email` trigger `trg_profiles_email_binding` on `profiles` — a JWT-bearing non-admin may only hold the address the session authenticated (`auth.jwt() ->> 'email'`), else 42501; no JWT subject (service role, owner scripts, cron, signup trigger) and admins are exempt, the same shape as the admin-grant guard; column grants deliberately NOT rewritten (a column REVOKE cannot subtract from a table grant, and enumerating writable columns is how a product path breaks silently). (2) `accept_company_worker_invitation` / `accept_agency_worker_invitation` recreated to read the SESSION's verified email and `company_worker_invitations_select` / `agency_worker_invitations_select` replaced with the same arm — the model the canonical `invitations` family already uses. Invited email stays separate from bound profile: not-yet-registered invitees remain claimable by whoever later authenticates as that address, and nobody else. Pre-apply assertion inside the migration refuses if any `profiles.email` diverges from `auth.users.email` (0 rows). **Ledger version/name drift, as before:** production stamped APPLY TIME `20260829103802`; match on `name`. Migration SHA-256 (LF) `22520f6f92fb4393eed43757e91b0ee9d448cc28bea1a8d078915bc31153b404`; reviewed HEAD `7e5daafb`, rebased onto main `32ecf124`, executable SQL byte-identical, merged as `654bda58` (#1338, `quality` + `migration-safety` green). **WHAT WAS TRANSMITTED:** the executable DDL only, with the file's own `begin;`/`commit;` lines stripped (`apply_migration` supplies the transaction); the comment header carrying `-- @human-gate-approved` was not. **PREFLIGHT (read-only):** 0 diverging email rows, trigger and guard function ABSENT, ledger row ABSENT, 1 pending company invitation / 0 agency / 0 invited memberships. **POST-APPLY VERIFIED:** ledger row present (244 rows); trigger type 23 (BEFORE ROW INSERT|UPDATE) enabled on `public.profiles`; guard is invoker-rights with EXECUTE **false** for anon and authenticated; both accept RPCs `prosecdef = true`, EXECUTE anon **false** / authenticated **true** (proven by `has_function_privilege`); both bodies read `auth.jwt()` and reference no `public.profiles`; both policies read `lower(invited_email) = lower(nullif(auth.jwt()->>'email',''))`; policy count on the three tables unchanged (11); `profiles` grants to `authenticated` unchanged. **BEHAVIOUR proven inside one block that ended with RAISE (everything ROLLED BACK)**, as the synthetic QA worker against the QA-SYNTHETIC company: mismatched own-email write → **BLOCKED 42501**; own authenticated address write → **ALLOWED**; invitee sees the invitation addressed to the session email (1 row); `accept_company_worker_invitation` → **linked**. Rollback of the check confirmed: 0 new audit rows, the pre-existing synthetic invitation back at its prior status, pending total still 1, the worker's email unchanged. No load, no mass writes, no rollback experiment on production. **NOT CHANGED (recorded):** no `UNIQUE(profiles.email)`; no `auth.users` trigger (profiles.email is not re-synced after an auth email change — functional gap); the `no_such_user` oracle in `membership_invite_v1`; invite-side lookups left byte-identical (safe because layer 1 holds). Rollback: `supabase/rollbacks/20260829120000_profile_email_identity_binding_v1.down.sql` — restores the 0036/0027/0025 bodies verbatim and REOPENS the defect; emergency recovery only. Full gate record: `docs/human-gates/profile-email-identity-binding-gate.md`. |
| `20260829130000_anon_write_bounds_v1.sql` | `20260829131502` | 2026-08-29 13:15:02 UTC | DI (explicit owner approval: "#1339 — APPROVED, with the invariant below", 2026-08-29: ANTI-ABUSE SAFETY CEILINGS, NOT product/business limits; "APPROVAL DOES NOT AUTHORIZE CAPABILITY REDUCTION") + Claude Code | **Anonymous write bounds v1 — public intake stays open; anonymous cost gets a ceiling the database enforces.** GAP (Phase-1 independent audit C-2): the three anonymous write paths — `pilot_events` (anon INSERT, `metadata jsonb` with NO size bound), `waitlist` (anon INSERT `with check (true)`, no length CHECK) and `submit_company_need_public_v1` (anon-executable SECURITY DEFINER write, allowlist entry said GAP) — were bounded only by the app's per-Vercel-instance in-memory windows, which a direct PostgREST call with the public key never touches. Proven on the local stack as `anon`: 320/320 events, 70/70 waitlist rows, 40/40 intakes and a 6 KB metadata blob all landed. CHANGE (additive; no anon grant or policy touched): `pilot_events.metadata` must be a JSON object ≤ 4096 bytes; BEFORE INSERT ceilings 300 anonymous rows/min platform-wide and 120/min per profile (SECURITY DEFINER counters — the table's SELECT policy is admin-only); `waitlist` email/source/locale CHECKs mirroring the API route's zod plus 60 signups/hour; `company_need_public_intakes` table CHECKs mirroring every field cap of the RPC plus a `created_at` index; `submit_company_need_public_v1` recreated with the 20260707120000 validation block byte-identical and, after it, an exact-resubmission check (24 h → returns the earlier id, writes nothing), 30 intakes/hour platform-wide and 3 per contact email per 24 h, raising `P0004` which the app maps to its existing honest `rate_limited` state. Ceilings are 10–30× the observed production peaks (anon events 15/min, one profile 11/min, waitlist 3/h, intakes 1/h). **These are anti-abuse safety ceilings, not product limits (owner invariant):** every number is a literal in one place and is raised by a `CREATE OR REPLACE` of the helper/RPC with no table, grant, policy or product code moving; registrations, authenticated employer intake, reads and partner/API paths are untouched; recorded follow-up — move the numbers into a settings row when the first legitimate spike approaches one. No IP address is recorded. **Ledger version/name drift, as before:** production stamped APPLY TIME `20260829131502`; match on `name`. Migration SHA-256 (LF) `3d2e87a685264c7ad1c8348d36e7f2d8817769d5553357cf5ee360f6094775d4`; reviewed HEAD `92bc0f3e`, rebased onto main `654bda58` (baselines 246 → 247 behind #1338), executable SQL byte-identical, merged as `2bf06eec` (#1339, `quality` + `migration-safety` green). **WHAT WAS TRANSMITTED:** the executable DDL only, with the file's own `begin;`/`commit;` stripped; the comment header carrying `-- @human-gate-approved` was not. **PREFLIGHT (read-only):** all 10 constraints, both triggers, both helpers, the index and the ledger row ABSENT; 0 rows in any of the three tables would violate the new CHECKs (1,559 / 3 / 2 rows). **POST-APPLY VERIFIED:** ledger row present (245 rows); 10/10 constraints present, `pilot_events_metadata_bounded` reads back exactly; both triggers enabled; both helpers `prosecdef = true` with EXECUTE **false** for anon and authenticated; index present; `submit_company_need_public_v1` EXECUTE anon **true** / authenticated **true** (the surface stays open) and its body carries the ceilings; anon table grants unchanged (INSERT on `pilot_events` and `waitlist`); policy count on the three tables unchanged (3). **BEHAVIOUR proven inside one block that ended with RAISE (everything ROLLED BACK), as the `anon` role with no JWT — the position of a direct-API caller:** one normal public intake submission → **ACCEPTED** (uuid returned); one normal anonymous telemetry row → **ACCEPTED**; one 6 KB metadata row → **REJECTED 23514**; a direct INSERT into the intake table → **REJECTED 42501**. Row counts before and after identical (1,559 / 3 / 2); 0 verification rows left. No load, no mass writes, no rollback experiment. **PUBLIC SURFACES STILL OPEN (HTTP):** `/lt` 200, `/lt/company-need` 200, `/en` 200, `/en/jobs` 200. Rollback: `supabase/rollbacks/20260829130000_anon_write_bounds_v1.down.sql` — drops the ceilings, CHECKs and index and restores the 20260707120000 body verbatim; REOPENS the gap; emergency recovery only. Full gate record: `docs/human-gates/anon-write-bounds-gate.md`. |
| `20260829140000_work_hour_allocations_v1.sql` | `20260831161725` | 2026-08-31 16:17 UTC | DI (explicit owner approval, 2026-08-31 closure session, verbatim: "M3_MIGRATION_APPROVAL: APPROVE / HOURS_PRODUCT_GATE_WAIVER: APPROVE. Approval scope is limited strictly to the fresh #1344 / package 0010 implementation") + Claude Code | **Work hour allocations v1 — the canonical row-level hour FACT (M3, decision package `docs/DECISIONS/0010-owner-migration-decision-package-2026-08-31.md` Item 2).** Additive only: 1 table `work_hour_allocations` (15 columns; worker/enterer never collapsed; correction via `correction_of`/`superseded_by`, the journal idiom; NO unique on (worker,date[,object]) by design — the overwrite bug this table exists to prevent), 1 nullable `work_objects.color_hex` + format CHECK, 3 read-path indexes, `set_updated_at` trigger, tight grants (anon revoked entirely; authenticated SELECT/INSERT/UPDATE only — no DELETE, no TRUNCATE for any client role), RLS mirroring `timesheets` (select: owns_worker OR manages_organization OR is_admin; insert: entered_by forced to caller; update: same parties, tenant unmovable; NO delete policy). **Ledger version/name drift, as before:** production stamped APPLY TIME `20260831161725`; match on `name`. Repo file at merge commit `44e9afa1` (#1344 squash, `quality` + `migration-safety` [STRUCTURAL-GREEN, RISK-ACKNOWLEDGED via `-- @human-gate-approved`] both green; the annotation + the scoped `/dashboard/hours` waiver were added in the same owner-approval commit `6cb800b3`). Migration SHA-256 (LF) `2170ec39c581e45eadf39611bc608575c5423aa47abf74e312c2b66fb793d178`. **WHAT WAS TRANSMITTED:** the executable DDL verbatim; long comment-only rationale blocks compressed to a pointer citing the repo file + sha256 (established precedent — the DDL statement set is byte-equivalent, verified statement-by-statement). **PREFLIGHT (read-only, same session):** `manages_organization`/`owns_worker`/`set_updated_at`/`is_admin` all present (1 each); `work_hour_allocations` name FREE; `work_objects` 0 rows; `timesheets` 1 row — byte-identical to package 0010's re-review. **POST-APPLY VERIFIED:** ledger row present; 15 columns; RLS enabled; exactly 3 policies (insert/select/update — no delete); 4 indexes; 1 trigger; `color_hex` present; grants exact (anon ABSENT; authenticated INSERT,SELECT,UPDATE; service_role without TRUNCATE). **BEHAVIOUR proven on production, every probe rolled back, zero residue re-verified (0/0/0):** anon select → **42501**; identityless authenticated select → 0 rows; identityless insert → **42501**; REAL org owner (membership role `owner`) insert on own org → **ADMITTED**, visible, update 7.5→8.00 persisted (updated_at>created_at inconclusive inside one transaction — `now()` is transaction-fixed; trigger existence schema-verified); forged `entered_by` → **42501**; cross-tenant insert into a foreign org → **42501**; client `DELETE` → **42501** (grant layer). **HONEST SCOPE (package 0010):** this closes the MISSING-FACT half of M3 only; `timesheet_compute_lines_v1` does not yet read allocations — timesheets stay honest-empty until the compute-wiring follow-up (same owner-approved sequence) lands. |
| `20260831170000_timesheet_compute_allocations_v1.sql` | `20260831170936` | 2026-08-31 17:09 UTC | DI (same owner approval sequence as `20260831161725` — 2026-08-31 closure session, "wire the actual timesheet compute path", scope: fresh #1344 / package 0010) + Claude Code | **Timesheet compute wiring (M3 follow-up slice) — timesheets learn to read the canonical hour FACT.** Re-issues `timesheet_compute_lines_v1(uuid,uuid,date,date)` under the same name/signature (the established idiom — third re-issue after 20260818150000/20260819220000; the three internal SECDEF callers in 20260817170000 pick it up automatically). Journal derivation preserved VERBATIM from 20260819220000; adds: `alloc` CTE (direct `organization_id` tenant key, `superseded_by IS NULL`, `status <> 'rejected'`), ALLOCATION-WINS dedupe (an entry referenced by a live allocation's `journal_entry_id` is excluded from journal lines — one hour fact never counts twice; NOT-IN NULL trap avoided by construction), allocation lines (`derivedFrom: work_hour_allocation`, day-ordered, 500-line cap ACROSS both sources), totals over both, doc source `work_hour_allocations+journal_entry_metrics`, and one NEW narrowing-only SECDEF disclosure defence (object/project TITLE join requires `wo.organization_id = p_organization_id` — can only withhold a foreign org's object name, never invent). Revokes re-asserted (EXECUTE false for public/anon/authenticated — verified post-apply). **Ledger version/name drift, as before:** production stamped `20260831170936`; match on `name`. Repo file at merge commit `c538fd8a` (#1379 squash; `quality` + `migration-safety` [STRUCTURAL-GREEN, RISK-ACKNOWLEDGED] green). File SHA-256 (LF) `8ed3a05ea00bbb4ede6724b7285707650877e555bac64c70037b77ff4061eb90`. **WHAT WAS TRANSMITTED:** the executable body verbatim from `create or replace` through the revokes (function comments are prosrc and travelled verbatim); the file's own `begin;`/`commit;` stripped; the long header compressed to a pointer citing file + sha256 (established precedent). **DB-PROOF (pre-merge, throwaway Postgres, real files verbatim): 51/51** — defect reproduced BEFORE (528 allocations → 0 allocation lines); AFTER 71.00h/12 lines; dedupe ONE line; superseded+rejected excluded, correction counts once; journal-only control worker byte-identical lines; cross-tenant closed both ways incl. foreign object name withheld; 521→500 cap; rollback restores exact prior prosrc md5; re-apply clean. **POST-APPLY VERIFIED:** ledger row present; prosrc reads `work_hour_allocations`; `prosecdef` true; EXECUTE anon false / authenticated false. **CHAIN PROVEN ON PRODUCTION (single transaction, ROLLED BACK, residue 0/0/1/1 = pre-probe):** real org owner (also worker) records the pilot scenario — 8h Objektas 01 + 2h Objektas 05, one day — then `create_timesheet_v1` returns a draft whose snapshot computes `totalHours: 10, lineCount: 2`, source `work_hour_allocations+journal_entry_metrics`, first line `derivedFrom work_hour_allocation` with the note as title and the object title resolved; ONE `timesheet_events` audit row. **HONEST SCOPE:** M3 compute chain closed (hours → compute → timesheet snapshot). The submit→review→approval segment requires an org-published timesheet workflow template (`submitTimesheetAction` stops honestly BEFORE any write without one) — product configuration, not a defect; authenticated BROWSER journey over /dashboard/hours folds into owner Act B. Rollback: `supabase/rollbacks/20260831170000_timesheet_compute_allocations_v1.down.sql` (restores 20260819220000 verbatim; re-opens honest-empty timesheets). |

## Applied 2026-08-02 — W9 production release (detail)

Both entries below were applied to production in the order shown, with a full verification gate between them. W6 (`20260802120000`) and W12 (`20260802150000`) were deliberately EXCLUDED from this release and remain deferred.

- **`20260802170000_organization_rls_hardening_v1.sql` — organization RLS hardening (W9 slice 2; closes the audit P0 `organizations_select using (true)` and the latent `engagement_contexts` self-write escalation). **APPLIED TO PRODUCTION 2026-08-02 19:38:43 UTC** (ledger version `20260802193843`) under a SECOND, separate owner approval that explicitly authorised only the two W9 migrations. State: `W9_PRODUCTION_MIGRATIONS_APPLIED_AND_VERIFIED`.**
  **Gate record.** The owner reviewed the package on PR #980 and approved exactly three findings — `security-definer-function` (`belongs_to_organization`, `search_organizations_directory_v1`), `grant-or-revoke` (the `REVOKE insert/update/delete` on `engagement_contexts` plus the two definer `grant execute` lines) and `alter-drop-policy` (`organizations_select`, `engagement_contexts_write`) — confirming there is NO data backfill and NO production-data DML, that all three are necessary to the RLS + RPC-only model, and that they must stay VISIBLE as human-gated notices rather than be silenced. Only then was `-- @human-gate-approved` added; `migration-safety` went RED → GREEN `[human-gated]` with all three findings recorded as bypassed notices. The approval covered gate marking + rebase onto the latest `main` + push + merge + the ordinary application deploy, and **explicitly excluded** `apply_migration`, manual production SQL, production policy/grant changes, production seed, production data mutation, destructive production proof and production rollback. Merge order/ratchet: rebased onto `17fa290c` (#982, W12 slice 3); real migration count 171 → **172**, both pinned baselines at 172. Neither #981 nor #982 touches `organizations`, `engagement_contexts`, any policy, or any grant, so the rebase surfaced no new authorization or migration-safety finding.
  **What it changes.** (1) NEW SECURITY DEFINER helper `belongs_to_organization(uuid)` — TRUE when the caller holds ANY engagement in the org with `status='active'` (membership, not authority; mirrors `manages_organization()` minus the role filter). (2) REPLACES `organizations_select` (0013 line 327) with `owner_profile_id = auth.uid() or belongs_to_organization(id) or is_admin()`. (3) NEW SECURITY DEFINER `search_organizations_directory_v1(text)` — the one legitimate cross-org surface (`/dashboard/network` invitation search), re-opened at a FIXED four-column projection (id, coalesced display name, organization_type, country), term bounded to 80 chars / min 2 / metacharacters stripped / `limit 20`, granted to `authenticated` only. (4) REPLACES `engagement_contexts_write` (0013 line 334) with admin-only and REVOKEs `insert, update, delete` from `authenticated` + `anon`. ZERO DML at apply time.
  **Deliberately NOT done.** No `public_profile_enabled = true` arm on the row policy: a row-level policy cannot hide COLUMNS, so that would expose `legal_name` / `vat_number` / `owner_profile_id` / `trust_score` for every published org. The public contract stays the allowlisted SECURITY DEFINER readers from `20260719120000` — no second public organization system. `engagement_contexts_select`, `organizations_write_admin` and the mirror triggers are untouched.
  **Production read-only preflight (2026-08-02, counts only, no PII).** `organizations` = 10 rows; `public_profile_enabled = true` = **0**; with `vat_number` = 0; with `public_contact_email` / `phone` = 0 / 0; with `owner_profile_id` = 10; with `legal_name` = 6. Live `pg_policies` confirmed `organizations_select` qual = `true` and `engagement_contexts_write` still carries the `profile_id = auth.uid()` arm — **both findings reproduce in production**. Grants: `authenticated` = SELECT only on both tables; `anon` = none (so anon direct SELECT was already blocked). `relforcerowsecurity` = false on both tables and every definer function is owned by `postgres`, so no SECURITY DEFINER RPC is subject to these policies. Because ZERO organizations are published, tightening the policy removes NO reachable public surface in production.
  **Correction recorded.** `20260719120000_business_public_profile.sql` line 6 asserts "the owner-scoped RLS on `organizations` is UNCHANGED". That was FACTUALLY WRONG — the policy was `using (true)`, never owner-scoped — so the opt-in publication boundary that migration built was bypassable by querying the table directly. The same wrong assumption is corrected in `apps/web/lib/invitations/network.ts` and `apps/web/lib/company/employer-company-context.ts`.
  **Compatibility bridge (now historical).** Between merge and production apply, `searchPeopleAndCompanies` called the RPC and detected `42883` (undefined function), falling back to the pre-hardening table read — which worked precisely because the permissive policy was still live. A non-42883 error surfaced instead of silently degrading. Since 2026-08-02 19:38:43 UTC the RPC exists in production, so the live path is the RPC and the 42883 branch is dead code retained only as a safety net.
  **Rollback.** `supabase/rollbacks/20260802170000_organization_rls_hardening_v1.down.sql` restores both 0013 policies VERBATIM (including `using (true)`) and drops both new functions. It is labelled in-file as RE-OPENING the P0 and is an emergency measure only; it deliberately does NOT re-grant DML that 0013 never granted.
  **Behavioural proof — 57/57 (`scripts/db-proof/w9-organization-rls-hardening.sh`).** Throwaway Postgres 15 container on its own name/port; the shared local stack is never touched. The prelude rebuilds the real 0013 posture (including `organizations_select using (true)`) and every probe runs under `set local role authenticated`/`anon` — never as superuser — so RLS actually decides. Both migrations and the rollback are executed VERBATIM; nothing is re-implemented. BEFORE: a stranger reads all 3 orgs including `owner_profile_id`, `vat_number` and `public_contact_email` — the P0 reproduces behaviourally, not just in `pg_policies`. The latent P1 is proven REAL the same way: after one simulated `grant insert … to authenticated`, a stranger successfully self-inserts a `relationship_slug='manager'` row. AFTER: owner 1 / active employee 1 / active manager 1 / ended member 0 / stranger 0 / admin 3; the PUBLISHED org is still **not** row-readable by a stranger (publication is not a policy arm); `owner_profile_id`, `vat_number`, contact email/phone and `legal_name` all return 0 rows to a stranger; a stranger gets an EMPTY RESULT rather than a permission error (no existence oracle); `anon` is refused at the grant layer. Directory RPC: a non-member still finds an org by name, the signature carries exactly 4 columns and no private field, a 1-char term and a bare `%` both return 0, `anon` cannot execute. Writes: with the stray GRANT re-armed, self-INSERT of a manager row, employee→manager promotion, moving `organization_id`, ended→active reactivation and DELETE are ALL refused by the policy alone, while reading your own memberships still works. W9 slice 1 parity via the REAL `end_org_membership_v1`: active manager `manages_organization`=true → owner revokes → false, org read drops to 0, status `ended`, 1 audit row; last-owner protection returns `last_owner`; an unrelated caller gets `not_found`, NOT `not_authorized` — the deliberate anti-oracle at 20260802160000:185-191. Rollback: applies cleanly, re-opens the P0 (stranger back to 3 — by design), drops both new functions, leaves slice 1 intact, mutates NO data. Re-apply: clean and byte-identical policy `qual`.
- **`20260802160000_org_membership_revocation_v1.sql` — organization membership revocation (W9 slice 1, closes audit finding P0-1). **APPLIED TO PRODUCTION 2026-08-02 19:35:58 UTC** (ledger version `20260802193558`), FIRST of the two-step W9 release, under a separate owner approval.**
  **Gate record.** The owner reviewed the human-gate package on PR #975 (2026-08-02) and approved the three migration-safety findings — `security-definer-function`, `grant-or-revoke`, `data-dml` (an `UPDATE` in the FUNCTION BODY; the migration performs **zero** DML at apply time). Only then was the canonical `-- @human-gate-approved` marker added; `migration-safety` went RED → GREEN `[human-gated]` with all three findings recorded as `::notice … bypassed`, never silenced. That approval covered rebase + gate marking + PR merge + the normal application deploy, and **explicitly excluded** `apply_migration` against production Supabase, manual production SQL, production data mutation, production seeding and any production destructive proof. **Production status: `PENDING_SEPARATE_OWNER_APPROVAL`. Nothing has been applied to prod `gorgitwvdzxbnaxhrsrw`.** Merge order/ratchet: rebased onto `578eb3e2` (#978, W8 slice 1) with zero conflicts; real migration count 168 → **169**, both pinned baselines (`product-readiness.test.ts` `SPRINT_BASELINE`, `market-map-read-layer-v1.test.ts`) set to 169. #975 merged FIRST of the three open migration PRs, so #976 and #974 must each rebase and take 170 then 171 — two migrations must never share a ratchet result. ONE new SECURITY DEFINER function `end_org_membership_v1(p_engagement_id uuid, p_reason text)`; **zero** schema change, **zero** RLS/policy change, **zero** table-grant change, no DML, no DELETE. PROBLEM: membership on the canonical `engagement_contexts` spine (0013) was irrevocable — nothing moved `status` off `'active'` (`add_org_member`/`grant_org_manager` only INSERT; `set_engagement_journal_review` flips a boolean) and `authenticated` holds only `GRANT SELECT` (0013), so not even a self-leave was reachable. A dismissed manager kept `manages_organization()` forever, and with it the org journal (`journal_entries_select`), the membership list (`engagement_contexts_select`), invitation sending (`create_invitation_v1`), journal review (20260530140000) and — once W6 slice 3 lands — the right to reply/dispute in the ORGANIZATION's name. FIX: the RPC moves the engagement to the ALREADY-EXISTING terminal `status = 'ended'` (0013 CHECK allows `active|paused|ended`), clearing `journal_review_enabled` and `is_primary` and stamping `ended_at`. Nothing is deleted; the row and its hash chain survive. Authority is recomputed **naturally** — every helper above already filters `status = 'active'`, so **no policy, no helper and no W6-specific exception is touched**. Authority ladder: admin → any; org owner (`organizations.owner_profile_id`) → any; manager (`manages_organization`) → `employee|collaborator|consultant|freelancer|viewer` ONLY (never another `manager`/`owner`/`external_manager` — no lateral escalation, mirroring owner-only `grant_org_manager`); self → own membership. LAST-OWNER PROTECTION (both checks, before any write): the target must not be the org's registered `owner_profile_id`, and a `'owner'` engagement must not be the last active one. Transfer stays out of scope (W9 audit: MISSING) but the guard keys on the CURRENT owner pointer, so a future transfer path automatically un-protects the previous owner's stale `'owner'` engagement. Outcomes never raise: `ended` / `already_ended` (idempotent, **no** second audit row) / `not_found` (also returned to unrelated callers — no existence oracle) / `not_org_scoped` / `not_authorized` / `last_owner`. AUDIT: one append-only `audit_logs` row per real state change (`end_org_membership`) carrying actor, `occurred_at`, `from_role`/`to_role`, `from_status`/`to_status`, `actor_capacity`, `self_initiated` and the optional reason. Grants: PUBLIC + anon REVOKEd, `authenticated`-only EXECUTE (mirrors applied 20260722160000 hygiene). NO `@human-gate-approved` marker — SECURITY DEFINER + GRANT classify it RED by design and it ships UNAPPLIED. App degrades honestly: `endOrgMembership` detects 42883 → `needs_migration`, the panel offers no fake removal. Guards: `apps/web/lib/guards/org-membership-revocation.test.ts` (28 assertions). Two-account authorization E2E: `apps/web/tests/e2e/w9-membership-revocation.spec.ts` (local stack only). Paired rollback: `supabase/rollbacks/20260802160000_org_membership_revocation_v1.down.sql` — drops only the function; already-ended memberships **stay ended** (a rollback must never silently re-grant revoked authority).

## Applied 2026-08-03 — W11 assigned-worker project read (detail)

- **`20260803090000_project_assigned_worker_read_v1.sql` — assigned-worker project read + closure of the tenant-blind `live` read leak (W11 audit slice 2; closes P0-2 and P1-2). APPLIED TO PRODUCTION 2026-08-03 under a SEPARATE owner approval.** Production ledger row: version **`20260803200712`**, name **`20260803090000_project_assigned_worker_read_v1`**, applied **2026-08-03T20:07:12Z** to prod `gorgitwvdzxbnaxhrsrw` via the Supabase migration path with the exact merged SQL (no hand-written replacement). **Ledger drift note:** as with `20260723120000_company_worker_engagements_v1` (recorded under version `20260723182516`), production stamps the APPLY TIME as `version` and preserves the repository filename as `name` — match on `name`, never on `version`. Exactly one ledger row was added.

  **Catalog proof.** `public.is_assigned_to_project(p_project_id uuid)` exists — owner `postgres`, `SECURITY DEFINER` = true, `search_path=public` pinned, volatility `stable`. Grants are exactly `EXECUTE:authenticated` and `EXECUTE:postgres`; **neither `anon` nor `PUBLIC` holds EXECUTE**, confirming the by-name anon revoke landed. `projects_select` is now `(owns_company(company_id) OR is_admin() OR is_assigned_to_project(id))` — the tenant-blind `status = 'live' AND auth.uid() IS NOT NULL` branch is **gone**.

  **RLS actor matrix — rolled-back authenticated probes (`set local role` + `request.jwt.claims`, every probe in a transaction ending in `ROLLBACK`).** Company owner: reads own project (target project visible, 4 of 5 rows). Platform admin: reads all 5. Unrelated worker: **0 rows**, helper returns `false`. Ended assignment: helper returns `false` (proved by flipping the assignment to `ended` inside a transaction that was rolled back). Anonymous: hard `42501 permission denied for table projects` — `anon` holds no table grant at all, so RLS is not even reached.

  **Known proof gap — stated, not papered over.** Production's single active assignment is a SELF-assignment: the assigned worker's `profile_id` equals the owning company's `profile_id`. So no real row can separate the `owns_company` branch from the new `is_assigned_to_project` branch end-to-end. The new branch is therefore proved at the FUNCTION level (`true` for the assigned worker, `false` for an unrelated worker, `false` for an ended assignment) plus the verified policy expression in the catalog. Producing an end-to-end assigned-non-owner policy proof would require creating production data, which this approval explicitly did not authorise.

  **Authenticated browser proof: NOT PERFORMED.** No sanctioned production QA identity exists, and creating one — or using a real account — was prohibited. SQL/RLS proof above is the release minimum actually met. This gap is recorded deliberately rather than claimed as browser-verified.

  **No data mutation.** Row counts before and after are identical: `projects` 5 (all `draft`), `project_worker_assignments` 1 (1 `active`). No project status was mutated, nothing was published out of `draft`, no assignment was created, and no user-facing write was performed. The migration contains zero statement-level DML.

  **Observability (post-apply window).** No new PostgREST 5xx, no policy recursion, no missing-function errors, and no unexpected application errors. The only post-apply ERROR lines in the Postgres log are the deliberate negative probes above (`permission denied for table projects` from the anon probe) and one malformed diagnostic query by the operator. Security advisors: **0 ERROR-level**; `is_assigned_to_project` appears only under `authenticated_security_definer_function_executable`, which is the intended design (EXECUTE granted to `authenticated`), and NOT under `anon_security_definer_function_executable`.

  **Rollback available but NOT authorised.** `supabase/rollbacks/20260803090000_project_assigned_worker_read_v1.down.sql` restores the original policy verbatim *including* `status = 'live'`, so rolling back RE-OPENS P1-2 and re-closes P0-2. Emergency use only.

## Applied 2026-08-03 — W12 atomic double-booking prevention (detail)

- **`20260802150000_booking_atomic_double_booking_v1.sql` — atomic booking acceptance + double-booking prevention (W12 slice 1). APPLIED TO PRODUCTION 2026-08-03 under a SEPARATE, explicit two-part owner approval.** Production ledger row: version **`20260803203723`**, name **`20260802150000_booking_atomic_double_booking_v1`**, applied **2026-08-03T20:37:23Z** to prod `gorgitwvdzxbnaxhrsrw`. Repo file SHA-256 (CRLF worktree) `61134450525202b769347380735e43ed4a430124b17d6206cdd93dc6a5f53c8b`, verified byte-identical to `origin/main` `939b40ee` modulo line endings. **Ledger drift, third occurrence:** production again stamps APPLY TIME as `version` and preserves the repo filename as `name` (cf. `20260723182516` for A1 and `20260803200712` for A2) — match on `name`, never on `version`. Exactly one ledger row was added.

  **Why this needed TWO owner decisions.** The merged file's `@human-gate-approved` marker covered four migration-safety findings for PR #976 but **explicitly excluded installing `btree_gist` in production** — while `create extension ... btree_gist` is the migration's first statement. The owner therefore approved (1) installing `btree_gist` v1.7 in schema `extensions` and (2) applying the migration, as two separate decisions on 2026-08-03. Neither was inferred from the merge.

  **Apply path.** Applied through the Supabase migration runner with the exact merged SQL — no hand-written substitute. The file's own outer `begin;`/`commit;` pair (lines 142 and 392) was omitted because the runner supplies the transaction; a nested `commit;` would have committed the runner's transaction early and left the ledger insert outside it. Every executable statement and inline comment is verbatim. `supabase db push` was deliberately NOT used: it would have applied unrelated pending migrations (W6 experiences, company locations, agency clients), which no approval covered.

  **Extension proof.** `btree_gist` — version **1.7**, schema **`extensions`**, owner `supabase_admin`. It installs gist opclasses/operators for common scalar types and **nothing else**: no application table, column, row or policy is touched by the extension. It raises no Supabase security advisory (it is not in `public`, so `extension_in_public` does not apply).

  **Constraint proof.** `booking_requests_no_overlapping_accepted`, contype `x`, definition exactly as intended: `EXCLUDE USING gist (worker_id WITH =, daterange(start_date, COALESCE(expected_end_date, start_date), '[]') WITH &&) WHERE ((status = 'accepted') AND (start_date IS NOT NULL))`. Partial and inclusive-bound `'[]'` semantics preserved — touching bands conflict, adjacent bands do not. It is the only exclusion constraint in the database.

  **RPC proof.** `respond_booking_request_v3` now carries all four layers: `FOR UPDATE` row lock taken FIRST, `pg_advisory_xact_lock(hashtextextended(worker_id))` taken AFTER the row lock (one consistent lock order, so two accepts cannot deadlock), the status re-check evaluated after the lock (with an idempotent same-decision return that writes no second audit row), and `23P01` conflict classification. **A1's engagement bridge is preserved** — the `company_worker_engagements` insert with `on conflict (source_booking_id) do nothing` is intact, so applying W12 did not regress the booking→engagement bridge. `respond_booking_request` (v1) and `respond_booking_request_v2` are now thin delegators onto v3 with their original signatures and `text` return types unchanged; the race-prone bodies are gone. All three remain `SECURITY DEFINER` with `search_path=public` pinned, and grants are exactly `authenticated:EXECUTE` + `postgres:EXECUTE` — **no anon, no PUBLIC**.

  **No data mutation.** Before and after are identical: `booking_requests` **0** (0 accepted, 0 proposed), `booking_request_events` 0, `company_worker_engagements` 0, `projects` 5, `project_worker_assignments` 1. Zero pre-existing overlaps, so the incoming constraint could not fail on existing data — this was the lowest-risk moment the migration will ever have. No booking row was created or modified; the migration performs zero statement-level DML (the classifier's `data-dml` finding matches an `update` INSIDE the v3 function body).

  **Concurrency proof — LOCAL, not production.** The two-session destructive proof is `scripts/db-proof/booking-atomic-double-booking.sh` (with its `.prelude.sql` / `.seed.sql`), run against a throwaway local Postgres. It was deliberately NOT re-run against production: seeding bookings, creating QA accounts and destructive concurrency tests were all explicitly outside the approval. **Production proof is therefore catalog-level only** — extension, constraint definition, function bodies, grants, ledger and row counts. No production booking has ever existed, so no production traffic exercised the new path.

  **Observability (post-apply).** No Postgres errors, no PostgREST 5xx, no `PGRST202`, no `42883`, no policy recursion, and no `23P01` from real traffic (there is no booking traffic — the table is empty). Security advisors are byte-for-byte unchanged from the pre-apply snapshot: **0 ERROR**, 212 WARN, 1 INFO, with no new finding attributable to this migration. A2 remains healthy: `is_assigned_to_project` present and `projects_select` still `(owns_company(company_id) OR is_admin() OR is_assigned_to_project(id))`.

  **Rollback available, NOT executed and NOT authorised.** `supabase/rollbacks/20260802150000_booking_atomic_double_booking_v1.down.sql` drops only the exclusion constraint and restores the pre-slice RPC bodies verbatim. It mutates no booking row, and it **deliberately leaves `btree_gist` installed** — dropping a shared extension is never part of a feature rollback, and an installed-but-unused extension is inert. Running it restores a KNOWN P0: two employers can hold overlapping accepted bookings for the same worker under concurrency.

## Deferred (committed/known, NOT applied)
- **`20260818120000_workflow_template_management_v1.sql` — workflow template MANAGEMENT v1: the one-click default template pack + versioned template administration for the canonical Workflow & Approval Engine. HUMAN GATE: PENDING APPLY BY LEAD (owner mandate 2026-08-17, autonomous functional completion train V2 §4 migration authority) — the LEAD session applies via Supabase MCP `apply_migration`; do NOT apply from any other session. APPLY AFTER `20260817130000_workflow_engine_v1.sql` (asserted in-file: raises if the engine tables or `publish_workflow_version_v1` are missing).** *Added 2026-08-18.* THREE new SECURITY DEFINER commands and nothing else — **zero** new tables, columns, policies, triggers or indexes, **zero** existing objects modified or recreated, **zero** DML at apply time. (a) `create_workflow_definition_version_v1(text, jsonb)` — authors version max(version)+1 of an EXISTING definition as a DRAFT (`published_at` untouched; publishing stays the engine's own `publish_workflow_version_v1`), validating every step against the SAME closed vocabulary `create_workflow_definition_v1` enforces (modes single/all/any; rules org_role/profiles/requester_manager; deadline 1..2160; escalation action ONLY `mark_escalated`) in full BEFORE the first write; `for update` on the definition row so `max+1` cannot race; 50-version cap; returns the new version id as uuid-as-text. (b) `set_workflow_definition_active_v1(text, text)` — flips `is_active`; touches the definition row and NOTHING else, so a request already in flight is unaffected in every way. (c) `install_default_workflow_pack_v1(text)` — the one-click installer; `p_organization_id` is its ONLY parameter and the pack is a literal inside the function body, so it cannot be used to inject an arbitrary approver rule. IDEMPOTENT: per context it SKIPS when the org already has an active definition with a published version (and never overwrites an existing slug); a repeat call is all-skips. Returns `{outcome, installed[], skipped[]}`. THE PACK — 8 definitions, one step each, `approval_mode 'single'`, `approver_rule {"kind":"org_role","roles":["owner","admin"]}`, `escalation_rule {"action":"mark_escalated","notify_roles":["owner","admin"]}`: `timesheet_default`/timesheet/168, `employee_request_default`/generic_request/168, `agreement_default`/agreement/336, `procurement_default`/procurement/168, `business_trip_default`/business_trip/168, `expense_default`/expense/168, `invoice_default`/invoice/168, `management_decision_default`/management_decision/336. EXACTLY ONE `generic_request` template is seeded, deliberately: employee requests resolve BY SLUG (`employee_request_default` fallback) while org document approval resolves BY CONTEXT with an unordered `.find()`, so a second one would make document approval route non-deterministically. `org_role[owner,admin]` and NOT `requester_manager` because the engine's requester_manager rule excludes the requester: 12 of production's 13 organizations are single-person, so that rule would resolve to ZERO approvers and `start_workflow_instance_v1` would refuse every submission with `no_approvers`. Honest consequence, stated in the migration header, the gate doc AND the UI: in a single-person organization the owner approves their own submissions and the audit trail records that truthfully. ESCALATION NEVER APPROVES — `mark_escalated` is the only action written anywhere; no vocabulary is widened. RUNNING INSTANCES ARE IMMUNE BY CONSTRUCTION — none of the three commands reads or writes `workflow_instances` / `_instance_steps` / `_instance_approvers`; the engine snapshots steps and resolves approvers at START, so publishing a new version or retiring a template affects NEW instances only. Carries `@human-gate-approved` under the owner mandate 2026-08-17 §4 (the annotation states the ROUTE; the apply act belongs to the lead). Gate doc: `docs/human-gates/workflow-template-management-gate.md`. Consumer: the workflow templates panel inside the approvals area of `/dashboard/network#approvals` (`apps/web/app/[locale]/dashboard/network/workflow-templates-panel.tsx` + `apps/web/lib/approvals/*`) detects 42P01/42703/42883/PGRST202 and shows an honest "prepared, not enabled yet" state until applied. DB PROOF (throwaway Postgres 15; engine + this migration + the rollback executed VERBATIM): `scripts/db-proof/workflow-template-management-v1.sh` — install idempotency, version create+publish (new instances take the new version, a RUNNING instance keeps its snapshot), activate/deactivate leaving a running instance untouched, the authority matrix (anon/member/manager/owner/admin/wrong-org/revoked), escalation-vocabulary rejection, the CROSS-TENANT negative (an approver of org A cannot decide an instance of org B, proven against the real `decide_workflow_step_v1`), and rollback → re-apply. Guard: `apps/web/lib/guards/workflow-template-management.test.ts`. Paired rollback: `supabase/rollbacks/20260818120000_workflow_template_management_v1.down.sql` — drops exactly the three commands and DELETES NO ROW (deleting a definition would destroy the approval history of every instance that ran on it).
- **`20260817190000_employee_lifecycle_v1.sql` — Employee Lifecycle v1 on the CANONICAL employment record `engagement_contexts` (train G, autonomous functional completion train V2). PENDING APPLY BY LEAD — the lead session applies via Supabase MCP `apply_migration` after PR review; apply AFTER `20260718170000_assets_logistics` (already applied) — asserts `end_org_membership_v1` + `manages_organization` + `asset_assignments` exist at apply time.** *Added 2026-08-17.* FOUR additive NULLABLE `engagement_contexts` columns (`lifecycle_stage` closed vocab onboarding/active/probation/change_pending/offboarding/ended; `probation_until` date; `ended_reason` closed vocab resignation/termination/contract_end/mutual_agreement/retirement/other; `ended_note` ≤500) — NO backfill DML: a NULL stage READS as 'active' (or 'ended' when `status='ended'`) via one COALESCE rule mirrored by the TS read helper `deriveLifecycleStage`. SEVEN new tables: append-only trigger-immutable `engagement_lifecycle_events`; `onboarding_templates` + `onboarding_template_items` (org-scoped authoring, kinds task/document_ack/asset_issue/training_note/custom, caps 30×30); `onboarding_runs` + `onboarding_run_items` (template SNAPSHOT bound to one engagement, one open run per EC via partial unique, per-item status/responsible/REFERENCE links verified against the REAL rows — `work_tasks` assignee+done, `document_acknowledgements` assignee+acknowledged, `asset_assignments` worker+open); `offboarding_runs` + `offboarding_run_items` (checklist GENERATED from asset reality — one required `asset_return` item per OPEN org-scoped assignment, linked by reference and completable only when the assignment really reads 'returned' via `return_asset_v1`; plus access_removal + final_evidence confirm items + ≤20 bounded custom items). THREE definer visibility helpers (`can_view_engagement_lifecycle_v1` — worker self OR sanctioned dual-arm `manages_organization` OR admin; run-level delegates) + TWELVE SECURITY DEFINER commands (`create_onboarding_template_v1`, `start_onboarding_run_v1`, `assign_onboarding_item_v1`, `set_onboarding_item_status_v1`, `complete_onboarding_run_v1`, `cancel_onboarding_run_v1`, `start_offboarding_run_v1`, `set_offboarding_item_status_v1`, `complete_offboarding_run_v1`, `cancel_offboarding_run_v1`, `set_engagement_lifecycle_stage_v1` — probation stage+date / change_pending stage+note ONLY per the binding v1 scope, `end_engagement_lifecycle_v1` — reason/type/note capture AROUND the applied canonical `end_org_membership_v1`, which it CALLS, never forks: authority ladder + last-owner protection + audit_logs row stay the single truth; refuses `offboarding_open` while a run is open; an engagement with NO run still ends directly). Completing all required onboarding items flips stage onboarding→active through the RPC with history; workers may self-confirm ONLY document_ack/training_note/custom or assigned items (SQL-enforced). RLS fail-closed SELECT-only; writes RPC-only (explicit REVOKE, zero write policies); anon NOTHING; templates manager-visible only. NO notification-constraint touch, NO CWE/roster/invitation/membership/document-engine/workflow-engine/task-file changes (sibling trains own those). Carries `@human-gate-approved` under the owner mandate 2026-08-17 §4 (annotation states the ROUTE; the apply act belongs to the lead). Gate doc: `docs/human-gates/employee-lifecycle-gate.md`. Consumers: employer `#lifecycle` section on /dashboard/company + worker "My onboarding" on /dashboard/start (`apps/web/lib/lifecycle/*`) detect 42P01/42703/42883/PGRST202 and show an honest "not enabled yet" state until applied. Guard: `apps/web/lib/guards/employee-lifecycle.test.ts`. DB PROOF (throwaway Postgres 15, migration + rollback VERBATIM, per-role probes incl. attacker/wrong-org/anon/direct-write): `scripts/db-proof/employee-lifecycle.sh` — **85/85**. Paired rollback: `supabase/rollbacks/20260817190000_employee_lifecycle_v1.down.sql` (drops only the new objects + the 4 columns; memberships ended through the canonical path STAY ended).
- **`20260817170000_timesheets_v1.sql` — timesheets v1: period hour documents DERIVED from the Work Journal, approved through the canonical Workflow & Approval Engine. HUMAN GATE: PENDING APPLY BY LEAD (owner mandate 2026-08-17, autonomous functional completion train V2) — the LEAD session applies via Supabase MCP `apply_migration`; do NOT apply from any other session. APPLY AFTER `20260817130000_workflow_engine_v1.sql` (asserts `workflow_instances` exists).** *Added 2026-08-17.* TWO new tables (`timesheets` — one period document per worker+org+date band, status `draft|submitted|approved|rejected|reopened`, `lines_snapshot` jsonb ≤64KB; `timesheet_events` — append-only + trigger-immutable history), TWO trigger guards (events append-only; timesheet identity immutable + submitted/decided snapshot FROZEN even against privileged direct writes), ONE definer visibility helper (`timesheet_can_view_v1`), ONE internal derivation helper (`timesheet_compute_lines_v1` — EXECUTE revoked from everyone; lines come ONLY from `journal_entry_work_items` hours of live, non-corrected entries, placed on the entry's own `work_date` metric day falling back to created UTC day; minutes→hours divided, `days` totalled separately as day units — NO invented workday conversion), FIVE SECURITY DEFINER commands (`create_timesheet_v1` — period ≤31 inclusive days, NO overlap per worker+org against ANY status, race-guarded by advisory xact lock; `refresh_timesheet_lines_v1` — draft/reopened recompute; `submit_timesheet_v1` — final recompute + freeze; `reopen_timesheet_v1` — org managing roles, only from approved/rejected, note REQUIRED; `sync_timesheet_decision_v1` — copies the engine instance's TERMINAL outcome onto the document, never decides anything itself). The journal stays the ONLY live hours truth; approval decisions happen in the EXISTING engine (`context_entity_type='timesheet'`, instance started app-side via `start_workflow_instance_v1` — nothing re-implemented). RLS fail-closed SELECT-only (worker `owns_worker` / org managers over BOTH truths via `manages_organization` / admin); writes RPC-only (explicit REVOKE, zero write policies). NO payroll/rates/overtime/shift entities, NO new notification types, NO AI, NO scheduler, ZERO existing object touched, ZERO DML at apply time. Carries `@human-gate-approved` under the owner mandate's §4 migration authority (annotation states the ROUTE; the apply act belongs to the lead). Consumer: the timesheets section on `/dashboard/planning` (`apps/web/lib/timesheets/*`) detects 42P01/42883/PGRST202 and shows an honest "not enabled yet" state until applied; CSV export route carries REAL hours (closes the audit's "exports carry no hours"). DB proof: `scripts/db-proof/timesheets-v1.sh` (throwaway Postgres; engine + timesheets migrations executed VERBATIM; authority matrix incl. wrong-org/attacker, overlap + race, snapshot freeze, reopen transitions, engine seam, rollback→re-apply). Guard: `apps/web/lib/guards/timesheets.test.ts`. Paired rollback: `supabase/rollbacks/20260817170000_timesheets_v1.down.sql` (drops only the new objects).
- **`20260817160000_durable_workspace_pointer_v2.sql` — durable workspace pointer v2 (duplication consolidation train L, slice 1). PENDING APPLY BY LEAD SESSION.** *Added 2026-08-17.* Supersedes the never-applied `20260714210000_company_memberships_v1.sql` draft, whose validation trigger predates the APPLIED `company_memberships` table and would 42501-reject members whose governance lives only there (production holds one such active manager, measured 2026-08-17) — the switch action would then delete their session cookie too. Scope: (a) idempotent `'viewer'` seed into `relationship_types`; (b) `profiles.active_organization_id` (nullable FK → organizations, ON DELETE SET NULL) + partial index; (c) SECURITY DEFINER validation trigger (search_path pinned; EXECUTE revoked from public/anon/authenticated — trigger-only) accepting BOTH membership truths: org owner OR active `engagement_contexts` (owner/manager/external_manager/**employee**/viewer — employee deliberately included because the workspace switcher lists active employee engagements and the DB veto rolls back the cookie; the pointer grants no authority) OR ACTIVE `company_memberships` (any role); (d) idempotent backfill: oldest owned org for profiles with none. App side already feature-detects the column (42703/PGRST204) in `lib/company/active-organization.ts` + `organization-actions.ts` — applying only upgrades the cookie pointer to a durable cross-device one. `@human-gate-approved` citing owner mandate 2026-08-17 (autonomous functional completion train V2, §4 migration authority); safety class additive column + trigger, backward-compatible. DB PROOF: `scripts/db-proof/durable-workspace-pointer-v2.sh` (throwaway Postgres; accept/reject matrix across both truths + owner + revoked + wrong-org + backfill idempotency + rollback→re-apply). Paired rollback: `supabase/rollbacks/20260817160000_durable_workspace_pointer_v2.down.sql`. NOT applied — the lead session applies via Supabase MCP after PR review.
- **`20260817150000_work_objects_v1.sql` — the OBJECT/SITE entity (train D, autonomous functional completion train V2). PENDING APPLY BY LEAD.** ONE org-scoped table `work_objects` (org NOT NULL, optional project pointer, bounded name/address fields, both-or-neither approx coords — OBJECT geography only, never worker coordinates, responsible person, active/archived) + ONE read helper `is_org_member_or_engaged_v1` (BOTH membership truths: active `company_memberships` OR active `engagement_contexts`) + FOUR SECURITY DEFINER RPCs (`create/update_work_object_v1`, `set_work_object_status_v1`, `set_work_object_responsible_v1` — managing authority via the EXISTING `has_org_demand_access`). RLS member-visible SELECT, writes RPC-only. Supersedes the never-applied `20260713120000_company_locations_v1` (Train M verdict — see that entry). `@human-gate-approved` citing the owner mandate 2026-08-17 (§4 migration authority). Consumers (company workspace Objects section, market-map company layer, task object picker) feature-detect 42P01/PGRST205 and degrade honestly until applied. Paired rollback (0-row guarded): `supabase/rollbacks/20260817150000_work_objects_v1.down.sql`. *Added 2026-08-17.*
- **`20260817151000_work_tasks_v2_collaboration.sql` — task assign-to-other + object link + dependencies + gated reopen + append-only history (train D). PENDING APPLY BY LEAD — apply AFTER 20260817150000 (FK on work_objects).** Adds `work_tasks.object_id`, APPEND-ONLY `work_task_events` (definer trigger writes; readable exactly where the task is readable; no client write/update/delete path), `task_dependencies` (unique edge, RPC-level CYCLE REJECTION via depth-capped recursive walk, same-org check), and SIX SECURITY DEFINER RPCs (`create_work_task_v2` — returns the new task id on success, `assign_work_task_v1`, `update_work_task_v2`, `set_work_task_status_v2` — terminal states stop moving here, `reopen_work_task_v1` — the ONE reopen path (managing roles; done→in_progress, cancelled→todo), `add/remove_work_task_dependency_v1`) plus ONE SQL-internal eligibility helper `work_task_assignee_eligible_v1` (EXECUTE revoked from every client role; target = active org member OR active engagement_context OR caller-managed worker). The three APPLIED v1 RPCs are NOT touched; the app calls v2 with an honest v1 fallback pre-apply. `@human-gate-approved` citing the owner mandate 2026-08-17. Paired rollback (0-row guarded on history + edges + object links): `supabase/rollbacks/20260817151000_work_tasks_v2_collaboration.down.sql`. *Added 2026-08-17.*
- **`20260817152000_project_responsible_v1.sql` — projects.responsible_profile_id + set_project_responsible_v1 (train D). PENDING APPLY BY LEAD.** ONE nullable column (ON DELETE SET NULL) + ONE SECURITY DEFINER RPC (managing roles via the EXISTING `can_manage_project`; target must be an active org member or a `caller_manages_worker` worker; one audit_logs row per real change — the W11 idiom; anti-oracle `not_found`). `@human-gate-approved` citing the owner mandate 2026-08-17. Paired rollback (0-set guarded): `supabase/rollbacks/20260817152000_project_responsible_v1.down.sql`. *Added 2026-08-17.*
- **`20260817153000_notification_events_v4_task_types.sql` — notification types v4: `work_task_assigned` + entity `work_task` (train D). PENDING APPLY BY LEAD — apply LAST of the notification widenings, AFTER `20260817130100_notification_events_v3_workflow_types.sql` AND `20260817140100_notification_document_types_v3.sql`; the lists CARRY the full accumulated set (workflow + document types; reconciled after merging main 1450ed08). If the constraints widen again, whichever widening applies LAST must carry the FULL accumulated list — recount at every merge.** GREEN-idiom constraint drop+re-add (strict superset, the 20260813100000 v2 precedent) on `event_type` and `entity_type`. Emitter `emitWorkTaskAssignedNotification` resolves the recipient from the task row, never emits for self-assignment; href = existing /dashboard/tasks. Paired rollback (states its cost like the v2 rollback): `supabase/rollbacks/20260817153000_notification_events_v4_task_types.down.sql`. *Added 2026-08-17.*
- **`20260817180000_employee_requests_v1.sql` — typed employee requests ON the workflow engine (1 table + 3 commands + RLS). HUMAN GATE: PENDING APPLY BY LEAD (owner mandate 2026-08-17, autonomous functional completion train V2) — the LEAD session applies via Supabase MCP `apply_migration`; do NOT apply from any other session. Apply AFTER the workflow engine pair (20260817130000 + 20260817130100).** *Added 2026-08-17.* ONE new table `employee_requests` (closed request_type vocabulary of 7 — absence/leave deliberately EXCLUDED; `worker_absences` stays the canonical leave path untouched) with a status MIRROR of its engine instance; THREE SECURITY DEFINER commands (`create_employee_request_v1` — inserts + starts the engine instance through the engine's OWN `start_workflow_instance_v1` in the same transaction, context `generic_request` / context_entity_id = request id; `withdraw_employee_request_v1` — engine withdraw + mirror in one transaction; `sync_employee_request_status_v1` — read-repair, copy direction ALWAYS engine → mirror). ZERO triggers on engine tables (engine consumed strictly through its command contract); ZERO new notification types (engine workflow types cover request approvals). RLS fail-closed SELECT-only (requester / `has_org_demand_access` managing roles / platform admin); writes RPC-only (explicit REVOKE, zero write policies). Consumer: the requests area on `/dashboard/network` (`apps/web/lib/requests/*`) detects 42P01/42883/PGRST202 and shows an honest "not enabled yet" state until applied. Guard: `apps/web/lib/guards/employee-requests.test.ts`. Paired rollback: `supabase/rollbacks/20260817180000_employee_requests_v1.down.sql` (drops only the new objects).
- **`20260817181000_leave_balance_policies_v1.sql` — configurable leave balance policies (1 table + 1 command + RLS). HUMAN GATE: PENDING APPLY BY LEAD (same mandate). No ordering dependency on the engine pair.** *Added 2026-08-17.* ONE new table `leave_balance_policies` (org × `worker_absences` absence_type, org-configured annual entitlement + flat carryover, `calendar_year` basis) and ONE SECURITY DEFINER command (`set_leave_balance_policy_v1`, org governance owner/admin upsert). NO statutory defaults, ZERO seeded rows, NO country/law logic anywhere — an org configures its own numbers and UI copy never claims legal compliance. NO stored balances: the balance is DERIVED at read time (`apps/web/lib/leave/balances-model.ts`: entitlement + carryover − approved absence days in the calendar year, half-day aware) and every balance surface is ADVISORY ONLY — never a hard block, managers decide. `worker_absences` and every absence RPC/policy untouched. RLS fail-closed SELECT-only (`belongs_to_organization` members / platform admin); writes RPC-only. Guard: `apps/web/lib/guards/employee-requests.test.ts`. Paired rollback: `supabase/rollbacks/20260817181000_leave_balance_policies_v1.down.sql` (drops only the new objects).
- **`20260817120000_catalog_least_privilege_v1.sql` — catalog least-privilege SELECT (security train A, 2026-08-17 advisor triage). PENDING APPLY BY LEAD SESSION.** *Added 2026-08-17.* Replaces the three `using (true)` SELECT policies on `productivity_units` / `profession_templates` / `skill_icons` (0013) with `to authenticated` + org-scoped reads (platform rows `organization_id is null` stay shared; org rows require an ACTIVE `company_memberships` or `engagement_contexts` row in that org, or admin). Measured before writing: all 17 live rows are platform-scoped (0 org rows) and `anon` holds no grant on any of the three, so ZERO current rows change visibility — this closes the cross-tenant gap BEFORE the first org row exists. Admin-only write policies untouched. `@human-gate-approved` citing owner mandate 2026-08-17 §4 (policy correction). Paired rollback: `supabase/rollbacks/20260817120000_catalog_least_privilege_v1.down.sql` (restores the exact `using (true)` policies). NOT applied — the lead session applies via Supabase MCP after PR review.
- **`20260817121000_invitation_org_authority_v1.sql` — org-bound invitation authority (security train A, audit finding "invitations authority person-bound not org-bound"). PENDING APPLY BY LEAD SESSION.** *Added 2026-08-17.* One symmetry rule: whoever could CREATE an org invitation (org owner OR `manages_organization` — the create_invitation_v1 predicate) may also see/revoke/resend/mark-delivery it. NEW STABLE SECURITY DEFINER helper `invitation_org_authority_v1(uuid)` (authenticated-only EXECUTE, anon+public revoked); `invitations_select` gains the org branch and is pinned `to authenticated`; `revoke_invitation_v1` / `resend_invitation_v1` / `mark_invitation_delivery_v1` gain the same branch with bodies otherwise byte-identical to the live 2026-08-17 production definitions. Token-bound accept/decline/preview stay person-bound BY DESIGN. Strictly widening; app-side `listMySentInvitations()` pinned to an explicit inviter filter in the same PR so "my sent invitations" keeps its meaning. `@human-gate-approved` citing owner mandate 2026-08-17 §4 (policy correction + org-authority extension of existing SECDEF RPCs). Paired rollback: `supabase/rollbacks/20260817121000_invitation_org_authority_v1.down.sql` (restores live definitions, drops helper). NOT applied — the lead session applies via Supabase MCP after PR review.
- **`20260817122000_contact_disclosure_org_authority_v1.sql` — org-bound contact-disclosure authority (security train A, audit finding "contact-disclosure authority person-bound not org-bound"). PENDING APPLY BY LEAD SESSION.** *Added 2026-08-17.* Employer-side authority over a disclosure request follows the org the worker consented to, via the SAME spine that governs the underlying demand (`has_org_demand_access`): `contact_disclosure_requests_select` gains the org branch; `withdraw_contact_disclosure_request_v1` allows owner OR org demand authority (body otherwise byte-identical to live). `respond_contact_disclosure_request_v1` stays bound to the SUBJECT WORKER — person-bound by design, deliberately untouched. `@human-gate-approved` citing owner mandate 2026-08-17 §4 (policy correction + org-authority extension of one existing SECDEF RPC). Paired rollback: `supabase/rollbacks/20260817122000_contact_disclosure_org_authority_v1.down.sql`. NOT applied — the lead session applies via Supabase MCP after PR review.
- **`20260817123000_finance_org_authority_v1.sql` — org-bound finance authority (security train A, audit finding "creator-bound legacy authority on finance_records"). PENDING APPLY BY LEAD SESSION.** *Added 2026-08-17.* NEW STABLE SECURITY DEFINER helper `finance_company_authority_v1(uuid)` = legacy `owns_company` OR owner/admin ACTIVE membership via `membership_actor_role_v1` in an organization bridged by `organizations.legacy_company_id` (managers deliberately EXCLUDED from money data; authenticated-only EXECUTE, anon+public revoked). Used in `fr_select` (pinned `to authenticated`) and in the authority clauses of `create/update/set_finance_record_status` RPCs — bodies otherwise byte-identical to live. Creator-bound personal records (no company link) stay creator-bound by design. Strictly widening. `@human-gate-approved` citing owner mandate 2026-08-17 §4 (policy correction + org-authority extension of existing SECDEF RPCs). Paired rollback: `supabase/rollbacks/20260817123000_finance_org_authority_v1.down.sql` (restores live definitions, drops helper). NOT applied — the lead session applies via Supabase MCP after PR review.
- **`20260817130000_workflow_engine_v1.sql` — canonical Workflow & Approval Engine v1 (tables + commands + RLS + triggers). HUMAN GATE: PENDING APPLY BY LEAD (owner mandate 2026-08-17, autonomous functional completion train V2) — the LEAD session applies via Supabase MCP `apply_migration`; do NOT apply from any other session.** *Added 2026-08-17.* SEVEN new tables (`workflow_definitions` / `workflow_definition_versions` / `workflow_version_steps` / `workflow_instances` / `workflow_instance_steps` / `workflow_instance_approvers` / `workflow_transitions` — the last append-only + trigger-immutable), THREE trigger guards (transitions append-only; approver decisions fill-once; published-version steps frozen), THREE definer visibility helpers + ONE internal approver resolver, EIGHT SECURITY DEFINER commands (`create_workflow_definition_v1` / `publish_workflow_version_v1` / `start_workflow_instance_v1` / `decide_workflow_step_v1` / `delegate_workflow_step_v1` / `withdraw_workflow_instance_v1` / `cancel_workflow_instance_v1` / `mark_overdue_workflow_steps_v1`). RLS fail-closed SELECT-only (requester / resolved approver / governance owner-admin / platform admin; org boundary over BOTH membership truths via `belongs_to_organization`); writes RPC-only (explicit REVOKE, zero write policies). Escalation marks + notifies, NEVER auto-approves; no AI. ZERO existing object touched, ZERO DML at apply time. Carries `@human-gate-approved` under the owner mandate's §4 migration authority (annotation states the ROUTE; the apply act belongs to the lead). Gate doc: `docs/human-gates/workflow-engine-gate.md`. Consumer: the approvals area on `/dashboard/network` (`apps/web/lib/approvals/*`) detects 42P01/42883/PGRST202 and shows an honest "not enabled yet" state until applied. Guard: `apps/web/lib/guards/workflow-engine.test.ts`. Paired rollback: `supabase/rollbacks/20260817130000_workflow_engine_v1.down.sql` (drops only the new objects). APPLY ORDER: this file FIRST, then `20260817130100_notification_events_v3_workflow_types.sql`.
- **`20260817130100_notification_events_v3_workflow_types.sql` — notification_events type widening for the workflow engine (4 event types + `workflow_instance` entity type). HUMAN GATE: PENDING APPLY BY LEAD (same mandate) — apply AFTER `20260817130000_workflow_engine_v1.sql`.** *Added 2026-08-17.* Pure constraint widening (drop + re-add of `notification_events_type_check` and `notification_events_entity_type_check`, the applied 20260813100000 idiom): admits `workflow_step_pending` / `workflow_decided` / `workflow_delegated` / `workflow_escalated` and entity `workflow_instance`. Every previously admitted value stays admitted; zero DML; no RLS/grant change. Emitters exist code-side (`apps/web/lib/notifications/event-emitters.ts`) and stay inert until this admits them. Paired rollback: `supabase/rollbacks/20260817130100_notification_events_v3_workflow_types.down.sql` (restores the v2 constraint set).
- **`20260817140000_document_file_layer_v1.sql` — Document & Evidence Engine v1: private `document-files` bucket + storage policies, `document_files` version rows (file truth for worker + org scope), NEW `org_documents` register + append-only `org_document_events`, version-bound fill-once `document_acknowledgements`, 4 authority helpers + 7 SECURITY DEFINER RPCs, `document_types` category widening (+7 org slugs), `worker_document_events` widening (+`file_uploaded`). HUMAN GATE: PENDING APPLY BY LEAD — pre-approved by owner mandate 2026-08-17 (autonomous functional completion train V2, §4 migration authority); the lead applies via Supabase MCP `apply_migration` after CI green.** *Added 2026-08-17 (Train C).* worker_documents stays canonical for worker scope (no data migration, `file_path` stays dead); acknowledging version N never covers N+1; no public bucket, writes RPC-only, anon nothing; storage read delegates to the `document_files` RLS truth, insert/delete only under the canonical parent-scoped path prefix and delete only for UNREGISTERED orphans. Bucket + policies are created BY the migration — no manual storage console steps. Gate doc: `docs/human-gates/document-file-layer-gate.md`. Paired rollback: `supabase/rollbacks/20260817140000_document_file_layer_v1.down.sql`.
- **`20260817140100_notification_document_types_v3.sql` — notification event/entity type widening for the document engine (`document_ack_assigned` / `document_ack_completed` / `document_expiring`; entities `worker_document` / `org_document` / `document_acknowledgement`). HUMAN GATE: PENDING APPLY BY LEAD — pre-approved by owner mandate 2026-08-17 (train V2 §4); apply AFTER (or together with) `20260817140000_document_file_layer_v1.sql`.** *Added 2026-08-17 (Train C).* Strictly widening drop+re-add of the two check constraints, building on the 20260817130100 workflow widening (its list must be applied first; the re-added constraints are the UNION: 9 v2 types + 4 workflow types + 3 document types; entities booking_request/worker_absence/engagement/workflow_instance/worker_document/org_document/document_acknowledgement). NOTE: 20260817130100 itself is still PENDING APPLY in production at the time of writing — apply order is 130000 -> 130100 -> 140000 -> 140100. same table, RLS, grants, dedupe. Emitters ship code-side and stay inert until admitted. Gate doc: `docs/human-gates/notification-document-types-v3-gate.md`. Paired rollback: `supabase/rollbacks/20260817140100_notification_document_types_v3.down.sql`.
- **`20260817200000_agreements_v1.sql` — Agreement & Rights Engine v1: canonical org-scoped agreement register + append-only amendments + honest signature evidence (train H, autonomous functional completion train V2). HUMAN GATE: PENDING APPLY BY LEAD — pre-approved by owner mandate 2026-08-17 (§4 migration authority); the lead applies via Supabase MCP `apply_migration` after CI green, AFTER `20260817130000_workflow_engine_v1.sql` AND `20260817140000_document_file_layer_v1.sql` (hard dependencies asserted in-file).** *Added 2026-08-17 (Train H).* THREE new tables: `agreements` (org-scoped register for employment-related AND general agreements; bounded counterparty fields; optional worker link CHECK-bound to `employment_related`; honest record-keeping status vocabulary `draft/submitted_for_approval/approved_internally/active_record/amended/terminated_record/expired` — NO status implies signed/legal/valid/binding, doctrine pinned as column comments; separate explicit `signature_status in ('none','externally_signed_evidence_attached')` + `document_files` evidence FK, constraint-shaped), APPEND-ONLY `agreement_amendments` (trigger-enforced; base row's document pointer NEVER rewritten by amending — current terms = base + ordered amendments) and APPEND-ONLY `agreement_events`. ONE definer visibility helper (`can_view_agreement_v1`) + EIGHT SECURITY DEFINER commands (`create/update_agreement_v1`, `set_agreement_status_v1` — record-keeping transitions only, `submit_agreement_for_approval_v1` — flips the mirror ONLY when a real pending `workflow_instances` row for this agreement exists, `sync_agreement_approval_v1` — idempotent read-repair from the engine's terminal truth, `add_agreement_amendment_v1`, `attach_agreement_document_v1`, `attach_agreement_signature_evidence_v1` — same-org registered file versions only). RLS SELECT fail-closed (org governance owner/admin via the document engine's `org_owner_admin_v1`, the row's responsible person, or platform admin; plain members and workers read NOTHING — org-side only this train, consent doctrine honoured by not widening any worker-facing read); writes RPC-only (explicit REVOKE, zero write policies). The legacy B2B `contracts` table and its RPCs are UNTOUCHED (contracts = legacy commercial register; agreements = canonical general register going forward; consolidation is a LATER owner decision, no data moves). NO notification-constraint change (no 'agreement' entity type exists; expiry is render-time 30-day derivation only). NO e-signature, NO signing provider. Carries `@human-gate-approved` citing the owner mandate (annotation states the ROUTE; the apply act belongs to the lead). Gate doc: `docs/human-gates/agreements-gate.md`. DB proof (89/89 on a throwaway Postgres 15, workflow + document migrations applied verbatim first, authority matrix + status machine + append-only + workflow round trip + rollback/re-apply + populated-rollback refusal): `scripts/db-proof/agreements-v1.sh`. Consumer: the agreements section on `/dashboard/commercial` (`apps/web/lib/agreements/*`) detects 42P01/42883/PGRST202 and shows an honest "not enabled yet" state until applied. Guard: `apps/web/lib/guards/agreements.test.ts`. Paired rollback (0-row guarded, refuses while real rows exist): `supabase/rollbacks/20260817200000_agreements_v1.down.sql`.
- **`20260817240000_org_document_register_delta_v1.sql` — Org document register delta v1: correspondence affordances + work-object link + retention writer + optional approval mirror (train I, autonomous functional completion train V2). HUMAN GATE: PENDING APPLY BY LEAD — pre-approved by owner mandate 2026-08-17 (§4 migration authority); the lead applies via Supabase MCP `apply_migration` after CI green, AFTER `20260817130000_workflow_engine_v1.sql`, `20260817140000_document_file_layer_v1.sql` AND `20260817150000_work_objects_v1.sql` (all three hard dependencies asserted in-file).** *Added 2026-08-17 (Train I).* NO new table. FIVE additive NULLABLE columns on the train C `org_documents` register — `counterparty_name` (<=200), `correspondence_date` (date), `counterparty_reference` (<=120), `object_id` (FK `work_objects`, validated SAME-ORGANIZATION by the write RPC) and `approval_state` (`submitted/approved/returned`, NULLABLE MIRROR only) — plus three partial indexes and ONE widening drop+re-add of the `org_document_events` event_type CHECK (+`retention_set`, +`approval_submitted`, +`approval_synced`). FOUR NEW SECURITY DEFINER commands: `create_org_document_v2` (train C v1 contract + the four new fields + the two retention fields), `set_org_document_retention_v1` (the FIRST writer of the train C `retention_until`/`retention_note` columns), `submit_org_document_for_approval_v1` (flips the mirror ONLY when a real pending `workflow_instances` row for this document exists) and `sync_org_document_approval_v1` (idempotent read-repair from the engine terminal truth). NO train C object is recreated — `create_org_document_v1` stays exactly as merged (rollback-chain rule); zero policies added/dropped/widened, zero grants to anon, zero DML at apply time. DELIBERATELY ABSENT: no `correspondence_direction` column (derived from the type slug) and no `our_reference` column (`external_ref` already is the organization own reference) — never store derivable or duplicated data twice; NO retention auto-deletion, purge job or cron of any kind (retention is record-keeping metadata, deletion stays owner-gated and happens outside the product); NO tsvector/search extension (register search is a bounded, sanitized ILIKE over metadata columns only, never inside file bytes); NO new engine context type — the approval mirror rides the EXISTING closed vocabulary member `generic_request` (`document_ack` rejected: it names the version-bound READ CONFIRMATION act and would collide on `workflow_instances_active_context_uq`; `management_decision` rejected as a guess at another module semantics). Carries `@human-gate-approved` citing the owner mandate (annotation states the ROUTE; the apply act belongs to the lead). Gate doc: `docs/human-gates/org-document-register-delta-gate.md`. Consumer: the org register section on `/dashboard/documents` (`apps/web/lib/documents/*`, `components/app/org-documents-register.tsx`) detects an unknown COLUMN (42703) separately from an unknown TABLE and degrades to the train C register with every delta control absent; `createOrgDocumentAction` falls back to `create_org_document_v1` ONLY when no v2-only field was supplied, otherwise answers `needs_migration` so nothing is silently dropped. DB proof (87/87 on a throwaway Postgres 15; the workflow, document and work-object migrations applied verbatim first: authority matrix + same-org object validation + correspondence-type refusal + retention-is-a-record + the approval mirror round trip on BOTH the approved and the rejected path + sync idempotency + RPC-only writes + v1-still-works + rollback/re-apply + populated-rollback refusal): `scripts/db-proof/org-document-register-delta.sh`. Guard: `apps/web/lib/guards/org-document-register-delta.test.ts`. Paired rollback (0-row guarded, refuses while any added column or delta event row holds real data): `supabase/rollbacks/20260817240000_org_document_register_delta_v1.down.sql`.
- **`20260817230000_training_certification_v1.sql` — Training & Certification v1: org training programmes + profile-keyed assignments + append-only events + an honest training-provenanced skill linkage (train K, autonomous functional completion train V2). HUMAN GATE: PENDING APPLY BY LEAD — pre-approved by owner mandate 2026-08-17 (§4 migration authority); the lead applies via Supabase MCP `apply_migration` after CI green, AFTER `20260817140000_document_file_layer_v1.sql` (hard dependency asserted in-file).** *Added 2026-08-17 (Train K).* FOUR new tables: `training_programs` (org-scoped; `material_document_id` points at an EXISTING `org_documents` row — no second file layer), `training_assignments` (subject key is `assignee_profile_id`, JUSTIFIED in the header: the material acknowledgement rides `document_acknowledgements`, whose subject key is the profile, and org members without a `workers` row must be assignable; certificate evidence is a `document_files` version pointer, constraint-shaped with `issued_on`), APPEND-ONLY `training_assignment_events` (trigger-enforced) and `training_skill_links`. ONE definer visibility helper (`training_can_view_assignment_v1`) + SEVEN SECURITY DEFINER commands (`create/update_training_program_v1`, `assign_training_v1` — email-addressed, no account oracle, `complete_training_assignment_v1` — ASSIGNEE-ONLY and FILL-ONCE at both the RPC and trigger layer, `attach_training_certificate_v1` — same-org registered file versions only, `set_training_assignment_expired_v1` — an explicit human act, never a job, `link_training_skill_v1`). **SKILL SEAM INVESTIGATED AND DELIBERATELY NOT CROSSED:** `worker_skills.source` carries a CLOSED check (`self_declared/work_journal/manager_confirmed`, 0010) and `journal_entry_skills` requires a real `journal_entry_id` (20260602120000), so training evidence would need either a canonical-constraint widening or a fake journal entry — both refused. The linkage lives in `training_skill_links` with ONE fixed provenance and no level/score/verified column; ZERO write to `worker_skills` / `journal_entry_skills` (db-proof + guard asserted). Admitting a training provenance into the canonical ladder is a LATER train and an owner decision. NO tests/quizzes/assessments (the audit's deliberate omission is honoured), NO second acknowledgement mechanism, NO notification-constraint change (the already-drafted `document_expiring` type covers expiry; the 30-day window is render-time only), NO cron. RLS SELECT fail-closed; writes RPC-only. Gate doc: `docs/human-gates/training-certification-gate.md`. DB proof (127/127 for the train, on a throwaway Postgres 15 with the workflow + document migrations applied verbatim first): `scripts/db-proof/training-development-v1.sh`. Consumer: the training section on `/dashboard/documents` (`apps/web/lib/training/*`), honest "not enabled yet" until applied. Guard: `apps/web/lib/guards/training-development-decisions.test.ts`. Paired rollback (0-row guarded): `supabase/rollbacks/20260817230000_training_certification_v1.down.sql`.
 DEPENDENCY STATUS, verified read-only against production `gorgitwvdzxbnaxhrsrw` on 2026-08-18 (matched on ledger `name`, never on `version`): `work_tasks_v1` (20260711204521), `workflow_engine_v1` (20260817164010), `document_file_layer_v1` (20260817172108) and `work_objects_v1` (20260817204529) are all APPLIED, so every hard dependency of this file is already satisfied in production and the lead can apply it without sequencing another train first. This migration itself is confirmed ABSENT from the production ledger.
- **`20260817231000_performance_reviews_v1.sql` — Development & Performance Reviews v1: review periods + one recorded development conversation per subject + evidence links + append-only events (train K). HUMAN GATE: PENDING APPLY BY LEAD — pre-approved by owner mandate 2026-08-17 (§4 migration authority); apply after CI green.** *Added 2026-08-17 (Train K).* FOUR new tables: `review_cycles` (a named period, carries NO personal content), `performance_reviews` (one subject, one named reviewer, CHECK-enforced distinct; `worker_input` + `manager_input` + `development_plan`, each stamped with its own author id and time), `review_evidence_links` (four closed kinds — journal_entry / skill / project / training_assignment — deliberately polymorphic, so existence AND same-subject/same-org relevance are re-checked inside the RPC instead of by an FK) and APPEND-ONLY `performance_review_events`. ONE definer visibility helper (`review_can_view_v1` — subject, reviewer, org governance owner/admin, platform admin; deliberately NARROWER than `has_org_demand_access`: an unrelated org member reads NOTHING) + SEVEN SECURITY DEFINER commands. **BINDING DOCTRINE: the schema contains NO rating, score, grade, rank, stars, points or competence-level column of any name, no command accepts one, and the guard test parses this file's CREATE TABLE bodies and FAILS if one ever appears.** The three information classes are separate by construction: FACT (append-only stamps), EVIDENCE (links to rows that already exist elsewhere), SUBJECTIVE OBSERVATION (free text by ONE named person, rendered under an explicit author label). Worker input is SELF-ONLY; a CLOSED review is frozen against every further write including the superuser (trigger-enforced); closing REFUSES unless both voices are on the record. NO calibration, ranking, distribution or cross-person comparison; NO approval fork (an org wanting a gated close uses the existing workflow engine); NO notification-constraint change; NO AI. RLS SELECT fail-closed; writes RPC-only. Gate doc: `docs/human-gates/performance-reviews-gate.md`. DB proof: `scripts/db-proof/training-development-v1.sh`. Consumer: the development-reviews section on `/dashboard/network` (`apps/web/lib/reviews/*`). Guard: `apps/web/lib/guards/training-development-decisions.test.ts`. Paired rollback (0-row guarded): `supabase/rollbacks/20260817231000_performance_reviews_v1.down.sql`.
 DEPENDENCY STATUS, verified read-only against production `gorgitwvdzxbnaxhrsrw` on 2026-08-18 (matched on ledger `name`, never on `version`): `work_tasks_v1` (20260711204521), `workflow_engine_v1` (20260817164010), `document_file_layer_v1` (20260817172108) and `work_objects_v1` (20260817204529) are all APPLIED, so every hard dependency of this file is already satisfied in production and the lead can apply it without sequencing another train first. This migration itself is confirmed ABSENT from the production ledger.
- **`20260817232000_management_decisions_v1.sql` — Management Decisions v1: a THIN register over the existing workflow, document and task engines (train K). HUMAN GATE: PENDING APPLY BY LEAD — pre-approved by owner mandate 2026-08-17 (§4 migration authority); apply after CI green, AFTER `20260817130000_workflow_engine_v1.sql` AND `20260817140000_document_file_layer_v1.sql` AND the APPLIED `20260711210000_work_tasks_v1.sql` (all three asserted in-file).** *Added 2026-08-17 (Train K).* FOUR new tables: `management_decisions` (org-scoped; `status` is a MIRROR of `workflow_instances.status` plus the local bookends `draft`/`recorded`, constraint-bound so it cannot claim an approval state without naming the real instance; `decision_result` is fill-once and CHECK-bound to `recorded`), `decision_document_links` (pointer to an EXISTING `org_documents` row), `decision_task_links` (pointer to a REAL `work_tasks` row — no task field is copied) and APPEND-ONLY `management_decision_events`. ONE definer visibility helper (`can_view_management_decision_v1`) + SEVEN SECURITY DEFINER commands (`create/update_management_decision_v1`, `submit_management_decision_v1` — flips the mirror ONLY when a real PENDING instance with `context_entity_type='management_decision'` and this decision's id exists, `sync_management_decision_v1` — idempotent read-repair from the engine's terminal truth, `record_management_decision_result_v1` — refuses unless the engine reached `approved`, `attach_decision_document_v1`, `link_decision_task_v1`). **APPROVAL AND VOTING REMAIN THE ENGINE'S:** an `all`/`any` multi-approver step IS the vote (unanimous / first-answer); this module has NO ballot, tally or quorum column, NO decide command, and starts instances through the ENGINE'S OWN `start_workflow_instance_v1` from the app layer. The engine's `management_decision` context value already exists in its closed CHECK — nothing is widened. **NAV-GUARD CORRECTION (recorded honestly):** the audit's "nav guard actively excludes it" was re-checked file by file; the only match is `apps/web/lib/guards/public-nav-canonical.test.ts` banning the value "Sprendimai" from the PUBLIC MARKETING header's `nav.*` labels, where it is the leftover site-template label "Solutions" (paired with "Ištekliai" = "Resources"). It is unrelated to a management-decisions surface, was NOT weakened, and the surface ships as a SECTION on the EXISTING `/dashboard/network` route — no nav item, no feature flag, no frozen nav array touched. NO notification-constraint change; NO AI. RLS SELECT fail-closed; writes RPC-only. Gate doc: `docs/human-gates/management-decisions-gate.md`. DB proof: `scripts/db-proof/training-development-v1.sh`. Consumer: the management-decisions section on `/dashboard/network` (`apps/web/lib/decisions/*`). Guard: `apps/web/lib/guards/training-development-decisions.test.ts`. Paired rollback (0-row guarded): `supabase/rollbacks/20260817232000_management_decisions_v1.down.sql`.
 DEPENDENCY STATUS, verified read-only against production `gorgitwvdzxbnaxhrsrw` on 2026-08-18 (matched on ledger `name`, never on `version`): `work_tasks_v1` (20260711204521), `workflow_engine_v1` (20260817164010), `document_file_layer_v1` (20260817172108) and `work_objects_v1` (20260817204529) are all APPLIED, so every hard dependency of this file is already satisfied in production and the lead can apply it without sequencing another train first. This migration itself is confirmed ABSENT from the production ledger.
- ~~**`20260808150000_caller_manages_worker_engagements_v1.sql`**~~ **NO LONGER DEFERRED: APPLIED TO PRODUCTION 2026-08-12** under ledger version `20260812180224`, name `caller_manages_worker_engagements_v1` — see the ✅ APPLIED entry near the top of this file. This deferred entry was never struck through at apply time, and that omission propagated: the 2026-08-31 M-series audit cited THIS line as evidence that M1/M2 were still "P0 prod-broken · UNAPPLIED", and the owner decision package 0010 inherited the claim. Corrected 2026-08-31 after the owner approved an apply and the pre-apply re-verification found the ledger row plus all three function bodies already live (md5-verified against the repo file; the only delta was 5 blank lines in `assign_worker_to_project`). Behavioral truth was then proven IN PRODUCTION the same day via a single-transaction rolled-back probe (11/11: engaged-employer absence visibility + approve; private-note row hidden; unrelated/ended employers see nothing; engagement→assign returns a row on the engaging company's project, idempotent, exactly one active assignment; sibling-company 42501; unrelated caller 42501; unauthenticated 42501; zero residue verified after rollback). Original deferred text follows for history: beta-audit P1 defect A1: `caller_manages_worker` learns about booking engagements, and the project-assign engagement bridge is restored. *Added 2026-08-08.* **Defect A1** (2026-08-08 beta foundation audit, PR #1093): `public.caller_manages_worker(uuid)` checks `company_workers` + `agency_workers` only, so an employer holding an ACTIVE `company_worker_engagements` row — the canonical row minted when a worker accepts a booking (#1047 org-first path) — is BLIND to that worker's absence requests. Two surfaces fail together because both gate on this one predicate: the `worker_absences_select` RLS policy (so /dashboard/absences "Requests to review" stays empty) and `review_worker_absence_v1` (so the request cannot be approved even if the id is known). No app change is needed — `getManagerPendingAbsences()` is a plain RLS-governed read with no roster filter in TypeScript. **SECOND DEFECT, found while scoping this fix and NOT in the audit:** `20260723120000` widened `assign_worker_to_project` with a `caller_has_booking_engagement_for_project` OR-branch; W11's `20260804120000` (APPLIED to prod 2026-08-04) then re-issued that function from the pre-engagement body and **silently dropped the branch**. Confirmed by read-only catalog query against prod `gorgitwvdzxbnaxhrsrw` on 2026-08-08: `assign_worker_to_project.prosrc` does not mention the helper, and `caller_has_booking_engagement_for_project` has **ZERO callers** — a live orphaned SECURITY DEFINER function. So the booking→engagement bridge is currently broken in BOTH directions. SCOPE: three function bodies, no schema change. (1) NEW `caller_manages_worker_by_roster(uuid)` — the current roster-only body verbatim, under a name that says what it means. (2) REPLACE `caller_manages_worker(uuid)` — `by_roster` OR an ACTIVE, ATTACHED (`worker_id is not null`, the GDPR model-A detach rule) engagement of a company the caller OWNS (`owns_company`; `manages_organization` deliberately NOT admitted — that would be a new authority widening needing its own decision). (3) REPLACE `assign_worker_to_project(text,text)` — restores the OR-branch AND switches its roster clause to `by_roster`, which is **required, not optional**: `can_manage_project` admits every project of every company the caller owns, so gating on the widened predicate would let an engagement with company C1 reach a SIBLING company C2's project, breaking the explicit 2026-07-23 owner decision that an engagement makes a worker assignable ONLY to that company's own projects. The W11 completed-project guard is preserved verbatim, still checked AFTER authorization. **NO table, column, index, constraint, trigger, policy or grant is added or changed; ZERO DML at apply time**; all three functions keep their signatures, SECURITY DEFINER, pinned `search_path` and authenticated-only EXECUTE (PUBLIC + anon revoked). Blast radius of the widening, enumerated: the absence policy and review RPC (the intended fix), the `worker_absence_scheduling` view (an engaged worker's approved unavailability becomes visible to the engaging employer — scheduling columns only; the view carries no `note` and no `absence_type` by construction, so the W12 privacy narrowing is untouched), and `assign_worker_to_project` (does NOT widen — see above). DB PROOF: `scripts/db-proof/a1-caller-manages-worker-engagements.sh` — **48/48 on a throwaway Postgres 15**, executing the migration and its rollback VERBATIM: both defects REPRODUCED before, fixed after, unrelated/ended/detached/anon still see nothing, worker self-visibility byte-identical, roster path unchanged, sibling-company assign still refused *while* `caller_manages_worker` is true for that same caller (the trap, proven closed), rollback restores both pre-change bodies, re-apply clean. Guards: `apps/web/lib/guards/caller-manages-worker-engagements.test.ts` (20 assertions, incl. the real `migration-safety.mjs` ANNOTATION regex). Paired rollback: `supabase/rollbacks/20260808150000_caller_manages_worker_engagements_v1.down.sql` — restores the 20260609120000 predicate and the APPLIED 20260804120000 assign body, drops the new helper AFTER restoring its caller; running it knowingly restores BOTH defects. **NO `@human-gate-approved` — migration-safety RED by design; ships UNAPPLIED.**
- **`20260717130000_open_markets_countries_draft_v1.sql` — six newly opened markets (GE / BE / FR / ES / AT / CH). HUMAN GATE: do NOT apply without explicit owner OK.** *Added to this list 2026-08-07 by the full reconciliation — it was previously in NEITHER inventory: absent from production AND absent from this Deferred list, so a reader consulting either would not learn the file exists.* Additive `insert … on conflict do nothing` seeds only, which is why the file's own header warns that "the static migration-safety gate may classify it GREEN — the DRAFT header above is authoritative". Verified absent from production 2026-08-07 (read-only). The owner decides whether these six markets become selectable `countries` rows at all.
- **`20260714210000_company_memberships_v1.sql` — SUPERSEDED DRAFT, never applied. Do not apply.** *Added 2026-08-07.* This is the Sprint v2 §5 multi-company-switching draft (164 lines, `DRAFT — needs-human-gate`). The capability shipped instead through `20260806090000_company_memberships_v1.sql` (236 lines, `@human-gate-approved`, M-P0-4), applied to production as prod ledger version `20260805195716`. **The two files share the slug `company_memberships_v1`, so any name-based check reports this unapplied draft as applied** — the reason it is called out here explicitly. Resolution (owner): rename this file to a distinct slug, or delete it. See reconciliation §4.
- ~~**`20260802120000_experience_records_v1.sql`** — W6 slice 3 experience records.~~ **NO LONGER DEFERRED: APPLIED TO PRODUCTION 2026-08-04 15:12:14 UTC** under Owner Decision 3 ("W6 — APPLY EXPERIENCE RECORDS MIGRATION"). See the APPLIED row above for the full apply, verification and no-business-row-change record. The state is no longer `W6_SLICE_3_MERGED_PENDING_PRODUCTION_MIGRATION_APPROVAL` but `W6_EXPERIENCE_SCHEMA_PRODUCTION_ACTIVE_UI_CODE_PRESENT_AUTHENTICATED_WRITE_PROOF_PENDING`. NOTE: the migration file's own header still says Owner Decision 3 "has NOT been given" — that sentence is now historical and was deliberately left unedited, because the file is the artefact the owner approved and its `@human-gate-approved` marker must not be disturbed.
- **`20260713120000_company_locations_v1.sql` — SUPERSEDED, MUST NOT BE APPLIED (Train M verdict, 2026-08-17, lead decision, binding).** The file carries the STALE single-owner authority model (`companies.profile_id`) that predates `company_memberships`. The canonical location/site truth going forward is `work_objects` (`20260817150000_work_objects_v1`, train D), which the company-workspace section and the market-map company layer now read instead. The file stays committed for history only. Original entry kept below for the record: company operating geography (F12.4/5, production UX repair v2). New `company_locations` table (headquarters / operating / desired_market; ISO country; bounded region/city/label; optional both-or-neither approx coords — COMPANY geography only, never worker coordinates; single-HQ partial unique index; 50-row cap in RPC). RLS SELECT owner/admin only (fail-closed, no public read in v1); writes RPC-only (`save_company_location_v1` / `remove_company_location_v1`, SECURITY DEFINER, owner-checked, authenticated-only grants). Consumer: company workspace Locations section + market-map company layer detect 42P01 and show an honest "prepared, owner activation pending" state until applied. Paired rollback: `supabase/rollbacks/20260713120000_company_locations_v1.down.sql`.
- **`20260713160000_agency_clients_v1.sql` — staffing-agency client records + demand→client link (canonical journey P5). HUMAN GATE: do NOT apply without explicit owner OK.** New `agency_clients` table (client CRM records owned by the agency's canonical `companies` row; name 2..160 + bounded contact_name/contact_email/note; 200-row cap in RPC) + ONE additive nullable FK `customer_requests.agency_client_id` (ON DELETE SET NULL — removing a client never deletes a demand). Reuse investigation recorded in the migration header: `customers` (0026) is a SELF-owned buyer identity (`unique (profile_id)`, owns_customer = `profile_id = auth.uid()`) and cannot hold N agency-owned client records; `customer_requests.customer_id` is auto-resolved to the caller's own customers row inside `save_customer_request` only. RLS SELECT `owns_company(company_id)` or admin (fail-closed, no anon/worker read); writes RPC-only (`save_agency_client_v1` / `remove_agency_client_v1` / `set_demand_agency_client_v1`, SECURITY DEFINER, owner-checked, authenticated-only grants). Consumer: staffing-agency "Klientai" panel on /dashboard/company detects 42P01/PGRST205/42703 and shows an honest "prepared, owner activation pending" state (demand list + scouting links work today; linking is truthfully disabled) until applied. Paired rollback: `supabase/rollbacks/20260713160000_agency_clients_v1.down.sql`.
- **`20260723180000_agency_real_client_bridge_v1.sql` — REAL two-subject agency→client bridge (issue #859). HUMAN GATE: do NOT apply without explicit owner OK.** THREE new additive tables + 11 SECURITY DEFINER RPCs, zero changes to existing objects. SUPERSEDES PR #858's single-tenant "internal candidate CRM": here the client is a REAL separate company owned by a DIFFERENT profile, the client owns its own `customer_request`, and the CLIENT (never the agency) reviews. (1) `agency_client_connections` — company↔company connection (agency_company_id staffing_agency + client_company_id, `status pending|active|declined|revoked`, invited_email, expires_at 14d, soft revoke, audit; partial-unique one open invite per (agency,email) + one active per (agency,client); client≠agency CHECK). Consent mirrors the applied canonical `invitations` safety: accept matches the caller's OWN `auth.jwt() email` (mismatch → `not_found`, no email enumeration), requires `owns_company(client)`. (2) `agency_client_request_shares` — the client shares its OWN `customer_requests` (only request owner, only with an active connection; revocable; revoked on connection revoke). (3) `agency_candidate_offers` — the agency offers an ACTIVE `company_workers` roster worker for a shared request (everything derived from the share server-side; `owns_company(agency)` + staffing_agency + roster gate; idempotent unique active per (agency,request,worker); `status offered|withdrawn`). Review/contact/booking REUSE the canonical `demand_shortlist`/`conversations`/`booking_requests` (the client owns the demand → the client's own scouting surface renders the offered candidates); the agency-facing review stage is DERIVED (`list_agency_offer_progress_v1`), never a duplicate store. RLS fail-closed (owner/admin SELECT, RPC-only writes); all functions SECURITY DEFINER + pinned `search_path`, PUBLIC+anon REVOKEd, authenticated-only EXECUTE (mirrors applied 20260722160000 hygiene); caller-bound, NULL-safe, no LIMIT/oldest company guess. DEPENDS ON `company_workers` (0027, owner-gated) — apply together; accepted-booking→engagement stays compatible with PR #857 with no migration here. NO `@human-gate-approved` — migration-safety RED by design; ships UNAPPLIED. Real two-account authorization E2E (29/29 checks) run against a LOCAL Supabase stack. Guards: `apps/web/lib/guards/agency-real-client-bridge.test.ts` + `apps/web/lib/agency/bridge-model.test.ts`. Paired rollback: `supabase/rollbacks/20260723180000_agency_real_client_bridge_v1.down.sql`. **PRODUCTION APPLIED 2026-07-23 (owner gate OWNER_GATE_APPROVED_FOR_PR_860).** Applied to prod `gorgitwvdzxbnaxhrsrw` via Supabase MCP `apply_migration` (never `db push`) from PR #860 exact HEAD `bd324c064aca57e130a9511fd53ccc55ede10cb9`. Migration file SHA-256 `4725690abafd6ee7be5cab201a262ff9f93acdf16794e73b6f2971151115741d`; rollback SHA-256 `d7333dcd6cc7d6e61553aeaf4651b88d9cd8ba11d954f80879fa9cc3ca21a889` (both unchanged — the migration file was NOT modified; no `@human-gate-approved` marker was added because that would alter the owner-pinned approved SHA, so migration-safety stays owner-gated RED, and merge is deferred). Recorded in prod ledger as version `20260723155658` name `20260723180000_agency_real_client_bridge_v1`. DEPENDENCY RESOLUTION: `company_workers` (0027) was already in the prod ledger (version `20260528215621` name `0027_company_workers`, schema present and matching), so ONLY `20260723180000` was applied — 0027 was NOT re-applied; PR #857's `20260723120000` was NOT applied and #857/#858 branches untouched. POST-APPLY VERIFIED: 3 tables + 11 functions created, RLS enabled fail-closed (SELECT-only policies, RPC-only writes), all functions SECURITY DEFINER + pinned `search_path=public`, anon/PUBLIC/service_role EXECUTE = none, authenticated-only; 17 FKs, 4 unique partial indexes, all CHECK constraints, updated_at trigger present; security advisor 0 ERROR, only the expected `authenticated_security_definer_function_executable` WARN (not `function_search_path_mutable`). PRODUCTION E2E: full two-subject bridge invite→accept→share→offer→derived-review(reviewed→booking_started→accepted via canonical `propose_booking_request_v3`/`respond_booking_request_v2`)→revoke(auto-revokes share, blocks new share/offer) proven via JWT-claims impersonation of 3 isolated synthetic subjects; 17 negative authz tests all pass (not_owner/not_agency/worker_not_on_roster/not_found-no-oracle/client-cannot-withdraw/agency-cannot-unshare/cross-tenant RLS=0/anon+direct-write denied). All synthetic fixtures deleted, orphan checks = 0, baseline row counts restored. PR left DRAFT — NOT merged.
- **`20260713210000_multi_source_talent_v1.sql` — multi-source talent provenance + worker external profiles + identity-resolution audit (Labour Market OS P5–P7). HUMAN GATE: do NOT apply without explicit owner OK.** THREE new tables, zero changes to existing objects. (1) `worker_external_profiles` — worker-owned external profile links (closed platform set linkedin/github/behance/portfolio/certification_registry/other; https-only bounded URL; `visibility` default `'private'` — the `'employers'` value is a SAVED PREFERENCE only, NO employer read path exists in v1; bounded `imported_snapshot` jsonb reviewable by the worker; soft `disconnected_at` — NO delete path anywhere; 20-row cap in RPC). RLS SELECT `owns_worker` or admin. Write RPCs: `save_worker_external_profile_v1` / `set_external_profile_visibility_v1` / `disconnect_external_profile_v1` / `review_external_profile_snapshot_v1`. (2) `talent_source_records` — person-level provenance ledger (8 closed source types — NO scraping type exists; consent lifecycle not_required/pending/granted/revoked; bounded provenance jsonb; nullable `canonical_person_link`; 100-row cap). RLS SELECT subject-or-admin; write RPC `record_talent_source_v1` (subject-or-admin only — no company may write provenance about another person in v1; agency/partner service path is a documented v2 gate). (3) `identity_resolution_events` — APPEND-ONLY merge/unmerge audit (kinds duplicate_detected/merge_confirmed/merge_rejected/unmerge; `merge_confirmed` requires `decided_by` via table CHECK + RPC; UPDATE/DELETE trigger-blocked for every role; admin-only SELECT; single write RPC `record_identity_resolution_event_v1`, admin-checked). Consumer: worker profile "External profiles" section + lib/talent + lib/identity detect 42P01/PGRST205/42883/PGRST202 and show an honest "prepared, owner activation pending" state until applied. Guards: `apps/web/lib/guards/external-profiles-consent.test.ts`. Paired rollback: `supabase/rollbacks/20260713210000_multi_source_talent_v1.down.sql`.
- ~~`20260714150000_ai_runs_audit_v1.sql`~~ — **APPLIED TO PRODUCTION 2026-08-03 06:19:37 UTC (ledger version `20260803061937`; see the row in the applied table above). NO LONGER DEFERRED.** The owner approved the apply on 2026-08-03 on the stated grounds that the table is additive-only, has no backfill and no statement-level DML, changes no existing object, is empty with no history to lose, and that the AI provider is `disabled`. **Two conditions ride with that approval and are NOT satisfied by the apply:** (1) `AI_PROVIDER_MODE` stays `disabled` until a separate decision to enable a real provider; (2) a **90-day retention policy** for full `ai_runs` rows and `output_excerpt` is a REQUIRED BLOCK before that activation — longer KPI history must come from aggregated, minimised data, never from indefinitely retained model output excerpts. **[CORRECTED 2026-08-24: this retention block is now SATISFIED — the canonical retention was created + applied via `20260808130000`/`20260808140000` (see the ai_runs_audit_v1 row above; implementation detail in the Internal Brain). Retention is no longer a gate; the remaining activation decisions (provider selection, budget/key-handling, DPA/locale review) stay owner-gated per `docs/commercial/ai-provider-decision-package-v1.md`.]** Original deferral note kept for history: ONE new table `ai_runs`, zero changes to existing objects: an APPEND-ONLY log of every LIVE internal AI agent run (task type, tier, provider, model alias + concrete id, prompt version, locale, input-source LABEL, field NAMES sent (`data_categories_sent` — never values), bounded ≤4000-char excerpt of the schema-VALIDATED output, schema-validation state, confidence, estimated + REAL cost from token usage, tokens, latency, honest fallback/escalation/blocked flags, human-review state, optional profile pointer). RLS: admin-only SELECT via `is_admin()`, NO anon access, NO authenticated write path; writes are service-role-only (`apps/web/lib/ai/runtime/audit-store.ts`, best-effort — a failed insert never affects the run); UPDATE/DELETE revoked for EVERY role including service_role (append-only at the grant level). Also powers the persisted AI_DAILY_RUN_BUDGET counter (head-only count of today's non-blocked rows). Until applied the app degrades honestly: persistence and the counter log-and-continue, nothing is faked. Paired rollback: `supabase/rollbacks/20260714150000_ai_runs_audit_v1.down.sql`.
- ~~`20260714160000_worker_education_achievements_v1.sql`~~ — **APPLIED 2026-07-16 (ledger `20260716195418`, see row above; Wagon 3 activation).** Original deferral note kept for history: TWO §10 slug registries (`education_types` 9 seeds, `achievement_types` 5 seeds incl. `declared_certificate` — the honest home for certificates found in imported CV TEXT: no file exists, so no `worker_documents` row may be fabricated and the documents-readiness surface stays real) + TWO owner-only tables `worker_education` / `worker_achievements` (profile-keyed, default-closed RLS `profile_id = auth.uid()` CRUD, bounded text CHECKs, year bounds 1900..2100). `worker_achievements.confirmed_by_manager` defaults false and is EXCLUDED from the authenticated insert/update COLUMN grants — the owner can never self-confirm; only a future REAL confirmation flow may set it. Consumers (profile education/achievements editors, CV completeness grid, Verified CV sections, CV import review) detect 42P01 and show an honest "prepared, owner activation pending" state until applied. Paired rollback: `supabase/rollbacks/20260714160000_worker_education_achievements_v1.down.sql`.
- **`20260714170000_worker_opportunity_seen_v1.sql` — worker opportunity SEEN markers (Job Recommendation Engine surfacing, Sprint v2 §4). HUMAN GATE: do NOT apply without explicit owner OK.** ONE new first-seen marker table `worker_opportunity_seen` (pk `(profile_id, customer_request_id)`, `seen_at`; NO copied demand facts) + ONE SECURITY DEFINER RPC `mark_worker_opportunities_seen_v1(uuid[])` (auth.uid()-bound, ≤100 ids/call, only existing non-draft `customer_requests` ids inserted, 5000-row/profile quiet cap, conflict = no-op so `seen_at` stays first-seen). RLS SELECT: owning profile or `is_admin()` ONLY — the demand owner never learns who saw (a seen marker is private anti-spam state, not an interest signal). Table grant SELECT-only to authenticated; writes RPC-only; EXECUTE authenticated-only, no anon. Powers: the honest "new" definition on the dashboard "Man tinkantys darbai" card, the aggregate `new-job-matches` notification-spine signal (stays 0 until applied — a badge that cannot clear is noise), and notification dedup (rendering a recommendation marks it seen). Consumers feature-detect 42P01/42883/PGRST202/PGRST205 and degrade honestly. Guard: `apps/web/lib/guards/job-recommendations.test.ts`. Paired rollback: `supabase/rollbacks/20260714170000_worker_opportunity_seen_v1.down.sql`.
- **`20260714180000_journal_profession_templates_v1.sql` — journal profession template slug registry (Journal Proof Engine, Sprint v2 §3). HUMAN GATE: do NOT apply without explicit owner OK.** ONE new §10 registry table `journal_profession_templates` (slug pk with format CHECK; optional `profession_slug` FK → professions(slug); bounded ≤8 KB `field_schema` jsonb the composer interprets — per-locale scaffold lines + default productivity-unit slug; `active` default **false**) + 3 seeds (`construction_daily` / `transport_daily` / `cleaning_daily`), ALL inactive — the owner activates a template deliberately; until then the composer offers NOTHING (honest absence). RLS SELECT: `active or is_admin()`; writes admin-only policy. A picked template only prefills the composer textarea scaffold + default quantity unit — the single `create_journal_entry_full` write path is untouched. Consumer (`apps/web/lib/journal/journal-templates.ts` + the composer picker) degrades honestly via 42P01/any read failure → no picker. Guard: `apps/web/lib/guards/journal-proof-engine.test.ts`. Paired rollback: `supabase/rollbacks/20260714180000_journal_profession_templates_v1.down.sql`.
- **`20260714210000_company_memberships_v1.sql` — multi-company switching on the EXISTING membership model (Company Architecture Completion, Sprint v2 §5). HUMAN GATE: do NOT apply without explicit owner OK.** NO new membership table — reuse investigation in the migration header: `organizations.owner_profile_id` + `engagement_contexts` (relationship_types §10 slug registry) ARE the canonical multi-membership model (0013/0035/20260530140000). This migration only adds what switching is missing: (a) seeds the `viewer` slug into the EXISTING `relationship_types` registry (idempotent; prepared for read-only memberships, grants no capability yet); (b) `profiles.active_organization_id` (nullable FK → organizations, ON DELETE SET NULL) — the server-side active-company pointer (never localStorage); (c) SECURITY DEFINER membership-validation triggers — the pointer can only reference an org the profile owns or holds an ACTIVE owner/manager/external_manager/viewer engagement in (default-closed, 42501 otherwise); (d) idempotent backfill — profiles owning ≥ 1 org get their OLDEST owned org as default. RLS/grants unchanged (profiles UPDATE stays owner-only via 0001/0004). Consumers (`apps/web/lib/company/active-organization.ts`, header switcher) detect 42703 and fall back honestly to today's single-company behaviour until applied. Guard: `apps/web/lib/guards/company-architecture-v1.test.ts`. Paired rollback: `supabase/rollbacks/20260714210000_company_memberships_v1.down.sql`. **SUPERSESSION NOTE (2026-08-06, usage-cost drift reconciliation):** this migration remains genuinely UNAPPLIED, but its design is partially superseded by the M-P0-4 train — the APPLIED `20260806090000_company_memberships_v1.sql` (ledger version `20260805195716`) introduced a NEW `company_memberships` table under the SAME migration `name`, the opposite of this entry's "NO new membership table" design. Under the ledger's "match on `name`, never `version`" doctrine the prod row `company_memberships_v1` now matches TWO repo files; treat `20260806090000` as the applied one and this entry as a stale-by-design deferred item awaiting an owner decision to retire or rework it. **SUPERSESSION RESOLVED (2026-08-17, consolidation train L slice 1):** the rework decision was taken — this draft is now formally SUPERSEDED-BY-`20260817160000_durable_workspace_pointer_v2.sql` (see that Deferred entry above): the old trigger validates only `organizations.owner_profile_id` + `engagement_contexts` and would 42501-reject CM-only members; v2 accepts both membership truths. The file's own header now carries the SUPERSEDED note; it stays in the tree only because guard `company-architecture-v1.test.ts` pins its content. DO NOT APPLY THIS FILE under any circumstances.
- **`20260714211000_dashboard_preferences_v1.sql` — server-side dashboard card preferences (Company Architecture Completion, Sprint v2 §5). HUMAN GATE: do NOT apply without explicit owner OK.** ONE new owner-only table `dashboard_preferences` keyed `(profile_id, context)` with CLOSED context slug `person`|`company` (§20 privacy symmetry — the person and company workspaces keep separate layouts) + bounded `preferences` jsonb (≤ 8 KB `pg_column_size` CHECK; server action additionally enforces ids-only shape — never query text or PII). RLS default-closed owner-only CRUD (`profile_id = auth.uid()`), grants to authenticated only, no anon, no admin read (private display state). Replaces the PR #751 device-local localStorage prefs as the primary store; until applied the grid detects 42P01/PGRST205 and keeps the localStorage behaviour (honest fallback). Guard: `apps/web/lib/guards/company-architecture-v1.test.ts`. Paired rollback: `supabase/rollbacks/20260714211000_dashboard_preferences_v1.down.sql`.
- **`20260717150000_demand_interest_seen_v1.sql` — worker interest-response SEEN markers (Canonical Ideas Integration v1). HUMAN GATE: do NOT apply without explicit owner OK — REQUIRES_OWNER_DECISION.** ONE new seen-marker table `demand_interest_seen` (pk `(profile_id, signal_id, seen_status)`; `seen_status` CHECK `reviewed|contacted` so a reviewed → contacted progression may notify ONCE more, never loop; NO copied demand/company facts) + ONE SECURITY DEFINER RPC `mark_demand_interest_seen_v1(uuid[])` (auth.uid()-bound, ≤100 ids/call, only the caller's OWN `demand_interest_signals` currently in an acknowledged status are recorded, 5000-row/profile quiet cap, conflict = no-op so `seen_at` stays first-seen). RLS SELECT: owning profile or `is_admin()` ONLY — the demand owner never learns whether the worker noticed the acknowledgement. Table grant SELECT-only to authenticated; writes RPC-only; EXECUTE authenticated-only, no anon. STRUCTURAL MIRROR of `worker_opportunity_seen` (20260714170000). Unblocks the interest-response spine signal that `lib/notifications/spine-signals.ts` explicitly defers (no seen-model ⇒ a count could never clear); the signal itself is deliberately NOT wired in the same PR — wiring lands only AFTER the owner applies this. Guard: `apps/web/lib/guards/canonical-ideas-integration.test.ts`. Paired rollback: `supabase/rollbacks/20260717150000_demand_interest_seen_v1.down.sql`.
- **`20260817220000_finance_invoice_upgrades_v1.sql` — finance invoice/expense upgrades v1 (4 additive nullable columns + 4 commands; `finance_records` stays canonical). HUMAN GATE: PENDING APPLY BY LEAD (owner mandate 2026-08-17, autonomous functional completion train V2, train J) — the LEAD session applies via Supabase MCP `apply_migration`; do NOT apply from any other session. APPLY AFTER `20260711230000_finance_records_v1.sql`, `20260817123000_finance_org_authority_v1.sql`, `20260817130000_workflow_engine_v1.sql` and `20260817140000_document_file_layer_v1.sql` (all four asserted at the top of the file).** *Added 2026-08-17.* FOUR additive nullable columns on `finance_records` (`invoice_number` ≤60 bounded, `vat_amount_cents` bigint integer-cents, `org_document_id` FK `org_documents` — the receipt lives behind the DOCUMENT ENGINE and is uploaded through its own paths, and `approval_status` — a MIRROR of the workflow engine, never a decision) plus one partial index on `lower(invoice_number)`; FOUR SECURITY DEFINER commands: `create_finance_record_v2` / `update_finance_record_v2` (the v1 contract plus the new fields — **the three v1 RPCs are NEITHER recreated NOR dropped**, per the rollback-chain rule: a changed contract is a NEW `_v2` name) and `submit_finance_record_approval_v1` / `sync_finance_record_approval_v1` (the engine seam: the app starts the instance through the engine's OWN `start_workflow_instance_v1` with context `expense`/`invoice` and context_entity_id = record id; submit only flips the mirror to `pending`, sync only COPIES a TERMINAL engine outcome — a withdrawn/cancelled instance CLEARS the mirror and never approves). DUPLICATE DETECTION is a WARNING, NEVER A BLOCK: a `invoice_received` repeating a saved (counterparty, invoice_number) pair in the same scope is still CREATED and answers `created_possible_duplicate`; matching is case-insensitive, cancelled rows excluded, scope = same company link or the caller's OWN unlinked rows (never another creator's private rows), and NO unique constraint exists (recurring monthly invoices legitimately repeat numbers). Company-link authority uses `finance_company_authority_v1` (never bare `owns_company`); document links re-check `can_read_org_document_v1`. RLS UNCHANGED — a column is not a row; `fr_select` and the existing REVOKE stand; anon still nothing. NO OCR, NO AI, NO bank sync, NO payment provider, NO new currency, `overdue` still DERIVED app-side. ZERO existing table/policy/grant/function modified; ZERO DML at apply time. Carries `@human-gate-approved` under the mandate's §4 migration authority (the annotation states the ROUTE; the apply act belongs to the lead). Consumer: `/dashboard/finance` (`apps/web/lib/finance/*`) detects 42P01/42703/42883/PGRST202 and degrades honestly; the CSV export gains `invoice_number` / `vat_eur` / `approval_status` / `has_document` (an INDICATOR only — never a file or URL) / `trip_id`. DB proof: `scripts/db-proof/financial-ops-v1.sh` (176/176; throwaway Postgres, all three train-J migrations + rollbacks executed VERBATIM). Guard: `apps/web/lib/guards/financial-ops.test.ts`. Paired rollback: `supabase/rollbacks/20260817220000_finance_invoice_upgrades_v1.down.sql` (drops only the 4 functions, the index and the 4 columns; recreates nothing).
- **`20260817221000_procurement_v1.sql` — procurement (purchase inquiries) v1: 3 tables + 9 commands + 1 visibility helper + 1 append-only trigger guard + RLS. HUMAN GATE: PENDING APPLY BY LEAD (same mandate, train J). APPLY AFTER the workflow engine (`20260817130000`), the document file layer (`20260817140000`), `20260817150000_work_objects_v1.sql`, `20260711230000_finance_records_v1.sql` and `20260817123000_finance_org_authority_v1.sql` (all asserted at the top of the file).** *Added 2026-08-17.* Closes the full-reality-audit's MISSING "procurement" row. THREE new tables: `procurement_inquiries` (what is needed, quantity as bounded manual text, `estimated_budget_cents`, optional project/object link, honest lifecycle `draft|submitted|decided|ordered|closed|cancelled`, an engine `approval_status` MIRROR, `selected_offer_id`, bounded manual `order_reference`, and a `finance_record_id` POINTER to the invoice that settled it), `procurement_offers` (manually recorded supplier offers — integer cents, EUR, optional document-engine link; comparison IS this list), `procurement_events` (append-only, trigger-immutable for every role incl. service_role). NINE SECURITY DEFINER commands are the ONLY write paths. AUTHORITY, DELIBERATE AND ASYMMETRIC: filing/updating/submitting an inquiry and recording an offer are open to any ACTIVE org member over BOTH membership truths (a site worker asking for materials is not a manager); CHOOSING an offer, the ordered/closed transitions and the invoice link are `has_org_demand_access` managers or platform admin ONLY; a requester may cancel their own live inquiry. Reads: requester / org managers / admin; a different plain member sees nothing. NO supplier entity, NO RFQ email, NO ordering API, NO stock counts, NO auto-approve, NO thresholds, NO AI — recording an offer contacts nobody and selecting one orders nothing. Approval, when the org publishes a `procurement` template, runs on the EXISTING engine (context `procurement`); `sync_procurement_approval_v1` only copies a TERMINAL outcome and a withdrawn instance CLEARS the mirror. ZERO existing object touched; ZERO DML at apply time; the trigger is on its OWN table, never on an engine table. Consumer: the `#procurement` area of `/dashboard/finance` (`apps/web/lib/procurement/*`) — deliberately NOT a new route (the `#timesheets` precedent). DB proof: `scripts/db-proof/financial-ops-v1.sh`. Guard: `apps/web/lib/guards/financial-ops.test.ts`. Paired rollback: `supabase/rollbacks/20260817221000_procurement_v1.down.sql` (tables BEFORE the visibility helper — the policies depend on it — and the circular selected-offer FK dropped first; proven by the rollback→re-apply round trip in the DB proof).
- **`20260817222000_business_trips_v1.sql` — business trips v1: 2 tables + 1 additive `finance_records.trip_id` column + 7 commands + 1 visibility helper + 1 append-only trigger guard + RLS. HUMAN GATE: PENDING APPLY BY LEAD (same mandate, train J). APPLY AFTER the workflow engine (`20260817130000`), `20260711230000_finance_records_v1.sql` and `20260817123000_finance_org_authority_v1.sql` (asserted at the top of the file).** *Added 2026-08-17.* Closes the full-reality-audit's MISSING "business trips" row. `business_trips` (traveler = requester in v1, destination, inclusive date band ≤366 days, purpose, optional project, lifecycle `draft|submitted|approved|rejected|completed|cancelled`, `advance_amount_cents` — **METADATA ONLY: a manually entered advance/per-diem NUMBER; recording it pays nobody**) + `business_trip_events` (append-only, trigger-immutable). `approved`/`rejected` MIRROR the EXISTING engine (context `business_trip`); `sync_business_trip_decision_v1` only copies a TERMINAL outcome and a withdrawn/cancelled instance returns the trip to DRAFT — never silently approves. Expense linkage: ONE additive nullable `finance_records.trip_id` column (+ partial index) with `set_finance_record_trip_v1` as its SINGLE writer, which re-checks finance authority over the record AND view authority over the trip; the trip's expense total is DERIVED at read time by summing linked non-cancelled rows — **no total is ever stored**. NO travel-booking integration, NO flight/hotel anything, NO statutory per-diem tables, NO payment machinery, NO new notification types, NO AI. RLS fail-closed SELECT-only (traveler / org managers over BOTH truths via `manages_organization` / admin); writes RPC-only (explicit REVOKE, zero write policies). ZERO existing object touched apart from the one additive column; ZERO DML at apply time; the trigger is on its OWN table. Consumer: the `#trips` area of `/dashboard/finance` (`apps/web/lib/trips/*`) — again NOT a new route; an org without a published `business_trip` template gets an honest message and org admins a one-click standard template created through the ENGINE's own commands. DB proof: `scripts/db-proof/financial-ops-v1.sh`. Guard: `apps/web/lib/guards/financial-ops.test.ts`. Paired rollback: `supabase/rollbacks/20260817222000_business_trips_v1.down.sql` (the `trip_id` column BEFORE its table, and the tables BEFORE the visibility helper; **dropping `trip_id` discards any expense↔trip links made while live — stated honestly, that is the rollback semantics of an additive-column slice**).
- Append-only **trigger** guards on journal tables (defense-in-depth beyond RLS default-deny) — must respect the correction/supersede/soft-delete lifecycle; `TASKS.md`.
- `feature_flags` / `proof_of_work` scaffolds (unshipped features) — `TASKS.md`.

## Applied 2026-09-05 — launch pricing DATA update on `public.plans` (no migration, reversible)

Owner approval 2026-09-05 (PERSON €0 · ORGANIZATION FREE €0 / 1 active need · ORGANIZATION €99 / up to 10 · >10 individual plan). Applied via Supabase MCP `execute_sql` as four row UPDATEs — the ONE home a price figure has (`plans.price_eur_monthly`):

| slug | price_eur_monthly | active | note |
|---|---|---|---|
| `free` | 0 | true | the €0 card |
| `business` | 99 | true | renders as the ORGANIZATION card (display name to be set to "Organization" / "Organizacija" at deploy time — the live page still runs the 4-tier code until then) |
| `agency` | NULL | **false** | retired as a public tier (deferred) |
| `enterprise` | NULL | **false** | retired as a public tier (deferred) |

Readback after apply: exactly those four rows. Rollback: `update plans set price_eur_monthly = null; update plans set active = true where slug in ('agency','enterprise')`. No schema, policy or function touched; `billing_*` rows still 0.

## Applied 2026-09-05 — `20260905190000_public_plans_v1.sql` (RED: grant execute to anon; owner approval "approve public_plans_v1" in chat)

Applied via Supabase MCP `apply_migration` (name `public_plans_v1`) at ~18:20 UTC, then verified: anon `rpc("public_plans_v1")` → `free 0`, `business 99` (Nemokamas / Organizacija); anon direct `select` on `plans` still "permission denied"; `proacl = {postgres=X, anon=X, authenticated=X}` (PUBLIC revoked). Rollback: `drop function if exists public.public_plans_v1();` (no data touched). Code: PR #1548 (`getPlans()` reads through the function; allowlist entry; three migration ratchets +1).

## Applied 2026-09-11 — `20260911130000_productivity_units_universal_v1.sql` (GREEN: four additive registry rows; conditional prod-apply autonomy)

Applied via Supabase MCP `apply_migration` (name `productivity_units_universal_v1`, ledger version `20260911094312` — apply time, not the repo prefix) after `migration-safety` classified the file GREEN locally (INSERT … ON CONFLICT DO NOTHING; no table, column, policy, grant or function touched). Readback: `kilometers` (length, parent `meters` ×1000), `pallets`, `covers`, `cases` (count) — all `scope = 'platform'`, `organization_id null`, so the 20260817120000 least-privilege SELECT covers them unchanged; registry 10 → 14 rows. Rollback: `supabase/rollbacks/20260911130000_productivity_units_universal_v1.down.sql` — deletes ONLY those four slugs and only while no `journal_entry_metrics.unit_slug` / `worker_skills.current_pace_unit_slug` / registry parent references them (a referencing row is recorded evidence, never deleted). Code: issue #1689 slice — `PLATFORM_OUTPUT_UNIT_SLUGS` (both editors' pickers), recognizer km / pallets, chat + MCP intake output quantity, labels in 12 catalogues, guard `journal-units-registry.test.ts`; two migration-count ratchets 279 → 280.

## Applied 2026-09-14 — `20260914120000_asset_single_open_assignment_v1.sql` (RED: SECURITY DEFINER replacement + revokes; owner approval "OWNER APPROVAL — BOTH RED APPLIES APPROVED", Decision 1)

Applied via Supabase MCP `apply_migration` (name `asset_single_open_assignment_v1`, ledger version `20260914144053` — apply time, not the repo prefix). Applied FIRST, alone, and verified before Decision 2 was touched, as the approval required.

**Preconditions re-verified immediately before apply, and they matched the review exactly:** 0 assets, 0 asset_assignments, no `asset_assignments_one_open_per_asset` index, `issue_asset_v1` with no `for update`, and all three lifecycle functions holding a direct `authenticated=X` grant (so revoking `public`/`anon` could not remove the product's own path).

**Readback.** Index present with predicate `WHERE (status = ANY (ARRAY['issued','acknowledged']))`. All three of `issue_asset_v1`, `transfer_asset_assignment_v1`, `return_asset_v1` now contain `for update`. **ACLs UNCHANGED** before and after — `postgres=X/postgres | authenticated=X/postgres` on each, `anon` absent in both readings, so nothing gained authority. Policies on `assets` / `asset_assignments` still 2, unchanged. Ledger 278 → 279.

**Invariant proven ON PRODUCTION, twice, inside blocks that roll themselves back** (final `raise` aborts the implicit transaction; readback confirmed 0 assets / 0 assignments after each):
1. *Constraint level* — a second open assignment on one asset was refused: `duplicate key value violates unique constraint "asset_assignments_one_open_per_asset"`.
2. *Real product write path* — as a live org manager, `issue_asset_v1` succeeded once, then refused the second call with **"asset is already issued and must be returned before it can be issued again"**, and refused an issue while the asset was in maintenance with **"asset is not issuable while it is maintenance"**.

The two-session concurrency half (the loser BLOCKING on the row lock, measured at 2046 ms) was proven pre-apply on a real PostgreSQL 16 cluster against byte-identical bodies — `scripts/db-proof/asset-single-open-assignment.sh`, 22/22 — because two genuinely concurrent sessions cannot be held open through the MCP transport.

Rollback: `supabase/rollbacks/20260914120000_asset_single_open_assignment_v1.down.sql` — drops the index, restores the three bodies verbatim from 20260718170000. Loses no data; re-opens the defect, and says so.

## Applied 2026-09-14 — `20260914140000_worker_saved_searches_v1.sql` (RED: new table + RLS + 3 SECURITY DEFINER RPCs + grants + constraint swap; owner approval same message, Decision 2)

Applied via Supabase MCP `apply_migration` (name `worker_saved_searches_v1`, ledger version `20260914144310`) AFTER Decision 1 was applied and verified.

**Preconditions re-verified immediately before apply:** table absent, 0 of the 3 RPCs present, neither notification constraint carrying `saved_search_match` / `saved_search`, 10 notification events, 0 notification preference rows, 57 workers, `is_admin()` present.

**Note on transaction control.** The file carries its own `begin;`/`commit;` and `apply_migration` supplies a wrapper, so the inner `commit` ends the outer transaction early (measured locally: `WARNING: there is already a transaction in progress`, then `WARNING: there is no transaction in progress`). It was applied VERBATIM anyway, deliberately: the inner `commit` is the file's LAST statement, so nothing can be stranded after it, a failure before it still rolls the whole migration back, and the local test confirmed an identical end state. Deviating from the reviewed bytes was the larger risk.

**Readback.** Table present; RLS enabled; **exactly one policy, and it is SELECT** — no INSERT/UPDATE/DELETE policy exists. Table ACL `authenticated=r/postgres` (read only). All three RPCs `postgres=X | authenticated=X`, **anon absent from all three**. `notification_events_type_check` now carries `saved_search_match` AND still carries `weekly_digest` (strict superset). 0 saved-search rows, notification events still 10, **notification preference rows still 0** — so no email was activated as a consequence of this migration (the email channel defaults OFF, requires explicit opt-in, and additionally requires a transactional path that is not configured). Ledger 279 → 280; public base tables 204 → 205.

**Privacy and authority boundaries proven ON PRODUCTION** in one rollback-guaranteed block, acting as the `authenticated` role with a real `request.jwt.claim.sub`, first as one worker and then as another:

| Property | Result |
|---|---|
| the saving worker sees their own row | **1 row** |
| a DIFFERENT worker sees it | **0 rows** |
| an eighth criteria key | **refused** — `violates check` |
| a direct INSERT bypassing the RPC | **refused** — `permission denied for table worker_saved_searches` |

Readback after the probe: 0 rows. The RPC path itself therefore also ran successfully against production (`save_worker_search_v1` returned an id), which is what makes DEM-8's evidence `PRODUCTION_RPC_PROVEN` rather than test-only.

Rollback: `supabase/rollbacks/20260914140000_worker_saved_searches_v1.down.sql` — one transaction, and it REFUSES while any saved search exists. That refusal is real only because of the transaction: the first draft raised outside one, printed its refusal and dropped the table anyway, which the paired db-proof caught before either reached production.

### `subject_contest_and_clash_receipt` — RED #4 + #5 — APPLIED 2026-09-15, ledger `20260915185038`

Repo file `supabase/migrations/20260915180000_subject_contest_and_clash_receipt.sql`
(sha256 `5a1f525987098cc419cbcbaa0633e58aec2dcad53df4a356e0df11ffe2c16247`),
applied via Supabase MCP `apply_migration` at owner-approved reviewed HEAD
`e08e5f23405e5da25ee9fbabe9d6215f55b240b3`. **Note the version drift** — the
repo stem is `20260915180000`, the production ledger version is
`20260915185038`; `apply_migration` assigns its own timestamp, which is why a
`supabase db push` would re-run applied migrations and is forbidden.

**Preconditions re-verified immediately before apply:** HEAD matched, file hash
matched, ledger collisions on `20260915180000` = 0, scope unchanged (only the
migration and its paired rollback under `supabase/`), working tree clean.

**Runtime-proven BEFORE the apply, not after.** `scripts/db-proof/subject-contest-and-clash-receipt.sh`
ran the migration VERBATIM against a throwaway PostgreSQL 16.13 with RLS
enabled, every subject-facing case executed as the non-owner role
`authenticated`: **43 assertions, 43 pass**, including the rollback. Transcript:
`docs/db-proof/RED-4-5-runtime-proof.md`. A Supabase preview branch was NOT the
route — the organisation is on the free plan and branching requires Pro.

**Post-apply readback, measured as a DELTA against a snapshot taken immediately
before:**

| | before | after |
|---|---|---|
| policies in `public` | 348 | **349** (+1, the new one) |
| fingerprint of all OTHER policies | `cc57ce3a…` | **`cc57ce3a…` — identical** |
| functions in `public` | 473 | **474** (+1, v4) |
| `respond_booking_request_v3` body md5 | `5cb1a2ad…` | **`5cb1a2ad…` — unchanged** |
| constraints on `booking_request_events` | 6 | **8** (FK on the new column + the receipt iff) |
| bookings / booking events | 1 / 2 | **1 / 2** |
| evidence records / events | 0 / 0 | **0 / 0** |
| customer_requests | 20 | **20** |

The policy-fingerprint line is the load-bearing one: recomputing the pre-apply
hash over every policy EXCEPT the one added returns the identical digest, so
the ONLY RLS change in the entire database is this migration's.

**Authority readback.** Policy `organization_evidence_events_subject_dispute` is
INSERT, `{authenticated}`, with the approved predicate verbatim. Unique partial
index present. `event_type` CHECK widened by exactly `clash_acknowledged`; the
receipt CHECK is the iff in both directions. `respond_booking_request_v4` present
with the expected signature and `security definer`. **Both v3 and v4 hold
`postgres=X | authenticated=X` — `anon` absent from both.** The only security
advisor note on v4 is the same informational "SECURITY DEFINER executable by
authenticated" line v3 already carries.

**No production rows were manufactured to prove anything.** All counts are
unchanged; the proof was done on a throwaway database, as it should be.

Rollback: `supabase/rollbacks/20260915180000_subject_contest_and_clash_receipt.down.sql`,
exercised in the same proof run — v4 gone, v3 surviving, column and CHECK
restored, policy gone, and a dispute already written left readable. It removes
an authority, never a record.

### `universal_invitation_referral_network_v1` — RED — APPLIED 2026-09-17, ledger `20260917080303`

Repo file `supabase/migrations/20260917120000_universal_invitation_referral_network_v1.sql`
(sha256 `899bbb2c199699e7ff98b99ae8eba8db97ee9bf27895640dc32ae5c838728257`),
applied via Supabase MCP `apply_migration` at owner-approved PR #1752 head
`7f9328859fc2162c3f4125e0e7bc743e720d1f0f` (owner authorization 2026-09-17,
"PR #1752 OWNER-GATED PRODUCTION PROOF"). Version drift as always: repo stem
`20260917120000`, ledger version `20260917080303` — never `db push`.

**Preconditions re-verified immediately before apply:** PR head unchanged, file
hash at head == working copy, `origin/main` still `b94ed53c`, no migration in
#1751, ledger head `20260915185038`, pre-apply snapshot recorded (invitations in
v1 shape, 2 rows; no v2 function; no `invitation_acceptances`; notification
CHECKs at v7).

**Post-apply readback (authoritative catalog reads, not the apply's own
success):** 10 new columns on `invitations` with the intended nullability and
defaults; `invited_email` / `inviter_profile_id` nullable; CHECKs
`invitations_uses_chk`, `_origin_chk`, `_campaign_label_chk`,
`_external_source_slug_chk`, `_external_reference_chk`, `_declared_context_chk`,
`_consent_record_chk`, `_open_count_chk` present; type CHECK widened by exactly
`invite_to_demand`; context CHECK widened by exactly the demand arm; unique
partial index `(external_source_slug, external_reference)`; table
`invitation_acceptances` with UNIQUE `(invitation_id, profile_id)`, RLS on,
ONE policy (`invitation_acceptances_select`, SELECT, `{authenticated}`),
`authenticated: SELECT` only; `invitations_select` byte-identical; notification
CHECKs widened by exactly `invitation_accepted` / `invitation`. All ten
functions `security definer`, owner `postgres`, `search_path=public`; execute
matrix: `accept_invitation_apply_v2` → nobody; the six user doors →
`authenticated` only; `get_invitation_public_preview_v1`,
`receive_external_referral_v1`, `mark_external_referral_delivery_v1` →
`service_role` only; `anon` → nothing anywhere. Existing rows: 2 / 2, both
still addressed, single-use, with inviter. `service_role` still holds NO
table grant on `invitations` (proven: a direct SELECT under that role is
42501) — the two service functions are the only door.

**Runtime-proven AFTER the apply, on production, with zero residue:** one
`DO` block that ends in `RAISE EXCEPTION` carrying its own transcript ran
every RPC as the real roles (`set local role anon|authenticated|service_role`
+ JWT claims of the synthetic `e2e-*@labourmarket.ai` identities) — 20 cases:
open link, logged-out preview + open count, six privilege negatives, existing
user claims, idempotent re-accept, single-use taken, 2-seat campaign (two
people, two ledger rows, `exhausted`), crew cap for a contextless link,
cross-org read isolation (other org owner sees 0, unrelated worker sees 0),
employer→need invitation (preview shows `welder / LT`, in-app door
email-bound, interest row `basis=employer_invitation` with NO band, foreign
id → `not_found`), decline (no interest, ledger `declined`), project
invitation (existing `can_manage_project` decides for both the worker and the
owner; acceptance = `assignment_created`, 0 bookings), revoked / expired
(no ledger row), tampered token (`not_found` on all three doors), external
referral valid / replay / no consent / wrong consent version / delivery mark,
existing user claims the referral, declared context disclosed only to the
acceptor, review accept/correct/reject recorded, foreign reviewer
`not_found`, notification CHECK accepts the new type. Identity counters
unchanged throughout: profiles 58 → 58, workers 58 → 58, worker_skills 59 →
59, worker_professions 20 → 20, profile_skill_claims 28 → 28. Readback after
the rollback: invitations 2, acceptances 0, v2 audit rows 0.

**Defect found by that proof, corrected forward:** `get_invitation_preview_v2`
selects `role_text` from `customer_requests`; the column is
`role_or_work_type` (`role_text` is the worker-board RPC's projection). The
proof exercised the corrected body inside the rolled-back transaction; the
persistent fix is `supabase/migrations/20260917130000_invitation_preview_demand_column_fix_v1.sql`
— **RED, PREPARED, NOT APPLIED** (owner gate; one identifier). Until it is
applied, a demand invitation's signed-in landing renders the generic load
error; every other path is unaffected.

Rollback: `supabase/rollbacks/20260917120000_universal_invitation_referral_network_v1.down.sql`
— refuses while any referral, acceptance or multi-use row exists.

### `invitation_preview_demand_column_fix_v1` — RED (forward correction) — APPLIED 2026-09-17, ledger `20260917091045`

Repo file `supabase/migrations/20260917130000_invitation_preview_demand_column_fix_v1.sql`
(sha256 `3494f93bbc6061632038f589033e0d0f5eba844849fa2bf37c6e3dd34b84b55b`),
applied via Supabase MCP `apply_migration` at PR #1752 head `7c6d85c9` under
explicit owner APPLY approval ("PR #1752 FINAL OWNER AUTHORIZATION",
2026-09-17). One identifier in one function: `get_invitation_preview_v2` now
reads `role_or_work_type` from `customer_requests` (`role_text` does not
exist there — it is the worker-board RPC's projection name).

**Readback:** signature `(p_token text)` unchanged; `security definer`, owner
`postgres`, `search_path=public` unchanged; execute `anon=false
authenticated=true service_role=false` unchanged; body contains
`select role_or_work_type, country, organization_id` and no `role_text` in
executable code; still 1 policy on `invitations`, 1 on
`invitation_acceptances`; table grants unchanged (`authenticated: SELECT`
only on both). Runtime re-proof on production, zero residue: employer creates
`invite_to_demand` → non-owner `not_authorized` → wrong invitee by id
`not_found` → signed-in preview through the PERSISTED function returns
`welder / LT / E2E Walker UAB` → accept `interest_recorded` → interest row
`basis=employer_invitation`, no `status_band`, no `matched_skills`; profiles /
workers / worker_skills / worker_professions / claims Δ0.

Rollback: `supabase/rollbacks/20260917130000_invitation_preview_demand_column_fix_v1.down.sql`
(drops the function; the app falls back to `get_invitation_preview_v1`).

### `widen_original_language_uk_ka` — RED-1 (CHECK widening) — APPLIED 2026-09-17, ledger `20260917112002`

Repo file `supabase/migrations/20260917140000_widen_original_language_uk_ka.sql`
(sha256 `f5debd8cf7c8fc57b4573ea342d0e2d04b802e2a2859d2240057d4db2c5f65ff`),
applied via Supabase MCP `apply_migration` (name `widen_original_language_uk_ka`)
under explicit owner **RED-1** approval ("OWNER DECISION — MULTILINGUAL
COMMUNICATION … RED-1 … APPROVED", 2026-09-17). Owner semantic correction the
same message: UI_LANGUAGE ≠ COMMUNICATION_LANGUAGE — a message may be authored
in a language the product PRESERVES without a full UI route. Realised by
`apps/web/lib/i18n/config.ts` `communicationLocales` (= UI `locales` + `uk` +
`ka`); the CHECK tracks that set (guards `message-language-set` +
`journal-integrity-guards-migration`).

Widens the `original_language` CHECK from the 11-locale set to
`('en','lt','lv','et','nl','de','da','no','sv','pl','ru','uk','ka')` on the four
tables that carry it: `journal_entries`, `conversation_messages`,
`organization_evidence_records`, `candidate_skills`. Additive only — every
previously-valid value stays valid; no column, no RLS, no authority, no data
change.

**Readback (production, `gorgitwvdzxbnaxhrsrw`, zero residue):** before — all
four CHECKs `no_ka / no_uk`; ka insert probe on the local mirror rejected by
`conversation_messages_original_language_chk`. After apply — all four
constraints contain `'ka'` and `'uk'`, `convalidated = true` on all four
(`…_chk` names; the evidence table's prior `…_check` dropped and re-added as
`…_chk`). Functional check `'ka' IN (set)` and `'uk' IN (set)` = true. No rows
written to production. Local mirror additionally proved a real `ka`/`uk`
message insert preserves `original_language` (rolled back) and that
down→forward is reversible.

Rollback: `supabase/rollbacks/20260917140000_widen_original_language_uk_ka.down.sql`
(restores the 11-locale sets; fails loudly if any `uk`/`ka` row exists).

### `roster_writes_rpc_only_v1` — RED R-1 (HIGH, grant + policy narrowing) — APPLIED 2026-09-19, ledger `20260919104526`

Repo file `supabase/migrations/20260919100000_roster_writes_rpc_only_v1.sql`
(sha256 `558cd636d61860f0d4b9f28a814c52b38626df8c065d640e30449bb91d38260d`),
applied via Supabase MCP `apply_migration` (name `roster_writes_rpc_only_v1`)
under the owner's verbatim approval sentence in the 2026-09-19 window handoff
("Apply 20260919100000_roster_writes_rpc_only_v1 to production. I approve
revoking insert/update/delete on public.company_workers and
public.agency_workers from authenticated and dropping the policies
company_workers_write and agency_workers_write … Rollback file acknowledged.").
PR #1791.

Revokes insert/update/delete on `company_workers` and `agency_workers` from
`authenticated` and drops the two `FOR ALL` write policies. Select policies,
functions, triggers and rows untouched. Every legitimate writer is a SECURITY
DEFINER RPC (`invite_*` → the WORKER's `accept_*_worker_invitation` →
owner-gated `assign_*_worker_role` / `set_*_worker_journal_review`;
`accept_invitation_v2`).

**Readback (production `gorgitwvdzxbnaxhrsrw`, zero residue):** before —
`company_workers` relacl `authenticated=arwd`, both `_write` policies present;
`agency_workers` relacl NULL (it never had an `authenticated` grant — its
`_write` policy was inert; `company_workers` was the live hole). After —
`company_workers` `authenticated=r`; `agency_workers` relacl unchanged (null);
policies left: `company_workers_select`, `agency_workers_select`. Hostile
contract as the real company owner / agency owner under `set local role
authenticated` (rolled back): direct INSERT active row naming an isolated E2E
worker → 42501; direct UPDATE `status` → 42501; direct UPDATE `worker_id` →
42501; direct DELETE → 42501; agency owner direct INSERT → 42501; owner SELECT
of own roster → 1 row (reads unchanged). Legitimate path (rolled back):
`caller_manages_worker` false → `invite_company_worker` → the worker's
`accept_company_worker_invitation` → active row (1) → `caller_manages_worker`
true → `assign_company_worker_role` (row shows the role) →
`assign_worker_to_project` → `project_worker_assignments` active row (1).

Rollback: `supabase/rollbacks/20260919100000_roster_writes_rpc_only_v1.down.sql`
(restores both policies and both grants verbatim).

### `add_org_member_requires_consented_roster_v1` — RED R-16 (HIGH, SECURITY DEFINER body change) — APPLIED 2026-09-19, ledger `20260919143247`

Repo file `supabase/migrations/20260919120000_add_org_member_requires_consented_roster_v1.sql`
(sha256 `165bf9142c53806211d0bf05805433a881bc0fa9def9a1567f8d7f6ace8379cf`),
applied via Supabase MCP `apply_migration` (name
`add_org_member_requires_consented_roster_v1`) under the owner's verbatim
approval sentence given in chat 2026-09-19 ("Apply
20260919120000_add_org_member_requires_consented_roster_v1 to production. I
approve replacing public.add_org_member so that it refuses (not_linked) unless
the worker already holds an active company_workers / agency_workers row on the
organization's legacy company or agency, with no exemption for any role.
Rollback file acknowledged."). PR #1794.

Replaces the body of `public.add_org_member(uuid, uuid)`: after the worker
lookup and before the `already_member` short-circuit it returns
`not_linked` unless an ACTIVE `company_workers` / `agency_workers` row
exists on the organization's `legacy_company_id` / `legacy_agency_id` for
that worker. No role is exempt (admin included). Grants restated unchanged
(`authenticated` only; `public` and `anon` revoked). No table, policy,
row or other function touched.

Pre-apply drift check: live body `md5(prosrc)` `22167e898cb68a706e7cd4a50f53efc0`
= the rollback file's body created in an aborted transaction; ledger 293,
no prior row of this name. Readback after apply: 294 applied; new body
`md5(prosrc)` `11ea34068e0120de244caa77857d8262`, precondition present,
no `is_admin` after it, `prosecdef` true, `search_path=public`,
`anon` execute false, `authenticated` execute true.

Contract on the LIVE function (real actors under `set local role
authenticated` with JWT claims incl. e-mail; one DO block aborted by RAISE —
zero residue verified afterwards: 0 roster rows, 0 contexts, 0 invitations,
0 audit rows for the probe identity):
- HOSTILE — owner Donatas → `add_org_member(19f47e78, E2E worker 7c06faf8
  with no roster row)` → **`not_linked`**, forged context rows **0**.
- EXISTING — owner → `add_org_member(19f47e78, the one consented roster
  worker)` → `already_member`.
- LEGITIMATE CHAIN — owner `invite_company_worker` → `invited`; the WORKER's
  `accept_company_worker_invitation` → `linked`, active roster row (1),
  employee context 0 → 1 (the accept RPC provisions it); owner
  `add_org_member` → `already_member` (idempotent fallback). Audit delta 0
  for the `added` path, as expected.

Rollback: `supabase/rollbacks/20260919120000_add_org_member_requires_consented_roster_v1.down.sql`
(restores the 20260824130000 body verbatim; grants unchanged).

### `update_project_facts_v1` — RED R-3 (new SECURITY DEFINER write) — APPLIED 2026-09-19, ledger `20260919145731`

Repo file `supabase/migrations/20260919130000_update_project_facts_v1.sql`
(sha256 `3a94acc577aa6e885b65f4de38a63311630380e86498454591f74e924b13f7c2`), applied via Supabase MCP `apply_migration` (name
`update_project_facts_v1`) under the owner's verbatim approval sentence given
in chat 2026-09-19 ("Apply 20260919130000_update_project_facts_v1 to
production. I approve creating public.update_project_facts_v1 (SECURITY
DEFINER, can_manage_project-gated, authenticated only) as the one write for a
project's title, city, country, start and end dates, with a completed project
read-only. Rollback file acknowledged."). PR #1795.

Creates `public.update_project_facts_v1(uuid, text, text, text, date, date)
→ jsonb`: validation before any read (title 2..200, ISO-3166 alpha-2 country
or absent, city ≤ 120 or absent, end ≥ start), row lock, the EXISTING
`can_manage_project` gate with the anti-oracle shape (`not_found` unless
assigned), `completed` = read-only checked after authority, `granularity`
kept truthful (city written → `city`, else `country`), idempotent (same
facts → `changed=false`, no write, no audit row), audited from/to.
`authenticated` only; `public` and `anon` revoked. No table, policy, row or
other function touched.

Pre-apply drift check: function absent; `can_manage_project`,
`is_assigned_to_project`, `is_admin` present; ledger 294, no prior row of
this name; branch 0 behind main. Readback after apply: 295 applied; SECURITY
DEFINER, `search_path=public`, `anon` execute false, `authenticated` true,
`completed_read_only` positioned after the gate.

Contract on the LIVE function (real actors under `set local role
authenticated` with JWT claims incl. e-mail; one DO block aborted by RAISE),
on the real project `562c9c3e` (Labour market ai Sp. z o.o, draft, city
Pasvalys, country NULL):
- stranger (Ramūnas, agency owner, no relation) → `not_found`
- owner, country "Lithuania" → `invalid / country`
- owner, end before start → `invalid_dates`
- owner, one-character title → `invalid / title`
- owner write (`lt` → `LT`, 2026-10-01 → 2026-11-30) → `updated, changed=true`;
  row read back `country=LT start=2026-10-01 end=2026-11-30 granularity=city`,
  audit delta 1
- same write again → `updated, changed=false`
- status flipped to completed inside the transaction → `completed_read_only`
Residue after rollback: the row still `country NULL, no dates, status draft`;
0 audit rows of this action; 0 of 9 projects carry facts.

Rollback: `supabase/rollbacks/20260919130000_update_project_facts_v1.down.sql`
(drops the function; rows written through it are real manager-entered facts
and stay).

### `end_roster_link_v1` — RED R-9 (new SECURITY DEFINER write) — APPLIED 2026-09-19, ledger `20260919151920`

Repo file `supabase/migrations/20260919150000_end_roster_link_v1.sql`
(sha256 `ac7d8bf529f4f9e40247ef84a765873662f15bdd083fd8ed9638bfd1146f8eaf`), applied via Supabase MCP `apply_migration` (name
`end_roster_link_v1`) under the owner's verbatim approval sentence given in
chat 2026-09-19 ("Apply 20260919150000_end_roster_link_v1 to production. I
approve creating public.end_roster_link_v1 (SECURITY DEFINER, authenticated
only) so that the subject worker, the owner of the company/agency, or an admin
may set a company_workers / agency_workers row to removed and end the matching
employee engagement, audited, never deleted. Rollback file acknowledged.").
PR #1798.

Creates `public.end_roster_link_v1(text, uuid, uuid, text default null) →
jsonb`: row lock on the link per kind; authority ladder admin → owner of THAT
company/agency (`owns_company` / `owns_agency`) → the subject worker; no
standing → `not_found`; idempotent (`already_removed`); `status → 'removed'`,
`journal_review_enabled → false` — never a DELETE; in the same transaction
the ACTIVE `employee` engagement context of the mirrored organization is
ended (`end_org_membership_v1` shape); audited with actor capacity,
`self_initiated`, the ended engagement id and the reason. `authenticated`
only; `public` and `anon` revoked. No table, policy, row or other function
touched; project assignments untouched.

Pre-apply drift check: function absent; `owns_company`, `owns_agency`,
`is_admin`, `end_org_membership_v1`, `caller_manages_worker_by_roster`
present; the 0027 CHECK still admits `removed`; `ended_at` present on
`engagement_contexts`; ledger 295, no prior row of this name. Readback:
296 applied; SECURITY DEFINER, `search_path=public`, `anon` execute false,
`authenticated` true; all three ladder branches present.

Contract on the LIVE function (real actors under `set local role
authenticated` with JWT claims incl. e-mail; one DO block aborted by RAISE):
- setup: owner `invite_company_worker` → `invited`; the WORKER's
  `accept_company_worker_invitation` → `linked`; active roster row 1,
  employee context 1
- stranger (Ramūnas, agency owner, no relation) → `not_found`
- the WORKER ends it → `removed / self / engagement_ended=true`; again →
  `already_removed`
- owner's `caller_manages_worker_by_roster(worker)` afterwards → **false**
- owner Donatas (platform admin → capacity `admin`) ends the REAL consented
  row → `removed / admin / engagement_ended=true`
- wrong kind (`agency` with a company id) → `not_found`
- after: removed rows 2, active employee contexts 0 for both, audit rows 2
Residue after rollback: probe worker 0 roster rows / 0 contexts; the real row
still `active` with its context active; 0 removed rows in the table; 0 audit
rows of this action; 0 invitations.

Rollback: `supabase/rollbacks/20260919150000_end_roster_link_v1.down.sql`
(drops the function; rows ended through it are real decisions and stay).

### `usage_cost_trigger_search_path_v1` — R-13 (function attribute, advisor hygiene) — APPLIED 2026-09-19, ledger `20260919153945`

Repo file `supabase/migrations/20260919140000_usage_cost_trigger_search_path_v1.sql`
(sha256 `cb42b983bff8fcd093c247cbb66eec5621aab411ee2c512ddf5867379d5768d7`), applied via Supabase MCP `apply_migration` (name
`usage_cost_trigger_search_path_v1`) under the owner's verbatim approval
sentence given in chat 2026-09-19 ("Apply
20260919140000_usage_cost_trigger_search_path_v1 to production. I approve
pinning search_path = public on usage_cost_events_forbid_mutation() and
usage_cost_events_forbid_truncate(). Rollback file acknowledged."). PR #1797.

Two statements: `alter function public.usage_cost_events_forbid_mutation()
set search_path = public` and the same for `usage_cost_events_forbid_truncate()`.
No body, grant, policy, trigger or row change. The static classifier called
this GREEN; it stayed on the human gate only because the 2026-09-19 owner
packet listed it.

Pre-apply drift check: both functions `proconfig NULL`, SECURITY INVOKER,
each attached to exactly one trigger; ledger 296, no prior row of this name.
Readback: 297 applied; `proconfig = {search_path=public}` on both; still
SECURITY INVOKER; still one trigger each; bodies still `raise exception`.

Contract on the live triggers (one DO block aborted by RAISE, 65 rows in the
table, nothing changed): DELETE → `42501 usage_cost_events is append-only:
DELETE is not permitted`; TRUNCATE → `42501 … TRUNCATE is not permitted`;
UPDATE (`set event_id = event_id` on one row) → `42501 usage_cost_events is
append-only: UPDATE is not permitted`. The append-only ledger behaves exactly
as before.

Rollback: `supabase/rollbacks/20260919140000_usage_cost_trigger_search_path_v1.down.sql`
(`reset search_path` on both; proconfig back to NULL).

### `demand_lifecycle_colleague_v1` — R-15 (two SECURITY DEFINER lifecycle writes) — APPLIED 2026-09-20, ledger `20260920051619`

Repo file `supabase/migrations/20260919190000_demand_lifecycle_colleague_v1.sql`
(sha256 `e804c553a379e84b1a5a124aaa6e9ddf07add81492531b95b415cf26434ee590`), applied via Supabase MCP `apply_migration` (name
`20260919190000_demand_lifecycle_colleague_v1`) under the owner's verbatim
approval sentence given in chat 2026-09-20 ("Apply R-15: close_demand_v1 /
reopen_demand_v1 for creator, admin and has_org_demand_access colleagues —
status only, UPDATE policy unchanged, with rollback."). PR #1805.

Two functions: `close_demand_v1(uuid)` (submitted → closed) and
`reopen_demand_v1(uuid)` (closed → submitted). Authority ladder admin ·
creator · `has_org_demand_access(organization_id)`; anything else
`not_found`; writes ONLY `status` + `updated_at`; idempotent
(`already_closed` / `already_open`); audited with `actor_capacity`.
`revoke … from public, anon; grant execute … to authenticated`. No table,
policy, grant-on-table, trigger or row change.

Pre-apply drift check (05:14 UTC): main = origin/main = production build
`57b278b1`; ledger 297 / `20260919153945`; both functions ABSENT;
`customer_requests_update` = `(profile_id = auth.uid()) OR is_admin()`;
PR #1805 diff = exactly the ten prepared files.
Readback: 298 applied, version `20260920051619`; both functions
`prosecdef = true`, `proconfig = {search_path=public}`, anon EXECUTE false,
authenticated EXECUTE true, public false; UPDATE policy byte-identical;
customer_requests still 4 policies, 2 triggers.

Contract on the LIVE functions (one DO block aborted by RAISE, everything
rolled back; org `19f47e78`, creator `dc3284ea`, admin-colleague `875eb16b`,
outsider `0a749ad6`, a temporary `member`-role membership inserted inside the
same transaction): outsider close → `not_found`; role `member` close →
`not_found`; colleague close on `draft` → `invalid_transition/draft`;
colleague close on `submitted` → `closed/colleague`, status read back
`closed`; colleague raw `UPDATE … set notes` under RLS → **0 rows** (policy
still owner-only); colleague reopen → `submitted`; reopen again →
`already_open`; creator close → `closed/admin` (the creator is a platform
admin, so the ladder answers admin first); close again → `already_closed`;
creator reopen → `submitted`; outsider reopen on draft → `not_found`; anon
(no sub) → `42501`; md5 of payload + agency_client_id + notes + title
identical before/after; 4 audit rows written inside the transaction.
Residue after rollback: 0 audit rows for these actions, request status
`submitted`, 0 `member` memberships.

Rollback: `supabase/rollbacks/20260919190000_demand_lifecycle_colleague_v1.down.sql`
(sha256 `b7fba77f7b9198d77f9ac0ffcca1c52bf03c20d5b75e7dfc3fb73181e31f657a`; drops both functions; the app degrades to the
owner-only direct update on 42883 / PGRST202).

### `relationship_journal_reviewable_v1` — INSTITUTION loop (rule-as-data column + SECURITY DEFINER redefinition) — APPLIED 2026-09-20, ledger `20260920052103`

Repo file `supabase/migrations/20260919210000_relationship_journal_reviewable_v1.sql`
(sha256 `291f642bf5047bcfd6a92403c3958596e3bb1cca904f2ff459778cedb7bda175`), applied via Supabase MCP `apply_migration` (name
`20260919210000_relationship_journal_reviewable_v1`) under the owner's
verbatim approval sentence given in chat 2026-09-20 ("Apply
relationship_types.journal_reviewable (employee + student) and the
data-driven set_engagement_journal_review, with rollback."). PR #1807.
Owner-stated invariant: the training provider may confirm/review learner
PRACTICE evidence where the authorized learner/institution relationship
permits it; this grants no formal recognition, no RPL equivalence, no wider
worker visibility, no enrolment without consent (ARCH-2 untouched).

One column `relationship_types.journal_reviewable boolean not null default
false` (fail-closed), seeded TRUE for exactly `employee` and `student`; one
function redefinition — `set_engagement_journal_review` now reads that column
instead of the `v_slug <> 'employee'` literal, body otherwise identical,
SECURITY DEFINER + `set search_path = public` restated; explicit
`revoke … from public, anon; grant execute … to authenticated`. No policy,
no table grant, no trigger, no other row change.

Pre-apply drift check (05:14 UTC): column ABSENT; production function body
carried the `employee` literal; ledger 298 after R-15.
Readback: 299 applied, version `20260920052103`; relationship_types rows:
employee(rev=true,vis=true) student(rev=true,vis=false), every other slug
rev=false, `grants_worker_visibility` unchanged on all ten; function
`prosecdef = true`, `proconfig = {search_path=public}`, anon EXECUTE false,
authenticated true, public false, body reads `rt.journal_reviewable`, literal
gone; the one production student engagement still `journal_review_enabled =
false`.

Contract on the LIVE function (two DO blocks aborted by RAISE, everything
rolled back; provider org `a996113c`, provider owner `98212ae5`, learner
`5b9ea226`, student engagement `923a996d`, other-org manager `875eb16b`):
other-org manager → `not_authorized`; learner on own engagement →
`not_authorized`; provider on the student engagement → `enabled` (flag read
back true), then `disabled`; an existing org owner on an active `employee`
engagement → `enabled` (pre-existing behaviour identical); an org owner on an
active non-reviewable relationship (`owner`) → `not_a_member_engagement`;
anon → `42501`; `student.grants_worker_visibility` still false. Residue: 0
audit rows for the engagement, flag false.

Rollback: `supabase/rollbacks/20260919210000_relationship_journal_reviewable_v1.down.sql`
(sha256 `114f4835c7224fa96e620a27106542cb001784f72fe52e13d5b2c4cf79be3047`; restores the employee-literal production function
byte-for-byte with its grants, drops the column).

### `privacy_consent_locale_pl_hash_repin_v1` — data-only hash re-pin (PL consent texts), RED `data-dml` by route, owner-approved — APPLIED 2026-09-20, ledger `20260920185851`

Repo file `supabase/migrations/20260920173000_privacy_consent_locale_pl_hash_repin_v1.sql`
(sha256 `16dc82a50d9852d9c46016ff48cc089396d4e83337cbec1aab64bf5d7f132627`); rollback
`supabase/rollbacks/20260920173000_privacy_consent_locale_pl_hash_repin_v1.down.sql`
(sha256 `99b287689f41b7dd9e355c8c0d6531f79120f0766247fbae8097b8256de686f9`, restores the
three 5-locale hashes). Owner approval 2026-09-20: "APPROVE PL CONSENT TEXTS v1 WITH
REQUIRED INLINE EDITS" (docs/human-gates/pl-consent-texts-owner-review-v1.md). PR #1810.

Three UPDATE rows on `privacy_consent_purposes`: `current_text_hash` only — versions stay
2026-07-11.v2 / 2026-07-11.v2 / 2026-09-04.v1 because `consentTextHash()` hashes every
locale in `CONSENT_LOCALES` and `pl` joined it; the partner_supply_representation texts
also carry the owner's required correction (professional summary WITHOUT DIRECT
IDENTIFYING DATA, never "anonymised") in all six locales — scope/recipients/data
unchanged, verified against the live `first_party_supply_feed_v1()` body.

Pre-authoring production read (2026-09-20): pins 4562…acf4 / 7d57…ba1a / 1e75…788f matched
the registry on main exactly (recomputed with the real `consentTextHash`);
profile_discoverability 8 events / 5 grants at v2 (stay `granted` — the readers compare
VERSION only), employer_data_disclosure 0 events, partner_supply_representation 0 events,
0 declarations, 0 feed rows. Grant RPCs compare version AND hash and fail closed, so the
apply and the registry deploy belong to one step; in between a new grant is refused
(`stale_consent_version`), never recorded against the wrong text.

Owner approval (2026-09-20, verbatim): "APPROVE MIGRATION 20260920173000_privacy_consent_locale_pl_hash_repin_v1.
Apply only the reviewed migration. Preserve historical consent evidence and verify all three resulting
pins by read-back after application." #1810 squash-merged as `c289ac57` (required checks quality +
migration-safety green); Vercel production deployment 6556470209 success; then applied via Supabase MCP
`apply_migration` (name `20260920173000_privacy_consent_locale_pl_hash_repin_v1`, the file on main,
sha256 `4dcca3d06c5d8d6940a962892b56295561be875c5cee93c64992deb65c0782cb`) — never `db push`.

Read-back (18:58:51Z, immediately after apply): `profile_discoverability` 2026-07-11.v2 →
`d4145ac3d118b17e5bc3bd68c3f2737ff0c872e08a38df034464213aad534549`; `employer_data_disclosure`
2026-07-11.v2 → `6f57d9167a6313220ba34ae46a1ca03357db0737d17f5985b3dd5f1e75b6fb81`;
`partner_supply_representation` 2026-09-04.v1 → `28b2a552ae56b5e0f260896664a9f5f7a5a918fe536e613c62c0028ac267db7f`;
all three `updated_at = 2026-09-20 18:58:51Z`, versions unchanged. `privacy_consent_events` untouched:
profile_discoverability 8 events / 5 grants, all 5 at the current version (still `granted`);
employer_data_disclosure 0; partner_supply_representation 0. `schema_migrations` newest row
`20260920185851` = this migration. Production `/pl/jobs/e3ec6c1e…` answered `lang="pl"` with Polish copy,
0 `[EN]` markers and `/pl/auth/signup?next=/pl/jobs/…?via=auth` CTAs at 18:59Z.

### `public_vacancy_translations_v1` — GREEN (ONE additive jsonb column, no grant/policy/row change) — APPLIED 2026-09-22, ledger `20260922102211`

Repo file `supabase/migrations/20260922150000_public_vacancy_translations_v1.sql`
(paired `supabase/rollbacks/…down.sql`). Owner P0 2026-09-22 §9 (foreign-language
vacancies in the reader's locale). Finding: 101,885 published SV ads, 100%
`translation_status='unavailable'`, provider null — the importer's translation
stage ran with `NO_PROVIDER_CONFIGURED` into ONE target language. Change:
`public_vacancies.translations jsonb not null default '{}'` + CHECK
`jsonb_typeof(translations) = 'object'` + column comment. A column, not a table,
because `pg_default_acl` is empty on this project (a new table would need GRANTs
→ RED); the existing `authenticated` SELECT under `is_active` and `service_role`
ALL cover the column. Entries are DERIVED per-locale renderings (status, title,
description, sourceLanguage, sourceHash = `content_hash` at generation, provider,
model, generatedAt) written on read by the ONE AI runtime for a signed-in
reader's bounded set (task `translate_vacancy`, PUBLIC); the originals are
untouched. Readback after apply: column present (`jsonb`, default `'{}'::jsonb`),
103,406 rows, 0 renderings (generated on read, as designed); `schema_migrations`
newest row `20260922102211` = this migration. Applied autonomously under the
GREEN prod-apply policy (AGENTS.md → PROD APPLY AUTONOMY): static gate GREEN,
reviewed, reversible, tests green, target verified.

### `companies_contact_minimization_v2` — RED (column grant narrowed + ONE SECURITY DEFINER reader, no data change) — APPLIED 2026-09-24, ledger `20260924083740`

Repo file `supabase/migrations/20260924120000_companies_contact_minimization_v2.sql`
(paired `supabase/rollbacks/…down.sql`). K2-1 v2; supersedes the never-applied
#1430 draft (`20260902210000_companies_contact_minimization_v1`, which must not
be applied). Security analysis and production evidence: owner channel only
(AGENTS.md — this repository is public).

Owner RED approval 2026-09-24, applied in the approved order: #1868 merged
(`04f7b741`) → Vercel Production deployment of exactly that commit `success` →
rolled-back production dry run → Supabase MCP `apply_migration` of the file on
main (sha256 `48da75dd0e704648e0154df63000ed125e1c9630856f40dc9bd349626960441d`)
— never `db push`. Read-back: the `schema_migrations` row is present and the
grant, function and per-role checks passed (details in the owner channel);
PostgREST reloaded its schema cache right after the apply.

Status: DB-level PRODUCTION-PROVEN. App path NOT PROVEN — pending a signed-in
company-page walk as the owner AND as the manager, each seeing their own
company's details rendered. A bare HTTP 200 from the reader is not proof: an
unauthorized caller also gets 200 with zero rows.

### `set_company_description_v1` — RED (ONE SECURITY DEFINER write, no grant on the table, no data change) — APPLIED 2026-09-24, ledger `20260924092646`

Repo file `supabase/migrations/20260924130000_set_company_description_v1.sql`
(paired `supabase/rollbacks/…down.sql`). The public business page's
description save: `owns_company` (creator + active owner/admin) only,
description only, <= 2000, EXECUTE for `authenticated` only; the existing
mirror trigger carries it to the organization.

Owner RED approval 2026-09-24 (option b), applied in the approved order: #1870
merged (`b17014a0`) → Vercel Production deployment of exactly that commit
`success` → rolled-back production dry run → Supabase MCP `apply_migration` of
the file on main (sha256
`6599fe428749b0bff627b3da16b1a512ef1ddd74b4a17bcd35eaf8b34d20d6d1`) — never
`db push`. Read-back: the `schema_migrations` row is present and the function,
grant and per-role checks passed (details in the owner channel); no
description was written by the verification (rolled back).

Status: DB-level PRODUCTION-PROVEN. UI NOT PROVEN — pending a signed-in owner
saving a description on the business profile panel and seeing it on the public
page.

### `manager_projects_roster_rls_v1` — RED (four ALTER POLICY via the existing `manages_organization`, no grant, no data change) — APPLIED 2026-09-24, ledger `20260924092836`

Repo file `supabase/migrations/20260924140000_manager_projects_roster_rls_v1.sql`
(paired `supabase/rollbacks/…down.sql` restoring the exact previous
expressions). projects select / insert / update and company_workers select
gain `OR manages_organization(...)`; `projects_delete`, every other table,
grants, functions and roles untouched.

Owner RED approval 2026-09-24, applied in the approved order (the reverse of
an app-first change): rolled-back production dry run (before/after in one
statement, with a temporary non-admin manager seeded inside the rolled-back
transaction) → Supabase MCP `apply_migration` of the reviewed file (sha256
`da03784a309e1d7d8b280e3f2825ded1fc1411b041f154ffc4fe742dfc8e3652`) → read-back
(the four policy expressions and unchanged grants; per-role checks passed —
details in the owner channel) → THEN the app half (#1871) merged.

Status: DB-level PRODUCTION-PROVEN. UI NOT PROVEN — pending the manager's own
walk (create a project, open the roster) in a real session.

### `worker_self_declared_profession_v1` — RED (one loosened column guarantee) — APPLIED 2026-09-27, ledger `20260927060325`

Repo file `supabase/migrations/20260927053000_worker_self_declared_profession_v1.sql`
(paired `supabase/rollbacks/…down.sql`, which REFUSES while any self-declared
row exists and otherwise restores the pre-migration shape). Owner direction
2026-09-27, final approval of #1879: **a classifier may not be the list of
permitted human answers.** `worker_professions.profession_id` was a NOT NULL
foreign key into the 49-row registry and no person-scoped free-text occupation
column existed, so a profession the registry does not carry could not be
recorded at all — the owner's test user typed "LLM programuotojas" and the
dashboard then read "Profesija dar nenurodyta".

The SAME table now carries the person's words: `label` (verbatim, shown as
typed), `normalized_label` (GENERATED `lower(btrim(label))`, a dedupe key
only) and a SEPARATE nullable `esco_occupation_id` for a standardized link the
person picked; `profession_id` became nullable. Two check constraints (a row
names something; the label is 2..200 after trimming) and one partial unique
index per `(worker_id, normalized_label)`. No new table, policy, grant,
definer or RPC; `is_primary` gained no new constraint and no new meaning.

RED for exactly one reason — migration-safety rule (l), `alter column ... drop
not null`; `@human-gate-approved` in the file is the acknowledgement, and the
owner's final approval in the session is the gate.

Applied via Supabase MCP `apply_migration` (never `db push`).

**Before:** 26 rows, 15 of 65 workers, `profession_id NOT NULL`, 6 check
constraints. **Readback after:** 26 rows unchanged, 0 rows without a registry
profession, 0 rows with a label — nothing was written, backfilled or
interpreted. `profession_id` nullable; `normalized_label` reported by
`information_schema` as `ALWAYS / lower(btrim(label))`; both new constraints
and both new indexes present; the pre-existing
`worker_professions_one_primary` and `worker_professions_worker_id_profession_id_key`
intact.

**Behavioural readback on production, in a transaction that was rolled back**
(the owner's own case): `'  LLM programuotojas  '` stored verbatim with its
spacing while the generated key folded to `llm programuotojas`; a case-variant
duplicate refused (`unique_violation`); a row naming nothing refused
(`check_violation`); a 201-character label refused (`check_violation`). Row
count returned to 26 with 0 labels after the rollback.

Status: DB-level PRODUCTION-PROVEN. The app chain (onboarding → save →
profile → Living CV) is a separate change; until it ships, nothing writes
`label`, so the column is live and empty by design. UI NOT PROVEN.

### `worker_self_declared_profession_language_v1` — additive (nullable column + two CHECKs) — APPLIED 2026-09-27, ledger `20260927062927`

Repo file `supabase/migrations/20260927063000_worker_self_declared_profession_language_v1.sql`
(paired `supabase/rollbacks/…down.sql`, which REFUSES while any row records a
language). Owner ruling 2026-09-27, on a Codex finding against doctrine §2.1:
`worker_professions.label` is the person's own words, so the language they
wrote it in is recorded beside it.

Applied BEFORE the writer exists, deliberately: nothing writes `label` yet, so
the language lands before the first row and no row ever needs reconstructing
or backfilling — the window Codex pointed at, taken while it was still open.

Scope as the owner set it: ONLY `worker_professions`; no §2.1 audit or
harmonisation of the five other person-authored label columns; no automatic
translation and no translation columns (§2.2); `original_language` never
changes `label`; the value comes from the REAL input locale the product
already carries (the wizard's `useLocale()`, submitted as the form's `locale`
and validated against `lib/i18n/config.ts`), NEVER detected from the text; and
it is NULLABLE, because an unknown language stays unknown rather than being
defaulted (SEP-7).

Shape: `text` + a NULL-permitting CHECK over the platform's 13-code set,
mirroring `conversation_messages_original_language_chk` (the newest, closest
precedent), plus a second CHECK that a language can only exist where words do.

CLASSIFICATION: `.github/scripts/migration-safety.mjs` reports **GREEN — zero
risk findings**; it is purely additive. It carries NO `@human-gate-approved`
annotation, because there is nothing to acknowledge and marking an unrisky
file as acknowledged-risky would be a false signal. It was owner-gated by
PROCEDURE instead: the exact diff was shown and explicitly approved before
apply.

**Before:** 26 rows, no `original_language` column. **Readback after:** 26 rows
unchanged, 0 with a language, 0 with a label; `original_language` is
`text / nullable`; all four check constraints present
(`worker_professions_label_len`, `worker_professions_language_needs_label`,
`worker_professions_names_something`,
`worker_professions_original_language_chk`).

**Behavioural readback on production, in transactions that were rolled back:**
`'LLM programuotojas'` + `'lt'` stored together; an invented locale `'xx'`
refused (`check_violation`); a language set on a registry row that carries no
words refused (`check_violation`, verified against a worker that really holds
a registry row, after a first probe updated zero rows and proved nothing).
Row counts returned to 26 / 0 / 0.

Status: DB-level PRODUCTION-PROVEN. UI NOT PROVEN — the app chain is next.

## Deferred / rejected — NEVER-APPLY register

- **PR #379 `supabase/migrations/20260614120000_ai_runs_suggestions.sql` — MUST NEVER BE APPLIED (hygiene pass 2026-08-24).** Recorded on closing #379 as SUPERSEDED. Two independent collisions with the already-applied `ai_runs` table (created by `20260714150000_ai_runs_audit_v1.sql`): (1) **shape/policy** — #379 re-declares `ai_runs` with a different, incompatible schema and rewrites its RLS policy against a column the live table does not have, so applying it would drop the production admin-only policy and either error or widen exposure; its `create table if not exists` would silently no-op over the live table, hiding the mismatch. (2) **filename/version** — its `20260614120000_` prefix collides with the already-present `20260614120000_worker_demand_visibility.sql`. The code side is superseded too: `apps/web/lib/ai/runtime/audit-store.ts` + `persistAiRunAudit(...)` + guard `ai-cost-accounting.test.ts` are canonical; `apps/web/lib/ai/audit/` does not exist. The `ai_suggestions` lifecycle idea is already described in `docs/ai/INTERNAL_LLM_AGENTS_V1.md`. Reminder [CORRECTED 2026-08-24]: the `ai_runs` 90-day retention block is now SATISFIED (canonical retention applied 2026-08-08 — see the ai_runs_audit_v1 row's correction). It is no longer a precondition; remaining AI-activation decisions (provider selection, budget/key-handling, DPA/locale) stay owner-gated per `docs/commercial/ai-provider-decision-package-v1.md`. Branch `feat/cc/ai-agents-v1-audit-store` is preserved.
- **PR #1806 `supabase/migrations/20260919200000_notification_events_v9_journal_confirmed.sql` - MUST NEVER BE APPLIED (closed SUPERSEDED 2026-10-03).** Superseded by #2116 (`message_journal_review_notification_types_v1`, ledger 20261002184321): `journal_review_decided` (decision=approved) delivers the behaviour on all three review paths. This draft's v9 CHECK lists (23 event types / 12 entity types) omit `job_alert`, `message_received`, `journal_review_decided`, `public_vacancy` and `conversation`, so applying it would fail on existing rows or narrow the live constraint. Applied history is untouched.

### `invitation_management_delegation_v1` — RED (per-person invitation delegation; definer functions, one ALTER POLICY, grant/revoke) — APPLIED 2026-09-24, ledger `20260924120147`

Repo file `supabase/migrations/20260924150000_invitation_management_delegation_v1.sql`
(paired `supabase/rollbacks/…down.sql`, which refuses while a delegation is
active and restores the previous definitions byte-identically). Owner
direction 2026-09-24: invitation management by permission, never by job
title — `company_memberships.manages_invitations` (default false, no
backfill), written only by the audited owner/admin command
`membership_set_invitation_manager_v1`; the organization-invitation authority
and company worker invitations admit the owner, an owner/admin member or a
delegated member; project and need invitations unchanged; governance
membership invitations stay owner/admin.

Owner RED approval of #1875 on 2026-09-24, applied in the approved order:
rolled-back production dry run (before/after in one transaction, temporary
non-admin members seeded inside it; the function sources of the dry run equal
the reviewed file's) → Supabase MCP `apply_migration` of the reviewed file
(sha256 `e2cdac8ae7304d00f8458506bb652b422453eac73cfb5d1dc962123ccd034a1a`) → read-back (ledger row, the six function sources, EXECUTE
for authenticated only, the column, the policy expression, 0 delegations;
per-role checks passed — details in the owner channel) → THEN the app half
(grant control, the member's own flag, delegated organizations in the invite
panel) merged with #1875.

Status: DB-level PRODUCTION-PROVEN. UI NOT PROVEN — pending the owner granting
the permission to a member in Settings and that member inviting from the
People page and the invite panel in a real session.


## 20261002102903 — journal_explicit_project_attribution_v1 (#2103)

JOURNAL_PROJECT_ATTRIBUTION_AMBIGUOUS. Additive 12-arg overload of
`create_journal_entry_full` (explicit `p_project_id` + `p_project_explicit`;
validated: active assignment AND the entry's own organization, else 42501
`project_not_assignable`); the 10-arg function keeps signature, grants and
behaviour as a wrapper. SECURITY INVOKER, search_path pinned, EXECUTE for
authenticated only. No DROP, no backfill.

Owner approval: 2026-10-02 handoff §7, restated in chat the same day. Applied via
Supabase MCP `apply_migration` to project `gorgitwvdzxbnaxhrsrw` (version
20261002102903) from the reviewed file (sha256 of the file at apply time
`e98e62118d0e101995e27e1e2efdcfa7aee63ba3c8f94f4a7c15f50405c85443`, minus the begin/commit wrapper). Read-back: both overloads present,
invoker, `search_path=public`, ACL authenticated+postgres only. Before the apply
the same SQL was exercised in a rolled-back transaction (6 cases incl. foreign
and ended assignment rejections).

Status: DB APPLIED + READ-BACK. App half in #2103 (not merged). End-to-end
(worker with 2 active projects -> picker -> save -> project hours -> owner
confirmation) NOT PROVEN.

## 20261002184321 - message_journal_review_notification_types_v1 (#2116)

Repo file `20261002140000_message_journal_review_notification_types_v1.sql`. Widens the two CHECK
constraints on `notification_events` (`event_type` +`message_received`, +`journal_review_decided`;
`entity_type` +`conversation`, +`journal_entry`) by drop and re-add; strict superset, no data, RLS or
grant change. Before the apply the production constraint lists were read back and matched the migration's
base sets exactly (23 event types, 14 entity types), so the re-add narrowed nothing. Applied 2026-10-02 via
Supabase MCP `apply_migration` to project `gorgitwvdzxbnaxhrsrw` (version 20261002184321). Read-back: both
constraints contain the new values and are validated.

Status: DB APPLIED + READ-BACK; emitters deployed with #2116. End-to-end (message sent -> durable
`message_received` -> recipient -> read/unread; journal decision -> `journal_review_decided`) NOT PROVEN
(PRODUCTION_E2E_BLOCKED_QA_IDENTITY).

## 20261003090939 - experience_responses_select_reply_status_v1 (#2131) - EVID-6, APPLIED 2026-10-03

Repo file `20261002143000_experience_responses_select_reply_status_v1.sql` (squash-merged as 5933d507e, reviewed head
52988d06 unchanged, required checks green). One `ALTER POLICY experience_responses_select ... USING`: the record
author's branch additionally requires the REPLY's own `moderation_status = 'published'` (it previously bound to the
record's status). Strictly narrowing; reply-author and admin branches unchanged; name, command and roles untouched.
Owner approval: chat 2026-10-03. Exposure before: 1 reply (`submitted`) under a published record.
Read-back: ledger row present; `pg_policies` shows the new expression, `check=NULL`, RLS enabled. Rolled-back JWT
proof (same transaction, reply status cycled): record author sees the reply only when the reply is `published` (0 for
submitted / in_moderation / rejected); reply author 1 in every state; stranger 0; NULL uid 0; anon denied by grant.
Row state unchanged afterwards. Status: PASS_REAL_PRODUCTION at RPC/data level (no browser walk). Rollback file
documents that it reintroduces the defect.

## 20261003095641 - list_agency_offered_candidates_v2_connection_gate_v1 (#2135, successor of #1815) - APPLIED 2026-10-03

Repo file `20261003100000_list_agency_offered_candidates_v2_connection_gate_v1.sql` (squash-merged as fccb3a3d5; the
migration is byte-identical to the reviewed head 901a7e15, the only later change being test-only count guards).
`CREATE OR REPLACE` of `list_agency_offered_candidates_for_request_v2`, identical signature/return/SECURITY DEFINER/
STABLE/search_path/ACL; adds the v1 gate (`connection.status='active'` and `share.status='active'`). Revoke/unshare
removes future read access; accepted/declined offers leave this read while the authorizing connection/share is inactive
and remain stored. Old #1815 was NOT merged.
Owner approval: chat 2026-10-03. Read-back: ledger row, definition contains both predicates, SECURITY DEFINER, STABLE,
search_path=public, ACL postgres+authenticated. Rolled-back JWT proof on real prod rows (request with 2 offers):
active conn+share owner=2; connection revoked owner=0; share unshared owner=0; re-activated owner=2; wrong client 0;
stranger 0; NULL uid 0; anon denied. Connection/share statuses, 4 offers and 163 audit rows unchanged afterwards.
Status: PASS_REAL_PRODUCTION at RPC/data level (no browser walk).

## 20261003110012 - manager_assigns_roster_worker_on_managed_project_v1 (#2079) - APPLIED 2026-10-03

Repo file `20261002142000_manager_assigns_roster_worker_on_managed_project_v1.sql` (squash-merged as 6ca35e7fd; byte-identical
to the reviewed head 54235f91, later changes test-only count guards). `CREATE OR REPLACE assign_worker_to_project`: one added
authorization arm - the caller manages THIS project's organization and the worker is an ACTIVE member of the roster of the
company that owns the project - inside the existing fail-closed `not coalesce((...), false)`. Pre-image checked on production
before apply (booking arm and placement block present, manager arm absent). Owner approval: chat 2026-10-03.
Read-back: ledger row; SECURITY DEFINER, search_path=public, ACL postgres+authenticated; manager arm, booking arm, null-safe
wrapper and placement block all present. Rolled-back JWT proof on real rows: manager + managed project + roster worker ALLOWED;
manager + project of another organization DENIED (42501); manager + off-roster worker DENIED; ordinary worker DENIED; organization
owner ALLOWED; anon DENIED; NULL uid DENIED. Assignments (8), audit rows (163) and engagements (105) unchanged afterwards.
The booking-engagement arm and the admin arm are confirmed structurally in the live body, not exercised with a live fixture.
Status: PASS_REAL_PRODUCTION at RPC/data level (no browser walk).

## 2026-10-03 - billing stack merged, recovery stays OFF (no migration)

#2122 (8d5510bd6), #2126 (d3af7ae73) and #2127 (a637c8137) merged in order, each re-read and green before merge. Option B: the
server env `BILLING_RECOVERY_ENABLED` (default OFF, only the literal `true`) gates the cron route, `runBillingRecovery` and the
self-service refresh write; a valid CRON_SECRET alone does not permit a write. Production read-back after the merges: 0
`reconcile.subscription` audit rows, 0 webhook rows, 0 subscriptions, 0 LMC transactions, no LMC flag on. The env var was not
set anywhere. Runtime proof of the 503 path needs the CRON_SECRET and was not attempted.

## 2026-10-03 - company_workers two-row repair: PERFORMED (data repair, no migration)

Owner-approved targeted additive repair of the two historical pre-fix accepted rows (accepted 2026-09-04 / 2026-09-05, before
ledger 20260908143925). Each row's preconditions were re-asserted INSIDE the writing statement (roster row active; org resolves via
legacy_company_id; accepted invitation exists; NO engagement and NO membership of ANY status for that person+org); a failed
precondition would have written nothing. Per row: one `engagement_contexts` (employee, active, is_primary=false, hash_self as in
the forward-path function) and one `audit_logs` row (action `repair_company_worker_engagement`, actor null, result `org_bound_repair`).
Read-back: engagements 105 -> 107, audit 163 -> 165, memberships for the two pairs 0, stranded rows remaining 0; under each worker's own
JWT `belongs_to_organization` is now true (was false in a rolled-back dry run) and `is_active_org_member` stays false, i.e. exactly the
state a forward-path acceptance produces; no governance seat granted. No other row changed.

## 20261003131904 - subject_contest_withdraw_v1 (#2138) and 20261003141047 - subject_contest_withdraw_constraint_reconcile_v1 (#2140) - APPLIED 2026-10-03

#2138 (squash 32ff363ec; file `20261003110000_subject_contest_withdraw_v1.sql`) applied as reviewed: BEFORE INSERT trigger
`organization_evidence_events_dispute_state_guard` (SECURITY DEFINER; 23505 duplicate standing contest, 23514 withdrawal without a standing
contest), old one-contest-ever unique index dropped, RPC `withdraw_organization_evidence_dispute_v1` (SECURITY DEFINER, search_path=public, ACL
postgres+authenticated), event_type CHECK widened. DEFECT FOUND BY THE PRODUCTION PROOF: production already carried
`organization_evidence_events_event_type_chk` (20260924100000_historical_timesheet_m1; allows source_preserved, not dispute_withdrawn); #2138
added a differently named `..._event_type_check`, so two CHECKs applied together (the withdraw RPC failed closed with 23514 and source_preserved
was newly refused; 0 such rows, no writer on main, nothing live broke). FIX-FORWARD #2140 (squash 4afe910aa; file
`20261003140000_subject_contest_withdraw_constraint_reconcile_v1.sql`, applied 20261003141047): drops both names, adds ONE
`organization_evidence_events_event_type_chk` with the union set (attested, attestation_withdrawn, independently_verified, verification_withdrawn,
withdrawn, reinstated, disputed, dispute_withdrawn, corrected, source_preserved). No data rewrite, no policy change.
Read-back: exactly one event_type set CHECK (`_chk`, validated, 10 values); the 158 events intact (all attested). Rolled-back JWT proof on production
(fixture subject re-linked inside the transaction): contest OK; second standing contest 23505; manager, stranger, NULL uid and anon withdraw all
DENIED (42501); subject withdraw appends one dispute_withdrawn; second withdraw idempotent (no new row); direct dispute_withdrawn insert DENIED (23514);
UPDATE and DELETE DENIED; re-contest OK; history kept (2 disputed + 1 dispute_withdrawn); another actor's contest untouched; an unlisted type is
refused. source_preserved is CHECK-compatible (inserted as postgres only) - writer/RLS authority for source_preserved is NOT claimed proven.
Post-rollback: 158 events, 0 non-attested, trigger present. Status: PASS_REAL_PRODUCTION at RPC/data level (no browser walk).
#1646 closed as superseded (canonical home recorded in its close comment).

## 20261003142847 - privacy_export_import_lines_subject_v1 (#2132) - APPLIED 2026-10-03

Repo file `20261003120000_privacy_export_import_lines_subject_v1.sql` (squash 16de402ed; migration byte-identical to the reviewed head). One new
function `privacy_export_evidence_import_rows_v1()` (no argument, returns setof jsonb, SECURITY DEFINER, STABLE, search_path=public, ACL postgres +
authenticated): subject = auth.uid() via the linked organization_people row; a column ALLOWLIST (no source_fact, fact_fields, derived, customer_*,
activity_text, context_label, session_id, person_match_*, record_fingerprint, problem); person_label only when it equals the roster display name.
No table, policy or grant changed. Read-back: ledger row; signature; none of the excluded columns appear in the body; evidence_import_rows policies
unchanged; 158 rows intact. Proof on production (read-only): the one real linked subject gets 1 of 158 rows with exactly the 16 allowlisted keys and 0
rows of other people; a stranger gets 0 rows via the RPC and 0 via a direct table select (RLS not widened); NULL uid 0; anon DENIED (42501); no
caller-supplied-id signature exists. LIMIT: production has a single linked subject, so cross-subject isolation is shown by the data, not by a second
subject; a trigger-bypass fixture for that was refused by the permission layer and not worked around. Authenticated end-to-end bundle download:
BLOCKED_QA_IDENTITY. Status: the LIVE evidence_import_rows PER-12 gap is closed at RPC level; PER-12 overall stays PARTIAL (agreement_events and
agreement_amendments are a FUTURE_CONTRACT_GAP, 0 rows).

## 20261003144407 - work_tasks_stage_and_subtask_v1 (#2123) - APPLIED 2026-10-03

Repo file `20261002150000_work_tasks_stage_and_subtask_v1.sql` (squash 1d8237860; byte-identical to the reviewed head 5faba5928 - only the
count guards and a sorted allow-list entry changed afterwards). Applied as one statement set WITHOUT the file's comment lines (code identical).
Adds `work_tasks.stage_id` (FK project_stages, on delete set null) and `parent_task_id` (self FK, no action) with partial indexes; trigger
`trg_work_tasks_structure_guard` (SECURITY DEFINER guard fn; same-project stage/parent, no cycle, depth <= 3, no re-pointing a task's project
while live Journal evidence is linked); internal `work_task_structure_check_v1`; `create_work_task_v2` (now 9-arg, old 7-arg dropped) and
`update_work_task_v2` (now 8-arg, old 6-arg dropped) with optional stage/parent; new `set_project_stage_responsible_v1`;
`link_journal_entry_to_task_v1` re-issued with project/organization consistency. Owner approval: chat 2026-10-03.
Pre-apply production checks: every referenced column and helper present; production `create_work_task_v2` body identical to the repo
pre-state after stripping comments and whitespace (2540 chars); production `update_work_task_v2` / `link_journal_entry_to_task_v1` md5 equal to the
proof pre-state (the #2128 NULL-safe bodies); no existing stage_id/parent_task_id columns or colliding indexes/triggers; the old overloads were exactly
the 7-arg and 6-arg signatures the migration drops.
Read-back: ledger row; one overload of each function (9-arg create, 8-arg update; `old_overloads_left` = 0); ACLs authenticated on the five public
functions and postgres only on the two internal ones; both columns and indexes; both triggers; the 3 existing tasks intact and unstructured.
Rolled-back JWT proof on production: PROJECT -> STAGE -> TASK -> SUBTASK (owner creates staged task; subtasks L2/L3 inherit the stage; L4
refused `depth_exceeded`); legacy 7-arg create and 6-arg update still work; cycle refused; cross-project parent refused; stage-responsible set by
the owner, a foreign-organization engagement refused; ordinary worker create/update/set-responsible all refused; outsider, stranger refused
(`not_found` / `not_allowed`); NULL uid and anon DENIED (42501); a pure non-admin manager creates a staged task on their own project and gets
`not_allowed` on another organization's project; owner preserved; direct cycle update refused by the trigger (23514) and a parent with children
cannot be deleted (23503); Journal -> task: a project entry links to a same-project task (`ok`, then `already_linked`). Post-rollback: 3 tasks, 0
structured, no proof rows, audit count unchanged.
NOT EXERCISED ON PRODUCTION (scratch-DB proof only): restage cascade to descendants and the `evidence_linked` refusal (no project has 2+ stages),
a Journal entry of ANOTHER project being refused (no second project with entries), the pure-manager set-responsible on an existing stage. A first
proof run showed a "manager" creating on another organization's project; that identity was a platform admin and owner of that organization (fixture
error, not a defect), and was redone with a non-admin manager. Rollback semantics: scratch proof only, no destructive rollback on production.
Status: PASS_REAL_PRODUCTION at schema/RPC/data level; UI is STATIC/RENDER_PROVEN only (not BROWSER_PROVEN).

## Correction 2026-10-03 - #1436 invitation binding IS applied

`docs/consolidation/PR_TABLE.md` called `20260902230000_accept_invitation_binds_org_membership_v1` unapplied. It is applied
(ledger `20260908143925 accept_invitation_binds_org_membership_v1`). Only the optional backfill was never run: 2 historical
`company_workers` rows (accepted 2026-09-04 / 2026-09-05, before the fix) have no employee engagement in their org.
Owner decision pending: additive backfill (engagement_contexts + audit row, no membership), 2 rows.

## 20261003071338 - work_task_authz_null_safe_v1 (#2128) - P0 SECURITY, APPLIED 2026-10-03

Repo file `20261002141500_work_task_authz_null_safe_v1.sql` (sha256 of the LF file on main at e30915a47:
`5959a6b2d329dd633c63a0ceb0f243a3d18abcede71fbdd174b474e1b8a4545e`, applied minus the begin/commit
wrapper). Root cause: authorization guards of the shape `if not (A or <nullable col> = uid or ...)` evaluate
to NULL when the column is NULL, `IF NULL` does not deny, and an outsider passes. Fix: every such guard is
`if not coalesce((<same predicate>), false) then deny` - authorization succeeds only when explicitly TRUE.
Eight SECURITY DEFINER functions re-issued with unchanged signatures and grants:
`update_work_task_v2(6)`, `set_work_task_status_v2`, `link_journal_entry_to_task_v1`,
`unlink_journal_entry_from_task_v1`, `add_work_task_dependency_v1` (blocker check),
`start_workflow_instance_v1` (all LIVE-exploitable on unassigned / NULL-keyed rows), and
`create_invitation_v1` / `create_invitation_v2` org branch (LATENT: needed an organization with a NULL
`owner_profile_id`; 0 of 21 at apply time). Not vulnerable: `create_invitation_v2` demand branch,
`remove_work_task_dependency_v1`, `reopen_work_task_v1`, `assign_work_task_v1`.

Owner approval: chat 2026-10-03 (conditional on green CI; CI was green). Exposure at apply time: 3 work_tasks
(all unassigned), 0 events/links/dependencies by non-creator/assignee/manager actors - no evidence of
exploitation. Read-back after apply (md5 of `prosrc` / length): update_work_task_v2
`499f020726deb9370c25edbe70437152`/2643, set_work_task_status_v2 `a7911a78f50e6f527622d07ec90061a0`/1352,
link_journal_entry_to_task_v1 `f1725edb679f346166ae1586acdcfa62`/1985, add_work_task_dependency_v1
`f679a9eb723cc2892740714a1e7fdbcb`/3157, unlink_journal_entry_from_task_v1
`20592dd1c01b05ef01d3361d30ccf65d`/1535, start_workflow_instance_v1 `c0ec9f2584fb2eba27a3b2c610f73c61`/5462,
create_invitation_v1 `1a2d9550e182108487e8c707eac850a5`/6387, create_invitation_v2
`84d3d1e7500150a0a3fdda2564a34a73`/8121 - all equal to the values computed from the reviewed file. ACL unchanged
on all eight: `{postgres=X/postgres,authenticated=X/postgres}`, SECURITY DEFINER, `search_path=public`;
anon/PUBLIC have no EXECUTE; one overload each. Scratch-Postgres 16 proof (not production): 109 passed, 0
failed, including before-fix exploit reproduction, after-fix refusal, authorized paths unchanged, rollback and
re-apply. No exploit was run on production. Regression guard:
`apps/web/lib/guards/null-safe-authorization-guards.test.ts`.

Status: P0_FIXED_PRODUCTION (CI green, merged, applied, read-back and ACL match, Vercel deployment success).
Ordering consequence: #2123 re-issues `update_work_task_v2` (8-arg) and `link_journal_entry_to_task_v1` and
MUST carry the same NULL-safe guard form; #2079 is independent.

## apply_migration version reconciliation (repo file timestamp <-> production ledger version)

`apply_migration` assigns its own version at apply time, so the production ledger version differs from the
repo file's timestamp. Matched by migration name, read from `supabase_migrations.schema_migrations` on
2026-10-03 (entries from 2026-09-15 onward; 53 entries). Documentation only - nothing here is replayed.

| Repo file timestamp | Production ledger version | Name |
|---|---|---|
| `20260914210000` | `20260915042406` | external_profiles_v1 |
| `20260915180000` | `20260915185038` | subject_contest_and_clash_receipt |
| `20260917120000` | `20260917080303` | universal_invitation_referral_network_v1 |
| `20260917130000` | `20260917091045` | invitation_preview_demand_column_fix_v1 |
| `20260917140000` | `20260917112002` | widen_original_language_uk_ka |
| `20260917160000` | `20260917145229` | vacancy_interest_commercial_handoff_v1 |
| `20260917170000` | `20260917155456` | commercial_handoff_requeue_on_reexpress_v1 |
| `20260918070000` | `20260918070510` | roster_link_subject_consent_guard_v1 |
| `20260919100000` | `20260919104526` | roster_writes_rpc_only_v1 |
| `20260919120000` | `20260919143247` | add_org_member_requires_consented_roster_v1 |
| `20260919130000` | `20260919145731` | update_project_facts_v1 |
| `20260919150000` | `20260919151920` | end_roster_link_v1 |
| `20260919140000` | `20260919153945` | usage_cost_trigger_search_path_v1 |
| `20260919190000` | `20260920051619` | 20260919190000_demand_lifecycle_colleague_v1 |
| `20260919210000` | `20260920052103` | 20260919210000_relationship_journal_reviewable_v1 |
| `20260920173000` | `20260920185851` | 20260920173000_privacy_consent_locale_pl_hash_repin_v1 |
| `20260922120000` | `20260922070548` | countries_all_iso_v1 |
| `20260922140000` | `20260922091458` | privacy_consent_rpc_locale_pl_v1 |
| `20260922130000` | `20260922095848` | company_need_intake_country_registry_v1 |
| `20260922150000` | `20260922102211` | public_vacancy_translations_v1 |
| `20260923114500` | `20260923142823` | nonstop_org_consolidation_v1 |
| `20260924100000` | `20260924021637` | historical_timesheet_m1 |
| `20260924120000` | `20260924083740` | companies_contact_minimization_v2 |
| `20260924130000` | `20260924092646` | set_company_description_v1 |
| `20260924140000` | `20260924092836` | manager_projects_roster_rls_v1 |
| `20260924150000` | `20260924120147` | invitation_management_delegation_v1 |
| `20260927053000` | `20260927060325` | worker_self_declared_profession_v1 |
| `20260927063000` | `20260927062927` | worker_self_declared_profession_language_v1 |
| `20260928140000` | `20260928170332` | booking_accepted_not_rewritten_v1 |
| `20260928180000` | `20260928174954` | agency_capability_one_rule_v1 |
| `20260928181000` | `20260928175006` | booking_reopen_lifecycle_edges_v1 |
| `20260928190000` | `20260928181421` | agency_delegated_demand_and_placement_v1 |
| (no standalone file - see note) | `20260928182413` | agency_drafted_needs_output_column_v1 |
| `20260928200000` | `20260928183552` | booking_reaccept_restores_engagement_v1 |
| `20260928210000` | `20260928185542` | agency_placement_booking_role_v1 |
| `20260928220000` | `20260928195132` | placement_opens_client_collaboration_v1 |
| `20260928230000` | `20260928202514` | placement_end_closes_client_collaboration_v1 |
| `20260929090000` | `20260929055920` | historical_organization_names_v1 |
| `20260930090000` | `20260930073055` | external_action_receipts_v1 |
| `20260930100000` | `20260930083109` | account_classifications_v1 |
| `20260930110000` | `20260930093158` | discovered_organizations_v1 |
| `20260930120000` | `20260930101028` | project_duplicate_marker_v1 |
| `20260930133500` | `20260930133928` | worker_avatar_path_for_relations_v1 |
| `20261001090000` | `20261001065328` | public_vacancy_search_indexes_v1 |
| `20261001100000` | `20261001072621` | assignment_decision_audit_v1 |
| `20261001110000` | `20261001073331` | job_alert_notification_type_v1 |
| `20261001120000` | `20261001084610` | job_alert_sweep_service_role_select |
| `20261001180000` | `20261001085606` | public_vacancy_board_no_parallel_v1 |
| `20261001180100` | `20261001085611` | drop_unused_vacancy_fulltext_gin_v1 |
| `20261001200000` | `20261001091852` | public_vacancy_profession_published_idx_v1 |
| `20261002120000` | `20261002102903` | journal_explicit_project_attribution_v1 |
| `20261002140000` | `20261002184321` | message_journal_review_notification_types_v1 |
| `20261002141500` | `20261003071338` | work_task_authz_null_safe_v1 |
| `20261002143000` | `20261003090939` | experience_responses_select_reply_status_v1 |
| `20261003100000` | `20261003095641` | list_agency_offered_candidates_v2_connection_gate_v1 |
| `20261002142000` | `20261003110012` | manager_assigns_roster_worker_on_managed_project_v1 |
| `20261003110000` | `20261003131904` | subject_contest_withdraw_v1 |
| `20261003120000` | `20261003142847` | privacy_export_import_lines_subject_v1 |
| `20261003140000` | `20261003141047` | subject_contest_withdraw_constraint_reconcile_v1 |
| `20261002150000` | `20261003144407` | work_tasks_stage_and_subtask_v1 |

Note on `agency_drafted_needs_output_column_v1` (ledger 20260928182413): applied as a standalone statement
sequence (`drop function if exists public.list_agency_drafted_needs_v1(); create function ...` - `create or
replace` cannot change a function's OUT columns), with `revoke all ... from public, anon` and `grant execute
... to authenticated`. No standalone file ever existed in git history; the final definition is carried by
`20260928190000_agency_delegated_demand_and_placement_v1.sql` (same signature and return columns). Recorded
here so the ledger entry is not an unexplained apply.


## apply_migration version reconciliation — 2026-10-19 / 2026-10-20 (16 entries)

Read from `supabase_migrations.schema_migrations` on 2026-10-20 and paired with the repo files by
`.github/scripts/migration-ledger-parity.mjs` (name + content fingerprint). Documentation only — the
ledger is not rewritten (owner rule) and nothing here is replayed. `supabase db push` stays forbidden:
versions never match file prefixes by construction, so a push would re-run every applied migration.

| Repo file timestamp | Production ledger version | Name | Parity |
|---|---|---|---|
| `20261018160000` | `20261019072804` | worker_identity_split_v1 | MATCH (older ledger slice) |
| `20261019070000` | `20261019074449` | discoverability_paused_by_open_deletion_request_v1 | MATCH |
| `20261019140000` | `20261019141852` | privacy_erasure_executor_v3 | MATCH |
| `20261019150000` | `20261019143805` | privacy_erasure_registry_not_null_authors_v1 | MATCH |
| `20261019160000` | `20261019165017` | worker_public_summary_v1 | MATCH |
| `20261019170000` | `20261019171414` | worker_language_uk_v1 | MATCH |
| `20261019180000` | `20261019171633` | worker_language_uk_rpc_v1 | DIFFERS — see note 1 |
| `20261019190000` | `20261019180015` | erasure_sentinel_finite_ban_v1 | MATCH |
| `20261019200000` | `20261019200739` | worker_board_org_company_v1 | MATCH |
| `20261019210000` | `20261019202041` | project_team_journal_hours_v1 | MATCH |
| `20261019220000` | `20261019202926` | project_team_journal_hours_v2 | MATCH |
| `20261020010000` | `20261020022321` | demand_company_one_rule_v1 | MATCH |
| `20261020015000` | `20261020034459` | demand_company_one_rule_v2 | MATCH |
| `20261020020000` | `20261020024645` | workspace_pins_v1 | DIFFERS — see note 2 |
| `20261020025000` | `20261020035746` | workspace_pins_original_language_v1 | MATCH |
| `20261020025900` | `20261020040457` | workspace_pins_language_set_v2 | CONTENT_ONLY — see note 3 |

1. `worker_language_uk_rpc_v1`: the file carries an explicit `revoke … from public, anon; grant … to
   authenticated` added after the apply for the secdef guard; the ledger statements do not. Production
   state equals the file: `pg_get_functiondef` md5 `97f52d5da7753ba3496d73bb2b93e9eb` (= a local PG16 apply of
   the file) and ACL `{postgres=X/postgres,authenticated=X/postgres}` (anon/public already had no EXECUTE).
2. `workspace_pins_v1`: the only difference is a `/** … */` block comment inside the CREATE TABLE (the
   parity normaliser strips `--` comments only). Production has every column, all four RLS policies, the
   cap trigger, both indexes and the erasure registry row of the file.
3. `workspace_pins_language_set_v2`: applied under the name `20261020026000_workspace_pins_language_set_v2`,
   then the FILE was renamed to `20261020025900_…` because 02:60 is not a valid §16 timestamp
   (migration-safety). Content fingerprint identical (`a8d20a560d277a0b`); the ledger keeps the original
   name string. Not re-applied, not edited.

| Repo file timestamp | Production ledger version | Name | Parity |
|---|---|---|---|
| `20261027120000` | `20261027193124` | reissue_external_referral_v1 | CONTENT_ONLY — header comments shortened in the applied text; both function bodies and GRANT/REVOKE identical (owner approval 2026-10-27, #2841) |
| `20261027231000` | `20261028034356` | list_invitations_for_me_source_slug_v1 | CONTENT_ONLY — the approval comment is not in the applied text; function body (production body + one `external_source_slug` key, verified by md5 of the body without it) and REVOKE/GRANT identical (owner approval 2026-10-28, #2846) |
| `20261027210000` | `20261028044705` | external_referral_reprocess_candidates_v2 | CONTENT_ONLY — header comments shortened in the applied text; function body and REVOKE/GRANT identical (owner approval 2026-10-28, #2843) |
| `20261028070000` | `20261028081810` | referral_send_address_guard_v1 | CONTENT_ONLY — header comments and the `begin;`/`commit;` wrapper not in the applied text; all six function bodies identical to the repo (md5 of `prosrc` checked 2026-10-28 08:18Z), REVOKE/GRANT identical; partner-row fingerprint unchanged by the apply (owner approval 2026-10-28, #2855 at 35e749fc3) |
| `20261028090000` | `20261028091725` | resolve_reservation_exact_window_v1 | CONTENT_ONLY — header comments and the `begin;`/`commit;` wrapper not in the applied text; function body identical to the repo (md5 of `prosrc` 34e81b4d, checked 2026-10-28 09:17Z), REVOKE/GRANT identical; partner-row fingerprint unchanged (owner approval 2026-10-28, #2858 at d0159eb) |
| `20261028123000` | `20261028161106` | synthetic_demand_cross_org_readers_v1 | CONTENT_ONLY — header comments and the `begin;`/`commit;` wrapper not in the applied text; all six function bodies identical to the repo (md5 of normalized `prosrc` checked 2026-10-28 16:11Z), REVOKE/GRANT identical (readers: authenticated only; helpers: owner only); before/after role simulation: real agency, worker and team readers lose exactly the synthetic needs, the QA identity keeps them, anon 42501 (owner approval 2026-10-28, #2876 at a3a10eb7d) |
| `20261029190000` | `20261029180012` | worker_board_need_skill_slugs_v1 | CONTENT_ONLY — header comments and the `begin;`/`commit;` wrapper not in the applied text; function body identical to the repo (normalized `prosrc` md5 a9a3744c, checked 2026-10-29 18:00Z), ACL `postgres`+`authenticated` unchanged, the one dependent RLS policy recreated with the same INSERT/permissive/authenticated check; pre-apply state equalled the tested one (body md5 964b1b54, no migration since 20261028161106); after apply, a real-worker role simulation reads the board with synthetic needs hidden, an interest insert on a visible need is accepted and on a synthetic need refused (42501), and no row is left behind. No backfill (owner approval 2026-10-29, #2887 at dbd1363ef) |

## Applied 2026-11-26 — public personal-service search

- **APPLIED TO PROD:** `20261125133404_public_personal_service_search_v1.sql`, via Supabase MCP, from reviewed PR #3818 at `b0fb7c8c30925767c1f6319a496cafa010cdce01`.
- Production ledger name `public_personal_service_search_v1`, version `20261126184331`. Match by name; do not reapply by the repository timestamp.
- The owner approved the exact SQL (SHA256 `DC4242E68182E0A2BAB9357EFC363E5632A444A58A469869B5C8E7C03CF13FAC`) and then explicitly authorized this one-time sequence: independent code checks, owner-channel apply, production read-back, unchanged live catalog gate, merge only after required checks pass. This supersedes the earlier merge-first header comment for this apply only; executable SQL is unchanged. The same catalog ordering constraint is documented above for PR #1190.
- Immediate production read-back passed against the approved function bodies and contracts. Existing publication choices and table access were preserved. Detailed evidence remains in the owner's private artifacts.
- Rollback: `supabase/rollbacks/20261125133404_public_personal_service_search_v1.down.sql` (tested before application). The paired rollback preserves offerings, stored publication choices and recorded history.

## 2026-11-27 — CV concurrent-save protection (#3111)

- Source: `supabase/migrations/20261106090000_cv_rows_one_statement_once.sql`; SHA256 `CDEBD4BCC699F5615292821EB45F9E6A4EEB40595670D8FFB990D56D55F0D404`.
- Specific owner approval received 2026-11-27 for this SQL, manual merge, production application and synthetic verification. Required `quality` and `migration-safety` checks passed on reviewed head `108b6db5e26c5c57d537f38c10f4150b1a72d6cb`; manually merged as `9e2f2d0d2d5a711ff4d76d383be226866db5725f`.
- APPLIED through Supabase MCP at 20:23 UTC. Production migration name `cv_rows_one_statement_once`, ledger version `20261127202311`. Applied bytes match the approved source and merged commit; do not reapply using the repository filename timestamp.
- Immediate read-back: both unique partial indexes valid with the same cutover timestamp and NULLS NOT DISTINCT; the existing work-history RPC contains the per-person advisory lock; existing RLS and execute permissions remain. No new security advisory appeared.
- Existing rows remain unchanged. The partial indexes exclude rows whose transaction timestamp precedes cutover; this is not whole-table historical deduplication.
- Production verification: `cv-import-duplicates` run `46067486489` on build `9e2f2d0d`, real Chrome, PASS. Initial/repeated import, three two-tab races per record type and double-click each leave one education/certificate row after reload. Synthetic rows were removed and both UI/API cleanup checks passed. This verifies new imported education/certificate records; historical duplicates were not changed.
- Rollback: `supabase/rollbacks/20261106090000_cv_rows_one_statement_once.down.sql` (reviewed and previously tested; restores the former RPC and drops only the new indexes).

## 2026-11-28 — accepted hire reaches the work relationship (#3722)

- APPLIED TO PROD: `20261123113700_booking_hire_opens_work_relationship_v1.sql`, SHA256 `1F1914C76C8B39698BCED8052C85EE6AE9FE4C835B4E06F4001F71BF1476B3C0`, from main `384f999fbb8310e46ad89b972d61e95885794c29`.
- Owner approved this exact SQL, paired rollback, manual merge/application and synthetic verification. Both required gates and full isolated employer/agency/older-app checks passed on `e74f45e34eada7bd94e53563b0165cf4769c2c68`. Manual merge completed; deployment `46073832911` passed.
- Supabase MCP applied name `booking_hire_opens_work_relationship_v1`, actual ledger version `20261128053149`. The earlier expired tool confirmation applied nothing; the ledger and absence of both functions were checked before the successful retry. Do not reapply by filename timestamp.
- Read-back: both approved function bodies and enabled triggers match; existing table access and agency lifecycle function definitions are unchanged; no new security advisory. No historical hires were backfilled.
- Existing production orders-bookings walk `46112666336` is pending. Its synthetic hire → journal → company confirmation → Living CV chain must pass before claiming the user journey verified.
- Rollback: `supabase/rollbacks/20261123113700_booking_hire_opens_work_relationship_v1.down.sql`, SHA256 `3D1BC41F2CC2D2E7BF70FC0925A01088C104178508B5F0A024003280A505B4E6`. Locks before checking and refuses after this mechanism has recorded history; then use a history-preserving forward fix.

## 2026-11-28 — #3301 reply moderation

- Applied `20261128142955_experience_reply_moderation_atomic_v1.sql` through Supabase MCP. The production ledger records `experience_reply_moderation_atomic_v1` under version `20261128152916`. The owner-approved SHA-256 is `B888E48138DAF775ED3CE8DC92273EE4EED4A86B36A6E9B90C1C3356E61E883A`.
- Read-back confirmed the approved function body and preserved execution privileges. The rollback is `20261128142955_experience_reply_moderation_atomic_v1.down.sql`, SHA-256 `9AE890B9B4BE0979CE8A88CBDC3F4CCE4AFD690DBEF1B82438C269CA5AE9B599`.

## 2026-11-23 / 2026-11-24 — entries missing until the 2026-11-29 inventory

Recorded by Claude Code on 2026-11-29. Each item was applied in production earlier and verified at the time, but had no row here. Versions are the production ledger versions. Never re-apply any of these by repository filename.

| Applied | Change | Ledger version | Source | Verified |
|---|---|---|---|---|
| 2026-11-23 | Historical records attribution (data, owner-approved 2026-11-23: Lithuanian-named workers belong to UAB Nonstop Group, directly employed; the Polish company's workers stay with it as Nonstop's subcontractor, carrying a `client` party) | data change, no migration file | coordinator session; backup `ops_backup.evidence_move_20261123`; one `audit_logs` row `move_historical_records` | record ids kept; per-organization totals read back |
| 2026-11-24 | `history_read_grant_v1`: time-boxed, SELECT-only history read grant for the Living CV screens account | 20261124113327 | #3754 (`20261124053000_history_read_grant_v1.sql`) | table, 2 functions, 9 SELECT-only policies read back; every grant was revoked with an audit row |
| 2026-11-24 | Owner-approved batch #3802 (#3231, #3575, #3620, #3646, #3630): `team_offer_counterpart_v1`, `signup_role_admin_guard_manager_consent_v1`, `journal_lineage_and_metrics_authorship_v1`, `former_member_access_arms_v1`, `membership_invitation_inviter_v1`, `demoted_owner_loses_owner_authority_v1`, `open_need_board_no_client_identity_v1`, `share_refuses_privacy_requests_v1` | 20261124185406, 20261124185441, 20261124190114, 20261124190228, 20261124190239, 20261124190345, 20261124190444, 20261124190507 | #3802 | names and versions read back from `supabase_migrations.schema_migrations` |

## 2026-11-03 – 2026-11-28 — 27 applied migrations without a row here (reconciled 2026-11-29)

Recorded by Claude Code on 2026-11-29 from a read-only query of production `supabase_migrations.schema_migrations` (match on `name`, never on `version`). Every migration file on `main` dated 2026-10-20 or later has a production row; these 27 had no entry in this file. Nothing was re-applied. Never re-apply any of these by repository filename.

| Production name | Ledger version | Repository file |
|---|---|---|
| `pg_trgm_extension_v1` | 20261103193811 | `20261103171000_pg_trgm_extension_v1.sql` |
| `public_vacancies_occupation_trgm_idx_v1` | 20261103193911 | `20261103171100_public_vacancies_occupation_trgm_idx_v1.sql` |
| `public_vacancies_occupation_trgm_idx_rollback_v1` | 20261103194208 | `20261103171300_public_vacancies_occupation_trgm_idx_rollback_v1.sql` |
| `public_vacancies_autovacuum_v2` | 20261104145601 | `20261104060000_public_vacancies_autovacuum_v2.sql` |
| `public_vacancies_live_scan_idx_v1` | 20261104192157 | `20261104160000_public_vacancies_live_scan_idx_v1.sql` |
| `search_public_vacancy_previews_live_scan_v5` | 20261104192220 | `20261104160100_search_public_vacancy_previews_live_scan_v5.sql` |
| `privacy_cancel_account_deletion` | 20261109105420 | `20261109120000_privacy_cancel_account_deletion.sql` |
| `public_vacancy_search_table_v1` | 20261110053453 | `20261105100000_public_vacancy_search_table_v1.sql` |
| `search_public_vacancy_previews_narrow_v6` | 20261110053704 | `20261105100100_search_public_vacancy_previews_narrow_v6.sql` |
| `company_need_intake_keep_locale_v1` | 20261110153030 | `20261110140000_company_need_intake_keep_locale_v1.sql` |
| `organization_claim_invitation_v1` | 20261111151557 | `20261110190000_organization_claim_invitation_v1.sql` |
| `invitation_delivery_attempts_v1` | 20261114104637 | `20261113190000_invitation_delivery_attempts_v1.sql` |
| `invitation_known_historical_unknown_v1` | 20261114192402 | `20261114150000_invitation_known_historical_unknown_v1.sql` |
| `lm_registrations_daily_v1` | 20261114200713 | `20261114120000_lm_registrations_daily_v1.sql` |
| `booking_refuses_closed_need_v1` | 20261115070327 | `20261114100000_booking_refuses_closed_need_v1.sql` |
| `journal_learning_access_follows_link_v1` | 20261117193441 | `20261115120000_journal_learning_access_follows_link_v1.sql` |
| `profiles_communication_locale_v1` | 20261120052828 | `20261118100100_profiles_communication_locale_v1.sql` |
| `training_assignment_engaged_groups_v1` | 20261120163703 | `20261118143000_training_assignment_engaged_groups_v1.sql` |
| `former_employer_limited_access_v1` | 20261120163844 | `20261118164500_former_employer_limited_access_v1.sql` |
| `former_employer_chain_fixes_v1` | 20261120203335 | `20261120190000_former_employer_chain_fixes_v1.sql` |
| `revoke_bypassed_v1_doors_v1` | 20261124052643 | `20261123060000_revoke_bypassed_v1_doors_v1.sql` |
| `privacy_deletion_within_one_month_v1` | 20261124052729 | `20261122190500_privacy_deletion_within_one_month_v1.sql` |
| `offer_notification_types_v1` | 20261124065252 | `20261111230000_offer_notification_types_v1.sql` |
| `public_vacancy_source_labels_v1` | 20261127134947 | `20261127120000_public_vacancy_source_labels_v1.sql` |
| `timesheet_schedules_v1` | 20261127173506 | `20261127163000_timesheet_schedules_v1.sql` |
| `timesheet_schedule_privacy_v1` | 20261127173525 | `20261127180000_timesheet_schedule_privacy_v1.sql` |
| `booking_hire_interval_support_v1` | 20261128092135 | `20261128080150_booking_hire_interval_support_v1.sql` |

Not re-verified here: each migration's own read-back, which its PR recorded when it was applied.

## 2026-11-29 — START €95 (#3867)

- APPLIED TO PROD at 14:55 UTC through Supabase MCP `apply_migration`: `supabase/migrations/20261129124056_plans_start_95_v1.sql`, SHA256 `3501c71a63a1a45d603143c49f8f6822dabbd089b9dec19594bed339b3686510`, from #3867 head `c2a9637d4232685145e77ac9db62ddc5f82bfb73` (Codex review of that commit: no major issues; required `quality` and `migration-safety` passed).
- Owner approval 2026-11-29: merge and migration apply in the agreed order (checkout blocked → server price → apply → read-back → merge → deploy → Chrome check → checkout restored to the pilot scope).
- Production ledger: name `plans_start_95_v1`, version `20261129145504`. Never re-apply by repository filename.
- Read-back: `plans.business` = name_en `START`, name_lt `START`, `price_eur_monthly` 95, active. Other rows unchanged (free 0, agency and enterprise inactive).
- Merged as `c0f2c8efe2f8b3b51ae5a0582c1024e3bb107d88`.
- Rollback: `supabase/rollbacks/20261129124056_plans_start_95_v1.down.sql`, SHA256 `1badca7df548778f1064e0c14abd94558a8b5e52a3ac53665ec702ba7b546eb4` (guarded; restores 99 / Organization / Organizacija).

## 2026-12-02 — external referrals (#3885, #3887, #3888) and Stripe Tax evidence (#2685)

- APPLIED TO PROD 2026-12-02 through Supabase MCP `apply_migration`. The owner approved each apply by PR number on 2026-12-01. Never re-apply any of these by repository filename; match on `name`.

| Repository file | Ledger version | PR |
|---|---|---|
| `20261130210000_external_referral_link_and_reservation_v1.sql` | 20261202043634 | #3885 |
| `20261130210100_nonstop_referral_acceptance_repair_v1.sql` | 20261202043713 | #3885 |
| `20261201061500_external_referral_renewal_v1.sql` | 20261202043923 | #3887 |
| `20261201090000_referral_declared_context_to_profile_v1.sql` | 20261202044016 | #3888 (carried by #3887) |
| `20261130090000_billing_tax_evidence_v1.sql` | 20261202044044 | #2685 (carried by #3887) |

- Read-back for every apply: the md5 of each function body in production equals the repository file; grants and `security definer` match.
- `nonstop_referral_acceptance_repair_v1` (data repair): it changed exactly the reviewed dry-run count (the count is in the private register). No mail was sent.
- `billing_tax_evidence_v1`: the table is empty, RLS is on, one select policy exists, 14 columns are granted to `authenticated`, and `service_role` has select, insert and update. `BILLING_STRIPE_TAX_ENABLED` stays OFF; payments are not activated.
- #3888 and #2685 were closed as merged through #3887 (`c162c199`): the live migration-parity gate needs every applied migration's file on one branch.
- Rollbacks: `supabase/rollbacks/<same stem>.down.sql` exists for all five.
- NOT APPLIED: `20261201110000` (#3893, `uk` intake locale). Held by owner decision until Ukrainian is activated.

## 2026-11-30 — thread participants (#3878), row missing until 2026-12-02

- `20261130080000_conversation_participant_add_and_visible_from_v1.sql` (#3878, merged `c20a1e5c`) is applied in production: migration-parity run 46487840339 (506/506) found it in the production ledger. Ledger version `20261130184520`, name `20261130080000_conversation_participant_add_and_visible_from_v1` (read with Supabase MCP `list_migrations`, 2026-12-04). Never re-apply by repository filename.
- Rollback: `supabase/rollbacks/20261130080000_conversation_participant_add_and_visible_from_v1.down.sql`.

## 2026-12-04 — public job board deep pages (#3999)

- APPLIED TO PROD 2026-12-04 at ~09:09 UTC through Supabase MCP `apply_migration`: `supabase/migrations/20261204120000_public_vacancy_board_page_on_index_v1.sql`, SHA256 `858cedc2eb02c8a7aea016c33cbdf722a26747254c785947bdfd22c92f18698c` (the file on #3999 head `03c4341768f57d0041a7f4882db46ba4f0bf84bb`, merged unchanged).
- Owner approval: SQL apply and merge approved by the owner in chat on 2026-12-04 (RED: `security definer` function redefinition; `anon` EXECUTE unchanged).
- Production ledger: name `public_vacancy_board_page_on_index_v1`, version `20261204090952` (read back with Supabase MCP `list_migrations`, 2026-12-04). Never re-apply by repository filename.
- Change: `search_public_vacancy_previews_v1`, unfiltered-board and profession-only branches page on the covering index, then join the page's rows by primary key. Same signature, return columns, filters, order, total and grants. Guard values and the read-only EXPLAIN evidence are in #3999.
- Merged as `175d657cfc86ec91da9040d0db751627c06f672a`.
- Rollback: `supabase/rollbacks/20261204120000_public_vacancy_board_page_on_index_v1.down.sql`, SHA256 `919664ad6a6c416747aa47b1c19705d04d5295e805ab612da7f4f24e14ee6869` (guarded; restores the 20261127 body only if the live definition is the one this migration installs).

## 2026-12-09 — signup_completed once per account (#4001)

- APPLIED TO PROD on 2026-12-09 at 04:18 UTC through Supabase MCP `apply_migration`, in one transaction, on the first attempt. The app deploy of build `9b4535cc` was healthy first, so the 2-hour apply window was kept.
- File: `supabase/migrations/20261208190000_signup_completed_once_per_account.sql`, SHA256 `985429c651ec6514f7662994bd1f384a8b18981ff03dc0f4f0849e17fd237b87`, from main `9b4535cc` (squash of #4001).
- Owner approval 2026-12-09, given in chat: "Patvirtinu #4001 SQL produkcijoje."
- Production ledger: name `signup_completed_once_per_account`, version `20261209041815`. Never re-apply it by repository filename.
- Prechecks passed:
  - `ops_product_metrics_v1` md5(prosrc) `1c73da29…`;
  - `trg_profiles_onboarded_at_keep` present;
  - no new objects existed beforehand;
  - the previous ledger head was `20261208144808`.
- Read-back:
  - The ledger statement equals the file once comments and whitespace are removed from both.
  - `ops_product_metrics_v1` md5 is now `cddffee16871f6bcdd2f3bf789f9f3ed`, the md5 the file declares.
  - All 7 functions exist. The cutover table has 1 row. `uq_pilot_events_signup_completed_once` is unique and valid. `trg_pilot_events_signup_completed` is enabled.
  - `record_signup_completed_v1` is executable by `authenticated` and not by `anon`.
  - 0 accounts have more than one canonical row.
  - A direct `authenticated` insert of `signup_completed`, made in a rolled-back transaction, is refused with `P0001 signup_completed_refused`.
  - The reader reports `signup_completed_definition = accounts_v1`.
- Rollback: `supabase/rollbacks/20261208190000_signup_completed_once_per_account.down.sql`, SHA256 `0f76c2466868e9a88c980feccfa989db17a69d652f178eb1a614738f06a594ae` (guarded). Not run.

## 2026-12-09 — OI-194 subcontracting needs stored as supply (#4049)

- APPLIED TO PROD 2026-12-09 on the owner's order through Supabase MCP `apply_migration`: the DO block of `supabase/migrations/20261209120000_reclassify_subcontract_needs_v1.sql` (without the outer begin/commit), from #4049 head `b031a5b4a284ae65ac254c18db21f6ea705e82d7`.
- Production ledger: name `reclassify_subcontract_needs_v1`, version `20261209083254`. Never re-apply by repository filename; match on `name`. The file keeps its authored prefix (PLATFORM_DOCTRINE §16; `docs/audits/supabase-migration-version-drift-decision-v1.md` §4, §7).
- Change (data only): exactly 10 `customer_requests` rows of the traced shape moved from `kind = 'agency_offer'` / `payload.intent = 'partner'` to `company_request` / `hire_workers`, each keeping its originals in `payload.reclassified_from` (reason `OI-194`). Status and every value the organization entered are unchanged.
- Read-back: 10 of 10 rows `company_request`; the company-side `demand_list` shows all 10; the in-file before/after fingerprint proved user content unchanged.
- After the apply, a 0-row branch (notice, nothing changed) was added to the file and to its rollback so a fresh database replaying every migration passes (isolated CI). The 10-row path is unchanged, so the repository body now differs from the applied body only by that branch and comments; `migration-ledger-parity.mjs` content comparison will report this file as DIFFERS for that reason.
- Rollback: `supabase/rollbacks/20261209120000_reclassify_subcontract_needs_v1.down.sql` (reverses only rows marked `OI-194`; 0 marked rows → notice, nothing changed).

## 2026-12-21 — a team moves between projects in one transaction (#4149)

- APPLIED TO PROD on 2026-12-21 at 10:10:49 UTC by the Codex session through Supabase MCP `apply_migration`, after the merge of #4149 (squash `14d5e0f2`, head `606a255f8ccd3ec5c7fa7ae63b47d709dd20928a`) and its successful deploy (deploy-vps 50773142016). The owner approved this SQL separately, in the Codex chat, as reported by Codex.
- File: `supabase/migrations/20261220194912_team_assignment_move_between_projects.sql`, SHA256 `fbe033759b60ead134dd372d78532f906f73bab31aa42a2f01d8b775ebb75751`.
- Production ledger: name `team_assignment_move_between_projects`, version `20261221101049`. Never re-apply it by repository filename.
- Change: nullable column `team_assignments.move_request_id`, its partial unique index `team_assignments_move_request_v1`, and the SECURITY DEFINER function `move_team_assignment_v1(uuid, uuid, uuid, uuid[])`. No RLS policy, table grant or existing row changed.
- Read-back (Claude Code, read-only, 10:22 UTC): the column and the index exist; the function has `search_path=public` and is executable by `authenticated` only (no `anon`, no `public`).
- Synthetic production database check by Codex: PASS. Of two overlapping transactions one moved the team and the other was refused; a repeat returned the same assignment and did not revive it after it ended; a separately assigned person stayed in the source project; no active test assignment remained.
- NOT verified: the browser step 14b of the brigade-formation walk.
- Rollback: `supabase/rollbacks/20261220194912_team_assignment_move_between_projects.down.sql`, SHA256 `c8038afb09f1856af6e11230e12b2e149d8a079a6b99e6dae59c4eec7d3befc5`. Not run. It refuses while any row carries a `move_request_id`; one ended synthetic row from the check above does, so today the rollback would stop there.

## 2026-12-08 – 2026-12-15 — 8 applied migrations without a row here (reconciled 2026-12-21)

Read from `supabase_migrations.schema_migrations` on 2026-12-21 and matched by name. SHA256 is of the file on main at `14d5e0f2`; the applied bodies were not compared again. Never re-apply by repository filename.

| Name | Production ledger version | Repo file | SHA256 (first 16) | PR |
|---|---|---|---|---|
| `invitation_registered_in_time_v1` | 20261208144808 | `20261204130000_invitation_registered_in_time_v1.sql` | `5cbdc9fa395d5722` | #4003 |
| `billing_paid_terms_acceptances_v1` | 20261210052951 | `20261209080000_billing_paid_terms_acceptances_v1.sql` | `ec55c49e5b7d042e` | #4056 |
| `plans_business_premium_v1` | 20261210061304 | `20261209090000_plans_business_premium_v1.sql` | `25f680fa86fa3a97` | #4056 |
| `roster_history_claim_v1` | 20261210063725 | `20261209200000_roster_history_claim_v1.sql` | `3047cf2d4126e8b7` | #3311 |
| `company_offer_to_work_v1` | 20261210072519 | `20261209230000_company_offer_to_work_v1.sql` | `29d88e73eb438c2e` | #3651 |
| `agency_open_need_candidates_v1` | 20261210072647 | `20261209233000_agency_open_need_candidates_v1.sql` | `390e0232c6e1e66f` | #3651 |
| `billing_subject_customers_one_time_v1` | 20261215123502 | `20261209210000_billing_subject_customers_one_time_v1.sql` | `cf0f0c426f9265a9` | #4053 |
| `billing_payment_atomicity_v1` | 20261215123709 | `20261214120000_billing_payment_atomicity_v1.sql` | `223881b16acc8735` | #4053 |

Each has a rollback file of the same name in `supabase/rollbacks/`. None was run.

The three files on main that had no production ledger row at this reading were applied later the same day: see the next section.

## 2026-12-21 — removed managers, invitation revival, open-needs board v3 (#4017)

- APPLIED TO PROD on 2026-12-21, 21:24–21:27 UTC, by the Claude Code cloud session through Supabase MCP `apply_migration`, in this order. The owner approved exactly these three in chat on 2026-12-21: „Patvirtinu šių trijų migracijų vykdymą produkcijoje: 20261210090000, 20261209060000, 20261209150000."

| Name | Production ledger version | Repo file | SHA256 | Rollback SHA256 | PR |
|---|---|---|---|---|---|
| `end_org_membership_closes_governance_membership_v1` | 20261221212440 | `20261210090000_end_org_membership_closes_governance_membership_v1.sql` | `5e2b02dd29621bcceda2101400796f06b0f1b8decdcfe6e92778aa561297f23a` | `26699d5f5c3032a593a574f8e52a0809c933af555fe76a5b2cc6124c2aaec264` | #4017 |
| `invitation_revival_stable_identity_v1` | 20261221212620 | `20261209060000_invitation_revival_stable_identity_v1.sql` | `448383c2d1729ca80bbb8ce34004073100c4853cc1017c8f2d7974b227b276ca` | `ab46bea8938c5f7977addbd23652a5dc75ed9ed4e8a208565a919fd28818c3c5` | #4017 (from #4039) |
| `needs_board_type_synthetic_offer_guard_v1` | 20261221212648 | `20261209150000_needs_board_type_synthetic_offer_guard_v1.sql` | `d783a5a17784e3ec6ae75dbe31a96488182f3ee1eecddaad2722a8fd552129ec` | `40c4c8b494b2f11bee409c8023df92a8a56088b709aa379dba6a351ff9a3655d` | #4017 (from #4052) |

- Text sent: every statement and function body of the files. Section comments between statements and the outer `begin`/`commit` were left out, because the call is one transaction. Never re-apply by repository filename.
- Before: every md5 guard in the files matched the live functions and policies; the three replace different functions; `company_locations` does not exist in production, so that block of `20261210090000` did nothing.
- Read-back: `md5(prosrc)` of 15 replaced or new functions equals the file; the 16th, `can_access_match`, passed the migration's own check; execute rights as before, the new `membership_close_removed_access_v1` is internal, `list_open_needs_for_offer_v3` is for `authenticated` only; the four `lmc_*` read policies carry the ended-creator condition.
- Behaviour in production, with the existing QA organizations and accounts, inside one transaction that was rolled back (0 rows left, read afterwards): a granted manager who is removed loses `manages_organization` and the member list, the governance membership closes, a repeat answers `already_ended`; the last owner cannot leave (`last_owner`); an outsider gets `not_found` and 0 board rows; the v3 board returned the same 15 needs as v2 and named the kind of 13; a QA organization is refused on a real need (`demand_not_offerable`) and accepted on a QA need.
- NOT verified in production: a real historical Gmail registrant reviving a referral (needs that person's own sign-in; proved on the local database by `scripts/db-proof/invitation-revival-stable-identity-v1.sh`), and a browser walk of the three flows.
- Rollbacks: not run.

## 2026-12-22 — access checks keep their plan; withdrawn interest and "do not propose me" (#4158, #4065)

- APPLIED TO PROD on 2026-12-22, 08:08–08:24 UTC, by the Claude Code cloud session through Supabase MCP `apply_migration`, in this order, after both PRs were merged. The owner approved them by number in chat on 2026-12-22, in one list of six: „Patvirtinu šių migracijų vykdymą produkcijoje: 20261221120000, 20261210091000, 20261210110000, 20261221230000, 20261221231000, 20261210161629". The other three are in the next section.

| Name | Production ledger version | Repo file | SHA256 | Rollback SHA256 | PR |
|---|---|---|---|---|---|
| `access_check_plan_cache_v1` | 20261222080823 | `20261221120000_access_check_plan_cache_v1.sql` | `275b61887e9f92f48b17a56dc82b11e23326b34c8539826d5f92e711f5276004` | `92ae44e5b483cfde2496813390e48211cd9d20c528d21f6a11aebe09871e97da` | #4158 |
| `proposal_paths_refuse_withdrawn_interest_v1` | 20261222082238 | `20261210091000_proposal_paths_refuse_withdrawn_interest_v1.sql` | `4db3cccd553cb07995ca38686df5fcf11cf5c73752c03faae71ae679cca23b91` | `c60591558a96796bf5aaa700e941af235ee5e8b948b461f5c40091ca394b759b` | #4065 (from #3980) |
| `worker_forbids_agency_proposals_v1` | 20261222082407 | `20261210110000_worker_forbids_agency_proposals_v1.sql` | `12ca4993e7d31f3e60b8f839198765d615b87d27d2c968013edeb0f5efc26cf5` | `262eb0fdc9ab3b13edee8ba9884b81ef6a0527bf57b0973c1d8485937efce459` | #4065 |

- Text sent: every statement and function body of the files, with the outer `begin`/`commit` and the comments outside bodies left out. Never re-apply by repository filename.
- Before: the md5 of every function and policy named in the files' guards matched production; the new objects did not exist.
- Read-back: `access_check_plan_cache_v1`: `md5(prosrc)` of its 4 functions equals the file, owner and grants unchanged. `proposal_paths_refuse_withdrawn_interest_v1`: its closing guard compared 11 functions and the policy `demand_interest_signals_demand_owner_select` with the reviewed md5 values and passed. `worker_forbids_agency_proposals_v1`: `md5(prosrc)` of its 10 functions equals the file; the table `worker_agency_proposal_blocks` has row level security on and forced, no grant to `anon` or `authenticated`, and 0 rows; its three helper functions are not executable by any client role.
- NOT verified in production: the two flows walked in a browser.
- Rollbacks: not run. Never run the rollback of `20261209150000` while these two are applied.

## 2026-12-22 — live payments owner switch, plan paid by invoice, consent to the shown crew (#2441, #4064)

- APPLIED TO PROD on 2026-12-22 by the Claude Code cloud session through Supabase MCP `apply_migration`, after the merge of each PR: the first two at 09:21 UTC, the third at 09:50 UTC, while the deploy containing #4064 was being built. Owner approval: the same list of six in chat as in the previous section.

| Name | Production ledger version | Repo file | SHA256 | Rollback SHA256 | PR |
|---|---|---|---|---|---|
| `live_payments_owner_switch_v1` | 20261222092113 | `20261221230000_live_payments_owner_switch_v1.sql` | `430aede7606eaf0ce45090671bbba5c0bf9d97327411152db6b68ab621c37fa8` | `6d0c403906025d3d79cb268b5e1b7033b5592a3e2a84bda490c5970c138bd181` | #2441 |
| `organization_invoice_plan_v1` | 20261222092119 | `20261221231000_organization_invoice_plan_v1.sql` | `d66eae0aa4fad743c7a701537b4059332627fa54f79d179fe596ccd1563dd05e` | `267e7004a399aa256a9d03ad75219e494bf877b3cc4c63ca7c20cb90a5a1ce7b` | #2441 |
| `offer_shown_crew_consent_v2` | 20261222095013 | `20261210161629_offer_shown_crew_consent_v2.sql` | `fd54d3e7ba28c7abbaca396dd1028e9e869d48265c1e53fea174f98d3b8aff5f` | `a7bd43229b3ce277eea1c93e0580b8d3085bb10c36ce64a15dde5a928c2dbb82` | #4064 |

- Text sent: every statement and function body of the files, with the comments outside bodies left out. Never re-apply by repository filename.
- Before: the md5 of every function named in the files' guards matched production; the new objects did not exist.
- Read-back: `md5(prosrc)` of all 7 new or replaced functions equals the file. `live_payments_owner_switch_v1` is executable by the database owner only; `set_organization_invoice_plan_v1` by `service_role` only; the two offer functions v2 by `authenticated`, not `anon`. The two new nullable columns and the trigger exist.
- **`live_payments_enabled` was read after the apply: `false`.** Neither migration switches live payments on.
- NOT verified in production: the invoice plan given on `/dashboard/admin/billing`, and two companies confirming terms, walked in a browser.
- Rollbacks: not run.

## 2026-12-23 — pay per hour, day or month (#4188)

- APPLIED TO PROD on 2026-12-23, 03:41 UTC, by the Claude Code cloud session through Supabase MCP `apply_migration`, right before the merge of #4188. Owner approval in chat, 2026-12-23: „Patvirtinu migracijos 20261222160000 vykdymą".

| Name | Production ledger version | Repo file | SHA256 | Rollback SHA256 | PR |
|---|---|---|---|---|---|
| `worker_pay_rate_unit_v1` | 20261223034115 | `20261222160000_worker_pay_rate_unit_v1.sql` | `6ecee756ca25c91b0993f73126325e3de69f05f7445f3306082ec80d447d5493` | `14a58f78b574634c338fbc3e5d9ef0000b527e360d495fe32bc9f7cac3f2cbf7` | #4188 |

- Text sent: the file without the outer `begin`/`commit`; `set local lock_timeout` kept. The first try stopped on that lock timeout and changed nothing. Never re-apply by repository filename.
- Before and after: no stored figure was converted; compared by checksum.
- Read-back: the three functions and their grants equal the file.
- Stored figures without a unit keep their old meaning and are not guessed.
- Rollback: not run.

## 2026-12-23 — need draft per organization, team lead and project role (#4202)

- APPLIED TO PROD on 2026-12-23, 12:46 and 12:47 UTC, by the Claude Code cloud session through Supabase MCP `apply_migration`, in this order, after #4202 was merged as `ec7f665d` and that version was being served. Owner approval in chat, 2026-12-23: the three migrations by number for head `ed90bd4d` with the order to leave out the contact part, then „Patvirtinu #4202" for the separated head `cafd18bb` and its two migrations, and `owner-approve` on that head.

| Name | Production ledger version | Repo file | SHA256 | Rollback SHA256 | PR |
|---|---|---|---|---|---|
| `need_draft_per_organization_v1` | 20261223124633 | `20261222170000_need_draft_per_organization_v1.sql` | `03eaaf5d86e1de40b0c5604a43c913ab8e68f322870993d5b2d52d613b749912` | `55faf78dd06c78bed5d86ed88e0d40acf8e92e925aa7c04a2e5d90d7c681b64a` | #4202 (from #4194) |
| `team_roles_project_role_v1` | 20261223124712 | `20261223080000_team_roles_project_role_v1.sql` | `48be15342ddf15111ab377466a6efecc6958609d0be54e550f8a48f7f675324e` | `343831e94583ae154adf7969d4ad116bae8463df0d339ffd4c6dc6cb8688fb76` | #4202 |

- Text sent: every statement and function body of the files, with the outer `begin`/`commit` and the comments outside bodies left out. Never re-apply by repository filename.
- Before: the first file's own guard compared both functions and the replaced index with the reviewed revision and passed; the second file's objects did not exist.
- Read-back: all 5 functions and their grants equal the files; the old index is gone; the new indexes, checks and trigger exist.
- `external_profile_disclosure_v1` (`20261223090000`, #4203) is NOT applied: on hold until the lawyer's conditions are met. Its reader function does not exist in production.
- NOT verified in production: two drafts in two organizations, and the lead and project role, walked in a browser.
- Rollbacks: not run.

## 2026-12-24 — agency placement terms, partner agencies, spoken languages, work card save (#3353)

- APPLIED TO PROD on 2026-12-24, 07:26–07:36 UTC, by the Claude Code cloud session through Supabase MCP `apply_migration`, in this order, after #3353 was merged as `226bc173` and that version was being served. Owner approval in chat, 2026-12-23: „#3353, #4215 ir #4123 sujungimą bei diegimą nurodytomis versijomis ir keturių #3353 migracijų vykdymą produkcijoje tvirtinu", and `owner-approve` on the exact head.

| Name | Production ledger version | Repo file | SHA256 | Rollback SHA256 | PR |
|---|---|---|---|---|---|
| `agency_placement_terms_v1` | 20261224072651 | `20261210120000_agency_placement_terms_v1.sql` | `16c004601dac783e50249713de2e1cc8222c667bbd3f7cec25dcde965ee3f22a` | `68bd66020e9a0e26da6616a4ff3508777ea37d80ccac331e4c7e81dbcf403bc3` | #3353 |
| `agency_partnerships_commissions_v1` | 20261224073402 | `20261210121000_agency_partnerships_commissions_v1.sql` | `1ea2ca7ee433f3ebf1d6dfbea99e0a95cafb17d6d196406861d9d37765f3f605` | `fa2b384ae2f9a62ef2aa35d2c9233deffd0efbabdedac74923fcdeb2f70f63f2` | #3353 |
| `worker_spoken_languages_iso639_v1` | 20261224073455 | `20261223102200_worker_spoken_languages_iso639_v1.sql` | `c177426a88c0098b5a7d9509a42ffff5fa4f421159b9d680269c0f290b22c38c` | `fa578f85d75e7319d95ab546688514226e6644861e6b9732c1e0d85f721bdbd9` | #3353 (from #3904) |
| `save_worker_card_partial_stamp_v1` | 20261224073552 | `20261223102300_save_worker_card_partial_stamp_v1.sql` | `a38fa681b03554501874a9dd506c4ac015150234e75fc172f7ac49e9f0042321` | `0c4ebdef4a5dbf310d1bea4be1a05494968605ae11a03a216eba2f3851e6cdf9` | #3353 (from #3904) |

- Text sent: every statement and function body of the files, with the outer `begin`/`commit` and the comments outside bodies left out. Never re-apply by repository filename.
- Before: the files' own guards compared every replaced function with its reviewed revision and passed.
- Read-back: every function equals its file; row level security is enabled and forced on the five new tables, and `anon` reads none of them. No stored row was added or lost in the checked tables.
- **Order rule for next time:** the application of #3353 was served for eight hours before its SQL was applied and asked for objects that did not exist yet. Apply such SQL right after the deploy.
- Do not roll the application back past #3353 while the first two are applied.
- NOT verified in production: a placement term, a partner agency and a commission, walked in a browser.
- Rollbacks: not run.

## 2026-12-24 — goods purchases, organization services, request outcome, vacancy retention reads (#4220)

- APPLIED TO PROD on 2026-12-24, 19:51 UTC, by the Claude Code cloud session through Supabase MCP `apply_migration`, in this order, before #4220 was merged as `43404627`. Owner approval in chat, 2026-12-24: „Tvirtinu", in answer to a question that named both heads and the four migrations, and `owner-approve` on the exact head.

| Name | Production ledger version | Repo file | SHA256 | Rollback SHA256 | PR |
|---|---|---|---|---|---|
| `listing_purchases_v1` | 20261224195121 | `20261223173000_listing_purchases_v1.sql` | `cdf923827f0d3991b21ee84313e2135bc7aaa068219a69f9222d305f74572bf0` | `c9cfc0b64a8f156c928a841c3c1e726a50ff283c459f0e0701679e45f129c748` | #4220 |
| `service_offerings_organization_v1` | 20261224195141 | `20261224100000_service_offerings_organization_v1.sql` | `0090da491a2b8052f9ad9c73147c5b74f130c6bfd48faa35988d45feb7b6f0b6` | `cb85f0e8dac3f1e08dfba189138f15e10d4e91b4997912ee1b8567b8d3070196` | #4220 (from #4221) |
| `service_request_outcome_v1` | 20261224195150 | `20261224110000_service_request_outcome_v1.sql` | `23af444b3c2adc677ff6035744f8ab74769f2ac0b72aa71090e0385b1dfd7396` | `0fc1945a52dcd1cbd05323b66623806696297e58bbc02dab234c2b248287dd51` | #4220 (from #4222) |
| `vacancy_retention_protected_id_reads_v1` | 20261224195154 | `20261224120000_vacancy_retention_protected_id_reads_v1.sql` | `0b624263c4e3a64b53504e3d0c339cf6823886273e5d0cec6bd8f1af7589f027` | `8364762c75e7833557f75f174a5f572367d08d8726e87433c5f7e8b53f13128e` | #4220 |

- Text sent: the whole text between `begin` and `commit` of each file. Never re-apply by repository filename.
- Before: none of the objects existed.
- Read-back: all 6 functions and their grants equal the files; row level security is enabled and forced on the new table; `anon` reads nothing of it and nobody signed in writes it directly; the new columns, checks, trigger and erasure rows exist; the retention role reads the one column of each table and nothing more.
- Do not roll the application back past #4220 before the rollbacks, which refuse while a purchase, an organization service or an outcome is recorded.
- NOT verified in production: a purchase, an organization service and an outcome, walked in a browser; a retention dry run.
- Rollbacks: not run.

## 2026-12-25 — rental periods and leadership history (#4230, #4231)

Applied in production through Supabase MCP before each merge. The owner approved both SQL hashes in chat and the exact PR heads on GitHub. The production versions differ from the filenames. Do not apply twice.

| Name | Production ledger version | Repo file | SHA256 | Rollback SHA256 | PR |
|---|---|---|---|---|---|
| `listing_rentals_v1` | 20261225211111 | `20261225080000_listing_rentals_v1.sql` | `7c530287d1abe69a650d77d4f180e9901f9e82f5098508c9d4b4d012e0975789` | `918e70815c4f84a7428fbe4f1d05e698a8a4f25ccc69eaa6d089c205208bc119` | #4230 |
| `leadership_history_v1` | 20261225220056 | `20261225100000_leadership_history_v1.sql` | `79d98be2e9481663dd48a8ef44af87022849cf490ac331066944260c84ab1330` | `b544ca1164cddea17da6e45eac5fdf531e6d597d50922d859095d939d13c6cc7` | #4231 |

- Read-back: rental row security forced, no direct client write. Leadership index and grants checked; an ended role appears only in its subject's read and confers no management authority.
- Rollbacks not run. Production browser coverage and remaining gaps are in the function register, rows 6.25, 2.26 and 3.27.

## 2026-12-29 — designated project reader (#4242)

Applied once with owner approval. Production ledger version `20261229092047` corresponds to `20261227013634_responsible_project_read_v1.sql` (SHA-256 `38b28af89643e154cf7c6bfc47d4213e6416013280e8bd3a8f24cbbf3b7c3765`). Do not reapply under the repository timestamp.

The view uses invoker rights and a security barrier. Authenticated users have SELECT only. Anonymous access is denied. See FN-3.41 for the assignment and revocation check. The migration rollback `20261227013634_responsible_project_read_v1.down.sql` (SHA-256 `7035a8d5b9d5573de74f0939bf6e3fd67049c12884ff66b72cd967f13d794d0f`) was not applied.

## 2027-01-02 — outbound partner queue (#4283)

The owner separately approved `20261230010441_commercial_handoff_consent_priority_v1.sql`. Production recorded it once as `commercial_handoff_consent_priority_v1`, version `20270102090432`. The stored SQL matches the file at `de3d3e36` (SHA-256 `b662a0f7f131fa50236aa91b1d377d8b4e7d6ce29dbbd5dafaa30b3e1b5ad426`). Do not reapply it under the repository timestamp.

The read-back confirmed the expected function body, unchanged execution permissions and the expected queue order without duplicates. Delivery still requires consent. The rollback `20261230010441_commercial_handoff_consent_priority_v1.down.sql` (SHA-256 `8b5fbd0f041edcc0d8988c9bf88432eab89b6472514121d730c985971e622e7c`) was not applied. See FN-10.22 for the outstanding delivery check.
