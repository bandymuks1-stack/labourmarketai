/**
 * PERMANENT JOURNEY CONTRACTS — the chains that must not break.
 *
 * Owner text, window 10 (2026-09-07), recorded in
 * `docs/PRODUCT_CONSTITUTION.md` §16.
 *
 * WHY THE EXISTING REACHABILITY GUARDS ARE NOT ENOUGH. This repository has 800+
 * guards, several of them named `*-reachability.test.ts`, and every one asserts
 * that a specific link a human once thought of still exists. On 2026-09-07 the
 * reconciliation found capabilities that were built, tested, merged and
 * unreachable — `work-verification-state.ts` with zero consumers, the employer
 * calendar that never calls `getPlanning()`, `/dashboard/learning` with no
 * inbound link, a complete service-offering loop nobody can open. Not one guard
 * failed, because a route rendering is not a journey working.
 *
 * So a journey is declared as an ORDERED CHAIN, and every link carries its own
 * honest state. A link may be `LIVE`, `BROKEN` or `NOT_BUILT` — and `BROKEN`
 * and `NOT_BUILT` must say why, in words, in the file. The guard
 * (`lib/guards/product-graph-journeys.test.ts`) enforces BOTH directions:
 *
 *   · a link claiming LIVE whose capabilities are not live is a CI failure —
 *     nobody can mark a chain green by hoping;
 *   · a link claiming BROKEN or NOT_BUILT that is REDDER than every capability
 *     under it is also a CI failure — added 2026-09-08, after five steps had
 *     drifted that way while CI stayed green.
 *
 * The second direction was missing for a reason worth remembering: underclaiming
 * feels safe. It is not. `product-truth.mjs` prints these steps as "the real
 * backlog", so a stale BROKEN tells the owner and every future agent that
 * something which works does not — and it lets the two registers contradict
 * each other in the one place the product records its own status.
 *
 * Journey ids are PERMANENT. A journey is retired by recording a retirement,
 * never by deleting it — a deleted journey is a product that got smaller with
 * nobody noticing.
 *
 * Pure data. No IO.
 */

export type JourneyActor = "worker" | "company" | "agency" | "institution" | "any";

export type LinkState =
  /** Every capability behind this step is live and a human path reaches it. */
  | "LIVE"
  /** The pieces exist and the chain does not connect. Must say why. */
  | "BROKEN"
  /** Not built at any layer. Must say why it is still in the contract. */
  | "NOT_BUILT";

export interface JourneyStep {
  /** What actually happens, in the actor's language. */
  readonly step: string;
  /** Capability ids from `capability-register.ts` that carry this step. */
  readonly capabilities: readonly string[];
  readonly link: LinkState;
  /** Required for BROKEN and NOT_BUILT. The honest reason. */
  readonly because?: string;
  /** The strongest proof this specific step has actually reached. */
  readonly proof?: string;
  /**
   * Deliberate acknowledgement that this BROKEN step's every capability is
   * BUILT_AND_USABLE, so the break is in the CONNECTION between them and not
   * in any one part. The guard demands it, because the far commoner cause of
   * that shape is a stale step: five of them were on 2026-09-08. Setting it
   * means `because` must name what fails BETWEEN the capabilities.
   */
  readonly breakIsBetweenCapabilities?: true;
}

export interface Journey {
  /** Permanent id. Never reused, never deleted. */
  readonly id: string;
  readonly actor: JourneyActor;
  readonly title: string;
  /** Why this chain matters to the product, not to the code. */
  readonly why: string;
  readonly steps: readonly JourneyStep[];
  readonly retired?: { readonly on: string; readonly why: string };
}

