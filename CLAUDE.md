# Agent Operating Contract — labourmarket.ai

> **Mandatory session continuity:** before starting or resuming work, follow
> [AGENTS.md — Mandatory continuity between agents](AGENTS.md#mandatory-continuity-between-agents).
> Open the [current Claude Code handoff](docs/program/COORDINATION_REGISTER.md#claude-code-handoff) for the deployed version, evidence and pending owner decisions.
> Recover the previous executor's work, continue the existing unfinished change,
> verify current PR/production state, and leave a usable continuation receipt.
> Do not assign work to or wait for an inactive agent. This is the same binding
> rule for Claude Code, Codex and every other executor.

> **One register (binding, owner 2026-11-29):** record every merged PR, every
> applied migration, every production walk result and every owner decision in
> the one central register: [`docs/program/COORDINATION_REGISTER.md`](docs/program/COORDINATION_REGISTER.md)
> for work, PRs and decisions, [`docs/program/FUNCTION_REGISTER.md`](docs/program/FUNCTION_REGISTER.md)
> for each function's status, and [`docs/APPLIED_LEDGER.md`](docs/APPLIED_LEDGER.md)
> for SQL. The same for Codex and Claude Code. No parallel registers. Details:
> [AGENTS.md — One register](AGENTS.md#one-register).

> ⚡ **FIRST COMMAND — run this before any architectural or product change:**
>
> ```bash
> node .github/scripts/product-truth.mjs
> ```
>
> It prints what LabourMarket.ai IS (one labour/work graph), the eleven
> reductions it must never be narrowed into, the eight distinctions that may
> never collapse, the honest status and evidence level of every capability,
> which canonical journeys are broken, and the open owner decisions. No network,
> no database, no credentials.
>
> **It measures all 28 target nodes.** INSTITUTIONS, SUPPLY, MATCHING and
> RECOGNITION/RPL became first-class nodes by owner decision **ARCH-1**
> (APPROVED 2026-09-14) and are realized entirely by pre-existing capabilities
> — ARCH-1 was semantic, and explicitly not authorization to build four
> duplicate modules, routes, databases or UI sections. See the canonical
> architecture §1.9 before touching any of them.
>
> This is enforced, not advised: `apps/web/lib/guards/capability-register.test.ts`,
> `apps/web/lib/guards/product-graph-journeys.test.ts` and the `Product truth`
> step in `quality.yml` fail on the same data. Full rationale: `AGENTS.md`
> § FIRST COMMAND.

> 🧭 **START HERE: [`docs/OWNER_TARGET_ARCHITECTURE_V1.md`](docs/OWNER_TARGET_ARCHITECTURE_V1.md)**
> — V1, 2026-09-14, **the ONE canonical architecture and the single source of
> truth.** Read it before any other architecture, product, vision or completion
> document. It carries the 28-node target graph, the six journeys, the eleven
> reductions, the eight separations, the six distribution surfaces, the
> precedence rule, the ACTIVE/SUPPORTING/SUPERSEDED document registry, and the
> open owner decisions.
>
> **Foundational principles P1–P11 and the document hierarchy** (owner decision
> 2026-12-05) are its §1.14: one person with one lifelong identity; roles as
> context and access attributes; one continuous history across organizations;
> isolation without loss of personal history; the journal as actual activity;
> the Living CV as all accumulated experience; open competences; nothing counted
> twice; declarations, organization confirmations and verified facts kept apart;
> no parallel systems; owner approval gates. Each row names its decision
> (incl. 0023, 0025, 0028, 0030) and its enforcing test. Decision 0034 (one
> screen per block) binds every interface change. Hierarchy: recorded owner
> decisions → §1.14 + the canonical architecture → `PLATFORM_DOCTRINE` →
> numbered decisions → supporting documents. Superseded provisions are
> annotated, never deleted.
>
> **Owner vision mandate (2026-12-10):** its §1.15 holds the owner's full text,
> 26 sections. Read it and place your task inside it. Never narrow a person to a
> worker, or the product to the current commercial stage.
>
> **Crystal growth (2026-12-10):** every change extends the existing structure and keeps what works: its §1.15.3.
>
> **TARGET is not STATUS.** Missing code never weakens the target architecture;
> existing code never silently redefines an owner decision. Current status is a
> separate section and a separate document.
>
> Two supporting documents, NEITHER of which is the architecture:
> [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — navigation, the §5 owner
> directions, the §6 extensibility contract, the §7 process (its own §2 graph
> is NARROWER than the canonical one — do not read it as the target); and
> [`docs/ARCHITECTURE_UNIVERSAL_LABOURMARKETAI.md`](docs/ARCHITECTURE_UNIVERSAL_LABOURMARKETAI.md)
> — one vertical only.
>
> Before ANY change, run the canonical file's §12 process. Two review
> questions, not one: **(A) did we break something that worked?** and
> **(B) did we make impossible something the architecture previously allowed?**
> A change can pass every test and still fail B — that is an architecture
> regression.
>
> The canonical architecture is the **minimum known possibility space, not its
> maximum boundary**. Preserve what exists, add what is now known, keep the
> extension points. A new direction EXTENDS the canonical file; it never spawns
> a competing architecture.

> ⚖️ **Owner execution principle — delivery over legacy constraints**
> ([`docs/DECISIONS/0016-delivery-over-legacy-constraints.md`](docs/DECISIONS/0016-delivery-over-legacy-constraints.md),
> 2026-09-13): never duplicate; always reuse or extend when that realizes the
> approved intent without degrading UX / architecture / security; add the
> smallest coherent structure (capability, component, view, route, …) when an
> owner-approved decision cannot be realized properly by what exists; never
> force a requirement into an unsuitable old page; if a constitution clause
> blocks approved intent, name the exact conflict and propose the smallest
> amendment (A-14, decision 0015) — never a silent workaround. Optimize for the
> shortest path to a real, production-usable end-to-end result.
>
> 📜 **Read [`docs/PLATFORM_DOCTRINE.md`](docs/PLATFORM_DOCTRINE.md) first** — canonical, permanent, binding platform doctrine. If a task spec contradicts it, the doctrine wins (flag the conflict in the PR).
>
> 🧭 Prieš planuojant ar įgyvendinant produkto funkcijas privaloma perskaityti
> [`docs/product/LABOURMARKET_AI_CANONICAL_PRODUCT_VISION.md`](docs/product/LABOURMARKET_AI_CANONICAL_PRODUCT_VISION.md).
>
> 🧲 Produkto riba ir vertės smagratis (boundary + flywheel) —
> [`docs/product/OPPORTUNITY_REALIZATION_LOCK_V1.md`](docs/product/OPPORTUNITY_REALIZATION_LOCK_V1.md)
> (axiom A-13). Joks feature/UX/copy sprendimas negali produkto suvesti į
> "tik job board / tik recruitment / tik CV / tik marketplace / tik ERP /
> tik žurnalas / tik chatbot" struktūrą.

## Finish the platform — no artificial blockers (binding, owner directive 2026-12-09)

Finish required functionality, check, merge and deploy under the approval rules in force;
production functionality, payments and revenue come first. Check earlier decisions, the
register and permissions before asking the owner; never re-raise a settled question or
invent an approval round; fix related gaps inside the current work; the coordinator
organizes all agents so none is idle. Full text:
[AGENTS.md](AGENTS.md#finish-the-platform--no-artificial-blockers-binding-owner-directive-2026-12-09).

## Finish existing work first

Apply [AGENTS.md](AGENTS.md#finish-existing-work-first) and the
[coordination limits and reservation procedure](docs/program/COORDINATION_REGISTER.md#12-claiming-and-project-wide-limits)
before starting or switching work. The limits are shared across agents and sessions.

## No second implementation (binding, owner P0 2026-11-23)

Before building any new function, page, route, component, navigation, store, API/RPC, SQL
function, table, agent tool or assistant, run the pre-build check in
[`docs/AGENT_CHANGE_RULES.md`](docs/AGENT_CHANGE_RULES.md) and fill the PR template's
"Reuse check". One owner per capability, one module, one change path. Reviewers block a PR
without it.

## Auto-commit policy

After completing any work session, agents MUST automatically commit and push 
when ALL of the following are true:

### Conditions to auto-commit

1. **Green checks:**
   - `pnpm -F web typecheck` exits 0
   - `pnpm -F web lint` exits 0
   - `pnpm -F web build` exits 0
   - (Markdown/docs-only changes: skip build, run lint if available)

2. **Non-destructive scope:**
   - No `DROP TABLE`, `DROP COLUMN`, destructive data migrations
   - No `DELETE FROM` outside narrow fixture/test scope
   - No removal/loosening of RLS policies (additive RLS is OK)
   - No force-push, no history rewrites
   - No changes to authentication core logic outside the explicit task scope

3. **No explicit hold from DI:**
   - Prompt does NOT contain "do not commit", "no commit", "manual review", 
     "leave uncommitted", or equivalent

If all three hold → commit + push automatically.
If any fails → complete work, report, request explicit DI approval before commit.

### Commit workflow

```bash
git add .
git commit -m "<type>(<scope>): <description>"
git push origin <current-branch>
```

### Conventional Commits format

- `feat(scope): ...` — new feature
- `fix(scope): ...` — bug fix
- `chore(scope): ...` — maintenance, deps, configs
- `docs(scope): ...` — documentation only
- `refactor(scope): ...` — code restructure, no behavior change
- `test(scope): ...` — tests
- `perf(scope): ...` — performance

First line ≤72 chars, present tense, no period. Body (optional) explains WHY.

## Migrations

- Migration files (`supabase/migrations/*.sql`) — **commit and push automatically**
- **Running migrations on production — conditional, not absolute.** The former
  "NEVER automatic" rule is superseded (owner decision; canonical policy detail
  lives in [`AGENTS.md` → Migrations → PROD APPLY AUTONOMY](AGENTS.md)). A
  production migration may be applied autonomously **only when ALL** hold:
  repository policy explicitly permits it (it does — see `AGENTS.md`); the
  migration has been reviewed; it is safe/reversible or has a verified recovery
  path; required tests/checks pass; the **correct production target is
  verified**; no destructive/irreversible data loss is involved; and no
  owner-only credential/approval is required.

  **Risky, destructive, ambiguous or irreversible migrations REQUIRE a human
  checkpoint.** Uncertainty is itself a stop signal — reclassification only
  moves in the cautious direction (RED → human review, never the reverse).

  Apply always via Supabase MCP `apply_migration` — **never**
  `pnpm supabase db push` or `prisma migrate deploy` against production (repo
  filenames don't match the ledger versions; a push would re-run applied
  migrations). RED-class migrations stay owner-channel only.
- **Naming (binding, see PLATFORM_DOCTRINE §16):** NEW migrations are named
  `YYYYMMDDHHMMSS_snake_case.sql` (14-digit UTC timestamp prefix). The legacy
  sequential `000N_*.sql` files (`0001`–`0036`) are already applied and
  **frozen** — never rename, renumber, or reformat them. The convention is
  forward-only; timestamp prefixes sort after the `000N` set so order is kept.
- **Reversibility (binding):** every DB-touching migration ships a rollback
  path. `DROP TABLE` / `DROP COLUMN` only after asserting the target has zero
  rows, and must still ship a reversible recreate.

## Merge model — the coordinator merges ordinary PRs; the owner approves critical changes (P11, owner decision 2026-12-09)

**Ordinary PRs.** The coordinator may merge an ordinary PR on its own only
when ALL of these hold:

1. the change fits the approved product concept;
2. all required checks pass;
3. the required independent review is done;
4. no unresolved conflicts or review comments remain;
5. it adds no duplicate functionality;
6. the foundational architecture principles and the security mechanisms are
   unchanged.

If any condition fails or cannot be shown, the coordinator does not merge.

**Critical changes need the owner's personal approval.** Critical changes to
the architecture, security, access rights, database migrations and the control
mechanisms themselves (protected paths, workflows, guards, CODEOWNERS, the WIP
gate) merge only after the owner approves that exact head.

**What owner approval is.** The gate accepts only the PR comment
`owner-approve <full head sha>` posted by the owner's account with
`performed_via_github_app` null. Nothing else counts: not a GitHub review, a
label, or a comment made through an App.

**Agent sessions currently act through the owner's own GitHub account**, so
GitHub cannot tell an agent's comment or merge from the owner's: this rule
binds the agent, not GitHub. Until identity separation (open item OI-172) is
done:

- an owner approval for a critical change must ALSO be given by the owner in
  chat, in the owner's own words, and the agent quotes that line in the PR
  handoff;
- an `owner-approve` comment is valid only when it corresponds to such a chat
  approval of that exact head;
- agents never post `owner-approve`, `owner-wip-*` or `WIP:` lines that grant
  slots on the owner's behalf.

After separation (agents act through their own App or machine-user identity,
without the owner's token), the owner's comment alone suffices. **Agents never
imitate owner approval**, never enable GitHub auto-merge
(`gh pr merge --auto`), never grant themselves a waiver and never use the owner's
account or identity to simulate an approval. The
`lm-wip-executor` App is meant for register writes only. Two CI checks gate
`main`: `quality` and `migration-safety`.

**Current-main compatibility (binding, owner order 2026-12-06).** This applies
to every merge. In the existing PR handoff, record live `main` commit `B`,
independently reviewed PR head `H`, and the tested integration commit or tree.
Each required integration job must pass on that exact checkout. Read the actual
checkout from the job log and prove the tested merge commit has ordered parents
`[B, H]`, or verify equivalent evidence of the exact integration tree. Verify
any base-dependent inputs that affect what the job checked. Green CI for an
older base, GitHub PR base metadata, mergeability and a clean local merge
preview are insufficient.

If evidence is missing or stale, refresh the integration on the existing PR
and rerun the required checks. Re-read live `main` and the PR head immediately
before squash merging. If either changed, revalidate the evidence and any
affected reviews and approvals. Pin the merge to `H` and verify the resulting
commit has parent `B` and the tested tree. While `main` checks fail, hold
unrelated merges and continue preparing independent work.

**RED class → hard human gate (no auto-merge).** Any of:
- a migration that trips `migration-safety` (unguarded `drop`, missing rollback,
  RLS-loosening — `using (true)` / `to anon` / grant to anon|public, or an
  auth-core change), **including** one marked `-- @human-gate-approved`;
- any change to auth-core logic, destructive data ops, new secrets, billing, or
  live outreach.

For RED: do **not** enable auto-merge. Open the PR as **draft**, add the
**`needs-human-gate`** label, and post the **exact migration SQL + RLS policy
diff** in the description for the owner's approval of that head
(`owner-approve <head sha>`, see above). Prod
migration APPLY for RED stays **manual via Supabase MCP `apply_migration` after
approval** — never `supabase db push` (the repo's filenames don't match the
ledger versions; a push would re-run applied migrations).

**The `-- @human-gate-approved` annotation** lets an intentional risky migration
*pass CI*, but it **moves the PR to the RED class** (draft + label + human
approval). It is an acknowledgement, not an auto-merge pass.

**Structural rules always hold** (NOT bypassable by the annotation): §16
filename convention; no reuse of an existing migration version (re-run hazard).

**Repository settings (owner, GitHub UI):** branch protection on `main` must
require both `quality` and `migration-safety` status checks. The *Allow
auto-merge* setting does not change this policy: agents do not use it.

## Deploy freeze emergency — the owner only, in person (binding — follows from owner P0 2026-11-24; owner to confirm)

`deploy-vps.yml` refuses every deploy while an issue labelled `deploy-freeze` is
open (a post-deploy check genuinely failed). Its `emergency=true` dispatch goes
through the freeze. The workflow can only check that the actor is the
repository owner's GitHub ACCOUNT — and every agent session acts through that
same account, so the check cannot tell an agent from the owner.

Therefore: **agents never dispatch `deploy-vps.yml` with `emergency=true`, and
never remove the `deploy-freeze` label or close a freeze issue to get a deploy
through.** Only the owner does, in person. An agent that needs a deploy during a
freeze reports the blocker and the fix PR to the owner and waits.

## Branch strategy

- `main` — production branch, deployed to the VPS by `.github/workflows/deploy-vps.yml` after Quality Gates passes on `main`
- Small fixes (≤3 files OR ≤200 LOC) also go through a PR, the `quality` and
  `migration-safety` checks and the **Merge model** above. Use the existing PR path for every change. Direct pushes to `main` remain forbidden.
- Larger features (>3 files OR new module): use feature branch
  - Claude Code: `feat/cc/<short-name>` or `fix/cc/<short-name>`
  - Antigravity: `feat/ag/...`, `fix/ag/...`
  - Codex: `codex/...`
  - Manual DI work: `feat/manual/...`
- Feature branches: follow the **Merge model** above. RED-class PRs open as
  **draft** with `needs-human-gate` for DI.

## Reading owner instructions (binding, decision 0022)

"Don't touch / mix / pause X while doing Y" is **task-local**: keep the current task
isolated and preserve X during it. It never means "freeze X permanently" or "leave X's
known defects unfixed". Only treat something as permanently prohibited, deferred or
owner-gated when the owner explicitly said so; when wording is ambiguous, choose the
narrower task-local reading. Known technical defects within existing authority are fixed
without waiting for the owner to repeat the instruction. See
`docs/DECISIONS/0022-task-local-instructions-are-not-permanent-restrictions.md`.

## One memory, one context (binding, decision 0024)

Long-term memory is the canonical tables under RLS — no second AI memory, vector store or
external notebook. Keep facts, events, confirmations, derived readings, AI output and short-term
chat apart; AI output never overwrites a confirmed fact. Every read/write is bound to the user,
the server-resolved workspace and the object; one organization's context never shows in another.
Confirmations are single-use. See `docs/DECISIONS/0024-memory-and-context-architecture.md`.

## Living CV infers, never narrows (binding, decision 0023)

Living CV is a model of a person's real work, learning and evidence — not a declared-skills list.
Keep direct AND indirect/potential capability discovery, growth and reskilling paths across every
sector; keep evidence states apart (recorded / declared / potential / confirmed / certified). Fix a
wrong label or a false certainty without disabling inference. See
`docs/DECISIONS/0023-living-cv-direct-indirect-potential-capabilities.md`.

## One person, one continuous professional history (binding, decision 0025)

A person's experience is one history, whoever recorded the work and under whichever role: journal
entries, organization-supplied history (day and period records) and the person's relationships to
organizations (employment, ownership, management, with the organization's earlier business periods).
Every surface reads `lib/journal/professional-experience.ts` — one total, every work hour once, no
invented days, provenance and confirmation state visible inside it, roles without hours, UNKNOWN never
zero. Never attribute an organization's records about other people to a leader. See
`docs/DECISIONS/0025-one-person-one-continuous-professional-history.md`.

## No interface noise (binding, decision 0032)

Never add primitive, redundant or patronising interface text. That includes „Paskyros nereikia" /
"No account needed" badges, instructions for obvious actions, repeated explanations, demonstration
captions and other noise. Aim for professional, minimal, Apple/macOS-level design: short, clear
function names, only information the user needs, and no new helper text without a real need. Keep
legal, consent, security and essential action-consequence texts. The rule applies to every agent,
every PR and every locale, and it never changes functionality. See
`docs/DECISIONS/0032-no-interface-noise.md`.

## Direct counterparty and responsibility chain (binding, decision 0033)

This applies to every party: employers, workers, agencies, contractors, subcontractors, suppliers,
service providers and other partners.
- A client works only with its direct partner.
- Each party sees only the data its own relationships and functions need.
- Each party answers to its direct client for its own obligations and for the partners it brings in.
- Other chain participants' identity and commercial terms are not disclosed, unless the law requires
  it.
- The whole chain is kept for internal audit, under access rights.

The rule applies to LabourMarket.ai, Agentai OS and related projects. It is not a mandate to build or
rework anything without a concrete need and the owner's permission. See
`docs/DECISIONS/0033-direct-counterparty-and-responsibility-chain.md`.

## Internal validity rule (binding, owner P0 2026-10-22, all projects)

An INTERNAL approval, owner decision, internal contract or temporary internal permission is valid
for **12 months** and renews automatically in 12-month terms, without the owner, unless the owner set
another term for that specific item. No 24 h / 72 h / 7-day / 30-day internal expiry otherwise.
Renewal is TIME only — never scope, rate, source or authority, and never past a revocation.
New code takes the term from the ONE central module
`apps/web/lib/authority/internal-authority-validity.mjs` (`rollingInternalExpiryIso`,
`INTERNAL_AUTHORITY_TERM_*`; plain ESM so the CI gate on Node 20 can import it, typed by its
`.d.mts`) — never a new hard-coded date or short TTL, never a second copy. First consumer: the
product gate's scoped owner waivers (`.github/scripts/owner-waivers.mjs`: `approvedAt` + rolling
term; only an owner-set `ownerSetExpiresAt` expires by date).
It NEVER re-dates: fact freshness (advert / vacancy recency, verification age, measured data),
external legal permits, certificates and credential validity, OAuth / API / session tokens and keys,
signed URLs, invitation / magic / password-reset links, one-shot security codes, confirmation tokens,
anti-replay windows, payment / billing items and value grants, or anything user-facing security.
When unsure whether something is internal authority or security / fact freshness: leave it.

## Public content is final content (binding, owner rule 2026-11-09)

Public LabourMarket.ai content is normal, professional, end-user content. Never mark it,
on any public page or in any language, as a draft, an example or awaiting further
approval: no `AI_DRAFT`, `PENDING_NATIVE_REVIEW`, `HUMAN_APPROVED`, "AI-generated",
"pending review", "awaiting approval" or equivalent labels — unless the owner explicitly
orders it. Keep factual accuracy, legal terms and information users need (sources,
disclaimers, the automatic-translation note on ads). Internal workflow fields that are
not rendered (e.g. the answer engine's `reviewStatus` index gate) and functional states
of a user's own objects stay. Guarded by `apps/web/lib/guards/public-content-status-labels.test.ts`.

## Policy overrides

DI's explicit prompt instruction always wins. If a prompt says "do not commit" 
or "leave uncommitted for review", that overrides the auto-commit default for 
that task.

## Replaces

This policy supersedes any prior "review-only / no merge / no deploy / no send" 
slice rules. Auto-commit is now the default; manual review is the exception.
The **Merge model** applies to all merges, including exact integration checks and the applicable owner gates.

## Universal Architecture Migration (May 2026)

> **Historical.** This May 2026 sequence is finished and superseded by
> [`docs/OWNER_TARGET_ARCHITECTURE_V1.md`](docs/OWNER_TARGET_ARCHITECTURE_V1.md),
> the one canonical architecture. The list below is a record, not the current
> plan. Its principles stay binding where the doctrine and the canonical
> architecture state them.

Sequence (May 2026):
1. **PR #9** — Docs-only architecture & handoff suite (this commit)
2. **PR #10** — Non-destructive universal schema migration
3. **PR #11** — Universal Work Journal UI + API
4. **PR #12** — Living CV Hub + entry-level manager confirmation
5. **PR #13** — Dashboard redesign (Industrial Intelligence aesthetic)

Strategic compass: `docs/handoffs/TASK-ARCH-LABOURMARKETAI-UNIVERSAL-DIRECTION.md`  
Architecture summary: `docs/ARCHITECTURE_UNIVERSAL_LABOURMARKETAI.md`

Non-negotiable principles for the sequence:
- No tiler hardcode
- New worker must start without company / project
- CV is the central living trust object
- No unlabeled fake data — placeholders allowed only when visually marked as `preview` / `concept` / `not live yet`; the word "demo" is banned from all product copy (doctrine §18, enforced by `lib/guards/product-copy-forbidden-terms.test.ts`); no fake verification; no fake AI (§7)

See the strategic doc for full rationale.
