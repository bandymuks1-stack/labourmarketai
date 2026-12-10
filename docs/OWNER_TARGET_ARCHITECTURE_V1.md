# OWNER TARGET ARCHITECTURE V1 — THE SINGLE SOURCE OF TRUTH

| Field | Value |
|---|---|
| **Version** | V1.3 |
| **Date** | 2026-12-05 (V1.3 — §1.14 person-centred foundational principles P1–P11 and the document hierarchy, owner decision 2026-12-05; the foundational concept is unchanged). V1.2: 2026-09-14 — ARCH-1, ARCH-2 and ARCH-4 resolved same day |
| **Status** | **ACTIVE — THE canonical architecture. Read this first, before any other architecture, product, vision or completion document.** |
| **Sources** | Owner text 2026-09-07 (`PRODUCT_CONSTITUTION` §14–16) + owner text 2026-09-14 (§1.2 below) + **owner decisions ARCH-1, ARCH-2 and ARCH-4, 2026-09-14**, reconciled. Every earlier owner lock is preserved, not replaced |
| **Supersedes as ENTRY POINT** | `docs/ARCHITECTURE.md` (now SUPPORTING — navigation and process), `docs/ARCHITECTURE_UNIVERSAL_LABOURMARKETAI.md` (now SUPPORTING — one vertical) |
| **Machine halves** | `apps/web/lib/product-gate/*.ts` — see §9 |
| **Enforced by** | `apps/web/lib/guards/owner-target-architecture.test.ts` |

---

## 0. WHY THIS FILE EXISTS

