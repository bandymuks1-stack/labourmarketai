# Agent Operating Contract — labourmarket.ai

> 📜 **Read [`docs/PLATFORM_DOCTRINE.md`](docs/PLATFORM_DOCTRINE.md) first** — canonical, permanent, binding platform doctrine. If a task spec contradicts it, the doctrine wins (flag the conflict in the PR).
>
> 🧭 **Binding decisions in one place:** [`docs/OWNER_TARGET_ARCHITECTURE_V1.md`](docs/OWNER_TARGET_ARCHITECTURE_V1.md) §1.14 — the person-centred foundational principles P1–P11 (owner decision 2026-12-05), each with its decision (0016, 0023, 0024, 0025, 0028, 0030, 0033) and its enforcing test — and §1.14.1, the document hierarchy: recorded owner decisions → §1.14 + the canonical architecture → `PLATFORM_DOCTRINE` → numbered decisions → supporting documents. Superseded provisions are annotated, never deleted. Interface changes also follow decisions 0032 and 0034 (one screen per block).

---

## Owner final directive: full operation (2026-12-08)

**Owner instruction, 2026-12-08 (night). Binding on Codex, Claude Code and every other agent. It reconciles earlier temporary restrictions; where an older document says otherwise, this section wins.**

- LabourMarket.ai must work fully: every payment path and paid plan (FREE 0 / START 95 / BUSINESS 495 / PREMIUM 995), registration, the work journal, Living CV and all earlier approved functions.
- "No new features" does not forbid finishing and activating functions that are already approved.
- Earlier temporary disables (public LIVE payments off, BUSINESS / PREMIUM not sellable, pilot-only billing, switched-off flags) are **unfinished work to complete**, not permanent product limits.
- Real public payments are activated once the required legal, technical and security checks are evidenced:
  - legal: terms, VAT / Stripe Tax, withdrawal and refund, invoices;
  - technical: a test-mode end-to-end run, webhooks, invoices;
  - security: the usual review.

  Missing legal documents are prepared, broken functions are fixed and missing tests are run, by agents, without asking again.
- Agents audit the platform for disabled, unfinished, blocked or partly working functions and remove the blockers themselves, within the approved architecture and the security rules.
- Agents do not re-ask questions the owner has answered and do not ask permission to finish approved functions. They contact the owner only for actions they objectively cannot do, or for mandatory personal approvals.
- **Still binding:**
  - the per-PR merge approval;
  - `owner-approve <sha>` for protection mechanisms;
  - a separate owner approval for each production SQL apply;
  - no guard bypass;
  - no personal data in public text;
  - existing individual pilot terms are not changed arbitrarily.
- Non-negotiable 3 below ("no billing changes without explicit owner approval") is satisfied for this activation work by this directive. A purchase or paid commitment made in the company's name still needs its own approval.

The goal is a fully working, commercially active, revenue-generating platform, not a permanent pilot.

---

## Owner directive: PRs and project management (2026-12-09)

**Owner instruction, 2026-12-09. Binding on the coordinator, Claude Code, Codex, ChatGPT and every other agent. Where an older rule in this file, `docs/program/COORDINATION_REGISTER.md` or any other instruction conflicts, this section wins. It does not relax any architecture principle or mandatory security mechanism.**

What is forbidden is low-quality and uncoordinated work, not a number of PRs. Create as many PRs as the project objectively needs to work fully, to finish and to improve.

1. **Understand before acting.** Before any work, understand the architecture, the existing functions, their dependencies and the owner-approved product concept.
2. **No duplicates.** Before creating a PR, check that the function does not already exist, is not being built by another agent, and is not planned in another PR. Check the registers, the #3265 lane, open PRs, branches and main.
3. **No parallel mechanisms.** Do not build duplicate functions, data structures, APIs or business logic. Extend the existing one.
4. **Every PR has a purpose.** Each PR states its goal, its completion criteria and how it integrates into the system. A PR made only to show work done is forbidden.
5. **Nothing hangs.** Do not leave started work hanging indefinitely. Manage dependencies, then finish, verify and integrate.
6. **Limits serve the work.** The admission gate (`.github/scripts/work-in-progress.mjs`) enforces the current limits of 20 open PRs and 10 active work items across all agents to prevent uncontrolled coding. They are not a fixed architecture principle. When they block rational work, an agent prepares a change to them. That change is a protection-mechanism change and goes through the usual `owner-approve <sha>` gate. Until it is merged, the enforced numbers still apply, and nobody bypasses the gate.
7. **Parallel work is allowed** when tasks are coordinated in the #3265 lane and do not overlap.
8. **Never close a needed PR only to meet a numeric limit.** Never move active work into the historical class to get around a limit.
9. **Improve the platform** where that serves function, reliability, user experience, commercial value or competitiveness.
10. **Judge every change in the context of the whole system,** not as an isolated coding task.

**Owner follow-up, 2026-12-09.** The owner approves **10 ACTIVE work items and 20 current (charged) open PRs** as the current working parameters. The numeric limits took effect with #3801. Its signed queue is still disabled. Until activation and verification, every open PR counts, including drafts, approval waits and Dependabot PRs. Only a verified queue can exclude the pinned historical backlog. The coordinator reassesses the limits against project needs, agent capacity and dependencies, and proposes changes through the mechanism gate.