export const JOURNEY_REGISTER: readonly Journey[] = [
  {
    id: "J-WORKER-EVIDENCE",
    actor: "worker",
    title: "Real work → journal → evidence → verification → living profile → capability",
    why: "The chain that makes a person's history an asset instead of a claim. If it breaks, the product is a CV builder.",
    steps: [
      {
        step: "A person records what they actually did",
        capabilities: ["EVID-0"],
        link: "LIVE",
        proof: "HUMAN_UI_PROVEN — chat and journal transports reach one core",
      },
      {
        step: "The entry carries photos, tasks and hours",
        capabilities: ["EVID-4", "EVID-5"],
        link: "LIVE",
        proof: "PRODUCTION_PERSISTENCE_PROVEN — 8 photos live",
      },
      {
        step: "The entry knows whether anyone can verify it, and says so",
        capabilities: ["EVID-3"],
        link: "LIVE",
        because: undefined,
        proof: "TEST_PROVEN only — wired 2026-09-07, never walked by a human",
      },
      {
        step: "A manager receives and confirms it",
        capabilities: ["EVID-2"],
        link: "LIVE",
        proof: "HUMAN_UI_PROVEN — 13 confirmations in production, 3 of them self-confirmed",
      },
      {
        step: "Confirmation raises the evidence tier, and self-confirmation does not read as employer confirmation",
        capabilities: ["SKL-3"],
        link: "LIVE",
        proof: "HUMAN_UI_PROVEN",
      },
      {
        step: "Recognised skills land on the living profile",
        capabilities: ["SKL-2", "PER-5"],
        link: "LIVE",
        proof: "HUMAN_UI_PROVEN — deterministic, no AI required",
      },
      {
        step: "Demonstrated capability is recognised against a formal requirement",
        capabilities: ["SKL-9"],
        link: "BROKEN",
        because:
          "Corrected 2026-10-01: NOT_BUILT was too red. The five-state derivation, the assessor authority rule and the read of a recognition record exist on main (SKL-9 is PARTIAL); UPDATE 2026-10-07: the recognition relation and its two commands are APPLIED (#2184) and the whole chain - invitation, learner context, cohort assignment, independently confirmed work, document-type and skill and profession recognitions, the learner's own read, outsider and anonymous refused - was walked on production in ONE rolled-back block with synthetic zz-proof rows and zero residue. What is still missing is ADOPTION and the employer-side read: no real assessor has recorded a recognition (so 'five years of real work' still reads as 'certificate missing' for every real person), and an employer cannot read a recognition at all (RLS: subject, assessing-organization managers, admin) - that read is a RED migration drafted separately. UPDATE 2026-11-13, reconciled with the function register: the institution-side chain (the learner records a practice day in the training relationship, the institution's authorised person signs it off, the institution records the recognition against THAT practice, the learner reads it) was walked on production 2026-11-03 with fixture accounts (register row 11.7, recognition-chain 41617507405). The FUNCTION is production-verified; this link stays BROKEN on adoption and on the missing employer-side read. Public copy may state that an institution can record a recognition and the learner sees it; it may not say an employer sees it, nor call it a qualification.",
      },
    ],
  },
  {
    id: "J-COMPANY-EXECUTION",
    actor: "company",
    title: "People → project/site → assignment → capacity → need → supply → execution → report → verified history",
    why: "The chain that makes a company a living workforce actor instead of a profile with vacancies.",
    steps: [
      {
        step: "The company knows who it has",
        capabilities: ["ORG-3", "ORG-6"],
        link: "LIVE",
        proof: "PRODUCTION_PERSISTENCE_PROVEN — with four parallel roster truths as recorded debt",
      },
      {
        step: "It creates a project and a site",
        capabilities: ["WRK-1", "WRK-2"],
        link: "LIVE",
        proof: "PRODUCTION_PERSISTENCE_PROVEN — 9 projects, 1 work object",
      },
      {
        step: "It assigns people to the project",
        capabilities: ["WRK-5"],
        link: "LIVE",
        proof: "PRODUCTION_PERSISTENCE_PROVEN — assignment warns on overlap, never blocks (SEP-2)",
      },
      {
        step: "It assigns a whole team or brigade",
        capabilities: ["WRK-6"],
        link: "LIVE",
        proof:
          "PRODUCTION_DATA_PATH_PROVEN — corrected 2026-10-07: `team_assignments` and `assign_team_to_work_v1` are applied, and a synthetic rolled-back production proof assigned a team as a unit (plus the per-person fan-out, #2084). Production holds 0 real teams, so no real brigade has been assigned yet: adoption, not a code gap."
      },
      {
        step: "It sees who is free and who is committed",
        capabilities: ["CAL-4", "CAL-3"],
        link: "LIVE",
        proof:
          "PRODUCTION_DATA_PATH_PROVEN — the three-state read is on main (`lib/conversation/capacity.ts`, #1600) and consults all three signals, not one. Re-measured on production 2026-09-08 and unchanged from the day the defect was found: `worker_absences` 0 rows, `booking_requests` 1 accepted, `project_worker_assignments` 3 active. FREE means neither an absence nor a commitment overlaps the window, UNAVAILABLE means an absence does, COMMITTED means only work does — and an input that did not answer is reported as unknown (`absencesKnown` / `commitmentsKnown`), never as 'no'. CAL-3's four availability vocabularies remain recorded debt, which is why the capability stays PARTIAL while this step is live.",
      },
      {
        step: "It records a need",
        capabilities: ["DEM-1"],
        link: "LIVE",
        proof: "HUMAN_UI_PROVEN — 20 real requests",
      },
      {
        step: "It discovers external supply for that need",
        capabilities: ["DEM-9", "DEM-5"],
        link: "LIVE",
        proof:
          "PRODUCTION_RPC_PROVEN — the reader is no longer a rolled-back candidate. `20260907153000_employer_supply_discovery_v1` was owner-approved (DEM-9, gate HG-2026-09-07) and APPLIED as ledger `20260907180546`, and the app half shipped on main in #1600 (`lib/supply/employer-supply-discovery.ts` → `AvailableSupplySection`, rendered unconditionally near the top of the scouting page so an employer with no demand of their own still sees it). Re-measured against the LIVE function on 2026-09-08 under four real auth contexts: a manager of two organizations who authored neither row saw 2 of 2; the agency that authored one saw 1 of 2 (self-exclusion holds); a manager of one organization saw 2 of 2; a person who manages nothing saw 0 with no error; `anon` is refused `42501` at the privilege level, not merely filtered. DEM-5 stays PARTIAL — matching that supply to the need is the weaker half, discovery is not.",
      },
      {
        step: "Work is executed and reported",
        capabilities: ["EVID-0", "EVID-5", "WRK-7"],
        link: "LIVE",
        proof: "HUMAN_UI_PROVEN",
      },
      {
        step: "The report becomes verified history the company can rely on",
        capabilities: ["EVID-2", "EVID-6"],
        link: "LIVE",
        proof: "PRODUCTION_PERSISTENCE_PROVEN — and the subject's right of reply became readable on 2026-09-07; it had been write-only since the domain shipped (EVID-6)",
      },
    ],
  },
  {
    id: "J-AGENCY-SUPPLY",
    actor: "agency",
    title: "Declare workforce supply → discoverable to authorized demand → demand → match → assignment",
    why: "Organizational supply is not a job application. If this chain breaks, the product silently becomes demand-only and an agency's capacity reads as its need.",
    steps: [
      {
        step: "An agency declares available workforce as SUPPLY, not as a need",
        capabilities: ["DEM-2"],
        link: "LIVE",
        proof: "HUMAN_UI_PROVEN — kind `agency_offer`, shipped 2026-09-06 (#1587)",
      },
      {
        step: "Every surface reads that direction correctly",
        capabilities: ["DEM-2"],
        link: "LIVE",
        proof:
          "PRODUCTION_RPC_PROVEN — the database half is applied. Every own-rows surface classifies direction (#1588/#1596, then the market map, the org demand rollup, the scouting list and the chat starter count), and the half that was missing — `list_open_demand_for_workers` having no `kind` to classify — closed when `worker_board_excludes_supply_v1` was applied as ledger `20260906194911` (with `agency_board_excludes_supply_v1` as `20260906202628`). Re-measured on production 2026-09-08 under a real worker's auth: the board served 7 rows and leaked 0 of the 3 `agency_offer` rows. SUPPLY is never served as DEMAND, on the surfaces or under them.",
      },
      {
        step: "An authorized employer can discover that supply",
        capabilities: ["DEM-9"],
        link: "LIVE",
        proof:
          "PRODUCTION_RPC_PROVEN — same applied reader as J-COMPANY-EXECUTION (ledger `20260907180546`), re-verified 2026-09-08. It is no longer true that only the declaring agency can read its own declaration: a real employer who authored none of the rows read 2 of 2, and the declaring agency is excluded from its own. What an employer learns is deliberately six non-identifying columns — work type, country, team size, start, duration, declared-at — never the supplying organization's name, profile, notes or contact. Making contact stays a separate consented act, and this read creates no path to one.",
      },
      {
        step: "Supply meets a real need",
        capabilities: ["DEM-5", "DEM-3"],
        link: "LIVE",
        proof: "PRODUCTION_DATA_PATH_PROVEN — 20 criteria, both directions",
      },
      {
        step: "A match becomes a booking and then an engagement",
        capabilities: ["CAL-6"],
        link: "LIVE",
        proof: "PRODUCTION_PERSISTENCE_PROVEN — booking → engagement → project assignment, 1 accepted booking",
      },
      {
        step: "A whole brigade is offered and matched as a unit",
        capabilities: ["DEM-6", "WRK-6"],
        link: "LIVE",
        proof:
          "PRODUCTION_WALK_PROVEN — brigade-formation run 41350506578 (2026-11-01, main 7c46946c3, 19/19): a brigade forms by its members' own acceptance, offers itself as ONE unit against one buyer need, terms v1/v2 are agreed in its thread, the buyer hands it into its own project as ONE team assignment (B2B-7), a member records the day's work there (B2B-8), the buyer reads those hours in the UI and by API while a third organization and an anonymous caller read nothing (B2B-9/9b), and the assignment ends with its history kept (B2B-10). Earlier green runs of the same chain: 39584631052 (2026-10-21), 39795574869 (2026-10-22). Proven on synthetic QA organizations; ADOPTION is separate and recorded on DEM-6: 0 real (non-synthetic) teams, and the employer's automatic shortlist does not yet propose whole crews (DEM-6 stays PARTIAL).",
        because:
          "LIVE since 2026-11-01. The last reason this step stayed BROKEN — the accepted offer handing off into ONE team_assignments row on the buyer's project — was production-proven on 2026-10-21/22 and recorded on DEM-6 on 2026-10-23, but this step was not updated; it stayed an underclaim until the 2026-11-01 reconciliation. History, kept: UPDATE 2026-10-19: the demand-scoped offer relation IS APPLIED in production (migration 20261007150000_team_demand_offer_v1, in the ledger) and the production walk brigade-formation proves a brigade offering itself as ONE unit against one need, the thread, terms v1/v2 and agreement in principle (B2B-1..6; 2026-10-12, and PASS on the VPS 2026-10-18). What is still not proven, and why this stays BROKEN: an ACCEPTED offer handing off into ONE `team_assignments` row on the receiver's project (production holds 0 team_assignments), and 0 real (non-synthetic) teams exist. The 2026-10-07 text below said the migration was not applied; that is no longer true. UPDATE 2026-10-07 (owner decision E6): the demand-scoped offer relation now exists in code - `team_demand_offers`, offered by the brigade's manager against one demand, read by the demand's receiver as team-level aggregates only (no member identity), accepted or declined, then handed off into ONE `team_assignments` row on the receiver's own project. It is still BROKEN, honestly, for one reason: migration 20261007150000_team_demand_offer_v1 is RED, drafted and proven only on a local scratch PostgreSQL, and NOT applied to production, so the chain does not connect there; and production holds 0 real teams. Flip this step when the owner applies the migration and the post-apply checklist in the PR passes. Earlier text, kept: Corrected 2026-09-14: this said NOT_BUILT — \"not built at any layer\" — while `matchTeamToNeed` is complete (coverage, set blockers, per-member results, honest insufficient_data terminals) and DEM-6 is PARTIAL. The engine exists; the CHAIN does not connect, for one reason: offering a brigade as a unit against a specific demand needs DEMAND-scoped consent, and the only consent relation that exists (`team_enquiries`) is ORGANIZATION-scoped. Substituting it would weaken ARCH-4, so E6 stays owner-blocked. WRK-6 (team → project assignment as a unit) is no longer missing: it is applied and proven on a synthetic rolled-back production run (2026-10-07), so the remaining block is DEM-6 only (owner decision E6). Production holds 0 real teams, so nothing is walkable on real data regardless.",
      },
    ],
  },
  {
    id: "J-INSTITUTION-OUTCOME",
    actor: "institution",
    title: "Programme → cohort → person → practice/work → evidence → competency → qualification → employer demand → outcome",
    why: "A learner's practice must join the SAME living profile as their later employment. A separate student registry would be a second product.",
    steps: [
      {
        step: "An institution holds the training-provider capability",
        capabilities: ["EDU-1"],
        link: "LIVE",
        proof: "PRODUCTION_PERSISTENCE_PROVEN — the relationship is data, not an invitation type",
      },
      {
        step: "It creates a programme and a cohort",
        capabilities: ["EDU-2"],
        link: "LIVE",
        proof: "PRODUCTION_PERSISTENCE_PROVEN — 1 programme, 1 cohort",
      },
      {
        step: "Learners join the cohort",
        capabilities: ["EDU-2"],
        link: "LIVE",
        proof:
          "PRODUCTION_WALK_PROVEN — cohort-join-request run 41611766407 (2026-11-03, main 825fe19b1, 6/6), re-run green as 43614383722 (2026-11-14, main 940b0f979): an institution opens a group for requests; a learner finds it and asks to join (`requestCohortJoinAction` in `lib/education/cohort-join-actions.ts` → `request_education_cohort_join_v1`, migration `20261102160000_education_cohort_join_requests_v1`), keeping their own record declared; the request grants nothing and the learner cannot accept it themselves; callers without authority (anon, worker, agency) are refused and read no request text; the institution's own authorised person accepts it in two steps; the learner is then a member and sees the group on their compass. The institution-side path (invitation, accept as a `student` context, `set_education_cohort_member_v1`, the assign form and the chat action `company.assign-learner`) stays as well. FUNCTION_REGISTER 11.2 is LIVE_VERIFIED on the same run. Proven on synthetic QA accounts; ADOPTION is separate and recorded on EDU-2 (n=1 in production), which is why EDU-2 stays PARTIAL.",
        because:
          "LIVE since 2026-11-16 (status correction, no code change). The reason this step stayed BROKEN — 'a learner cannot self-join' — stopped being true when owner decision ARCH-3 (2026-11-02, decision 0028 J-12) let a learner ASK to join, the join-request migration was applied (#2959, #2977) and the production walk above passed on 2026-11-03; this step was not updated and stayed an underclaim until 2026-11-16. Earlier text, kept: Corrected 2026-09-19: production holds ONE cohort-member row and it is the E2E learner fixture (added 2026-09-18 07:17 UTC through the institution UI and `left` two minutes later, in the cohort named `2026 ruduo (testinė)`), so the write path is proven and the earlier `zero rows` wording was stale — but no REAL learner has ever joined a cohort. Re-traced 2026-10-07: the link WORKS end to end in code - invitation, accept (a `student` engagement context), `set_education_cohort_member_v1`, the assign form in the programmes section and the chat action `company.assign-learner` all exist, and the section now says when accepted learners are not in any cohort yet. It is UNPROVEN by a real member: production holds one eligible accepted learner, one pending student invitation and nobody assigned. The institution assigns learners to a cohort; a learner cannot self-join one, and none is claimed. The gap is adoption, not code (a fixture is not a person), and calling it release-ready would still be false.",
      },
      {
        step: "A learner's practice is recorded as real work on their own profile",
        capabilities: ["PER-7", "EVID-0"],
        link: "LIVE",
        proof:
          "PRODUCTION_DATA_PATH_PROVEN — the filter fix merged as #1290 and is on main. `PRACTICE_RELATIONSHIPS` (student, volunteer) sits in the ONE canonical list in `lib/player-card/work-history-model.ts`, and every consumer reads it rather than a copy: the profile page, the CV export, the worklog engagement read, the capabilities registry and the invite surface. `historyKindOf` derives employment-vs-practice from the relationship and never guesses, so a placement is carried as practice rather than relabelled as a job. Production holds 1 `student` engagement, so the path has real data under it. PER-7 stays PARTIAL on volume, not on correctness — one learner is not yet a proven vertical.",
      },
      {
        step: "Practice becomes evidence and then competency",
        capabilities: ["SKL-2", "SKL-5"],
        link: "LIVE",
        proof: "PRODUCTION_DATA_PATH_PROVEN — 8 transversal capabilities carry the non-trade vocabulary",
      },
      {
        step: "Competency becomes a qualification or a recognised equivalence",
        capabilities: ["SKL-9", "SKL-10"],
        link: "BROKEN",
        because:
          "Corrected 2026-09-14: NOT_BUILT was too red. SKL-9 (RPL / equivalence) is PARTIAL (pure model, read, assessor write and the learner-side 'recognised by' view are on main and the write was proven on production in a rolled-back chain walk 2026-10-07; no real recognition exists yet) and SKL-10, the training and certification register, is APPLIED and PARTIAL. So a piece of this step exists and the chain does not connect, and it does not connect BY DECISION: the register deliberately writes nothing into the skill ladder, because a certificate is not a demonstrated competency (SEP-6). The missing half is the recognition path, not the register.",
      },
      {
        step: "The institution sees employer demand and reports outcomes",
        capabilities: ["EDU-3", "EDU-6"],
        link: "LIVE",
        proof:
          "TEST_PROVEN for the export, PRODUCTION_DATA_PATH_PROVEN for both reads. This step was BROKEN for two stated reasons and BOTH are now closed, 2026-09-13. " +
          "REASON ONE - 'there is NO REPORT AND NO EXPORT, so the institution can read demand and not take it anywhere' - was real and is now built: `lib/education/institution-report.ts` composes the two reads this surface ALREADY performs into a CSV, served under `/dashboard/company/institution-report/` and linked from the programmes section whenever a programme exists. It opens no second demand or outcome reader, so the file cannot disagree with the screen, and it borrows the outcomes aggregate's own authorisation (manager of a `training_provider` organisation) rather than writing a membership rule of its own. " +
          "REASON TWO - 'the signal is inert in practice ... NO update function exists ... a programme is immutable after creation, production's single programme has no target profession, and its demand number is `demandUnknown` permanently' - was FALSE WHEN WRITTEN and this register repeated it for five days. Read-only SQL against production 2026-09-13 contradicts every clause: `update_education_program_v1(uuid,text,text,text,text)` exists (SECURITY DEFINER, migration `20260908120000`), `EditProgramForm` is mounted beside the create form, and the live programme carries `builder` / `vocational` - it HAS been corrected. Its demand tile shows 0 live vacancies, and that is CORRECT - a measured zero, not a gap. Verified directly on production 2026-09-13: the reader asks `count_public_vacancies_by_profession_v1` for `p_limit: 100` and receives 39 rows; 39 < 100, so the grouping is exhaustive, and `public_vacancies` holds zero active unexpired `builder` rows. THIS STEP HAS NOW CARRIED THE WRONG CLAIM TWICE, in opposite directions - first that the tile read `demandUnknown` when the reader was mapping absence to `?? 0`, then that every absence was unknown when a real zero was being hidden. An unknown dressed as a zero and a zero dressed as an unknown are the same defect (SEP-7 cuts both ways), and both were found by review, not by a test. The rule now lives once in `lib/market/public-demand` - absence is a zero only when the returned list was SHORTER than the limit it asked for - and both readers of that function, this one and the learning compass, share it. " +
          "WHAT IS STILL WEAK, and LIVE does not claim otherwise: no human has downloaded the export and it has not been run against production. HUMAN_UI_PROVEN = NO.",
      },
    ],
  },
  {
    id: "J-IMPORT-HISTORY",
    actor: "any",
    title: "Source → parse → reconciliation → preview → commit → readback → provenance → reversal",
    why: "Historical work is the product's foundational data. An import that cannot be previewed, attributed or reversed is not an import — it is contamination.",
    steps: [
      {
        step: "A person imports their own CV, fact by fact",
        capabilities: ["PER-4"],
        link: "LIVE",
        proof: "HUMAN_UI_PROVEN — extraction proposes, the person confirms each fact",
      },
      {
        step: "An organization imports its own historical work records",
        capabilities: ["EVID-1"],
        link: "LIVE",
        proof:
          "PRODUCTION_DATA_PATH_PROVEN — the recursion that took this down is repaired. The owner approved EVID-1 on 2026-09-08 and `20260907220000_evidence_parties_recursion_fix_v1` was applied as ledger `20260908080950`. Measured against the live database afterwards: all four formerly-recursing tables now read cleanly under a real organization manager where each previously raised `42P17`, and the full write chain ran under that same manager in ONE transaction that was then ROLLED BACK — sessions → people → records `INSERT ... RETURNING` → parties `INSERT ... RETURNING`, returning 1 and 1. Zero residue: all six tables re-counted at 0 afterwards. Both surfaces are reachable — the importer on `/dashboard/company`, the subject's view on `/dashboard/profile`. LIVE describes the CHAIN; EVID-1 stays PARTIAL because no human has yet completed an import and all eight tables still hold 0 rows.",
      },
      {
        step: "An import can never write an attested or verified state",
        capabilities: ["SKL-3", "EVID-1"],
        link: "LIVE",
        proof:
          "PRODUCTION_DATA_PATH_PROVEN — the guarantee is APPLIED, enforcing, and now exercised by an import that can actually run. Verified on production 2026-09-08: `organization_evidence_records_evidence_state_check` admits only SELF_REPORTED, ORGANIZATION_REPORTED, LEGACY_IMPORTED, UNVERIFIED and NEEDS_REVIEW, so no import can write an attested or verified state even if the code tried, and `organization_evidence_competency_signals_method_check` admits only exact_term_match and synonym_term_match, so `ai_inference` is refused 23514. A real import write then completed through those constraints (ORGANIZATION_REPORTED accepted) in a rolled-back transaction. SEP-3 (EVIDENCE ≠ VERIFICATION) is a schema guarantee here, not a code convention — inference cannot dress itself as verification even by mistake.",
      },
      {
        step: "The subject sees what an organization recorded about them, and may refuse it",
        capabilities: ["EVID-1", "PER-12"],
        link: "LIVE",
        proof:
          "PRODUCTION_DATA_PATH_PROVEN. THIS ENTRY WAS STALE, AND IN THE DANGEROUS DIRECTION: it described the state on 2026-09-08 and was never re-measured after the gate it asked for was closed. Its reason said `organization_evidence_events` has exactly two INSERT policies and that none admits a subject, so a refuse button would return 42501 to the one person it exists for. That was true when written and false a week later. BOTH HALVES NOW EXIST. SEEING: the subject's branch of `organization_evidence_parties_select` was restored by ledger `20260908080950`, which lifts the recursing predicate into the SECURITY DEFINER boolean `is_evidence_record_subject` (returns no rows, leaks no column, widens no policy); the section is mounted on `/dashboard/profile`. REFUSING: the write path the old reason correctly sized as RED was built and APPLIED — `20260915180000_subject_contest_and_clash_receipt.sql` as production ledger `20260915185038` (note the version drift the ledger records), adding a THIRD INSERT policy `organization_evidence_events_subject_dispute`, admitting only `event_type = 'disputed'` from the linked subject and forcing `actor_role IS NULL`. Runtime-proven BEFORE the apply against a throwaway PostgreSQL 16.13 with RLS on, every subject-facing case executed as the non-owner role `authenticated`: 43 assertions, 43 pass, rollback included (`docs/db-proof/RED-4-5-runtime-proof.md`). Post-apply readback measured as a DELTA: policies 348 -> 349, the fingerprint of all OTHER policies identical. The surface is `disputeEvidenceRecordAction` + `components/app/organization-evidence-section.tsx`, and `lib/guards/subject-authority-surfaces.test.ts` pins the honesty of it: a dispute is an event ALONGSIDE the record, it cannot edit or delete the organisation's text (that table has no UPDATE and no DELETE policy), and UNKNOWN stays UNKNOWN. LIVE describes the CHAIN, exactly as the sibling step above it does; EVID-1 stays PARTIAL because no human has yet completed an import, so no subject has yet had anything to refuse.",
      },
    ],
  },
  {
    id: "J-TIME-FREEDOM",
    actor: "any",
    title: "Commitment → overlap detection → warning → alternatives → authorized decision → override → audit → actual result → learning",
    why: "The product models reality; it does not constrain human agency. A contractor with a full month may still take another project — the system's job is to inform, not to forbid.",
    steps: [
      {
        step: "A commitment is recorded",
        capabilities: ["WRK-5", "CAL-6"],
        link: "LIVE",
        proof: "PRODUCTION_PERSISTENCE_PROVEN",
      },
      {
        step: "An overlapping commitment is DETECTED",
        capabilities: ["CAL-4", "WRK-5"],
        link: "LIVE",
        proof: "TEST_PROVEN — detection exists; see SEP-2 for the rule it must obey",
      },
      {
        step: "The actor is WARNED, not blocked",
        capabilities: ["WRK-5"],
        link: "LIVE",
        proof: "TEST_PROVEN — no overlap constraint exists anywhere, by decision",
      },
      {
        step: "Alternatives are shown",
        capabilities: ["CAL-4", "DEM-5"],
        link: "LIVE",
        because:
          "Corrected again 2026-09-15, and the previous reason was HALF WRONG. It said nothing composes the two into \"try these dates, or this crew instead\". The CREW half was already composed and already rendered: `recommendActions` turns the capacity assessment into assign / transfer / form-a-brigade / engage-an-agency, and the planning zone shows the first as its one CTA with the rest as a quiet list. Only the DATES half was missing, and it is now closed: `alternativeWindows` returns the nearest buckets AFTER the risk date in which nothing is short. It is a filter over readings the timeline already computed — no forecast, nothing stored (SEP-1) — and it renders nothing when no window in the horizon is clear, because offering the least-bad period is advice to walk into a known shortfall. Guard: lib/guards/alternative-windows-are-a-suggestion.test.ts.",
      },
      {
        step: "The authorized actor decides, and an explicit override is recorded with a receipt",
        capabilities: ["CAL-7"],
        link: "LIVE",
        proof:
          "TEST_PROVEN — THIS ENTRY WAS STALE, IN THE UNDERCLAIMING DIRECTION. Its reason said no override object and no audit row exist. Both do: `commitment_override_receipts` (20261003150100) is an immutable, privacy-minimal receipt written only by `record_commitment_override_v1`, which re-checks authority (`can_manage_project`) and is idempotent per assignment and clash fingerprint; the one keep core `lib/projects/override-keep-core.ts` recomputes the collisions server-side at the moment of the decision, writes the receipt FAIL-LOUD (the projects page, the chat `company.keep-assignment` and the MCP keep tools all report \"kept\" only when the receipt exists) and then appends the existing decision audit. The reason is a closed code, never free text; the team door reuses the same core. Guards: lib/guards/commitment-override-receipt-v1.test.ts and lib/capabilities/assignment-keep-override.test.ts. Production proof: tests/e2e/prod-project-execution.spec.ts step E-6 assigns a worker to two overlapping projects, keeps the clash with a reason and reads the receipt back with the owner's own token.",
      },
      {
        step: "The actual result is captured against the plan",
        capabilities: ["CAL-10"],
        link: "LIVE",
        proof:
          "TEST_PROVEN — `project_stages` has carried planned_start/planned_end AND actual_start/actual_end since 20260718140000; the approved wave (2026-09-14) added the reading that compares them and renders it on the project operations board. The old reason, \"nothing compares planned to actual\", became false that day. Production currently holds 1 stage and 0 finished stages with recorded actuals, so a walk sees nothing — that is empty evidence, not a broken chain, and below three observations the reading deliberately shows no median.",
      },
      {
        step: "Learned durations improve the next forecast — labelled as forecast",
        capabilities: ["CAL-10", "CAL-9"],
        link: "LIVE",
        because:
          "CLOSED 2026-09-15 by answering the design question the previous reason posed. It asked where a suggestion can live without hardening into a record. The answer: beside the field, offered, and applied only by the human. When a planner types a stage name that matches a learned reading and has set a start, the panel states what comparable stages TOOK, with the observation count, and what end date that implies — and a button applies it. Nothing prefills: an auto-filled median becomes a stored forecast the instant the row saves, and the plan is a commitment the organization is held to. What lands in the record is the planner\u2019s decision; the median that informed it stays a reading (SEP-1). Guard: lib/guards/learned-duration-suggests-never-stores.test.ts.",
      },
    ],
  },
];

export function journeyById(id: string): Journey | undefined {
  return JOURNEY_REGISTER.find((j) => j.id === id);
}

/** Steps that are honestly not working — the product's real backlog. */
export function brokenLinks(): readonly { journey: string; step: JourneyStep }[] {
  return JOURNEY_REGISTER.flatMap((j) =>
    j.steps.filter((s) => s.link !== "LIVE").map((step) => ({ journey: j.id, step })),
  );
}
