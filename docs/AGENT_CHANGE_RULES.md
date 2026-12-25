# Agent change rules — no second implementation of anything

> **SUPPORTING — NOT THE CANONICAL ARCHITECTURE.** The architecture is
> [`docs/OWNER_TARGET_ARCHITECTURE_V1.md`](OWNER_TARGET_ARCHITECTURE_V1.md).
> This file is the binding pre-build check for every agent and every PR. It
> makes `AGENTS.md` → "Before you modify or create a material product
> capability", step 10 ("search for an existing implementation before creating
> a new one"), concrete and reviewable. It is **not** a second coordination
> system: it uses the existing function registers, the existing coordination
> register, the existing reviewers and the existing PR flow.

Owner order 2026-11-23 (P0 architecture audit, issue #3679, item 8): *"Skirtingiems
agentams draudžiama nepriklausomai kurti tos pačios funkcijos, nežinant apie
kitų darbą."*

Read the owner vision mandate first ([§1.15](OWNER_TARGET_ARCHITECTURE_V1.md#115-owner-vision-mandate-owner-text-2026-12-10-binding--target)) and place the change inside it.

Every change grows the existing structure: the crystal growth rule, [§1.15.3](OWNER_TARGET_ARCHITECTURE_V1.md#1153-crystal-growth-owner-directive-2026-12-10).

Before starting or resuming a change, apply the [project-wide work limits and reservation](program/COORDINATION_REGISTER.md#12-claiming-and-project-wide-limits) in the existing coordination register.

## 1. The check, before any new function, page, route, component, navigation, store, API/RPC, SQL function, table, agent tool or AI assistant

| # | Step | Where | What the PR body must show |
|---|---|---|---|
| 1 | Find the function in the registers | `docs/program/FUNCTION_REGISTER.md` (per-function status, owner order 2026-10-28) and `apps/web/lib/product-gate/capability-register.ts` + `docs/CAPABILITY_INVENTORY.md` §6 (machine-checked capabilities); `node .github/scripts/product-truth.mjs` | The function row(s) and capability id(s) touched, or "none — new" |
| 2 | Find similar existing implementations | `git grep` for the user action, route segment, component name, RPC/SQL name and i18n keys; `docs/audits/DUPLICATION_AUDIT.md` and `docs/architecture/TECHNICAL_ARCHITECTURE_MAP.md` (#3679 items C and B; they replace `docs/audits/duplication-freeze-register-2026-08-17.md` as the register, and `docs/architecture/SCHEMA_INVENTORY.md` stays a detail source) | The files found and why each one does or does not fit |
| 3 | Check open PRs and other lanes' work | Open PRs touching the same paths (`gh api --paginate 'repos/<repo>/pulls?state=open&per_page=100'`, then each PR's `/files`), `docs/program/COORDINATION_REGISTER.md` and the active coordination issue (currently #3679; lane register #3265) | The overlapping PRs, or "none found" with the query used |
| 4 | Check approved decisions | `docs/OWNER_TARGET_ARCHITECTURE_V1.md` (first §1.14: the foundational principles P1–P11 with their decisions and the document hierarchy), `docs/DECISIONS/*.md`, `docs/PLATFORM_DOCTRINE.md`; for navigation and pages `docs/design/CAROUSEL_NAVIGATION_SPEC.md` and decision 0034 (one screen per block) | The decision(s) that govern the change |
| 5 | Decide extend vs new | Classification from `AGENTS.md`: `CONNECT` · `FIX` · `EXTEND` · `REPLACE` · `NEW` | The class, and for `EXTEND` the existing module extended |
| 6 | `NEW` only with proof | — | Why each existing implementation from step 2 cannot be extended without degrading UX, architecture or security (decision 0016), and the new row/capability added to the registers **in the same PR** |

A PR that adds a structure of the kinds listed in the heading and has no
completed "Reuse check" section (`.github/pull_request_template.md`) is not
reviewable. R, R2 and R3 answer it with **Blocks merge: yes** until the section
is filled with evidence.

## 2. One owner, one module, one change path

- **One owner per capability during a work window.** The coordinator assigns
  each capability or document to exactly one lane on the active coordination
  issue. Another lane that needs a change there sends it to that owner
  (`send_message`) instead of opening a parallel PR.
- **One module.** A capability has one canonical module; the register's
  `anchors` name it. New surfaces call that module; they do not copy it.
- **One change path.** Code reaches `main` only through a reviewed PR
  (ordinary PRs: the coordinator merges only when the change fits the approved
  product concept, all required checks pass, the required independent review is
  done, no conflicts or review comments are open, nothing duplicates existing
  functionality, and the foundational principles and security mechanisms are
  unchanged; critical changes to architecture, security, access rights, database
  migrations and control mechanisms need the owner's own `owner-approve <sha>`
  comment and, until identity separation (OI-172), the owner's own words in
  chat quoted by the agent; agents never post `owner-*` or slot-granting `WIP:`
  lines; `CLAUDE.md` / `AGENTS.md` "Merge model"). RED remains draft with
  `needs-human-gate`. No direct pushes that
  bypass review, no second branch carrying the same change.
- **Collision rule.** If step 3 finds another open PR on the same capability,
  stop and ask the coordinator which one continues. The other is closed or
  rebased onto it — never merged in parallel.

## 3. Structures that may exist only once

A second instance of any of these is a defect unless an owner decision names
the reason:

| Structure | The one place | Source |
|---|---|---|
| Architecture | `docs/OWNER_TARGET_ARCHITECTURE_V1.md` | CLAUDE.md, ARCH precedence |
| Function status | `docs/program/FUNCTION_REGISTER.md` (per function) with `lib/product-gate/capability-register.ts` + `CAPABILITY_INVENTORY.md` §6 (machine-checked capabilities). Two registers exist today; their reconciliation into one source is REG-1 of `docs/audits/DUPLICATION_AUDIT.md` and open item OI-181 — until it lands, update both | owner order 2026-10-28; AGENTS.md |
| Coordination (who does what) | `docs/program/COORDINATION_REGISTER.md` + the active coordination issue | owner order 2026-10-28 |
| Main navigation | the three-level carousel system in `docs/design/CAROUSEL_NAVIGATION_SPEC.md` | owner design principle, #3679 item 4 |
| Long-term memory / AI context | canonical tables under RLS | decision 0024 |
| A person's professional history | `lib/journal/professional-experience.ts` | decision 0025 |
| Living CV inference | `apps/web/lib/skills/potential-skills.ts` (guarded by `lib/guards/living-cv-potential-inference.test.ts`) | decision 0023 |
| Production acceptance evidence | `docs/qa/PRODUCTION_ACCEPTANCE_MATRIX.md` (#3679 item F, from `docs/qa/LAUNCH_MATRIX_2026-11-23.md`) | #3679 item 10F |
| Duplicate register | `docs/audits/DUPLICATION_AUDIT.md` | #3679 item 10C |
| Foundational principles and the document hierarchy | `docs/OWNER_TARGET_ARCHITECTURE_V1.md` §1.14 | owner decision 2026-12-05 |
| Work and audit findings register | `docs/program/COORDINATION_REGISTER.md` §7 Open items | owner 2026-11-29 and 2026-12-05 |
| Internal authority term | `lib/authority/internal-authority-validity.mjs` | owner P0 2026-10-22 |

## 4. Removing or merging something

Before a PR deletes, merges or changes a shared interface, it proves in its body:

1. **No function is lost** — every caller (import graph, routes, RPC callers,
   MCP tools) is listed and moved or kept.
2. **No data is lost** — no table, column or row loses its reader or writer;
   destructive SQL follows the migration rules in `CLAUDE.md` and is RED.
3. **No access is lost** — every role that reached the function still reaches
   it, and deep links still resolve (redirect if the path moves).
4. **A guard protects it** — a regression test that fails if the removed
   duplicate comes back or the kept path breaks.

A capability that is withdrawn gets a `RETIRED` record in the register; ids are
permanent.

## 5. Reviewer duties

R, R2 and R3 check, on every PR that adds a structure from §1:

- the Reuse check is filled with real paths and queries, not "n/a";
- the class (`CONNECT`/`FIX`/`EXTEND`/`REPLACE`/`NEW`) matches the diff;
- for `NEW`, the register entry is in the diff and the proof in step 6 holds;
- no structure from §3 is duplicated;
- "Functional state" is filled and true when an existing function is removed,
  disabled or newly limited, including limits the gate cannot see.

A missing or false Reuse check is **Blocks merge: yes**.