- Every started work item is either finished or terminated for a stated reason, recorded in the register. Nothing is abandoned silently.
- Leaving old PRs out of the current-work limit does **not** release anyone from sorting them out. The coordinator triages the historical backlog: each PR is finished, merged into an existing PR, or closed with its branch, head and owner-approved scope recorded so no scope is lost.
- Agent autonomy never overrides the foundational architecture or the security mechanisms.
- Administrative mechanisms exist to help finish the product. When one becomes an obstacle, fix the mechanism through its gate instead of working around it.
- The coordinator runs the project as one system (architecture, dependencies, payments and revenue), not as a PR counter.

Agents are expected to think systemically, decide rationally and own the final result. The goal is a fully working, coherent, secure, competitive and revenue-generating LabourMarket.ai.

**Still binding, unchanged:**
- the per-PR merge approval and `owner-approve <sha>` for protection mechanisms;
- a separate owner approval for each production SQL apply;
- the RED migration gate;
- no guard bypass;
- no personal data in public text;
- one register (see below).

---

## Owner directive: user-provided facts are not errors (2026-12-09)

Binding for every agent, coordinator, session and model, across the whole
platform. LabourMarket.ai is a global platform for every country, profession and
lawful form of professional and commercial activity.

- Information a user provides is not an error because it is unusual.
- Historical data is not wrong because it does not fit the current system model.
- Statistical rarity is not evidence of a data error.
- Never correct, delete, reclassify or simplify a user's factual data on your own
  judgement: a country, a location, a profession, a date, an amount, a
  description or any other stated fact.
- When you find a technical defect, fix the system mechanism, not the facts the
  user stated. A technical field the system itself derived wrongly (for example a
  market-direction `kind` produced by a misleading tool description) may be
  corrected only through the reviewed change path, keeps the original value as
  history, and leaves the user's own content unchanged.
- In every report, keep three things apart: **confirmed facts** (read from the
  source), **assumptions** (your inference, labelled as such) and **technical
  mismatches** (what the system did wrong). Never present an assumption about a
  user's data as a finding, and never ask a user to "correct" a fact on the
  strength of an assumption.

Origin: on 2026-12-09 an agent called a user's stated project country "almost
certainly wrong" because it was rare. The project was real.

## Owner directive: people and organizations both buy (2026-12-09)

- Monetization covers organizations AND natural persons. A person may buy paid
  add-ons for themselves (examples only, not an approved feature list: more AI,
  more document storage, extended professional analytics, career tools, extended
  Living CV presentation, learning services).
- A person's purchases bind to their single continuous identity, never to the
  active role or an organization, and survive leaving an organization.
- One shared payment and entitlement mechanism for both kinds of buyer. Never
  build a separate, parallel payment system.
- B2B and B2C terms are separate: a person may buy as a consumer.
- Free base functionality stays free. Paid add-ons add value; no plan, add-on or
  organization limit may restrict a person's right to their own professional
  history, competences or Living CV.

---

## Mandatory continuity between agents

**Owner instruction, 2026-11-27. Binding on Codex, Claude Code and every other
agent, including a new or resumed session.**

Before starting work or changing a file:

