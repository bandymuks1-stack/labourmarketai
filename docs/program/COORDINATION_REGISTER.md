# COORDINATION REGISTER — who is doing what, right now

The ONE place where parallel sessions (Claude Code on the owner's computer, cloud
sessions, Codex, manual work) see each other's claims, dependencies, migration and
deploy lanes, and hand-offs. It is shared project data, not one chat's memory.

**What this file is NOT** (it points to these, never copies them):

| Truth | Canonical home |
|---|---|
| **Status of every function (LIVE_VERIFIED / PASS_CI_ONLY / FAIL / BLOCKED / NOT_VERIFIED / NOT_IMPLEMENTED / OPTIONAL_TEST)** | [`FUNCTION_REGISTER.md`](FUNCTION_REGISTER.md) — the ONE per-function register; read before every task |
| What the product is, capability status, broken journeys, open owner decisions | `node .github/scripts/product-truth.mjs` → `docs/CAPABILITY_INVENTORY.md`, `docs/OWNER_TARGET_ARCHITECTURE_V1.md` |
| Which migration is applied in production | `docs/APPLIED_LEDGER.md` + `supabase_migrations.schema_migrations` (match on `name`, never `version`) |
| Owner decisions | `docs/DECISIONS/` |
| What a finished slice proved | `docs/program/AUTONOMOUS_EXECUTION_TRACKER.md` |
| Detailed roadmap waves | owner's private Internal Brain (see `docs/master/LABOURMARKET-EXECUTION-ROADMAP.md`) |

**This repository is public.** Write only: PR/branch/commit ids, session ids, counts,
states. Never e-mail addresses, personal names of real users, secrets, customer data
or private commercial detail.

---

## Claude Code handoff

This is the active handoff for the owner’s November 29 release. Read the release and evidence rows before taking an open PR. The lane and release notes dated November 2–28 below are historical.

### Merges and SQL, 2026-12-24

- **Owner approval in chat, 2026-12-23, evening:** „#3353, #4215 ir #4123 sujungimą bei diegimą nurodytomis versijomis ir keturių #3353 migracijų vykdymą produkcijoje tvirtinu", with `owner-approve` on each exact head.
- **#3353** agency placement terms and partnerships (FN-4.30), public job search in ChatGPT (FN-10.5, carries #4210), worker languages and partial card save (carries #3904): merged as `226bc173`, deployed by 51458819343. The four migrations were applied on 2026-12-24 and read back ([`APPLIED_LEDGER.md`](../APPLIED_LEDGER.md)). For about eight hours the application ran without them. Rule from now on: an additive migration is applied before the merge, any other right around its deploy.
- **#4215** consumer order box, withdrawal and own invoices, all switched off (FN-7.6): merged as `29c3a42b`. **#4123** instructions, assets and leave for every manager of the organization (FN-3.26): merged as `c497f53c`. Both approved heads were first tested as exact trees on current main (drafts #4217 and #4218, closed); deployed by 51542648041.
- **#4216** choices made before a page is active stay in rebuilt parts, and the list of functions open to signed-in people is complete (FN-3.37): merged as `9f882086`, tested tree and parent verified, deployed by 51552197562. A new function for signed-in people must now be listed in `apps/web/lib/security/canonical-authenticated-rpcs.ts`.
- **#3903** the owner's decisions of 2026-12-02 on the referral review (FN-1.12) and every spoken language in the profile, the chat form and the CV reading, named in the reader's language: 183 instead of 12 (FN-2.2): merged as `bfe0812f`, tested tree and parent verified, Codex found nothing on the exact head. Its switches are on, because their SQL was applied with #3353. Deployed by 51563402459, health ok.
- **#4219** a request for housing in the chat opens the one market search narrowed to accommodation (FN-6.22): merged as `942c2e2a`, tested tree and parent verified, Codex found nothing, deployed by 51581345100, checks after the deploy green, health ok.
- **Owner approval in chat, 2026-12-24, evening:** „Tvirtinu" for #4220 (`2c140b09`) with its four migrations and #4225 (`7f4256d9`), with `owner-approve` on each exact head.
- **#4220** goods purchases, services in an organization's name, the outcome of an accepted service request, reads for the vacancy retention purge (FN-6.13, 6.14, 6.21, 6.23, 10.20; replaces #4221 and #4222): the four migrations were applied and read back before the merge ([`APPLIED_LEDGER.md`](../APPLIED_LEDGER.md)); merged as `43404627`, tested tree and parent verified. Not walked in production.
- **#4225** two gate records and a longer time limit for `quality` (FN-13.10, approved): merged as `6204575f`, tested tree and parent verified, deployed by 51665427503.
- **#4223** services card by card on a phone (FN-6.24): merged as `64516010`, tested tree and parent verified, Codex found nothing, deployed by 51671907813. In production `/lt/services` and `/en/services` open on a phone and on a desktop without an error or sideways page scroll; the card row itself waits for the first published services.
- **#4224** Danish as an interface language (FN-8.5), with corrections to the readers of pay, housing, team size and breaks that apply to every language: merged as `e5556dd9`, tested tree and parent verified, Codex found nothing on the exact head, deployed by 51682158633. In production 16 public pages of `/da` open on a phone and on a desktop without an error; the signed-in pages were not walked in Danish. The paid terms stay in English with a Danish note, as in every language but Lithuanian and English.
- **Incident, 2026-12-24, closed:** production was slow and partly unavailable in the early morning because our own automated walks overloaded the database. The owner switched off `launch-readiness-walks`; it stays off. The checked row counts did not change.
- **Production walks of 2026-12-23, all passed unless named:** need draft and chat confirmation 51336660053; profile, CV and history desktop 51338236411, phone 51348405438; fresh activation 51352892116; role routes 51354335654, phone 51358137994; public pages in every language, phone 51365446703; job search desktop 51367628308, phone 51368702750; journal confirmation desktop 51369768416, phone 51371291778; notifications phone 51372881850; orders and bookings desktop 51375946075, phone 51378991801; need intake desktop 51382104483, phone 51387786611 and 51388638586. Mobile surfaces, phone, 51362757613 failed at M-6: the walk itself was wrong, corrected in #4216.
- **Waiting for the owner:** live payments, G-8 steps 5 and 6 (only the owner).

### Commercial launch, merges and SQL, 2026-12-22 afternoon – 2026-12-23

- **Owner decisions in chat:** 2026-12-22: Stripe is ready on the owner's side; every inactive element on the whole platform opens what it shows; pay, start date and countries are edited in place; the choice "per hour / day / month" and "gross / net". 2026-12-23: migration `20261222160000` and the merge and deploy of #4188, #4189, #4192, #4193 („Patvirtinu migracijos 20261222160000 vykdymą ir #4188, #4189, #4192 bei #4193 sujungimą ir diegimą, įvykdžius privalomas saugumo sąlygas"); the commercial launch is the first priority („ŠIANDIENOS PRIORITETAS – KOMERCINIS PALEIDIMAS"), finished with what exists, no rebuilt functions, no new audits; the vision goes on in parallel on the live platform.
- **Merged** (tested tree and squash parent verified for each): #4174 register `58a54d77`; #4182 `036e95cd` and #4183 `7230460e` production walks; #4184 pay, start and countries edited where shown (FN-2.1) `7dbc86cc`; #4185 number fields keep the decimal comma (FN-4.1) `d17ec472`; #4186 (FN-12.6) `39f27a80`; #4190 (FN-2.1) `b0c19b64`; #4191 (FN-4.1) `0c3541bb`; #4188 pay per hour, day or month, gross or net `38127f5f` and #4189 live payments with one server command (FN-7.6) `887cd720`, both with the owner's `owner-approve` on the exact head; #4192 a choice made while the page loads counts (FN-12.6) `e9ce0e46`; #4193 figures open their records (FN-3.1) `2cf2275e`.
- **SQL:** `worker_pay_rate_unit_v1` applied; version and read-back in [`APPLIED_LEDGER.md`](../APPLIED_LEDGER.md).
- **Deploys:** 51041875336 `28668ec8`; 51044181131 `9aabd0d2`; 51051811825 (`58a54d77`) shipped nothing, documents only; 51062072796 `036e95cd`; 51073378007 `7230460e`; 51108659386 `7dbc86cc`; 51124826602 `d17ec472`; 51129082934 `39f27a80`; 51149467269 `b0c19b64`; 51152549197 `0c3541bb`; 51242037827 `38127f5f` (2026-12-23 04:13 UTC, checks after it green); 51244374899 `887cd720`; 51249196305 `e9ce0e46`; 51251215531 `2cf2275e`.
- **Payment rehearsal, 2026-12-23** (real scripts, stand-ins for the services, no real key): the main path works. The points it found were fixed in #4195 before the owner runs the live steps. The first payment comes from the first real customer.
- **Owner decisions in chat, 2026-12-23 (launch):** the first paying customer's name is not a launch condition and the platform accepts any real customer („Pirmojo mokančio kliento pavadinimas nėra komercinio paleidimo sąlyga"); the existing agreements with named partners do not change; the payment chain is checked in TEST and prepared for LIVE, with no fictitious customer or payment; **the FREE plan keeps every function it has** („Draudžiu savavališkai mažinti FREE plano funkcionalumą"), paid plans add value; the order and payment by invoice is checked too; functions already decided earlier are built without asking again.
- **#4195** the first sale made safe and clear (FN-7.6): owner approval of head `494dcc6cc5a592941d3aee938a6523f726814d74` in chat and as `owner-approve`, 2026-12-23 08:18 UTC; merged as `7c06263b`. Deployed 2026-12-23 09:03 UTC (deploy 51289330148); a public walk on phone and desktop showed the four plans in three languages, the paid terms, no dead link and no page error. It closes the points of the rehearsal above. Left for the owner: G-8 steps 5 and 6.
- **Merged 2026-12-23, ordinary changes** (tested tree and squash parent verified for each, evidence in a comment on each pull request): #4197 Next.js 15.5.31 and the packages named by security advisories (FN-9.25) `425e99b1`, contains and closes #4171, deployed 51301775418; #4198 production walk steps for functions not yet proven (FN-3.43) `77313cb7`; #4199 company names on a project, my projects, and the work country's requirements beside offer terms (FN-3.42, 3.41, 6.12) `2fc5bf8e`; #4200 work acceptance act (FN-7.30) `09e6f694`; #4201 dictation in the journal and the chat through the browser (FN-2.30) `3ef4390a`.
- **Merged 2026-12-23, second part** (same evidence rule): #4204 a choice React writes over while attaching (FN-12.6) `8bbce673`; #4205 weekly Eurostat refresh, off until switched on at the server (FN-10.21) `207da3df`; #4206 our own translation engine counts as a provider, needs a host (FN-5.5) `686b9ec6`; #4207 a person's own scheduled reports in one list and from the chat (FN-5.20) `f7de7f67`.
- **Deploys 2026-12-23:** 51306052192 (`77313cb7`) shipped nothing (a network failure before the deploy); 51310522963 deployed `2fc5bf8e` on its second attempt, production checks green; 51314336813 deployed `3ef4390a`; 51319907325 deployed `8bbce673`; 51322852892 deployed `f7de7f67`; 51332262890 deployed `ec7f665d`.
- **A choice lost while a page loads, second case** (FN-12.6): #4192 did not cover a part of the page that React attaches inside the person's own event and renders again at once. Found by the isolated walk of #4194 (`subcontractor-chain`, CR-0c), reproduced in Chromium, fixed in #4204. A choice in a part whose elements React builds anew is still lost.
- **Owner decision in chat, 2026-12-23, 11:20 UTC:** the technical privacy and security fixes and the migrations of #4203 (head `ed90bd4d`) are approved, and the part the lawyer has not confirmed, handing over contact details, is separated and not activated („Teisininko dar nepatvirtintą kontaktų perdavimo funkcionalumo dalį atskirkite ir neaktyvuokite, kol neįvykdytos teisinės sąlygos"). Done: #4202 carries that version without the contact part; #4203 is a draft on hold and `20261223090000` is not applied.
- **#4202** need draft per organization (FN-4.1), team lead, roles in a team and a person's role on a project (FN-3.37, 3.38, 3.40): approved in chat („Patvirtinu #4202") and with `owner-approve` on head `cafd18bb`; merged as `ec7f665d`, tested tree and parent verified; deployed by 51332262890, checks after the deploy green, signed in too; both migrations applied and read back ([`APPLIED_LEDGER.md`](../APPLIED_LEDGER.md)). #4194 is closed as contained in it. Not walked in production yet.
- **Waiting for the owner:** live payments, G-8 steps 5 and 6 (only the owner). #4210 and #3353 were approved and merged later that day, see 2026-12-24.
- **Production walk 51239090723** (brigade-formation, desktop, `0c3541bb`): 17 of 22 passed; B2B-7 failed because a project was chosen before the page became active. #4192 fixes that kind of loss and is deployed (51249196305); the walk has not been repeated yet.
- **Open rows of the function register, read against `887cd720` on 2026-12-23** (code and earlier runs, not a new walk): of 86 open rows 5 need no more code but are not proven in production (2.27, 7.12, 7.13, 9.16, 9.17), 38 are built and wait for a switch or a walk, 28 need work (about 72 PRs), 15 are postponed or replaced by an owner decision.

### Merges, SQL and production result, 2026-12-21 evening – 2026-12-22

- **Owner decisions in chat, 2026-12-22:** merge of #4158, #4065, #2441, #4176, #4064 when the current SHAs match the independently reviewed versions; six migrations in production; merge and deploy of #4178, #4179, #4180, #4181, #4174, #4175, #4177 after required checks and independent review; "Darbų eilės administraciniai apribojimai neturi stabdyti projekto vystymo" with the order to repair the reservation mechanism; #4055 approved separately, first as `625d1fde`, then as `083664cc` („Patvirtinu #4055 sujungimą su nauja versija").
- **Merged** (tested tree and squash parent verified for each):
  - Critical, each with the owner's own `owner-approve` comment on the exact head: #4158 access checks keep their plan (FN-13.4) `d7ed12c5`; #4065 a worker can forbid an agency to propose them (OI-198), with #3980 inside it, `dd70e6b6`; #2441 live payments need the owner's second act, plan paid by invoice (OI-63) `7e5000e3`; #4176 a deploy that never reached the VPS is re-run (FN-13.1) `2204e642`; #4064 nobody agrees to terms or a crew they were not shown (OI-195) `061138df`; #4055 an open PR reserves itself (FN-13.14) `dd944649`.
  - Ordinary: #4166 (FN-2.4) `2332fef8`; #4165 (FN-12.1) `88e4884a`; #4181 (FN-3.1) `de9304fa`; #4175 (FN-4.4) `207aa930`; #4179 order request on the paid plans (FN-7.1) `e4c33040`; #4178 worker hours as CSV and Excel (FN-2.34) `cda4f00c`; #4180 signed-in screens lead to the next step (FN-7.15) `28668ec8`; #4177 dependency security updates (FN-13.10) `9aabd0d2`.
  - Merged on 2026-12-21 and not recorded here before: #4156 register `9bd6838a`; #4157 (FN-4.4) `f3ee583f`; #4160 (FN-12.6) `92496c9e`; #4161 (FN-2.1) `2074311d`; #4162 (FN-2.4) `0b6d1c16`; #4163 (FN-3.36) `42c76377`; #4164 (FN-12.6) `381cebfb`; #4167 (FN-3.2) `2fc30188`; #4169 (FN-3.2) `8e3ec00e`.
  - #4176 was merged with `architecture-protection` red at the work-queue step only (no register claim; its protected-paths step passed), on the owner's order above. #3980 is closed as contained in #4065.