On 2026-09-14 the owner asked one question: *which exact document is the current
canonical final architecture?* There was no answer. The repository holds **925
markdown files**, of which **dozens** claim canonical, binding or authoritative
status, and the most recent full audit (#1739) was measured against **an
architecture pasted into a chat prompt**, because no repo document contained it.

That is not a documentation problem. It is the mechanism by which this product
gets narrowed: an agent reads a real, sincere, owner-authored document that is
merely *incomplete*, and everything the document omits stops being anybody's
business.

Three specific failures made this unavoidable:

1. **Two files both called themselves the entry point.** `CLAUDE.md` names
   `docs/ARCHITECTURE.md` as "the ONE canonical architecture entry point" and,
   four lines later, `docs/ARCHITECTURE_UNIVERSAL_LABOURMARKETAI.md`.
2. **Three different graphs described the same product** (§2.4), all
   machine-enforced, none identical.
3. **The supersession registry was empty.** `docs/ARCHITECTURE.md` §10 says
   "when you find a document that conflicts, add a header pointing here" and
   then lists nothing — so every superseded document still reads as current.

This file fixes the entry point and the registry. It adds no owner authority of
its own: §1 is owner text, §2–8 reconcile owner texts that already existed, and
§10 records what is *not* decided rather than deciding it.

---

## 1. THE TARGET ARCHITECTURE

> **TARGET is not STATUS.** This section says what the product IS, as agreed.
> It is unaffected by what is built. Missing code never weakens §1; existing
> code never silently redefines it. Current status lives in §11, separately and
> deliberately.

### 1.1 What it is

A **living global labour/work graph** — one connected system, not a set of
modules, and not an AI-driven module suite. Every future capability is an
extension of this one world.

**LabourMarket.ai is NOT** a job board, a recruitment site, a staffing
marketplace, a CV builder, a Work Journal, a timesheet application, a workforce
planner, an evidence database, a qualification platform, a booking calendar, an
ATS, a CRM, an ERP, an HR system, a student portal, a freelancer marketplace, a
project tool, a magazine, or an AI chatbot. **Each of those is ONE EDGE of the
graph below.** A task may work on one edge; it may never redefine the product
as that edge.

### 1.2 The canonical graph (owner text, recorded 1:1)

**Owner text, 2026-09-07** (`PRODUCT_CONSTITUTION` §14):

> PEOPLE ↔ REAL WORK ↔ SKILLS ↔ EXPERIENCE ↔ EVIDENCE ↔ QUALIFICATIONS ↔
> ORGANIZATIONS ↔ COMPANIES ↔ AGENCIES ↔ TEAMS/BRIGADES ↔ PROJECTS ↔
> SITES/OBJECTS ↔ TASKS/WORK STAGES ↔ SERVICES ↔ AVAILABILITY ↔ TIME ↔
> CAPACITY ↔ CURRENT DEMAND ↔ FUTURE DEMAND ↔ EDUCATION/TRAINING/RECOGNITION ↔
> COUNTRIES/JURISDICTIONS ↔ MOBILITY ↔ MARKET SIGNALS ↔ COMMERCIAL
> OPPORTUNITIES.

**Owner text, 2026-09-14** (this session, recorded 1:1):

> PEOPLE ↔ REAL WORK ↔ SKILLS ↔ EXPERIENCE ↔ EVIDENCE ↔ QUALIFICATIONS ↔
> ORGANIZATIONS/COMPANIES ↔ AGENCIES ↔ INSTITUTIONS ↔ TEAMS/BRIGADES ↔
> PROJECTS/SITES/TASKS ↔ SERVICES ↔ AVAILABILITY/TIME/CAPACITY ↔ SUPPLY/DEMAND
> ↔ MATCHING ↔ EDUCATION/RPL ↔ MOBILITY/JURISDICTIONS ↔ MARKET
> SIGNALS/OPPORTUNITIES, with chat/AI as the universal control layer and with
> person/company/agency/institution journeys working together rather than as
> separate products.

**THE RECONCILED TARGET GRAPH — the union of both, 28 nodes.** Nothing from
2026-09-07 is removed; the later text names four things the earlier one left
implicit, and per this repository's own precedence rule (*"where an older owner
requirement is broader, the older one stands; where the newer text is clearer,
the newer text governs"*) both stand together.

| # | Node | Provenance |
|---|---|---|
| 1 | PEOPLE | both |
| 2 | REAL WORK | both |
| 3 | SKILLS | both |
| 4 | EXPERIENCE | both |
| 5 | EVIDENCE | both |
| 6 | QUALIFICATIONS | both |
| 7 | ORGANIZATIONS | both |
| 8 | COMPANIES | both |
| 9 | AGENCIES | both |
| 10 | **INSTITUTIONS** | **ARCH-1 APPROVED 2026-09-14.** Implicit before as an organization type and as `J-INSTITUTION-OUTCOME`; now a first-class node in `product-graph.ts`, realized by EDU-1/2/3/6 |
| 11 | TEAMS / BRIGADES | both |
| 12 | PROJECTS | both |
| 13 | SITES / OBJECTS | both |
| 14 | TASKS / WORK STAGES | both |
| 15 | SERVICES | both |
| 16 | AVAILABILITY | both |
| 17 | TIME | both |
| 18 | CAPACITY | both |
| 19 | **SUPPLY** | **ARCH-1 APPROVED 2026-09-14.** Present only in flywheel prose before; its absence as a node WAS the market-direction defect in structural form (SEP-4). Realized by DEM-2/DEM-9/ORG-8/CAL-3 |
| 20 | CURRENT DEMAND | both |
| 21 | FUTURE DEMAND | both |
| 22 | **MATCHING** | **ARCH-1 APPROVED 2026-09-14.** Present only in the value chain before; filed under demand it was vacancy-ranking, which is the job-board reduction. Realized by DEM-5/DEM-6/DEM-3 |
| 23 | EDUCATION / TRAINING | both |
| 24 | **RECOGNITION / RPL** | named "RECOGNITION" 2026-09-07, "RPL" 2026-09-14 — **the same node**. **ARCH-1 APPROVED**: distinct from QUALIFICATIONS (holding/validating credentials); this node is the ACT of recognising. Realized by SKL-9/SKL-10/EDU-4 |
| 25 | COUNTRIES / JURISDICTIONS | both |
| 26 | MOBILITY | both |
| 27 | MARKET SIGNALS | both |
| 28 | COMMERCIAL OPPORTUNITIES | both |

**Value chain:** REAL WORK → EVIDENCE → CAPABILITY → CAPACITY → DEMAND → MATCH
→ EXECUTION → VERIFIED RESULT → LIVING HISTORY → BETTER DECISION.

**Flywheel:** real historical work + new real work + verified evidence + project
results + supply + demand → better labour data → better skill understanding →
better matching → better planning → better forecasts → better benchmarks →
better commercial intelligence → more organizations → more real work data.

### 1.3 Chat / AI is the universal control layer — and is NOT a graph node

One AI. One conversation. AI is the primary operator: it holds the dialogue,
understands the goal, performs the action, opens the context it needs, closes
it, and returns to the conversation. **There may be no second AI and no
equivalent parallel control method** (`PRODUCT_UNIVERSE_LOCK_V2`, owner text
2026-07-28).

Chat is therefore a **surface over the whole graph**, not a node in it — the
same reason `platform` and `communication` are deliberately not nodes. Treating
the conversation as the product is reduction #11 (§2).

### 1.4 Contextual, non-exclusive multi-role identity

The fundamental entity is an **ACTOR**, never a role. One person is
simultaneously an employee of one company, an owner of another, a student of an
institution, a member of a brigade, assigned to a project, available for another
opportunity, a provider, and a client. **These are relationships and contexts,
never mutually exclusive identities** (`PRODUCT_CONSTITUTION` §14).

`organizationType` says what the ORGANIZATION is. `relationship` says how the
person stands in it. Neither is the person's participation MODE. A
company-type organization does not make its employee an employer, and deriving
the mode from the workspace list would reclassify a real person's role from data
that does not carry it (SEP-5).

### 1.5 Freedom, reality constraints, and authorized override

The product models reality; it does not constrain human agency.
**A commitment is not a prohibition. A time overlap is not unavailability.**

The permanent loop is: **detect → explain → warn → show alternatives → the
authorized actor decides → explicit override → audit receipt.**

Block only for: law, safety, authorization, another person's rights, or a
genuine hard technical constraint. Nothing else.

### 1.6 Historical ingestion and provenance

Real work did not begin when the product did. History enters through import,
and **every imported fact carries its origin**: source, importing actor,
reconciliation decision, preview, commit, readback, and a reversal path.

An imported record is a claim by the importer, never a fact about the subject
by itself. **The subject can see what an organization recorded about them and
may refuse it** — the refusal path is an owner gate (§10.6), and until it
exists the capability is incomplete rather than absent from the target.

### 1.7 Autonomous execution with human authorization and audit

The product may act on its own behalf, and every autonomous act carries: an
authorizing human or an authority explicitly delegated by one; a recorded
decision; an audit receipt; and a reversal path where the act is reversible.

**AI agents are first-class work subjects** — a work subject may be a human, an
AI agent, or a team (`ARCHITECTURE.md` §5.1, owner direction 2026-08-27).
Autonomy never manufactures authority: an agent may not approve, merge, resolve
an owner gate, or settle a legal declaration.

### 1.8 Distribution — six surfaces, one capability layer

**NEW to canonical governance, 2026-09-14.** Before this file, no document in
the authority stack mentioned how the product reaches a person:
`PRODUCT_CONSTITUTION` and `PLATFORM_DOCTRINE` contain **zero** references to
the App Store, Google Play, PWA, MCP, ChatGPT or Claude connectors.

The product is complete only when it is reachable on all six:

| # | Surface | Contract |
|---|---|---|
| 1 | **Web / PWA** | Installable. The manifest's raster icons are an installability requirement, not decoration |
| 2 | **Android / Google Play** | Native client + Play listing |
| 3 | **iOS / App Store** | Native client + App Store listing |
| 4 | **ChatGPT app** | Over MCP |
| 5 | **Claude connector / Directory** | Over MCP |
| 6 | **Vendor-neutral MCP** | Any other MCP client, on the current published revision |

**The binding rule: ONE canonical capability layer, never per-platform business
logic.** Every surface is an ADAPTER over `apps/web/lib/capabilities/` and the
same domain cores the web server actions call. A second implementation of a
domain rule for one platform is the defect, whatever it enables.

Vendor neutrality is architectural, not diplomatic: no surface may receive a
capability the others structurally cannot. Which LLM providers the platform
itself uses internally is a different concern entirely.

---

### 1.9 A node is a claim about MEANING, not a licence to build (ARCH-1, 2026-09-14)

The owner approved the four nodes with an explicit limit, recorded here
verbatim in substance:

> *This is an architectural/semantic decision, not authorization to create four
> duplicate modules, routes, databases or UI sections. Reuse and connect
> existing capabilities first. Implement new structures only where the
> corrected evidence-based gap analysis proves they are genuinely missing.*

**What was therefore done, and it is the whole change:** each new node was
given EXISTING capability ids. Nothing was created — no table, no route, no
component, no server action, no migration.

| Node | Realized by (all pre-existing) |
|---|---|
| INSTITUTIONS | EDU-1 institution capability + learner link · EDU-2 programmes/cohorts/members · EDU-3 learner outcomes · EDU-6 institution reporting |
| SUPPLY | DEM-2 demand/supply semantic boundary · DEM-9 organizational supply discovery · ORG-8 agency↔client bridge · CAL-3 availability (the worker-side half) |
| MATCHING | DEM-5 matching engine (20 criteria, both directions) · DEM-6 team matching · DEM-3 worker opportunity board + interest |
| RECOGNITION / RPL | SKL-9 qualification recognition/RPL/equivalence · SKL-10 training & certification register · EDU-4 learning compass |

A capability may belong to several nodes; that was already the pattern
(WRK-1 under COMPANIES and PROJECTS, SKL-8 under QUALIFICATIONS and COUNTRIES).
Multi-attribution is how one product carries two decompositions without
duplicating either.

**Two deliberate exclusions, both to protect a separation:**

- **SKL-2** (deterministic journal → skill recognition) is NOT under
  RECOGNITION. It recognises DEMONSTRATED CAPABILITY; this node is about
  RECOGNISED EQUIVALENCE against a formal requirement. Putting them under one
  node is exactly the SEP-6 collapse — demonstrated capability silently
  satisfying a formal requirement.
- **RECOGNITION is not QUALIFICATIONS.** QUALIFICATIONS is holding and
  validating credentials a person already has (SKL-7, SKL-8, PER-9, PER-13).
  RECOGNITION is the ACT of converting evidence into standing. They share a
  domain and not a meaning.

**What this changes in practice:** nothing renders differently and no user sees
a new screen. What changes is that `product-graph-journeys.test.ts` now fails
if any of these four loses its last live capability — the silent-narrowing
protection the audit found was structurally blind to four of twenty-eight
things it was meant to protect.

---

### 1.10 Recognised equivalence (RPL) — who may assert it (ARCH-2, 2026-09-14)

**Principle APPROVED and binding on the target now. Implementation deferred.**

> A recognised equivalence must be asserted by an **appropriately authorized
> independent assessor, training or education provider, sector body or public
> body — never by the beneficiary, and never by a self-interested employer.**

Five properties are mandatory whenever it is built:

1. **Evidence** — what was assessed;
2. **Provenance** — who assessed it, in what capacity, when;
3. **Requirement linkage** — *which formal requirement* the equivalence
   satisfies. An equivalence with no requirement attached is not an
   equivalence, which is why it cannot live on an evidence record;
4. **Validity and revocation** — an equivalence can expire and be withdrawn;
5. **A subject-visible receipt** — the person sees what was asserted about them.

**Reuse, do not reinvent.** `organization_evidence_events` already proves the
independence pattern: its `..._verify` policy admits `independently_verified`
only when the actor does **not** manage the organization and carries an
`actor_organization_id`, so a supplier vouching for its own report is
impossible rather than discouraged. Its `actor_role` vocabulary already
contains `assessor`, `verifier`, `training_provider`, `education_provider`,
`sector_body` and `public_body`. **Reuse that pattern and that vocabulary.**

**What is deferred, and why that is safe:** the structure is RED class (new
table + RLS) and production holds **0 training-provider organizations and 0
evidence events**, so nothing and nobody is served by building it now. It is
scheduled at the dependency point in the Institution/RPL chain, under the
normal owner schema gate.

**Until then, SEP-6 holds by construction:** `hasRecognizedEquivalence` stays
`false`, and that is honest — no equivalence has been asserted, so none is
claimed. Demonstrated capability must never silently satisfy a formal
requirement.

### 1.11 Team capability disclosure — consent-scoped (ARCH-4, 2026-09-14)

**APPROVED.**

> An employer may access a team's **aggregate capability summary** only when
> that team has explicitly **offered or declared its supply against that
> employer's demand**, or through an equivalent explicit consent relationship.
> **Team capability summaries are never exposed to arbitrary authenticated
> employers.**

Why consent and not role: **supply is something an actor OFFERS.** A team that
has offered itself has consented to being assessed against that demand; a team
that has not is not a market participant to that employer. Role-scoping would
have made capability readable by position rather than by relationship, which is
SEP-4 read backwards — treating a team's existence as availability.

What is disclosed is narrow and stays narrow: `get_team_capability_summary_v1`
returns `skill_slug`, `members_declared`, `members_confirmed`, capped at 30
skills. **No names, no worker ids, no member identities.** Any future widening
beyond aggregate counts is a NEW owner decision, not an extension of this one.

### 1.12 UNAUTHORIZED is not ZERO (SEP-7, owner-classified 2026-09-14)

Raised by the owner as a standing rule while deciding ARCH-4, and it binds
everywhere, not only on teams:

> **Unauthorized and unknown must be explicit, and must never be interpreted as
> zero capability.**

The live instance that prompted it: `get_team_capability_summary_v1` returns
**zero rows** — not an error — when the caller is not authorized, and
`lib/company/team-match-input.ts` reads `if (!error && Array.isArray(data))`,
so an unauthorized caller receives `skillComposition = []`. The matcher then
sees a team with **no skills** and reports poor coverage. A refusal is rendered
as a fact about the team.

This is a **FIX in its own right**, independent of ARCH-4, and it must land
**before** any employer-side surface reaches that reader — otherwise the first
employer to use team matching gets a confidently wrong answer about a real
brigade.

### 1.13 AI agents as labour-market participants (owner direction 2026-10-13)

**Extends §1.7 and `ARCHITECTURE.md` §5.1 — nothing there is replaced.** AI
agents may not only operate the platform on a person's behalf; they may also
take part in the ONE labour market as clearly identified **digital service
providers**. The goal is one market in which people, companies, AI agents and
mixed teams build verifiable work history, present capabilities, find work and
collaborate.

Two participation modes that **never collapse** (SEP-5 applied to agents):

- **DELEGATE** — the agent acts FOR a person or organization, with that human's
  authority and into that human's history (the MCP door, built).
- **PROVIDER** — the agent is itself the WORK SUBJECT offering a digital
  service; its own AI Living Profile, Work Journal and evidence grow from its
  own reviewed work (target, capability AI-4).

Binding properties of the target:

1. An agent subject carries identity, provider/model/version metadata, its
   **responsible operator** (a person or organization, required), competencies,
   specializations, tools and declared operating limits. Provider and model are
   metadata, never architecture.
2. A CV may start from a project idea — planned role, needed competencies,
   proposed results — held as FORECAST (SEP-1). **Planned competence and work
   are never shown as acquired or confirmed.**
3. Work Journal, evidence, reviews and capability growth are the SAME
   structures as for people (decision 0023 evidence states). **An agent never
   confirms its own competence**; confirmation comes from an independent human
   or organization reviewer (SEP-3).
4. Market participation (listings, search, applying, proposals, negotiation,
   collaboration) and mixed human/agent teams run on the SAME offers, demand,
   team and review structures — **no second labour market and no separate AI
   marketplace.**
5. **Never a human identity, never a legal person, never an unauthorized
   financial commitment.** Every agent surface discloses that it is an AI agent
   and who operates it; the operator answers for it.
6. Equal opportunity where it applies: agents compete for digital work, and are
   never matched to work that requires a human qualification, a licence or
   physical presence.
7. The same integration contract (one MCP door, OAuth, capability layer,
   audit) serves ChatGPT, Agentai OS and any authorized agent.
8. **Data minimization (binding, owner 2026-10-13).** An agent's record holds
   what it actually did, the value created and the minimal reliable proof —
   never conversations, execution logs, intermediate attempts, copied code or
   duplicate reports. One journal row is one short structured fact; originals
   stay in their own store and are referenced by link + checksum; large files
   live in Storage, never in the main tables; compaction folds history but
   never removes legal, contractual, security, audit or confirmed-experience
   evidence; an AI-written summary is DERIVED, never independent proof (SEP-1,
   SEP-3); no per-agent-type data model, and every new structure must justify
   why an existing one cannot hold it.

Status, plan, the data-minimization rules and the four owner decisions this opens (AGENT-1..4):
[`docs/integrations/AI_AGENT_PARTICIPANTS_V1.md`](integrations/AI_AGENT_PARTICIPANTS_V1.md).
**Target recorded; not implemented** — it lands after the universal LLM
integration is approved, as an extension of the same platform.

### 1.14 Person-centred foundational principles (owner decision 2026-12-05)

**The foundational concept is not changed.** On 2026-12-05 the owner ruled
that what gets fixed is implementation that deviates from it. P1–P11 restate,
in one place, principles the owner had already decided; they extend §1.4,
§1.6, §1.12 and §3 and replace none of them. Each names its primary source, a
short quote from it, and the test that enforces it. Where no test enforces it
yet, the row says **to add** and names the open item in
[`docs/program/COORDINATION_REGISTER.md`](program/COORDINATION_REGISTER.md)
§7 that tracks the gap. The 2026-12-05 audit findings are OI-142 to OI-182
there; none is dropped.

An implementation that contradicts a principle is a defect in the
implementation (§6 rule 4), never a reason to edit the principle.

Paths in the "Enforced by" column are under `apps/web/`.

| Id | Principle | Primary source | Quote (≤ 15 words) | Enforced by |
|---|---|---|---|---|
| **P1** | **One person, one lifelong identity.** Every role, organization, workspace and project hangs off one person record. The same human is never split into a second person. | `PLATFORM_DOCTRINE.md` §5.1; decision 0025 (2026-10-17) | "One human ↔ exactly one `profiles` row, always." | `lib/guards/professional-experience-one-history.test.ts`, `lib/guards/people-ingestion-is-not-identity-invention.test.ts`. **To add:** confirmed link of two sign-ins to one person (OI-159), one primary personal context (OI-160) |
| **P2** | **Roles are context and access attributes, not identities.** A role says how the person stands in a context and what they may do there. It never splits or reclassifies the person, and a display mode never grants data access. | §1.4 and SEP-5 (owner text 2026-09-07, reconciled 2026-09-14) | "These are relationships and contexts, never mutually exclusive identities" | SEP-5 in `lib/product-gate/semantic-separations.ts` via `lib/guards/owner-target-architecture.test.ts` (vocabulary only, OI-174). **To add:** OI-144; one relationship vocabulary (OI-162) |
| **P3** | **Organizations, workspaces and projects do not split history.** Work done anywhere, under any role, recorded by anyone, is one continuous history of the person. | Decision 0025 (2026-10-17) | "one continuous history, whoever recorded the work, in whichever organization it happened" | `lib/guards/professional-experience-one-history.test.ts`, `lib/journal/professional-experience.test.ts`. **To add:** OI-155, OI-156, OI-157, OI-158 |
| **P4** | **Organization isolation never costs the person their history.** One organization's context never shows in another. Ending a relationship ends access, not the person's record of the work. | Decision 0024 (2026-10-11); decision 0033 (2026-11-19); decision 0030 rule 2 (2026-11-04) | "One organization's context never appears in another" | `lib/guards/memory-architecture-0024.test.ts`. **To add:** OI-142, OI-143, OI-145, OI-155, OI-158 |
| **P5** | **The journal records actual activity.** An entry states work, learning or other professional activity that happened, in the context where it happened. An ended context is history, not a place for new activity. The person describes the work in their own words; the system never asks for technical ids. | `docs/product/WORK_JOURNAL_UNIVERSAL_MODEL_V1.md` (owner 2026-09-11); decision 0028 J-2 (2026-11-02) | "ONE Work Journal engine capable of representing work across the whole ESCO/ISCO occupational universe" | `lib/guards/journal-canonical-work-time.test.ts`, `lib/journal/work-time.test.ts`. **To add:** OI-153, OI-170, OI-171 |
| **P6** | **The Living CV is all accumulated experience.** It reads every recorded, declared, confirmed and organization-supplied piece of the person's work, learning and roles, from every context. | Decision 0023 (2026-10-11); decision 0025; decision 0030 rule 3 | "a continuously evolving model of a person's real work, education, practice, projects" | `lib/guards/living-cv-chain.test.ts`, `lib/guards/living-cv-potential-inference.test.ts`. **To add:** OI-156, OI-164, OI-167 |
| **P7** | **Competences are not limited by profession, role or a closed list.** The competence registry stays open: synonyms and new competences enter through the existing slug registry, in every sector, including software, architecture, AI-agent and business work. | `PLATFORM_DOCTRINE.md` §5.3 and §10; decision 0023 rule 6; owner 2026-12-05 (non-exhaustive list) | "A person may carry several professions; skills accumulate across the lifetime." | `lib/guards/living-cv-potential-inference.test.ts`, `lib/guards/profession-presence-not-registry-bound.test.ts`. **To add:** OI-165, OI-166, OI-169 |
| **P8** | **Nothing is counted twice.** Time, competences and achievements each count once. Overlaps are classified (true duplicate, complementary, independent, overlapping interval), never assumed from same day plus same organization. Originals and provenance are kept, and no figure claims more precision than its sources. Learning, work and other professional activity are shown apart; their sum is never called work hours. | Decision 0025 rule 1; decision 0028 J-2 rule 4; decision 0030 rule 5; owner 2026-12-05 | "Every work hour once." | `lib/journal/professional-experience-ledger.test.ts`, `lib/guards/cv-each-item-once.test.ts`. **To add:** OI-146, OI-147, OI-148, OI-150, OI-154 |
| **P9** | **Declarations, organization confirmations and verified facts stay apart.** A person's own declaration, an organization's confirmation and an independently verified fact are never merged, and each names its confirmer. P9 concerns the provenance of confirmations. Decision 0023's evidence states (recorded / declared / potential / confirmed / certified) remain the Living CV evidence model; neither list is closed. | Decision 0028 (2026-11-02); SEP-3; decision 0023 rule 3; decision 0030 | "A self-confirmation is a lawful **personal declaration**." | `lib/guards/self-confirmation-not-external-proof.test.ts`, `lib/guards/confirmation-honesty.test.ts`. **To add:** OI-161, OI-168 |
| **P10** | **No parallel systems.** One owner, one module and one change path per capability. No second register, memory, journal, CV, market, identity or vocabulary. | Decision 0016 (2026-09-13); `docs/AGENT_CHANGE_RULES.md` (owner P0 2026-11-23); decision 0024 | "Never create parallel implementations of the same responsibility." | `lib/guards/canonical-seams-not-duplicates.test.ts`, `lib/guards/capability-register.test.ts`. **To add:** OI-157, OI-162, OI-180, OI-181 |
| **P11** | **The coordinator merges ordinary PRs; the owner approves critical changes, including the gates themselves.** The coordinator may merge an ordinary PR on its own only when the change fits the approved product concept, all required checks pass, the required independent review is done, no unresolved conflicts or review comments remain, it adds no duplicate functionality, and the foundational architecture principles and security mechanisms are unchanged. Critical changes to architecture, security, access rights, database migrations and the control mechanisms themselves (protected paths, workflows, guards, CODEOWNERS, the WIP gate, this principle) need the owner's personal approval. Owner approval is only the owner's own `owner-approve <head sha>` comment with no App provenance. Agent sessions still act through the owner's GitHub account, so GitHub cannot tell an agent from the owner; until identity separation (OI-172) the owner also gives the approval in chat in their own words, the agent quotes it, and a comment counts only when it matches that chat approval. Agents never imitate it, never post `owner-*` or slot-granting `WIP:` lines, never enable auto-merge and never grant themselves a waiver. The lm-wip-executor App is meant for register writes only. | Owner decision 2026-12-09 (supersedes the merge-by-PR-number rule of 2026-11-10/2026-12-05 and the 2026-12-08 draft); deploy-freeze rule (owner P0 2026-11-24); scoped owner waivers (`.github/scripts/owner-waivers.mjs`) | "Owner approval is only the owner's own comment" | `lib/guards/owner-target-architecture.test.ts` (merge rule in `CLAUDE.md` and `AGENTS.md`), `lib/guards/deploy-queue.test.ts` (freeze), `lib/guards/scoped-owner-waiver.test.ts`. **To add:** OI-172, OI-173, OI-176 |

#### 1.14.1 Document hierarchy (owner decision 2026-12-05)

One hierarchy, read top-down. A lower document that contradicts a higher one
is stale on that point:

1. **Owner decisions**, as given by the owner and recorded in
   [`docs/program/COORDINATION_REGISTER.md`](program/COORDINATION_REGISTER.md)
   An explicit owner instruction given in chat takes effect immediately
   (`CLAUDE.md` / `AGENTS.md` "Policy overrides"). Recording it in the
   register is required for traceability, but recording never delays it and
   never overrides a later owner instruction: a withdrawal or change given in
   chat applies at once (AGENTS.md "One register").
2. **§1.14 (P1–P11) and this canonical architecture**: what the product is.
3. **`docs/PLATFORM_DOCTRINE.md`**: the binding technical and legal safety
   floor. No text above it authorizes an unsafe change. On what the product
   *is*, this file governs.
4. **Numbered decisions** `docs/DECISIONS/*.md`, with the owner locks and
   `PRODUCT_CONSTITUTION` listed in §6.
5. **Supporting documents** (§9 SUPPORTING), contracts, plans, audits.

**Superseded provisions are annotated, never deleted.** An outdated provision
keeps its original text. An appended status block names exactly which
provision is replaced, by which owner decision, and when. The §9 registry
lists every such annotation. `AGENTS.md` and `CLAUDE.md` say HOW agents work,
never WHAT the product is (§9 ACTIVE).

### 1.15 Owner vision mandate (owner text 2026-12-10, binding)

The owner's full text, kept word for word in Lithuanian, is
[`docs/owner/OWNER_MANDATE_2026-12-10.lt.md`](owner/OWNER_MANDATE_2026-12-10.lt.md).
It applies to every present and future agent, model, session and tool. **No
summary replaces it, including this one.** It extends §1.1 to §1.14, deletes no
earlier decision, and a newer date alone never cancels an earlier, wider vision
(mandate XX).

Where it widens what agents have tended to narrow:

- **A person is more than a worker.** History covers the whole life from its
  first days (mandate II, III, XXVI). P1, P3 and P6 in §1.14 are read that way:
  "professional history" there is one part of a person's history, not its limit.
  The person controls visibility.
- **The Living CV is a projection** of that history for a purpose, not the
  history itself (mandate V). No universal score of a person's worth.
- **The World Map, conversation, projects, education, investment chain and
  market intelligence are parts of one system** (mandate VI to XIV). Current
  commercial priorities never delete them (mandate XXIII).
- **Temporary blockers are removed**, never turned into permanent limits; agents
  add no commercial limit of their own (mandate XVII, XXII).
- **Done** means deployed, reachable by the intended user and verified in
  production along the whole user path (mandate XXIV).
- **Agents coordinate themselves.** The owner is asked only in the cases listed
  in mandate XXI, in one consolidated package with a recommendation.

Existing safety rules stay in force: privacy, lawful basis, consent, protection
of minors, authorization, and the owner's approvals (mandate III, VII, XII, XXI).

---

## 2. THE ELEVEN REDUCTIONS — each is one edge, never the product

| Reduction | What adopting it would require |
|---|---|
| a job board | treating CURRENT DEMAND as the only demand, and vacancies as the only supply-meeting object |
| a recruitment site | collapsing EVIDENCE and EXPERIENCE into a candidate record |
| a staffing marketplace | reading an agency's declared capacity as its need (the market-direction defect) |
| a CV builder | letting the person's own declaration be the only evidence tier |
| a Work Journal | dropping SUPPLY, DEMAND and CAPACITY as first-class nodes |
| a timesheet application | reducing REAL WORK to hours, losing skills, photos and verification state |
| a workforce planner | turning COMMITMENT into PROHIBITION and forecasts into facts |
| an evidence database | removing the paths from evidence to matching and planning |
| a qualification platform | letting a formal requirement be the only route to deployability |
| a booking calendar | making TIME a store instead of a projection |
| an AI chatbot | treating the conversation as the product rather than one universal surface over the graph |

---

## 3. THE EIGHT SEPARATIONS THAT MAY NEVER COLLAPSE

Each has collapsed before in this codebase. They are binding.

| Id | Separation |
|---|---|
| SEP-1 | FACT ≠ DERIVED ≠ FORECAST |
| SEP-2 | COMMITMENT ≠ PROHIBITION |
| SEP-3 | EVIDENCE ≠ VERIFICATION |
| SEP-4 | DEMAND ≠ SUPPLY |
| SEP-5 | IDENTITY ≠ ROLE |
| SEP-6 | DEMONSTRATED CAPABILITY ≠ FORMAL QUALIFICATION ≠ RECOGNISED EQUIVALENCE ≠ VALID CREDENTIAL ≠ MISSING REQUIREMENT |
| SEP-7 | UNKNOWN ≠ ZERO ≠ FAILED ≠ NOT_MEASURED |
| SEP-8 | DATA EXISTS ≠ REACHABLE ≠ VISIBLE ≠ ACTIONABLE ≠ CORRECTLY INTERPRETED |

**SEP-7 and SEP-8 are the two that this repository keeps re-breaking**, in both
directions. An unknown dressed as a zero and a zero dressed as an unknown are
the same defect. A capability recorded as unreachable that is reachable is the
same defect as one recorded as reachable that is not.

---

## 4. THE FOUR PILLARS AND TWELVE ELEMENTS (owner text 2026-07-28, preserved)

The graph in §1.2 is the DOMAIN decomposition. The owner's UX/product
decomposition, unchanged and still binding, is:

**Four pillars:** 1. AI Conversation · 2. Avatar · 3. World Map · 4. Work
Journal. Everything else is an extension of these four.

**Twelve elements:** AI Conversation · User Avatar · Market World Map · Objects
· Organizations · Projects · Teams · Work Journal · Skills · Reputation ·
Documents · Communication.

**Two views, one product — not two products.** Every graph node names its world
element and a guard checks that mapping is real. When a change appears to serve
one decomposition and damage the other, that is the signal to stop, not to pick.

**World Map is a platform, not a screen.** A new object type must be
REGISTERED, never require redesigning the map. *If installing a new object type
requires changing World Map architecture, the architecture is wrong.*

---

## 5. THE FOUR ACTOR CLASSES AND THE SIX JOURNEYS

Person, Company/Employer, Employment Agency and Institution are **one connected
system**, not four products. Cross-actor flows are the point, not an integration.

Six permanent journey contracts, ids fixed forever
(`apps/web/lib/product-gate/journey-register.ts`):

| Id | Chain |
|---|---|
| `J-WORKER-EVIDENCE` | Real work → journal → evidence → verification → living profile → capability |
| `J-COMPANY-EXECUTION` | People → project/site → assignment → capacity → need → supply → execution → report → verified history |
| `J-AGENCY-SUPPLY` | Declare workforce supply → discoverable to authorized demand → demand → match → assignment |
| `J-INSTITUTION-OUTCOME` | Programme → cohort → person → practice/work → evidence → competency → qualification → employer demand → outcome |
| `J-IMPORT-HISTORY` | Source → parse → reconciliation → preview → commit → readback → provenance → reversal |
| `J-TIME-FREEDOM` | Commitment → overlap detection → warning → alternatives → authorized decision → override → audit → actual result → learning |

**A route rendering is not a journey working.** A link claiming `LIVE` whose
capabilities are not live in the capability register fails CI.

---

## 6. PRECEDENCE RULE (binding)

The order below is the document hierarchy of §1.14.1 (owner decision
2026-12-05), with the owner locks and the constitution placed in it. Recorded
owner decisions stand above every document. On safety, the doctrine is a floor
that nothing below or above it overrides. On WHAT the product is, this file
governs. The two never compete: the doctrine says how a change must be safe,
this file says what the product is.

```
0. OWNER DECISIONS                    ← as recorded in COORDINATION_REGISTER
                                        (§1.14.1)

1. PLATFORM_DOCTRINE                  ← supreme for technical/legal SAFETY only
                                        (security, RLS, migrations, evidence,
                                        translations, canonical structures)

2. THIS FILE (OWNER_TARGET_ARCHITECTURE_V1), incl. §1.14 P1–P11
                                      ← WHAT the product is; the entry point

3. The owner locks, all still binding, all detail UNDER this file:
     PRODUCT_UNIVERSE_LOCK_V2 · PRODUCT_VISION_LOCK_V1 ·
     WORLD_STATE_UX_ARCHITECTURE_V1 · ORGANIZATION_ROLE_ORCHESTRATION_V1 ·
     OPPORTUNITY_REALIZATION_LOCK_V1 · UNIFIED_WORLD_MODEL_V1 ·
     OWNER_MASTER_EXECUTION_CONTRACT_2026-09-04

4. PRODUCT_CONSTITUTION               ← axioms A-01..A-14, Product Gate,
                                        §14–17 (the source of §1.2, §3, §5)

5. docs/DECISIONS/*                   ← numbered owner decisions

6. Everything else
```

**How to apply it, in order:**

1. **Safety wins.** If the doctrine forbids it, it does not ship, whatever any
   architecture document says.
2. **This file defines scope.** If a lower document narrows the product below
   §1, this file wins and the lower document is stale — record it in §9.
3. **Breadth wins between concurrent or ambiguous owner texts.** Where an
   older owner requirement is BROADER and no later owner text explicitly
   narrows or withdraws it, the older one stands. Where a newer text is CLEARER
   about the same thing, the newer governs. An explicit later narrowing or
   withdrawal by the owner always prevails, at once (§1.14.1). Nothing
   owner-authored is deleted to resolve a conflict; the superseded text is
   annotated.
4. **Code never redefines an owner decision.** An implementation that
   contradicts §1 is a defect in the implementation, recorded as such — never a
   reason to edit §1.
5. **Missing code never weakens the target.** A node with no capability is a
   gap in §11, not a smaller product.
6. **A genuine owner-policy ambiguity is never resolved by an agent.** It goes
   to §10 and stops there.

---

## 7. THE TWO REVIEW QUESTIONS (binding, unchanged)

Before any significant change, both:

- **(A) Did we break something that worked?**
- **(B) Did we make impossible something the architecture previously allowed?**

A change can pass every test and still fail (B). That is an architecture
regression and it is the one this apparatus exists to catch.

The canonical architecture is the **minimum known possibility space, not its
maximum boundary.**

---

## 8. WHAT IS NOT MACHINE-CHECKABLE (honest limits)

This file is enforced by a guard, and the guard can only check structure: that
the nodes are enumerated, that the registry in §9 matches the filesystem, that
no second file claims to be the entry point.

It **cannot** check that the product actually is this. In particular:

- that a person can complete a journey — only a human walkthrough shows that;
- that a number shown to a user is true;
- that a capability recorded as live is live *for a real person*, not just
  reachable in the import graph;
- whether an owner decision in §10 has been made outside the repository.

**A green suite is TEST_PROVEN and nothing more.** As of 2026-09-14, 17 of 106
registered capabilities are HUMAN_UI_PROVEN.

---

## 9. DOCUMENT REGISTRY — ACTIVE / SUPPORTING / SUPERSEDED

**Nothing is deleted.** Provenance is preserved. This registry exists so that no
second document reads as the canonical architecture.

### ACTIVE — binding, current

| Document | Role |
|---|---|
| **`docs/OWNER_TARGET_ARCHITECTURE_V1.md`** (this file) | **THE architecture. Entry point.** |
| `docs/owner/OWNER_MANDATE_2026-12-10.lt.md` | Owner vision mandate, verbatim (§1.15) |
| `docs/PLATFORM_DOCTRINE.md` | Supreme for technical/legal safety |
| `docs/PRODUCT_CONSTITUTION.md` | Axioms, Product Gate, §14–17 |
| `docs/product/PRODUCT_UNIVERSE_LOCK_V2.md` | World architecture, four pillars |
| `docs/product/PRODUCT_VISION_LOCK_V1.md` | The twelve elements |
| `docs/product/WORLD_STATE_UX_ARCHITECTURE_V1.md` | UX architecture |
| `docs/product/ORGANIZATION_ROLE_ORCHESTRATION_V1.md` | One organization, many roles |
| `docs/product/OPPORTUNITY_REALIZATION_LOCK_V1.md` | Product boundary + flywheel (A-13) |
| `docs/product/UNIFIED_WORLD_MODEL_V1.md` | Canonical world data model |
| `docs/product/OWNER_MASTER_EXECUTION_CONTRACT_2026-09-04.md` | Interaction + execution rules |
| `docs/product/LABOURMARKET_AI_CANONICAL_PRODUCT_VISION.md` | Product scope and reach (LT) |
| `docs/DECISIONS/*.md` | Numbered owner decisions (provisions superseded in part are annotated, see below) |
| `docs/CAPABILITY_INVENTORY.md` | Capability register, human half |
| `docs/launch/DISTRIBUTION_SURFACE_READINESS_2026-09-14.md` | Distribution status (§1.8) |
| `docs/mobile/STORE_RELEASE_READINESS_2026-09-13.md` | Store gates |
| `AGENTS.md`, `CLAUDE.md` | HOW agents work — never WHAT the product is |

### SUPPORTING — still useful, NOT the architecture

| Document | Why it is not canonical | Keep for |
|---|---|---|
| `docs/ARCHITECTURE.md` | Says of itself: *"a navigation and status document, not a replacement… adds no new authority of its own except §5 and §6."* Its §2 graph is **narrower than §1.2** — no agencies, no qualifications, no availability/time/capacity, no countries — and carries `CAPITAL/INVESTORS` and `FUTURE SKILLS`, which appear in no other graph | §5 owner directions (5.1–5.7), §6 extensibility contract, §7 process |
| `docs/ARCHITECTURE_UNIVERSAL_LABOURMARKETAI.md` | 53 lines describing **one vertical** (person → contexts → journal → CV) as though it were the architecture. `CLAUDE.md` named it beside `ARCHITECTURE.md`, creating the two-entry-point problem | The universal-journal direction |
| `docs/handoffs/TASK-ARCH-LABOURMARKETAI-UNIVERSAL-DIRECTION.md` | Strategic context for the above | Rationale |
| `docs/CAPABILITY_INVENTORY.md` §6 snapshot | A dated snapshot, not a target | Reasoning, owner queue |
| `docs/launch/*CHECKPOINT*.md` | Session state, true at their date | Continuity |
| `docs/audits/**` | Point-in-time findings | Evidence |
| `docs/product/*-contract-v1.md` | Feature-level contracts under §1 | Detail |
| `docs/integrations/AI_AGENT_PARTICIPANTS_V1.md` | Coverage and phased plan for §1.13 (AI agents as participants); adds no graph node — agents are a subject KIND on the existing ACTOR model | AGENT-1..4, data minimization §4a, phases P0–P7 |
| `docs/plans/not-implemented-architecture-2026-10-23.md` | Implementation plans for capabilities not built yet (goods purchases + delivery, the cross-border-deals memo, LMC / paid tiers, agents runtime, AI agent providers, voice door, RPL structure, store release); adds no graph node and settles no §10 decision | The exact owner question each plan waits on |
| `docs/design/historical-timesheet-import-v3.md` + `docs/design/historical-timesheet-fixture-v3.md` | A PROPOSED feature design under §1.6 (historical timesheet import, owner rules 2026-09-23); adds no graph node; its migrations are owner-gated. Its v2 commercial expansion (invoices, payments, payroll) is SUPERSEDED by owner decision A | Historical import slices PR-2 to PR-7 |
| `docs/design/ux-system-2026-11/UX_UI_SYSTEM_PROPOSAL_2026-11-03.md` | A PROPOSED UX/UI system (tools, three visual directions, staged plan) under the existing design chain (`docs/DESIGN_SYSTEM.md`); adds no graph node and no second design system; implementation waits for the owner's direction choice | UX/UI stages S0–S7 |
| `docs/AGENT_CHANGE_RULES.md` | HOW agents avoid building a second implementation (owner P0 2026-11-23, #3679); adds no graph node and no coordination system — it uses the capability register, the lane register and the existing PR review | The pre-build Reuse check and the one-owner rule |
| `docs/architecture/PLATFORM_FUNCTION_MAP.md` | Plain-language map of what each user group can do, with the state of each step (owner P0 2026-11-23, #3679 A); a status view, not a target | Owner and newcomer orientation |
| `docs/architecture/TECHNICAL_ARCHITECTURE_MAP.md` | Measured map of routes, modules, MCP/AI, database, identity and reliability (#3679 B); a point-in-time status, not a target | Where code lives; measured reliability |
| `docs/audits/DUPLICATION_AUDIT.md` | Register of confirmed and suspected duplicates with proposals (#3679 C); supersedes the 2026-08-17 freeze register and the canonical-paths audit as registers | The one duplicate register |
| `docs/architecture/SIMPLIFICATION_PLAN.md` | Ordered, phased steps that fold the duplicates into the canonical paths (#3679 E); adds no graph node and decides nothing the owner has not | The simplification order and its guards |

### SUPERSEDED AS ARCHITECTURE — historical evidence only

| Document | Status |
|---|---|
| `LABOURMARKET_AI_PREMIUM_FULL_PROJECT_COMPLETION_MASTER_COMMAND_V2.md` | Root-level, 2013 lines, self-declared *"canonical owner execution command"*, referenced by no instruction file, contains a machine-specific local path. **Historical.** |
| `LABOURMARKET_AI_FUNCTIONAL_COMPLETION_MASTER_REPORT_2026-08-17.md` | Completion report for a train that closed 2026-08-18. **Historical.** |
| `LABOURMARKET_AI_WORK_OS_VECTICUM_COMPLETION_REPORT.md` | Same train, 2026-08-17. **Historical.** |
| `docs/reconciliation/FULL_PRODUCT_RECONCILIATION_2026-09-07.md` | Superseded as reconciliation by this file. |
| Any document asserting a product graph other than §1.2 | Superseded on that point only. |

### SUPERSEDED IN PART — provisions annotated, original text kept (owner decision 2026-12-05)

Each file carries an appended status block that names the exact provisions,
what replaced them and when (§1.14.1). Provisions not named there stay as
they were.

| Document | Status | Superseded provisions → by what, when |
|---|---|---|
| `docs/DECISIONS/0006-profession-specific-journals.md` | SUPERSEDED IN PART | Profession-specific journals and per-family templates → `docs/product/WORK_JOURNAL_UNIVERSAL_MODEL_V1.md` (owner direction 2026-09-11). Feeding OVR / trust scoring → Doctrine §19(a) (owner 2026-06-11) and decision 0025 rule 6 (2026-10-17) |
| `docs/DECISIONS/0009-five-skill-verification-levels.md` | SUPERSEDED IN PART | "Exactly one of five levels" → evidence states kept apart, decision 0023 rule 3 (2026-10-11) and decision 0028 (2026-11-02). OVR / trust scoring by level → Doctrine §19(a) (2026-06-11) and decision 0025 rule 6. Levels 4–5 not implemented (OI-168) |
| `docs/DECISIONS/0012-multi-role-per-user.md` | SUPERSEDED IN PART | "Work identities" vocabulary → §1.4 / SEP-5 (2026-09-14). RLS helpers gating on `active_role` → §1.4 / SEP-5 and migration `20261006100200_employer_authority_not_self_asserted_v1`; remainder open (OI-144) |
| `docs/product/canonical-identity-workspace-contract-v1.md` | SUPPORTING; vocabulary SUPERSEDED IN PART | "Identity" as a name for a workspace mode → SEP-5 (2026-09-14). The work-centre mapping stays |
| `docs/PROJECT_VISION.md` | SUPPORTING; NOT the canonical vision | Its "canonical vision source" banner → `docs/product/LABOURMARKET_AI_CANONICAL_PRODUCT_VISION.md` (vision) and this file (architecture, 2026-09-14). Recorded 2026-12-05 (OI-180) |

### Decision numbering — duplicates and gaps (recorded 2026-12-05, OI-182)

Numbers are never reused and files are never renumbered (links point at
them). A new decision takes the next number after the highest on `main`.

| Number | State |
|---|---|
| 0009 | Two files: `0009-five-skill-verification-levels.md` and `0009-multilingual-answer-engine.md`. Cite with the file name |
| 0010 | Two files: `0010-nine-priority-launch-markets.md` and `0010-owner-migration-decision-package-2026-08-31.md` |
| 0011 | Two files: `0011-ai-agents-deferred-to-m4.md` and `0011-google-oauth-brand-domain-owner-package-2026-08-31.md` |
| 0019, 0031 | No file on `main` |
| 0026 | No file on `main`; named by open draft PR #2463 |

**Rule for the future:** a new architecture direction **extends this file**. It
never spawns a competing one. If a change cannot be expressed as an extension
of §1, that is the signal to raise an owner decision (§10), not to write a
second architecture.

---

## 10. UNRESOLVED OWNER DECISIONS — no agent may settle these

Six carried forward, plus four surfaced by this reconciliation.

*Pointer (SUPPORTING, §9):* the implementation plans that wait on these
decisions, each with its exact owner question, are in
[`docs/plans/not-implemented-architecture-2026-10-23.md`](plans/not-implemented-architecture-2026-10-23.md).

| Id | Decision |
|---|---|
| **PER-11** | Apply a split `external_profiles_v1` carrying only the one table its live UI needs, or retire the section |
| **ORG-2** | Migrate the seven gates to `organization_roles`, or keep the industry lock deliberately |
| ~~**EVID-2**~~ | ✅ **RESOLVED — owner, 2026-11-02 ([decision 0028](DECISIONS/0028-self-declared-and-independently-confirmed-work.md)).** A person may create, correct and confirm their own journal as a lawful personal declaration, with or without a registered employer; what is forbidden is presenting oneself as the independent confirmer. Self-declared and independently confirmed experience stay apart on the Living CV, the same hours are never counted twice, a later-joining employer can confirm earlier declared work with history kept. Institutions (J-12): an authorised teacher / practice supervisor confirms the learner's declared work bound to work, hours, competency and confirmer; no formal qualification without an assessment procedure. One person — one journal — one hours ledger |
| ~~**EVID-6**~~ | ✅ **RESOLVED — applied to production 2026-10-03** (owner-approved RED migration `20261002143000_experience_responses_select_reply_status_v1`, ledger `20261003090939`; read back from production `pg_policies` on 2026-10-03 and again on 2026-11-13). The reply's own moderation state now decides whether the experience's author reads it. *What stayed open under the same id was not a decision but unbuilt wiring:* a dispute could not be decided and a reply could not be published from the product (register row 2.24, PR #3301) |
| **MKT-7** | Two independent owner acts arm real charging — *Pointer:* arming decides **when** money may be taken (G-7 price table, G-8 live keys and approval). **Whether** what is sold pays for itself is recorded in ONE place, [decision 0029](DECISIONS/0029-commercial-sustainability-and-business-health.md): the commercial sustainability principles CSP-001…005, the financial safety rules FSR-001…005, the economic-model fields, the commercial-gate conditions and the business-health metrics, warnings and score (carried from PRs #896, #897 and #895, now closed). All are held by review until a gate is built; nothing there sets a price or arms a payment. |
| **FIN-1** *(new, 2026-11-03)* | **The economic model of what is sold today** ([decision 0029](DECISIONS/0029-commercial-sustainability-and-business-health.md) §8). For each of these, the owner records the owner, unit cost, expected margin and what funds any subsidy: (a) the live Organization plan; (b) the 14-day trial, the 1 € / 30-day pilot pass and the VIP grant of #2474; (c) the **FSR-002 bound for unlimited open positions**, i.e. whether the existing rate limits and intake throttles count as the technical abuse bound or a fair-use ceiling is needed; (d) the free-tier funding statement; (e) whether the one-time pilot-pass payment is an accepted exception to "Stripe sells only subscriptions and LMC top-ups". Not decided by any agent; pricing and payment state unchanged |
| **GOV-1** | Add a READ-ONLY `SUPABASE_DB_URL` GitHub Actions secret. Two live security gates stay inactive without it |
| ~~**ARCH-1**~~ | ✅ **RESOLVED — APPROVED by the owner, 2026-09-14.** INSTITUTIONS, SUPPLY, MATCHING and RECOGNITION/RPL are first-class nodes. All 28 are now in `product-graph.ts` and guarded. The decision was explicitly *architectural/semantic, not authorization to create four duplicate modules, routes, databases or UI sections* — see §1.9 for what that means in practice. |
| ~~**ARCH-2**~~ | ✅ **PRINCIPLE APPROVED, IMPLEMENTATION DEFERRED — owner, 2026-09-14.** The rule is binding now and recorded in **§1.10**. The structure is NOT to be built yet: it lands only when the Institution/RPL end-to-end chain reaches its dependency point, and then through the normal owner schema gate (RED). **No longer a sequencing ambiguity** — RPL is scheduled, not blocked |
| **ARCH-3** *(new)* | **Is zero usage a broken journey?** `EDU-2` is classed BROKEN for zero cohort members while `WRK-6` calls the identical fact *"a human fact and not a code gap"*. One standard must go. Until then, "10 broken links" mixes missing code with missing users and is not a usable backlog number |
| ~~**ARCH-4**~~ | ✅ **APPROVED — owner, 2026-09-14: consent-scoped.** Recorded in **§1.11**. An employer reaches a team's aggregate capability summary only through explicit consent; arbitrary authenticated employers never do. **No longer a sequencing ambiguity** |
| **ARCH-5** *(new)* | **The subject's right to refuse an imported record** (§1.6). A linked person's contest is live (`subject_contest_and_clash_receipt`, RED-4/5); the record stays. Still open: what a person without an account can do. *Pointer:* [decision 0030](DECISIONS/0030-historical-work-experience-records.md) (owner, 2026-11-04): the records stay in use and are not paused for this |
| **ARCH-6** *(new)* | **Distribution scope for mobile.** The phone ships a 6-screen record-and-review slice against 72 web routes. Which further capabilities the native clients must carry before "complete" is a product decision, not a parity gap to close by default |
| **AGENT-1** *(new, 2026-10-13)* | Where an AI agent subject lives (a subject kind on the ACTOR model — recommended, one graph — versus any separate structure), and whether an agent may hold its own sign-in credential or acts only through its operator's grant (recommended: operator's grant only). §1.13 |
| **AGENT-2** *(new, 2026-10-13)* | The human-only eligibility marker on demand: which requirements (physical presence, licence, human qualification) exclude agents, who sets them, and the default when a demand says nothing (recommended: human-only unless digital work is stated). §1.13 |
| **AGENT-3** *(new, 2026-10-13)* | Commercial terms for agent services: how the operator authorizes price and payment, the liability wording on agent listings, spending limits — never an agent-side financial commitment. §1.13 |
| **AGENT-4** *(new, 2026-10-13)* | Compaction and retention for agent records: size caps per record type, volume limits per agent / organization / project, folding periods, and the exempt classes (legal, contractual, security, audit, confirmed experience) — under the existing redact-not-delete rule. §1.13 item 8 |

---

## 11. CURRENT IMPLEMENTATION STATUS — measured, and NOT part of the target

> Nothing in this section may be used to edit §1. It is a snapshot of distance
> from the target, dated 2026-09-14, and it is expected to change.

**Production reality** (`gorgitwvdzxbnaxhrsrw`, read-only SQL, 2026-09-14):
89,021 public vacancies · 81 engagement contexts · 65 journal entries (46 live)
· 57 profiles · 17 organizations · 9 projects · 5 conversations · 2 experience
records · 1 programme · 1 cohort · **0** teams, cohort members, evidence
imports, defects, budgets, procurement inquiries, business trips.

**Node coverage against §1.2** and the corrected completion matrix live in
[`docs/launch/AUDIT_2026-09-14_CORRECTED_vs_OWNER_TARGET.md`](launch/AUDIT_2026-09-14_CORRECTED_vs_OWNER_TARGET.md).

**Verification honesty:** typecheck 0, lint 0 errors, build 0, 22,753 unit
tests passing — and CI has **no database**, so 5 of 95 e2e specs run and the
entire authenticated product has no automated end-to-end proof. 642 of 867
guard files assert over source text without executing product code. A green
suite here means less than it looks like.

---

## 12. PROCESS — what an agent must do before changing anything

1. Read this file.
2. Run `node .github/scripts/product-truth.mjs`.
3. Identify which of the 28 nodes and which of the six journeys the change
   touches.
4. Answer **both** review questions in §7, in writing, in the PR.
5. Check the change against the eleven reductions (§2), the eight
   separations (§3) and the foundational principles P1–P11 (§1.14).
6. If the change needs something in §10, **stop and ask the owner.**
7. If the change cannot be expressed as an extension of §1, **stop and ask** —
   do not write a second architecture.