1. Read the [current Claude Code handoff](docs/program/COORDINATION_REGISTER.md#claude-code-handoff) for the release, open PRs and private evidence paths, then read the function register and current PR
   bodies. Establish what the previous executor completed, where it stopped,
   which acceptance criteria remain and which approvals already apply. A new
   chat does not reset the task or invalidate an existing approval.
2. Verify the repository, branch and working-tree changes; inspect relevant
   open/merged PRs, their current heads/checks, and pending migrations or
   deployments. Reconcile them with the affected production build and existing
   production evidence. A historic handover is context, not current truth.
3. Continue the existing unfinished implementation before creating another
   branch or solution for the same problem. Preserve useful uncommitted work,
   history and proven functionality; do not overwrite another active claim.
   Repeat successful checks only for a concrete change, regression or missing
   acceptance criterion. Do not restart a full audit to regain context.
4. Confirm that a named executor is actually active before assigning work or
   waiting for it. A tool, model name, old assignment or local process alone is
   not evidence of an active executor. When no other executor is active, carry
   out the authorized work yourself under the existing claim/takeover rules;
   do not leave tasks assigned to an inactive agent or require the owner to
   relay routine progress. A genuine gate blocks its dependent action only:
   continue independent authorized work while CI or an approval is pending.

Before ending or handing over work, and before a context transition when possible,
record a continuation receipt in the **existing PR and/or coordination entry**:

- objective, repository/branch, current SHA and relevant PRs;
- what changed, what is committed/pushed, and any remaining local changes with
  their paths; never call an uncommitted change shared or available elsewhere;
- validation and actual production state, with existing run/build references;
  distinguish implemented, reviewed, merged, deployed and production-verified;
- remaining acceptance criteria, the next concrete action, and each real
  blocker with the exact required decision/input and its governing rule;
- already granted approvals and their scope, so the next executor neither
  asks again nor extends them to a different migration or action.

The next executor must be able to continue from that receipt without rebuilding
the prior analysis. A chat transcript alone is not a shared handover. Use the
existing private evidence location for sensitive details and only permitted
identifiers/statuses in public GitHub records. **Do not create another register,
audit, orchestration process or handoff system.** This rule extends the existing
`docs/CHATGPT_CLAUDE_EXECUTION_PROTOCOL.md` and coordination protocol; it does
not replace their safety, ownership, review or production gates.

### Finish existing work first

Resume an existing PR before starting a duplicate of it. Check the registers, remote and local branches, worktrees, open PRs and merged implementations before creating a branch. Use one register item, one implementation direction and one executor. Keep fixes on their existing PR. Waiting work releases its active slot.

The admission gate allows **20 open PRs** including drafts and approval waits, and **10 active work items** across all sessions (owner order 2026-12-05, raised 2026-12-09 with #3801). Until the lm-wip-executor queue is verified, every open PR counts, Dependabot's included; afterwards the limit counts the charged queue. Per the owner directive of 2026-12-09 above, these numbers are a tool against uncontrolled coding, not a cap on needed work. When they block rational work, propose a change through the protection-mechanism gate. Never close a needed PR or bypass the gate to meet them.

**An open PR is its own reservation (owner order 2026-12-22).** A PR from a
branch of this repository with exactly one known `Work item:` line needs no
register write when no other open PR and no live claim holds its item or
branch and a place is free. Places go in the order they were taken, so a
later event on another PR never takes the place of an admitted one; two PRs
naming one item are both refused. Such a PR uses an active place while it is a
draft; ready for review, it uses only its open place. A claim whose PR is
merged or closed holds nothing. A claim without a PR keeps its item until a
dispatcher finishes it.

**Parking (owner order 2026-12-09).** To park work, set its WIP claim to
WAITING and convert its PR to draft. A parked PR stays open and does not use
one of the 20 open PR slots; at most 30 PRs may be parked, and above that no
new work is admitted until parked work is finished or closed. A parked PR
takes no commits: its check stays refused until it is marked ready for review,
which takes a free open place, or its claim is activated. A WAITING claim on a ready PR, an ACTIVE
claim on a draft, or an unclaimed draft still counts in the 20. Never close
PRs to free slots (`.github/scripts/work-in-progress.mjs`).

Follow the reservation and branch preflight in
[Coordination §1.2](docs/program/COORDINATION_REGISTER.md#12-claiming-and-project-wide-limits).
Only a separately authorized critical production or security incident may
exceed the limits. Every previous owner merge and migration gate applies.

## Finish the platform — no artificial blockers (binding, owner directive 2026-12-09)

The owner needs a fully working platform, working payments and real revenue — not more
administration, reports or repeated questions (goal 2026-12-08: real payments and commercial
user journeys are the priority). Every agent and every session:

1. **Finish, do not administer.** Complete the required functionality, run the required
   checks, merge and deploy to production under the approval rules in force
   (Merge model below). Production-working functionality, payments and revenue come first.
2. **Check before asking.** Before turning to the owner, check earlier owner decisions, the
   [coordination register](docs/program/COORDINATION_REGISTER.md), `docs/DECISIONS/`,
   project communication and the permissions already held. A question the owner has already
   answered is never asked again.
3. **No artificial blockers.** Never re-raise a settled question, never demand an owner
   decision for something already approved, and never invent an extra approval round where
   the owner's principle decision exists. Example: the NAV source permission is obtained
   (2026-12-09) — keep the NAV source, ask nothing more about it.
4. **Fix related gaps yourself.** Functionality, security and data-consistency gaps found
   inside the current work are fixed within that work, without asking.
5. **Merging never loses approved functionality.** Duplicated code, tables, APIs and
   processes may be removed; owner-approved user functionality may not.
6. **The coordinator organizes all agents and removes blockers.** No agent stays idle while
   unfinished work exists. The open-PR and active-work limits are in
   [Finish existing work first](#finish-existing-work-first).
7. **What still goes to the owner** is only what the binding rules reserve to the owner in
   person: a critical change's exact-head approval and any other approval a guard requires
   (Merge model), a RED production migration apply, a live payment, legal sign-off, accounts,
   the deploy-freeze emergency. Ask for these once, together, as one consolidated list of
   exact heads with links and instructions — not item by item.

## One register

**Owner instruction, 2026-11-29. Binding on Codex, Claude Code and every other
agent.** Every result is recorded in the one central register, in the same PR
as the work, or in the next docs PR when the result comes later:

| What | Where |
|---|---|
| a merged PR, its work and its open follow-ups | [`docs/program/COORDINATION_REGISTER.md`](docs/program/COORDINATION_REGISTER.md) |
| an owner decision (linked to its `docs/DECISIONS/` file when it has one) | [`docs/program/COORDINATION_REGISTER.md`](docs/program/COORDINATION_REGISTER.md) |
| a function's status, including each production walk result (run, build, outcome) | [`docs/program/FUNCTION_REGISTER.md`](docs/program/FUNCTION_REGISTER.md) |
| an applied migration | [`docs/APPLIED_LEDGER.md`](docs/APPLIED_LEDGER.md) |

A result that exists only in a PR body, a chat, a private note or another file
is not recorded. Codex and Claude Code use the same three files; no agent keeps
a parallel register. Sensitive detail stays in the private evidence location,
with only a pointer in the register.

---

## Naming — labourmarket.ai only

Owner ruling 2026-08-23: **"LABMA" is not a name, alias, predecessor,
architecture name or shorthand for labourmarket.ai.** The two are unrelated
projects and must not be associated. Use labourmarket.ai's own terminology
everywhere — titles, architecture names, capability names, copy, commands.

Identity, in the owner's words: labourmarket.ai is a **European labour-market
platform** connecting people, employers, real work, capabilities, skills,
evidence, market demand, opportunities, projects/objects/tasks, and ongoing
employer operations. **Recruitment is a core pillar** — never describe the
product as anti-recruitment — and it is at the same time broader than a
conventional job board. Employer value includes daily operational value that
holds even when hirings are zero. Construction may be an important early
market without defining the product's scope.

The three binding doctrine headers were corrected under this ruling. Historical
audit and decision documents still contain the old name; they are point-in-time
records and were deliberately left intact rather than rewritten.

---

## FIRST COMMAND — the agent bootstrap (binding, 2026-09-07)

Before any architectural or product change, run:

```bash
node .github/scripts/product-truth.mjs
```

No network, no database, no credentials. It prints, from the same files CI
enforces:

- **what LabourMarket.ai is** — one living labour/work graph, 28 nodes;
- **what it must never be narrowed into** — eleven reductions, each with the
  specific change that would cause it. A job board, a recruitment site, a CV
  builder and an AI chatbot are each ONE EDGE of the graph. A task may work on
  one edge; it may never redefine the product as that edge;
- **the eight distinctions that may never collapse** — each has already
  collapsed once and cost a real user a wrong answer;
- **the honest status of every capability** — seven values, plus the evidence
  ladder, with the strongest level actually reached;
- **the canonical journeys and which links are broken** — the real backlog;
- **the open owner decisions** — none of which an agent may resolve.

This is not advice. The same data is enforced by
`apps/web/lib/guards/capability-register.test.ts`,
`apps/web/lib/guards/product-graph-journeys.test.ts` and the `Product truth`
step in `quality.yml`. If you add a capability, add its row. If you wire one up,
raise its status. If you find a claim in the register that is false, fix the
register in the same PR — a wrong register is worse than none, and saying so is
never a failure.

**Why this exists.** On 2026-09-07 a full reconciliation found capabilities that
were built, tested, merged and unreachable by any human; sixteen migrations
documented as unapplied that were applied; and a code comment claiming zero AI
runs while production held 47. None of it was a crash and none of it failed CI.
The register, the graph and the journey contracts are the machine-checked answer
to the question this repository could not previously answer: **what does this
product actually do today?**

---

## Capability pre-flight — before changing ANY product capability

**This repository is PUBLIC.** Detailed capability truth — the functionality
registry, production evidence, capability graph, strategy and security analysis
— is deliberately NOT kept here. It lives in the owner's private Agentai OS
Internal Brain, namespaced per project. Ask the owner for access; do not
reconstruct it from guesses, and do not copy it back into this repo.

**Owner-approved exception (2026-10-28):** the per-function STATUS register
[`docs/program/FUNCTION_REGISTER.md`](docs/program/FUNCTION_REGISTER.md) lives
in this repository so every session and agent reads the same status. It holds
only function, status, date, PR / commit / run id, whether it runs in
production, and a one-line remaining issue. Production volumes, money amounts,
infrastructure measurements, personal or partner names and any security or
permission detail stay in the private Internal Brain; a security row says only
that an item is open.

**Living CV (binding, decision 0023):** any change to classifiers, skill
taxonomy, evidence, CV display, review or matching must keep direct AND
indirect/potential capability discovery and keep evidence states apart —
fix a wrong label or a false certainty without disabling inference
(`docs/DECISIONS/0023-living-cv-direct-indirect-potential-capabilities.md`,
pinned by `apps/web/lib/guards/living-cv-potential-inference.test.ts`).

Before you modify or create a material product capability:

1. identify the affected capability (`FUNCTION_ID`) in the private registry;
2. consult that registry — it records canonical data sources and known breakage;
3. determine the **canonical truth source** for every fact you touch;
4. trace upstream dependencies;
5. trace downstream dependencies;
6. identify existing production evidence (rows, not intentions);
7. identify the privacy/security boundary;
8. identify the regression guards that already protect it;
9. classify the change: `CONNECT` · `FIX` · `EXTEND` · `REPLACE` · `NEW`;
10. **search for an existing implementation before creating a new one.**

    The concrete, reviewable form of this step (register lookup, similar
    implementations, open PRs, decisions, extend-vs-new proof, one owner per
    capability) is [`docs/AGENT_CHANGE_RULES.md`](docs/AGENT_CHANGE_RULES.md);
    the PR template's "Reuse check" section records it.

Hard rules:

- `NEW` is permitted **only** after proving no equivalent capability exists.
  This repository already contains far more capability than is exercised —
  a parallel implementation is the most expensive mistake available here.
- `REPLACE` requires explicit justification plus a rollback/migration strategy.
- Functionality proven in production is never casually rewritten.
- Prefer `CONNECT` and `FIX` over building something new.

If the private registry is unavailable to you, say so and proceed with extra
care — do not treat an old audit document in this repo as current truth. Those
are point-in-time snapshots, and several are months stale.

### Production data is not development material

Never silently: rewrite Work Journal history · delete evidence · reinterpret
approved hours · change employer/worker attribution · repair historical records
by inference · manufacture approvals, hires or payments · change consent · change
discoverability.

Where historical recovery is genuinely required:
**preserve the original → create an attributable superseding action → preserve
provenance.** The Work Journal and its evidence are permanent professional and
project history, not a scratch table.

### Public communication sells outcomes, not mechanisms

Outcomes may be described publicly ("each completed job can strengthen your
professional profile"). The mechanics behind matching, ranking, scoring,
verification, provenance calculation, trust, market-signal generation, AI
orchestration and commercial prioritization are not public material — in copy,
in docs, or in this repository.

### Public claims registry — public copy is a contract (binding, 2026-10-23)

What the public pages promise is served as data at `GET /api/public/claims/v1`
(contract `lm-public-claims/v1`; Agentai OS re-verifies every claim it cites in
outreach against the live page). The claims live in
`apps/web/lib/public-claims/registry.ts` as **message keys, not sentences**, so
a reworded key updates the claim automatically.

- **Changing, moving or removing a message key that a public claim uses — or
  removing the element that renders it from its page — requires updating
  `lib/public-claims/registry.ts` in the same PR.** When the page stops saying
  a claim, or it stops being true, mark it `RETIRED` (never delete it — the
  consumer must be told to stop citing it).
- Every LIVE claim names the capability (`lib/product-gate/capability-register.ts`)
  that makes it true; a claim never rests on an unbuilt or withdrawn capability.
- `apps/web/lib/guards/public-claims-registry.test.ts` enforces it: keys exist
  in every listed locale, each key is rendered by its page's component tree,
  capability ids are real and usable, ids are unique and append-only, RETIRED
  claims carry no pages. Never change the contract's field names.

---

## Universal Engineering Graph Protocol v1

This repository follows the **Universal Engineering Graph Protocol v1**.
Portfolio reference copy: `C:\Users\Mano\Documents\AI_ENGINEERING_PROTOCOL.md`
(kept local by owner decision). **The version-controlled source of truth for
this product is this file plus `CLAUDE.md` and `docs/PLATFORM_DOCTRINE.md`** —
they stay authoritative wherever they are more specific. The protocol sets a
floor; it never loosens a labourmarket.ai rule.

The purpose is not "an agent completed a task". The purpose is **"the system is
demonstrably better, safely, with evidence."**

### Execution graph

```
MISSION → VERIFY REPO → UNDERSTAND → RESEARCH → ARCHITECT → BUILD → INTEGRATE
→ REVIEW → TEST → EVIDENCE GATE → BUSINESS VALUE GATE
→ HUMAN CHECKPOINT ONLY WHEN REQUIRED
→ SHIP → PRODUCTION VERIFY → BUSINESS MEMORY
```

### Repository identity gate — before ANY write

Git is the source of truth. **Never trust** the terminal title, the previous
shell cwd, the directory name alone, previous agent output, conversation
assumptions, or a similarly named repository. This project has dozens of sibling
worktrees and near-identical directory names (`labourmarketai-*`, `lm-*`,
`lmai-*`), so a directory name is **not** identity.

```bash
pwd
git rev-parse --show-toplevel        # must equal pwd
git remote -v                        # must be bandymuks1-stack/labourmarketai
git branch --show-current
git status --short
git rev-parse HEAD
gh repo view                         # when GitHub CLI is available
gh pr status
```

Before branching, verify the base: `git fetch origin` then
`git rev-list --left-right --count HEAD...origin/main` — a local `main` may be
far behind `origin/main`.

For PR work also run:

```bash
gh pr view <PR_NUMBER> --json url,headRefName,headRefOid,baseRefName,state
```

and verify **PR repository == git remote repository**, and — when exact identity
is claimed — **local `HEAD` == the PR's `headRefOid`**. Never claim exact
PR/repository identity without this evidence.

If identity does not match → **STOP** for this repository.

**An existing worktree may be reused (owner decision 2026-11-24).** A clean
existing worktree or clone whose `git remote` names `bandymuks1-stack/labourmarketai`
and whose checked-out branch is the PR's head branch may be used for that PR,
even when its directory differs from the default path for new worktrees. The
directory name or location is never a reason to stop, and never a reason to
create another copy. Stop only for a real risk: a remote that does not match,
uncommitted changes whose content is not yours, or a branch that is not the PR's.

### Project knowledge graph (Graphify) — query before you read

The owner approved Graphify (Apache-2.0, `graphifyy`, pinned **0.9.118**) on
2026-11-24 as a local development aid, so that every agent works from the same
checkable map of the code. It runs locally, uses no paid cloud, and changes no
product or production setting.

```bash
python3 -m venv .graphify-venv && .graphify-venv/bin/pip install "graphifyy[sql,mcp]==0.9.118"
.graphify-venv/bin/graphify update .                  # AST only, no LLM; 1–3 min on this repo
.graphify-venv/bin/graphify explain "professional-experience.ts"   # a module and its importers, with file:line
.graphify-venv/bin/graphify path "A" "B" --undirected # how two things connect
.graphify-venv/bin/graphify query "<question>"        # keyword BFS: broad, check the hits
```

Rules:
- **Facts versus inferences.** An edge tagged `EXTRACTED` was read from the
  source at the cited file:line, and counts as a fact *about that checkout*. An
  edge tagged `INFERRED`, a community label or a `query` answer is an inference:
  confirm it in the code before you rely on it.
- **The graph describes one commit, not production.** It is built from the
  checkout you ran it on. Rebuild after `git pull`, because a graph older than
  your `HEAD` is stale and is never the current state. Production state (what is
  deployed, applied or walked) comes only from `/api/health`, the migration
  ledger and production walks.
- **Known gap.** Supabase table names used as strings (`.from("table")`) are
  not edges, so the graph does not link app code to database tables. Use
  `git grep` for those.
- **Not memory.** `graphify-out/` (gitignored) is a per-checkout cache.
  Decisions and history stay in `docs/DECISIONS/`, `docs/program/FUNCTION_REGISTER.md`,
  `docs/program/COORDINATION_REGISTER.md` and git (decision 0024: no second
  memory). `graphify save-result` and `reflect` output is not a record.
- **No hooks in the repository.** Do not commit `graphify install` /
  `hook install` output or a PreToolUse guard: agents without Graphify would be
  blocked. Install it per user or per session only.

### Repository mission

Build an AI-native European labour/work platform connecting workers, employers,
organizations, opportunities, services, workflows, labour-market intelligence
and AI assistance.

Direction: EU-wide · chat-first · Personal / Organization contexts (later
Project / Object contexts) · real worker and employer journeys · real labour/job
supply · calendar & work scheduling · **evidence-based reputation** ·
Workforce & Organization Simulation · multilingual · GDPR/privacy aware ·
SEO + AI-search visibility · market & competitor intelligence.

- **Reputation: NO star-rating reputation.**
- **Public functionality: visible functionality must actually work.**

### Value gate

**Real worker/employer journeys become measurably more useful.**

Volume is not value. "Job importer executed" is not the outcome — *real current
jobs are visible, correctly attributed, searchable and usable* is. Classify
every outcome as `VALUE_PRODUCED` · `TECHNICALLY_VERIFIED_VALUE_PENDING` ·
`DISCOVERY_ONLY` · `NO_VALUE` · `BLOCKED`.

### Evidence gate and truthful status

`NOT STARTED` · `DISCOVERED` · `DESIGNED` · `IMPLEMENTED` · `TESTED` ·
`DEPLOYED` · `PRODUCTION VERIFIED` · `BUSINESS VERIFIED`

**"Implemented" ≠ "working". "Tests pass" ≠ "business value produced".** Never
call IMPLEMENTED work DONE before the required verification happened. Always
distinguish `FACT` / `ASSUMPTION` / `DECISION` / `HYPOTHESIS` / `EVIDENCE` /
`ARTIFACT` / `OPEN QUESTION` / `RISK` — never silently convert an assumption
into a fact.

### Non-negotiables

1. Verify repository identity before any write.
2. Never expose secrets or private customer data — not in code, logs, error
   messages, commits or reports. Report env vars as
   `NAME | PRESENT/ABSENT | SCOPE`, never the value.
3. Never make purchases, paid API commitments, subscription or billing changes
   without explicit owner approval.
4. Never fabricate production results, jobs, payments, metrics, tests,
   screenshots or database records.
5. Never claim "done" without evidence (command + output, query result, real
   screenshot, CI/PR link, production response).
6. Production-impacting changes require **production verification** after
   landing — build ≠ deployment, deployment ≠ verified behavior.
7. Existing working functionality must not regress; reuse existing architecture
   before creating a parallel system.
8. Human checkpoints are scarce and meaningful — only genuine human-only actions
   (passwords, MFA, CAPTCHA, payment/purchase/subscription, legal acceptance,
   irreversible production actions, major owner product decisions, ambiguous
   repository identity, plus every owner gate defined below). Block that one
   action; finish everything else; request ONE precise action.
9. Never blindly rewrite existing agent instructions — merge.
10. When the working tree holds unrelated dirty or untracked files, staging must
    be **path-scoped** — the `git add .` in the Commit workflow below assumes a
    tree that contains only your slice.

---

## No interface noise (binding, decision 0032, owner rule 2026-11-15)

No primitive, redundant, self-evident or patronising text in the user interface, in any locale. That
includes „Paskyros nereikia" / "No account needed", instructions for obvious actions, repeated
explanations, demonstration captions and other informational noise. The bar is professional,
minimal, Apple/macOS-level design: short clear function names, only what the user needs, no new
helper text without a real need. Legal, consent, security and essential action-consequence texts
stay. Reviews apply this as a criterion (`.claude/skills/code-review/SKILL.md`). Full text:
`docs/DECISIONS/0032-no-interface-noise.md`.

## Platform navigation (binding)

Use the [role-aware navigation contract](docs/launch/role-aware-navigation-contract-v1.md)
for new functions, moved entry points, route changes and shell changes. Keep a
visible primary action for the current role and workspace. A user must be able
to find an eligible function through its category using the existing public or
signed-in navigation. A direct URL, search result or AI suggestion is insufficient
evidence of discovery. Keep server-side authorization and canonical routes intact.

Render a selected category and a selected function as separate, addressable
views. The prior page must leave the screen and the keyboard reading order.
Check the entry, function action and return path on both mobile and desktop.

Every actionable banner, warning, notification and count must open its named
record, filtered set or action in one activation. Preserve the workspace and
record on reload. Verify the destination with another record present and with
access absent or revoked. Give a clear reason and a lawful next step without
disclosing restricted details. Opening a notice must never submit a decision.

Before reporting completion, verify the affected paths by real interactions on
the isolated stack using the [navigation design rules](DESIGN.md#navigation).
Record click depth, the exact localized destination and any unverified matrix
cells. The existing `core-journeys` and `e2e-smoke` results cover their configured
specs. A Playwright listing or static guard alone does not prove browser behavior.

## Direct counterparty and responsibility chain (binding, decision 0033, owner rule 2026-11-19)

This applies to every party: employers, workers, agencies, contractors, subcontractors, suppliers,
service providers and other partners.
- A client works only with its direct partner.
- Each party sees only the data its own relationships and functions need.
- Each party answers to its direct client for its own obligations and for the partners it brings in.
- Other chain participants' identity and commercial terms are not disclosed, unless the law requires
  it.
- The whole chain is kept for internal audit, under access rights.

The rule applies to LabourMarket.ai, Agentai OS and related projects. It is not a mandate to build or
rework anything without a concrete need and the owner's permission. Full text:
`docs/DECISIONS/0033-direct-counterparty-and-responsibility-chain.md`.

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
- **PROD APPLY AUTONOMY (conditional — DI decision 2026-06-12).** The old hard
  blocker ("running migrations on production is NEVER automatic") is replaced.
  This is the canonical policy for this repository; `CLAUDE.md` → Migrations
  points here and must not restate an absolute prohibition.
  The executing agent MAY apply a **merged** migration to prod via Supabase MCP
  `apply_migration` when **ALL** hold:
  - (a) classified **GREEN** by the upgraded `migration-safety` patterns
    (= reviewed, non-destructive, no irreversible data loss);
  - (b) strictly **additive/widening** — existing rows and behavior stay valid;
  - (c) a tested rollback script exists at
    `supabase/rollbacks/<same_name>.down.sql` in the same PR;
  - (d) the **correct production target is verified** before applying, and
    immediately after apply, **verify the change on prod via an MCP read
    query and record the verification output in the task log**;
  - (e) reported in the session summary as
    `APPLIED TO PROD: <name> (rollback: <file>)`;
  - (f) no owner-only credential or approval is required to perform it.

  If **ANY** condition fails or is uncertain → **stop and hand off to the owner
  review channel. Uncertainty itself is a RED signal; reclassification only
  goes in the cautious direction (RED → human review, never the reverse).**
  Always Supabase MCP `apply_migration` — **never** `supabase db push` /
  `prisma migrate deploy` (repo filenames don't match the ledger; a push
  re-runs applied migrations).

  **RED remains absolute:** needs-human-gate, owner-channel apply only — no
  self-apply, regardless of the above.
- **Naming (binding, see PLATFORM_DOCTRINE §16):** NEW migrations are named
  `YYYYMMDDHHMMSS_snake_case.sql` (14-digit UTC timestamp prefix). The legacy
  sequential `000N_*.sql` files (`0001`–`0036`) are already applied and
  **frozen** — never rename, renumber, or reformat them. The convention is
  forward-only; timestamp prefixes sort after the `000N` set so order is kept.
- **Reversibility (binding):** every DB-touching migration ships a paired
  `supabase/rollbacks/<name>.down.sql` in the same PR (CI fails otherwise via
  `migration-safety` `missing-rollback-file`). `DROP TABLE` / `DROP COLUMN`
  only after asserting the target has zero rows, and must still ship a
  reversible recreate.

## Seller of record and VAT (binding, owner decision 2026-12-09 — do not ask again)

- **The seller of every LabourMarket.ai paid service is UAB „Nonstop Group“**, an
  ordinary Lithuanian VAT payer. This covers organization plans and personal
  add-ons, Stripe, invoices, receipts and every legal text (B2B and B2C terms).
  Take the details only from `PLATFORM_OPERATOR` in
  `apps/web/lib/legal/entity-identity.ts` (guarded by
  `lib/guards/legal-entity-truth.test.ts`). Never copy them by hand, never name
  the brand or the Polish IP owner as seller.
- **VAT registration is settled.** Do not raise it again with the owner, and do
  not list it as a blocker.
- **OSS is not a sales blocker.** It is judged on actual sales and the law:
  cross-border B2C sales of electronic services to other EU states count toward
  the €10,000 EU-wide threshold (current or previous calendar year, net of VAT);
  B2B reverse-charge, Lithuanian and non-EU sales do not. Below it, B2C is taxed
  as a Lithuanian supply (21%). The obligation starts with the sale that crosses
  the threshold; register in the Union OSS (vmi.lt/oss) by the 10th day of the
  following month. Do not opt in voluntarily early (2-year lock-in).
- **Sales and VAT tracking from the first sale.** Every paid sale records buyer
  type (business / consumer), billing country, a second location proof (card
  issuer country or IP country), net, VAT and gross amounts, and the VIES result
  for a business VAT number. The cross-border B2C running total is watched from
  the first sale. Details: `docs/billing/SELLER_AND_VAT_2026-12-09.md`.
- **Priority:** finish selling organization plans and personal add-ons and start
  real revenue.

## Owner decisions register (binding; do not ask the owner again)

Owner decisions of 2026-12-08/09, in one place. They apply to every agent,
coordinator, session and model. Do not re-ask them; build on them.

- **Owner vision mandate (2026-12-10):** read
  `docs/OWNER_TARGET_ARCHITECTURE_V1.md` §1.15 (the full text, 26 sections)
  before starting work, and place your task inside it. It binds every agent, model and session. Search earlier
  owner decisions before asking the owner anything; a decided matter is never
  asked again.
- **Crystal growth (2026-12-10):** every change extends the existing structure and keeps what works: `docs/OWNER_TARGET_ARCHITECTURE_V1.md` §1.15.3.
- **Organization prices are fixed (2026-12-08):** FREE €0, START €95,
  BUSINESS €495, PREMIUM €995 per month (B2B, excl. VAT). FREE stays free;
  existing users get no new limits.
- **Attract organizations, do not limit them (2026-12-09):** no additional
  commercial restriction without an economic justification. Agency tools have
  no client-count limit on any plan.
- **Person add-ons approved, VAT included (2026-12-09):** AI Plus €2.99/month
  or €24.99/year; CV in more languages €2.49/month; bundle €3.99/month.
  - Free functions stay free. Reuse existing mechanisms; no duplicates.
  - AI CV translation runs only on the person's opt-in. The original CV is
    never altered and a translation never changes facts.
  - One shared payment mechanism for persons and organizations, with one-time
    and recurring purchases.
  - Add-ons must not slow organization plan sales.
  - The catalogue grows with demand, economics and platform development;
    prices are adjusted later by actual demand, usage and cost.
- **Seller (2026-12-09):** UAB „Nonstop Group“. See "Seller of record and VAT"
  above; take the details only from `PLATFORM_OPERATOR`.
- **Personal history is never limited by a plan (2026-12-09):** a person's
  history, competences, Living CV and journal photos are never limited by an
  organization plan.
- **User facts are not errors (2026-12-09):** see "Owner directive:
  user-provided facts are not errors" above.
- **Former-worker history (#3311, 2026-12-09):**
  - An organization may end a relationship and remove access to its own
    internal data, but cannot remove a person's legitimately taken-over
    professional history.
  - Both sides are told about the unlinking.
  - The claim link is secure, time-limited, bound to one request and single
    use; the audit is kept.
  - The copy says in plain language what is taken over, who sees it and what
    rights follow.
- **Worker refusal (2026-12-09):** a worker can forbid being proposed again by
  an agency as a candidate for a need, without waiting to be proposed again.
  The agency cannot clear it.
- **PR queue (2026-12-09):** the open-PR and active-work limits (see "Finish
  existing work first") are coordination parameters, not product scope limits. The
  coordinator manages the queue on its own. Parking is temporary: no approved
  functionality is lost and branches are never deleted.
- **Autonomy (2026-12-08/09):** agents make technical and administrative
  decisions themselves. What still goes to the owner, and how it is asked, is
  item 7 of "Finish the platform — no artificial blockers" above.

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

**Identity separation procedure (OI-172, owner order 2026-12-09).** The agents'
own GitHub App (a separate App with repository write scopes only, installed on
this repository only; never lm-wip-executor, whose bot the executor refuses as a
dispatcher) is the only GitHub identity of every agent on every surface. A
machine-user account is the fallback if an App cannot be used. An App's comments
always carry App provenance, so an agent cannot produce a valid `owner-approve`:

- **Local machines** (Claude Code, Codex): the App key lives only in the
  machine user's profile (`~/.agent-identity`, readable by that user only);
  `_agent-workspaces/_guard/identity/identity-activate-app.ps1` installs a `gh`
  shim and a git credential helper that mint one-hour installation tokens, and
  removes the owner's local GitHub login only after the App identity is proven.
  Every agent session runs `identity-check.ps1` before its first GitHub write;
  on FAIL it does not write to GitHub and reports to the owner.
- **Cloud surfaces** (Claude cloud sessions, ChatGPT/Codex connector): the
  owner reconnects their GitHub connection to the coordinator account.
- **Revocation covers machines not listed here:** on the owner's own GitHub
  account the owner revokes the OAuth authorizations agents used (GitHub CLI,
  Git Credential Manager, Claude, ChatGPT Codex Connector) and deletes any
  personal access token handed to an agent. Every owner token an agent still
  holds anywhere stops working at that moment.
- Agents never use a browser signed in as the owner (Claude in Chrome) on
  github.com, and never ask the owner for a token.
- The agents' App bot (or the machine user) is the `dispatchers` entry of `wipExecutor` in
  `.github/protected-paths.json` (owner-approved change); the lm-wip-executor
  App stays the only register writer. No second App is created.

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
- a migration that trips `migration-safety` — unguarded `drop`, missing
  rollback (in-file or the `supabase/rollbacks/*.down.sql` file),
  RLS-loosening (`using (true)` / `to anon` / grant to anon|public),
  **`SECURITY DEFINER` functions, any `GRANT`/`REVOKE`, `ALTER … OWNER`,
  `ALTER`/`DROP POLICY`, `SET ROLE`, `SET`/`DROP NOT NULL`, a bare
  `DROP CONSTRAINT`, any data `UPDATE`/`DELETE`, `TRUNCATE`,
  `DISABLE ROW LEVEL SECURITY`, `ALTER DEFAULT PRIVILEGES`, `CREATE EXTENSION`,
  `CREATE TRIGGER`, `ALTER TYPE`, or any unrecognized statement shape
  (fail-closed)**, an auth-core change — **including** one marked
  `-- @human-gate-approved`;
- any change to auth-core logic, destructive data ops, new secrets, billing, or
  live outreach.

For RED: do **not** enable auto-merge. Open the PR as **draft**, add the
**`needs-human-gate`** label, and post the **exact migration SQL + RLS policy
diff** in the description for the owner's approval of that head
(`owner-approve <head sha>`, see above). Prod
migration APPLY for RED stays **manual via Supabase MCP `apply_migration` after
approval** — never `supabase db push` (the repo's filenames don't match the
ledger versions; a push would re-run applied migrations).
When a RED PR must remain a draft, keep its existing approval and apply gates.
Use the supported isolated test workflow for pre-approval evidence. Mark it
ready only when the PR and owner instructions allow it.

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
  - Antigravity/Codex: `feat/ag/...`, `fix/ag/...`
  - Manual DI work: `feat/manual/...`
- Feature branches: follow the **Merge model** above. RED-class PRs open as
  **draft** with `needs-human-gate` for DI.

## Policy overrides

DI's explicit prompt instruction always wins. If a prompt says "do not commit" 
or "leave uncommitted for review", that overrides the auto-commit default for 
that task.

## Replaces

This policy supersedes any prior "review-only / no merge / no deploy / no send" 
slice rules. Auto-commit is now the default; manual review is the exception.
The **Merge model** applies to all merges, including exact integration checks and the applicable owner gates.

## Universal Architecture Migration (May 2026)

Active sequence:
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
- No unlabeled fake data — placeholders allowed only when visually marked as `preview` / `concept` / `not live yet`; the word "demo" is banned from all product copy (doctrine §18, enforced by `lib/guards/product-copy-forbidden-terms.test.ts`); no fake verification; no fake AI (§7). Internal fixtures / test / sample data may exist where technically necessary, but stay clearly separated from production truth and are never presented to users as real functionality.

See the strategic doc for full rationale.