- **SQL:** all six approved migrations are applied; versions and read-back are in [`APPLIED_LEDGER.md`](../APPLIED_LEDGER.md). `live_payments_enabled` stays `false`.
- **Work queue (#4055):** an open PR from a branch of this repository with one free `Work item:` needs no register claim. #4178 passed this way at 09:27 UTC; the queue read 7/20 instead of 18/20. A PR opened before a critical merge must bring current `main` into its branch, otherwise the already merged protected files still count in its diff. Claims of merged PRs hold nothing; a dispatcher still finishes their records (#4158, #4165, #4166, #4065, #2441, #4064, #4055, and #3980, closed).
- **Deploys:** runs 50903582718 (both tries, 2026-12-21) and 50930563695 (2026-12-22 00:17 UTC) failed on SSH timeouts; run 50995096017 (`e4c33040`) failed on three SSH timeouts and shipped nothing; 51009189584 shipped `d7ed12c5`, 51013747313 `dd70e6b6`, 51022597302 `7e5000e3`, 51025281840 `dd944649` and 51032954088 `cda4f00c` (served at 10:55 UTC 2026-12-22), each with green checks after it. The last two failed at the first try and were re-run by the workflow of #4176. In the 43 deploy tries from 2026-12-20 00:00 to 2026-12-22 10:39 UTC, 9 of 11 from GitHub runners in AWS `us-west-2` timed out on port 22 (runs 50583601924 and 50618228962 connected), against 2 of 32 from Azure. The cause is not known. #4180 and #4177 were merged after that: check that production serves `9aabd0d2` or later.
- **Apply timing, for the next time:** the two migrations of #4065 were applied about 50 minutes before the build with #4065 was served, not right before it: the deploy run listed main's newest commit, but it shipped the older commit whose Quality Gates run had triggered it. Read the commit of the triggering Quality Gates run, not `head_sha` of the deploy run.
- **Swedish vacancy import** (#4175): the 2026-12-22 morning run accepted 3,829 ads and moved its cursor by one day to 2026-12-19; it had about three days left to catch up.
- **Open, for the next executor (Claude Code or Codex):**
  - Revenue (OI-63, FN-7.15): the code and SQL are live. The owner's steps remain: G-8 in [the payment gate document](../human-gates/payments-price-table-gate.md), in its order, ending with one real purchase and its refund. The paid terms `2026-12-10.v4` have been public on `/legal/terms` since #4048 `d309eb21`; the owner approved that text in chat on 2026-12-22, together with the VAT fact: „Patvirtinu mokamų paslaugų sąlygų 4 versiją (2026-12-10.v4)  lietuvos pvm registracija yra nonstopo". No lawyer has reviewed it. `PAID_TERMS_STATUS` is `approved`, so the terms no longer hold back live orders; the live switch does. No agent switches live payments on without a separate owner permission. Orders by invoice are live but not walked in production (`docs/launch/manual-paid-launch-runbook.md`).
  - Browser walks not done: the agency ban, two companies confirming terms, the invoice plan, the order request, the Excel export.
  - Parked: #2993. Merged since: #3353 (2026-12-23), #4123 and #3903 (2026-12-24). Dependabot #4097, #4098 and #4172 are contained in #4177 (same versions on `main`).

### Merges, SQL and production result, 2026-12-19 21:00 UTC – 2026-12-21

- **Merged** (owner approval by PR number in chat; squash commits):
  - Projects and people: #4128 move simulation from the personal workspace (FN-3.14) `2d1f2de7`; #4134 a person who belongs to an assigned team is not moved alone (FN-3.6) `bb8465dc`; #4138 a team's work over a period, two teams beside one need (FN-3.7) `5a31f478`; #4149 the project square moves people and teams (FN-3.2) `14d5e0f2`.
  - Hours: #4130 every count reads the one hours ledger (FN-2.4) `55d54a62`; #4131 work without a duration is never shown as 0 h (FN-3.43) `fa61ee09`; #4137 a manager records a crew member's hours in conversation (FN-2.23) `d6e7c495`.
  - Conversation, map and Context Panel: #4129 `f0aac35d` and #4139 `726e8bef` (map from the conversation, FN-12.1); #4140 six more chat actions on one confirmation card (FN-5.1) `b334e5de`; #4136 vision surfaces open the work they name (FN-11.3) `9e2d38c2`; #4133 vacancy (FN-4.3) `b597c05f` and #4141 person and need (FN-12.1) `f597504c` open in the Context Panel.
  - No explanatory text: #4142 public pages (FN-4.4) `228202b3`; #4144 person workspace (FN-2.1) `29c41c64`; #4145 organization workspace (FN-3.1) `96c962cc`; #4150 each function explains itself by design (FN-2.1) `eba711ec`.
  - Achievements, divisions, leagues: #4146 decision 0035 (FN-13.12) `f9425245`; #4148 achievements from recorded work (FN-2.8) `931ad8bc`; #4151 divisions per kind of work and the organization's league (FN-12.6) `bc02b5fc`.
  - Checks and register: #4135 the register executor heals a crossed write (FN-13.10) `671a2d51`; #4143 one-PR waiver for #4142 (FN-13.10) `d2be0631`; #4147 (FN-13.3) `60e4487e` and #4153 (FN-13.11) `e3ad14b1` test-only.
- **#4149:** independent review and PostgreSQL 16 check by Codex; owner comment `owner-approve 606a255f8ccd3ec5c7fa7ae63b47d709dd20928a`; merged by `labourmarketai-codex[bot]`. SQL applied 2026-12-21 10:10:49 UTC (ledger version `20261221101049`; details in [`APPLIED_LEDGER.md`](../APPLIED_LEDGER.md)). The synthetic production database check passed. **Open:** the browser step 14b of brigade-formation is not verified.
- **Owner rule, 2026-12-20 (binding, whole platform):** no additional explanations, instructions or explanatory texts are brought back or created. When a user would need an explanation, fix the function, its design, name or logic. Remove repeated labels and never lift them above the list of ads.
- **Deploy:** at 2026-12-21 10:22 UTC production served `14d5e0f2` (deploy-vps 50773142016, `/api/health`).
- **Production walk of `bc02b5fc`** (role routes, run 50689496784, 2026-12-21 01:56–02:08 UTC): 11 passed, 2 skipped, 4 failed (#4083, #4084, #4086, #4087). All four failed on "The signed-in route timed out" (15 s) between 02:05 and 02:07; the same roles' routes had opened minutes earlier. The cause is not established. The walk of `14d5e0f2` is run 50770818197.
- **#4155** (one-PR waiver for #4152, FN-13.10): owner chat approval 2026-12-21 „patvirtinu ir merge #4155 08bffc92, merge #4152“, comment `owner-approve 08bffc925bf659ad141c665d39405ff66547da50`, merged `024849c4`, tree equal to the tested merge. #4152 (/jobs behaviour, FN-4.4), head `9f34cd4d`, merged after it `f104d14f`, tree equal to the tested merge.

### Merges, production result and register executor activation, 2026-12-19 UTC

- **Merged** (owner approval by PR number in chat; `quality` and `migration-safety` read on the merge of each head into live `main`; squash parent and tree verified): #4112 projects on the company CV open in their workspace `1c8166a4`; #4113 a project opens from the world map in its own workspace `81414f89`; #4114 the Living CV shows the whole work history `e7f0f4b1`; #4119 map time layer (FN-12.1) `b2919124`; #4118 move simulation (FN-3.14) `923b27ca`; #4121 career universe, neighbouring professions (FN-11.3) `fa81baf6`; #4120 the person card turns over to the work record (FN-2.4) `beb28381`; #4122 project team by stage with the shared identity card (FN-3.43) `da863a90`; #4124 personal home identity (FN-4.3) `2cb6948d`; #4126 register executor bootstrap state with two separate agent dispatchers (FN-13.10) `37da5978`.
- **Agent identities (OI-172):** from 2026-12-19 pushes, PR writes and merges of the coordinator session go through `labourmarketai-claude[bot]`; Codex uses `labourmarketai-codex[bot]`. The owner's account is no longer used for them.
- **Owner approval of #4126** (critical: `.github/protected-paths.json`): the owner was away from the computer and wrote in chat „Bliam aš ne prie kompo privalot padaryti patys - leidimą duodu“, then „merge #4126“ after the coordinator named the head and the two actions. On that instruction the coordinator session pressed "Comment" on the prepared line `owner-approve e911fab5b8bae29ed05f041f4e22844e0e4b8234` (comment 7870488346) and "Ready for review" in the owner's browser. The PR body records the same.
- **Production walk, desktop, owner's browser, read-only** (phone width could not be opened from this machine; it is CI-tested only):
  - `b2919124`: the map time layer switches All time / Past / Now / Planned / Time unknown and keeps `?layer=projects&when=` in the address.
  - `923b27ca`: the move simulation loads projects in an organization workspace, excludes the source from destinations, says when a project is empty and shows before/after with "nothing was changed"; no move was confirmed.
  - `beb28381`: "Neighbouring professions" on `/dashboard/profile?tab=direction` shows real data with the evidence states apart.
  - `da863a90`: the project team view shows people on the shared card, the person panel opens with recorded and confirmed hours, plan, absence and readiness; the person card turns over to the work record and back.
- **Defects found in that walk** (fixes prepared, not merged): with the personal workspace active the move simulation answers "Choose a company workspace." with a retry that cannot succeed (`fix/cc/move-simulation-workspace`); entries that state no duration read as "0 h" on the card's work record and in the project team view (`fix/cc/untimed-work-not-zero-hours`).
- **Deploy:** `da863a90` deployed (deploy-vps 50504592608). The deploy of `2cb6948d` failed (50507588889): three SSH connections to the VPS timed out before the receiver started, nothing was shipped, no freeze was opened. Production kept `da863a90` until the next successful deploy.
- **Register executor (FN-13.10), three steps:** A = #4126 (merged: `enabled:false`, `bootstrap:true`, two bot dispatchers). B = one `bootstrap` dispatch of `wip-executor.yml` by the Claude dispatcher; the `lm-wip-executor` App posts the first signed register comment. C = the PR that sets `commentId`, removes `bootstrap` and sets `enabled:true`; it needs the owner's approval of its exact head. Until C is merged the legacy register comment 7458677244 on #3265 stays the source of claims and its non-DONE lines are not changed between B and C.
- **Deploy of `37da5978`:** its first deploy (50524776254) failed the same way as that of `2cb6948d` (three SSH timeouts, nothing shipped, no freeze). The read-only `vps-status` run 50528072282 then reached the server (healthy, no restarts, serving `da863a90`), and the ordinary re-run of the failed deploy succeeded, with smoke, signed-in and report checks. Production serves `37da5978` (#4124 and #4126). Both runs were started from the owner's account, because the agent identity cannot dispatch deploy workflows.
- **Step B done, 2026-12-19:** the owner told the coordinator session in chat to press confirmations on the owner's behalf („aš tau pasakiau kad leidžiu paspausti visus patvirtinumus už mane kad nestovėtumėt vietoj“); the session saved the prepared legacy register text in comment 7458677244 (finished lines marked DONE, bindings corrected, #4127–#4131 claimed; saved 19:22:13Z). `labourmarketai-claude[bot]` then dispatched `bootstrap` (run 50529510365); `lm-wip-executor[bot]` posted and verified comment 7873288875, revision `ab18c871d2c75d22c9ee6f9244d6917cb5e052de8335146e9696efc0a715056e`. `activationPreflight` on a fresh export with the enabling configuration: 18 claims, 7 active, 18 matched, no holds, queue 17/20.
- **Step C = this change:** `commentId` 7873288875, `bootstrap` removed, `enabled: true`. From its merge both gates read only the App's signed comment; claims are reserved, bound and released through `wip-executor.yml` by the two agent identities, and the legacy comment is not edited any more. Open after the merge: move the remaining claims as PRs merge, and record here the first `finish` done by the executor.

### Parked-PR realization audit and owner order, 2026-12-09

The owner ordered a read-only audit of every parked PR (cloud session, 2026-12-09, against main `68df75fda`). The full text of this section is the canonical copy of that audit; it covers the 50 parked PRs and #3657.

**Result:**
- No parked PR is already realized on main, so none can be closed as done.
- No migration from any parked PR is in `APPLIED_LEDGER.md`.
- Every parked migration needs a new version later than `20261209120000` before it can be applied.
- Where `FUNCTION_REGISTER.md` shows a row as LIVE_VERIFIED, that covers only what main does today, never the parked change.
- Security rows here say only that an item is open; the detail stays in the private store.

**Owner order, 2026-12-09 (binding):**
- Keep **need** and **merge readiness** apart.
- Prepare #4017 and #3980 first. Each gets current SQL, migration-safety, main compatibility, regression tests and a rollback plan. No SQL is applied.
- Prepare #2993 for final SQL approval without changing its approved scope.
- Raise #3208 to P1: the system may never store, on a company's behalf, answers the company did not give.
- Reconcile #3320 and #3230 into one notification and alert mechanism.
- Resume #3221 and #2996 only from their verified PR heads, `4a3e2f71d` and `9b6c3c8a6`. Their branches now hold other work, which is kept.
- Give #3924, the dependency and CI updates, #3903 and #3307 to free agents.
- **At most 20 open PRs and 10 active work items** across all agents and sessions (owner, 2026-12-09). Apply the counting rules in §1.2. No parallel branches and no duplicate work.
- Do not stop the payment chain. Keep slots for critical security fixes.
- One consolidated SQL approval packet, with a separate decision, risk and apply order per PR. It is below.
- Merges, SQL migrations and production deploys happen only with a separate owner approval.

**Owner rule, 2026-12-09 (binding for every agent and every future PR merge):** when PRs are merged or reconciled, duplicated code, tables, APIs and processes may be removed, but no owner-approved user functionality may be lost. Apply this on your own to every similar case, without asking the owner again.

**Owner decision, 2026-12-09 — #3320 + #3230:** both functions are kept in one shared notification mechanism. The mechanism has:
- alerts to every administrator with the matching rights and responsibility (not one mailbox);
- immediate alerts for new company needs, company-profile claim requests and company verification requests;
- a reminder at 24 h and an escalation at 48 h while the item is unresolved;
- no duplicate alert to the same recipient, and reminders stop once the item is resolved;
- one delivery ledger, one recipient resolution and one cron sweep;
- cron enabled as part of the shared deployment.

**Owner directive, 2026-12-09 (later the same day, binding):** finish the project now — no artificial blockers, no re-raised settled questions; check decisions, documents and permissions before asking; merge and deploy under the approval rules in force; the coordinator organizes all agents. Recorded in `AGENTS.md` § Finish the platform. **NAV source permission is obtained**: keep NAV in #2993, no further approval. Owner decisions of the same day: #4017 fixes all four remaining access gaps in the same PR; #3980 fixes the company-side status display in the same PR; the agency page's unproven claims are corrected (inside #3307 unless scope requires a separate PR); #4042–#4047 close as integrated only after #4056 is merged with all their functionality kept.

**Technical dependencies kept (not lost):** unpdf 1.9.1 (#4031) needs CI on Node 22 (`.nvmrc` and 16 workflows are on Node 20; production already runs Node 22); react-native-reanimated 4.8.1 (#4033) needs the Expo SDK / react-native 0.87+ and worklets 0.14 upgrade. The other six bumps are on `chore/cc/deps-ci-batch-2026-12`. **#3903 activation plan:** both migrations of #3904 are applied and listed in `APPLIED_LEDGER.md` (2026-12-24); #3903 turns both switches on; then walk the referral journey.

**Legend.**
- Need:
  - **N**: still needed, not on main.
  - **F**: folded into another open PR.
  - **P**: partly on main.
- Readiness:
  - **R1**: GREEN, ready for an owner merge decision.
  - **R2**: needs an owner SQL decision (RED).
  - **R3**: needs an owner product, legal, billing or outreach decision.
  - **R4**: needs rework before any decision.
  - **R5**: dependency bump to redo on current main.

| PR | Topic | Need | Readiness | Priority | Next step |
|---|---|---|---|---|---|
| #4017 | Organization membership end | merged as `c2e357a43` 2026-12-16 | done | P0 | Done: SQL applied 2026-12-21 |
| #3980 | Withdrawn interest refused on every offer and accept path; neutral wording (FN-4.16) | F (in #4065) | applied 2026-12-22 | P0 | SQL packet item 2 |
| #3208 | Company-need intake: an answer not given stays unknown | N | R2 (being prepared) | P1 (raised) | SQL packet item 3 |
| #2993 | Country and city for signed-out job visitors (scope approved 2026-11-03) | N | R2 (being prepared) | P1 | SQL packet item 4 |
| #2440 | Assistant transcript hardening (security item open) | N | R2 | P1 | Re-stamp, then the SQL packet |
| #3987 | Live ad shown as closed after a failed member read | N | R3 (scoped product-gate waiver; no SQL) | P1 | Owner waiver |
| #3214 | Signed-in company search: archived hidden, unconfirmed marked (D2) | N | R2 (the app can ship first on the v1 fallback) | P1 | SQL packet |
| #4004 | Country-requirements reading (walk C-5) | N | R3 (path A/B/C and processor terms) | P1 | Owner decision 0035 |
| #3651 (incl. #3649) | Agencies propose candidates on open needs | N | R2 (two files; #3649 first) | P1 | Coordinator queue item 2 |
| #3320 + #3230 | Company e-mails, request alerts, operator escalation | N | R4 (being merged into one mechanism on #3320's branch; #3230 superseded) | P1 | Then R2 |
| #3626 | Respectful address in consent texts (lt, nl, pl) | N | R3 (owner and legal) | P1 | Before #3232 |
| #3296 | Login form in server HTML | N | R3 (auth surface) | P1 | Owner approval |
| `feat/cc/team-and-project-roles` (#4202; replaces #3912 and #3295) | Team lead, team roles, project role (3.37, 3.38, 3.40) | N | R2 (decision taken 2026-11-30, item 12) | P1 | Merged 2026-12-23 as `ec7f665d`, both migrations applied; walk due |
| #3904 | Spoken languages beyond the interface locales; partial work-card stamp | N | R2 (two separate decisions) | P1 | Unblocks #3903's switches |
| #3903 | Referral review decisions of 2026-12-02 | N | R1 | P1 | Merged 2026-12-24 as `bfe0812f`, switches on (SQL applied with #3353); production walk due |
| #3906 | Agency offer progress speed | N | R2 | P1 | SQL packet |
| #3956 | `workers_select` own row first (speed; access unchanged) | N | R2 | P1 | SQL packet |
| #3991/#3992 | Recipient's view of the initiator's professional profile | N | R2 | P2 | — |
| #4021 | Same-day experience classification | N | R3 (rules, OI-146–148) | P2 | — |
| #4020 | Competence registry directions | N | R2 | P2 | — |
| #3307 | Audience pages for education and service providers | N | R4 (copy re-cut for decisions 0032 and 0034, in progress), then owner approval of the head SHA | P2 | — |
| #3353 | Agency placement terms and commissions (4.30) | N | R2 and security proof | P2 | Merged 2026-12-23 as `226bc173`, four migrations applied 2026-12-24; walk due |
| #3256 | Unconfirmed companies' needs public only by consent | N | R4 (one push), then R2 | P2 | — |
| #3270 | Organization Quick Access on home | N | R3 (visual) | P2 | Refresh the stale row at "Inventory of all earlier work" |
| #3604 | RLS worker-lookup policies (speed) | N | R2 | P2 | #3019 is obsolete |
| #3959 | Batch read of received team offers (speed) | N | R2 | P2 | — |
| #3958 | Employer review queue (speed) | N | R2 | P2 | — |
| #3924 | Shared anonymous job preview cache (FN-4.4) | N | R1 (being refreshed) | P2 | Merge decision |
| #3226 | Chat-message e-mail on by default, with opt-out | N | R3 (live outreach) | P2 | Retarget to main |
| #3221 | Public job search through the ChatGPT door (10.5) | N | R3 (anonymous access) | P2 | Resume from `4a3e2f71d`; #3222 follows |
| #2996 | Sitemap keyset paging, plus IDX-12 lastmod | N | R2 | P2 | Resume from `9b6c3c8a6` |
| #2747 | Free workers discoverable by default | N | R3 (legal basis) | P2 | — |
| #1577 | Office professions in the catalogue | N | R2 (catalogue data) | P2 | Compare with OI-73 |
| #3657 | Provider-side need pseudonyms and pre-offer messaging | N | R4 (rewrite on current bodies; decision 0033) | P2 | — |
| #2704 | Organization invoices in account billing | F (in #4056) | — | P2 | Lands with the payment chain |
| #2682 | Pilot-pass display | F (in #4056, resolved toward main) | — | P3 | Lands with the payment chain |
| #3939 | Roster photos in one call | N | R2 | P3 | — |
| #3918 | Danish legal texts (`da` activated 2026-12-24; the texts of #4208 are not read by a lawyer) | N | R1, then legal review | P3 | — |
| #3893 | `uk` in company-need intake | N | Held: applies together with `uk` activation | P3 | — |
| #3232 | Swedish consent texts (sv inactive) | N | R2 | P3 | After #3626 |
| #3347 | Design: public programme catalogue | N | R1 (docs) and security review | P3 | — |
| #2471 | External-profile disclosure through the per-company grant | N | R2 and consent copy | P3 | — |
| #4029, #1620, #3883, #4031, #4034, #4030, #4033, #4032 | pnpm/action-setup, upload-artifact, codeql, unpdf, mammoth, prettier, reanimated, expo-system-ui | N | R5 (one dependency batch on current main; #4033 needs a mobile build) | P3 | — |

**Open-PR cap.** #4056 contains #4042–#4047, and each of their heads is an ancestor of #4056. Once #4056 is the reviewed head, those six PRs are superseded.

**Sequencing:**
1. #3626, then #3232.
2. #3649's SQL, then #3651.
3. #3904's SQL, then #3903's switches.
4. #2471, then #3232, then #3980, in DB-function order.
5. #3230 folded into #3320.

#### SQL approval packet (one decision per PR; nothing applied as of 2026-12-09, item 1 applied 2026-12-21, item 2 applied 2026-12-22)

Apply order, each item only after its own owner approval:
1. Via `apply_migration` only.
2. Code first where the item says so.
3. One production DB change at a time (§1.6).

Each item is on its original PR branch; the PR stays closed until the owner decides. sha256 values are prefixes; full values are in each file's PR body when reopened. "Checks" = typecheck, lint, migration-safety and the relevant vitest suites on that head, run locally by the cloud session on 2026-12-09.

| # | PR, branch head | Migration and rollback (sha256) | What it changes | Risk | Checks | Apply order | Owner decision |
|---|---|---|---|---|---|---|---|
| 1 | #4017, `fix/cc/revoked-manager-access` `d46c284fc` | `20261210090000_end_org_membership_closes_governance_membership_v1` (`093ffa2e2ff05671`); `.down.sql` (`0069153a3f6c7d44`) | Eight existing functions get new bodies; signatures and grants unchanged; no table, policy or row change; history end-dated, never deleted | RED (auth core; security item open) | Pass, except the SQL regression and race tests on this head: they need a `signup-isolated` run (PR open, or an owner dispatch) and owner sign-off of the changed protected files | 1 | approved in chat and APPLIED 2026-12-21, ledger `20261221212440`; the final file (sha256 `5e2b02dd29621bcc`, rollback `26699d5f5c3032a5`) is wider than the draft in this row: 12 existing functions, 1 new internal function and the read side of 4 `lmc_*` policies, see docs/APPLIED_LEDGER.md |
| 2 | #3980, `fix/cc/booking-rpc-refuses-withdrawn` `b03e24f13` | `20261210091000_proposal_paths_refuse_withdrawn_interest_v1` (`2ebf01ac75567db1`); `.down.sql` (`baff5925cd860978`) | Nine existing SECURITY DEFINER functions refuse every offer and accept path after a withdrawal, and reopen on re-interest; neutral wording in 12 locales; no table, policy or row change | RED | Pass: regression 13/13 and race 8/8 on a local replay of main; the full-project lint and build not run. Before apply: a read-only md5 read of the nine functions in production | 2 | applied 2026-12-22 from the text merged in #4065 (ledger 20261222082238, SHA-256 `4db3cccd…`, not the draft hash in this row); open questions: the company still sees "Withdrawn" in its interest list (outside this PR), and whether the contact grant stays limited to the need context |
| 3 | #3208, `fix/cc/intake-unknown-not-default` `65040445c` | `20261210093000_company_need_intake_unknown_not_default_v1` (`a3efb61bb06f41cf`); `.down.sql` (`7470cfd0c17a7a8a`) | The public intake RPC, form, action and AI draft keep an unanswered field unknown | RED | Pass (targeted suites; build not run locally) | 3; before #3893 | pending |
| 4 | #2993, `feat/cc/public-vacancy-location` `86be2828e` | `20261210092000_public_vacancy_locations_v1` (`9aeb1eaf722fe09e`); `.down.sql` (`fd730ae7c70562ea`) | One new anonymous read function: id, country and city only, live public vacancies only, at most 50 ids per call; nothing else changes | RED (4 findings: anon grant, SECURITY DEFINER, grant/revoke; needs `@human-gate-approved` once approved) | Pass; migration-safety RED as expected | 4 | pending; scope approved 2026-11-03; source licence acceptance to confirm before apply; showing the location needs its own waiver |
| 5 | #3320 (absorbs #3230), `feat/cc/lane-n-registration-emails` `ed9c5e7a8` | `20261210094000_platform_email_deliveries_v1` (`0bbd704f8e99e779`); `.down.sql` (`812d56f267ca2f7f`) | One delivery ledger table (RLS on, service role only), two nullable intake columns, column-level reads for the service role; writes no data | RED | Pass (full guard suite on `ccc14905e`, targeted suites on `ed9c5e7a8`) | 5 | pending |
| 6 | #3320, same head | `20261210095000_operator_alert_reads_v1` (`845f989107b44fdc`); `.down.sql` (`1ae981f5603fffa1`) | Two read-only functions for the service role only: waiting applications and entitled alert recipients | RED | Pass | 6, after 5; then install the `platform-emails` cron line (runbook §5, §7) | pending |

Rollback order is the reverse of apply order. Each down file refuses when its preconditions fail. Every other R2 row above enters this packet in its priority order once it is re-stamped.

### Handoff from the owner's local Claude Code to Codex, 2026-12-05

The owner ordered Codex to take over every open task without duplicating work. This section is the single source for that takeover. Production state did not change after build `fb32d1ba` (2026-12-04); nothing below is merged or applied. No PR may be merged and no migration applied without the owner's approval naming the PR number in chat.

**Before touching a branch:** run `git worktree list`. Two Claude Code agents may still be finishing a round. Do not edit a branch while its worktree exists or its PR body lacks the round named below. When the worktree is gone and the round section is in the PR body, the branch is free.

| Branch / worktree possibly still active | PR | Round finishing | Free when |
|---|---|---|---|
| `fix/cc/registration-continuity` (`registration-continuity`) | #4003 | round 30 + owner-ordered full invitation lifecycle verification | PR body has "Review round 30" and a "Lifecycle verification" table |
| `fix/cc/signup-completed-telemetry` (`signup-completed-telemetry`) and `feat/cc/competence-registry-directions` (`competence-registry`) | #4001, #4020 | #4001 round 26, #4020 round 3 | PR bodies have those round sections |

#### Open PRs taken over (state at handoff)

| PR | Head | Class | State | Next step for Codex |
|---|---|---|---|---|
| #4003 registration continuity (90-day revival) | 5b1972d8d (+ round 30 pending) | RED, draft | 30 Codex rounds; scratch-PG suite and concurrency in PR body | Independent Codex review of the latest head after the lifecycle verification; then a residual-risk assessment for the owner. Open owner decision: Google proof branch (options A/B/C, details in the private record). |
| #4001 signup_completed once per account | 65ae43228 → round 26 pending | RED, draft | Depends on #4003 trigger and on #4015 | Review latest head. Owner items listed in its PR body ("What the owner must approve"). Merge order: #4003 → #4015 → main into #4001 → #4001. |
| #4015 storage notice for #4001 markers | 74c5bf1a5 | legal text, draft | dedicated legal PR (legal-texts guard rule) | Merge before #4001 deploy, owner approval required. |
| #4014 workspace-bound links (app-wide) | aa5764509 | GREEN, needs owner approval | 16 Codex rounds; owner decision 2026-12-05: projects reached via other organizations stay unbound; server-side authorization per project and user | Codex review of aa5764509, fix remaining valid P1/P2. |
| #4017 removed manager keeps access | branch `fix/cc/revoked-manager-access` (merged as #4017) | RED, needs-human-gate, owner top priority 2026-12-09 | **APPLIED in production 2026-12-21, ledger `20261221212440`; behaviour checked with QA accounts (docs/APPLIED_LEDGER.md).** History: 2026-12-09: main merged in, migration re-stamped `20261210090000_end_org_membership_closes_governance_membership_v1` (+ `.down.sql`), contexts re-verified (project, company / agency client, team archive, erasure), history kept, rollback round trip added to signup-isolated. | Done, no apply pending. History: 2026-12-09 owner order: the four remaining paths (conversations, `member` membership, creator arm without a membership, membership-only member of a disbanded team) are closed in the same migration (cases T / K / K2 / W / U / V, races D1 / D2, rollback round trip). Same day: the remaining direct creator checks (location RPCs, `can_access_match`, the four LMC read policies) follow the same rule there (case U surfaces). |
| #4016 foundational principles P1–P11, ADR annotations, register OI-142..182 | 8aadf0116 | docs | 3 rounds | Codex review; note: commit 7b38adda4 on this PR still contains earlier detailed security wording (owner decision A/B/C pending). |
| #4018 architecture protection (CODEOWNERS, protected paths, owner gate) | 9061e0ff4 | CI/governance, draft | 3 rounds; SHA-bound owner approval comment | Codex review. Owner GitHub settings steps are in its PR body. |
| #4020 competence registry directions (17 slugs) | 1a3a57827 → round 3 pending | migration (GREEN), draft | 2 rounds | Review; apply only after owner approval. |
| #4021 professional time classification | 61083b814 | GREEN, draft | 2 rounds; proposed rules await owner approval (not an owner decision) | Codex review of 61083b814; owner decisions listed in PR body. |
| #4002, #4009, #4010, #4011, #4012, #4004, #4007, #3928, #3929, #3905, #2198 | see PRs | as labelled | ready or waiting on owner decisions recorded in their bodies | Owner approval by PR number; do not reopen finished work. |

#### Work not yet started (from the owner's 2026-12-05 orders; tracked in #4016 register rows)
- Manager relationship in history, governance-role history (I1/I2) — RED, prepare only.
- Organization must not detach a person's confirmed history (S2) — RED, prepare only.
- One natural-language journal entry spanning several organizations with a proposed allocation (J1) — reuse the existing worklog flow and journal core.
- Remaining register rows OI-142..182 in priority order: security → data correctness → history → competences.

#### Rules that stay binding
- Apply the P11 merge model (`CLAUDE.md` / `AGENTS.md`). RED SQL needs the owner's approval before Supabase MCP `apply_migration`.
- No new parallel mechanisms; reuse and extend.
- Public repository: no security exploit detail, no production counts, no personal data in PRs, commits or this register.
- Report to the owner only owner decisions and a final summary, not every review round.
### Owner decisions, 2026-12-05 — foundational principles, document hierarchy, merge approval

- **The foundational concept is not changed; implementation that deviates from it is fixed.** Recorded as `docs/OWNER_TARGET_ARCHITECTURE_V1.md` §1.14, principles P1–P11, each with its source decision and enforcing test or open item.
- **One document hierarchy:** recorded owner decisions → §1.14 + the canonical architecture → `PLATFORM_DOCTRINE` → numbered decisions → supporting documents (§1.14.1). Outdated provisions are marked SUPERSEDED with what replaced them and when; nothing is deleted or rewritten (ADR 0006, 0009, 0012, the identity contract and `PROJECT_VISION.md`, listed in §9).
- **Merge model (owner decision 2026-12-09).** The coordinator may merge an ordinary PR on its own only when it fits the approved product concept, all required checks pass, the required independent review is done, no unresolved conflicts or review comments remain, it adds no duplicate functionality, and the foundational architecture principles and security mechanisms are unchanged. Critical changes to architecture, security, access rights, database migrations and the control mechanisms (protected paths, workflows, guards, CODEOWNERS, the WIP gate) need the owner's own `owner-approve <sha>` comment. Agents still act through the owner's GitHub account, so GitHub cannot tell an agent from the owner: until identity separation (OI-172), such an approval must also be given by the owner in chat in their own words, quoted by the agent, and a comment counts only when it matches that chat approval. Agents never post `owner-approve`, `owner-wip-*` or slot-granting `WIP:` lines, and never enable auto-merge. `CLAUDE.md` and `AGENTS.md` "Merge model".
- **Every audit finding is in this one register:** OI-142 to OI-182 in §7 Open items, status open. The security rows carry no exploit detail in this public file.

#### Codex intake and backlog reduction, 2026-12-05

- #4018 incorporates main `686862355`, including #4016 §1.14. The verifier
  uses the default-branch commit of the event, even when GitHub reports an
  older PR base. The publisher checks the live main tip before granting
  success. Approval revocation works independently of main advancing.
  Local checks passed for 21 publisher scenarios and 12 work-limit cases.
  Live status verification, enforcement and identity separation remain open.
  Independent review by `/root/review_wip` of staged tree `1dade7264`,
  2026-12-05 14:36:56–14:37:39 UTC (43 seconds), found no blocking issues.
  Runtime model and effort were unavailable. The following handoff and
  identity instructions were clarified after that review.
- Closed without merging on 2026-12-05 by owner instruction. #2474 was
  superseded by [#3417](https://github.com/bandymuks1-stack/labourmarketai/pull/3417)
  and [#3752](https://github.com/bandymuks1-stack/labourmarketai/pull/3752).
  #3825 was stopped under the [final Living CV standard in #3826](https://github.com/bandymuks1-stack/labourmarketai/pull/3826).
  #3019 was retired. OI-47 remains open for a fresh assessment against the
  current policies. Closing the old change authorizes no SQL.

- Owner order: pause new product work. First verify existing approvals and required
  checks, then finish existing PRs, and propose redundant PRs for closing with the
  surviving implementation named. Keep the existing merge and RED gates.
- GitHub inventory: 160 open, 84 drafts (62 CLEAN, 28 UNSTABLE, 59 DIRTY,
  11 BLOCKED). 47 non-draft heads had aggregate CI success and CLEAN with no
  RED label. They are triage candidates pending current-head review,
  dependency and approval checks. Zero merges and closures in this review.
- #4018 · `chore/cc/architecture-protection` · Codex coordinator. Reuses §1.2
  and issue #3265. Reservation, resumption and PR admission tests 9/9,
  architecture product-gate detectors 46/46. The live base and repository
  settings still need the authorized merge and GitHub verification.
- #4003 · `fix/cc/registration-continuity` · `e19ae3523`. Scratch PG16,
  398 assertions, one expected-result discrepancy. Rollback ran successfully.
  RED remains gated. Continue fixture verification and the synthetic lifecycle.
- #4001 · `fix/cc/signup-completed-telemetry` · `dd9facac5`. Order remains
  #4003, #4015, then refresh #4001 against main. CI covers more than the
  three notice failures. Recheck the isolated journeys before release.
- #4020 · `feat/cc/competence-registry-directions` · `3c374eb2c`. Migration
  safety GREEN locally. Resume the recognition suite and #4016 OI-167 cross-reference.
- #3295 and #3912 are replaced by #4202. #3270 has a released
  replacement for navigation and residual #3269 work to carry forward.
- Native reviews: `/root/wip_architecture` analysis PASS, 11:11:40–11:13:44 UTC;
  `/root/review_wip` initial FAIL, findings addressed, final NO_FINDINGS for
  reviewed intake scope, 11:18:36–11:22:13 UTC;
  `/root/registration_review` static PASS for refusal ordering, 11:19:23–11:20:33 UTC.
  Runtime model and token counts were unavailable. CI and production evidence
  remain separate from local review.

### Cloud coordinator stop and handoff to the owner's local Claude Code, 2026-11-29 13:15 UTC

The owner ordered all cloud agents, merges and deploys to stop. Coordination moves to the local Claude Code on the owner's computer. State at the stop:

- **Production:** `cfa645c1` (#3859) serves. #3860 (merged, `34767760`) is queued for deploy. The next deploy carries it and re-walks `orders-bookings:phone` and `documents-approvals:desktop`.
- **Merged today:** #3858 (handoff), #3861 (inventory), #3859, #3860, #3752 (tier decision record). Lane D merged #3670 by itself.
- **Ready but NOT merged:**
  - #3417 VIP: owner-approved, review "no" on `7af54dd4`, CI green. Merge and deploy when the local coordinator decides.
  - #3867 START €95 (RED): review "no" on `8df86c39`. Order: (1) the owner's local session creates the €95 price (owner approved 2026-11-29); (2) apply the migration `20261129124056_plans_start_95_v1` with MCP `apply_migration`; (3) set `STRIPE_PRICE_COMPANY_PILOT` with `ops/vps/lm-env-set.sh`; (4) merge #3867. Live selling still needs a separate owner permission.
  - #3865 (this register rule PR): CI was running, not reviewed.
- **Pushed, waiting for CI and review:**
  - UI: #3708, #3709, #3721.
  - Chat and AI: #2970, #3713, #3166, #3796.
  - Infrastructure: #2356 (Next 15.5.29), #1617, #1620, #3747, #3748, #3749, #3737, #3350, #3801. #3750 and #1619 close once #3748 and #1617 merge.
  - Product: #3701, #3731, #3276, #3289.
  - Billing: #3814, #3614, #3305, #3254.
  - Restored work: #3862, #3864.
- **Need one more push before CI can pass:**
  - #3208: migration count guards +1, marker list.
  - #3256: MCP fingerprint row, and the formal-address strings in lt/nl/pl.
  - Both are RED with unapplied SQL.
- **Held by the owner:** #3697 (auto-merge disabled 2026-11-29; no approval). #3019 and #3324: their SQL must not be applied.
- **Terms:** #2842, draft v2 with the owner decisions of 2026-11-29. It goes to the accountant and lawyer for review.
- **Earlier lanes A–S:** all on HOLD. Lane B holds an uncommitted intent-router fix on `fix/cc/intent-publish-subject`. Lane D holds uncommitted €95 work on `feat/cc/paid-tiers-95-495-995`, which duplicates #3867; do not use it.
- **Cloud agents:** all stopped. No auto-merge is enabled on any open PR.

### Local coordinator progress, 2026-11-29 (from 13:20 UTC)

- **Stripe LIVE (done 13:19 UTC, owner-approved):** the START €95/month price exists on the existing Organization product; the €99 price is unchanged. Measurements are in the private evidence record.
- **Production before #3867 (read-only):** `20261129124056_plans_start_95_v1` is not applied; the target row matches its guard. Server billing configuration was checked (presence and scope only); detail in the private evidence record.
- **#3867 fix `b637dcf1`:** `billing-isolated` failed because a fresh replay holds the unpriced 0002 seed row, not the production figure. On that row the migration is now a no-op; production keeps the strict guard.
- **#3867 window order:** (1) block checkout; (2) point the server's price setting at the €95 price; (3) `apply_migration` and read-back; (4) merge and deploy; (5) Chrome check of `/pricing`; (6) restore checkout to its pre-window scope. Public LIVE sale stays off.
- **Merges:** the local `merge-approval-guard` hook needs the owner's approval in this chat, by PR number.

### Production result, 2026-11-29 15:55 UTC — #3417 and #3867

- **Deployed:** production `c0f2c8ef` contains #3417 (`38c39160`) and #3867 (`c0f2c8ef`). Deploy run 46277827822: gate, build and deploy passed; the first post-deploy smoke failed on one sign-up probe timeout (`/en/company-need` @360) and opened freeze issue #3868; the re-run on the same build passed smoke and signed-in checks. A signed-out check showed the sign-up link opening in one click. #3868 stays open for the owner to close.
- **Order kept:** checkout blocked → server price set to the START €95 price → `plans_start_95_v1` applied and read back → #3867 merged → deploy → checks → checkout restored to the approved pilot scope. Public sale stays off.
- **Checked in production:** `/pricing` lt and en at 1440 (Chrome) and 375/390 (Playwright Chromium, signed out): START €95, FREE €0, no €99, no trial text, no buy button, no horizontal scroll; the same after checkout was restored. Signed-in billing checks passed; detail in the private record.
- **Not checked, with reason:** a FREE organization's limits and checkout initiation in production; both need an owner decision on a synthetic non-VIP pilot organization (detail in the private record).
- **Codex app:** project "LabourMarket.ai" now opens the canonical repository (app-state backup on the owner's computer). A session of the app's own runtime there loaded the repository `AGENTS.md` and named this register. Old thread history unchanged.

### Local coordinator result, 2026-11-30

- **#3749** (supabase-js 2.119.2) merged `2f5acb92`: the isolated E-2 failure was a test race (the session was saved before onboarding was stored), fixed in the two tests; `signup-isolated` both shards and `employer-journey-isolated` passed. Production `2f5acb92`: deploy run 46369702407 smoke and signed-in checks passed; company-chain walk 46371704120 passed. A fresh employer sign-up in production needs a new owner-provisioned synthetic company account (the walk never creates one).
- **#3872** merged `e2cb41a7` (2.28 option C, no date changed); #2362 closed, branch kept. **#3873** merged `22c3b9cc` after a clean review of its final commit; #3865 closed, branch kept. GitHub Support request: owner action (text in the private record).
- **13.16** LIVE_VERIFIED (Chrome check on production). **2.27** NOT_VERIFIED (owner decision #18). **#3220** (decision #17, RED auth-core) updated to current main; merge needs the owner approval by number.

### Owner decisions, 2026-11-30 (answers to the owner questionnaire)

Binding until the owner changes them. Full text, conditions and parameters: private record `~/.config/labourmarket/private-evidence/owner-decisions-2026-11-30.md` (SHA-256 prefix `8b089c3af20d8152`), section N = row N below. Parameters the owner marked as proposals stay proposals. Status as of 2026-11-30; a function's status stays in FUNCTION_REGISTER.

| # | Topic | Decision | Status |
|---|---|---|---|
| 1 | Deploy block (#3870) | A | done: #3870 merged, deploys run again. Waiting for owner: restoring the walk without the admin key needs the participant add/remove change (proposed to the owner 2026-11-30) |
| 2 | Payments until the terms are published | B now, C later | waiting for owner: no app door starts a new payment today and the webhook keeps working; production settings unchanged until the owner checks Stripe Payment Links |
| 3 | B2B terms (#2842) | A | waiting for owner: draft v3 #2842 merged; lawyer and accountant review, then a separate publication approval |
| 4 | VAT and invoices (#2685, #2701, #2704; #2682, #3047) | A | not started: #2685, #2701, #2704 (RED drafts) wait for the Stripe TEST key; #2682, #3047 stay open until their protections are checked |
| 5 | Isolated Stripe TEST | A | waiting for owner: GitHub environment `stripe-test` exists; the owner adds the restricted TEST key |
| 6 | Old Stripe price | C | done: the old price stays active; archiving only with a separate approval |
| 7 | GitHub history (#3865, #2362) | C | in progress: #3872 merged, #2362 closed (branch kept); #3873 under review, then #3865 closes. Waiting for owner: the GitHub Support request |
| 8 | Function register (#3871) | A | done: #3871 merged; correction of 10.8 in #3873 |
| 9 | Plans (#2474) | A | not started: #2474 (RED draft) waits for the commercial order |
| 10 | LMC credits (#2647) | A | deferred by decision: #2647 held |
| 11 | Agencies (#3353) | A with conditions | #3353 merged 2026-12-23 (`226bc173`), SQL applied 2026-12-24; walk due |
| 12 | Teams and projects (#3289, #3295) | A, extended later | #3289 merged 2026-12-07 (`c4134199`); #4202 merged 2026-12-23 (`ec7f665d`, replaces #3295), SQL applied; walks due |
| 13 | One organization, several activities | A | not started: planned with BUSINESS |
| 14 | External profile links (#2471) | A | waiting for owner: #2471 RED draft (migration and consent text) |
| 15 | AI and translation | A in stages | in progress: provider, spend and quotas checked; the #3166 cap value is the owner's; paid providers stay off |
| 16 | Voice journal | B | not started: research first, free options only |
| 17 | AI assistant access (#2923) | B | in progress: the audience-binding fix is #3220 (RED draft, needs owner merge approval by number); #2923 not merged in its current form |
| 18 | Organization history, person without an account | B now, A later | not started: row 2.27 still reads owner-gated; it moves once the 0030 path is checked |
| 19 | Synthetic test data | B | not started: row 7.7 to be marked for the current pricing and VIP |
| 20 | Public profiles | A | not started |
| 21 | Markets and languages | modified B | only fully translated and checked languages are activated: Danish (`da`) activated in the change of 2026-12-24 (catalogue #4208); `lv`, `et`, `no` incomplete, `uk` waits for the owner |
| 22 | Mobile apps | A | not started: closed testing preparation; no paid accounts |
| 23 | Notifications | A | not started: push and admin alerts; no sends to real users |
| 24 | Goods and logistics (#2713) | A | deferred by decision: #2713 kept |
| 25 | Service marketplace extensions | A in stages | deferred by decision: staged; #3697 untouched |
| 26 | Journal documents and automations | modified A | not started: journal, hours, approvals and projects chain first; #2203 RED draft |
| 27 | AI agents | A with a reservation | deferred by decision: no module now; identity model at M4 |
| 28 | Learning | A | not started |
| 29 | ESCO archive (#2463) | A with a restore proof | not started: #2463 RED draft waits for the restore proof |
| 30 | Eurostat and partners | A | not started |
| 31 | Admin tools | A with limits | not started |
| 32 | GitHub and Supabase settings | A | not started: least-privilege setup instruction |
| 33 | Second Codex project entry | B, later C | in progress: the Codex project opens the canonical repository; old-entry removal waits for the unique-work list |

### Owner decision, 2026-12-02 — Living CV screens

| # | Topic | Decision |
|---|---|---|
| H | Whose CV the production walk photographs | Verbatim: "Ekrano nuotraukoms naudoti sintetinį profilį arba anonimizuotą „Darbuotojas Nr. 1“ profilį. Neatskleisti realių darbuotojų vardų, kontaktų, nuotraukų ar kitų identifikuojančių duomenų. Patikrinti, kad Living CV teisingai atvaizduoja faktinę darbo istoriją, valandas, kompetencijas ir patvirtintus darbo įrodymus." Realised in #3772 (carries #3766 and #3763): only the synthetic cast worker's own `/cv`, its own entry confirmed by the synthetic employer, facts checked; no read grant, no real organization. **Each dispatch adds one synthetic 6 h journal entry to `qa.worker+multiw` plus its confirmation by the synthetic owner; nothing is deleted. At 30 walk entries the walk writes nothing more and reports "cap reached — owner cleanup".** Walk dispatch after merge by the coordinator |

### Metric definition change, pending — `signup_completed` (#4001)

- **Trend break at #4001's deploy** ([#4001](https://github.com/bandymuks1-stack/labourmarketai/pull/4001)): `signup_completed` changes from a browser event at arrival to one row per account (all environments), recorded when onboarding first completes, with analytics consent. Weekly counts before and after the deploy are not comparable. Order and details: the PR. Status: draft, RED, awaiting the owner. Record the deploy date here when it lands.

### Production result, 2026-12-04 UTC

- **Merged:** #4000 a repeated notification emit is ON CONFLICT DO NOTHING, not a 409 `9b588444`; #3998 phone category group of eight fits 375x667 `b6caa829`; #3884 actions/checkout 4 → 7 `bbf49af9`; #3931 one invitation-inbox read per render `2b6c3a2f`; #3933 the home's links are never prefetched `8dab1b2e`; #3936 the hours CSV uses the shared export cell rule `774d8bd0`; #4008 12h status report 09:45 `069f2860`; #3999 public job board pages on the index, then joins (RED) `175d657c`; #3916 COM-7, E-5 and 4.30 register notes `7d13d3c2`; #3919 walk steps for 3.35 alternatives and 11.9 learning review `48f2ab7b`; #3997 sign-up, password reset and onboarding country recover `c08ede3a`; #3909 a booking clash offers the calendar and decline beside the override `4933fbcf`; #3934 a renewed document is reminded again before its new end `de2f9a10`; #3922 a plan limit links to the plan (7.2, 7.13) `fb32d1ba`.
- **Applied to production:** #3999 `20261204120000_public_vacancy_board_page_on_index_v1` at ~09:09 UTC through Supabase MCP `apply_migration`, owner approval in chat; ledger version 20261204090952. Detail in [`APPLIED_LEDGER.md`](../APPLIED_LEDGER.md). Also read from the production ledger: #3878's version is 20261130184520 (it was "to be read").
- **Deployed** (deploy-vps, all passed): `b6caa829` 47271247324 and 47272436924; `175d657c` 47306757391; `7d13d3c2` 47316988248; `48f2ab7b` 47341239926; `c08ede3a` 47354098060; `4933fbcf` 47359807650; `de2f9a10` 47371422027; `fb32d1ba` 47385470294. Production serves `fb32d1ba` at the end of the day.
- **Deploy freeze:** #4005 (opened 06:11, closed 09:56 UTC): the public smoke on `b6caa829` was cancelled after the browser install took most of its time; the same check passed afterwards on the same build, so no product regression. While it was open the gate refused 47275788992 (`bbf49af9`), 47284207952 and 47286981804 (`8dab1b2e`), 47292376136 (`774d8bd0`) and 47301243980 (`069f2860`); those merges reached production with the next deploy. Dispatch 47311408986 (`175d657c`) was cancelled.
- **Walks passed:** `jobs-search` desktop 47325070824 and phone 47328160150; `public-market-direction` 47325620019; `lmc-csrf` 47328863243; `orders-bookings` tablet-768 47331654817 (all on `7d13d3c2`); `profile-cv-history` tablet-768 47278226329 (`bbf49af9`); `register-walk-gaps` 47268983715 (`a095cdff`) and 47382470213 (`fb32d1ba`); `living-cv-growth` phone 47269390869 (`a095cdff`); `utilisation-planned-actual` 47270434144 (`b6caa829`); `project-execution` 47229192098 (`a095cdff`, started 23:38 UTC on 2026-12-03, before #3919, so without its new steps); `agency-chain` phone 47244035440, `sectors-languages` phone 47245501473 and `recognition-chain` 47246408192 (all on `a095cdff`).
- **Walks failed, with cause:**
  - `living-cv-screens` 47334236258 (`7d13d3c2`): artifact name clash (HTTP 409) between the ciphertext and the result upload; walk tooling. Fix #4010 is open.
  - `mail-reset` 47338129140 (`7d13d3c2`): the synthetic account was banned by the invited-worker revoke. Needs an owner purge and re-provision.
  - `fresh-activation` phone 47348900311 (`48f2ab7b`) and `signup-form` 47364931287 (`4933fbcf`): the synthetic identity is not provisioned, or already exists. Owner-only.
  - `mobile-surfaces` phone 47380735049 (`de2f9a10`) and desktop 47383648062 (`fb32d1ba`): walk timing (a tap before hydration, a load wait), no product regression. Fix #4011 is open.
  - `requirements-countries` 47247159800 (`a095cdff`) at C-5: AI egress refusal. #4004 (Cloudflare reads only the country requirements) is open, so that reading stays off.
  - `register-gaps` 47247876351 (`a095cdff`) and 47269923751 (`b6caa829`): failed; cause not analysed in this record (see the run's prod-qa artefact).
- Cancelled walk runs (superseded by a newer deploy or walk) are not listed.
- **Not walked:** the 2026-12-04 merges are CI-proven only; #3919's new walk steps have not run yet.
- **Totals:** no status changed; working functions stay 208 of 294.

### Merges, 2026-12-03 UTC

- **Merged** (owner approval by PR number in chat, 2026-12-03; CI green; independent review of each head commit clean): #3983 manager project page reads in two waves `207c0741`; #3984 task page reads in one wave `91eed33d`; #3985 a failed own-projects read (also a failed auth call) is not "no projects" `33fc2321`; #3986 phone: a reopened booking names the agreed dates `ca24c357`; #3988 unread saved job ads are not "none", no "· 0" count `cf19140f`; #3989 phone: a capped project list says when ended projects are left out `bf01464c`; #3990 a failed unread read is not "nothing new" `6f8a7e84`; #3993 the request initiator is told everything the recipient will see `4995a52c`.
- **Waiting:** #3991 (RED, SQL not applied; review clean after the documents and "now" fixes) needs the owner's SQL approval, then `apply_migration`, then merge. #3987 and #3992 need scoped owner product-gate waivers (`/jobs/[id]` and the new counterpart profile sheet). #3992 lands after #3991.
- **Not walked:** these are CI-proven only; no function status changed.

### Production result, 2026-12-02 UTC (afternoon)

- **Merged:** #3897 chat attachment purge reads with the caller's session `aaa519f1`; #3898 isolated referral to Living CV e2e `a52e6702`; #3899 weekly backed skills use the Living CV live-entry rule `1c62024d`; #3900 manager-chat walk closes the phone sheet before typing `f02177a6`.
- **Walks passed:** `chat-revocation` 46851188581 on main after #3897, 15/15: a removed participant's direct Storage call is refused 1 s after removal (row 5.4). `manager-chat` phone 46871436220 (12/12) and phone 375 px 46873735241 (row 3.28); both had failed at C-12 since 2026-11-29 because of a walk defect, not a product defect.
- **Walk failed (tooling):** `invited-worker` 46885673571 failed at I-2: the expired synthetic referral was replayed as a duplicate. Fix #3901 is open; row 1.12 stays "production walk pending". Production facts for 1.12: the partner door refuses without the secret (401); a real referral after the 2026-12-02 applies was mailed and accepted; no stuck reservations.
- **CI only:** #3898 passed `signup-isolated` on `93459c6b`; #3899 is CI-proven, not walked (row 2.13).
- **Security:** OI-137 is closed; fix verified in production.
- **Totals:** no status changed; working functions stay 208 of 294.

### Production result, 2026-12-01 / 2026-12-02 UTC

- **Merged:** #3891 chat CDN purge `819e1623`; #3892 Ukrainian catalog, not activated `51805f93`; #3876 prod-qa act3 `307f68b6`; #3889 Nonstop P5, invitation language `b58fd8e4`; #3885 Nonstop P1/P4/P6 `9c542665`; #3887 Nonstop P3/P6 renewal and account-privacy closure (owner decision B below) `c162c199`. #3887 carries #3888 (Nonstop P2, declared context to profile; the owner approved the pending branch for a verified e-mail) and #2685 (Stripe Tax evidence, switched off). Both were closed as merged through #3887, because the live migration-parity gate needs every applied migration's file on one branch.
- **Applied to production** (Supabase MCP `apply_migration`, owner approval by PR number 2026-12-01; md5 of every function body, grants and `security definer` read back against the repository): #3885 (two migrations, including the reviewed Nonstop acceptance repair; no mail sent), #3887, #3888, #2685. Versions and read-back in [`APPLIED_LEDGER.md`](../APPLIED_LEDGER.md). `BILLING_STRIPE_TAX_ENABLED` stays OFF; payments are not activated. #3878's apply had no ledger row; added (ledger version to be read).
- **Not applied:** `20261201110000` (#3893, `uk` intake locale), held until Ukrainian is activated.
- **Walk:** prod-qa-walk `chat-revocation` run 46709549655 on `307f68b6` (with #3891) passed 15/15 with a KNOWN LIMIT: #3891's purge is not effective in production. OI-137 stays open; investigation pending. Detail in FUNCTION_REGISTER row 5.4 and the private record. Closed later on 2026-12-02: see the section above.

### Owner decisions, 2026-12-01

| # | Topic | Decision |
|---|---|---|
| A | #3888 stamp retry | Variant 1, with no SQL change |
| B | Partner referrals and account existence | The partner learns nothing about whether an account exists. A failed mail must not leave the candidate unable to register; the existing retry and fallback are used |
| C | Non-public data in the public history | Removed through the GitHub Support history-cleanup request; no history rewrite |
| D | Ukrainian | Stays inactive |
| E | #3893 (`uk` intake locale) | Applied only together with the `uk` activation |
| F | Codex | No credits bought |
| G | PR body files | Kept per PR in the worktree `.tmp`; the PR number and branch are checked before any `gh pr edit` |

### Owner decisions, 2026-12-02 (Nonstop referral review)

| # | Decision (owner's words) | What the code does |
|---|---|---|
| H | „Darbuotojo patvirtintas pageidaujamas darbo šalis įrašyti į esamą profilį." | A confirmed country to work in is ADDED to `workers.preferred_countries` through the work card's one writer (`saveWorkerCardCore` → `save_worker_card`); the stored list is never replaced (#3903) |
| I | „Išplėsti darbuotojo kalbų pasirinkimą, naudojant esamą kalbų klasifikaciją. Nepainioti darbuotojo mokamų kalbų su platformos sąsajos kalbomis. RED migraciją pateikti atskiram patvirtinimui." | Spoken languages = ISO 639-1 (`SPOKEN_LANGUAGE_CODES`, names from CLDR, the country model's pattern), apart from the UI locales. Migration `20261223102200_worker_spoken_languages_iso639_v1` (from #3904, merged with #3353) applied 2026-12-24 ([ledger](../APPLIED_LEDGER.md)); #3903 turns `WORKER_SPOKEN_LANGUAGES_WIDENED` on, and a guard refuses it on without the ledger row |
| J | „Peržiūroje rodyti patirties metus, gyvenamąją vietą ir darbo statusą. Į profilį perkelti darbuotojo patvirtintus duomenis." | Years, residence (country + city) and work status are review lines (confirm / correct / reject). A confirmed residence country fills an empty `workers.current_location_country`. City and work status have no profile field and are recorded only. **Years are recorded only: decision 0025 (`workers.experience_years` is written by nothing) — open for the owner, see below** |
| K | „Neperrašyti jau patvirtintų profilio duomenų ir nekurti dubliuojančių laukų." | A residence country already on the profile, or a full country list, is never overwritten (`not_written_profile_kept`, the line is settled). No new field or table |

Open for the owner (from J): writing the partner's `yearsClaimed` into `workers.experience_years` would create a second experience figure beside the one derived history of decision 0025, so it is not written. If the owner wants the declared years kept on the profile, that needs an amendment of 0025 (for example a separate, labelled "declared years" fact), not a write into `experience_years`. City and work status likewise have no existing profile field; adding one is an owner decision.

### Owner decisions on the #3903 review, 2026-12-02

| # | Decision (owner's words) | What the code does |
|---|---|---|
| L | „P2 – patvirtinu 1 variantą. Naudok esamą save_worker_card funkciją. Dalinis duomenų patvirtinimas neturi atnaujinti visos darbo kortelės patvirtinimo datos." | The EXISTING `save_worker_card` gains `p_stamp_confirmed boolean default true` (migration `20261223102300_save_worker_card_partial_stamp_v1`, from #3904, merged with #3353, applied 2026-12-24). The review passes false. #3903 turns `WORK_CARD_PARTIAL_STAMP_AVAILABLE` on: a confirmed residence country and a country to work in reach the profile |
| M | „Neprarasti anksčiau įrašytų šalių" / „Apsaugoti nuo vienu metu atliekamų profilio pakeitimų" / „Darbuotojui aiškiai parodyti, kurie duomenys įrašyti, o kurie liko nepakeisti" | Every stored `preferred_countries` entry is sent back exactly as stored, also one that no longer resolves. The same migration adds `p_expected_updated_at timestamptz default null` (refused with SQLSTATE PT409 when the row changed); the review re-reads once and otherwise reports it. Each confirmed line shows its result: added, already in profile, profile kept, not added yet, not in profile |
| N | „darbuotojo deklaruota patirtis turi būti atskirta nuo Living CV patvirtintos darbo patirties. Deklaruota patirtis negali tapti patvirtinta vien darbuotojui ją įrašius. Sprendimo 0025 nekeisti, kol nepateiktas tikslus jo turinys." | Years stay a recorded, declared fact, labelled "Declared experience, years", never read by the Living CV experience reading (pinned by a test). Decision 0025 is unchanged |
| O | „pirmiausia patikrink esamus profilio laukus. Naudok juos, jeigu jie jau egzistuoja. Naujų laukų nekurk be pagrįsto poreikio." | Searched: no existing field holds a residence city or a declared work status (see #3903). Nothing created; both stay recorded in the review only |

### Production result, 2026-11-29 evening — owner-approved merges

- **Merged (owner approval by number, Codex clean on the head, required checks green):** #2356 (Next.js 15.5.29 security), #1617, #3708, #3709, #3721, #3713, #2970, #3701, #3731, #3737, #3350, #3866, #3796, #3238, #3864, #3863, #3249, #3862, #3239, #3166. #1619 closed as a duplicate of #1617.
- **Production:** each group deployed and passed the post-deploy smoke and signed-in checks; no deploy freeze. Key public pages answer 200; `/pricing` lt and en at 1440/375/390 shows START €95, no €99, no trial text, no buy button, no horizontal scroll.
- **Function proofs:** 11.8 company-governance walk 46308096848 (phone, pass); 7.27 VIP in Chrome (private record); 7.2 isolated billing walk 46313505680 (5/5, no Stripe credential, production untouched).
- **Open:** #3748 Expo (main merged in, lockfile re-resolved on main: Expo packages only, web versions unchanged; CI and Codex pending); #3276 (main merged in, CI and Codex pending); #3747 and #3749 green after re-running checks the coordinator had cancelled, awaiting owner approval; #2362 and #3865 held by the owner (history clean-up first).
- **Owner steps:** Stripe TEST arming for the production checkout walk (7.13, 7.15, 7.18, 7.21, 7.25); LIVE configuration unchanged; the €99 price stays active by owner decision.

### Product completion plan, 2026-11-29 (owner order: finish what exists, build nothing new)

Source of status: [`FUNCTION_REGISTER.md`](FUNCTION_REGISTER.md) on `main` `34767760`, 290 function rows: 201 LIVE_VERIFIED, 41 BLOCKED, 21 NOT_IMPLEMENTED, 14 NOT_VERIFIED, 6 FAIL, 4 PASS_CI_ONLY, 2 DUPLICATE, 1 OPTIONAL_TEST. Weakest area: plans, billing and entitlements (5 of 32 rows live). A row is done only when it is LIVE_VERIFIED: deployed, walked in production in Chrome on desktop and phone, and usable by the owner.

Rules for every item below: one owner (executor) at a time, recorded in its row here; Codex and Claude Code never implement the same row in parallel (one implements, the other reviews); continue the named PR, never start a new one for the same row; update this register before stopping.

| Order | Area and rows | Existing carrier | Executor | Next step | Done when |
|---|---|---|---|---|---|
| 1 | Billing 7.27 (VIP), 7.15 (paid plan price) | #3417, #3867 | Claude Code (local coordinator) | required checks green → merge → deploy → #3867 window | Chrome desktop + 375/390 px: START €95 on `/pricing`, no trial text, VIP and FREE organizations on their plans, prices agree (checked privately) |
| 2 | Deploy pipeline 13.1 | `deploy-vps.yml` queue | Claude Code | a deploy of current `main` completes; production `/api/health` serves it | production build = `main` |
| 3 | Terms 7.28 | #2842 (draft only) | Claude Code | merge as draft; lawyer and accountant review | owner-approved publication PR (separate) |
| 4 | Register 0 | #3865 | Claude Code | owner decision on public history, then merge | rule and rows on `main` |
| 5 | Pricing copy | #3814, #3614 | Claude Code | rebase on #3867; split #3814's pricing files | no €99 anywhere; review on the latest commit |
| 6 | Security and dependencies 9.25 | #2356, #1617, #3747, #3748, #3749 | Claude Code | CI green → merge | CodeQL/dependency alerts row re-measured |
| 7 | Living CV and evidence 2.x | #3863, #3864, #3825 | Codex implements #3825; Claude Code #3863/#3864 | rebase, review by the other agent | production walk of the Living CV |
| 8 | Shared UI | #3708, #3709, #3721, #3713 | Claude Code | CI green → merge | phone walk at 375 px |
| 9 | Tests that prove existing rows | #3701, #3731, #3737, #3276, #3866 | Claude Code | CI green → merge | rows move to LIVE_VERIFIED |
| 10 | NOT_VERIFIED rows 2.17, 2.36, 3.34, 3.35, 4.30, 5.15, 7.13, 7.18, 7.21, 7.22, 13.13, 13.16 | the walk named in each row | the executor named in each row | run the existing production walk | LIVE_VERIFIED or FAIL with evidence |
| 11 | FAIL rows 9.25, 10.20, 13.1, 13.17 and BLOCKED rows waiting for the owner | the row's own record | owner decision first | the owner decides; then the executor continues | per row |
| 12 | RED drafts (group C of the 2026-11-29 PR table) | their own PRs | held | each needs its own owner approval; none is restarted | per PR |

Held by the owner, not in this plan: #3697 (no approval), #3019 and #3324 (SQL must not run), BUSINESS and PREMIUM sale (only once their functions exist, #3752), public LIVE sale (separate permission).

### Local-only work preserved, 2026-11-29 (owner order)

Backups sit on the owner's computer under `%USERPROFILE%/Documents/_agent-workspaces/labourmarketai/backups/2026-11-29/`, each with a `SHA256SUMS` file. Nothing below is merged; each row points to the existing PR that owns it.

| Work | Who | Backup | Owning PR or record | State |
|---|---|---|---|---|
| `codex/service-request-fulfilment-3697`: 8 local commits, 28 files | Codex | `codex-service-request-fulfilment-3697.bundle` (verified) | #3697 (held by the owner) | not on GitHub; do not merge |
| Design context: `CLAUDE.md`, `docs/DESIGN_SYSTEM.md` edits and local skills | Codex | `codex-design-review-20261129-tracked.patch`, `-untracked.tgz` | this handoff, "Private files" row | uncommitted in its worktree; no new design work |
| 21 local-only branches, 12 stashes, 670 untracked files of the old clone `Documents/labourmarketai` | Claude | `old-clone/` (bundle verified) | none: backups, throwaway walks and WIP; 487 other branches are merged PRs, 9 are closed PRs | the clone is kept until the owner decides |
| Lane B intent-router fix (`fix/cc/intent-publish-subject`) | Claude cloud | requested a push to that branch; not yet on GitHub | none yet | waiting for the cloud session |
| Lane D €95 work (`feat/cc/paid-tiers-95-495-995`) | Claude cloud | not preserved by owner order | duplicates #3867 | do not use |
| Two Codex notice patches only partly on main: `org-documents-register.tsx` and `booking-actions.ts` hunks | Codex | patches in the Codex artifact root | #3856 (shared actionable notices) | needs a code check before any follow-up |
| #3825 graph labels | Codex | on GitHub | #3825 | not a duplicate of #3841 (different components); conflicts only in `FUNCTION_REGISTER.md` |

### Release and production evidence

Release receipt, updated by Claude Code on takeover (2026-11-29 11:05 UTC). GitHub main and production are both `964231f2c` (#3857). [Deployment 46251777959](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46251777959) and the earlier f761ee67 deployment [46248238058](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46248238058) each passed public and signed-in smoke. Codex's draft receipt (09:23 UTC) named main `f761ee67` and the last healthy deployment `63d191fa`.

| Change | Main or release identity | Result and limits |
|---|---|---|
| Navigation directories, Jobs entry and Back [#3854](https://github.com/bandymuks1-stack/labourmarketai/pull/3854/files) | `63d191fa9d3f3ac894beec8fdd97804cfb7bcdff` | All six jobs of [deployment 46244860996](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46244860996) passed. Jobs opened in two clicks at all four widths. The signed-in menu and administration opened at 375 and 1440 px. All 16 visible root links met 44 × 44 px and the named Back returned to Journal. The signed-in production test session had no identified synthetic employer workspace for the latest Company and People menu checks. |
| Calendar | [Production walk 46207551562](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46207551562) | Worker leave, employer approval and scheduling conflict, worker read-back, agency isolation and synthetic cleanup passed. |
| Experience dispute | [Production walk 46172892805](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46172892805) | Both participants read the independent administrator's decision and the published reply. Two-moderator concurrency was tested locally. |
| Shared actionable notices [#3856](https://github.com/bandymuks1-stack/labourmarketai/pull/3856/files) | `f761ee672f25c3c72dadb178ab4b17776bb7cd13` | Merged after quality, migration safety, isolated registration and all remaining applicable PR checks passed. [Deployment 46248238058](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46248238058) passed public and signed-in smoke. |
| Exact worker and organization records [#3857](https://github.com/bandymuks1-stack/labourmarketai/pull/3857/files) | `964231f2c` | Merged. [Deployment 46251777959](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46251777959) passed gate, build, deploy, public smoke and signed-in smoke; production `/api/health` serves `964231f2`. |

### Where to resume

1. Reconcile the open PR rows below with their current heads, dependencies and required GitHub checks. Finish useful existing work first. Preserve unmerged design preparation in its original checkout. Use a clean branch from the current GitHub `main` for product changes.
2. Continue payments and subscription plans through the existing billing implementation and the listed billing PRs. Establish which checkout, entitlement, expiration, cancellation and invoice paths have proof for the permitted billing subject and environment. TEST evidence covers TEST behavior. A live payment, new pricing, financial commitments, processor changes, access changes and SQL require the applicable owner approval. The handoff grants no new financial authority.
3. Keep #3697 on hold. Existing approval for the private service proposal draft (#2946) covers a different change. Respect the current PR head and the existing owner-specific exceptions on prior releases.

### Private files and public references

On the owner's Windows account the artifact root is `%USERPROFILE%/.codex/visualizations/2026/11/25/01a211d7-be82-7663-9a36-3ddd8de1707e/`. From that root open the following existing files. The paths work independently of the checkout location.

| Contents | Path relative to the private artifact root |
|---|---|
| Screen inventory by route, use cases, proof and exact artifact paths grouped by access and type | `design-review-20261129/navigation-screen-inventory.md`, including its private artifact appendix |
| Prepared Claude design context and recoverable patch | `design-review-20261129/handoff-section.md` and `design-review-20261129/design-context.patch` |
| Private production navigation screenshots and JSON receipts | `navigation-browser-recheck/`, indexed in the inventory |
| Verified signed-in root and administration screens | `navigation-browser-recheck/3854-admitted-root-375.png`, `3854-admitted-root-1440.png`, `3854-admitted-admin-375.png` and `3854-admitted-admin-1440.png` in that directory |
| Actual calendar and moderation walks | `navigation-browser-recheck/calendar-planning-46207551562/` and [moderation receipt](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46172892805) |
| Record notice patch and integration test output | `navigation-browser-recheck/record-notices-product.patch` and `navigation-browser-recheck/notice-records-integration-unit.log`. Consult the final CI result for the tested commit. |
| Local Claude checkout with preparation in progress | `%USERPROFILE%/Documents/_agent-workspaces/labourmarketai/codex-design-review-20261129`. Preserve its modified `CLAUDE.md`, `docs/DESIGN_SYSTEM.md` and local skills. |

The local inventory, two masked production screenshots and the saved notice patch were opened read-only from the Claude checkout. The private index includes historical evidence and recovery files for earlier work. Use each file's recorded build and test outcome. Browser profiles, storage state and credentials stay in their private testing environment. Public PR file links identify released source and tests. Production screenshots remain on the owner’s computer.

### Navigation and final design

- Keep the existing public header and phone menu. The six public intent categories are Work, Workers, Services, Contractors, Partners and Agencies. The signed-in goal model reuses those categories, adds only functions admitted for the caller’s identities, memberships and active workspace, and opens each function at its own localized address. Core navigation retains the operating centre, Work Journal, Calendar and Messages. Maps, Jobs, People, Buyer, Reports, Education and operator functions remain reachable through their established doors. [Public intent registry](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/lib/navigation/public-intents.ts), [signed-in registry](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/lib/navigation/signed-in-goals.ts), [server admission](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/lib/navigation/signed-in-goals-server.ts), [core feature configuration](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/lib/config/navigation.ts), [personal and organization work areas](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/lib/navigation/work-areas.ts), [role-aware contract](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/launch/role-aware-navigation-contract-v1.md).
- The authenticated shell is [dashboard layout](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/app/%5Blocale%5D/dashboard/layout.tsx) with [DashboardChrome](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/app/dashboard-chrome.tsx) and the [shared header](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/app/conversation/chat/conversation-header.tsx). Reuse [GoalNavigator](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/navigation/goal-navigator.tsx), [SignedInGoalNavigation](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/navigation/signed-in-goal-navigation.tsx), [dashboard goal choices](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/navigation/dashboard-goal-choices.tsx), [card grouping](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/lib/navigation/goal-card-groups.ts), [dashboard menu areas](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/lib/navigation/dashboard-menu-areas.ts), [NavigationBack](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/navigation/navigation-back.tsx) and [focus return](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/lib/navigation/goal-focus.ts). Keep Back and Escape returning to the invoking control, with a safe local fallback. The public entry uses the existing [site navigation](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/layouts/site-nav.tsx) and [mobile menu](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/layouts/mobile-nav-menu.tsx).
- Preserve the directory/function distinction. [People](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/app/%5Blocale%5D/dashboard/company/people/page.tsx) keeps the directory and its separately addressed authorized function menu. [Buyer](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/app/%5Blocale%5D/dashboard/buyer/page.tsx), [Reports](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/app/%5Blocale%5D/dashboard/reports/page.tsx), [Education](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/app/%5Blocale%5D/dashboard/company/education/page.tsx) and the [operator console](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/app/%5Blocale%5D/dashboard/admin/page.tsx) open their existing actions directly. [Planning](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/app/%5Blocale%5D/dashboard/planning/page.tsx) stays the one calendar and preserves an open agenda when changing date or source. The independent test account isolates authorization evidence for the calendar. [#3845](https://github.com/bandymuks1-stack/labourmarketai/pull/3845), [#3846](https://github.com/bandymuks1-stack/labourmarketai/pull/3846), [#3848](https://github.com/bandymuks1-stack/labourmarketai/pull/3848), [#3849](https://github.com/bandymuks1-stack/labourmarketai/pull/3849), [#3850](https://github.com/bandymuks1-stack/labourmarketai/pull/3850), [#3852](https://github.com/bandymuks1-stack/labourmarketai/pull/3852), [#3853](https://github.com/bandymuks1-stack/labourmarketai/pull/3853), [#3854](https://github.com/bandymuks1-stack/labourmarketai/pull/3854).
- Keep one addressable screen per block, full wrapping cards, an immediately visible primary action, keyboard focus return and draft preservation. Use the shared [Button](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/ui/Button.tsx), [Chip](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/ui/Chip.tsx), [Card](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/ui/Card.tsx), [Notice](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/ui/Notice.tsx), [ListRow](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/ui/ListRow.tsx) and [one rail](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/navigation/card-rail.tsx). Check 44 × 44 px interactive areas, 4.5:1 normal-text contrast, 375/390/768/1440 CSS px, 320 px reflow and both themes where applicable. Keep consent and security text. The final Living CV standard is the identity card, fact strip and one accessible block per tab, with personal and independently confirmed evidence distinct. [Design rules](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/DESIGN.md#navigation), [navigation specification](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/design/CAROUSEL_NAVIGATION_SPEC.md), [decision 0032](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/DECISIONS/0032-no-interface-noise.md), [decision 0034](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/DECISIONS/0034-one-screen-per-block.md), [Living CV reference](https://github.com/bandymuks1-stack/labourmarketai/tree/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/design/living-cv-reference-2026-11-24/).
- The notice delivery uses the shared [notification renderer entry](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/components/app/notification-panel.tsx) and [event href resolver](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/apps/web/lib/notifications/events.ts). The intended destination is the exact personal record, authorized queue or applicable form, with an honest stale or no-access outcome. Keep independent controls as siblings and match each count to the destination in that same workspace. See the [#3856 source and checks](https://github.com/bandymuks1-stack/labourmarketai/pull/3856) and the release table above.

### Scoped approvals and verified boundaries

- Public personal-service search [#3818](https://github.com/bandymuks1-stack/labourmarketai/pull/3818) / [#3829](https://github.com/bandymuks1-stack/labourmarketai/pull/3829) had an approved one-time apply-before-merge sequence and successful production read-back, ledger 20261126184331. Explicit publication choice still applies. Existing member-only records stay private. Organization/subcontractor discovery and indexing remain separately scoped, and public service pages stay noindex pending acceptance. [Applied ledger](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/APPLIED_LEDGER.md#applied-2026-11-26--public-personal-service-search), [function register](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/program/FUNCTION_REGISTER.md).
- [#3111](https://github.com/bandymuks1-stack/labourmarketai/pull/3111) applied the exact owner-approved concurrent CV-save protection, ledger 20261127202311. [Production walk 46067486489](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46067486489) proved the new education/certificate write path, including repeat and concurrent submissions. Historical duplicates were outside the approval. [Applied ledger](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/APPLIED_LEDGER.md#2026-11-27--cv-concurrent-save-protection-3111).
- [#3722](https://github.com/bandymuks1-stack/labourmarketai/pull/3722) applied the owner-approved hire-to-work relationship, ledger 20261128053149. Its exact read-back passed and [production orders-bookings 46112666336](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46112666336) now reports success. [#2795](https://github.com/bandymuks1-stack/labourmarketai/pull/2795) has its own approved relationship protection and explicit clash acknowledgement, ledger 20261128092135 and 20261128102510. [Production walk 46135163159](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46135163159) is scoped to this behavior. Do not reapply by repository filename. [Applied ledger](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/APPLIED_LEDGER.md#2026-11-28--accepted-hire-reaches-the-work-relationship-3722).
- [#2946](https://github.com/bandymuks1-stack/labourmarketai/pull/2946) has a separate owner-approved migration, ledger 20261128120742. [Desktop 46145748625](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46145748625) and [phone 46147057929](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46147057929) cover the provider reopening the same private proposal and buyer denial. [#3301](https://github.com/bandymuks1-stack/labourmarketai/pull/3301) / [#3842](https://github.com/bandymuks1-stack/labourmarketai/pull/3842) recorded the approved reply-moderation migration, ledger 20261128152916, with read-back and existing execution privileges preserved. [Applied ledger](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/APPLIED_LEDGER.md#2026-11-28--3301-reply-moderation).
- [#2642](https://github.com/bandymuks1-stack/labourmarketai/pull/2642) and [#2403](https://github.com/bandymuks1-stack/labourmarketai/pull/2403) had specific public-jobs waivers. A historical or active-row recategorization still needs separate owner approval. [Scoped waiver source](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/.github/scripts/owner-waivers.mjs).

### Payments and subscriptions

**Stripe LIVE inventory, 2026-11-29 (read-only).** The owner's local session ran `stripe-agent-prod.cjs inventory` with the existing restricted key. Nothing was changed and the key was not printed. The product, the monthly price, the webhook (all required events), the customer portal and Stripe Tax are configured. The START €95 price was created later the same day with owner approval (#3867). Identifiers and detail are kept in the private record.

**Owner commercial decisions, 2026-11-29 (binding; these supersede earlier conflicting pricing and terms notes):**

| Topic | Decision |
|---|---|
| Pricing | FREE €0 / START €95 / BUSINESS €495 / PREMIUM €995 / ENTERPRISE by contract. Recorded in [#3752](https://github.com/bandymuks1-stack/labourmarketai/pull/3752), merged 4f5bd8ba. START at €95 replaces the €99 ORGANIZATION price for new buyers; existing subscribers keep their price. BUSINESS and PREMIUM are sold only once their functions pass the sale gate. |
| Buyers | Business customers (B2B) only. Prices are shown excluding VAT. |
| Cancellation and refunds | Paid functions stay active until the end of the paid period. There is no proportional refund, except where the law requires one or a payment was made in error. |
| Trial | Not offered publicly. Free use already exists without buying a plan, so extra free use is not given. |
| Invoices | Issued by Stripe and reconciled with accounting. |
| VAT and the final legal text | To be checked by an accountant and a lawyer before publication. |
| Live charging | None without a separate, explicit owner permission. |
| VIP ([#3417](https://github.com/bandymuks1-stack/labourmarketai/pull/3417)) | Merge and deploy approved (owner decision of 2026-11-15, confirmed 2026-11-29). |


The register and readiness evidence record a real **€1 LIVE pilot checkout, webhook and 30-day pilot entitlement** on 2026-10-23. The limited pilot is the relevant evidence. Recurring €99 checkout remains held while the pilot pass is active, and the recorded payer portal access does not establish a second billing manager’s access. Payment-failure/expiry entitlement withdrawal, refunds/disputes, organization invoice display, complete paid terms and tax readiness have separate acceptance gates. Current provider configuration was not measured in this handoff. [J-14 and production receipts](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/program/COORDINATION_REGISTER.md), [readiness rows 7.15–7.31](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/program/launch/FULL_FUNCTION_READINESS.md), [decision 0029](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/DECISIONS/0029-commercial-sustainability-and-business-health.md).

[#3047](https://github.com/bandymuks1-stack/labourmarketai/pull/3047) is the recurring checkout safeguard. [#2842](https://github.com/bandymuks1-stack/labourmarketai/pull/2842), [#2685](https://github.com/bandymuks1-stack/labourmarketai/pull/2685), [#2701](https://github.com/bandymuks1-stack/labourmarketai/pull/2701) and [#2704](https://github.com/bandymuks1-stack/labourmarketai/pull/2704) keep terms, tax evidence/copy and invoice display explicit. [#3752](https://github.com/bandymuks1-stack/labourmarketai/pull/3752) attributes target tier design to an owner decision in a documentation draft and expressly leaves sale activation, current pricing, production terms, Stripe settings and charging untouched. [#3252](https://github.com/bandymuks1-stack/labourmarketai/pull/3252) and [#2647](https://github.com/bandymuks1-stack/labourmarketai/pull/2647) concern TEST, including the latter’s unapplied LMC work. [#2441](https://github.com/bandymuks1-stack/labourmarketai/pull/2441) addresses the second live activation gate. [#3417](https://github.com/bandymuks1-stack/labourmarketai/pull/3417) and [#2474](https://github.com/bandymuks1-stack/labourmarketai/pull/2474) overlap on VIP and limits, and [#2203](https://github.com/bandymuks1-stack/labourmarketai/pull/2203) is separate project-to-invoice work.

### Outstanding owner decisions at the source

- **ORG-2** — migrate the seven agency gates to organization roles or deliberately keep the industry lock. **PER-11** — apply the minimal external-profile table or retire the section. **GOV-1** — owner configures the required SELECT-only GitHub Actions secret for parity gates. [Owner architecture, §10](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/OWNER_TARGET_ARCHITECTURE_V1.md#10-unresolved-owner-decisions--no-agent-may-settle-these).
- **MKT-7** — independent readiness and live-activation acts for charging beyond the established pilot. **FIN-1** — settle unit economics and subsidies for existing offerings, the abuse bound for uncapped positions, free-tier funding and the one-off pilot exception. Paid legal terms, VAT registration evidence, refund/dispute policy, provider acts and separate production sale approval remain unresolved where documented. [Owner architecture, §10](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/OWNER_TARGET_ARCHITECTURE_V1.md#10-unresolved-owner-decisions--no-agent-may-settle-these), [decision 0029](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/DECISIONS/0029-commercial-sustainability-and-business-health.md), [register J-14](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/program/COORDINATION_REGISTER.md).
- **COM-6 / COM-8** — the voice journal plan and microphone permissions are recorded. Verify the production transcription service and real recording and speech-to-text with a human, decide host/cost and whether the initial mobile release carries voice, and keep the existing intent/authorization/action spine. [Capability inventory](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/CAPABILITY_INVENTORY.md), [readiness](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/program/launch/FULL_FUNCTION_READINESS.md), [voice bundle #2198](https://github.com/bandymuks1-stack/labourmarketai/pull/2198).
- **ARCH-3** — settle the classification of zero real usage. **ARCH-5** — define refusal/contest access for a subject without an account, preserving the existing history. **ARCH-6** — decide the additional native distribution scope rather than treating web parity as implicitly approved. [Owner architecture, §10](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/OWNER_TARGET_ARCHITECTURE_V1.md#10-unresolved-owner-decisions--no-agent-may-settle-these), [decision 0030](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/DECISIONS/0030-historical-work-experience-records.md).
- **AGENT-1–4** — decide the agent subject/operator credential model, human-only demand eligibility and defaults, operator-authorized payment/liability/spending terms, and record retention/compaction and legal exceptions. [Owner architecture, §1.13 and §10](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/OWNER_TARGET_ARCHITECTURE_V1.md#113-ai-agents-as-labour-market-participants-owner-direction-2026-10-13).
- Explicit future approvals remain necessary for open RED migrations, private visibility/permissions, publication/indexing and protected changes at their recorded gates. EVID-2 is resolved by [decision 0028](https://github.com/bandymuks1-stack/labourmarketai/blob/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff/docs/DECISIONS/0028-self-declared-and-independently-confirmed-work.md); EVID-6’s earlier policy decision is resolved separately from the application wiring. Existing approvals cover the named change and scope.

<details><summary>All merged PRs through the previous release, including changed files</summary>

### Merged pull requests, 25–29 November

Each **Files** link opens GitHub’s exact changed-file collection, including all added, modified, renamed and removed paths. Two unusually large GitHub branch diffs are deliberately linked in full by their official Files view. A file in one of those diffs does not establish that its feature was newly delivered by that PR.

#### Navigation, design and route proof (11)

- [#3819](https://github.com/bandymuks1-stack/labourmarketai/pull/3819) fix(navigation): keep translated goal labels whole on phones · 11-25 14:17 UTC · [27616b18](https://github.com/bandymuks1-stack/labourmarketai/commit/27616b18a2aae51a09881877bab5236481555aa9) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3819/files)
- [#3843](https://github.com/bandymuks1-stack/labourmarketai/pull/3843) fix(navigation): expose moderation queues as visible function cards · 11-28 17:29 UTC · [1a883d70](https://github.com/bandymuks1-stack/labourmarketai/commit/1a883d70f645398e071e479ab2d8b2aa867c4f0e) · [Files (22)](https://github.com/bandymuks1-stack/labourmarketai/pull/3843/files)
- [#3845](https://github.com/bandymuks1-stack/labourmarketai/pull/3845) Give workplace actions and company people views clear navigation · 11-28 18:08 UTC · [2ebdd2d9](https://github.com/bandymuks1-stack/labourmarketai/commit/2ebdd2d960e4b8bcecc9348a23aebe31276e8d4b) · [Files (104)](https://github.com/bandymuks1-stack/labourmarketai/pull/3845/files)
- [#3846](https://github.com/bandymuks1-stack/labourmarketai/pull/3846) Open reports and education functions on dedicated screens · 11-28 20:11 UTC · [7fe307e8](https://github.com/bandymuks1-stack/labourmarketai/commit/7fe307e870aef3a8ad383b3f48479f16b6f9dc7c) · [Files (28)](https://github.com/bandymuks1-stack/labourmarketai/pull/3846/files)
- [#3734](https://github.com/bandymuks1-stack/labourmarketai/pull/3734) Fit organization areas and signed-in functions on phones · 11-28 21:01 UTC · [ecd6e837](https://github.com/bandymuks1-stack/labourmarketai/commit/ecd6e8379eaaf5933bc52a00093e0bac63cb1873) · [Files (16)](https://github.com/bandymuks1-stack/labourmarketai/pull/3734/files)
- [#3848](https://github.com/bandymuks1-stack/labourmarketai/pull/3848) Keep the calendar agenda open when changing the date or source · 11-28 21:17 UTC · [d58f0057](https://github.com/bandymuks1-stack/labourmarketai/commit/d58f0057be4c1dc49a5fd47cf1865c12dbdb3392) · [Files (3)](https://github.com/bandymuks1-stack/labourmarketai/pull/3848/files)
- [#3849](https://github.com/bandymuks1-stack/labourmarketai/pull/3849) Separate the People directory from its authorized functions · 11-28 21:24 UTC · [a2f146a7](https://github.com/bandymuks1-stack/labourmarketai/commit/a2f146a7f75b7c3784caa16183c43921084d4fa3) · [Files (11)](https://github.com/bandymuks1-stack/labourmarketai/pull/3849/files)
- [#3850](https://github.com/bandymuks1-stack/labourmarketai/pull/3850) Restore dashboard Back and open administration and work reports as separate screens · 11-28 23:00 UTC · [809713cb](https://github.com/bandymuks1-stack/labourmarketai/commit/809713cbe2da2e4881f0d3aed024a5b8a6388ea2) · [Files (48)](https://github.com/bandymuks1-stack/labourmarketai/pull/3850/files)
- [#3852](https://github.com/bandymuks1-stack/labourmarketai/pull/3852) Make buyer functions and the worker job search directly reachable · 11-28 23:33 UTC · [ba27f1f3](https://github.com/bandymuks1-stack/labourmarketai/commit/ba27f1f3659972a7426fedd48995cf34010766f6) · [Files (9)](https://github.com/bandymuks1-stack/labourmarketai/pull/3852/files)
- [#3853](https://github.com/bandymuks1-stack/labourmarketai/pull/3853) Verify calendar isolation with an independent test account · 11-29 00:40 UTC · [89717642](https://github.com/bandymuks1-stack/labourmarketai/commit/89717642072d025ed6f509e48aa2b55330863220) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3853/files)
- [#3854](https://github.com/bandymuks1-stack/labourmarketai/pull/3854) Keep signed-in navigation and function directories usable on phones · 11-29 08:39 UTC · [63d191fa](https://github.com/bandymuks1-stack/labourmarketai/commit/63d191fa9d3f3ac894beec8fdd97804cfb7bcdff) · [Files (39)](https://github.com/bandymuks1-stack/labourmarketai/pull/3854/files)

#### Living CV, identity, capability and history (12)

- [#3782](https://github.com/bandymuks1-stack/labourmarketai/pull/3782) feat(cv): Living CV identity card, fact strip and one block per tab · 11-25 12:45 UTC · [0b1f7126](https://github.com/bandymuks1-stack/labourmarketai/commit/0b1f712671ab01e85b8fd6eb8420530d51d3152a) · [Files (37)](https://github.com/bandymuks1-stack/labourmarketai/pull/3782/files)
- [#3821](https://github.com/bandymuks1-stack/labourmarketai/pull/3821) feat(cv): show sourced skill, evidence and business history graphics · 11-25 18:55 UTC · [4824699f](https://github.com/bandymuks1-stack/labourmarketai/commit/4824699f3782ab205ebe7f8be27288803a910e92) · [Files (29)](https://github.com/bandymuks1-stack/labourmarketai/pull/3821/files)
- [#3822](https://github.com/bandymuks1-stack/labourmarketai/pull/3822) fix(cv): preserve identity text contrast in light mode · 11-25 19:36 UTC · [5a59637f](https://github.com/bandymuks1-stack/labourmarketai/commit/5a59637fe6ab6d59c90144c7dfa79e0b74d2aa13) · [Files (1)](https://github.com/bandymuks1-stack/labourmarketai/pull/3822/files)
- [#3823](https://github.com/bandymuks1-stack/labourmarketai/pull/3823) fix(cv): show work relationships in coherent themes · 11-25 21:59 UTC · [d909afd7](https://github.com/bandymuks1-stack/labourmarketai/commit/d909afd759770bbc587fca3515865a27a91ca7e1) · [Files (34)](https://github.com/bandymuks1-stack/labourmarketai/pull/3823/files)
- [#3824](https://github.com/bandymuks1-stack/labourmarketai/pull/3824) fix(cv): retain leadership history in Experience · 11-26 09:27 UTC · [ed5a2503](https://github.com/bandymuks1-stack/labourmarketai/commit/ed5a2503c9f0ef77b064ec62c2f16411deed03a0) · [Files (1)](https://github.com/bandymuks1-stack/labourmarketai/pull/3824/files)
- [#3826](https://github.com/bandymuks1-stack/labourmarketai/pull/3826) fix(cv): restore professional journey entry and save final standard · 11-26 11:45 UTC · [5aa74697](https://github.com/bandymuks1-stack/labourmarketai/commit/5aa74697f3455ac9b7a5e2f43205f1b77e9b7b23) · [Files (6)](https://github.com/bandymuks1-stack/labourmarketai/pull/3826/files)
- [#3729](https://github.com/bandymuks1-stack/labourmarketai/pull/3729) fix(player-card): derive the card's history from the 0025 reader · 11-27 04:59 UTC · [029de3eb](https://github.com/bandymuks1-stack/labourmarketai/commit/029de3eb3884295c400470bf2aefb38a84397455) · [Files (15)](https://github.com/bandymuks1-stack/labourmarketai/pull/3729/files)
- [#3730](https://github.com/bandymuks1-stack/labourmarketai/pull/3730) fix(cv): chat CV import proposes the same skill claims as the profile · 11-27 05:29 UTC · [24b4e3b4](https://github.com/bandymuks1-stack/labourmarketai/commit/24b4e3b48ac46938c159b168a6b6cc9dae811abb) · [Files (11)](https://github.com/bandymuks1-stack/labourmarketai/pull/3730/files)
- [#3732](https://github.com/bandymuks1-stack/labourmarketai/pull/3732) fix(history): preserve project links and keep person totals consistent · 11-27 06:15 UTC · [40460de8](https://github.com/bandymuks1-stack/labourmarketai/commit/40460de8798ccb29a31b934902ab2a66b413c71e) · [Files (26)](https://github.com/bandymuks1-stack/labourmarketai/pull/3732/files)
- [#3831](https://github.com/bandymuks1-stack/labourmarketai/pull/3831) fix(cv): use the existing education save for confirmed imports · 11-27 08:31 UTC · [28ccf535](https://github.com/bandymuks1-stack/labourmarketai/commit/28ccf53517ff9c863fcfd56780a670794d5f9c73) · [Files (5)](https://github.com/bandymuks1-stack/labourmarketai/pull/3831/files)
- [#3111](https://github.com/bandymuks1-stack/labourmarketai/pull/3111) feat(db): one CV statement once, at the database [RED] · 11-27 20:22 UTC · [9e2f2d0d](https://github.com/bandymuks1-stack/labourmarketai/commit/9e2f2d0d2d5a711ff4d76d383be226866db5725f) · [Files (10)](https://github.com/bandymuks1-stack/labourmarketai/pull/3111/files)
- [#3841](https://github.com/bandymuks1-stack/labourmarketai/pull/3841) fix(cv): keep mobile career journey labels readable · 11-28 10:45 UTC · [783bd434](https://github.com/bandymuks1-stack/labourmarketai/commit/783bd434470fff39d13709ef1228ecbb28b943fc) · [Files (1)](https://github.com/bandymuks1-stack/labourmarketai/pull/3841/files)

#### Journal, reviews, instructions, timesheets and bookings (17)

- [#3830](https://github.com/bandymuks1-stack/labourmarketai/pull/3830) fix(journal): exclude reference codes from stated work time · 11-27 06:15 UTC · [e979bd42](https://github.com/bandymuks1-stack/labourmarketai/commit/e979bd42127b8b30bec84b9189d48acdee157456) · [Files (5)](https://github.com/bandymuks1-stack/labourmarketai/pull/3830/files)
- [#3723](https://github.com/bandymuks1-stack/labourmarketai/pull/3723) fix(review): a failed review-queue read is never "nothing to review" · 11-27 07:05 UTC · [b999cc17](https://github.com/bandymuks1-stack/labourmarketai/commit/b999cc17df8f6fdfb3bc857cfdc5acff99eef874) · [Files (5)](https://github.com/bandymuks1-stack/labourmarketai/pull/3723/files)
- [#3704](https://github.com/bandymuks1-stack/labourmarketai/pull/3704) fix(instructions): the worker is told; a direct hire can be instructed · 11-27 08:03 UTC · [17e4e831](https://github.com/bandymuks1-stack/labourmarketai/commit/17e4e831079e2ef51968bdf23fb8946e7dc509e8) · [Files (9)](https://github.com/bandymuks1-stack/labourmarketai/pull/3704/files)
- [#3832](https://github.com/bandymuks1-stack/labourmarketai/pull/3832) fix(instructions): align the personal list with its conversation scope · 11-27 10:08 UTC · [f504be85](https://github.com/bandymuks1-stack/labourmarketai/commit/f504be8514cb3967e3a7e8dbedc0af3c89c3aa7f) · [Files (3)](https://github.com/bandymuks1-stack/labourmarketai/pull/3832/files)
- [#3833](https://github.com/bandymuks1-stack/labourmarketai/pull/3833) fix(timesheets): default to the displayed organization · 11-27 11:02 UTC · [ae37e7b7](https://github.com/bandymuks1-stack/labourmarketai/commit/ae37e7b767eb88512e028169eb639ff907fa0de1) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3833/files)
- [#3008](https://github.com/bandymuks1-stack/labourmarketai/pull/3008) fix(reports): documents tile says unavailable, not a false 0 · 11-27 11:13 UTC · [946b85bd](https://github.com/bandymuks1-stack/labourmarketai/commit/946b85bdc5e2a2b8fc6f10bb1fe8e4678f79c153) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3008/files)
- [#3798](https://github.com/bandymuks1-stack/labourmarketai/pull/3798) fix(journal): retain cooking skills alongside other work · 11-27 11:36 UTC · [9827480a](https://github.com/bandymuks1-stack/labourmarketai/commit/9827480ab2ee4edc2eef50c67b6fffc9c4598ea4) · [Files (3)](https://github.com/bandymuks1-stack/labourmarketai/pull/3798/files)
- [#3834](https://github.com/bandymuks1-stack/labourmarketai/pull/3834) fix(journal): retain activity with a trailing duration · 11-27 12:56 UTC · [1531986b](https://github.com/bandymuks1-stack/labourmarketai/commit/1531986bd4108115366d65c30a5435345eed2502) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3834/files)
- [#3836](https://github.com/bandymuks1-stack/labourmarketai/pull/3836) fix(timesheets): preserve approval context in read-only AI reports · 11-27 16:40 UTC · [92a4a911](https://github.com/bandymuks1-stack/labourmarketai/commit/92a4a91135d6e4f51613ae8298621d7fb5e650fe) · [Files (4)](https://github.com/bandymuks1-stack/labourmarketai/pull/3836/files)
- [#3835](https://github.com/bandymuks1-stack/labourmarketai/pull/3835) fix(timesheets): newer drafts no longer hide a published approval template · 11-27 16:41 UTC · [fd490b08](https://github.com/bandymuks1-stack/labourmarketai/commit/fd490b0853a4525c7f15a57415a7de42aa9f7b6a) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3835/files)
- [#3837](https://github.com/bandymuks1-stack/labourmarketai/pull/3837) feat(timesheets): schedule journal reports using personal settings · 11-27 17:34 UTC · [c4b6b1ba](https://github.com/bandymuks1-stack/labourmarketai/commit/c4b6b1bac7550d55d57f29a3199529899ddf13dc) · [Files (43)](https://github.com/bandymuks1-stack/labourmarketai/pull/3837/files)
- [#3838](https://github.com/bandymuks1-stack/labourmarketai/pull/3838) test(timesheets): open the existing report fold in production walk · 11-27 18:08 UTC · [a9d4ec6e](https://github.com/bandymuks1-stack/labourmarketai/commit/a9d4ec6e698eab4491e1c66ebaa845515096bc45) · [Files (1)](https://github.com/bandymuks1-stack/labourmarketai/pull/3838/files)
- [#3241](https://github.com/bandymuks1-stack/labourmarketai/pull/3241) fix(projects): a project with a place carries its country · 11-27 18:34 UTC · [bb753c56](https://github.com/bandymuks1-stack/labourmarketai/commit/bb753c5640351709f7d7e7196ca2134392bd6e88) · [Files (32)](https://github.com/bandymuks1-stack/labourmarketai/pull/3241/files)
- [#3722](https://github.com/bandymuks1-stack/labourmarketai/pull/3722) feat(hire): an accepted booking opens the hired person's work relationship [needs-human-gate] · 11-27 21:48 UTC · [384f999f](https://github.com/bandymuks1-stack/labourmarketai/commit/384f999fbb8310e46ad89b972d61e95885794c29) · [Files (13)](https://github.com/bandymuks1-stack/labourmarketai/pull/3722/files)
- [#2795](https://github.com/bandymuks1-stack/labourmarketai/pull/2795) feat(db): let an acknowledged booking clash be recorded (RED #5 end) · 11-28 09:20 UTC · [39c6563d](https://github.com/bandymuks1-stack/labourmarketai/commit/39c6563d0d737b582d7245bfda98dbc8e6161686) · [Files (13)](https://github.com/bandymuks1-stack/labourmarketai/pull/2795/files)
- [#3301](https://github.com/bandymuks1-stack/labourmarketai/pull/3301) fix(experience): a dispute can be decided and a reply published (2.24) · 11-28 15:29 UTC · [fe5cf751](https://github.com/bandymuks1-stack/labourmarketai/commit/fe5cf75121610bb1a3f5796a0311f4d19b494dd8) · [Files (37)](https://github.com/bandymuks1-stack/labourmarketai/pull/3301/files)
- [#3842](https://github.com/bandymuks1-stack/labourmarketai/pull/3842) docs: record the approved reply moderation migration · 11-28 16:32 UTC · [58c4907b](https://github.com/bandymuks1-stack/labourmarketai/commit/58c4907b31fb536e47df72c1561c119fe40bc6d8) · [Files (1)](https://github.com/bandymuks1-stack/labourmarketai/pull/3842/files)

#### Market, hiring offers, jobs and public services (14)

- [#3817](https://github.com/bandymuks1-stack/labourmarketai/pull/3817) fix(brigades): preserve archived history without slowing the page · 11-25 13:54 UTC · [c3963d83](https://github.com/bandymuks1-stack/labourmarketai/commit/c3963d8331e5998b6a79beb48e5480b5d58e830a) · [Files (8)](https://github.com/bandymuks1-stack/labourmarketai/pull/3817/files)
- [#3820](https://github.com/bandymuks1-stack/labourmarketai/pull/3820) fix(marketing): explain the patent-backed platform in seven locales · 11-25 17:03 UTC · [c7ba84c7](https://github.com/bandymuks1-stack/labourmarketai/commit/c7ba84c7636d4404f3761dd062f50980536b6af9) · [Files (9)](https://github.com/bandymuks1-stack/labourmarketai/pull/3820/files)
- [#3827](https://github.com/bandymuks1-stack/labourmarketai/pull/3827) test(brigade): follow exact need and offer receipts · 11-26 13:10 UTC · [ca03976a](https://github.com/bandymuks1-stack/labourmarketai/commit/ca03976adcc276e7bb16440efaaabef3481d977c) · [Files (1)](https://github.com/bandymuks1-stack/labourmarketai/pull/3827/files)
- [#3818](https://github.com/bandymuks1-stack/labourmarketai/pull/3818) feat(services): explicit opt-in public personal-service search · 11-26 18:58 UTC · [b72840cc](https://github.com/bandymuks1-stack/labourmarketai/commit/b72840cccc84e8024791c4da7674de7bed9abf87) · [Files (49)](https://github.com/bandymuks1-stack/labourmarketai/pull/3818/files)
- [#3828](https://github.com/bandymuks1-stack/labourmarketai/pull/3828) fix(search): explain request limits and retry the query · 11-26 18:59 UTC · [a110cd0d](https://github.com/bandymuks1-stack/labourmarketai/commit/a110cd0dd88f50d0ea88ff002810336582855f8f) · [Files (1)](https://github.com/bandymuks1-stack/labourmarketai/pull/3828/files)
- [#3829](https://github.com/bandymuks1-stack/labourmarketai/pull/3829) docs(services): record approved public search SQL apply · 11-26 19:26 UTC · [1cffe4e5](https://github.com/bandymuks1-stack/labourmarketai/commit/1cffe4e505f130b5c67682dcb89cbcd7318d5603) · [Files (3)](https://github.com/bandymuks1-stack/labourmarketai/pull/3829/files)
- [#3786](https://github.com/bandymuks1-stack/labourmarketai/pull/3786) fix(company): an existing company's form does not repeat its status · 11-27 12:35 UTC · [28a442e1](https://github.com/bandymuks1-stack/labourmarketai/commit/28a442e1b9e0ce76e26c868b7b19aac835e70b0b) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3786/files)
- [#3706](https://github.com/bandymuks1-stack/labourmarketai/pull/3706) fix(candidates): one "How this works" fold on the drafts page · 11-27 13:01 UTC · [6cf8ed93](https://github.com/bandymuks1-stack/labourmarketai/commit/6cf8ed9339331d38b40aa9fb9d689a9e3d609e74) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3706/files)
- [#3327](https://github.com/bandymuks1-stack/labourmarketai/pull/3327) fix(jobs): preserve search intent and clarify listing origins · 11-27 13:12 UTC · [c92d377f](https://github.com/bandymuks1-stack/labourmarketai/commit/c92d377fd32cec4b759673914a0c518ce009f46b) · [Files (28)](https://github.com/bandymuks1-stack/labourmarketai/pull/3327/files)
- [#2642](https://github.com/bandymuks1-stack/labourmarketai/pull/2642) fix(jobs): the saved-jobs view never says nothing saved when it is not (owner waiver needed) · 11-27 21:07 UTC · [05639046](https://github.com/bandymuks1-stack/labourmarketai/commit/056390460323ebd5eb56d5cd960872cf4abe1490) · [Files (10)](https://github.com/bandymuks1-stack/labourmarketai/pull/2642/files)
- [#3840](https://github.com/bandymuks1-stack/labourmarketai/pull/3840) test(prod-qa): target the public job count directly · 11-28 06:16 UTC · [8758a581](https://github.com/bandymuks1-stack/labourmarketai/commit/8758a58122c00e5c0909b95225598d3dab673c39) · [Files (1)](https://github.com/bandymuks1-stack/labourmarketai/pull/3840/files)
- [#2946](https://github.com/bandymuks1-stack/labourmarketai/pull/2946) feat(db): RED-1 link an accepted service request to a proposal [RED] · 11-28 12:07 UTC · [c9dc19a9](https://github.com/bandymuks1-stack/labourmarketai/commit/c9dc19a9dce8c6b61af3b0f61f296317c3cb1905) · [Files (22)](https://github.com/bandymuks1-stack/labourmarketai/pull/2946/files)
- [#3707](https://github.com/bandymuks1-stack/labourmarketai/pull/3707) fix(scouting): the no-needs empty state opens the one need door · 11-28 15:03 UTC · [f69d32fd](https://github.com/bandymuks1-stack/labourmarketai/commit/f69d32fdecbcf0b8d51f550b897119829aea77f0) · [Files (729)](https://github.com/bandymuks1-stack/labourmarketai/pull/3707/files)
- [#2403](https://github.com/bandymuks1-stack/labourmarketai/pull/2403) fix(jobs): a title word no longer overrules a publisher's non-catalogue occupation (G-16 waiver needed) · 11-28 15:55 UTC · [5f87fcde](https://github.com/bandymuks1-stack/labourmarketai/commit/5f87fcdeedc306cd915d4e25aa5659861975394e) · [Files (1672)](https://github.com/bandymuks1-stack/labourmarketai/pull/2403/files)

#### Communication, workflow and coordination (8)

- [#3815](https://github.com/bandymuks1-stack/labourmarketai/pull/3815) fix(prod-qa): notifications-inapp posts this run's own need · 11-25 12:40 UTC · [880dd76f](https://github.com/bandymuks1-stack/labourmarketai/commit/880dd76fd50c9de3686dbfad2f4e4fb48dd1b499) · [Files (3)](https://github.com/bandymuks1-stack/labourmarketai/pull/3815/files)
- [#3813](https://github.com/bandymuks1-stack/labourmarketai/pull/3813) fix(ci): the production check queue keeps moving through deploys (owner P0) · 11-25 12:43 UTC · [077dd6c3](https://github.com/bandymuks1-stack/labourmarketai/commit/077dd6c3cc7386bfb06298b524cb7ef58c352000) · [Files (5)](https://github.com/bandymuks1-stack/labourmarketai/pull/3813/files)
- [#3811](https://github.com/bandymuks1-stack/labourmarketai/pull/3811) fix(brakes): preserve quiet periods across skipped runs and deployment retries · 11-25 13:49 UTC · [67fa9b09](https://github.com/bandymuks1-stack/labourmarketai/commit/67fa9b095255902aea6553c23d5f30ff85f41bf7) · [Files (9)](https://github.com/bandymuks1-stack/labourmarketai/pull/3811/files)
- [#3702](https://github.com/bandymuks1-stack/labourmarketai/pull/3702) fix(mcp): preserve confirmed facts across chat and assistant writes · 11-27 07:58 UTC · [d88fe816](https://github.com/bandymuks1-stack/labourmarketai/commit/d88fe8169ef1d37f5b08a99a2f74fbc17eb9a88f) · [Files (22)](https://github.com/bandymuks1-stack/labourmarketai/pull/3702/files)
- [#3710](https://github.com/bandymuks1-stack/labourmarketai/pull/3710) fix(chat): route job searches and vacancy publication to their flows · 11-27 11:30 UTC · [d4f8cfbd](https://github.com/bandymuks1-stack/labourmarketai/commit/d4f8cfbde07f71c48e2d68f1b6b5a04513b5f2f2) · [Files (3)](https://github.com/bandymuks1-stack/labourmarketai/pull/3710/files)
- [#3839](https://github.com/bandymuks1-stack/labourmarketai/pull/3839) docs(agents): require continuity across project sessions · 11-27 20:14 UTC · [c2be96cc](https://github.com/bandymuks1-stack/labourmarketai/commit/c2be96cc4b25c179f7b03cd02bfeda0ae4f37031) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3839/files)
- [#3168](https://github.com/bandymuks1-stack/labourmarketai/pull/3168) fix(communication): refuse unfaithful message translations · 11-28 12:13 UTC · [32a4e78e](https://github.com/bandymuks1-stack/labourmarketai/commit/32a4e78eb4e89340958599c85412cca148a4bd4a) · [Files (5)](https://github.com/bandymuks1-stack/labourmarketai/pull/3168/files)
- [#3855](https://github.com/bandymuks1-stack/labourmarketai/pull/3855) docs(program): 12h status report 2026-11-29 09:45 · 11-29 08:00 UTC · [a1cdf681](https://github.com/bandymuks1-stack/labourmarketai/commit/a1cdf68157c3f302cd674e16556e21888ad27b0b) · [Files (2)](https://github.com/bandymuks1-stack/labourmarketai/pull/3855/files)


</details>

### Inventory of all earlier work, 2026-11-29 (Claude Code)

Owner P0 of 2026-11-29. Every PR since #1 was read against `main` 8d5bda5f and production build 964231f2: **3,793 PRs** (3,473 merged, 214 closed unmerged, 106 open), 2,541 branches and 34 open issues. The work was split across seven area agents, all read-only. Recommendations for the 106 open PRs follow. Per-area tables are kept with the private evidence. This section is the register; there is no second one.

| Open-PR recommendation | Count |
|---|---|
| FINISH | 33 |
| OWNER-GATE | 63 |
| CLOSE-SUPERSEDED | 6 |
| CLOSE-OBSOLETE | 3 |

**Finish (still valid, no new owner act needed beyond the PR's own gate):** [#1617](https://github.com/bandymuks1-stack/labourmarketai/pull/1617) (infra / security), [#1619](https://github.com/bandymuks1-stack/labourmarketai/pull/1619) (infra / security), [#1620](https://github.com/bandymuks1-stack/labourmarketai/pull/1620) (infra / security), [#2356](https://github.com/bandymuks1-stack/labourmarketai/pull/2356) (infra / security), [#2970](https://github.com/bandymuks1-stack/labourmarketai/pull/2970) (chat / AI), [#3166](https://github.com/bandymuks1-stack/labourmarketai/pull/3166) (chat / AI), [#3208](https://github.com/bandymuks1-stack/labourmarketai/pull/3208) (market), [#3254](https://github.com/bandymuks1-stack/labourmarketai/pull/3254) (payments), [#3256](https://github.com/bandymuks1-stack/labourmarketai/pull/3256) (market), [#3276](https://github.com/bandymuks1-stack/labourmarketai/pull/3276) (Living CV / history), [#3289](https://github.com/bandymuks1-stack/labourmarketai/pull/3289) (journal / ops), [#3305](https://github.com/bandymuks1-stack/labourmarketai/pull/3305) (payments), [#3347](https://github.com/bandymuks1-stack/labourmarketai/pull/3347) (navigation / public), [#3350](https://github.com/bandymuks1-stack/labourmarketai/pull/3350) (infra / security), [#3417](https://github.com/bandymuks1-stack/labourmarketai/pull/3417) (payments), [#3614](https://github.com/bandymuks1-stack/labourmarketai/pull/3614) (payments), [#3670](https://github.com/bandymuks1-stack/labourmarketai/pull/3670) (market), [#3701](https://github.com/bandymuks1-stack/labourmarketai/pull/3701) (Living CV / history), [#3708](https://github.com/bandymuks1-stack/labourmarketai/pull/3708) (navigation / public), [#3709](https://github.com/bandymuks1-stack/labourmarketai/pull/3709) (journal / ops), [#3713](https://github.com/bandymuks1-stack/labourmarketai/pull/3713) (chat / AI), [#3721](https://github.com/bandymuks1-stack/labourmarketai/pull/3721) (market), [#3731](https://github.com/bandymuks1-stack/labourmarketai/pull/3731) (Living CV / history), [#3737](https://github.com/bandymuks1-stack/labourmarketai/pull/3737) (infra / security), [#3747](https://github.com/bandymuks1-stack/labourmarketai/pull/3747) (infra / security), [#3748](https://github.com/bandymuks1-stack/labourmarketai/pull/3748) (infra / security), [#3749](https://github.com/bandymuks1-stack/labourmarketai/pull/3749) (infra / security), [#3750](https://github.com/bandymuks1-stack/labourmarketai/pull/3750) (infra / security), [#3752](https://github.com/bandymuks1-stack/labourmarketai/pull/3752) (payments), [#3796](https://github.com/bandymuks1-stack/labourmarketai/pull/3796) (chat / AI), [#3801](https://github.com/bandymuks1-stack/labourmarketai/pull/3801) (navigation / public), [#3814](https://github.com/bandymuks1-stack/labourmarketai/pull/3814) (payments), [#3859](https://github.com/bandymuks1-stack/labourmarketai/pull/3859) (infra / security)

**Owner gate (an owner decision or SQL approval is required):** [#1045](https://github.com/bandymuks1-stack/labourmarketai/pull/1045) (market), [#1577](https://github.com/bandymuks1-stack/labourmarketai/pull/1577) (infra / security), [#2165](https://github.com/bandymuks1-stack/labourmarketai/pull/2165) (payments), [#2198](https://github.com/bandymuks1-stack/labourmarketai/pull/2198) (chat / AI), [#2203](https://github.com/bandymuks1-stack/labourmarketai/pull/2203) (payments), [#2235](https://github.com/bandymuks1-stack/labourmarketai/pull/2235) (market), [#2362](https://github.com/bandymuks1-stack/labourmarketai/pull/2362) (Living CV / history), [#2418](https://github.com/bandymuks1-stack/labourmarketai/pull/2418) (journal / ops), [#2420](https://github.com/bandymuks1-stack/labourmarketai/pull/2420) (infra / security), [#2440](https://github.com/bandymuks1-stack/labourmarketai/pull/2440) (chat / AI), [#2441](https://github.com/bandymuks1-stack/labourmarketai/pull/2441) (payments), [#2454](https://github.com/bandymuks1-stack/labourmarketai/pull/2454) (chat / AI), [#2463](https://github.com/bandymuks1-stack/labourmarketai/pull/2463) (navigation / public), [#2471](https://github.com/bandymuks1-stack/labourmarketai/pull/2471) (Living CV / history), [#2647](https://github.com/bandymuks1-stack/labourmarketai/pull/2647) (payments), [#2682](https://github.com/bandymuks1-stack/labourmarketai/pull/2682) (payments), [#2685](https://github.com/bandymuks1-stack/labourmarketai/pull/2685) (payments), [#2693](https://github.com/bandymuks1-stack/labourmarketai/pull/2693) (market), [#2701](https://github.com/bandymuks1-stack/labourmarketai/pull/2701) (payments), [#2704](https://github.com/bandymuks1-stack/labourmarketai/pull/2704) (payments), [#2713](https://github.com/bandymuks1-stack/labourmarketai/pull/2713) (market), [#2746](https://github.com/bandymuks1-stack/labourmarketai/pull/2746) (market), [#2747](https://github.com/bandymuks1-stack/labourmarketai/pull/2747) (infra / security), [#2809](https://github.com/bandymuks1-stack/labourmarketai/pull/2809) (market), [#2811](https://github.com/bandymuks1-stack/labourmarketai/pull/2811) (infra / security), [#2812](https://github.com/bandymuks1-stack/labourmarketai/pull/2812) (infra / security), [#2842](https://github.com/bandymuks1-stack/labourmarketai/pull/2842) (payments), [#2923](https://github.com/bandymuks1-stack/labourmarketai/pull/2923) (chat / AI), [#2924](https://github.com/bandymuks1-stack/labourmarketai/pull/2924) (infra / security), [#2993](https://github.com/bandymuks1-stack/labourmarketai/pull/2993) (market), [#2996](https://github.com/bandymuks1-stack/labourmarketai/pull/2996) (navigation / public), [#3021](https://github.com/bandymuks1-stack/labourmarketai/pull/3021) (market), [#3047](https://github.com/bandymuks1-stack/labourmarketai/pull/3047) (payments), [#3173](https://github.com/bandymuks1-stack/labourmarketai/pull/3173) (market), [#3178](https://github.com/bandymuks1-stack/labourmarketai/pull/3178) (navigation / public), [#3214](https://github.com/bandymuks1-stack/labourmarketai/pull/3214) (market), [#3221](https://github.com/bandymuks1-stack/labourmarketai/pull/3221) (market), [#3222](https://github.com/bandymuks1-stack/labourmarketai/pull/3222) (market), [#3226](https://github.com/bandymuks1-stack/labourmarketai/pull/3226) (chat / AI), [#3230](https://github.com/bandymuks1-stack/labourmarketai/pull/3230) (infra / security), [#3232](https://github.com/bandymuks1-stack/labourmarketai/pull/3232) (infra / security), [#3238](https://github.com/bandymuks1-stack/labourmarketai/pull/3238) (chat / AI), [#3239](https://github.com/bandymuks1-stack/labourmarketai/pull/3239) (chat / AI), [#3248](https://github.com/bandymuks1-stack/labourmarketai/pull/3248) (market), [#3249](https://github.com/bandymuks1-stack/labourmarketai/pull/3249) (chat / AI), [#3252](https://github.com/bandymuks1-stack/labourmarketai/pull/3252) (payments), [#3292](https://github.com/bandymuks1-stack/labourmarketai/pull/3292) (infra / security), [#3295](https://github.com/bandymuks1-stack/labourmarketai/pull/3295) (journal / ops), [#3296](https://github.com/bandymuks1-stack/labourmarketai/pull/3296) (market), [#3307](https://github.com/bandymuks1-stack/labourmarketai/pull/3307) (market), [#3311](https://github.com/bandymuks1-stack/labourmarketai/pull/3311) (Living CV / history), [#3320](https://github.com/bandymuks1-stack/labourmarketai/pull/3320) (market), [#3324](https://github.com/bandymuks1-stack/labourmarketai/pull/3324) (Living CV / history), [#3353](https://github.com/bandymuks1-stack/labourmarketai/pull/3353) (journal / ops), [#3464](https://github.com/bandymuks1-stack/labourmarketai/pull/3464) (Living CV / history), [#3604](https://github.com/bandymuks1-stack/labourmarketai/pull/3604) (market), [#3626](https://github.com/bandymuks1-stack/labourmarketai/pull/3626) (infra / security), [#3651](https://github.com/bandymuks1-stack/labourmarketai/pull/3651) (market), [#3657](https://github.com/bandymuks1-stack/labourmarketai/pull/3657) (market), [#3697](https://github.com/bandymuks1-stack/labourmarketai/pull/3697) (market), [#3763](https://github.com/bandymuks1-stack/labourmarketai/pull/3763) (Living CV / history), [#3766](https://github.com/bandymuks1-stack/labourmarketai/pull/3766) (Living CV / history), [#3772](https://github.com/bandymuks1-stack/labourmarketai/pull/3772) (Living CV / history)

**Close as superseded (work exists elsewhere):** [#1835](https://github.com/bandymuks1-stack/labourmarketai/pull/1835) (market), [#2227](https://github.com/bandymuks1-stack/labourmarketai/pull/2227) (market), [#2886](https://github.com/bandymuks1-stack/labourmarketai/pull/2886) (Living CV / history), [#3220](https://github.com/bandymuks1-stack/labourmarketai/pull/3220) (infra / security), [#3270](https://github.com/bandymuks1-stack/labourmarketai/pull/3270) (navigation / public), [#3654](https://github.com/bandymuks1-stack/labourmarketai/pull/3654) (Living CV / history)

**Close as obsolete (a newer owner decision replaces it):** [#2474](https://github.com/bandymuks1-stack/labourmarketai/pull/2474) (payments), [#3019](https://github.com/bandymuks1-stack/labourmarketai/pull/3019) (infra / security), [#3825](https://github.com/bandymuks1-stack/labourmarketai/pull/3825) (Living CV / history)

**Lost work (closed without merge; still needed, not done elsewhere):** [#3282](https://github.com/bandymuks1-stack/labourmarketai/pull/3282) (journal / ops), [#3696](https://github.com/bandymuks1-stack/labourmarketai/pull/3696) (Living CV / history), [#3714](https://github.com/bandymuks1-stack/labourmarketai/pull/3714) (infra / security), [#3779](https://github.com/bandymuks1-stack/labourmarketai/pull/3779) (infra / security). Also: function-register rows 3.37–3.43 (team and project functions) were never added after #3282 closed.
**Duplicates and stacked work that must not both land:**
- MCP scope: #2812 and #2923 implement the same function. #2923 is based on the closed #2918 branch, and #3220 duplicates #2918. The owner picks one design under X-2.
- VIP: #3417 is the owner's 2026-11-15 decision. #2474's VIP half is replaced by it, and its free-tier profile-view cap conflicts with the 2026-11-24 tiers.
- Billing route: #3047, #2441 and #3417 all edit `app/api/billing/test-checkout/route.ts`. Land them in sequence.
- Legal: #3626 and #3232 both re-pin the legal hash baselines. Land them in sequence.
- Dependency bumps work only in pairs: #1619 + #1617, #3748 + #3750, and #3747 also needs `react`. Next.js on main (15.5.24) is below the 15.5.29 security release, so `next` and `eslint-config-next` must be bumped together.
- #3270 would undo the released navigation (#3845–#3854). Close it, but first move #3269's still-needed part, which lives only in #3270. Likewise #3649 lives only in open #3651.
- Base branch already merged or closed, retarget to `main` before merging: #3657, #3221 → #3222, #3604, #3289, #3311, #2812, #2811 and #2923.

**Conflicts with newer owner decisions:**
- #3019 (RLS initplan) would reset seven policies that later security migrations changed. Do not apply; rebuild from the live policies if the speed-up is still wanted.
- #3324 has a version that sorts before the applied 20261128142955 and would silently undo #3301's reply moderation. It needs a new timestamp and the current function bodies.
- Pricing: three competing tier sets, #3184 (11-10, corrected 11-15), #3595 (11-22) and #3752 (approved as the target 11-24). #3752 is the newest decision, and it is not on `main`. Current selling prices on `main` and in production remain €0 / €99 per month. The V8 candidate, "€99 = up to 10 positions", `PLAN_CATALOGUE_V2` and the €600–€1,900 packages must not be activated.
- VAT: the #2701 memo ("keep Stripe Tax if VAT registration is confirmed") contradicts the claims registry on `main` (`apps/web/lib/public-claims/registry.ts:367`, "owner refused Stripe Tax registration"), while checkout sends `automatic_tax: true`.
- #3697's copy is partly untrue after #2946 (merged 11-28). Its SQL is not approved.
- #3825 conflicts with the final Living CV standard of 2026-11-26. #3307 predates decisions 0032 and 0034.
- Older registers still claim to be canonical without a superseded marker: `docs/PREMIUM_COMPLETION_REGISTER.md`, `docs/launch/FINAL_COMPLETION_REGISTER.md`, `docs/launch/LAUNCH_CRITICAL_COMPLETION_TRACKER.md` and `docs/master/LABOURMARKET-FUNCTIONAL-AUDIT.md`. The canonical registers are this file and `FUNCTION_REGISTER.md`.

**Lost or unfinished owner assignments:**
- #3696: duplicate "skill backed" rules still disagree with the CV tier (`lib/profile/skill-evidence.ts:38`).
- #3714: the ISO-1..6 data gaps from the 11-23 addendum.
- #3779: the decision 0034 page-length check.
- #2780: the journal comma-splitting P1 follow-up, still unverified on `main`.
- Register rows 3.37–3.43.
- The 2026-11-13 FREE-limit transition: customer notice, stored 30-day date and reminder.
- #3226: chat e-mail on by default, owner decision 11-11, not shipped.
- The #3752 build order: caps, agency tools, storage, AI quota and integrations.
- Issue #3373: vitest never runs tests under `app/**`.

**Priority order for completion:**
1. Production walks: #3859, then #3860.
2. Revenue path to an organization paying today at the current €99: #3417 VIP (owner SQL approval; the pilot ended 11-22, so the owner's own organization is now capped at FREE), #3047, #2441, #2704, then #2842 terms, the VAT decision and the refund policy.
3. Security: the Next.js bump; #2440 (SEC-11, approval needed).
4. Green ready items: #3670, #3721, #3708, #3709, #2970, #3701, #3801, #3796, #3713 (fix the "złoty" blocker first).
5. Register and ledger gaps.
6. Owner-gated features in the owner's order.

### Open PRs and outstanding gates

GitHub snapshot 2026-11-29 09:24:01 UTC. **105 open**. 89 drafts and 16 ready for review. 63 carry the human-gate label. Unknown mergeability or missing checks do not establish readiness. [Current open PRs](https://github.com/bandymuks1-stack/labourmarketai/pulls).

<details><summary>Every open PR, base branch and recorded gate</summary>

| PR | Work | Review status | Merge / GitHub state | Base | Recorded blockers / checks |
|---|---|---|---|---|---|
| [#3857](https://github.com/bandymuks1-stack/labourmarketai/pull/3857) | fix: open the referenced record from worker and organization notices | Ready for review | mergeable / blocked | `main` | 9 pending |
| [#3825](https://github.com/bandymuks1-stack/labourmarketai/pull/3825) | fix(cv): keep graph labels short and distinguish contexts | Draft | unknown / unknown | `main` | Failed: core-journeys |
| [#3814](https://github.com/bandymuks1-stack/labourmarketai/pull/3814) | fix(public): owner decisions 11-24 — short claim, Sign up button, pricing folds, onboarding, gold accents | Ready for review | unknown / unknown | `main` | Checks reported |
| [#3801](https://github.com/bandymuks1-stack/labourmarketai/pull/3801) | ci: heavy non-required checks wait for a PR to be ready | Draft | unknown / unknown | `main` | Failed: core-journeys |
| [#3796](https://github.com/bandymuks1-stack/labourmarketai/pull/3796) | docs(agents): attribute the deploy-freeze emergency rule honestly | Draft | unknown / unknown | `main` | Checks reported |
| [#3772](https://github.com/bandymuks1-stack/labourmarketai/pull/3772) | fix(prod-qa): living CV screens target the worker's own CV; readable labels (P0) | Draft | unknown / unknown | `main` | Owner decision H (2026-12-02) realised; carries #3766 and #3763; RED walk family, human gate |
| [#3766](https://github.com/bandymuks1-stack/labourmarketai/pull/3766) | fix(prod-qa): provision the living CV account past onboarding; name the cause | Closed | — | `main` | Carried by #3772 |
| [#3763](https://github.com/bandymuks1-stack/labourmarketai/pull/3763) | test(prod-qa): an unavailable read is not a living CV screen | Closed | — | `main` | Carried by #3772 |
| [#3752](https://github.com/bandymuks1-stack/labourmarketai/pull/3752) | docs(commercial): approved target tiers FREE/START €95/BUSINESS €495/PREMIUM €995 + sale gate | Draft | unknown / unknown | `main` | Owner gate |
| [#3750](https://github.com/bandymuks1-stack/labourmarketai/pull/3750) | chore(deps): Bump @expo/metro-runtime from 57.0.14 to 57.0.18 | Ready for review | unknown / unknown | `main` | Checks reported |
| [#3749](https://github.com/bandymuks1-stack/labourmarketai/pull/3749) | chore(deps): Bump @supabase/supabase-js from 2.106.0 to 2.119.2 | Ready for review | unknown / unknown | `main` | Checks reported |
| [#3748](https://github.com/bandymuks1-stack/labourmarketai/pull/3748) | chore(deps): Bump expo from 57.0.18 to 57.0.33 | Ready for review | unknown / unknown | `main` | Checks reported |
| [#3747](https://github.com/bandymuks1-stack/labourmarketai/pull/3747) | chore(deps): Bump react-dom and @types/react-dom | Ready for review | unknown / unknown | `main` | Failed: e2e-smoke, quality |
| [#3737](https://github.com/bandymuks1-stack/labourmarketai/pull/3737) | test(hiring): prove an application stays on the person's own side | Draft | unknown / unknown | `main` | Failed: signup-isolated |
| [#3731](https://github.com/bandymuks1-stack/labourmarketai/pull/3731) | test(roster): prove a roster name with no account reaches a Living CV | Draft | unknown / unknown | `main` | Failed: signup-isolated |
| [#3721](https://github.com/bandymuks1-stack/labourmarketai/pull/3721) | fix(ui): services and candidate drafts use the shared Button | Draft | unknown / unknown | `main` | Checks reported |
| [#3713](https://github.com/bandymuks1-stack/labourmarketai/pull/3713) | refactor(readers): six readers share foldText (AI-10) | Ready for review | unknown / unknown | `main` | Checks reported |
| [#3709](https://github.com/bandymuks1-stack/labourmarketai/pull/3709) | fix(projects): the project manager's buttons are the shared Button | Draft | unknown / unknown | `main` | Checks reported |
| [#3708](https://github.com/bandymuks1-stack/labourmarketai/pull/3708) | fix(ui): three view switches use the shared chip | Draft | unknown / unknown | `main` | Checks reported |
| [#3701](https://github.com/bandymuks1-stack/labourmarketai/pull/3701) | test(e2e): the Living CV survives signing out and back in | Draft | unknown / unknown | `main` | Checks reported |
| [#3697](https://github.com/bandymuks1-stack/labourmarketai/pull/3697) | fix(marketplace): accepted service request says what is not built yet | Draft | unknown / unknown | `main` | Checks reported |
| [#3670](https://github.com/bandymuks1-stack/labourmarketai/pull/3670) | fix(offers): thumb-sized offer buttons; walk the subcontractor chain on screen | Draft | unknown / unknown | `main` | Checks reported |
| [#3657](https://github.com/bandymuks1-stack/labourmarketai/pull/3657) | feat(privacy): providers see only order pseudonyms, never a need id [needs-human-gate] | Draft | mergeable / unstable | `feat/cc/red-open-need-messaging` | Owner gate Ā· Failed: migration-safety |
| [#3654](https://github.com/bandymuks1-stack/labourmarketai/pull/3654) | ci(signup-isolated): fit the job budget; P-15 evidence and profile loops at 375 | Draft | unknown / unknown | `main` | Failed: signup-isolated |
| [#3651](https://github.com/bandymuks1-stack/labourmarketai/pull/3651) | feat(offers): agencies propose named candidates on open needs, anonymised | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: migration-safety |
| [#3626](https://github.com/bandymuks1-stack/labourmarketai/pull/3626) | fix(privacy): respectful address in the consent strings and the sign-up legal notice (lt jūs, nl u, pl Państwo) | Draft | unknown / unknown | `main` | Owner gate |
| [#3614](https://github.com/bandymuks1-stack/labourmarketai/pull/3614) | fix(pricing): the paid card names only what the paid plan adds | Draft | unknown / unknown | `main` | Owner gate |
| [#3604](https://github.com/bandymuks1-stack/labourmarketai/pull/3604) | perf(rls): let 18 worker-lookup policies use the workers index [needs-human-gate] | Draft | conflicting / dirty | `fix/cc/security-p0-db` | Owner gate Ā· Merge conflict |
| [#3464](https://github.com/bandymuks1-stack/labourmarketai/pull/3464) | feat(organization-cv): public company CV via one k>=5 database function (RED) | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality |
| [#3417](https://github.com/bandymuks1-stack/labourmarketai/pull/3417) | feat(billing): permanent VIP organizations hold the highest plan | Draft | unknown / unknown | `main` | Owner gate |
| [#3353](https://github.com/bandymuks1-stack/labourmarketai/pull/3353) | RED draft: an agency's placement term, accepted at the hire decision; opt-in to a suggested agency (Lane H) | Merged 2026-12-23 | — | `main` | — |
| [#3350](https://github.com/bandymuks1-stack/labourmarketai/pull/3350) | test(e2e): two example CVs from synthetic accounts, kept as CI screenshots | Draft | unknown / unknown | `main` | Checks reported |
| [#3347](https://github.com/bandymuks1-stack/labourmarketai/pull/3347) | docs(education): design for the public programme catalogue and institution↔employer cooperation (Lane L) | Draft | unknown / unknown | `main` | Checks reported |
| [#3324](https://github.com/bandymuks1-stack/labourmarketai/pull/3324) | feat(db): a moderator who is a party to an experience is refused in the database (2.24) [RED] | Draft | unknown / unknown | `main` | Owner gate |
| [#3320](https://github.com/bandymuks1-stack/labourmarketai/pull/3320) | RED draft: company registration e-mails, request alerts and delivery control (Lane N) | Draft | unknown / unknown | `main` | Owner gate |
| [#3311](https://github.com/bandymuks1-stack/labourmarketai/pull/3311) | RED draft: a former worker can claim the history an organization holds (Lane H) | Draft | mergeable / clean | `feat/cc/ui-primitives` | Owner gate |
| [#3307](https://github.com/bandymuks1-stack/labourmarketai/pull/3307) | feat(marketing): audience pages for education and service providers | Draft | unknown / unknown | `main` | Checks reported |
| [#3305](https://github.com/bandymuks1-stack/labourmarketai/pull/3305) | test(billing): pin the FREE-limit transition rules | Draft | unknown / unknown | `main` | Owner gate |
| [#3296](https://github.com/bandymuks1-stack/labourmarketai/pull/3296) | perf(auth): the login form is in the server HTML [needs-human-gate] | Draft | unknown / unknown | `main` | Owner gate |
| [#3295](https://github.com/bandymuks1-stack/labourmarketai/pull/3295) | RED draft: a team's company, a role in a team (team-lead label), a role on a project (Lane H design note) | Draft | unknown / unknown | `main` | Owner gate |
| [#3292](https://github.com/bandymuks1-stack/labourmarketai/pull/3292) | feat(invitations): decline an invitation from your own list (RED draft, not applied) | Draft | unknown / unknown | `main` | Owner gate |
| [#3289](https://github.com/bandymuks1-stack/labourmarketai/pull/3289) | feat(teams): team structure views on the shared StructureTree; name search when inviting (Lane H, PR 3) | Draft | mergeable / clean | `feat/cc/ui-primitives` | Checks reported |
| [#3276](https://github.com/bandymuks1-stack/labourmarketai/pull/3276) | test(e2e): worker fills profile and CV, employer search, CV isolation | Ready for review | unknown / unknown | `main` | Checks reported |
| [#3270](https://github.com/bandymuks1-stack/labourmarketai/pull/3270) | feat(nav): signed-in home on the shared goal navigator (Lane A2 on Lane A's components) | Draft | mergeable / clean | `feat/cc/nav-v2` | Checks reported |
| [#3256](https://github.com/bandymuks1-stack/labourmarketai/pull/3256) | feat(demand): unconfirmed companies' needs public only by explicit consent (RED, principle C) | Draft | unknown / unknown | `main` | Owner gate |
| [#3254](https://github.com/bandymuks1-stack/labourmarketai/pull/3254) | feat(chat): work history, plan and search reads for assistants | Draft | unknown / unknown | `main` | Checks reported |
| [#3252](https://github.com/bandymuks1-stack/labourmarketai/pull/3252) | fix(billing): paused grants no grace; prove the test-mode lifecycle | Draft | unknown / unknown | `main` | Owner gate |
| [#3249](https://github.com/bandymuks1-stack/labourmarketai/pull/3249) | fix(chat): attachment links work for 60 s instead of 300 s | Draft | unknown / unknown | `main` | Checks reported |
| [#3248](https://github.com/bandymuks1-stack/labourmarketai/pull/3248) | feat(db): save_customer_request_v2, a buyer request records kind and language (RED) | Draft | unknown / unknown | `main` | Owner gate |
| [#3239](https://github.com/bandymuks1-stack/labourmarketai/pull/3239) | test(chat): A-B-C chat-revocation production walk and attachment proof | Draft | unknown / unknown | `main` | Checks reported |
| [#3238](https://github.com/bandymuks1-stack/labourmarketai/pull/3238) | docs(security): chat alert race, one-line status in the register | Draft | unknown / unknown | `main` | Checks reported |
| [#3232](https://github.com/bandymuks1-stack/labourmarketai/pull/3232) | feat(privacy): Swedish consent texts with the RED hash re-pin (draft, not applied) | Draft | unknown / unknown | `main` | Owner gate |
| [#3230](https://github.com/bandymuks1-stack/labourmarketai/pull/3230) | feat(ops): operator alerts for waiting company applications (RED draft) | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: signup-isolated |
| [#3226](https://github.com/bandymuks1-stack/labourmarketai/pull/3226) | feat(chat): new-message e-mail on by default, with opt-out | Draft | conflicting / dirty | `fix/cc/chat-revoked-no-alerts` | Owner gate Ā· Merge conflict |
| [#3222](https://github.com/bandymuks1-stack/labourmarketai/pull/3222) | feat(mcp): job-list widget for the ChatGPT door (Apps SDK) | Draft | conflicting / dirty | `feat/cc/chatgpt-public-jobs` | Merge conflict |
| [#3221](https://github.com/bandymuks1-stack/labourmarketai/pull/3221) | feat(mcp): public job search without sign-in on the ChatGPT door [owner gate] | Draft | mergeable / clean | `feat/cc/chatgpt-tool-profile` | Owner gate |
| [#3220](https://github.com/bandymuks1-stack/labourmarketai/pull/3220) | feat(auth): bearer tokens admitted only for their audience (C-3) [owner gate] | Draft | unknown / unknown | `main` | Owner gate |
| [#3214](https://github.com/bandymuks1-stack/labourmarketai/pull/3214) | feat(company): signed-in company search, unconfirmed companies marked (RED draft, D2) | Draft | unknown / unknown | `main` | Owner gate |
| [#3208](https://github.com/bandymuks1-stack/labourmarketai/pull/3208) | fix(company-need): an answer the company did not give is stored as unknown (RED) | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality |
| [#3178](https://github.com/bandymuks1-stack/labourmarketai/pull/3178) | feat(seo): RU and TR worker guides for ten European countries | Draft | unknown / unknown | `main` | Failed: quality |
| [#3173](https://github.com/bandymuks1-stack/labourmarketai/pull/3173) | feat(jobs): country filter on the one public search [needs-human-gate] | Draft | mergeable / unstable | `feat/cc/jobs-narrow-search-table` | Owner gate Ā· Failed: quality |
| [#3166](https://github.com/bandymuks1-stack/labourmarketai/pull/3166) | feat(ai): monthly euro cap on AI vendor runs | Ready for review | unknown / unknown | `main` | Checks reported |
| [#3047](https://github.com/bandymuks1-stack/labourmarketai/pull/3047) | fix(billing): checkout route refuses a recurring order during the pilot pass [RED] | Draft | unknown / unknown | `main` | Owner gate |
| [#3021](https://github.com/bandymuks1-stack/labourmarketai/pull/3021) | chore(db): drop the exact-duplicate vacancy board index [RED, not applied] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality |
| [#3019](https://github.com/bandymuks1-stack/labourmarketai/pull/3019) | perf(db): row-independent policy calls run once per statement [RED] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality |
| [#2996](https://github.com/bandymuks1-stack/labourmarketai/pull/2996) | feat(seo): keyset sitemap paging [RED, not applied] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: migration-safety, quality |
| [#2993](https://github.com/bandymuks1-stack/labourmarketai/pull/2993) | feat(jobs): country + city for signed-out visitors [RED, not applied] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: migration-safety, quality |
| [#2970](https://github.com/bandymuks1-stack/labourmarketai/pull/2970) | fix(ops): ai-failing counts technical failures over attempted runs | Ready for review | unknown / unknown | `main` | Checks reported |
| [#2924](https://github.com/bandymuks1-stack/labourmarketai/pull/2924) | fix(oauth): consent screen names each permission in plain words + revoke path | Draft | unknown / unknown | `main` | Failed: quality |
| [#2923](https://github.com/bandymuks1-stack/labourmarketai/pull/2923) | feat(mcp): curated assistant toolset for OAuth clients (10.4, RED draft, X-2) | Draft | mergeable / clean | `fix/cc/mcp-c3-audience` | Owner gate |
| [#2886](https://github.com/bandymuks1-stack/labourmarketai/pull/2886) | feat(agentai): daily aggregate growth export (registrations by utm, active + completed Living CVs) [RED] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality |
| [#2842](https://github.com/bandymuks1-stack/labourmarketai/pull/2842) | docs(legal): paid-services terms draft v2 + EN + checkout checklist (for legal review, not published) | Draft | unknown / unknown | `main` | Checks reported |
| [#2812](https://github.com/bandymuks1-stack/labourmarketai/pull/2812) | feat(auth): user-controlled OAuth permissions — choose, review, change, revoke (B3, RED) | Draft | mergeable / unstable | `feat/cc/mcp-scopes` | Owner gate Ā· Failed: migration-safety, quality, CodeQL |
| [#2811](https://github.com/bandymuks1-stack/labourmarketai/pull/2811) | feat(db): OAuth door gate for direct database access (B1b, RED, ships off) | Draft | mergeable / unstable | `fix/cc/oauth-token-door-only` | Owner gate Ā· Failed: migration-safety |
| [#2809](https://github.com/bandymuks1-stack/labourmarketai/pull/2809) | ci(oauth): isolated OAuth test job on a local Supabase stack (B5a, RED) | Draft | unknown / unknown | `main` | Owner gate |
| [#2747](https://github.com/bandymuks1-stack/labourmarketai/pull/2747) | feat(privacy): free workers discoverable by default — one ledger, notice first, one-tap objection [RED] | Draft | unknown / unknown | `main` | Owner gate |
| [#2746](https://github.com/bandymuks1-stack/labourmarketai/pull/2746) | feat(db): listing closed outcome + discarded draft never reopens [RED, NOT applied] | Draft | unknown / unknown | `main` | Owner gate |
| [#2713](https://github.com/bandymuks1-stack/labourmarketai/pull/2713) | feat(marketplace): goods purchase requests on listings, delivery fields [RED] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality |
| [#2704](https://github.com/bandymuks1-stack/labourmarketai/pull/2704) | feat(billing): organization invoices inside the account billing section (RED) | Draft | unknown / unknown | `main` | Owner gate |
| [#2701](https://github.com/bandymuks1-stack/labourmarketai/pull/2701) | fix(billing): drop unproven VAT promise; record Stripe Tax decision | Draft | unknown / unknown | `main` | Owner gate |
| [#2693](https://github.com/bandymuks1-stack/labourmarketai/pull/2693) | feat(db): vacancy retention reads protected ids; pin sentinel search_path [RED] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: migration-safety |
| [#2685](https://github.com/bandymuks1-stack/labourmarketai/pull/2685) | feat(billing): Stripe Tax evidence + review routing, switched OFF (RED) | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: migration-safety, quality |
| [#2682](https://github.com/bandymuks1-stack/labourmarketai/pull/2682) | fix(billing): the pilot pass shows its plan name, fixed term and amount | Draft | unknown / unknown | `main` | Owner gate |
| [#2647](https://github.com/bandymuks1-stack/labourmarketai/pull/2647) | feat(lmc): Stripe TEST top-ups credit once per payment [RED] | Draft | unknown / unknown | `main` | Owner gate |
| [#2474](https://github.com/bandymuks1-stack/labourmarketai/pull/2474) | feat(billing): free plan opens 3 unique worker profiles per organization [RED] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: migration-safety |
| [#2471](https://github.com/bandymuks1-stack/labourmarketai/pull/2471) | feat(privacy): external profile links shared only through the worker's per-company grant [RED] | Draft | unknown / unknown | `main` | Owner gate |
| [#2463](https://github.com/bandymuks1-stack/labourmarketai/pull/2463) | feat(db): ESCO cold locales archived on the VPS, hot set = UI locales [RED, not applied] (decision 0026) | Draft | unknown / unknown | `main` | Owner gate |
| [#2454](https://github.com/bandymuks1-stack/labourmarketai/pull/2454) | test(e2e): external MCP client conformance walk — DCR, PKCE, consent, token, use, refresh, revoke | Draft | unknown / unknown | `main` | Owner gate |
| [#2441](https://github.com/bandymuks1-stack/labourmarketai/pull/2441) | feat(billing): the second owner act — live checkouts need live_payments_enabled [RED: billing, no migration] | Draft | unknown / unknown | `main` | Owner gate |
| [#2440](https://github.com/bandymuks1-stack/labourmarketai/pull/2440) | fix(db): null-safe owner check in append_assistant_message [RED, NOT applied] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality, Vercel |
| [#2420](https://github.com/bandymuks1-stack/labourmarketai/pull/2420) | perf(db): supply-count cron skips the full scan when nothing changed [RED, not applied] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality, Vercel |
| [#2418](https://github.com/bandymuks1-stack/labourmarketai/pull/2418) | perf(spine): team-offer badge counts in one read [RED, not applied] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality, Vercel |
| [#2362](https://github.com/bandymuks1-stack/labourmarketai/pull/2362) | docs(evidence): historical date correction v1, held (option C), no migration | Draft | unknown / unknown | `main` | Checks reported |
| [#2356](https://github.com/bandymuks1-stack/labourmarketai/pull/2356) | chore(deps-dev): Bump eslint-config-next from 15.5.24 to 15.5.29 in the next-framework group across 1 directory | Ready for review | unknown / unknown | `main` | Failed: quality |
| [#2235](https://github.com/bandymuks1-stack/labourmarketai/pull/2235) | feat(db): RED draft — service_role-only expiry sweeps (needs-human-gate, NOT applied) | Draft | unknown / unknown | `main` | Owner gate |
| [#2227](https://github.com/bandymuks1-stack/labourmarketai/pull/2227) | feat(ingestion): vacancy scheduler watchdog migration (RED - human gate) | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality |
| [#2203](https://github.com/bandymuks1-stack/labourmarketai/pull/2203) | feat(finance): project-to-invoice lifecycle v1 [RED, needs-human-gate, NOT applied] | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: migration-safety, quality, signup-isolated |
| [#2198](https://github.com/bandymuks1-stack/labourmarketai/pull/2198) | feat(voice): transcription production deploy bundle + runbook (COM-6) | Ready for review | unknown / unknown | `main` | Checks reported |
| [#2165](https://github.com/bandymuks1-stack/labourmarketai/pull/2165) | feat(worker-activation): Nonstop inbound worker -> signup -> existing consent + supply-declaration screen (REVIEW ONLY; migration unapplied) | Draft | unknown / unknown | `main` | Owner gate |
| [#1835](https://github.com/bandymuks1-stack/labourmarketai/pull/1835) | test(global-access): production walk + local spec for LT SE DE IE VN US SA GE PH — draft keeps the picked country, onboarding offers every ISO country | Ready for review | unknown / unknown | `main` | Checks reported |
| [#1620](https://github.com/bandymuks1-stack/labourmarketai/pull/1620) | chore(ci): bump actions/upload-artifact from 4 to 7 | Ready for review | unknown / unknown | `main` | Checks reported |
| [#1619](https://github.com/bandymuks1-stack/labourmarketai/pull/1619) | chore(ci): bump github/codeql-action/init from 4.37.3 to 4.37.9 | Ready for review | unknown / unknown | `main` | Failed: Analyze (javascript-typescript) |
| [#1617](https://github.com/bandymuks1-stack/labourmarketai/pull/1617) | chore(ci): bump github/codeql-action/analyze from 4.37.3 to 4.37.9 | Ready for review | unknown / unknown | `main` | Failed: Analyze (javascript-typescript) |
| [#1577](https://github.com/bandymuks1-stack/labourmarketai/pull/1577) | feat(catalogue): office & professional professions — seed, mirror, lexicon (W6 G-D2, RED draft) | Draft | unknown / unknown | `main` | Owner gate Ā· Failed: quality |
| [#1045](https://github.com/bandymuks1-stack/labourmarketai/pull/1045) | fix(admin): repair the founder admin-grant path — narrow service_role column grants (owner-gated, UNAPPLIED) | Draft | unknown / unknown | `main` | Owner gate |

</details>

---

## 1. Protocol (binding for every session working on labourmarketai)

### 1.1 Before starting — is it already being done?
0. Read [`FUNCTION_REGISTER.md`](FUNCTION_REGISTER.md): a `LIVE_VERIFIED` function is not re-tested or re-built
   without a concrete regression or a change that can affect it (owner order 2026-10-28).
1. `git fetch origin` and read §3 of this file on `main` **and** on open PR branches
   that edit it.
2. Search open PRs and branches for the area (title, touched files).
3. Where the session can, list sessions (`list_sessions`) and read the last owner
   message of any session whose title matches the area.
4. If a live claim exists (§1.5 freshness) → do not start a parallel slice. Either
   pick other work, or record a dependency on that claim.

### 1.2 Claiming and project-wide limits

**Owner order 2026-12-05, reframed by the owner directive of 2026-12-09 ([AGENTS.md](../../AGENTS.md#owner-directive-prs-and-project-management-2026-12-09)): the numbers below limit uncontrolled work, not needed work. When they block rational work, change them through the protection-mechanism gate. Never close needed PRs to meet them.**
The project allows **20 open PRs** including drafts and approval waits, and
**10 active work items** across all agents and sessions (raised by the owner
2026-12-09). The limits are enforced on `main` by `.github/scripts/work-in-progress.mjs`.
The signed queue is enabled since 2026-12-19, so the limit applies to the
charged queue: Dependabot version bumps and parked PRs are outside it. An
ACTIVE reservation before a PR opens uses one active slot and reserves one PR
slot. Moving a claim to WAITING for CI, review or approval releases its active
slot while the open PR keeps its PR slot. After finishing, take the
next existing PR. While above the cap, finish, review, test or retire
existing work. Reopening requires admission. Only a separate owner decision
for a critical production or security incident permits exceeding these
limits. All existing owner, merge and RED migration gates apply.

Before a new branch, check open PRs and their diffs, local and remote refs,
worktrees, the function register and merged implementations. One register
item has one implementation direction, branch and executor. Fix conflicts,
failing tests and old code on the existing PR.

**An open PR is its own reservation (owner order 2026-12-22).** A project
branch PR with exactly one known `Work item:` line is admitted without a
register write when no other open PR and no live claim holds its item or
branch and a place is free. Two PRs naming one item are both refused until one
changes. Places go in the order they were taken: at opening or reopening, or,
for a PR with a WAITING claim, when it last left draft. A later event on another
PR never takes the place of an admitted one; only the latecomer is refused. An
unclaimed draft uses an active slot from when it became a draft; ready for
review it uses only its PR slot. A claim whose PR is merged or closed holds no
slot, item or branch, and a dispatcher finishes it later. A claim without a PR
keeps its item and branch until a dispatcher finishes it. A claim is still
needed to hold an item before its PR exists, and to park a PR.

What is soft: a PR already refused for a full queue can pass on a later event
when GitHub does not return another PR's events, or when a Dependabot PR is
what fills the queue. A PR leaves the count of 10 when it is marked ready for
review. The writer never pauses a draft into a 31st parked PR, but converting a
ready PR with a WAITING claim to draft is not limited; above 30 no new work is
admitted. A parked PR marked ready while the queue is full is refused, but an
edit made before GitHub lists that event can pass. Reopening a ready PR whose
ACTIVE claim was never finished revives that claim without the check of 10.
While GitHub does not return events, a PR taking a place can be refused; a later
edit or a re-run clears it.

The coordinator serializes reservations in the [existing lane issue](https://github.com/bandymuks1-stack/labourmarketai/issues/3265).
Until verified #3801 activation, keep the current owner-authored lane entry
and one line per claim. After activation, the authenticated coordinator
administers technical reservations under the same limits and records assigned
sessions on reserve, resume, transfer or release. The single executor writes
one signed register snapshot in #3265. Both existing gates verify its pinned
App identity and signature. Unsigned App or machine-user comments grant no
slots. Only the existing owner path can authorize an owner-only exception.
Agents check their session against the same register. Activating #3801 does
not give agents their own GitHub identity: until the owner completes identity
separation (OI-172), agents still act through the owner's account, and they
use their own identity for branch and PR work only after that separation.

```text
WIP: OI-123 fix/example session-id ACTIVE
WIP: FN-2.13 fix/example-other session-id WAITING #1234@2026-12-05T11:00:00Z
```

Use the actual register row, branch and native session ID. Update the same
entry in place. Use ACTIVE while working, WAITING during a gate or dependency,
and DONE when released. When admission passes, link the PR number and its
current opening or reopening timestamp from GitHub. A link from an older
opening cannot admit a reopened PR. Before granting a slot, run
`node .github/scripts/work-in-progress.mjs reserve-check <register-id> <branch> <session-id>`
and re-read all open PRs and claims. Count reservations without a PR, and
check both limits and duplicate register IDs and branches. One coordinator
handles reservations at a time. Transfer the existing lane when handing over.

After reservation, run `node .github/scripts/work-in-progress.mjs preflight <register-id> <branch> <session-id>`
from current main before creating the branch. Add one
`Work item: <register-id>` line to the PR description and update the §3 row.
Existing PRs keep receiving fixes, tests and reviews through the usual gates.
When adopting this policy, seed the lane with the work items actively being
handled. For an existing PR run `node .github/scripts/work-in-progress.mjs resume-check <PR> <session-id> [<register-id>]`
before taking an active slot. Supply an existing register ID for older PRs
without the field. A claimed new or reopened PR resumes only after its current
opening period has passed admission and been linked in the lane; an unclaimed
one is claimed under its own admission checks. The
coordinator uses the same entry when releasing or resuming a slot. The
open backlog does not block resumption of admitted work.

The trusted base workflow checks admission and reopens against the existing
register and lane claims. An incident exception on an opened PR needs an
unedited comment from the owner, `owner-wip-incident <register-id> <full head SHA> <UTC expiry>`,
valid for at most 24 hours. Before creating an incident branch, the owner
posts an unedited `owner-wip-reserve <register-id> <branch> <UTC expiry>`
comment in the lane issue with the same expiry rules. Agents never post either
owner approval command. Distinguishing an owner's authorization
from an agent's requires separate identities.

GitHub Actions receives the open event after GitHub has created the PR.
The coordinator serializes reservations and preflight checks agent intake.
An active reservation counts toward the open-PR limit until its matching
PR opens. Issue comment edits do not provide an atomic transaction. Keep
one coordinator writing the lane and verify the snapshot after each update.

The read-only verifier uses the default-branch commit of the event and the
exact PR head. A separate job publishes `architecture-protection/head` on
that same-repository head without checking out code. A success requires
the verified default-branch commit to still be current. If main advances,
trigger a fresh PR event. Rerunning an old event keeps its original SHA.
Editing or deleting an owner approval invalidates the status even on a PR
whose recorded base predates the current main tip.

After the authorized merge, verify a pass, a controlled refusal and
revocation on an existing PR. Confirm the exact head and provider in
GitHub. With separate owner authorization, add the context to the existing
required checks on main, preserving `quality` and `migration-safety`.
Require the verified GitHub Actions source and up-to-date branches.
Move agent access to a separate repository-scoped identity and keep the
owner as the sole Code Owner. Verify the owner can review agent-authored
changes before enforcing Code Owner approval. An author cannot approve
their own PR. Until the identities are separate, a login alone cannot
prove which person or session approved a change.

On a personal repository, the owner can authorize a GitHub App scoped
to this repository. For an agent that pushes branches and opens PRs, use
Contents and Pull requests write access and read access to the lane issue.
Grant Workflows write access only for separately authorized workflow edits.
The agent needs no Administration, Commit statuses write, Checks write or
protection bypass. The isolated publisher uses the workflow token.
Before enforcement, confirm an agent-authored claim is ignored, a matching
owner-authored assignment admits only its named session, and an agent
cannot approve its own protected change. Verify an owner review on the
agent-authored PR and check that a push invalidates the prior approval.
Check that the selected merge mode
and fork policy match the rule. Protect the owner identity and restrict who
can write workflow and status permissions. The status rule controls merge
eligibility. Direct PR opening in GitHub is still possible.

Record open PRs, merges, justified closures, approval-ready PRs and blockers
in this register. The baseline is 160 open, 84 drafts on 2026-12-05. Reduce
through 50, then 20, then 10 or fewer. Evaluate completed and verified work,
merges, justified closures, production stability and cost per completion.

### 1.3 Dependencies
Write `Depends on #NNNN` / `Blocks #NNNN` in the PR body and in the §3 row.
A dependent PR merges only after the one it depends on, then merges `main` in.

### 1.4 Completion and deploy
A row moves to `DONE` only with: merge commit on `main` **and** a successful
`Deploy to VPS` run for a commit that contains it (deploy = production). Owner-gated
DB work additionally needs its `APPLIED_LEDGER.md` entry. "Merged but not deployed"
is `WAITING (deploy)`, not `DONE`. Production verification level is stated
honestly: `LIVE_VERIFIED` (walked in production), `CI_ONLY`, `NOT_VERIFIED`.

### 1.5 Stale owners — never take over active work by mistake
A claim is **live** if any of: a push to its branch, a PR comment/review answer, or
activity in its named session within the last **24 h**. It is **stale** only when
all three are older than 24 h. A stale claim is marked `STALE?` in §3 with the
evidence; it may be taken over only after (a) the owner says so, or (b) 24 h more
pass after the `STALE?` mark with no reaction. Taking over = new commits on top
(merge, never rebase/force-push someone else's branch) and a PR comment saying so.
Never close, delete or reset another session's branch or PR.

### 1.6 Migration lane — one production DB change at a time
- Only one session holds the **migration lane** (§2). Take it by editing §2 before
  `apply_migration`; release it after the ledger entry and guard pins are pushed.
- RED migrations: owner approval must name *that* migration; approval for one never
  covers another (owner rule repeated 2026-10-27/28).
- The shared guard pin lists (`docs/APPLIED_LEDGER.md`,
  `apps/web/lib/guards/*migration*` counters, `booking-engagement-end-v1.test.ts`
  migration set) conflict between any two DB PRs. The PR merged second resolves the
  conflict by merging `main` in; the session holding the lane goes first.
- A migration applied in production MUST be on `main` within 24 h, or be recorded
  in §4 "drift" with the reason. Production must never hold SQL that `main` lacks
  without a written note (re-run hazard).

### 1.7 Deploy lane
`deploy-vps.yml` deploys `main` after Quality Gates; merges serialize there. A
session merging a change that needs a post-deploy check writes `WAITING (deploy)`
and verifies after the run for its commit succeeds. Do not merge while another
session's owner-gated production step (migration apply, live send) is mid-flight in
§2 unless the PRs are independent.

### 1.7a Walk lane — one production walk at a time
**At most one production walk at a time, and never during a deploy or an import.**
This holds for every session and every workflow that walks production.

Before dispatching a walk, check that nothing else is walking production, that no
`deploy-vps.yml` run is active, that no Quality Gates run on `main` is active, and that no import
is running. A successful Quality Gates run on `main` starts a deploy within seconds, so an
active one is a deploy on its way.

**The brakes do not enforce all of this yet.** `prod-qa-walk.yml` brake (e) looks only at
active `deploy-vps.yml` runs and any that ended under 5 min ago, and only at two moments before
the walk starts. It can't see Quality Gates on the way to a deploy or a deploy that starts
during the walk, and `deploy-vps.yml` doesn't check for walks. No brake looks at imports.
`ios-signed-in.yml` can walk production outside the `prod-qa-walk` concurrency group and
without the brakes. Until that changes, this rule depends on the person or session dispatching.

**Evidence, 2026-11-04 (correlation only, cause not proven):** the coordinator measured a walk
burst of 8,119 edge requests per 5 min against 991, origin time going from 156 ms to
1.2–9.6 s, and 9 statement timeouts from 22:38 to 22:42 UTC. Walk run 41925521910 ran from
22:30:28 to 22:43:45. Brake (e) cleared at 22:28:31 and 22:30:03, while Quality Gates for the same
commit was active (22:23:20–22:33:47). Deploy run 41926365186 then started at 22:33:51 and
shipped from 22:38:33 to 22:40:41, inside the walk.

### 1.8 Hand-off
A session that stops writes, in its PR body (or §3 row): current head SHA, what is
proven, what is left, exact next step, and anything waiting on the owner. A
session's transcript is not a hand-off — other sessions may not be able to read it.

### 1.9 What blocks what (no artificial blocks)
Classify every blocker as one of: `SECURITY/DATA` (real stop), `INFRA/CI`,
`NOT_VERIFIED` (unproven, not known broken), `OWNER` (only the owner can do it).
An unrun synthetic E2E is `NOT_VERIFIED` for its own feature only; it never blocks
independent work or launch of other features (owner order 2026-10-28).

---

## 2. Lanes (edit before use, clear after)

| Lane | Holder | Since | What |
|---|---|---|---|
| coordination (this file) | Owner-directed Claude Code handoff | 2026-11-29 | [Current version, current PRs, production evidence and next work](#claude-code-handoff) |
| migration (prod DB) | **Codex `01a211d7-be82-7663-9a36-3ddd8de1707e`** | 2026-11-27 | #3722 owner-approved SQL; all checks passed, manually merged as `384f999fb`. Exact merged hashes verified. APPLIED as ledger `20261128053149`; read-back passed. Lane held only until the receipt push; never reapply. #3111 already applied and verified; never reapply. |
| live sends (e-mail to real people) | reprocess: manual only, under `flock`; **do not run `resolve_reservations` until #2858 is applied** | 2026-10-28 09:00Z | partner intake mails live (each through the address lock since `ae60b244`). Ledger `invitation` since 10-26: 51 mails / 51 recipients, 0 duplicates; 15 rows `pending/not_sent` |
| deploy | Serialized through `deploy-vps.yml` | 2026-11-29 | [Current release and its production evidence](#claude-code-handoff). One production walk at a time after the quiet window. |


### 2a. Handover `…16CYcDu` → `…AygGqFo3` (owner order, 2026-10-28 ~06:30Z)

- **#2843**: merged 05:04Z (`7e64b332`); migration `external_referral_reprocess_candidates_v2` = ledger `20261028044705`; production `/api/health` build `c3f440fc` (06:31Z, contains #2843; #2849 and #2852 not deployed yet).
- **45 vs 48** (production DB, read-only, 06:30Z): `email_send_ledger_v1` kind `invitation` since 10-26 = **48 events, 48 unique recipient hashes, 0 duplicates** (20:11Z 10-27 → 05:46Z 10-28). Partner referral rows `nonstop`: 74 rows / 72 unique addresses; `sent` = 48 rows = 48 unique addresses. Of these, **45 went through `reissue` (`resend_count` = 1)** — the reprocess batch, "45/45" — and **3 are first sends (`resend_count` = 0)**, never reissued. 0 rows resent twice; the 2 addresses with duplicate rows were mailed once each. 48 = 45 reissued + 3 first sends; no address received two mails. Which path sent the 3 first sends is not distinguishable from the DB alone.
- **#2852**: auto-merge (enabled 05:55Z by the owner account) completed — **merged 06:08Z (`b0747e50`)** before the handover order, so it could not be switched off; result left for the coordinator to check.
- **#2738 / #2739**: NOT merged, untouched. #2738 ships the forecast recompute route + VPS cron entries — merging it can **activate the forecast cron** → needs its own owner decision on that effect, separate from the as-applied ledger fix (D-1).
- **D-3**: see the D-3 row: the remaining gap is no address-level DB lock between `reissue` and mark-sent, plus the repo script missing `flock`. Proposed fix (RED, owner approval by name): advisory lock on `lower(trim(email))` inside `reissue_external_referral_v1`, an in-flight refusal, a same-address-sent refusal, `flock` in the repo script, and a two-session concurrency test.
- **Governance walk (D-6)**: spec defect — trainee slot has 0 company memberships; `assign_training_v1` assigns active members only. Fix shipped in #2852 (trainee = Alfa member); no walk run since its merge. Owner product question = RED #2816.
- **`…16CYcDu` stopped**: regression queue halted after search-support-privacy (rota-repeat run had already started on Actions); D-8 jobs-search re-run NOT started. #2840 / #2839 not merged (left to coordinator). No new PRs, migrations or sends started.

### 2b. Single control centre (owner order, 2026-10-28 06:37Z)

- Session `local_8d793dee` "LabourMarket.ai projekto koordinavimas" (owner's computer, worktree
  `labourmarket-project-coordination-6df501`) is the **only** main coordinator: PR integration into
  `main`, deploy follow-up, executor assignment, this register. No competing coordination process.
- Previous coordinators: "LabourMarket.ai darbų perimimas" (`…AygGqFo3`, idle), "LabourMarket.ai
  projekto perėmimas" (`…16CYcDu`), cloud coordinator (`…hnVKqGvExp`, handed over). Their results are
  taken over here (§2a, #2851 content merged into this file); they start no new work without an
  assignment from this coordinator. Cloud sessions cannot be messaged from here → coordination with
  them goes through GitHub and this file.
- Status vocabulary (owner, binding): `CODE_COMPLETE` ≠ `MERGED` ≠ `DEPLOYED` ≠ `LIVE_VERIFIED`.
  A green synthetic walk is not a real-user journey confirmation.

---

### 2c. Current coordination — 2026-11-25

Historical continuation. Use the [current handoff](#claude-code-handoff) for final release and migration status.

**Continuation, 2026-11-28:** Codex remains the only active executor; Claude Code
is inactive. Shared continuity rules are on main via #3839. #3111 is applied and
production-verified by Chrome walk `46067486489`; never reapply.
#2642 is deployed. Production jobs-search walk `46118634337` on build
`8758a581` passed the worker's save, retrieve and remove flow. The focused test
selector shipped in #3840. #3722 was deployed and applied through Supabase MCP
as `booking_hire_opens_work_relationship_v1` (ledger `20261128053149`).
Production orders-bookings walk `46112666336` passed the hire, journal approval
and Living CV checks. Do not reapply #3722.

#2795 continues on branch `fix/cc/booking-clash-marker-red` in the existing
`codex-history-reader-20261126` worktree. The owner approved both SQL pairs
and a manual release after required checks. Keep the human-gate label.
Verify merged file digests and apply through Supabase MCP in the tested order:

1. `20261128080150_booking_hire_interval_support_v1` (forward SHA-256
   `B0500FFAAFBD3711D984B7CF34AA9ED9E359AAA269618333BB56EE90FE8D6D7E`).
   Verify the migration ledger, access and installed functions.
2. `20261025190000_booking_clash_acknowledged_marker_v1` (forward SHA-256
   `590634FAF18CDB6D188414BD0223B78B9C76AF3C657EFE084CF00B0AF85EFF8F`).
   Verify the marker and overlap constraint. Run the orders-bookings production
   walk with synthetic users. Check continuity across both booking closures.

Check the production ledger and live state before retrying either SQL call.
Current PR receipts record deployment and verification outcomes.

The 2026-11-25 table below is historical evidence, not the current deployment
or unfinished-work status. Use the continuation above and the current PR bodies.

Codex now holds coordination under the owner's current instruction. This supersedes
older coordinator assignments, without deleting their work or history. The existing
completion roadmap and #3265 remain the shared queue; no second register is created.
The immediate priority is the coherent, reliable new-client journey through the
existing core product. Production Chrome evidence is required for visual acceptance;
remaining agreed functions stay in the same roadmap for subsequent stages.

| Item | State | Evidence / next step |
|---|---|---|
| Verified deployed build | DEPLOYED; partial runtime checks PASS | `880dd76fd50c9de3686dbfad2f4e4fb48dd1b499`; deployment 45618256211; lt/en first-visitor and synthetic signed-in smoke passed; full commercial/visual acceptance pending |
| #3811 | IN_PROGRESS | retry handling corrected; additional deployment-history boundary fix under independent review before merge |
| #3813 | MERGED | `077dd6c3cc7386bfb06298b524cb7ef58c352000`; production queue verification pending |
| #3815 | DEPLOYED | `880dd76fd50c9de3686dbfad2f4e4fb48dd1b499`; production notification walk pending |
| #3782 | MERGED | `0b1f712671ab01e85b8fd6eb8420530d51d3152a`; production visual acceptance pending |
| #3817 | IN_PROGRESS | brigade history regression and affected production checks; CI request-count regressions must be corrected before merge |
| worker-records-exports | FAIL (saved-search step) | 45522721334: both CSV export checks passed; English saved-search strip failed; final isolation step did not run |

GREEN integration uses the existing required checks. RED gates, deploy-freeze,
free-use decision #3594, the one-walk rule and production resource caps remain in
force. A local desktop process alone is not evidence of an active project executor;
no unverified process has been stopped. Production claims require run/build evidence.

## 3. Work register — historical snapshot 2026-11-02 ~13:10Z

Historical owner order 2026-11-02 (superseded for coordinator identity by §2c): `local_8d793dee` was the ONE coordinator; every
active session and window works from THIS file. No second coordination register, no new overall audit.

### 3.0 Rules for every executor (binding)
1. **One task = one executor.** The row in §3.1 names it. Nobody else starts the same work; a duplicate
   is merged into the row's owner or stopped only after its results are handed over (PR, branch, note).
2. **Before starting any work:** `git fetch origin`, read this §3 on `main`, read
   [`FUNCTION_REGISTER.md`](FUNCTION_REGISTER.md), run `gh pr list --state open` and check the area is not
   already claimed (§1.1). Work outside your row → ask the coordinator first.
3. **Status words stay separate** (owner, binding): `CODE_COMPLETE` (code + CI green) ≠ `MERGED` (on
   `main`) ≠ `DEPLOYED` (a `Deploy to VPS` run contains it) ≠ `LIVE_VERIFIED` (walked in production).
4. Every significant state change goes to the coordinator, who publishes ONE consolidated report
   (live / being fixed / blocked / waiting for the owner) and keeps this file current.
5. Priority: P0 = the real core product working and critical defects; extra features run in parallel.

### 3.1 Active executors

| Session | Owns (single executor) | Open PRs | Depends on | State |
|---|---|---|---|---|
| Codex FN-10.22 | Record the approved outbound queue change | docs/codex/handoff-ledger-0102 | #4283 | Merged as `de3d3e36`. The owner separately approved the SQL. Production read-back matched the [applied migration](../APPLIED_LEDGER.md). A consented handoff and matching partner receipt remain to be verified. |
| Codex FN-9.16 | Confirm inbound partner referrals | docs/codex/referral-proof-0102 | #3885, #3887 | Production API verified on 3e379a6b. Outbound handoffs stay with FN-10.22. |
| Codex FN-6.25 | Match the rental date picker to overnight stays and same-day equipment | fix/codex/rental-dates-1229 | #4267 | Review and CI, production proof pending |
| Codex FN-9.25 | Refresh the existing mobile dependency override | fix/codex/dependency-alerts-1229 | #4197 | Review and CI, production proof pending |
| Codex FN-6.21 | Share the public business read within one render and verify the profile to service journey (FN-8.9) | fix/codex/profile-read-1229 | #4220 | Public journey verified on 6edfe82e, recheck after deploy |
| Codex FN-3.41 | Preserve the project list context when returning from a responsibility card | `fix/codex/responsible-project-return` | #4199, #4242 deployed | Read access verified in production. Browser verification pending. |
| Codex OI-3 | Pin and secure the existing VPS watch installer | fix/codex/seo-watch-install-pins | #4278, #3104 | Review and CI, production proof pending |
| Codex FN-4.3 | Keep the journal, conversation and jobs board usable if an impression request fails | `fix/codex/shown-marker-connection-loss` | #868 | Reproduced on the journal with a blocked request. Verify the shared marker and the next visible set. |
| Codex FN-7.1 | Carry a pricing choice to the existing authorized account form | `fix/codex/pricing-plan-continuity` | #4195, G-8.6 | Public prices and pre-consent controls verified on 33e45d29. Navigation change pending production verification. |
| Codex OI-155 | #4231 former manager in the existing read-only CV walk, follow-up to #4021 and #4230 | `codex/cv-former-leader-walk` | #4021 → #4230 → #4231 deployed | #4230 rental and #4231 CV runs in FUNCTION_REGISTER; additional R-2 assertion pending both walks |
| `local_8d793dee` coordinator | PR integration, CI, Codex, deploy, production verification, both registers; dispatches every production-qa walk; owner-decision journeys J-12, J-14, J-17 | #2914, #2915, #2935 | — | IN_PROGRESS |
| `local_816618a9` j15-alert-mail | **J-15** alert / e-mail without signing in (4.9, 5.7, 5.9): production walk through the real QA mailbox, reusing the #2883 isolated proof | — | coordinator dispatches the walk after merge | IN_PROGRESS |
| `local_b55e3e39` j2-evid2-red | **J-2** journal → manager confirms: the EVID-2 integrity item (2.20) prepared as a RED draft | — | owner: EVID-2 | IN_PROGRESS |
| `local_1a4a2a4f` j13-buyer-provider | **J-13** buyer → provider: non-customer becomes a customer in production (6.4) + RED-1 request → offer/contract draft | — | owner: RED-1 | IN_PROGRESS |
| `local_13cb59b3` lane A | the 7 reconciled rows + production proof of partial rows; brigade as a unit (DEM-6) | #2927 (stacked on #2914), #2930 | #2914 | IN_PROGRESS |
| `local_00be3967` mobile | web parity (journal correction, messages, notifications, projects); Android and iOS runs kept apart, device runs from `main` only (iOS correction re-run on `main` assigned 2026-11-02); store-submission preparation | #2929 | owner: store accounts (J-17); RED #2937 for project detail | IN_PROGRESS |
| `local_3951ad81` ChatGPT security | C-3 token audience, X-2 curated toolset, consent wording, data minimisation | #2918 (RED), #2923 (RED), #2924 | owner: D-10, X-2, waiver for #2924 | WAITING (owner) |
| `local_50daa866` nonstop-pilot-limit | #2933 LIVE_VERIFIED; worker role from the own worker profile in chat/MCP dispatch | #2937 (RED) | owner: RED approval | WAITING (owner) |
| `local_14a855e7` growth export | daily aggregate registrations / Living CV export | #2886 (RED) | — | BLOCKED by owner order (no merge, deploy or apply); idle |
| `local_aa901800` "projekto perėmimas" | ESCO cold locales | #2463 (RED) | owner approval | WAITING (owner) — conflict upkeep only, no new work |
| `local_056d9f7f` (Agentai OS coordinator) | other repository; its labourmarketai work (#2886) is assigned through this file. **INFRA P0 handed over 2026-11-02 18:40Z:** host OOM evidence (12:06 and 15:01 UTC kills in `agentai-scheduler`, no memory limit) — required: a hard memory limit + the cause of the growing scheduled job fixed (owner: a bigger server alone is not enough) | — | Agentai OS reply: job, PR, deploy time | WAITING (Agentai OS) |

Older sessions (`…16CYcDu`, `…AygGqFo3`, cloud `…hnVKqGvExp`, `local_07992559`, `local_430c3337`) are idle and
hand-over complete; they start nothing without an assignment here.

### 3.1a The six open user journeys (owner order 2026-11-02 "19/19") — one executor each

15 / 19 complete (J-2 and J-13 proven 2026-11-02). NOT_VERIFIED is never counted as FAIL without evidence.

| Journey | State | Works in production | Missing / blocker | Kind of work | Executor | Shortest path to LIVE_VERIFIED |
|---|---|---|---|---|---|---|
| J-2 journal → manager confirms | **complete** — journal-confirm 41478434884 (4/4); was unverified | record → send → manager confirms / returns → Living CV (journal-confirm 41281666555, 3/3) | EVID-2 RESOLVED by owner decision 0028 (2026-11-02): self-declaration is lawful and never a block; the lane checks the data model against each 0028 rule and proposes only the minimal change for a rule not met | test (#2942) + only-if-needed minimal change | `local_b55e3e39` | rule check → journal-confirm walk proving self-declaration, separation and independent confirmation |
| J-12 institution → qualification | partial (11.2, 11.7 NOT_VERIFIED; 11.10 NOT_IMPLEMENTED) | institution, learner link, compass, practice, outcomes, reporting (11.1, 11.3–11.6) | **ARCH-3 decided by the owner 2026-11-02:** a learner may ASK to join a cohort; the institution's authorised person accepts membership and confirms practice and work done; the learner may keep their own history without confirmation, labelled self-declared (decision 0028). **D-15 decided:** recording work experience stays existing functionality; formal recognition of prior learning (RPL) is a separate later stage, an assessor's procedure, never an automatic qualification. Practice against a formal requirement (SKL-9) stays open **Built 2026-11-02:** RED draft #2959 (learner join request + institution accept, migration 20261102160000, NOT applied; scratch-PG proof 43/43; walk spec `cohort-join-request` included, dispatch only). GREEN #2960 records J-12 and the D-15 RPL design in decision 0028 | owner approval + apply of #2959 (RED); RPL: owner names the first assessor and requirement set | `local_b55e3e39` (assigned 2026-11-02) | apply #2959 → dispatch `prod-qa-walk.yml -f spec=cohort-join-request` (pass = 5/5) |
| J-13 buyer → provider | **complete** — buyer-workspace 41480104268 (9/9); RED-1 #2946 is the next extension; was partial | buyer workspace record + draft request (buyer-workspace 40377604733); service request loop (marketplace 41284728549) | non-customer → customer path never walked in production; accepted request does not become an offer/contract (RED-1) | test + small UX + RED draft | `local_1a4a2a4f` | extended buyer-workspace walk; RED-1 owner decision |
| J-14 organization buys a plan | blocked | plan catalogue (7.1); paid pilot (7.5 pilot only) | **2026-12-22:** the terms are public and approved (v4), #2685 is merged; what remains is the owner's G-8 steps of [the payment gate document](../human-gates/payments-price-table-gate.md) and the live switch, off. Earlier: **7.28 missing in the live terms (2026-11-02 read):** price VAT basis, billing period, automatic renewal, how to cancel and when, refund rules, B2C 14-day withdrawal + waiver for an immediately started service (checkout checkbox + e-mailed confirmation do not exist yet), complaint handling, consumer authority (VVTAT), liability limitation, notice of term/price changes, chargebacks. Present: seller identity, governing law. Draft #2842 covers most but not liability or change notice, and has placeholders. **Stripe Tax #2685**: RED draft (migration-safety on a GRANT), switch `BILLING_STRIPE_TAX_ENABLED` off; needs owner Stripe-dashboard acts (live VAT registration, seller tax id, tax behaviour on the price, webhook events), migration apply, switch last; companion #2701 (drop the unproven VAT promise). **MKT-7** = gate G-7 pricing readiness (done 2026-09-05) + gate G-8 live-activation env (recorded as set); charging is limited by the pilot organisation list. No new payments are activated without a separate owner approval | owner + legal | coordinator (owner decisions) | terms text (legal) → #2701 + #2685 → billing walk |
| J-15 alert / e-mail without signing in | partial — **instant job alerts + alert e-mail LIVE_VERIFIED** (4.9, 5.7: alert-mail 41488266687, 9/9); **weekly digest e-mail (5.9) is a separate mandatory check, PASS_CI_ONLY** | alerts, alert e-mail, saved search, in-app digest; the Monday 07:00 UTC digest run itself ran 2026-11-02 (13 in-app digests) | digest e-mail never sent because nobody in production has turned on digest e-mail (consent-first, default off) — not a defect; an e-mail proof needs a consenting synthetic account that logged work and did not visit before the Monday run | test (two-part walk: setup this week, check Mon 2026-11-09 after 07:05 UTC) + owner approval for the QA account — **setup DONE 2026-11-03**: provision 41584448612 success; digest-setup 41584540254 walk 6/6 passed (consent stored, one journal entry, signed out, account kept; read-only DB check: synthetic, active, consent on, entry today, 0 live sessions). The run shows red only because its session-revoke clean-up counts the session the walk had already signed out (403) as not revoked | `local_816618a9` | Monday 2026-11-09 07:00 UTC run → digest-check (CI schedule 07:20 UTC; nobody signs in to the account before it) |
| J-17 install from a store | blocked | Android and iOS apps run against production (8.17, 8.18) | owner accounts: Google Play (US$25 one-time; a personal account needs a 12-tester / 14-day closed test, an organisation account needs a free D-U-N-S number), Apple Developer (US$99/year; organisation needs D-U-N-S + legal entity), Expo EAS (free plan is enough to build and submit once; no Mac needed). Minimum first year US$124. Repo already has bundle ids, EAS profiles, privacy labels, listing texts (pack 2026-10-14, being refreshed for messages / notifications / projects); missing: `eas init`, submit profile, signing keys, review account, real screenshots, owner approval of icon and listing. Nothing is published without permission | owner accounts; mobile QA continues (#2940 auto-merge, #2941 Codex P2 fix) | `local_00be3967` | owner store accounts → closed-test listing → install walk |

### 3.2 In flight and last 24 h (status stages kept apart)

| PR | Goal | Executor | CODE_COMPLETE | MERGED | DEPLOYED | LIVE_VERIFIED |
|---|---|---|---|---|---|---|
| #2917 | brigade offered and matched as a unit | lane A | ✓ | ✓ | ✓ | ✓ walk 41350506578 (19/19) |
| #2933 | an organization's plan applies to a platform admin acting in it (RED, owner-approved) | nonstop-pilot-need-limit | ✓ | ✓ `233b2e7c8` | ✓ | ✓ 2026-11-02 — MCP create + Chrome as the affected member (details private) |
| #2913 | six production-applied migrations restored byte-exact (RED, approved) | coordinator | ✓ | ✓ | ✓ (no production change) | ✓ parity gate 41342643253 |
| #2916 | mobile: correct a journal entry | mobile | ✓ | ✓ | n/a (app build) | Android vs production ✓; ✓ from `main` @bdb27bb88: Android 41451882387, iOS 41451829006 (attempt 2 of 2; attempt 1 lost the simulator screen after sign-in, not a product defect) — correction draft → confirm passed on both |
| #2928 | mobile: messages | mobile | ✓ | ✓ | n/a (app build) | ✓ list, conversation opened, reply draft previewed (not sent) — Android 41451882387, iOS 41451829006 from `main` |
| #2919 | failed notification/project reads never answer empty | coordinator | ✓ | ✓ | ✓ | NOT_VERIFIED |
| #2920 | project forecast beside the course, computed on read | lane A | ✓ | ✓ | ✓ | NOT_VERIFIED |
| #2922 | MCP profile.get description; ChatGPT sign-in note | ChatGPT security | ✓ | ✓ | ✓ | NOT_VERIFIED |
| #2925 / #2926 | register-gaps walk; circuit-breaker fix | lane A | ✓ | ✓ | ✓ | walk runs feed #2927 |
| #2914 | full scope 288, parity refresh | coordinator | ✓ (Codex re-review) | — | — | — |
| #2915 | completion map | coordinator | ✓ | — | — | — |
| #2927 / #2930 | register evidence 3.8, 4.6, 6.18, 9.18; G-3 fix | lane A | ✓ | — | — | evidence runs named in the PR |
| #2929 | mobile in-app notifications | mobile | ✓ | ✓ `bdb27bb88` | n/a (app build) | list ✓ on both platforms (same runs); mark-all-read not exercised (nothing unread) |
| #2940 / #2941 | mobile: driver address read-back; projects list + detail | mobile | Codex requested | — | — | project detail BLOCKED until RED #2937 |
| #2903 → #2921 | D-4 reset by real mail → D-5 invited path by real mail | coordinator | ✓ | ✓ `3543c13bc` / `c2580a328` | ✓ (test code) | ✓ mail-reset 41428606490 (2/2), invited-worker 41430482903 (7/7) |
| #2918 / #2923 / #2924 | C-3, X-2, consent wording | ChatGPT security | ✓ (CI green, Codex clean) | — | — | owner gate |

### 3.3 Open-PR audit (owner order 2026-11-02 "visų atvirų PR patikrų ir blokavimų auditas")

77 PRs open at the audit (79 found; #2935, #1421 closed as superseded, evidence kept on the PRs).
A failing `Vercel` status is stale (Vercel was removed) and blocks nothing. RED / `needs-human-gate`
PRs are never merged or applied without an owner approval naming them.

**Technical — fixed in the current flow by an existing executor**

| PR | Blocker | Executor | Action | Owner OK |
|---|---|---|---|---|
| #2959 | `quality`: 4 migration guards (new migration file vs baselines / ordering) | `local_b55e3e39` | guard baselines + timestamp order; stays RED draft | yes (apply) |
| #2941 | CI running after 3 Codex P2 fixes | `local_00be3967` | auto-merge once Codex is clean | no |
| #2961, #2962 | CI running | mobile / J-12 executors | auto-merge on | no |
| #2844 | was behind main (all checks green 10-27) | coordinator | branch updated, auto-merge on | no |
| #2154, #2455 | behind main | coordinator | branch updated, auto-merge | no |
| #2738, #2739, #2410 | conflicts; their migrations are already on main via #2913 | `local_13cb59b3` | rebase without the migration, land the app code; GREEN only if nothing RED remains | no if GREEN |
| #2454 | `signup-isolated` fails | `local_3951ad81` | fix the walk; stays RED (edits a prod-qa workflow) | yes |
| #2682 | conflicts (pilot pass name / term / amount display) | coordinator | rebase; billing = RED class | yes |
| #1617 + #1619 | CodeQL `Analyze` fails because init and analyze must move together | — | merge as a pair after rebase (low priority) | no |
| #1620, #1622–#1625, #2356 | Dependabot bumps behind main, not on main | — | regroup / rebase in one dependency batch after P0 | no |

**Owner decisions (RED / waiver / strategy)** — by product value: #2693 (read grant so vacancy retention
can run), #2747 (free workers discoverable by default), #2474 (free plan 3 profiles + VIP), billing chain
#2441 → #2647 → #2685 (+ #2701 copy) → #2704, #2209 (country filter), #2746 → #2713 (listing lifecycle,
goods purchases), #2471 (external profile links consent v3), #2707 (MCP scopes + gate waiver), #2362 (165
dates), DB batch #2420 / #2418 / #2440 / #1045, J-12 #2959, RED-1 #2946, #2937 (worker role in chat/MCP),
C-3 #2918 → X-2 #2923, #2924 / #2642 / #2403 (product-gate waivers), #2886 (owner hold), #2463 (ESCO cold
locales), #2235, #2227, #2203, #2165, #1816, #2816, #2812, #2811, #2809, #2806, #2795, #2752 (legal),
#2842 (paid terms draft, legal).

### 3.4 Stale / superseded — owner decides keep or close (nobody closes them on the coordinator's say-so)

**Closed 2026-11-02 under the owner's conditional approval** (branches, migrations and history kept; each PR
carries a closing comment). Unique, not-yet-built requirements are carried here with their origin PR:

| Closed PR | Why | Carried requirement (origin) |
|---|---|---|
| #1225 landing FOCUS | already on main: #1231 (FOCUS = restored previous landing) and #1232 (FOCUS default) | none |
| #2438 master audit 2026-10-16 | its owner decisions N-1…N-13 are resolved or tracked elsewhere (#2439, #2442, #2433, #2432 merged; #2444 superseded by #2451; #2440, #2441 open in §3.3) | **reference only, never merged:** growth strategy F-1 (shareable, consent-based confirmed work record), F-2 (company side as weekly operations + crew-lead invite loop), F-3 (finish the money path first), cold-start per participant group, ten country plans, KPI definitions, 30/60/90 roadmap, PRODUCT_MASTER_SPEC (SUPPORTING) — on branch `docs/cc/master-audit-2026-10-16` (origin #2438); reuse when growth work starts (§3.3a) |
| #740 voice_journal_jobs migration | voice is deferred (no transcription host; COM-6, V-2) | when voice reopens: one owner-scoped job table, disclosure acknowledged before recording, transcript ≤ 60k, audio retention ≤ 30 days, one job → at most one journal entry, worker/admin read only, RPC-only writes, right-to-erase RPC — design on branch `feat/voice-journal-jobs-migration-v1` (origin #740) |
| #2915 completion map 2026-11-01 | the 288 statuses live only in FUNCTION_REGISTER (one register) | planning columns not in the register: effort per function, critical path, about 185–295 agent days, conditional targets (core mid-December 2026, full scope February 2027, preliminary) — on branch `docs/cc/completion-map-288` (origin #2915) |

**Database backup — OPERATIONAL 2026-11-03** (owner approval the same day: one read-only backup role through the existing authorised access; no new API key). Read-only backup role created (read all incl. RLS-protected data, no write/admin), its connection string stored in the existing `SUPABASE_BACKUP_DB_URL` slot without ever being shown. `db-backup.yml`: drill run 41636950462 and full run 41637888590 both SUCCESS — dump, restore into a throw-away PostgreSQL with every key table matching the source exactly, encryption, copy on the VPS; an encrypted copy also kept off the VPS (checksums identical). Nightly 03:30 UTC from now on. Details and the credential inventory are in the private record.

**Database backup completeness — PASS 2026-11-03** (owner P0 the same day: explain the 284 tables that can be read versus the 253 restored; check every schema a restore needs, the permissions, and the restore procedure). PR #3005. Findings:
- **284 versus 253:** 284 is the base tables in the public, accounts and file-storage schemas. The former drill's 253 counted views too: 249 product tables plus 4 views.
- **The real gap:** the drill's 195 restore errors hid missing access policies and one constraint. The drill now creates the platform roles and extensions first, and only the one harmless error remains.

Backup scope now:
- the product data;
- accounts;
- file-storage metadata;
- the migration ledger;
- the stored FILES and the scheduled-job definitions, as a second encrypted bundle beside the dump (14-day rotation).

Left out on purpose, with reasons in the runbook (§9.1.0): the platform's secrets store and its realtime runtime.

Proof:
- **Drill from main,** run 41664420591: every schema object type matches the source exactly; every table's row count is inside its source window; every file came back byte for byte; every scheduled job was exported.
- **Full run,** run 41665452921: both encrypted files reached the VPS and decrypt correctly. A copy is also kept off the VPS, with identical checksums.
- **Receiver:** the VPS receiver from main was installed once, with the owner's approval; the old copy is kept.

The restore procedure is documented end to end in the runbook (§9.1.1).

**Open:** the first SCHEDULED full-scope nightly, 2026-11-04 03:30 UTC. Check it after it runs and add its run id here.

**Owner decisions 2026-11-03 (public launch)**

| Item | Decision | Executor | Done when |
|---|---|---|---|
| Country + city on public job ads for signed-out visitors | APPROVED in principle, when known and lawfully public; title and employer stay withheld | `local_1a4a2a4f` | RED draft (migration, access check, privacy assessment, rollback) → separate owner approval → apply → walk |
| Waiver `public-acquisition-route-jobs` | "I approve adding ONLY PR 2991 and PR 2984 to the existing public-acquisition-route-jobs waiver pullRequests list." — nothing else changes | `local_f7fa8877` (#2991), `local_1a4a2a4f` (#2984) | both merged with only those two numbers added in both pins |
| GoogleOther + Applebot-Extended | prepare allowing them, with a Cloudflare rate limit; assess robots.txt, content use, SEO/GEO; general security restrictions stay | `local_1a4a2a4f` (plan), owner (Cloudflare) | plan delivered; owner applies |
| #2828, #2370 | judge against direction A: #2828 drop tilt + 5 locales; #2370 resolve conflicts; visual comparison before merge | `local_f7fa8877` | comparison shown → owner visual approval |
| #2989 | sign-up button visible at 360×740 as well; real sign-up check in Chrome | `local_f7fa8877` | measured + Chrome check after deploy |
| #2988 | all four privacy-review fixes; refusal removes the campaign from the account and from new events; merge only after an independent re-check + CI PASS | `local_13cb59b3`, coordinator re-check | re-check pass → merge → production check |
| J-12 | baseline learning-group journey COMPLETE (11.7 recognition-chain 41617507405); 11.10 RPL stays the later D-15 stage | — | done (#2990) |

**Owner decisions 2026-11-03 (later the same day)**

| Area | Decision | Conditions | Executor | Next |
|---|---|---|---|---|
| Design | Direction **A "Ramus darbo stalas"** is the platform direction; B = optional dark theme; from C only subtle mobile elements | keep the logo and brand identity; P0 mobile sign-up, role-based primary navigation, job cards with place / employer / pay when known; P1 unify cards, typography, forms, journal, Living CV, HR, projects; P2 dark theme and effects; current-vs-proposed comparison before any system change; small PRs, each checked in Chrome and on mobile; no second UI system; Radix only per component; evaluate axe-core | `local_f7fa8877` (UX/UI, proposal #2982) | P0 PRs |
| Campaign analytics | Consent management approved IF non-essential cookies are used | first check whether attribution can be kept lawfully without non-essential storage; if consent is needed: a clear accept / refuse choice, no non-essential storage before consent; fix UTM through Google sign-in and conversion measurement; #2886 stays blocked | `local_13cb59b3` | legal/technical check → PR(s) |
| SEO | #2981 sitemap fix | after deploy: sitemap coverage, which URLs should be indexable (53,095 is not a target), Search Console submission (owner's account) | `local_1a4a2a4f` | post-deploy check |
| Paid plans | Continue pricing and legal-terms preparation | no real price change without a separate approval | `local_50daa866` (terms draft from #2842), `local_1a4a2a4f` (plans proposal, private) | drafts |
| J-12 | Applied: #2959 (2026-11-02 23:52:56Z) and the security fix #2977 (2026-11-03 07:59:24Z); #2979 (members not available, never 0) and #2983 (accept is really two-step) | LIVE_VERIFIED only after the full production PASS | coordinator | walk after #2983 deploy |

**Owner decisions 2026-11-03** (recorded verbatim in the PRs; executors in §3.1):

| PR | Decision | Conditions | Executor | Next |
|---|---|---|---|---|
| #2937 | APPROVED | keep worker / organization / assistant rights separate; the assistant never gets more than the user; after deploy verify real chat and mobile project scenarios in production | coordinator (merge), mobile `local_00be3967` (project detail re-run) | merge after CI on current main → deploy → prod walks |
| #2959 | APPROVED WITH CONDITIONS | learners may request; an external manager / agency may decide ONLY with an explicit, limited, revocable per-group delegation from the institution — not in this PR, so external roles get no access by default (separate verified PR); administering a group never confirms practice, hours, competences or a qualification; actor, origin and authority basis traceable; one journal, one hours ledger; self-declared history stays possible and separate; before the production migration: backup state, rollback and RLS/grants checked; Chrome J-12 walk after deploy | `local_b55e3e39` (narrow deciders), coordinator (pre-apply checks, apply, walk) | narrowed PR → checks → apply → walk |
| #896, #897 | CARRY OVER AND CLOSE | all unique financial, accounting, payment, audit and security requirements into ONE canonical financial-architecture decision file with links to the historical PRs; close only after the carry-over is checked complete; no payment activation, no pricing change | `local_13cb59b3` | decision-file PR → completeness check → close both |
| #2419 | REPLACE WITH A SMALL NEW PR | compare with Agentai OS; keep unique requirements; close the old PR with a link; minimal, non-duplicating; no automatic deploy, no new external access, no cost | `local_1a4a2a4f` | new PR (no auto-merge) → close #2419 |
| J-15 digest | unchanged | the scheduled setup (11-03) and check (11-09) stay as planned | `local_816618a9` | — |

**Kept open for the owner** — independent read-only reviews 2026-11-03 (not by the PRs' authors):

- **#2937** (worker role from the caller's own worker profile in chat/MCP; RED, 5 files, no migration, CI green) —
  review verdict **APPROVE-SAFE**: the role comes only from `workers.profile_id = auth.uid()` (server-resolved, also
  under an OAuth bearer); every newly reachable worker action re-checks ownership in its own RPC; only `worker` is
  added, no company/agency/admin gate and no confirmation-token change. Residual risk low. Non-blocking follow-ups:
  a behavioural test for a failed worker read and for an agency-only caller with an own worker row; the
  opportunities page (`requireRoleOrRedirect("worker")`) should reuse the same rule.
- **#2959** (J-12 learner join request; RED, unapplied) — verdict **APPROVE-WITH-CONDITIONS**: proof 43/43 re-run +
  11 attack probes correct; definer functions, auth.uid() bound, authenticated-only grants, no RLS change; only
  `manages_organization` may decide, never one's own request. Conditions being fixed by `local_b55e3e39` before the
  owner decides: unverified typed name labelled + confirm on accept; re-request cooldown after a decline; `added_by`
  hidden from the learner; archived organization refused; walk checks the switch first and archives its group.
  Owner must confirm that `external_manager` (possibly an agency) counts as an authorised decider. Shared follow-up:
  `engagement_contexts` duplicate race (same as invitations).
- **#2419** (AI monitoring) — CONFLICTING and failing typecheck; its egress premise is superseded by #2433. Unique,
  not on main: classify quota / timeout / provider-unavailable from `route_reason`, split price-missing from
  budget-blocked, `ai-failing` = technical failures ÷ attempted runs (privacy refusals and the disabled runtime
  excluded), `ai_outcome_*_7d` metric rows. Agentai OS has no LabourMarket AI-health monitor (no duplicate).
  Recommended: close #2419 and carry exactly that into one small GREEN PR off main (≈1–2 h, 4 files, no migration),
  reusing the provider-chain failure vocabulary — owner go-ahead.
- **#896 + #897** — main's gates G-7/G-8 decide WHEN selling is allowed, never WHETHER it pays for itself; that second
  question exists only in these PRs. **One requirements list (origin #896/#897, 2026-07-28):**

| ID | Requirement | On main |
|---|---|---|
| CSP-001 | no deliberate long-term loss; a subsidy names its funding source | absent |
| CSP-002 | economic model before anything paid goes public | partly (activation gates, no model recorded) |
| CSP-003 | free tier ≈ 60–70 % of base value, funded by the paid model | absent |
| CSP-004 | natural free → paid progression, no artificial blocking (review only) | absent |
| CSP-005 | LMC is an internal economy, not a discount | partly (LMC flags off; 1 LMC = €1 invariant) |
| FSR-001 | unit cost known before launch | partly (AI cost metering only) |
| FSR-002 | no "unlimited" without a technical abuse bound | partly (AI run cap; paid plan has no numeric bound on open positions) |
| FSR-003 | growth must not scale losses | partly (AI cap only) |
| FSR-004 | no subsidy funded by future investment | absent |
| FSR-005 | before paid activation: payer, what is paid for, unit cost, margin | partly (payer only) |
| Gate ×11 | commercial gate conditions (assessment, unit cost, margin, payer, unlimited bound, scaling losses, negative margin, future-funded subsidy, LMC as discount) | absent |
| Fields | economic-model fields per sellable item; feature-economics fields (owner, payer, cost/revenue driver, margin model, decision) | absent |
| BHE-39 | 39 health metrics: revenue (MRR excludes top-ups), unit economics, margin, cost (12; only AI measured), LMC (6), adoption (6), composite | raw data only |
| Plan / LMC health | per-plan margin and risk; LMC liability + backing ratio | absent |
| Warnings ×8 | LOSS_RISK, NEGATIVE_MARGIN, LOW_MARGIN < 30 %, UNLIMITED_RISK, HIGH_AI_COST > 25 %, EXPENSIVE_FEATURE, LMC_LIABILITY_GROWING, SUBSIDY_RISK | absent |
| Score | 8 weighted parts = 100; refuses to score below 5 measurable parts; unmeasured ≠ 0 | absent |

  Already enforced, never rebuild: G-7/G-8 + live-key block, LMC kill switches, no money in code / null never
  unlimited, AI cost metering, per-organization AI run cap. Overlapping open PRs (none duplicates): #2441, #2647,
  #2474 (VIP = subsidy), #2682 (pilot amount for revenue), #2704 / #2685 / #2701 (net-of-VAT basis).
  Recommended carrying path: one decision file with CSP/FSR verbatim + the list above, a pointer under MKT-7, an
  owner row for the economic model of the live Organization plan / trial / pilot pass / VIP grant; re-point the
  citations of unmerged PRs in `apps/web/lib/product-gate/axioms.ts` (:119, :122, :128, :137, :140) and
  `docs/PRODUCT_CONSTITUTION.md:239-241`; then close #896/#897. Their code is not rebased (it imports the closed
  #895's catalogue); a faithful gate would turn RED on the live paid plan until an owner assessment or dated
  exception exists.

Still recommended for an owner keep/close decision: rescope #2165 (referral pipeline already on main),
#1577, #1835. Leave parked: #2198 (voice), #2377, #2370 (owner visual), #1211, #1166.

---|---|---|---|---|
| Job-offer intake → public listing → candidate sign-up → Living CV → application → employer review (growth mechanism of the existing platform, not a new product; LabourMarket.ai + Agentai OS data processing + Nonstop Group commercial links) | owner, 2026-11-01 | P1, after current P0 | QUEUED, NOT STARTED — owner: coordinator `local_8d793dee` | (1) current P0 work finished; (2) core user journeys verified in production; (3) no open P0 blocker; (4) this register checked; (5) proven no duplication of existing intake / vacancy store / opportunities / interest / Living CV components |

Binding notes for that item: reuse the existing ingestion and vacancy store; keep source,
link, fetch date and publishing-right status per listing; never invent missing fields;
auto-publish only with a confirmed lawful basis, everything else to a review queue; no
full copying of third-party ads without permission; Agentai OS may process data only —
the ban on automatic replies to company mail stays; core publishing and candidate sign-up
stay free; no revenue projections from unconfirmed placement commissions; first pilot =
50 real offers, staged, browser-verified (desktop + mobile), with measured views,
sign-ups, applications and returning users. No new agent, radar or parallel project.

---

## 4. Duplicates, conflicts, drift

| Id | Finding | Risk | Next step |
|---|---|---|---|
| D-1 | Production holds `project_forecasts_v1` (ledger `20261025045152`) and `history_period_precision_and_registry_v1` (`20261025050302`); `main` has neither file; #2738 / #2739 are RED drafts. **Verified 2026-10-28:** the applied SQL equals the PR files exactly once comments and the `begin;`/`commit;` wrapper are removed (normalized md5 `c82d17ef…` and `f4c1f2cd…` on both sides) — CONTENT_ONLY, nothing extra in production. Independently confirmed by the cloud coordinator with a stricter normalization (all whitespace removed): `1db83314…` / `214d501f…`; branch files last changed before the apply (03:37Z / 03:48Z vs 04:51Z / 05:03Z, 2026-10-25). | re-run hazard only if someone applies the files again | **No re-apply, no rollback.** Safe path: owner approves merging #2738 and #2739 *as already applied* (no `apply_migration` step); the merge adds the `APPLIED_LEDGER.md` rows (CONTENT_ONLY) and the guard pins. #2738 also ships app code (forecast cron route, VPS cron entries) — that part is a feature launch the owner approves with it. |
| D-2 | `market_lifecycle_closed_outcome_v1` is applied and its file is on `main`, but #2746's title still says "NOT applied". | misleading status | fix the PR title/body when #2746 is next touched |
| D-3 | **CLOSED by #2855 (2026-10-28).** Pre-check 08:17Z: not applied, function bodies = repo (`c6e48da2`/`041f7a45`), 50 sent / 50 addresses, sent fp `cb5aa823…`, all-partner fp `3ee82a30…`, ledger 50/50. Applied once 08:18Z. Post-check: 6 functions body-md5 = repo, all SECURITY DEFINER `public, pg_temp`, anon/authenticated/public cannot execute; both fingerprints unchanged; 0 reservations. Safe production calls (no write, no mail): reserve/reissue on a sent row → `already_sent`; reserve on a real duplicate row of a mailed address → `address_already_sent`; resolve → `not_reserved` / `invalid_ledger_hash`; v3 = v2 = 15 rows. PG16 throwaway cluster: 12-way race ×6 → 1 ok / 11 refused; two-session wait; crash, provider failure, recovery R1–R8, rollback refusal + exact restore. After deploy 08:58Z: old 50 rows fp unchanged; +1 intake mail 08:45Z to a new address. | residual: #2858 (latent) | — |
| D-4 | Both active sessions edit the same migration pin/guard files (`APPLIED_LEDGER.md`, `booking-engagement-end-v1.test.ts`, baseline guards). #2846 and #2843 already conflicted. | merge conflicts | §1.6 lane rule |
| D-5 | Two read-only platform audits ran at once (one per active session). The `…AygGqFo3` audit (2026-10-28) covered signed-out journeys + invite/signup code: 3×P1, 7×P2, no fixes yet. | duplicated effort | the session that fixes invite/signup claims it in §3 first; the other audit skips that area |
| D-6 | `company-governance`: T-2 fixed (#2852). Run 40654524480 (08:09Z): D-1..D-5, T-1..T-4 PASS; **T-5 FAIL = real defect**: a manager of Alfa+Gama working in Gama saw Alfa's course (RLS correct; workspace scoping missing, decision 0024) → #2857. T-6 skipped. | walk red until #2857 deployed | re-run in the walk queue |
| D-7 | Two counts of the function matrix: local 275-row matrix (`_agent-workspaces/labourmarketai/matrix/functionality-matrix-2026-10-23.md`, not in git) PASS 194 / FAIL 8 / BLOCKED 39 / NOT_VERIFIED 18 / NOT_IMPLEMENTED 16; public `docs/master/LABOURMARKET-FUNCTIONAL-AUDIT.md` 71/274 LIVE_PROVEN (stale since #2640, 10-21). Matrix rows 4.3/4.16 cite run 39960149411, which concluded failure. | two truths | regenerate the public summary from the matrix (counts and run ids only); re-cite 4.3/4.16 to 40315387466 |
| D-8 | `jobs-search` 40640097643 (05:48Z) J-6 "save job" failed. **Re-run 40645813917 (06:47Z, `b0747e50`): 6/6 PASS incl. J-6** (save, find in saved view, remove). | intermittent, not reproduced — cause NOT_VERIFIED | LIVE_VERIFIED 06:47Z; if J-6 fails again, trace button → `saveVacancyAction` → `savePublicVacancy` |
| D-9 | Inactive locales et/lv/no: about 10 600 keys missing each. `sv` active since 2026-11-12, `da` activated 2026-12-24 (18 476 strings, 0 `[EN]`); at the catalog audit of 2026-10-28 all five had 5 817 of 15 191 keys. | blocks only those three markets (they redirect to /en) | coordinator: translation pipeline without paid APIs (owner order 2026-10-28), with placeholder/ICU/length QC — `et`, `lv`, `no` not started |
| D-11 | Possible overlaps in the OAuth/MCP area: #2806 (tokens only at the connector door) vs #2918 (C-3 audience binding); #2707 (scopes behind a flag) vs #2923 (curated assistant toolset); #2812 (user-controlled grants) vs #2924 (consent wording). | two competing implementations | owner of the comparison: `local_3951ad81`; it proposes supersede / keep per pair; nothing is closed before its content is handed over |
| D-10 | **Inbound reachability from GitHub runners, 2026-10-28 only** (none in the 80 walk runs before): ≈06:23–06:36Z (deploy SSH connect timeout; walk health no answer), ≈06:59Z (T-3 `ERR_TIMED_OUT`), 07:57Z (walk health no answer). Every event seen from GitHub-hosted runners; the coordinator's browser samples (3 s, incl. across a deploy at 07:16Z) never failed; Supabase edge logs show the VPS app calling the DB at its normal rate throughout. | P1 INFRA (GitHub→VPS path; users not shown affected) | owner: VPS logs (nginx/sshd/firewall, fail2ban) or provider network for those minutes; read-only SSH for the coordinator was requested |

---

## 4a. QA evidence (prod walks, `prod-qa-walk.yml`)

| Claim | Level | Evidence |
|---|---|---|
| Marketplace walk 6/6 | LIVE_VERIFIED | run 40200714397 (10-25, `d9b1a38f5`); earlier 40072913099, 40047419163 |
| Brigade + B2B 13/13 | LIVE_VERIFIED | run 38231306190 (10-12, `e68a59876`); `company-chain` last green 40315387466 (10-26); `brigade-formation` 39985839991 (10-23) |
| 275-function matrix | PASS rows LIVE_VERIFIED; the rest as counted in D-7 | local matrix (D-7); 149 PASS rows cite a prod-qa run id |
**Status classes (owner, 2026-10-28, binding):** `LIVE_VERIFIED` = really checked in production ·
`REGRESSION` = a new defect appeared · `NOT_VERIFIED` = not checked yet · `OPTIONAL_TEST` = an extra test
that does not block launch. A finished, LIVE_VERIFIED item is not re-checked without a new concrete defect,
regression or a change that could affect it.

| Item | Class | Evidence |
|---|---|---|
| Payments — Stripe LIVE chain (checkout → webhook → pilot plan) | **LIVE_VERIFIED** | real 1 € LIVE payment 2026-10-23, webhook fired, Nonstop Group pilot plan active 30 days (owner-confirmed) |
| `billing-test-mode` walk (Stripe TEST scenario) | **OPTIONAL_TEST** | never executed (pilot org not armed in TEST; production stays LIVE, owner 10-28: do not switch, no staging for it). Not a payment defect |
| `invited-worker` walk | OPTIONAL_TEST | owner-parked 2026-10-28; do not re-ask |
| rota-repeat 40659497014 · chat-continuity 40662743591 · documents-approvals 40663181329 (2026-10-28) | LIVE_VERIFIED | after #2855/#2857 deploys |
| jobs-search J-1..J-6 40645813917 | LIVE_VERIFIED | D-8 not reproduced |
| `company-governance` | NOT_VERIFIED (T-5 defect fixed by #2857, deployed) | 40654524480: D-1..D-5, T-1..T-4 PASS, T-5 FAIL → #2857; re-run queued after the walk cool-down |
| `admin-console` 40668817886 | NOT_VERIFIED | owner refusal ✓; worker → `/lt/dashboard/admin` timed out 45 s (cause open: slow refusal vs network) |
| Self-serve sign-up (worker / company / agency) | NOT_VERIFIED | isolated CI walk #2861 (local Supabase) in progress; no production synthetic accounts (owner) |
| Agency roles/permissions | NOT_VERIFIED | no walk covers it |

| Regression queue 2026-10-28 (`…16CYcDu`) | LIVE_VERIFIED / PARTIAL | living-cv-growth 40634954858 ✓, calendar-planning 40635527214 ✓, notifications-inapp 40639605465 ✓, jobs-search 40640097643 (J-6 ✗, D-8); project-execution 40640668466 ✓, search-support-privacy 40641351546 ✓; rota-repeat started (result not collected); chat-continuity, documents-approvals not run (queue stopped at handover) |

Every other walk spec: last run green between 10-23 and 10-28.

## 4a. QA evidence (recovered 2026-10-28 by the cloud coordinator, #2851; counts and pointers only)

The 275-function matrix rows are **private** (owner decision, issue #2659 report 11). They live in
`_agent-workspaces/labourmarketai/matrix/results-A.tsv … results-F.tsv` (+ `set_result.py`,
`build_matrix.py`) on the owner's computer. This file records only the public summary and run ids.

| Evidence | Source | Level |
|---|---|---|
| **275-function matrix, 2026-10-28 04:37Z:** PASS 194 · FAIL 8 · BLOCKED 39 · NOT_VERIFIED 18 · NOT_IMPLEMENTED 16 | session `…16CYcDu` report | private rows; summary only |
| per direction (PASS/FAIL/BLOCKED/NOT_VERIFIED/NOT_IMPLEMENTED) — A 42/0/6/2/0 · B 29/1/2/2/2 · C 46/0/3/3/0 · D 30/1/12/2/6 · E 40/4/9/3/1 · F 7/2/7/6/7 | `build_matrix.py` output | sums to the totals |
| last changes: 1.12 referral network BLOCKED→PASS; 1.13 transactional e-mail BLOCKED→PASS; 5.7 notification e-mail BLOCKED→NOT_VERIFIED; 8.5 nine markets stays BLOCKED; 1.4 invited worker NOT_VERIFIED | same | |
| Marketplace production walk 6/6 PASS | run 40200714397, 2026-10-25, `d9b1a38` | LIVE_VERIFIED (synthetic) |
| Company-chain production walk 13/13 PASS | run 40203656710, 2026-10-25, `fb77433` | LIVE_VERIFIED (synthetic) |
| 5 open QA-SYNTHETIC needs left by walks that do not close their own needs: 3 × `agency-chain`, 1 × `brigade-formation`, 1 × failed `orders-bookings` run 40200190351 | session `…F5h3jc1d`, 2026-10-25 | cleanup fix NOT started — free |
| Marketplace lifecycle not walked in production: edit, resume, withdraw, permanent delete | same | NOT_VERIFIED |

Rule: each change of a row's status from a merged PR or a production walk is reported here as a
one-line delta (row id, old → new, evidence id). Missing intermediate matrix versions (10-23 → 10-28)
are NOT evidence that functions failed.

## 5. Open owner items (collected once)

Only items that genuinely need the owner. Resolved or reclassified items are removed (2026-10-28).

- **Hostinger:** send the drafted inbound-loss ticket (D-10; provider network fault = probable, not proven).
- **Executor worktrees:** owner approved up to 3 temporary worktrees over the 20 limit; the guard has no
  override, so the owner creates them (lt-informal-tu, agency-roles-isolated, ux-p1-p2-batch). The
  permanent limit stays.
- **UX P1-3:** public job page `/jobs/[id]` shows title, contract and date only — access policy is the owner's call.
- Remaining RED drafts, each on its own (§3.3); D-1 (#2738/#2739 as already applied) first.
- D-6 product question: training for engaged (non-member) workers (RED #2816).
- #2844 legal wording; #2842 paid terms (legal).
- `GOV-1` read-only DB secret for CI gates; product-truth owner decisions ORG-2, EVID-2, MKT-7, COM-6, COM-8.
- **Resolved 2026-11-01:** the live migration-parity gate is active and PASSES on `main` (run 41342643253). The six missing repository files were restored by #2913, with no production change. The separate Codex security review of #2913 did not run; the code review passed.
- **Backups (13.5):** add the scoped `SUPABASE_ACCESS_TOKEN` secret, so that `db-backup.yml` runs its restore proof (#2906).
- **D-4 / D-5: DONE 2026-11-02.** #2903 and #2921 merged; `production-qa` restricted to `main`. mail-reset 41428606490 PASS 2/2 (1.3 / J-16), invited-worker 41430482903 PASS 7/7 (J-6 complete); the synthetic account was erased by the platform erasure runner. Open: owner approval to delete the one remaining pseudonymised synthetic invitation (scope checked: exactly 1 row, nothing references it).
- **Shared VPS (13.1):** remediation #2911 + agentai#1226 live since 2026-11-01; 72 h verdict due 2026-11-04 (details private).

Removed as resolved: #2855 and #2858 (APPLIED, LIVE_VERIFIED 2026-10-28, ledgers 20261028081810 /
20261028091725); D-3 hardening (= #2855); Stripe TEST arming (OPTIONAL_TEST, not a launch blocker);
VPS read-only access (granted, diagnosis done); worktree policy cleanup (done within policy: 75 → ~68).

## 6. How to update

Edit §2/§3 in the same PR as the work. Keep it a snapshot: delete `DONE` rows older
than 14 days (they live on in git history and the tracker). Date the §3 heading.

## 7. Open items (audit 2026-11-05)

The one list of open items, from the owner's order of 2026-11-05. It extends §3.3, §3.4 and §5 and doesn't replace them.

- **Nothing was closed or deleted.** A row starting "Proposal only" needs a decision first.
- **Priorities are suggestions** from the audit, in the P0–P4 order. The coordinator may change them.
- **"coordinator assigns" means no executor is named yet.**
- **"not re-checked"** means the row rests on the record or PR body, not on a fresh check.
- **A private row is only a pointer.** Its detail stays in the private matrix folder (`open-items-2026-11-05`).
- **IDs are stable.** New items take the next number, and an ID is never reused.

### PR check (owner order 2026-11-05)

Every PR open at 2026-11-05 06:28 UTC (74, 69 at the first audit) has one class, in the Type column. Its reason and evidence are in the Source column. **Nothing was closed;** closing is the owner's call.

| Class | PRs | Meaning |
|---|---|---|
| reikalingas | 9 | Still needed, technical work left (no conflict, no owner gate) |
| pasenęs | 4 | Out of date, nothing replaced it: parked or needs a rebuild |
| pakeistas kitu | 2 | Another merged PR did this; proposal only |
| konfliktuojantis | 34 | Still needed, conflicts with `main` |
| blokuotas | 18 | No conflict; waits for the owner, legal or another PR |
| paruoštas sujungti | 7 | No conflict or gate, checks pass and ran in the last 14 days |

A PR fitting several classes takes the first that applies, in this order: pakeistas kitu, pasenęs, konfliktuojantis, blokuotas, paruoštas sujungti, reikalingas. The rest is listed under "also", so a conflicting PR may still need the owner.

Limits: mergeability and checks are a snapshot. The 8 dependency PRs were compared with `main`'s versions, not installed. For #1577 and #1045 the live database state wasn't read. Applied state of RED migrations wasn't read: they're classed by their PR, not by production.


### Open items

| ID | Item | Type | Priority | Executor | Depends on | Done when | Rows | Source |
|---|---|---|---|---|---|---|---|---|
| OI-1 | #3089: Open fix: a saved profile row shows at once and is not stored twice. | paruoštas sujungti | P0 | coordinator assigns |  | PR merged with quality green and the Codex findings resolved, and walk profile-cv-history step P-9 passes after the deploy | 2.5, 2.7, 2.8 | PR #3089: clean, checks pass, no gate. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 0 d ago. full check |
| OI-2 | #3083: database change for faster job search. 2026-12-13: MERGED 2026-11-10 (6f1cf53c3), migrations applied (APPLIED_LEDGER 20261110053453, 20261110053704); production free text finds title matches (SR-10 PASS); SR-1 cold time to re-measure. | closed | P0 | owner decides, then coordinator |  | Owner approves or rejects this exact migration after the two-import measurement of v5; if approved it is applied and first-search time under the limit is measured in production | SR-1, JS-2 | PR #3083: waits for the owner; also: needs the owner; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 0 d ago. full check |
| OI-3 | #2996 merged. Codex: legacy sitemap query plan and public preview reliability (fix/codex/sitemap-legacy-recovery). Deployed in #4278. Monitor installer tracked in §3.1. Historical snapshot follows. | konfliktuojantis | P0 | owner decides, then coordinator |  | Owner approves; rebased PR drops the #2994 commit; deepest sitemap shard answers under the anon time limit in a production check | SEO-3, IDX-12 | PR #2996: conflicts with main and is still needed; also: needs the owner; draft. GitHub conflicting/dirty, checks 2 ok, 0 failing, 0 running, last run 1 d ago. full check |
| OI-4 | #2682: Open fix to how a short plan is displayed. | konfliktuojantis | P0 | owner decides, then coordinator |  | Rebased; pilot pass shows its plan name, a fixed end date and no cancelled wording, proven by account page walk | 7.4, 7.20 | PR #2682: conflicts with main and is still needed; also: needs the owner; draft. GitHub conflicting/dirty, checks 8 ok, 0 failing, 0 running, last run 13 d ago. full check |
| OI-5 | #2642: Open fix to the saved-jobs view awaiting an owner waiver. | konfliktuojantis | P0 | owner decides, then coordinator |  | Owner gives waiver sentence; rebased; saved-jobs view never says nothing saved when it could not read | 4.4 | PR #2642: conflicts with main and is still needed; also: needs the owner; 1 failing checks. GitHub conflicting/dirty, checks 7 ok, 1 failing, 0 running, last run 10 d ago. full check |
| OI-6 | #2403: Open fix to wrongly labelled job ads, partly overtaken by a merged fix. | konfliktuojantis | P0 | owner decides, then coordinator |  | Re-measure whether the Specialistofficer-type collisions persist after #2803; if yes rebase with waiver, if no close |  | PR #2403: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 6 ok, 1 failing, 0 running, last run 20 d ago. deep check |
| OI-7 | #3082: Open tool: restore a stored backup into a throw-away database. | paruoštas sujungti | P1 | j15 (merge: owner or coordinator) |  | Codex findings fixed and merged; one run of the script on a stored encrypted pair prints the key-table counts inside the windows | 13.5 | PR #3082: clean, checks pass, no gate. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 0 d ago. full check |
| OI-8 | #3047: Open billing safety fix awaiting owner approval. | blokuotas | P1 | owner decides, then coordinator |  | Owner approves; route answers 409 pilot_pass_active while the pilot pass switch is on, proven by test-checkout-route test and one production request | 7.4, 7.15 | PR #3047: waits for the owner; also: needs the owner; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 0 d ago. full check |
| OI-9 | #2918: Open access-control hardening awaiting owner approval. | blokuotas | P1 | owner decides, then coordinator |  | Owner approves; merged; a token issued for another resource is refused at app/api routes, proven by test and one production check |  | PR #2918: waits for the owner; also: needs the owner; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 2 d ago. full check |
| OI-10 | #2811: Open access-control hardening awaiting owner decision. | blokuotas | P1 | owner decides, then coordinator | #2806 | Owner approves; #2806 merged; third-party tokens reach the database only through the connector door, proven by the isolated job (#2809) |  | PR #2811: waits for the owner; also: needs the owner; waits for #2806; 1 failing checks; draft. GitHub mergeable/unstable, checks 7 ok, 1 failing, 0 running, last run 9 d ago. full check |
| OI-11 | #2809: Open test-pipeline addition awaiting owner approval. | blokuotas | P1 | owner decides, then coordinator |  | Owner approves; workflow merged; the isolated job runs green on a PR |  | PR #2809: waits for the owner; also: needs the owner; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 9 d ago. full check |
| OI-12 | #2806: Open access-control hardening awaiting owner approval. | blokuotas | P1 | owner decides, then coordinator |  | Owner approves; merged; third-party tokens are accepted only at the connector door |  | PR #2806: waits for the owner; also: needs the owner; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 9 d ago. full check |
| OI-13 | #2693: Open database permission change awaiting owner decision. | konfliktuojantis | P1 | owner decides, then coordinator |  | Rebased; owner approves; vacancy retention run protects saved ids without a permission error | 10.20 | PR #2693: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 7 ok, 1 failing, 0 running, last run 8 d ago. full check |
| OI-14 | #2454: Open test addition awaiting owner approval. | blokuotas | P1 | owner decides, then coordinator |  | Owner approves; merged; the walk mcp-oauth-client passes from main | 10.3 | PR #2454: waits for the owner; also: needs the owner; draft. GitHub mergeable/clean, checks 9 ok, 0 failing, 0 running, last run 2 d ago. full check |
| OI-15 | Employer hire decision closes the need with visible history; agency commissions and agency-to-agency cooperation (vision lines 107-108). | approved requirement | P1 | coordinator assigns |  | Prod walk: employer marks a candidate hired, the need closes, history shows decision, actor and time; agency commission and agency-to-agency parts each have their own row or an owner-dated deferral | 4.30, E-5 | docs/product/LABOURMARKET_AI_CANONICAL_PRODUCT_VISION.md:103 |
| OI-16 | Private item, see the private record | private | P1 | see private record |  | See private record |  | Private record |
| OI-17 | Private item, see the private record | private | P1 | see private record |  | See private record |  | Private record |
| OI-18 | Private item, see the private record | private | P1 | see private record |  | See private record |  | Private record |
| OI-19 | A person accepted as an employee through an invitation may not appear in the roster-based pages. Latent; no production case yet. | unfinished integration | P1 | owner decides, then coordinator | owner store decision (Option 1 GREEN readers or RED accept fn) | Accepted employee invitation shows the person in roster-driven surfaces (people, hours quick-entry, timesheet import, brigades); walk org-roster covers it |  | Private record |
| OI-20 | Hours imported through two paths could be counted twice. Latent; no case yet. | unfinished integration | P1 | coordinator assigns |  | Unit tests: same person, same day in both stores counted once with provenance for both; one import engine plan recorded |  | Private record |
| OI-21 | Sign-up was last proved before later page changes and needs a fresh production walk. | declared working unproven | P1 | coordinator assigns | one walk at a time, outside deploys | Production sign-up walk passes on a build after #2999; list of 13 groups re-walked with run ids | 1.1 | Private record |
| OI-22 | Private item, see the private record | private | P1 | see private record |  | See private record |  | Private record |
| OI-23 | Built functions with no browser proof in production; the per-function list comes with the catalogue in `FUNCTION_REGISTER.md` | proof gap | P1 | coordinator assigns | One walk at a time (§1.7a) | Every built user-facing function has a production browser walk or a recorded real-user action named in its row, or its row says why a browser can't prove it | many | Register evidence column |
| OI-24 | #2993: Open change to show country and city on public job ads. | konfliktuojantis | P2 | owner decides, then coordinator |  | Migration renumbered after the latest version on main; owner approves; signed-out job ads show country and city where lawful, proven by a production walk | SEO-10, JS-7 | PR #2993: conflicts with main and is still needed; also: needs the owner; 2 failing checks; draft. GitHub conflicting/dirty, checks 6 ok, 2 failing, 0 running, last run 1 d ago. full check |
| OI-25 | #2984: Open SEO fix: job board page 2 and later have their own canonical. | reikalingas | P2 | coordinator assigns |  | quality failure fixed, PR marked ready and merged; page 2 of the job board returns its own canonical URL | SEO-8 | PR #2984: checks failing; also: 1 failing checks; draft. GitHub mergeable/blocked, checks 7 ok, 1 failing, 0 running, last run 1 d ago. full check |
| OI-26 | #2946: Open database change awaiting owner decision. | konfliktuojantis | P2 | owner decides, then coordinator |  | Owner approves; rebased; applied; a provider turns an accepted service request into a draft offer, proven by walk | C-4 | PR #2946: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 7 ok, 1 failing, 0 running, last run 2 d ago. full check |
| OI-27 | #2816: Open change so organizations can assign training to employees. | konfliktuojantis | P2 | owner decides, then coordinator |  | Rebased; owner approves the SQL; an organization assigns training to an active employee in a walk | 11.8, HR-4 | PR #2816: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 7 ok, 1 failing, 0 running, last run 9 d ago. full check |
| OI-28 | #2795: Open booking change needing a rebase and owner decision. | konfliktuojantis | P2 | owner decides, then coordinator |  | Rebased; owner approves; acknowledged booking clash is recorded, proven by walk orders-bookings step O-5 | 3.35, 5.13, PRJ-3 | PR #2795: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 7 ok, 1 failing, 0 running, last run 8 d ago. full check |
| OI-29 | #2747: Open privacy change awaiting rebase and owner decision. | konfliktuojantis | P2 | owner decides, then coordinator |  | Rebased onto main; owner approves; free workers appear in discovery by default with an off switch, proven by walk | 2.35, 4.17 | PR #2747: conflicts with main and is still needed; also: needs the owner; draft. GitHub conflicting/dirty, checks 8 ok, 0 failing, 0 running, last run 8 d ago. full check |
| OI-30 | #2746: Open marketplace lifecycle change awaiting owner decision. | blokuotas | P2 | owner decides, then coordinator |  | Owner approves; applied; closed listings keep their outcome and a discarded draft never reopens, proven by walk | 6.2 | PR #2746: waits for the owner; also: needs the owner; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 0 d ago. full check |
| OI-31 | #2209: Open change to filter job ads by country, needs rebuild. | pasenęs | P2 | owner decides, then coordinator | #3083 | Rebuilt on the latest search function; owner approves; Norway and Sweden ads filter on /jobs | 4.4 | PR #2209: written against an older search function; needs a rebuild; also: conflicts with main; needs the owner; waits for #3083; 1 failing checks; draft. GitHub conflicting/dirty, checks 6 ok, 1 failing, 0 running, last run 27 d ago. full check |
| OI-32 | A person can see which adjacent professions their evidenced skills open and how to change career, as a tracked function with a production proof. | approved requirement | P2 | coordinator assigns |  | FUNCTION_REGISTER has a row 'Adjacent directions from evidenced skills' and a scenario row 'person changes profession'; a prod walk step shows at least 1 adjacent profession with its basis on /cv for a synthetic worker with evidence and the honest empty state for one without; status set from that run |  | docs/PRODUCT_CONSTITUTION.md:77 |
| OI-33 | A school leaver or graduate finds an internship, apprenticeship or first-job opportunity and the same person moves from learner to worker. | approved requirement | P2 | coordinator assigns | L-4; apply state of 20260903130000 to be confirmed | FUNCTION_REGISTER row 'Internship / apprenticeship opportunity type' with prod proof: an employer posts one, a learner with a student relationship finds it on the board with the type badge and raises a hand; scenario 'first job' PASS or FAIL recorded |  | docs/product/OWNER_MASTER_EXECUTION_CONTRACT_2026-09-04.md:68 |
| OI-34 | Product-truth journey data must stop calling the learner-join link BROKEN now that J-12 and 11.2 are LIVE_VERIFIED, or ARCH-3 must say why zero usage still breaks it. | unfinished integration | P2 | coordinator assigns | ARCH-3 owner decision (taken 2026-11-02 in decision 0028 J-12) | product-truth prints 2 broken links and none for the learner-join step, citing walk 41611766407; capability-register and product-graph-journeys guard tests pass | 11.2 LIVE_VERIFIED vs product-truth BROKEN | apps/web/lib/product-gate/journey-register.ts:267 |
| OI-35 | Admin company verification queue decides who counts as a verified company and gates what buyers reach; it needs a register row and a walk. | declared working unproven | P2 | coordinator assigns |  | FUNCTION_REGISTER row 'Company verification review' with prod walk: admin approves one synthetic company, its status changes to verified and the gated read opens; refusal path stays closed |  | docs/CAPABILITY_INVENTORY.md:367 |
| OI-36 | Users can report a listing, offer, message or person, and an operator sees the report; needed before care or other public services open. | security | P2 | coordinator assigns | SC-14 owner scope; admin queue pattern 9.1 | A signed-in user can file a report on a listing, offer and conversation; admin console lists it; prod walk covers file, list, resolve; privacy review recorded |  | docs/policies/risk-monitoring-and-fraud-response-v1.md:15 |
| OI-37 | Self-employed specialist: public service pages and sitemap, an onboarding door for the self-employed role, a service subject list. | ux | P2 | owner decides, then coordinator | owner approval of RED RPC for 6.21 | Signed-out Chromium at 390 px opens a public service list and one service page, both in the sitemap; a self-employed door exists in onboarding; prod walk marketplace extended to cover it | SC-4, SC-13, 6.21, IDX-6 (Owner, then GREEN executor) | docs/program/FUNCTION_REGISTER.md:689 |
| OI-38 | Approved: a company can pause a published need and resume it. Not built yet; no register row. | approved requirement | P2 | coordinator assigns |  | customer_requests accepts paused; adapters.ts maps pause/resume for demand; matching, scouting and open-needs ceiling exclude paused; marketplace prod walk pauses and resumes a need |  | Private record |
| OI-39 | Private item, see the private record | private | P2 | see private record |  | See private record |  | Private record |
| OI-40 | Owner approved an employer-side recognition read in October; whether it is live was never recorded. | unfinished migration | P2 | coordinator assigns | read-only to_regprocedure check | to_regprocedure returns the function in prod or ledger lists its version; people page shows recognitions to an engaged employer; if absent, apply via MCP under the 2026-10-08 approval |  | Private record, not re-checked |
| OI-41 | Private item, see the private record | private | P2 | see private record |  | See private record |  | Private record |
| OI-42 | Some managers cannot pick an organization they are allowed to act for. | unfinished integration | P2 | coordinator assigns |  | Picker lists every organization the RPC would accept; test with a manager without engagement |  | Private record, not re-checked |
| OI-43 | Forecast storage is deployed but the scheduled job is not installed. | unfinished integration | P2 | coordinator assigns | VPS install by coordinator | Cron entries present; a project with enough recorded work shows a forecast; walk | PRJ-2 | Private record, not re-checked |
| OI-44 | Private item, see the private record | private | P2 | see private record |  | See private record |  | Private record |
| OI-45 | Walks stopped on 2026-10-25 need a one-time check against the register. | declared working unproven | P2 | coordinator assigns | one walk at a time | Each spec has a run id in the register or a reason | various | Private record, not re-checked |
| OI-46 | #3021: Open database cleanup awaiting owner decision. | konfliktuojantis | P3 | owner decides, then coordinator |  | Owner approves; PR rebased onto main so quality is green; index dropped and board read time unchanged in production |  | PR #3021: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 7 ok, 1 failing, 0 running, last run 1 d ago. full check |
| OI-47 | Open. Reassess database policy performance against the policies in force today. | performance | P3 | coordinator | owner approval for any SQL | Verify current advisor findings, preserve access semantics, and measure the result of any separately approved fix. |  | #3019 closed unmerged on 2026-12-05. Its old policy set and proposed changes remain historical evidence. |
| OI-48 | #2924: Open change to the permission screen, waiting for an owner decision. | blokuotas | P3 | owner decides, then coordinator |  | Owner gives the waiver sentence for this PR number; quality green; consent screen shows each permission in plain words in all locales | 10.3, 10.4 | PR #2924: waits for the owner; also: needs the owner; 1 failing checks; draft. GitHub mergeable/blocked, checks 7 ok, 1 failing, 0 running, last run 3 d ago. full check |
| OI-49 | #2923: Open change to what assistants can reach, awaiting an owner decision. | blokuotas | P3 | owner decides, then coordinator | #2918 | Owner decides X-2; #2918 merged; this rebased onto main; scope toolset live and ChatGPT connector walk still passes | 10.4 | PR #2923: waits for the owner; also: needs the owner; waits for #2918; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 2 d ago. full check |
| OI-50 | #2886: Open reporting export on owner hold. | blokuotas | P3 | owner decides, then coordinator |  | Owner lifts the hold or rejects; if lifted the export returns daily aggregates for a complete UTC day | 9.14 | PR #2886: waits for the owner; also: needs the owner; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 0 d ago. full check |
| OI-51 | #2842: Draft legal text awaiting review. | blokuotas | P3 | owner + lawyer |  | Lawyer and owner review the draft; accepted text is published as the live terms or the PR is closed |  | 2026-12-22: a later text, `2026-12-10.v4`, is public since #4048 `d309eb21`; approved by the owner in chat 2026-12-22, no lawyer review recorded. Earlier: PR #2842: waits for legal review; also: needs the owner; needs legal review; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 1 d ago. full check |
| OI-52 | #2812: Open access-control work needing a clean rebuild. | pasenęs | P3 | owner decides, then coordinator | #2707, #2806 | Rebuilt as a small diff on top of merged #2806/#2707 (or owner closes it); owner approves; people can choose and revoke permissions | 10.3, 10.4 | PR #2812: embeds other PRs and main; needs a clean rebuild; also: needs the owner; waits for #2707, #2806; 3 failing checks; draft. GitHub mergeable/unstable, checks 5 ok, 3 failing, 0 running, last run 9 d ago. full check |
| OI-53 | #2752: Open legal text change awaiting review. | blokuotas | P3 | owner + lawyer |  | Owner/lawyer approve the wording; merged before the free-tier AI switch is turned on |  | PR #2752: waits for legal review; also: needs the owner; needs legal review; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 10 d ago. deep check |
| OI-54 | #2713: Open marketplace change needing a rebase and decision. | konfliktuojantis | P3 | owner decides, then coordinator | #2746 | Rebased after #2746; owner approves; a buyer sends a goods purchase request with delivery fields, proven by walk | 6.13, C-3 | PR #2713: conflicts with main and is still needed; also: needs the owner; waits for #2746; draft. GitHub conflicting/dirty, checks 8 ok, 0 failing, 0 running, last run 8 d ago. full check |
| OI-55 | #2707: Open access-control work awaiting owner decision. | blokuotas | P3 | owner decides, then coordinator | #2806 | Owner decides whether this scope design or #2923 is the one; the chosen one merges with flag off and a test pinning unchanged behaviour | 10.4 | PR #2707: waits for the owner; also: needs the owner; waits for #2806; 1 failing checks; draft. GitHub mergeable/blocked, checks 7 ok, 1 failing, 0 running, last run 9 d ago. full check |
| OI-56 | #2704: Open billing display work awaiting owner and legal. | blokuotas | P3 | owner decides, then coordinator | #2685 | Owner and legal clear PAY-4; merged; organization invoices show in the billing section for a paying organization | 7.20, PAY-4 | PR #2704: waits for the owner; also: needs the owner; waits for #2685; draft. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 12 d ago. full check |
| OI-57 | #2701: Open billing copy awaiting legal confirmation. | konfliktuojantis | P3 | owner + lawyer | #2685 | Rebased; owner confirms the tax registration; checkout copy no longer promises tax handling that is not proven | 7.29, PAY-4 | PR #2701: conflicts with main and is still needed; also: needs the owner; needs legal review; waits for #2685; draft. GitHub conflicting/dirty, checks 8 ok, 0 failing, 0 running, last run 12 d ago. full check |
| OI-58 | #2685: Open billing work needing rebase and decision. | konfliktuojantis | P3 | owner decides, then coordinator | #2441, #2647 | Rebased; owner approves; tax evidence is recorded and reviewed, switched off until cleared | 7.15, 7.29, PAY-4 | PR #2685: conflicts with main and is still needed; also: needs the owner; waits for #2441, #2647; 1 failing checks; draft. GitHub conflicting/dirty, checks 7 ok, 1 failing, 0 running, last run 10 d ago. full check |
| OI-59 | #2647: Open billing test work awaiting owner decisions. | konfliktuojantis | P3 | owner decides, then coordinator | #2441 | Rebased; owner approves package sizes (MDD-03); a test top-up credits once per payment |  | PR #2647: conflicts with main and is still needed; also: needs the owner; waits for #2441; draft. GitHub conflicting/dirty, checks 8 ok, 0 failing, 0 running, last run 14 d ago. full check |
| OI-60 | #2474: Open pricing change awaiting rebase and decision. | konfliktuojantis | P3 | owner decides, then coordinator |  | Rebased; owner approves; free plan opens three worker profiles per organization | 4.22, 7.10, 7.22, 7.27 | PR #2474: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 7 ok, 1 failing, 0 running, last run 10 d ago. full check |
| OI-61 | #2471: Open privacy change awaiting rebase and decision. | konfliktuojantis | P3 | owner decides, then coordinator |  | Rebased; owner approves; external profile links are shared only through the worker consent | 2.10, 4.18 | PR #2471: conflicts with main and is still needed; also: needs the owner; draft. GitHub conflicting/dirty, checks 7 ok, 0 failing, 0 running, last run 16 d ago. full check |
| OI-62 | #2463: Open data housekeeping awaiting rebase and decision. | konfliktuojantis | P3 | owner decides, then coordinator |  | Rebased; owner approves the delete and vacuum; cold locales archived on the VPS and hot set kept | 2.17 | PR #2463: conflicts with main and is still needed; also: needs the owner; draft. GitHub conflicting/dirty, checks 7 ok, 0 failing, 0 running, last run 16 d ago. full check |
| OI-63 | #2441: Open billing safeguard needing rebase and decision. | sujungtas | P3 | owner decides, then coordinator |  | Rebased; owner approves; with the live switch off a live checkout answers 503 live_not_enabled |  | 2026-12-22: #2441 merged `7e5000e3`, both migrations applied, live switch off; the owner's Stripe steps remain. Earlier: PR #2441: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 6 ok, 1 failing, 0 running, last run 19 d ago. full check |
| OI-64 | #2440: Open database safeguard awaiting owner decision. | blokuotas | P3 | owner decides, then coordinator |  | Owner approves; applied; null owner is refused in append_assistant_message, proven by DB test |  | PR #2440: waits for the owner; also: needs the owner; 1 failing checks; draft. GitHub mergeable/blocked, checks 6 ok, 1 failing, 0 running, last run 19 d ago. full check |
| OI-65 | #2420: Open database performance change needing rebase and decision. | konfliktuojantis | P3 | owner decides, then coordinator |  | Rebased; owner approves; the 10-minute count skips the full scan when nothing changed |  | PR #2420: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 6 ok, 1 failing, 0 running, last run 20 d ago. full check |
| OI-66 | #2418: Open performance change needing rebase and decision. | konfliktuojantis | P3 | owner decides, then coordinator |  | Rebased; owner approves; the badge count uses one read |  | PR #2418: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 6 ok, 1 failing, 0 running, last run 20 d ago. full check |
| OI-67 | #2362: Open data correction awaiting rebase and approval. | konfliktuojantis | P3 | owner decides, then coordinator |  | Rebased; owner gives final approval; 165 dates corrected with before/after counts matching | 2.28 | PR #2362: conflicts with main and is still needed; also: needs the owner; draft. GitHub conflicting/dirty, checks 7 ok, 0 failing, 0 running, last run 21 d ago. full check |
| OI-68 | #2235: Open database change needing rebase and decision. | konfliktuojantis | P3 | owner decides, then coordinator |  | Rebased; owner approves; expiry sweeps run as service role only |  | PR #2235: conflicts with main and is still needed; also: needs the owner; draft. GitHub conflicting/dirty, checks 7 ok, 0 failing, 0 running, last run 26 d ago. full check |
| OI-69 | #2227: Open ingestion safeguard needing rebase. | konfliktuojantis | P3 | owner decides, then coordinator |  | Re-assess against main cadence; if still wanted rebase and owner approves, else close |  | PR #2227: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 6 ok, 1 failing, 0 running, last run 26 d ago. deep check |
| OI-70 | #2203: Open finance work needing rebuild. | konfliktuojantis | P3 | owner decides, then coordinator |  | Re-scope against the finance layers now on main; owner approves; project-to-invoice chain walk passes | 3.12, 7.30 | PR #2203: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 6 ok, 1 failing, 0 running, last run 27 d ago. deep check |
| OI-71 | #2165: Open sign-up flow work awaiting review. | konfliktuojantis | P3 | owner decides, then coordinator |  | Rebased; owner reviews; inbound worker path from the partner site reaches existing signup |  | PR #2165: conflicts with main and is still needed; also: needs the owner; draft. GitHub conflicting/dirty, checks 1 ok, 0 failing, 0 running, last run 12 d ago. full check |
| OI-72 | #1816: Old database draft needing re-scope. | konfliktuojantis | P3 | owner decides, then coordinator |  | Re-scope against 11 locales on main; owner approves or closes |  | PR #1816: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 6 ok, 1 failing, 0 running, last run 45 d ago. deep check |
| OI-73 | #1577: Old catalogue draft needing comparison. | konfliktuojantis | P3 | owner decides, then coordinator |  | Compare with catalogue on main; if office professions are still missing rebuild, else close | 2.12 | PR #1577: conflicts with main and is still needed; also: needs the owner; 2 failing checks; draft. GitHub conflicting/dirty, checks 5 ok, 2 failing, 0 running, last run 59 d ago. deep check |
| OI-74 | #1045: Old admin-tool fix, needs a re-test. | konfliktuojantis | P3 | owner decides, then coordinator |  | Test pnpm admin:promote against production permissions; if it still fails rebuild, else close |  | PR #1045: conflicts with main and is still needed; also: needs the owner; 1 failing checks; draft. GitHub conflicting/dirty, checks 1 ok, 1 failing, 0 running, last run 90 d ago. deep check |
| OI-75 | A person gets a real learning or reskilling option (named course or provider with source) linked to a skill gap, not only institution-run groups. | approved requirement | P3 | owner decides, then coordinator | owner decision: content partner or licence, or explicit out-of-scope (audit section 5 item 4) | Owner decision recorded in COORDINATION section 5; then either a FUNCTION_REGISTER row exists with a prod walk where a skill gap on a job shows at least 1 learning option with source and date and no invented course, or the row states OUT_OF_SCOPE with the owner decision date |  | docs/PRODUCT_CONSTITUTION.md:76-77 |
| OI-76 | Register row says NOT_IMPLEMENTED but accommodation is already a publishable listing subject; split what exists (listing) from what is missing (beds, booking, assignment to project). | unfinished integration | P3 | coordinator |  | 6.22 split into 'housing listing' (status from a prod listing walk with subject accommodation) and 'housing booking and assignment' (NOT_IMPLEMENTED with owner decision) | Rows split 2026-12-23: 6.22 Housing listings NOT_VERIFIED, 6.25 Housing reservation and assignment NOT_IMPLEMENTED; the owner's scope is vision §8, §19 item 4 and §20. Left: the production walk with accommodation (marketplace-goods-services H-1, H-2) | docs/program/FUNCTION_REGISTER.md rows 6.22, 6.25 |
| OI-77 | Vision section 19 marks housing, invoices, other channels and automations as MUST; the register triage classes the same rows OPTIONAL_OR_UNPLANNED with no executor. | approved requirement | P3 | owner decides, then coordinator | owner invoicing rules per country (7.30) | For each of 6.22, 6.25, 7.30, 5.20, 5.21, 6.23 either a named executor and date in COORDINATION section 3, or an owner-dated change of the vision section 19 line to optional | 7.30, 5.21, 6.23 (NOT_IMPLEMENTED, 'None now'); 6.22 needs no owner answer either: housing listings are built and NOT_VERIFIED, reservation and assignment are the new row 6.25 (NOT_IMPLEMENTED), and the scope is vision §8, §19 item 4 and §20 (see OI-76); 5.20 needs no owner answer: the vision settles it (line 304: "NEKLAUSTI iš naujo, ar reikalingos kelios įmonės, paslaugos, būstas, dokumentai, sąskaitos ar automatizacijos — jos SUTARTOS") and its first part is built (row 5.20) | docs/product/LABOURMARKET_AI_CANONICAL_PRODUCT_VISION.md:280, :304 |
| OI-78 | Partner reputation and risk flags (risk_flagged, limited access, blocked with evidenced cause) as internal access control. | approved requirement | P3 | coordinator assigns |  | Row exists; the three states are stored per partner, visible only to operators, and a prod walk shows a flagged partner loses direct-contact release; or an owner note drops it |  | docs/product/partner-risk-and-reputation-policy.md:8 |
| OI-79 | Commercial gate and business-health score (CSP/FSR, 11 gate conditions, 39 metrics, 8 warnings) are held by review only; no register row and no executor for the gate or FIN-1. | approved requirement | P3 | owner decides, then coordinator | owner FIN-1 answers | FUNCTION_REGISTER row 'Commercial gate and business health'; FIN-1 answered for the live plan, trial, pilot pass and VIP; a test fails when a paid item lacks an assessment and axioms A-10 and A-11 move to machine |  | docs/DECISIONS/0029-commercial-sustainability-and-business-health.md:6 |
| OI-80 | Care and home help: owner scope, a care service subject, safeguarding and trust rules, then public search. | approved requirement | P3 | owner decides, then coordinator | owner scope; abuse report function; ESCO mapping of caregiver and teacher | Owner scope recorded in COORDINATION section 5; if in scope: care subject exists, safeguarding rule documented, search for slaugytojas returns care ads, prod walk family request to carer | SC-14 (Owner) | docs/program/FUNCTION_REGISTER.md:699 |
| OI-81 | Older person or pensioner gets a plain-language page and an assisted route (phone or helper) into the product. | ux | P3 | coordinator assigns | SC-14 scope | One plain page in lt and en reachable from home; assisted route decided; moderated test with one older person recorded in the register | SC-15 (Owner); SC-16 test unscheduled | docs/program/FUNCTION_REGISTER.md:700 |
| OI-82 | Worker is told in the product when a held document or certificate is about to expire. | approved requirement | P3 | coordinator assigns |  | Row exists; prod walk with a synthetic document expiring in 7 days shows the bell item and attention entry, and clears when renewed |  | docs/product/OWNER_MASTER_EXECUTION_CONTRACT_2026-09-04.md:40 |
| OI-83 | Recognition by an institution is created but never compared with a requirement. Subject-side display is a code-only slice. | approved requirement | P3 | coordinator assigns |  | requirement-ledger.ts takes recognition rows and shows institution and validity beside the state; guard says it is not a score; unit tests; stale comments in worker-project-asks.ts corrected | 11.7 (creation only); journey J-12 text | Private record |
| OI-84 | Small copy and label fixes from the 11-03 audit are not tracked as register rows. | unfinished integration | P3 | coordinator assigns |  | Each remaining item has a PR or is closed with reason in the register |  | Private record, not re-checked |
| OI-85 | Two database performance items from the audit have no register row. | unfinished migration | P3 | owner decides, then coordinator | owner RED approval for index drops | Supply-count refresh runtime under a stated bound over 7 days; unused indexes dropped via RED with rollback |  | Private record, not re-checked |
| OI-86 | Forecast cadence exists in code; owner control through chat is not built and has no row. | approved requirement | P3 | coordinator assigns | forecast cron (PRJ-2) | Owner can read and set the mode for the own organization through chat/MCP with confirmation; test |  | Private record |
| OI-87 | Private item, see the private record | private | P3 | see private record |  | See private record |  | Private record |
| OI-88 | Supply-feed attribution and apply-link questions from October are still unanswered. | owner order | P3 | owner decides, then coordinator | owner | Decision recorded; backfill run or declared unnecessary |  | Private record, not re-checked |
| OI-89 | A monitor issue has breached for days with nobody assigned. | issue | P3 | coordinator assigns | invitation mail enabled#2519 | Policy chosen (resend, close, or expire); monitor returns OK and closes itself |  | issue #2836 |
| OI-90 | Live: breaching because AI is switched off pending an owner decision. | issue | P3 | owner decides, then coordinator | owner D-7 | Provider decision recorded; monitor OK or threshold re-based; surfaces say honestly that AI is off | 10.6, 13.17 | issue #2698 |
| OI-91 | Three October UX items are owner-gated and not in the register. | ux | P3 | owner decides, then coordinator | owner choice; billing-adjacent copy gate | Mislabelled count re-read; owner decisions recorded; changes shipped or declined |  | Private record, not re-checked |
| OI-92 | Private item, see the private record | private | P3 | see private record |  | See private record |  | Private record |
| OI-93 | Private item, see the private record | private | P3 | see private record |  | See private record |  | Private record |
| OI-94 | #3088: Docs note: one production walk at a time. | paruoštas sujungti | P4 | j15 (merge: owner or coordinator) |  | PR merged to main (docs only) |  | PR #3088: clean, checks pass, no gate. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 0 d ago. full check |
| OI-95 | #3041: Superseded by already-merged CI memory fixes. | pakeistas kitu | P4 | coordinator assigns |  | Proposal only: Close the PR; DEL-2 stays as the register says | DEL-2 | PR #3041: merged #3040 and #3048 gave CI the same memory fix; main already has the heap setting; also: conflicts with main. GitHub conflicting/dirty, checks 8 ok, 0 failing, 0 running, last run 0 d ago. full check |
| OI-96 | #3008: Superseded by a merged fix to the underlying count. | pakeistas kitu | P4 | coordinator assigns | #3004 | Proposal only: Close the PR after one look at the reports hub documents tile on an agency with a real zero | 3.31 | PR #3008: merged #3004 fixed the count underneath. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 1 d ago. full check |
| OI-97 | #2970: Open monitoring fix, reviewed. | paruoštas sujungti | P4 | coordinator assigns |  | PR merged; ai-failing counts technical failures over attempted runs in the monitor |  | PR #2970: clean, checks pass, no gate. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 2 d ago. full check |
| OI-98 | #2377: Design concepts awaiting an owner choice. | blokuotas | P4 | owner decides, then coordinator |  | Owner chooses A, B, C, hybrid or reject; PR merged or closed accordingly |  | PR #2377: waits for the owner; also: needs the owner; draft. GitHub mergeable/clean, checks 7 ok, 0 failing, 0 running, last run 21 d ago. full check |
| OI-99 | #2370: Design port awaiting conflicts resolved and visual approval. | konfliktuojantis | P4 | owner decides, then coordinator |  | Conflicts resolved, visual comparison shown, owner approves visually, then merged |  | PR #2370: conflicts with main and is still needed; also: needs the owner; 1 failing checks. GitHub conflicting/dirty, checks 7 ok, 1 failing, 0 running, last run 1 d ago. full check |
| OI-100 | #2356: Dependency update. | reikalingas | P4 | coordinator assigns |  | Dependency batch decides: bump next and its eslint config together or close |  | PR #2356: checks failing; also: 1 failing checks. GitHub mergeable/blocked, checks 6 ok, 1 failing, 0 running, last run 2 d ago. compared with main |
| OI-101 | #2198: Voice work parked until voice reopens. | blokuotas | P4 | owner decides, then coordinator |  | When voice reopens: bundle merged and verify-live passes on a real host | 2.30, 5.15 | PR #2198: waits for the owner; also: needs the owner. GitHub mergeable/clean, checks 7 ok, 0 failing, 0 running, last run 28 d ago. full check |
| OI-102 | #1835: Old test work, likely superseded. | konfliktuojantis | P4 | coordinator assigns |  | Re-run the walk on main as new spec or close |  | PR #1835: conflicts with main and is still needed. GitHub conflicting/dirty, checks 7 ok, 0 failing, 0 running, last run 43 d ago. deep check |
| OI-103 | #1625: Dependency update. | konfliktuojantis | P4 | coordinator assigns |  | One dependency batch after P0; merged or closed |  | PR #1625: conflicts with main and is still needed. GitHub conflicting/dirty, checks 7 ok, 0 failing, 0 running, last run 28 d ago. compared with main |
| OI-104 | #1624: Dependency update. | reikalingas | P4 | coordinator assigns |  | One dependency batch after P0; typecheck and e2e pass with the new version |  | PR #1624: last checks are 58 days old, re-run them. GitHub mergeable/clean, checks 7 ok, 0 failing, 0 running, last run 58 d ago. compared with main |
| OI-105 | #1623: Dependency update. | konfliktuojantis | P4 | coordinator assigns |  | One dependency batch after P0 |  | PR #1623: conflicts with main and is still needed. GitHub conflicting/dirty, checks 7 ok, 0 failing, 0 running, last run 28 d ago. compared with main |
| OI-106 | #1622: Dependency update. | paruoštas sujungti | P4 | coordinator assigns |  | One dependency batch after P0 |  | PR #1622: clean, checks pass, no gate. GitHub mergeable/clean, checks 11 ok, 0 failing, 0 running, last run 2 d ago. compared with main |
| OI-107 | #1620: Dependency update. | reikalingas | P4 | coordinator assigns |  | One dependency batch after P0 |  | PR #1620: last checks are 58 days old, re-run them. GitHub mergeable/clean, checks 7 ok, 0 failing, 0 running, last run 58 d ago. compared with main |
| OI-108 | #1619: Dependency update. | reikalingas | P4 | coordinator assigns | #1617 | Merged together with #1617 |  | PR #1619: checks failing; also: 1 failing checks. GitHub mergeable/unstable, checks 5 ok, 1 failing, 0 running, last run 58 d ago. compared with main |
| OI-109 | #1617: Dependency update. | reikalingas | P4 | coordinator assigns | #1619 | Merged together with #1619 |  | PR #1617: checks failing; also: 1 failing checks. GitHub mergeable/unstable, checks 5 ok, 1 failing, 0 running, last run 58 d ago. compared with main |
| OI-110 | #1211: Parked design work. | pasenęs | P4 | owner decides, then coordinator |  | Owner decides keep or close |  | PR #1211: parked design work, untouched for about 77 days; also: conflicts with main; needs the owner; draft. GitHub conflicting/dirty, checks 6 ok, 0 failing, 0 running, last run 77 d ago. full check |
| OI-111 | #1166: Parked design research. | pasenęs | P4 | owner decides, then coordinator |  | Owner decides keep or close |  | PR #1166: parked design research, untouched for about 80 days; also: needs the owner; 1 failing checks. GitHub mergeable/unstable, checks 5 ok, 1 failing, 0 running, last run 80 d ago. full check |
| OI-112 | Decide and track the ideas, venture and mentorship parts of the canonical definition (today only job-interest 'Ideas Integration v1' exists). | approved requirement | P4 | owner decides, then coordinator | owner scope decision | FUNCTION_REGISTER rows 'New ideas / ventures' and 'Mentorship' exist, each NOT_IMPLEMENTED with owner decision or OUT_OF_SCOPE with date; no public copy claims them |  | docs/PRODUCT_CONSTITUTION.md:77 |
| OI-113 | Worker life layer: opt-in partner offers for housing, travel and shopping with the five anti-company-store rules and a consent switch default OFF. | approved requirement | P4 | coordinator assigns | 6.22 housing scope; owner doctrine text for the five rules | Owner records keep or drop; if kept, FUNCTION_REGISTER row exists and a guard fails when an employer can read a worker's purchases |  | docs/handoffs/HANDOFF_s12_life_layer.md:5 |
| OI-114 | Carried reference requirements from closed #2438 (growth loops F-1..F-3, cold-start per group, KPI definitions), reused only when growth work starts. | approved requirement | P4 | coordinator assigns | #2896 job-intake growth item | KPI definitions become a register section with each metric having an owner and a read; or the #2896 PR cites the branch as its source | carry table only | docs/program/COORDINATION_REGISTER.md:263 |
| OI-115 | Live but orphaned; folds into the AI provider decision. | issue | P4 | owner decides, then coordinator | owner D-7 | Evidence note posted or issue closed as folded into D-7 |  | issue #2425 |
| OI-116 | Resolved on the server side; issue still open. | issue | P4 | owner decides, then coordinator | owner refresh in ChatGPT | Proposal only: Close with the diagnosis link | 10.1 | issue #2349 |
| OI-117 | Fixed by the automated erasure executor; issue still open. | issue | P4 | coordinator assigns |  | Proposal only: Close referencing #2442 and the erasure receipts |  | issue #856 |
| OI-118 | Superseded by the function register. | issue | P4 | coordinator assigns |  | Proposal only: Close as superseded by the register; remaining admin-role proof tracked in rows | register | issue #2659 |
| OI-119 | Directive carried out; issue still open. | issue | P4 | coordinator assigns |  | Proposal only: Close with links; LMC wallet top-up/UI/refunds stay deferred (B6 rows 7.8-7.26) | FUNCTION_REGISTER | issue #2628 |
| OI-120 | Stale duplicate tasks. | issue | P4 | coordinator assigns |  | Proposal only: Close as stale |  | issue #311; issue #312 |
| OI-121 | Tracks a closed PR. | issue | P4 | coordinator assigns |  | Proposal only: Close referencing #2439 | 2.31 | issue #32 |
| OI-122 | Some in-repo notes still describe applied migrations as pending. | unfinished migration | P4 | coordinator assigns |  | Comments and inventory updated to the ledger |  | Private record, not re-checked |
| OI-123 | Two owner dashboard settings from October have no row. | owner order | P4 | owner decides, then coordinator | owner dashboards | Both settings changed and checked; resubmission result noted | 13.9 (related only) | Private record, not re-checked |
| OI-124 | Remote branches: 1,588 belong to merged PRs, 111 to closed PRs, and 28 never had a PR | branches | P4 | owner decides, then coordinator |  | Proposal only: the owner decides on cleanup. Before any deletion, the closed-PR and no-PR branches are checked for unique commits |  | `git ls-remote`, PR list |
| OI-125 | #3090: feat(program): function map generated from the one register | reikalingas | P3 | coordinator assigns |  | PR merged, or the owner decides otherwise |  | PR #3090: checks running. GitHub mergeable/blocked, checks 5 ok, 0 failing, 2 running, last run 0 d ago. state only, new PR |
| OI-126 | #3091: docs(program): EU language coverage, search plan by country, IDX-9 decision | paruoštas sujungti | P3 | coordinator assigns |  | PR merged, or the owner decides otherwise |  | PR #3091: clean, checks pass, no gate. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 0 d ago. state only, new PR |
| OI-127 | #3093: docs(register): production results of profile-cv-history and jobs-search | paruoštas sujungti | P3 | coordinator assigns |  | PR merged, or the owner decides otherwise |  | PR #3093: clean, checks pass, no gate. GitHub mergeable/clean, checks 8 ok, 0 failing, 0 running, last run 0 d ago. state only, new PR |
| OI-128 | #3094: fix(seo): the privacy description uses the brand name LabourMarket.ai | reikalingas | P3 | coordinator assigns |  | PR merged, or the owner decides otherwise | GEO-6 | PR #3094: checks running. GitHub mergeable/blocked, checks 7 ok, 0 failing, 1 running, last run 0 d ago. state only, new PR |
| OI-129 | #3095: docs(program): function map data with plain Lithuanian catalogue | reikalingas | P3 | coordinator assigns |  | PR merged, or the owner decides otherwise |  | PR #3095: checks running. GitHub mergeable/blocked, checks 5 ok, 0 failing, 3 running, last run 0 d ago. state only, new PR |
| OI-130 | #3696 (closed 2026-11-27 without a comment): two readers disagree with the Living CV skill tier | lost work | P2 | Claude Code, draft #3864 |  | #3864 merged and its test passes on main | 2.14 | Re-landed unchanged as draft #3864. Detail in the private record |
| OI-131 | Follow-up to OI-130: a skill evidence tier question | Proposal only | P3 | owner decides, then coordinator | OI-130 | Owner decision, then one change to the canonical ladder (RED) with a decision 0023 test | 2.13, 2.14 | Detail in the private record |
| OI-132 | #3714 (closed 2026-11-27 as obsolete): six isolated-data gaps (ISO-1..6) from the owner addendum of 2026-11-23 have no tracker. | lost work | P2 | coordinator assigns |  | Each ISO gap has a fix PR or a recorded owner decision | 1.15, 2.26, 3.27, 3.33 | #3714 head 088baeac; decision 0025; gap list and measurements in the private record |
| OI-133 | #3779 (closed 2026-11-24 only for CI load): the decision 0034 page-length check (script and per-role measurements). | lost work | P3 | Claude Code, draft #3862 |  | #3862 merged |  | Not on main 8d5bda5f. Branch `docs/cc/page-length-audit` head cbd31948 had every check green; re-landed unchanged as draft #3862 |
| OI-134 | #2780 (closed, Codex P1 follow-up to #2778): a journal parsing defect leaves a second work item's skill unrecognised (decision 0023). **Still present on main.** | defect | P1 | coordinator assigns |  | #2780's rule and its regression tests are on main | 2.13, 2.19 | Re-checked on main 8d5bda5f, 2026-11-29; fix branch `fix/cc/journal-comma-no-shadow` (#2780 head 681ae61e); detail in the private record |
| OI-135 | #3226: chat new-message e-mail on by default, with opt-out (owner decision 2026-11-11), not shipped. | owner order | P2 | owner decides, then coordinator | the owner's OK for live outreach on this PR; retarget from the merged base `fix/cc/chat-revoked-no-alerts` to main and resolve its conflicts | Merged after the owner's live-outreach OK; a production walk shows the e-mail for a new chat message and the opt-out | 5.7 | On main 8d5bda5f: e-mail defaults OFF for every kind (`lib/notifications/notification-preferences.ts`). #3226 is an open draft with needs-human-gate, head aba22e1b |
| OI-136 | Owner 2026-11-13, FREE-limit transition (keep existing needs, refuse new ones above the limit, 30 days): the customer notice, the stored 30-day date and the reminder are not built. | owner order | P2 | owner decides, then coordinator | the owner's notice text; #3305 | The notice is shown, the 30-day date is stored, the reminder goes out, and #3305's pin test passes on main | 7.2 | Only the pin test exists, in open draft #3305 (head b00e3df0, not merged); nothing on main 8d5bda5f; no PR for the notice, the date or the reminder |
| OI-137 | CLOSED 2026-12-02 (recorded open 2026-12-01): chat attachment access after a participant is removed. Fix #3897 (`aaa519f1`) verified in production: walk chat-revocation 46851188581, 15/15 without the KNOWN LIMIT annotation (earlier walk 46709549655 on `307f68b6`, with #3891, had passed with a KNOWN LIMIT). | closed | P1 | coordinator; owner (Supabase Support request) | the fix PR merged and deployed | Production walk chat-revocation on a build with the fix passes without the KNOWN LIMIT annotation | 5.4 | detail in the private record |
| OI-138 | OI-138: notification emit — atomic eligibility check (owner approval, RED). Recorded 2026-12-04 from #3934. | follow-up | P3 | owner decides, then coordinator | #3934 merged | Owner approves; one migration plus a test |  | `apps/web/lib/notifications/event-emitters.ts`, `emitOrgDocumentExpiringNotifications` |
| OI-139 | Booking respond: atomic check of the offered dates in the respond RPC, so an answer is refused when the offer was rescheduled after the worker saw it. Pre-existing gap, not in #3909 scope (its app-side check was reverted: not atomic without the RPC change). | integrity gap | P2 | owner decides, then coordinator |  | One respond RPC change (RED, owner approval) that compares the shown dates atomically, both doors pass them, with a test |  | #3909 review (Codex), coordinator decision 2026-12-04 |
| OI-140 | The entitlement resolver treats a failed subscription read as free (pre-existing; billing, owner decision). The booking and need gates therefore refuse as on the free plan when that read failed, and the read-only `?org=` plan view (#3922), consistent with the gate that sends the person there, also shows "Plan: Organization Free" in that case, until the owner decides OI-140. Also pre-existing: the company needs page shows "0 of N" when the open-need count could not be read (the `?org=` view shows no usage line then). | defect | P3 | owner decides, then coordinator |  | Owner decision on billing; then one change that reports a failed read apart from free in the resolver, the gates and the `?org=` view, with a test |  | #3922 review (Codex) and coordinator decision 2026-12-04: the `?org=` view names the plan the gate applies (subscription, manual override or Free); booking and the submit gate unchanged |
| OI-141 | Admin withdrawal of external referrals has no UI entry (admin SQL/MCP only). Migration 20261204130000 (#4003) lets `revoke_invitation_v1` withdraw a partner referral past its date while it can still be accepted; such a referral has no inviter, so it is in no Sent list, and neither the admin console nor the MCP toolset has an invitation-withdraw action. An admin withdraws it only by calling the function directly. Recorded 2026-12-04 from #4003. | follow-up | P3 | owner decides, then coordinator | #4003 merged | Owner decides whether an admin entry is needed; then one admin action that calls `revoke_invitation_v1`, with a test |  | #4003 review (Codex, round 13) |
| OI-142 | Audit 2026-12-05 S1: access-control defect in organization membership — details in the private record; no fix PR yet. | audit 2026-12-05 · security/access · open | P1 | coordinator assigns |  | Fix and test as set out in the private record; RED review if SQL |  | Finding S1; principle P4; owner decision ref 2026-12-05; status open |
| OI-143 | Audit 2026-12-05 S2: access-control defect in organization-supplied history — details in the private record; no fix PR yet. | audit 2026-12-05 · security/access · open | P1 | coordinator assigns |  | Fix and test as set out in the private record; RED review if SQL |  | Finding S2; principle P4; owner decision ref 2026-12-05; status open |
| OI-144 | Audit 2026-12-05 S3: access-control defect in database access helpers — details in the private record; no fix PR yet. | audit 2026-12-05 · security/access · open | P2 | coordinator assigns |  | Fix and test as set out in the private record; RED review if SQL |  | Finding S3; principle P2; owner decision ref 2026-12-05; status open |
| OI-145 | Audit 2026-12-05 S4: access-control defect in messaging — details in the private record; no fix PR yet. | audit 2026-12-05 · security/access · open | P1 | coordinator assigns |  | Fix and test as set out in the private record; RED review if SQL |  | Finding S4; principle P4; owner decision ref 2026-12-05; status open |
| OI-146 | Audit 2026-12-05 H1: Journal hours and unlinked organization day records for the same work can be counted twice in the total. | audit 2026-12-05 · data correctness · open | P1 | coordinator assigns |  | Planned fix (owner rule 2026-12-05): same day plus same organization is never assumed a duplicate; pairs are classified as true duplicate, complementary, independent or overlapping interval; originals and provenance kept; no false precision; a test per class |  | Finding H1; `lib/journal/professional-experience.ts` (decision 0025 rule 1); principle P8; owner decision ref 2026-12-05; fixed in PR #4021 (resumed 2026-12-25), closed when it is deployed; status open |
| OI-147 | Audit 2026-12-05 H2: A personal-context journal entry that describes work for an employer escapes the duplicate check. | audit 2026-12-05 · data correctness · open | P2 | coordinator assigns | OI-146 | Planned fix: the OI-146 classification also covers personal-context entries about an employer's work; test |  | Finding H2; `lib/journal/professional-experience.ts`; principle P8; owner decision ref 2026-12-05; fixed in PR #4021 (resumed 2026-12-25), closed when it is deployed; status open |
| OI-148 | Audit 2026-12-05 H3: Learning and practice time is summed as work hours. | audit 2026-12-05 · data correctness · open | P1 | coordinator assigns |  | Planned fix (owner rule 2026-12-05): learning, work and other professional activity are shown separately; their total is not called work hours; labels in every locale; test |  | Finding H3; `lib/journal/work-time.ts`, `lib/journal/professional-experience.ts`; principle P8; owner decision ref 2026-12-05; fixed in PR #4021 (resumed 2026-12-25), closed when it is deployed; status open |
| OI-149 | Audit 2026-12-05 H4: The 16-hour daily cap and the ledger formulas have no recorded owner source text. | audit 2026-12-05 · data correctness · open | P3 | owner decides, then coordinator | the owner's source text | The owner's source text is recorded in this register or a decision file. Nothing about the cap or the formulas changes until then (owner 2026-12-05) |  | Finding H4; `lib/journal/work-time-plausibility.ts` and the hours ledger; principle P8; owner decision ref 2026-12-05; status open |
| OI-150 | Audit 2026-12-05 H5: A journal-only "recorded X h" figure is shown next to the single total. | audit 2026-12-05 · data correctness · open | P2 | coordinator assigns |  | Planned fix: the journal figure appears only as a named provenance inside the one total (decision 0025); test |  | Finding H5; experience surfaces reading `lib/journal/professional-experience.ts`; principle P8; owner decision ref 2026-12-05; status open |
| OI-151 | Audit 2026-12-05 H6: An AI-agent hours route is dead code. | audit 2026-12-05 · data correctness · open | P3 | coordinator assigns |  | Planned fix: connect it to the canonical reader, or retire it with a RETIRED record (AGENT_CHANGE_RULES §4) |  | Finding H6; AI-agent hours route; architecture §1.13; principle P10; owner decision ref 2026-12-05; status open |
| OI-152 | Audit 2026-12-05 H7: access-control defect in planning — details in the private record; no fix PR yet. | audit 2026-12-05 · security/access · open | P1 | coordinator assigns |  | Fix and test as set out in the private record; RED review if SQL |  | Finding H7; principle P4, P10; owner decision ref 2026-12-05; status open |
| OI-153 | Audit 2026-12-05 H8: access-control defect in the work journal — details in the private record; no fix PR yet. | audit 2026-12-05 · security/access · open | P2 | coordinator assigns |  | Fix and test as set out in the private record; RED review if SQL |  | Finding H8; principle P5; owner decision ref 2026-12-05; status open |
| OI-154 | Audit 2026-12-05 H9: Achievements have no once-only guard. | audit 2026-12-05 · data correctness · open | P2 | coordinator assigns |  | Planned fix: one achievement counts once across sources, provenance kept; test |  | Finding H9; achievement write path (`worker.add-achievement`); principle P8; owner decision ref 2026-12-05; status open |
| OI-155 | Audit 2026-12-05 I1: Leadership known only from a membership is read from live access: lost on revoke, overwritten on demotion, and undated. | audit 2026-12-05 · history/identity · open | P1 | coordinator assigns |  | Deployed #4231 at d292d9b2: `my_leadership_history_v1` (applied, see APPLIED_LEDGER) reads the person's own membership rows and role changes; ended and changed leadership stays with its period in `professional-experience-read.ts`, including same-day appointments and separate returns to a role. The personal read pages by episode, grants no access and assigns no hours. Production read verified. Verify the ended role in cv-readonly R-2 on both viewports before closing |  | Finding I1; `lib/journal/professional-experience-read.ts`; principles P3, P4; owner decision ref 2026-12-05; status open |
| OI-156 | Audit 2026-12-05 I2: The `manager` relationship is left out of the CV, the profile and the journal context picker. | audit 2026-12-05 · history/identity · open | P2 | coordinator assigns |  | Planned fix: every relationship shows as experience without hours (decision 0025 rule 4); a test per surface |  | Finding I2; CV, profile and journal picker readers; principles P3, P6; owner decision ref 2026-12-05; status open |
| OI-157 | Audit 2026-12-05 I3: Membership truth lives in three places, and legacy `company_workers` and `agency_workers` readers remain (HIRE-3, HIRE-5). | audit 2026-12-05 · history/identity · open | P2 | coordinator assigns |  | Planned fix: one membership spine; legacy readers moved with the AGENT_CHANGE_RULES §4 proof; test |  | Finding I3; HIRE-3, HIRE-5; `docs/audits/DUPLICATION_AUDIT.md`; principles P3, P10; owner decision ref 2026-12-05; status open |
| OI-158 | Audit 2026-12-05 I4: Deleting an organization sets the engagement's `organization_id` to NULL, so the person's history loses the employer. | audit 2026-12-05 · history/identity · open | P1 | coordinator assigns |  | Planned fix: the history keeps the employer's name and period after a delete; RED migration with rollback; test |  | Finding I4; engagement foreign key on organization delete; principles P3, P4; owner decision ref 2026-12-05; status open |
| OI-159 | Audit 2026-12-05 I5: One person with two e-mail sign-ins has no confirmed link flow. | audit 2026-12-05 · history/identity · open | P2 | owner decides, then coordinator |  | Owner decides the flow; then a link confirmed from both sign-ins joins them to one person without silently merging data; test |  | Finding I5; profiles and sign-in identities; Doctrine §5.1; principle P1; owner decision ref 2026-12-05; status open |
| OI-160 | Audit 2026-12-05 I6: Several `is_primary` personal contexts can exist, and a personal context has the same shape as a self-declared `employee` row. | audit 2026-12-05 · history/identity · open | P2 | coordinator assigns |  | Planned fix: one primary personal context per person; a personal context is distinguishable from self-declared employment; test |  | Finding I6; `engagement_contexts`; principles P1, P2; owner decision ref 2026-12-05; status open |
| OI-161 | Audit 2026-12-05 I7: Confirmation provenance: `worker_skills.verified` records no confirming organization. | audit 2026-12-05 · history/identity · open | P2 | coordinator assigns |  | Planned fix: each confirmation names its confirmer and organization (decision 0028, J-12 rule 4); RED review if schema; test |  | Finding I7; `worker_skills.verified`; ADR 0009 annotation; principle P9; owner decision ref 2026-12-05; status open |
| OI-162 | Audit 2026-12-05 I8: Four relationship vocabularies describe the same relationships. | audit 2026-12-05 · history/identity · open | P3 | coordinator assigns |  | Planned fix: one relationship registry with synonyms (Doctrine §10); readers moved |  | Finding I8; relationship slugs of engagements, memberships, organization people and the roster; principles P2, P10; owner decision ref 2026-12-05; status open |
| OI-163 | Audit 2026-12-05 I9: Dead legacy agency reads remain. | audit 2026-12-05 · history/identity · open | P3 | coordinator assigns |  | Planned fix: remove or connect them, with the AGENT_CHANGE_RULES §4 proof |  | Finding I9; legacy agency readers; principle P10; owner decision ref 2026-12-05; status open |
| OI-164 | Audit 2026-12-05 I10: The CV requires a `workers` row; a profile without one has no CV. | audit 2026-12-05 · history/identity · open | P2 | coordinator assigns |  | Planned fix: the CV composes from the person's profile and history without a `workers` row; test |  | Finding I10; `lib/cv-export/verified-cv.ts`; principles P1, P6; owner decision ref 2026-12-05; status open. 2026-12-10: the 0009 trigger gives every profile a `workers` row, so no account needs the worker role for a journal or a CV; branch `fix/cc/person-journal-without-worker-row` removes the places that said otherwise (finder, profile notice, refusal texts), tests in `w7-s5b-non-worker-identity.test.ts`; no second mechanism, no migration |
| OI-165 | Audit 2026-12-05 C1: The competence taxonomy lacks software, architecture, AI-agent and business competences (owner list 2026-12-05, not exhaustive). | audit 2026-12-05 · competences · open | P2 | coordinator assigns |  | Planned fix: add them through the existing slug registry with synonyms; the list stays open |  | Finding C1; skills registry; Doctrine §10; principle P7; owner decision ref 2026-12-05; status open |
| OI-166 | Audit 2026-12-05 C2: Potential-skills inference has no IT or business rows. | audit 2026-12-05 · competences · open | P2 | coordinator assigns |  | Planned fix: add rows and extend `living-cv-potential-inference.test.ts` |  | Finding C2; `apps/web/lib/skills/potential-skills.ts`; decision 0023; principle P7; owner decision ref 2026-12-05; status open |
| OI-167 | Audit 2026-12-05 C3: Competence signals reported by an organization do not reach the CV skills. | audit 2026-12-05 · competences · open | P2 | coordinator assigns |  | Planned fix: they reach the CV as their own evidence state (decisions 0023, 0030), never as independent confirmation; test |  | Finding C3; organization history to CV skills; principles P6, P9; owner decision ref 2026-12-05; status open |
| OI-168 | Audit 2026-12-05 C4: ADR 0009 levels 4 and 5 (client-confirmed, document-backed) are not implemented. | audit 2026-12-05 · competences · open | P3 | owner decides, then coordinator |  | Owner decides whether to add them; then one change with tests |  | Finding C4; ADR 0009 annotation 2026-12-05; principle P9; owner decision ref 2026-12-05; status open |
| OI-169 | Audit 2026-12-05 C5: Competence lexicons are hard-coded in code instead of the database slug registries of Doctrine §10. | audit 2026-12-05 · competences · open | P2 | coordinator assigns |  | Planned fix: move them to the registry; it stays open (synonyms, extension through the existing mechanism) |  | Finding C5; skill lexicons in `lib/skills` and `lib/journal`; principles P7, P10; owner decision ref 2026-12-05; status open |
| OI-170 | Audit 2026-12-05 J1: A sentence naming two organizations is filed under the first one without asking. | audit 2026-12-05 · journal UX · open | P2 | coordinator assigns |  | Planned fix (owner rule 2026-12-05): one description may span organizations; the system proposes an allocation, never doubles time, and never asks the person for technical ids; test |  | Finding J1; journal intake (`lib/journal/intake-work-time.ts`); principles P5, P8; owner decision ref 2026-12-05; status open |
| OI-171 | Audit 2026-12-05 J2: `journal_entry_work_items.organization_id` is a dormant second attribution. | audit 2026-12-05 · journal UX · open | P3 | coordinator assigns | OI-170 | Planned fix: it becomes the one attribution path for the OI-170 allocation, or is retired; never two attributions |  | Finding J2; `journal_entry_work_items`; principle P10; owner decision ref 2026-12-05; status open |
| OI-172 | Audit 2026-12-05 G1: Agents act through the owner's GitHub account, so gates cannot tell an agent from the owner. | audit 2026-12-05 · governance · open | P1 | owner decides, then coordinator |  | Planned fix (principle approved by the owner 2026-12-05): a separate agent identity, CODEOWNERS and required reviews on `main` |  | Finding G1; `CLAUDE.md` and `AGENTS.md` Merge model and deploy-freeze sections; principle P11; owner decision ref 2026-12-05; status open |
| OI-173 | Audit 2026-12-05 G2: Product principles are not a gate class: CI checks migrations and registers, not P1–P11. | audit 2026-12-05 · governance · open | P2 | coordinator assigns |  | Planned fix: P1–P11 checks join the product gate wherever a test can hold them |  | Finding G2; `apps/web/lib/product-gate`; architecture §1.14; principle P11; owner decision ref 2026-12-05; status open |
| OI-174 | Audit 2026-12-05 G3: The eight separations are vocabulary tripwires, not behavioural tests. | audit 2026-12-05 · governance · open | P2 | coordinator assigns |  | Planned fix: one behavioural test per separation where code can show it |  | Finding G3; `apps/web/lib/product-gate/semantic-separations.ts`; architecture §3; owner decision ref 2026-12-05; status open |
| OI-175 | Audit 2026-12-05 G4: The PR template lacks the §12 review questions (A) and (B). | audit 2026-12-05 · governance · open | P3 | coordinator assigns |  | Planned fix: add both questions and the P1–P11 check to `.github/pull_request_template.md` |  | Finding G4; `.github/pull_request_template.md`; architecture §7, §12; owner decision ref 2026-12-05; status open |
| OI-176 | Audit 2026-12-05 G5: access-control defect in merge approval — details in the private record; no fix PR yet. | audit 2026-12-05 · governance · open | P2 | coordinator assigns | OI-172 | Fix as set out in the private record, server-side through OI-172 |  | Finding G5; principle P11; owner decision ref 2026-12-05; status open |
| OI-177 | Audit 2026-12-05 G6: Traceability is weak: code comments cite owner directions without ids. | audit 2026-12-05 · governance · open | P3 | coordinator assigns |  | Planned fix: new comments cite the decision id or register row; older ones are backfilled when a file is touched |  | Finding G6; code comments citing owner directions; owner decision ref 2026-12-05; status open |
| OI-178 | Audit 2026-12-05 D1: Stale ADRs read as current. | audit 2026-12-05 · documents · open | P3 | coordinator assigns |  | ADR 0006, 0009 and 0012, the identity contract and PROJECT_VISION carry status annotations (this PR); further stale provisions are annotated when found |  | Finding D1; architecture §9 SUPERSEDED IN PART; owner decision ref 2026-12-05; status open |
| OI-179 | Audit 2026-12-05 D2: Merge-policy text allowed zero-human auto-merge, against the owner's order of 2026-11-10. | audit 2026-12-05 · documents · open | P2 | coordinator assigns |  | `CLAUDE.md` and `AGENTS.md` state owner approval by PR number (this PR); `owner-target-architecture.test.ts` pins it |  | Finding D2; `CLAUDE.md`, `AGENTS.md` Merge model; principle P11; owner decision ref 2026-12-05; status open |
| OI-180 | Audit 2026-12-05 D3: Two documents called themselves the canonical vision. | audit 2026-12-05 · documents · open | P3 | coordinator assigns |  | `docs/PROJECT_VISION.md` annotated as SUPPORTING (this PR); no other file claims the title |  | Finding D3; `docs/PROJECT_VISION.md`, `docs/product/LABOURMARKET_AI_CANONICAL_PRODUCT_VISION.md`; principle P10; owner decision ref 2026-12-05; status open |
| OI-181 | Audit 2026-12-05 D4: Two function registers. | audit 2026-12-05 · documents · open | P2 | coordinator assigns |  | Planned fix: REG-1 of `docs/audits/DUPLICATION_AUDIT.md`, one source |  | Finding D4; `docs/program/FUNCTION_REGISTER.md`, `apps/web/lib/product-gate/capability-register.ts`; principle P10; owner decision ref 2026-12-05; status open |
| OI-182 | Audit 2026-12-05 D5: Decision numbering: two files each for 0009, 0010 and 0011; no file for 0019, 0026 and 0031. | audit 2026-12-05 · documents · open | P4 | coordinator assigns |  | Recorded in architecture §9 (this PR); numbers are never reused or renumbered |  | Finding D5; `docs/DECISIONS/`; owner decision ref 2026-12-05; status open |
| OI-183 | Production walk results on build 03c9a91f (2026-12-08); the remaining failures and skipped walks trace to a fixed defect or to test fixtures. | work item 2026-12-08 · QA walks · recorded | — | coordinator assigns | OI-182 (shared synthetic account fixture) | Failed and not-run walks re-run after their fixes and recorded |  | Coordination issue #3265 register comment; mobile-surfaces defect fixed by #4035 (merged); status recorded |
| OI-184 | Retired alias: it named the same work as OI-64 (#2440). The ID is not reused. | retired alias | — | — |  | Nothing: the work is tracked under OI-64 |  | Coordination issue #3265 note 2026-12-08; PR #2440 (draft); status retired |
| OI-185 | A-01 audience pages for education and service providers, with the owner-approved A-01 waiver. | work item 2026-12-08 · marketing · waiting | — | Claude Code (claim in #3265) | waiver #4038 first | #3307 refreshed on `main` and merged after review |  | PR #4038 (merged), PR #3307 (draft); claims WAITING; status open |
| OI-186 | Public role copy says company, agency and buyer spaces are not available yet, although they work. | work item 2026-12-08 · copy · waiting | — | Claude Code (claim in #3265) |  | #4041 merged; all active locales corrected |  | PR #4041 (ready); claim WAITING; status open |
| OI-187 | Canonical agent instructions record the owner directives of 2026-12-08 (full operation) and 2026-12-09 (PRs and project management). | work item 2026-12-09 · docs · open | — | Codex (claim in #3265) |  | #4040 merged |  | PR #4040 ready for review. Claude Code handed OI-187 to Codex on 2026-12-10. See #3265 for the current reservation. |
| OI-188 | Paid Services Terms acceptance and business-buyer confirmation are recorded before any paid order. | work item 2026-12-09 · billing · RED · waiting | — | Claude Code (claim in #3265) | its SQL applied before deploy; public paid-terms page with the approved text (OI-192) | #4046 merged after both conditions hold |  | PR #4046 closed unmerged; its content landed in #4056 `1b2ad1ad`; the approved terms page exists since 2026-12-22; claim WAITING; status open |
| OI-189 | BUSINESS and PREMIUM plans become sellable, with a plan change path. | work item 2026-12-09 · billing · RED · waiting | — | Claude Code (claim in #3265) |  | #4044 merged; its SQL applied on owner approval |  | PR #4044 (draft); claim WAITING; status open |
| OI-190 | Billing e-mails (receipt, failed payment, renewal) and a dispute hold on paid features. | work item 2026-12-09 · billing · waiting | — | Claude Code (claim in #3265) |  | #4045 merged |  | PR #4045 (draft); claim WAITING; status open |
| OI-191 | paid-tiers §4 sale gate for BUSINESS and PREMIUM: agency tools, storage allowance, priority-support process. | work item 2026-12-09 · billing · waiting | — | Claude Code (claim in #3265) | OI-189 (stacked on #4044) | #4047 merged |  | PR #4047 (draft); claim WAITING; status open |
| OI-192 | Paid B2B Services Terms v4 draft (EN, LT) for legal review. | work item 2026-12-09 · legal text · waiting | — | Claude Code (claim in #3265) | legal review | #4048 merged with the reviewed text |  | #4048 merged `d309eb21` 2026-12-10 and the text is public on `/legal/terms`; owner approval in chat 2026-12-22; no lawyer review recorded; status open |
| OI-193 | Payment chain as one: plans consistent across site, app, Stripe and legal text; merge, SQL and deploy order; buyer journey verified. | work item 2026-12-09 · billing · active | — | Claude Code (claim in #3265) | OI-188 to OI-192 | The listed PRs merged in order and the buyer journey verified |  | PRs #2682, #4042, #4043, #4044, #4045, #4046, #2704, #4047; claim ACTIVE; status open |
| OI-194 | Subcontracting needs were stored as supply; the intake refuses the contradictory direction and MCP tools describe the four cases. | work item 2026-12-09 · demand · RED · active | P0 | Claude Code (claim in #3265) | owner approval of the exact head | #4049 merged |  | PR #4049 (draft); data repair applied on the owner's order 2026-12-09; claim ACTIVE; status open |
| OI-195 | The B2B organization-offer flow is reachable through MCP and the needs page shows need and offer side by side. | work item 2026-12-09 · market · active | — | Claude Code (claim in #3265) |  | #4050 and #4052 merged |  | 2026-12-22: #4064 merged `061138df`, SQL applied; browser walk due. PRs #4050, #4052; status open |
| OI-196 | A worker's journal photo is never refused by an organization's storage cap. | work item 2026-12-09 · journal · active | — | Claude Code (claim in #3265) |  | #4051 merged |  | PR #4051 (draft); claim ACTIVE; status open |
| OI-197 | Personal paid add-ons foundation on the shared billing mechanism, switched off. | work item 2026-12-09 · billing · active | — | Claude Code (claim in #3265) |  | #4053 merged |  | PR #4053 (draft); claim ACTIVE; status open |
| OI-198 | Worker can forbid re-proposal on an agency-withdrawn candidate row (UI action on withdrawn rows of my-offer-candidacies) and the late 'no' writes an audit row; follow-up to #3651 review U1/U2. | work item 2026-12-09 · candidacy · open | — | Lane H | #3651 merged | Fixed right after #3651 merges (owner 2026-12-09) |  | #3651 review U1/U2; owner decision 2026-12-09; #4065 merged `dd70e6b6`, SQL applied and deployed 2026-12-22; browser walk due; status OPEN |
| OI-199 | First-time user journeys (person, company, agency, education, public pages): each newcomer gets a visible next step; cross-audience chain proven end to end in CI; notification e-mail covered for all event types. | work item 2026-12-13 · UX · active | — | Claude Code (claim in #3265) |  | #4067, #4068, #4071, #4073, #4074, #4075, #4070 consolidated |  | PR #4077 |
| OI-200 | MCP write door: prepare→confirm pairs outside the offer families driven through /api/mcp in CI, plus people/organization search and booking-overlap walk steps. | work item 2026-12-13 · tests · active | — | Claude Code (claim in #3265) |  |  |  | PR #4076 |
| OI-201 | A worker is told when assigned to a project (new notification type). | work item 2026-12-13 · notifications · RED · waiting | — | Claude Code (claim in #3265) | owner SQL approval |  |  | branch feat/cc/assignment-notice |
| OI-202 | Formal address in the job board's inline copy. | work item 2026-12-13 · copy · waiting | — | Claude Code (claim in #3265) |  |  |  | branch fix/cc/jobs-formal-address-2026-12-13 |
| OI-203 | Memberships and invitations journeys (decline, cancel, leave, rename, project-linked invite) covered in CI. | work item 2026-12-13 · tests · active | — | Claude Code (claim in #3265) |  |  |  | branch test/cc/l1-memberships-coverage |
| OI-204 | Account, privacy and error-state journeys covered in CI; signed-in password and e-mail change. | work item 2026-12-13 · account · active | — | Claude Code (claim in #3265) |  |  |  | branch fix/cc/l2-account-privacy |
